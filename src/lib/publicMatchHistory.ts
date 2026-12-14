/**
 * История матчей паблика (PB1+PB2) для профиля — аналог train match history.
 * Источник: slim public RP ladder (+ net) и опционально PublicMatch (счёт).
 */
import { prisma } from "@/lib/prisma";
import { loadPublicRpLadder, lookupPlayerPublicRp } from "@/lib/publicRp";
import { publicServerLabel } from "@/lib/publicMatches";
import { publicMatchServerOrFilter, publicServerUiLabel } from "@/lib/squadServers";
import { rpRankFromScore } from "@/lib/trainRp";
import {
  sortTrainHistoryNewestFirst,
  type TrainMatchHistoryRow,
} from "@/lib/homeTrainPwr";

function pad2(n: number) {
  return String(n).padStart(2, "0");
}

function parseMatchId(id: string): {
  ymd: string;
  dateLabel: string;
  hm: string;
  mapSlug: string;
} | null {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})-(.+)$/i.exec(String(id || ""));
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  return {
    ymd: `${m[1]}-${m[2]}-${m[3]}`,
    dateLabel: `${pad2(d)}.${pad2(mo)}.${y}`,
    hm: `${m[4]}:${m[5]}`,
    mapSlug: String(m[6] || "").toLowerCase().replace(/[^a-z0-9]+/g, ""),
  };
}

function mapSlugFromName(name: string): string {
  return String(name || "")
    .toLowerCase()
    .replace(/\s+(raas|aas|invasion|skirmish|tc|seed).*$/i, "")
    .replace(/[^a-z0-9]+/g, "");
}

type ScoreHit = {
  slug: string;
  endedMs: number;
  /** Сторона (USA / WPMC…), не юнит «112th…». */
  faction1: string;
  score1: number;
  faction2: string;
  score2: number;
  winnerTeam: number;
  serverLabel: string;
};

/** Для счёта в профиле — faction*Side; юнит только если стороны нет. */
function sideOrUnit(
  side: string | null | undefined,
  unit: string | null | undefined,
): string {
  const s = String(side || "").trim();
  if (s) return s;
  return String(unit || "").trim() || "—";
}

async function loadPublicScoresByDay(
  ymds: string[]
): Promise<Map<string, ScoreHit[]>> {
  const uniq = [...new Set(ymds.filter(Boolean))];
  const out = new Map<string, ScoreHit[]>();
  if (!uniq.length) return out;

  const ors = uniq.map((ymd) => {
    const start = new Date(`${ymd}T00:00:00+03:00`);
    const end = new Date(`${ymd}T23:59:59.999+03:00`);
    return { endedAt: { gte: start, lte: end } };
  });

  const rows = await prisma.publicMatch.findMany({
    where: {
      AND: [
        { OR: publicMatchServerOrFilter() },
        { OR: ors },
      ],
    },
    select: {
      endedAt: true,
      mapName: true,
      layerName: true,
      faction1: true,
      faction1Side: true,
      score1: true,
      faction2: true,
      faction2Side: true,
      score2: true,
      winnerTeam: true,
      serverKey: true,
    },
  });

  for (const r of rows) {
    const ymd = r.endedAt.toLocaleDateString("en-CA", {
      timeZone: "Europe/Moscow",
    });
    const list = out.get(ymd) || [];
    list.push({
      slug: mapSlugFromName(r.mapName || r.layerName || ""),
      endedMs: r.endedAt.getTime(),
      faction1: sideOrUnit(r.faction1Side, r.faction1),
      score1: r.score1,
      faction2: sideOrUnit(r.faction2Side, r.faction2),
      score2: r.score2,
      winnerTeam: r.winnerTeam,
      serverLabel: publicServerLabel(r.serverKey),
    });
    out.set(ymd, list);
  }
  return out;
}

function addDay(ymd: string): string {
  const t = Date.parse(`${ymd}T12:00:00+03:00`);
  if (!Number.isFinite(t)) return ymd;
  return new Date(t + 24 * 60 * 60 * 1000).toLocaleDateString("en-CA", {
    timeZone: "Europe/Moscow",
  });
}

/** Id clock is MSK start. Attach the round that ended soon after that start. */
function pickScore(
  dayHits: ScoreHit[],
  mapSlug: string,
  mapName: string,
  startMs: number | null,
  preferServer?: string | null
): ScoreHit | null {
  if (!dayHits?.length) return null;
  const want = mapSlug || mapSlugFromName(mapName);
  let pool = dayHits;
  if (want) {
    const same = dayHits.filter(
      (h) => h.slug && (h.slug.includes(want) || want.includes(h.slug))
    );
    if (!same.length) return null;
    pool = same;
  }
  const prefer = publicServerUiLabel(preferServer) || preferServer || "";
  if (prefer === "PB1" || prefer === "PB2") {
    const sameSrv = pool.filter((h) => h.serverLabel === prefer);
    if (sameSrv.length) pool = sameSrv;
  }
  if (startMs == null) return pool.length === 1 ? pool[0] : null;
  const near = pool.filter(
    (h) => h.endedMs >= startMs - 20 * 60 * 1000 && h.endedMs <= startMs + 3 * 60 * 60 * 1000
  );
  if (!near.length) return null;
  near.sort(
    (a, b) => Math.abs(a.endedMs - startMs) - Math.abs(b.endedMs - startMs)
  );
  return near[0];
}

function serverFromMatchId(id: string): string {
  const raw = String(id || "").toLowerCase();
  if (raw.endsWith("-pb2") || raw.includes("-pb2-")) return "PB2";
  return "PB1";
}

type SlimM = {
  id?: string;
  net?: number;
  won?: boolean | null;
  kills?: number | unknown;
  deaths?: number | unknown;
  /** Slim ladder: `revives` / `noks`. Legacy: `res` / `nok`. */
  res?: number | unknown;
  revives?: number | unknown;
  nok?: number | unknown;
  noks?: number | unknown;
  map?: string;
  date?: string;
  server?: string;
};

function slimCombatCount(m: SlimM, ...keys: (keyof SlimM)[]): number {
  for (const key of keys) {
    const v = m[key];
    if (typeof v === "number" && Number.isFinite(v)) return Math.max(0, v);
    if (Array.isArray(v)) return v.length;
  }
  return 0;
}

/** История матчей паблика (PB1+PB2) с ΔRP (свежие сверху). */
export async function buildPlayerPublicMatchHistory(
  nick: string,
  opts?: { steamId?: string | null }
): Promise<TrainMatchHistoryRow[]> {
  const clean = String(nick || "").trim();
  if (!clean) return [];

  const {
    ALL_ANGEL_STEAM_IDS,
    collisionBySiteNick,
    collisionBySteamId,
    loadSteamAngelSpawnMs,
    publicRpLookupNick,
    angelSteamOwnsMatchExclusive,
  } = await import("@/lib/nickCollisions");
  const collision =
    collisionBySteamId(opts?.steamId) || collisionBySiteNick(clean);
  const lookupNick = publicRpLookupNick(clean, collision?.steamId);
  const steamId = collision?.steamId || opts?.steamId || null;

  const ladder = await loadPublicRpLadder();
  if (!ladder) return [];

  // Steam-first: s#steam row — без merge из plain «angel» и без spawn-фильтра.
  const player = await lookupPlayerPublicRp(lookupNick, { steamId });
  const matchMap = new Map<string, SlimM>();
  for (const m of (player?.matches || []) as SlimM[]) {
    if (m?.id) matchMap.set(String(m.id), m);
  }
  const hasSteamRow = Boolean(
    steamId &&
      (ladder.players?.[`s#${steamId}`] ||
        (player as { steamId?: string } | null)?.steamId === steamId)
  );
  // Legacy: BB / Алан / ALPHA ещё в общем «angel» — подмешиваем по spawn.
  if (
    !hasSteamRow &&
    collision?.steamId &&
    ALL_ANGEL_STEAM_IDS.includes(collision.steamId)
  ) {
    const angelSpawns = await loadSteamAngelSpawnMs(collision.steamId, "TPUB");
    const angelRivals = await Promise.all(
      ALL_ANGEL_STEAM_IDS.filter((sid) => sid !== collision.steamId).map(
        async (sid) => ({
          steamId: sid,
          spawns: await loadSteamAngelSpawnMs(sid, "TPUB"),
        })
      )
    );
    const plain = await lookupPlayerPublicRp("angel");
    for (const m of (plain?.matches || []) as SlimM[]) {
      if (!m?.id || matchMap.has(String(m.id))) continue;
      const parsed = parseMatchId(String(m.id));
      const date = String(m.date || parsed?.ymd || "");
      if (
        !angelSteamOwnsMatchExclusive(
          collision.steamId,
          angelSpawns,
          date,
          parsed?.hm,
          angelRivals
        )
      ) {
        continue;
      }
      matchMap.set(String(m.id), m);
    }
  }
  if (!matchMap.size) return [];

  const metaById = new Map(
    (ladder.matches || []).map((m) => [String(m.id), m] as const)
  );

  let rows = [...matchMap.values()]
    .filter((m) => m?.id)
    .map((m) => {
      const meta = metaById.get(String(m.id));
      const parsed = parseMatchId(String(m.id));
      const metaServer =
        (meta as { server?: string; serverKey?: string } | undefined)?.server ||
        (meta as { server?: string; serverKey?: string } | undefined)?.serverKey ||
        m.server ||
        serverFromMatchId(String(m.id));
      return {
        id: String(m.id),
        date: String(m.date || meta?.date || parsed?.ymd || ""),
        map: String(m.map || meta?.map || "—"),
        net: Number(m.net),
        hasNet: m.net != null && Number.isFinite(Number(m.net)),
        won: m.won === true ? true : m.won === false ? false : null,
        res: slimCombatCount(m, "revives", "res"),
        // Ноки ≥ килы: Wound (в т.ч. подняли) + orphan give-up без Wound.
        nok: Math.max(
          slimCombatCount(m, "noks", "nok"),
          slimCombatCount(m, "kills")
        ),
        kills: slimCombatCount(m, "kills"),
        deaths: slimCombatCount(m, "deaths"),
        server: publicServerLabel(String(metaServer)),
        parsed,
      };
    })
    .filter((m) => m.date);
  // Legacy plain-angel mix: spawn filter only when still reading shared nick row.
  if (
    !hasSteamRow &&
    collision?.steamId &&
    ALL_ANGEL_STEAM_IDS.includes(collision.steamId)
  ) {
    const angelSpawns = await loadSteamAngelSpawnMs(collision.steamId, "TPUB");
    const angelRivals = await Promise.all(
      ALL_ANGEL_STEAM_IDS.filter((sid) => sid !== collision.steamId).map(
        async (sid) => ({
          steamId: sid,
          spawns: await loadSteamAngelSpawnMs(sid, "TPUB"),
        })
      )
    );
    rows = rows.filter((m) =>
      angelSteamOwnsMatchExclusive(
        collision.steamId!,
        angelSpawns,
        m.date,
        m.parsed?.hm,
        angelRivals
      )
    );
  }

  // хронология для running RP
  rows.sort((a, b) => {
    const ta = `${a.date}T${a.parsed?.hm || "00:00"}`;
    const tb = `${b.date}T${b.parsed?.hm || "00:00"}`;
    return ta.localeCompare(tb);
  });

  const ymds = rows.flatMap((r) => [r.date, addDay(r.date)]);
  let scores = new Map<string, ScoreHit[]>();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      scores = await loadPublicScoresByDay(ymds);
      break;
    } catch {
      scores = new Map();
    }
  }

  const startRp = Number(ladder.startRp) || 1000;
  const step = Number(ladder.step) || 150;
  const radiant3Max = Number(ladder.radiant3Max) || 4950;
  // Лестница = старт + сумма сырых net. Округление на каждом шаге
  // разъезжается с шапкой (у bambozy 7168 вместо 7161).
  let running = startRp;
  let shownPrev = Math.round(startRp);
  const canRunRp = rows.every((r) => r.hasNet);

  const history: TrainMatchHistoryRow[] = [];
  for (const m of rows) {
    let rpDelta: number | null = null;
    let rpAfter: number | null = null;
    let rankLabel = "—";
    let rankKey = "iron";
    if (canRunRp && m.hasNet) {
      running += Number(m.net);
      const shown = Math.round(running);
      rpDelta = shown - shownPrev;
      shownPrev = shown;
      rpAfter = shown;
      const rk = rpRankFromScore(shown, step, radiant3Max);
      rankLabel = rk.label;
      rankKey = rk.rankKey;
    } else if (m.hasNet) {
      rpDelta = Math.round(m.net);
    }

    const startMs = m.parsed
      ? Date.parse(`${m.date}T${m.parsed.hm || "00:00"}:00+03:00`)
      : NaN;
    const dayHits = [
      ...(scores.get(m.date) || []),
      ...(scores.get(addDay(m.date)) || []),
    ];
    const score = pickScore(
      dayHits,
      m.parsed?.mapSlug || "",
      m.map,
      Number.isFinite(startMs) ? startMs : null,
      m.server
    );
    const metaScore = metaById.get(m.id) as
      | {
          score1?: number | null;
          score2?: number | null;
          faction1?: string;
          faction2?: string;
          server?: string;
          serverKey?: string;
        }
      | undefined;

    const dateLabel =
      m.parsed?.dateLabel ||
      (m.date.length >= 10
        ? `${m.date.slice(8, 10)}.${m.date.slice(5, 7)}.${m.date.slice(0, 4)}`
        : m.date);

    // Сервер — из id матча / лестницы. Счёт из PublicMatch не должен
    // перетирать PB2→PB1 при близких катках на одной карте.
    const serverLabel = publicServerLabel(
      String(
        m.server ||
          metaScore?.server ||
          metaScore?.serverKey ||
          score?.serverLabel ||
          "PB1"
      )
    );

    history.push({
      matchId: m.id,
      dateLabel,
      timeLabel: m.parsed?.hm || "—",
      map: m.map || "—",
      factionA: score
        ? String(score.faction1 || "—").toUpperCase()
        : String(metaScore?.faction1 || "—").toUpperCase(),
      ticketsA: score
        ? score.score1
        : metaScore?.score1 == null
          ? null
          : Number(metaScore.score1),
      factionB: score
        ? String(score.faction2 || "—").toUpperCase()
        : String(metaScore?.faction2 || "—").toUpperCase(),
      ticketsB: score
        ? score.score2
        : metaScore?.score2 == null
          ? null
          : Number(metaScore.score2),
      team: "—",
      winner: score
        ? score.winnerTeam === 1
          ? score.faction1
          : score.faction2
        : undefined,
      server: serverLabel,
      playersUrl: "", // паблик: разбор через RP ledger, не KV players
      // Результат = победа/поражение команды. ΔRP может быть минусом при победе.
      won: m.won === true ? true : m.won === false ? false : null,
      res: m.res,
      nok: m.nok,
      kills: m.kills,
      deaths: m.deaths,
      rpAfter,
      rpDelta,
      pwrAfter: rpAfter != null ? rpAfter : 0,
      pwrDelta: rpDelta != null ? rpDelta : 0,
      rankLabel,
      rankKey,
    });
  }

  // Align last row with official RP only when the running sum already matches.
  // Otherwise a stale/partial history gets a fake +1000 spike on the newest card.
  const official = Math.round(Number(player.rp));
  if (history.length && Number.isFinite(official)) {
    const last = history[history.length - 1];
    const shown =
      last.rpAfter == null || !Number.isFinite(Number(last.rpAfter))
        ? null
        : Math.round(Number(last.rpAfter));
    if (shown == null || Math.abs(shown - official) <= 5) {
      last.rpAfter = official;
      last.pwrAfter = official;
    }
    if (player.rankLabel) last.rankLabel = player.rankLabel;
    if (player.rankKey) last.rankKey = player.rankKey;
  }

  // RP running считали от старых к новым; витрина — свежие сверху.
  return sortTrainHistoryNewestFirst(history);
}
