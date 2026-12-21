/**
 * Public (PB1) Respect Points — same ladder UI as train RP.
 *
 * The public RP number lives in Postgres (`RpLadderPlayer` / `RpMeta`).
 * Home, /public and the profile all read that row. The JSON ladder is only
 * what the scorer writes before it copies the number into the database.
 * Drilldown events still come from data/public/rp-ledger.json.
 *
 * Do NOT read kv-cache / KV / github.io mirrors — those caused Farvort-class desync.
 * Full ledger is NEVER kept in process memory (JSON.parse residency blows RAM).
 */
import { type RpLeaderRow, type RpLedger, type RpPlayer } from "@/lib/trainRp";
import {
  loadPublicRpFirstFromDb,
  loadPublicRpOneFromDb,
  loadPublicRpTopFromDb,
  loadPublicRpUpdatedAt,
} from "@/lib/rpDbRead";
import {
  collisionBySiteNick,
  collisionBySteamId,
  publicRpLookupNick,
} from "@/lib/nickCollisions";

const FULL_PLAYER_TTL_MS = 120_000;
/** Held only while RpMeta.updatedAt is unchanged. A new score bumps the stamp. */
let ladderMem: { stamp: string; data: RpLedger | null } | null = null;
/** Per-nick drilldown extracts — do not keep full ledger resident. */
const fullPlayerMem = new Map<string, { at: number; data: RpPlayer | null }>();

function nickKey(n: string) {
  return String(n || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
}

/** Public rating starts 2026-10-03; reject pre-epoch / non-history ledgers. */
const PUBLIC_RP_EPOCH = (process.env.PUBLIC_RP_EPOCH || "2026-10-03").trim();

function isCurrentPublicLedger(data: RpLedger | null | undefined): boolean {
  if (!data) return false;
  const nPlayers = data.players ? Object.keys(data.players).length : 0;
  if (!nPlayers && !(data.leaderboard?.length ?? 0)) return false;
  if (data.historyOnly && data.epoch && data.epoch >= PUBLIC_RP_EPOCH) {
    return true;
  }
  const matches = data.matches || [];
  if (!matches.length) return false;
  if (matches.some((m) => m.date && m.date < PUBLIC_RP_EPOCH)) return false;
  return matches.every((m) => !m.date || m.date >= PUBLIC_RP_EPOCH);
}

async function readJsonFile(path: string): Promise<RpLedger | null> {
  try {
    const { readFile } = await import("fs/promises");
    return JSON.parse(await readFile(path, "utf8")) as RpLedger;
  } catch {
    return null;
  }
}

/**
 * Canonical public RP files only: `data/public/rp-*.json` under the platform cwd.
 * No multi-path "freshest wins" — one writer, one reader path.
 */
async function loadCanonicalPublicJson(
  fileName: "rp-ladder.json" | "rp-ledger.json"
): Promise<RpLedger | null> {
  const { join } = await import("path");
  const path = join(process.cwd(), "data", "public", fileName);
  const data = await readJsonFile(path);
  if (!data || !isCurrentPublicLedger(data)) return null;
  return data;
}

/**
 * Slim public ladder for combat / history.
 * Prefer canonical JSON (~28MB). Never fall back to loading all PUBLIC rows ×
 * matchesJson from Postgres — that OOMs PM2 workers and took /public down with 500.
 * RP numbers on boards are overlaid from DB separately (`loadPublicRpTopFromDb`).
 */
export async function loadPublicRpLadder(): Promise<RpLedger | null> {
  // Static import — dynamic `import("@/lib/rpDbRead")` was resolving to a
  // webpack chunk where named exports were not functions → HTTP 500 on /public.
  const stamp = await loadPublicRpUpdatedAt();
  if (ladderMem && stamp && ladderMem.stamp === stamp) return ladderMem.data;

  try {
    const fromFile = await loadCanonicalPublicJson("rp-ladder.json");
    if (fromFile?.players && Object.keys(fromFile.players).length) {
      ladderMem = {
        stamp: stamp || fromFile.updatedAt || "",
        data: fromFile,
      };
      return fromFile;
    }
  } catch (e) {
    console.warn("[publicRp] ladder file skip", e);
  }

  // File missing/corrupt: degrade. Do NOT loadPublicRpLadderFromDb on the request path.
  console.warn("[publicRp] slim ladder unavailable — refusing DB full-load");
  ladderMem = null;
  return null;
}

/** Cron/worker warm: touch slim ladder into process RAM (never full ledger). */
export async function warmPublicRpCaches(): Promise<{
  ladder: boolean;
  players: number;
}> {
  const data = await loadPublicRpLadder();
  return {
    ladder: Boolean(data?.leaderboard?.length),
    players: data?.leaderboard?.length || 0,
  };
}

/**
 * Full ledger — drilldown only. No process-wide cache (file can be 80MB+ on disk;
 * JSON.parse residencies are several× that). Prefer {@link extractPublicRpPlayerFromLedger}.
 */
export async function loadPublicRpLedger(): Promise<RpLedger | null> {
  return loadCanonicalPublicJson("rp-ledger.json");
}

async function publicRpStoreReady(): Promise<boolean> {
  try {
    const { readFile } = await import("fs/promises");
    const { join } = await import("path");
    const raw = await readFile(
      join(process.cwd(), "data", "public", "rp-store", "index.json"),
      "utf8"
    );
    const doc = JSON.parse(raw) as { ready?: boolean };
    return Boolean(doc?.ready);
  } catch {
    return false;
  }
}

/** One player from the sharded store. Never JSON.parse the whole ledger. */
async function extractPublicRpPlayerFromLedger(
  key: string
): Promise<RpPlayer | null> {
  const rawKey = String(key || "").trim();
  if (!rawKey) return null;
  const { join } = await import("path");
  const { readFile } = await import("fs/promises");
  if (await publicRpStoreReady()) {
    const hex = Buffer.from(rawKey, "utf8").toString("hex");
    try {
      const raw = await readFile(
        join(
          process.cwd(),
          "data",
          "public",
          "rp-store",
          "players",
          `${hex}.json`
        ),
        "utf8"
      );
      return JSON.parse(raw) as RpPlayer;
    } catch {
      return null;
    }
  }
  const want = nickKey(rawKey);
  if (!want) return null;
  const { extractRpPlayerAt } = await import("@/lib/rpPlayerExtract");
  return extractRpPlayerAt(
    join(process.cwd(), "data", "public", "rp-ledger.json"),
    want
  );
}

/** Home / boards: light DB board first — never require full matchesJson ladder. */
export async function buildPublicRpLeaderboard(): Promise<{
  rows: RpLeaderRow[];
  players: number;
  matches: number;
  updatedAt: string;
  available: boolean;
}> {
  try {
    const [board, stamp] = await Promise.all([
      loadPublicRpTopFromDb(500),
      loadPublicRpUpdatedAt(),
    ]);
    if (board.length) {
      const rows: RpLeaderRow[] = board.map((r, i) => ({
        nick: r.nick,
        rp: r.rp,
        rankLabel: r.predatorPlace
          ? `PREDATOR #${r.predatorPlace}`
          : r.rankLabel,
        rankKey: r.predatorPlace ? "predator" : r.rankKey,
        predatorPlace: r.predatorPlace ?? null,
        place: i + 1,
        games: 0,
      }));
      return {
        rows,
        players: rows.length,
        matches: 0,
        updatedAt: stamp || new Date().toISOString(),
        available: true,
      };
    }
  } catch (e) {
    console.warn("[publicRp] light board skip", e);
  }

  // No full slim-ladder parse for boards — file is ~28MB × workers.
  return {
    rows: [],
    players: 0,
    matches: 0,
    updatedAt: new Date().toISOString(),
    available: false,
  };
}

function publicLookupKeys(
  nick: string,
  steamId?: string | null
): string[] {
  const out: string[] = [];
  const steam = String(steamId || "").trim();
  if (/^7656\d{13}$/.test(steam)) {
    out.push(`s#${steam}`);
    out.push(`angel#${steam}`);
  }
  if (/^7656\d{13}$/.test(String(nick || "").trim())) {
    out.push(`s#${String(nick).trim()}`);
  }
  const nk = nickKey(nick);
  if (nk) out.push(nk);
  const hit = collisionBySteamId(steam) || collisionBySiteNick(nick);
  if (hit?.steamId) {
    out.push(`s#${hit.steamId}`);
    out.push(`angel#${hit.steamId}`);
    out.push(nickKey(hit.publicNick));
    out.push(nickKey(hit.siteNick));
  }
  const lookup = publicRpLookupNick(nick, steam || hit?.steamId);
  if (lookup) out.push(nickKey(lookup));
  return [...new Set(out.filter(Boolean))];
}

/**
 * Player public RP. Default = slim ladder (rp/rank + match counts).
 * Pass `{ full: true }` for drilldown (map/date/net + kill/death/revive events).
 * Slim matches are counts only — never use them for «детальный разбор».
 * Steam-first: tries `s#steam` then legacy nick keys.
 */
export async function lookupPlayerPublicRp(
  nick: string,
  opts?: { full?: boolean; steamId?: string | null }
): Promise<RpPlayer | null> {
  const keys = publicLookupKeys(nick, opts?.steamId);
  const cacheKey = keys[0] || nickKey(nick);
  const wantSteam = String(opts?.steamId || "").trim();
  const hasWantSteam = /^7656\d{13}$/.test(wantSteam);
  const rowSteam = (p: RpPlayer) =>
    String((p as { steamId?: string }).steamId || "").trim();
  const matchCount = (p: RpPlayer | null | undefined) =>
    Array.isArray(p?.matches) ? p!.matches.length : 0;
  /** Legacy nick stub: startRp + 0 games — never beat a live s# row (.hate2wait). */
  const isGhostStub = (p: RpPlayer | null | undefined) =>
    !!p &&
    matchCount(p) <= 0 &&
    Math.abs(Number(p.rp) - 1000) < 0.05 &&
    !rowSteam(p);
  const betterRow = (a: RpPlayer | null, b: RpPlayer | null): RpPlayer | null => {
    if (!a) return b;
    if (!b) return a;
    if (isGhostStub(a) && !isGhostStub(b)) return b;
    if (isGhostStub(b) && !isGhostStub(a)) return a;
    const am = matchCount(a);
    const bm = matchCount(b);
    if (am !== bm) return bm > am ? b : a;
    return Number(b.rp) > Number(a.rp) ? b : a;
  };
  const pick = (ledger: RpLedger | null): RpPlayer | null => {
    if (!ledger?.players) return null;
    // Steam-first: s# / angel# win even with 0 matches — never fall through to
    // a colliding plain nick (Игорь / Никита) belonging to someone else.
    if (hasWantSteam) {
      for (const k of [`s#${wantSteam}`, `angel#${wantSteam}`]) {
        if (ledger.players[k]) return ledger.players[k];
      }
      for (const k of keys) {
        if (k === `s#${wantSteam}` || k === `angel#${wantSteam}`) continue;
        const direct = ledger.players[k];
        if (direct && rowSteam(direct) === wantSteam) return direct;
      }
      const want = new Set(keys.map(nickKey));
      for (const [pk, p] of Object.entries(ledger.players)) {
        if (rowSteam(p) !== wantSteam) continue;
        if (want.has(nickKey(pk)) || want.has(nickKey(p.nick))) return p;
        if (keys.includes(`s#${rowSteam(p)}`)) return p;
      }
      return null;
    }
    let best: RpPlayer | null = null;
    for (const k of keys) {
      const direct = ledger.players[k];
      if (direct) best = betterRow(best, direct);
    }
    // Same display nick may exist as both `.hate2wait` (ghost 1000) and s#steam
    // (live Diamond). Prefer the live row even when caller omitted steamId.
    const want = new Set(keys.map(nickKey));
    for (const [pk, p] of Object.entries(ledger.players)) {
      const sid = rowSteam(p);
      const sameNick =
        want.has(nickKey(pk)) || want.has(nickKey(p.nick));
      const sameSteam = !!(sid && keys.includes(`s#${sid}`));
      if (!sameNick && !sameSteam) continue;
      if (pk.startsWith("s#") || pk.startsWith("angel#") || sid) {
        best = betterRow(best, p);
        continue;
      }
      if (!isGhostStub(p)) best = betterRow(best, p);
    }
    return best;
  };

  const overlay = async (player: RpPlayer | null): Promise<RpPlayer | null> => {
    // Guard: webpack/tsx circular init can leave named imports undefined
    // («loadPublicRpFirstFromDb is not a function») — never throw, keep ledger row.
    const live =
      (typeof loadPublicRpFirstFromDb === "function"
        ? await loadPublicRpFirstFromDb(keys).catch(() => null)
        : null) ||
      (typeof loadPublicRpOneFromDb === "function"
        ? await loadPublicRpOneFromDb(player?.nick || nick).catch(() => null)
        : null);
    if (!live) return player;
    const baseMatches = Array.isArray(player?.matches) ? player!.matches.length : 0;
    const liveLooksEmpty =
      Math.abs(Number(live.rp) - 1000) < 0.05 && baseMatches > 0;
    // Never overwrite a real Steam/ledger row with a ghost nick stub (rp=1000, 0 games).
    if (liveLooksEmpty && player && Number(player.rp) !== Number(live.rp)) {
      return player;
    }
    const base: RpPlayer = player || {
      nick: live.nick,
      rp: live.rp,
      rankLabel: live.rankLabel,
      rankKey: live.rankKey,
      predatorPlace: live.predatorPlace,
      matches: [],
    };
    return {
      ...base,
      nick: live.nick || base.nick,
      rp: live.rp,
      rankLabel: live.rankLabel,
      rankKey: live.rankKey,
      predatorPlace: live.predatorPlace,
    };
  };

  if (opts?.full) {
    const hit = fullPlayerMem.get(cacheKey);
    if (hit && Date.now() - hit.at < FULL_PLAYER_TTL_MS) return overlay(hit.data);

    // Never JSON.parse the whole ledger (500MB+) — stream one player object.
    let found: RpPlayer | null = null;
    for (const k of keys) {
      found = await extractPublicRpPlayerFromLedger(k);
      if (found) break;
    }
    if (!found) {
      // Fallback: walk slim only for existence (counts, not kill arrays).
      found = pick(await loadPublicRpLadder());
      if (found) found = { ...found };
    }

    // Do not cache misses — a rewrite/race mid-read should retry next click.
    if (found) {
      found = (await overlay(found)) || found;
      fullPlayerMem.set(cacheKey, { at: Date.now(), data: found });
    }
    if (fullPlayerMem.size > 200) {
      const drop = [...fullPlayerMem.entries()]
        .sort((a, b) => a[1].at - b[1].at)
        .slice(0, 60);
      for (const [k] of drop) fullPlayerMem.delete(k);
    }
    return found;
  }
  return overlay(pick(await loadPublicRpLadder()));
}
