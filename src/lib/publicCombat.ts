/**
 * Public (PB1) combat + MVP aggregates from digitized public matches.
 * Hot path: slim data/public/rp-ladder.json (~1MB), not full rp-ledger (~30MB).
 */
import { unstable_cache } from "next/cache";
import { pickMvps, type MvpBlock } from "@/lib/homeMvp";
import { buildPublicAttendanceLeaderboard } from "@/lib/publicAttendance";
import { buildPublicRpLeaderboard, lookupPlayerPublicRp } from "@/lib/publicRp";
import { rpRankFromScore } from "@/lib/trainRp";
import { prisma } from "@/lib/prisma";
import { writeSnapshot } from "@/lib/diskSnapshot";

function nickKey(n: string) {
  return String(n || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
}

const STEAM_RE_LOCAL = /^7656\d{13}$/;

async function loadFromKv<T>(rel: string): Promise<T | null> {
  const { loadKvJsonCached } = await import("@/lib/kvLocal");
  return loadKvJsonCached<T>(rel.replace(/^\//, ""));
}

type StatRow = {
  nick: string;
  res?: number;
  nok?: number;
  kills?: number;
  deaths?: number;
  dmg?: number;
  vehicleKills?: number;
  won?: boolean;
};

export type PublicCombatRow = {
  place: number;
  nick: string;
  steamId: string | null;
  clan: string;
  rp: number | null;
  rankLabel: string;
  rankKey: string;
  games: number;
  wins: number;
  winPct: number | null;
  res: number;
  nok: number;
  kills: number;
  deaths: number;
  kd: number;
  dmg: number;
  /** Destroyed vehicles (finisher) from 17.10 01:00 MSK */
  vehicleKills: number;
  mvpMedic: number;
  mvpKiller: number;
  mvpDamage: number;
  /** MVP Armor medals (most vehicle destroys in a match) */
  mvpArmor: number;
  /** days on PB1 (attendance) */
  days: number;
  /** registered on site — nick is linkable */
  hasProfile: boolean;
  /** Equipped nick patch (BP L15 customize) */
  nickPatch?: string | null;
  /** Equipped nickname style (BP L10 customize) */
  nickStyle?: string | null;
};

export type PublicMvpHit = {
  id: string;
  dateLabel: string;
  title: string;
  sub?: string;
  playersUrl?: string | null;
};

export type PlayerPublicCombatStats = {
  nick: string;
  matches: number;
  wins: number;
  losses: number;
  kills: number;
  deaths: number;
  dmg: number;
  res: number;
  nok: number;
  kd: number;
  avgKills: number;
  avgDmg: number;
  winrate: number;
  vehicleKills: number;
  mvpDamage: number;
  mvpKiller: number;
  mvpMedic: number;
  mvpArmor: number;
  days: number;
  /** Рейтинг RP паблика (для клетки в профиле). */
  rp?: number | null;
  rankLabel?: string | null;
  rankKey?: string | null;
  predatorPlace?: number | null;
  mvpHits?: {
    killer: PublicMvpHit[];
    medic: PublicMvpHit[];
    armor: PublicMvpHit[];
  };
};

type Acc = {
  nick: string;
  games: number;
  wins: number;
  res: number;
  nok: number;
  kills: number;
  deaths: number;
  dmg: number;
  vehicleKills: number;
  mvpMedic: number;
  mvpKiller: number;
  mvpDamage: number;
  mvpArmor: number;
};

function emptyAcc(nick: string): Acc {
  return {
    nick,
    games: 0,
    wins: 0,
    res: 0,
    nok: 0,
    kills: 0,
    deaths: 0,
    dmg: 0,
    vehicleKills: 0,
    mvpMedic: 0,
    mvpKiller: 0,
    mvpDamage: 0,
    mvpArmor: 0,
  };
}

function n(v: unknown) {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
}

function mvpFromPlayers(players: {
  mvp?: { public?: MvpBlock; train?: MvpBlock };
  total?: StatRow[];
  teamA?: StatRow[];
  teamB?: StatRow[];
  players?: StatRow[];
}): MvpBlock {
  const block = players.mvp?.public || players.mvp?.train;
  if (block) return block;
  const rows =
    players.total ||
    players.players ||
    [...(players.teamA || []), ...(players.teamB || [])];
  return pickMvps(rows || []);
}

type PublicBundle = {
  matchId?: string;
  dateLabel?: string;
  map?: string;
  players: {
    mvp?: { public?: MvpBlock; train?: MvpBlock };
    total?: StatRow[];
    teamA?: StatRow[];
    teamB?: StatRow[];
    players?: StatRow[];
  } | null;
};

async function loadPublicMatchBundlesFromKv(): Promise<PublicBundle[]> {
  const index = await loadFromKv<{
    months?: { url?: string }[];
  }>("data/public/index.json");
  if (!index?.months?.length) return [];

  const matchUrls: string[] = [];
  for (const m of index.months) {
    if (!m.url) continue;
    const month = await loadFromKv<{
      matches?: { playersUrl?: string }[];
    }>(m.url);
    for (const row of month?.matches || []) {
      if (row.playersUrl) matchUrls.push(row.playersUrl);
    }
  }

  return Promise.all(
    matchUrls.map(async (url) => {
      const players = await loadFromKv<{
        mvp?: { public?: MvpBlock; train?: MvpBlock };
        total?: StatRow[];
        teamA?: StatRow[];
        teamB?: StatRow[];
        players?: StatRow[];
      }>(url);
      return { players };
    })
  );
}

function countStat(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return Math.max(0, v);
  if (Array.isArray(v)) return v.length;
  return 0;
}

/**
 * Combat rows from slim public ladder ONLY.
 * Never parse full rp-ledger.json here (266MB+ — hangs profile for seconds/minutes).
 */
async function loadPublicMatchBundlesFromLedger(): Promise<PublicBundle[]> {
  const { loadPublicRpLadder } = await import("@/lib/publicRp");
  const ledger = await loadPublicRpLadder();
  if (!ledger?.players || !ledger.matches?.length) return [];

  type Pm = {
    id: string;
    kills?: unknown;
    deaths?: unknown;
    revives?: unknown;
    noks?: unknown;
    vehicleKills?: number;
    dmg?: number;
    won?: boolean | null;
  };

  // matchId → nick → stats
  const byMatch = new Map<string, Map<string, StatRow & { won?: boolean }>>();
  for (const p of Object.values(ledger.players)) {
    const nick = String(p.nick || "").trim();
    if (!nick) continue;
    for (const m of (p.matches || []) as Pm[]) {
      if (!m?.id) continue;
      if (!byMatch.has(m.id)) byMatch.set(m.id, new Map());
      const row = byMatch.get(m.id)!;
      const prev = row.get(nickKey(nick)) || {
        nick,
        kills: 0,
        deaths: 0,
        res: 0,
        nok: 0,
        dmg: 0,
        vehicleKills: 0,
      };
      prev.kills = (prev.kills || 0) + countStat(m.kills);
      prev.deaths = (prev.deaths || 0) + countStat(m.deaths);
      prev.res = (prev.res || 0) + countStat(m.revives);
      // Knocks >= kills per match (revived downs still count as nok).
      prev.nok =
        (prev.nok || 0) + Math.max(countStat(m.noks), countStat(m.kills));
      prev.vehicleKills =
        (prev.vehicleKills || 0) + Math.max(0, Math.floor(Number(m.vehicleKills) || 0));
      prev.dmg = Math.round((prev.dmg || 0) + (Number(m.dmg) || 0));
      if (m.won === true) prev.won = true;
      if (m.won === false && prev.won !== true) prev.won = false;
      row.set(nickKey(nick), prev);
    }
  }

  const bundles: PublicBundle[] = [];
  for (const m of ledger.matches) {
    const rows = byMatch.get(m.id);
    if (!rows?.size) continue;
    const total = [...rows.values()];
    const dateRaw = String((m as { date?: string }).date || "");
    const dateLabel = dateRaw
      ? dateRaw.slice(0, 10).split("-").reverse().join(".")
      : m.id;
    bundles.push({
      matchId: m.id,
      dateLabel,
      map: String((m as { map?: string }).map || "") || undefined,
      players: {
        total,
        mvp: { public: pickMvps(total) },
      },
    });
  }
  return bundles;
}

/** Список матчей PB1, где ник взял Killer / Medic / Armor. */
export async function buildPlayerPublicMvpHits(
  nick: string
): Promise<NonNullable<PlayerPublicCombatStats["mvpHits"]>> {
  const empty = {
    killer: [] as PublicMvpHit[],
    medic: [] as PublicMvpHit[],
    armor: [] as PublicMvpHit[],
  };
  const want = nickKey(nick);
  if (!want) return empty;
  const bundles = await loadPublicMatchBundles();
  for (const b of bundles) {
    if (!b.players) continue;
    const mvp = mvpFromPlayers(b.players);
    const dateLabel = b.dateLabel || b.matchId || "—";
    const title = b.map || "PB1";
    const idBase = b.matchId || dateLabel;
    const push = (
      list: string[] | undefined,
      kind: keyof typeof empty
    ) => {
      if (!(list || []).some((n) => nickKey(n) === want)) return;
      empty[kind].push({
        id: `${idBase}-${kind}`,
        dateLabel,
        title,
      });
    };
    push(mvp.killer, "killer");
    push(mvp.medic, "medic");
    push(mvp.armor || mvp.antiDeath, "armor");
  }
  return empty;
}

async function loadPublicMatchBundles(): Promise<PublicBundle[]> {
  // Combat/RP always from PB1 log ledger (history-linked). Manual KV digitization is legacy.
  const fromLedger = await loadPublicMatchBundlesFromLedger();
  if (fromLedger.length) return fromLedger;
  return loadPublicMatchBundlesFromKv();
}

function aggregateCombat(
  bundles: Awaited<ReturnType<typeof loadPublicMatchBundles>>
) {
  const map = new Map<string, Acc>();
  const touch = (nick: string) => {
    const k = nickKey(nick);
    if (!k) return null;
    if (!map.has(k)) map.set(k, emptyAcc(nick.trim()));
    return map.get(k)!;
  };

  for (const { players } of bundles) {
    if (!players) continue;
    const rows =
      players.total ||
      players.players ||
      [...(players.teamA || []), ...(players.teamB || [])];
    const seen = new Set<string>();
    for (const p of rows || []) {
      if (!p?.nick) continue;
      const row = touch(p.nick);
      if (!row) continue;
      const k = nickKey(p.nick);
      if (!seen.has(k)) {
        seen.add(k);
        row.games += 1;
        if (p.won === true) row.wins += 1;
      }
      row.res += n(p.res);
      row.nok += n(p.nok);
      row.kills += n(p.kills);
      row.deaths += n(p.deaths);
      row.dmg += n(p.dmg);
      row.vehicleKills += n((p as StatRow).vehicleKills);
      if (p.nick.trim() && !row.nick) row.nick = p.nick.trim();
    }
    const mvp = mvpFromPlayers(players);
    const bump = (list: string[] | undefined, field: keyof Acc) => {
      for (const nick of list || []) {
        const row = touch(nick);
        if (!row) continue;
        (row[field] as number) += 1;
      }
    };
    bump(mvp.medic, "mvpMedic");
    bump(mvp.killer, "mvpKiller");
    // War-Score / боевой счёт — не считаем на паблике (нет достоверного табло)
    bump(mvp.armor || mvp.antiDeath, "mvpArmor");
  }
  return map;
}

export type PublicMvpCounts = {
  medic: number;
  killer: number;
  armor: number;
};

const MVP_INDEX_REL = "public/mvp-index.json";
const MVP_INDEX_FRESH_MS = 120_000;

function mvpIndexFromCombat(
  combat: Map<string, Acc>
): Record<string, PublicMvpCounts> {
  const out: Record<string, PublicMvpCounts> = {};
  for (const [k, row] of combat) {
    if (!row.mvpMedic && !row.mvpKiller && !row.mvpArmor) continue;
    out[k] = {
      medic: row.mvpMedic,
      killer: row.mvpKiller,
      armor: row.mvpArmor,
    };
  }
  return out;
}

/** Медали паблика по всем игрокам. Таблица /public режет топ-500, профиль — нет. */
async function buildPublicMvpIndex(): Promise<Record<string, PublicMvpCounts>> {
  const bundles = await loadPublicMatchBundles();
  return mvpIndexFromCombat(aggregateCombat(bundles));
}

/** Disk shared across PM2 workers — no per-worker unstable_cache stampede. */
async function loadPublicMvpIndex(): Promise<Record<string, PublicMvpCounts>> {
  // Страница читает готовый индекс. Пересборку лестницы запрос не запускает.
  const { readSnapshot } = await import("@/lib/diskSnapshot");
  const hit = await readSnapshot<Record<string, PublicMvpCounts>>(MVP_INDEX_REL);
  return hit?.data && typeof hit.data === "object" ? hit.data : {};
}

async function persistMvpIndexFromCombat(
  combat: Map<string, Acc>
): Promise<void> {
  try {
    await writeSnapshot(MVP_INDEX_REL, mvpIndexFromCombat(combat));
  } catch {
    /* warm/rating still returns without disk */
  }
}

export async function publicMvpCountsForNick(
  nick: string
): Promise<PublicMvpCounts> {
  const empty: PublicMvpCounts = { medic: 0, killer: 0, armor: 0 };
  const clean = String(nick || "").trim();
  if (!clean) return empty;
  const { publicRpLookupNick, collisionBySiteNick } = await import(
    "@/lib/nickCollisions"
  );
  const lookupNick = publicRpLookupNick(
    clean,
    collisionBySiteNick(clean)?.steamId
  );
  const want = nickKey(lookupNick);
  if (!want) return empty;
  const idx = await loadPublicMvpIndex();
  return idx[want] || empty;
}

async function buildPublicRatingTableUncached(
  limit = 500,
  clanTag = ""
): Promise<{
  rows: PublicCombatRow[];
  matches: number;
  updatedAt: string;
}> {
  const [bundles, att, rpBoard, users, patchBySteam] = await Promise.all([
    loadPublicMatchBundles(),
    buildPublicAttendanceLeaderboard(2000),
    buildPublicRpLeaderboard(),
    prisma.user.findMany({
      where: { profileComplete: true, nick: { not: null } },
      select: {
        nick: true,
        steamId: true,
        clanMemberships: {
          select: { clan: { select: { tag: true, isExternal: true } } },
        },
      },
    }),
    import("@/lib/nickPatchesCache").then((m) => m.loadNickPatchBySteam()),
  ]);

  const combat = aggregateCombat(bundles);
  // Side-write for profile MVP lookups — same walk, shared disk for all workers.
  void persistMvpIndexFromCombat(combat);
  const clanByNick = new Map<string, string>();
  const steamByNick = new Map<string, string>();
  for (const u of users) {
    if (!u.nick) continue;
    const k = nickKey(u.nick);
    const memberships = u.clanMemberships || [];
    const real = memberships.find((m) => m.clan && !m.clan.isExternal && m.clan.tag);
    const tag = (real || memberships.find((m) => m.clan?.tag))?.clan?.tag;
    if (tag) clanByNick.set(k, tag);
    if (u.steamId) steamByNick.set(k, u.steamId);
  }

  const attByNick = new Map(att.map((a) => [nickKey(a.nick), a]));
  const attBySteam = new Map(att.map((a) => [a.steamId, a]));
  const rpByNick = new Map(rpBoard.rows.map((r) => [nickKey(r.nick), r]));

  type Merge = {
    nick: string;
    steamId: string | null;
    hasProfile: boolean;
    days: number;
    combatKey: string | null;
    rpKey: string | null;
  };
  const merged = new Map<string, Merge>();

  const put = (key: string, patch: Partial<Merge> & { nick: string }) => {
    const cur = merged.get(key) || {
      nick: patch.nick,
      steamId: null,
      hasProfile: false,
      days: 0,
      combatKey: null,
      rpKey: null,
    };
    merged.set(key, {
      nick: patch.nick || cur.nick,
      steamId: patch.steamId ?? cur.steamId,
      hasProfile: Boolean(patch.hasProfile || cur.hasProfile),
      days: Math.max(cur.days, patch.days || 0),
      combatKey: patch.combatKey ?? cur.combatKey,
      rpKey: patch.rpKey ?? cur.rpKey,
    });
  };

  // Rating universe = players with combat/RP from history-linked ledger.
  // Attendance only enriches days/steam for those players (no empty filler rows).
  for (const [ck, c] of combat) {
    const steam = steamByNick.get(ck);
    const attHit = steam
      ? attBySteam.get(steam)
      : attByNick.get(ck);
    const key = attHit?.steamId || steam || `nick:${ck}`;
    put(key, {
      nick: attHit?.nick || c.nick,
      steamId: attHit?.steamId || steam || null,
      hasProfile: attHit?.hasProfile || Boolean(steam),
      days: attHit?.days || 0,
      combatKey: ck,
    });
  }

  for (const [rk, r] of rpByNick) {
    const steam = steamByNick.get(rk);
    const attHit = steam
      ? attBySteam.get(steam)
      : attByNick.get(rk);
    const key = attHit?.steamId || steam || `nick:${rk}`;
    put(key, {
      nick: attHit?.nick || r.nick,
      steamId: attHit?.steamId || steam || null,
      hasProfile: attHit?.hasProfile || Boolean(steam),
      days: attHit?.days || 0,
      rpKey: rk,
    });
  }

  const rows: PublicCombatRow[] = [];
  for (const m of merged.values()) {
    const c = m.combatKey ? combat.get(m.combatKey) : undefined;
    const rp = m.rpKey
      ? rpByNick.get(m.rpKey)
      : rpByNick.get(nickKey(m.nick));
    const games = c?.games || 0;
    const wins = c?.wins || 0;
    const kills = c?.kills || 0;
    const deaths = c?.deaths || 0;
    const rpVal = rp?.rp ?? null;
    const rank =
      rp != null
        ? { label: rp.rankLabel, key: rp.rankKey }
        : rpVal != null
          ? (() => {
              const r = rpRankFromScore(rpVal);
              return { label: r.label, key: r.rankKey };
            })()
          : { label: "—", key: "iron" };
    rows.push({
      place: 0,
      nick: m.nick,
      steamId: m.steamId,
      clan: clanByNick.get(nickKey(m.nick)) || "—",
      rp: rpVal,
      rankLabel: rank.label,
      rankKey: rank.key,
      games,
      wins,
      winPct: games > 0 ? Math.round((1000 * wins) / games) / 10 : null,
      res: c?.res || 0,
      nok: c?.nok || 0,
      kills,
      deaths,
      kd: deaths > 0 ? Math.round((kills / deaths) * 100) / 100 : kills,
      dmg: Math.round(c?.dmg || 0),
      vehicleKills: c?.vehicleKills || 0,
      mvpMedic: c?.mvpMedic || 0,
      mvpKiller: c?.mvpKiller || 0,
      mvpDamage: c?.mvpDamage || 0,
      mvpArmor: c?.mvpArmor || 0,
      days: m.days,
      hasProfile: m.hasProfile,
      nickPatch: m.steamId
        ? patchBySteam.get(m.steamId)?.patchId || null
        : null,
      nickStyle: m.steamId
        ? patchBySteam.get(m.steamId)?.styleId || null
        : null,
    });
  }

  rows.sort((a, b) => {
    const ar = a.rp == null ? -1e9 : a.rp;
    const br = b.rp == null ? -1e9 : b.rp;
    if (ar !== br) return br - ar;
    if (
      b.mvpMedic + b.mvpKiller + b.mvpArmor !==
      a.mvpMedic + a.mvpKiller + a.mvpArmor
    ) {
      return (
        b.mvpMedic +
        b.mvpKiller +
        b.mvpArmor -
        (a.mvpMedic + a.mvpKiller + a.mvpArmor)
      );
    }
    if (b.days !== a.days) return b.days - a.days;
    return a.nick.localeCompare(b.nick, "ru");
  });

  rows.forEach((r, i) => {
    r.place = i + 1;
  });

  const want = clanTag.trim().toUpperCase();
  const filtered = want
    ? rows.filter((r) => r.clan.toUpperCase() === want)
    : rows.slice(0, limit);

  return {
    rows: filtered,
    matches: bundles.filter((b) => b.players).length,
    updatedAt: new Date().toISOString(),
  };
}

/** Per-process single-flight — cluster stampede still covered by publicRatingPageCache disk. */
const tableInflight = new Map<
  string,
  Promise<{ rows: PublicCombatRow[]; matches: number; updatedAt: string }>
>();

/** Cached hot path — avoid re-parsing public ladder on every /public hit. */
export async function buildPublicRatingTable(
  limit = 500,
  clanTag = ""
): Promise<{
  rows: PublicCombatRow[];
  matches: number;
  updatedAt: string;
}> {
  const tag = clanTag.trim().toUpperCase();
  const flightKey = `${limit}:${tag}`;
  const run = () => {
    const hit = tableInflight.get(flightKey);
    if (hit) return hit;
    const job = buildPublicRatingTableUncached(limit, tag).finally(() => {
      tableInflight.delete(flightKey);
    });
    tableInflight.set(flightKey, job);
    return job;
  };
  try {
    const cached = unstable_cache(
      run,
      // bump when public RP source-of-truth / formula changes
      ["public-rating-table-v6-clan", String(limit), tag],
      { revalidate: 120 }
    );
    return await cached();
  } catch (err) {
    // Cron/tsx вне Next: incrementalCache отсутствует — считаем напрямую.
    const msg = err instanceof Error ? err.message : String(err);
    if (/incrementalCache missing/i.test(msg)) return run();
    throw err;
  }
}

function stripLeadingClanTag(nick: string): string {
  return String(nick || "")
    .replace(/^[\[【〔][^\]】〕]*[\]】〕]\s*/u, "")
    .trim();
}

export async function buildPlayerPublicCombatStats(
  nick: string,
  opts?: { steamId?: string | null }
): Promise<PlayerPublicCombatStats | null> {
  const clean = String(nick || "").trim();
  if (!clean) return null;
  const {
    publicRpLookupNick,
    collisionBySiteNick,
    collisionBySteamId,
    loadSteamAngelSpawnMs,
    angelSteamOwnsMatchExclusive,
    ALL_ANGEL_STEAM_IDS,
  } = await import("@/lib/nickCollisions");
  const collision =
    collisionBySteamId(opts?.steamId) || collisionBySiteNick(clean);
  const lookupNick = publicRpLookupNick(clean, collision?.steamId);
  const want = nickKey(lookupNick);
  const angelSpawns = collision?.steamId
    ? await loadSteamAngelSpawnMs(collision.steamId, "TPUB")
    : null;
  const angelRivals = collision?.steamId
    ? await Promise.all(
        ALL_ANGEL_STEAM_IDS.filter((sid) => sid !== collision.steamId).map(
          async (sid) => ({
            steamId: sid,
            spawns: await loadSteamAngelSpawnMs(sid, "TPUB"),
          })
        )
      )
    : [];
  const angelMatchOk = (date: string, hm: string | null | undefined) => {
    if (!collision?.steamId) return true;
    return angelSteamOwnsMatchExclusive(
      collision.steamId,
      angelSpawns,
      date,
      hm,
      angelRivals
    );
  };

  // Aliases: current nick + stripped tag + Steam nick history (unregistered change nicks a lot).
  const aliasNicks = new Set<string>();
  const addAlias = (n: string) => {
    const raw = String(n || "").trim();
    if (!raw) return;
    aliasNicks.add(raw);
    const stripped = stripLeadingClanTag(raw);
    if (stripped) aliasNicks.add(stripped);
  };
  addAlias(clean);
  addAlias(lookupNick);
  if (opts?.steamId && STEAM_RE_LOCAL.test(opts.steamId)) {
    try {
      const { listSteamNickHistory } = await import("@/lib/steamNickHistory");
      const hist = await listSteamNickHistory(opts.steamId, clean);
      for (const row of hist) addAlias(row.nick);
    } catch {
      /* ignore */
    }
  }

  // Fast path: aggregate from slim ladder player.matches (no full-table rebuild).
  // Steam-first: one s# lookup. Alias fan-out only when steam row is empty/missing
  // (legacy nick keys / unregistered nick changes).
  const { lookupPlayerPublicRp } = await import("@/lib/publicRp");
  const sid = collision?.steamId || opts?.steamId || null;
  const [primary, att] = await Promise.all([
    lookupPlayerPublicRp(lookupNick, { steamId: sid }).catch(() => null),
    buildPublicAttendanceLeaderboard(500).catch(
      () => [] as { nick: string; days: number }[]
    ),
  ]);
  let playersByAlias: Array<Awaited<ReturnType<typeof lookupPlayerPublicRp>>> =
    primary ? [primary] : [];
  const primaryMatches = (primary?.matches || []).length;
  // Alias fan-out only if Steam row empty. With steamId: keep only rows that
  // are tagged with the same Steam (no plain «Игорь»/«Никита» collisions).
  if (!primaryMatches && aliasNicks.size > 1) {
    const extras = await Promise.all(
      [...aliasNicks]
        .filter((alias) => nickKey(alias) !== want)
        .slice(0, 6)
        .map(async (alias) => {
          const key = publicRpLookupNick(alias, sid);
          return lookupPlayerPublicRp(key, sid ? { steamId: sid } : undefined).catch(
            () => null
          );
        })
    );
    playersByAlias = [primary, ...extras].filter((p) => {
      if (!p) return false;
      if (!sid) return true;
      const rowSid = String((p as { steamId?: string }).steamId || "").trim();
      return rowSid === sid;
    });
  }
  // Prefer live Steam / non-empty rows over ghost nick stubs (rp=1000, 0 games).
  const rankPlayer = (
    list: Array<Awaited<ReturnType<typeof lookupPlayerPublicRp>>>
  ) => {
    const scored = list
      .filter((p): p is NonNullable<typeof p> => !!p)
      .map((p) => {
        const games = Array.isArray(p.matches) ? p.matches.length : 0;
        const ghost =
          games <= 0 &&
          Math.abs(Number(p.rp) - 1000) < 0.05 &&
          !String((p as { steamId?: string }).steamId || "").trim();
        const nickHit = nickKey(p.nick) === want ? 1 : 0;
        return { p, ghost, games, nickHit };
      })
      .sort(
        (a, b) =>
          Number(a.ghost) - Number(b.ghost) ||
          b.nickHit - a.nickHit ||
          b.games - a.games ||
          Number(b.p.rp) - Number(a.p.rp)
      );
    return scored[0]?.p || null;
  };
  const player = rankPlayer(playersByAlias);
  const days =
    att.find((a) => {
      const ak = nickKey(a.nick);
      if (ak === want || ak === nickKey(clean)) return true;
      for (const alias of aliasNicks) {
        if (ak === nickKey(alias) || ak === nickKey(stripLeadingClanTag(alias))) {
          return true;
        }
      }
      return false;
    })?.days || 0;

  type SlimM = {
    id?: string;
    date?: string;
    net?: unknown;
    kills?: unknown;
    deaths?: unknown;
    revives?: unknown;
    noks?: unknown;
    dmg?: number;
    vehicleKills?: number;
    won?: boolean | null;
  };
  const matchById = new Map<string, SlimM>();
  for (const p of playersByAlias) {
    for (const m of (p?.matches || []) as SlimM[]) {
      if (m?.id) matchById.set(String(m.id), m);
    }
  }
  // BB / Алан / ALPHA ·8062 на табло все plain «angel» — общий ledger, режем по Steam.
  if (
    collision?.steamId &&
    ALL_ANGEL_STEAM_IDS.includes(collision.steamId) &&
    lookupNick.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") !== "angel"
  ) {
    const plain = await lookupPlayerPublicRp("angel").catch(() => null);
    for (const m of (plain?.matches || []) as SlimM[]) {
      if (!m?.id || matchById.has(String(m.id))) continue;
      matchById.set(String(m.id), m);
    }
  }
  const rawMatches = [...matchById.values()];
  const matches = collision?.steamId
    ? rawMatches.filter((m) => {
        const id = String(m.id || "");
        const parsed = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})-/.exec(id);
        const date =
          String(m.date || "").slice(0, 10) ||
          (parsed
            ? `${parsed[1]}-${parsed[2]}-${parsed[3]}`
            : "");
        const hm = parsed ? `${parsed[4]}:${parsed[5]}` : null;
        return date ? angelMatchOk(date, hm) : false;
      })
    : rawMatches;
  if (matches.length) {
    let kills = 0;
    let deaths = 0;
    let res = 0;
    let nok = 0;
    let dmg = 0;
    let vehicleKills = 0;
    let wins = 0;
    let losses = 0;
    let netSum = 0;
    let netHits = 0;
    for (const m of matches) {
      kills += countStat(m.kills);
      deaths += countStat(m.deaths);
      res += countStat(m.revives);
      nok += Math.max(countStat(m.noks), countStat(m.kills));
      dmg += Number(m.dmg) || 0;
      vehicleKills += Math.max(0, Math.floor(Number(m.vehicleKills) || 0));
      // W–L = победа команды, не знак личного ΔRP.
      if (m.net != null && Number.isFinite(Number(m.net))) {
        netSum += Number(m.net);
        netHits += 1;
      }
      if (m.won === true) wins += 1;
      else if (m.won === false) losses += 1;
    }
    const games = matches.length;
    const mvp = await publicMvpCountsForNick(clean).catch(() => ({
      medic: 0,
      killer: 0,
      armor: 0,
    }));
    // Colliding «angel»: RP только из каток этого Steam, не из общего ledger.
    let rpVal: number | null = player?.rp ?? null;
    let rankLabel: string | null = player?.rankLabel ?? null;
    let rankKey: string | null = player?.rankKey ?? null;
    // Recalc from this Steam's nets even when nickCollisions miss the player
    // (site nick «Игорь» vs tablo «.hate2wait»).
    if (sid && netHits > 0) {
      const { loadPublicRpLadder } = await import("@/lib/publicRp");
      const ladder = await loadPublicRpLadder().catch(() => null);
      const startRp = Number(ladder?.startRp) || 1000;
      const step = Number(ladder?.step) || 150;
      const radiant3Max = Number(ladder?.radiant3Max) || 4950;
      rpVal = Math.round((startRp + netSum) * 10) / 10;
      const rk = rpRankFromScore(rpVal, step, radiant3Max);
      rankLabel = rk.label;
      rankKey = rk.rankKey;
    }
    return {
      nick: player?.nick || clean,
      matches: games,
      wins,
      losses,
      kills,
      deaths,
      dmg: Math.round(dmg),
      res,
      nok,
      kd: deaths > 0 ? Math.round((kills / deaths) * 100) / 100 : kills,
      avgKills: games ? Math.round((kills / games) * 10) / 10 : 0,
      avgDmg: games ? Math.round(dmg / games) : 0,
      winrate: games ? Math.round((wins / games) * 1000) / 10 : 0,
      vehicleKills,
      mvpDamage: 0,
      mvpKiller: mvp.killer,
      mvpMedic: mvp.medic,
      mvpArmor: mvp.armor,
      days,
      rp: rpVal,
      rankLabel,
      rankKey,
      predatorPlace: player?.predatorPlace ?? null,
      resultCanon: "rp-net-v1",
    };
  }

  // Fallback: full table (MVP badges) — cached 2 min.
  // Plain nickKey «keech» в DB может быть stub (rp 1000 / games 0), канон — s#steam.
  const table = await buildPublicRatingTable(500);
  const bySteam = sid
    ? table.rows.find((r) => String(r.steamId || "").trim() === sid)
    : undefined;
  const byNick = table.rows.find((r) => nickKey(r.nick) === want);
  const row = bySteam || byNick;
  if (!row) {
    return {
      nick: clean,
      matches: 0,
      wins: 0,
      losses: 0,
      kills: 0,
      deaths: 0,
      dmg: 0,
      res: 0,
      nok: 0,
      kd: 0,
      avgKills: 0,
      avgDmg: 0,
      winrate: 0,
      vehicleKills: 0,
      mvpDamage: 0,
      mvpKiller: 0,
      mvpMedic: 0,
      mvpArmor: 0,
      days,
      rp: player?.rp ?? null,
      rankLabel: player?.rankLabel ?? null,
      rankKey: player?.rankKey ?? null,
      predatorPlace: player?.predatorPlace ?? null,
    };
  }
  const losses = Math.max(0, row.games - row.wins);
  return {
    nick: row.nick,
    matches: row.games,
    wins: row.wins,
    losses,
    kills: row.kills,
    deaths: row.deaths,
    dmg: Math.round(row.dmg),
    res: row.res,
    nok: row.nok,
    kd: row.kd,
    avgKills: row.games ? Math.round((row.kills / row.games) * 10) / 10 : 0,
    avgDmg: row.games ? Math.round(row.dmg / row.games) : 0,
    winrate: row.winPct ?? 0,
    vehicleKills: row.vehicleKills,
    mvpDamage: row.mvpDamage,
    mvpKiller: row.mvpKiller,
    mvpMedic: row.mvpMedic,
    mvpArmor: row.mvpArmor,
    days: row.days || days,
    // Slim s# overlay wins over nick stub in the table.
    rp: player?.rp ?? row.rp,
    rankLabel: player?.rankLabel ?? row.rankLabel,
    rankKey: player?.rankKey ?? row.rankKey,
    predatorPlace: player?.predatorPlace ?? row.predatorPlace ?? null,
    resultCanon: "rp-net-v1",
  };
}

export async function lookupPublicProfileSummary(nick: string) {
  const [combat, rp] = await Promise.all([
    buildPlayerPublicCombatStats(nick),
    lookupPlayerPublicRp(nick),
  ]);
  return { combat, rp };
}
