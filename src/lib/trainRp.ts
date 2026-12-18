/**
 * Training Respect Points (RP) — visible ladder.
 * Hidden PWR is only a weight inside Die()/revive formulas (see rp-ledger.json).
 *
 * Hot paths use slim `rp-ladder.json` (~0.2MB). Full `rp-ledger.json` (~4MB)
 * is only for drilldown / event times. Prefer local VPS cache over github.io.
 */
import { loadKvJsonCached } from "@/lib/kvLocal";
import {
  sortRpMatchesNewestFirst,
  sortRpMatchesOldestFirst,
} from "@/lib/rpMatchSort";
import { formatYmdShort } from "@/lib/formatYmd";

export {
  rpMatchSortKey,
  sortRpMatchesNewestFirst,
  sortRpMatchesOldestFirst,
} from "@/lib/rpMatchSort";

export type RpMatchEvent = {
  time: string;
  /** Killer (Die/TK) or medic (Revive) */
  killer: string;
  /** Victim (Die/TK) or patient (Revive) */
  victim: string;
  killerPwr: number;
  victimPwr: number;
  delta: number;
  kind?:
    | "die"
    | "tk"
    | "revive"
    | "nok"
    | "vehicle_kill"
    | "vehicle_loss"
    | "vehicle_loss_driver"
    | "driver_share";
  teamkill?: boolean;
  /** Victim loss on nok (v2). */
  victimDelta?: number;
  dmg?: number;
  tickets?: number;
  vehicle?: string;
  weapon?: string;
  seat?: number;
  /** Human label for detail UI («потеря танк T72 (F2)»). */
  label?: string;
  reason?: string;
};

export {
  formatRpEventLabel,
  isVehicleRpEvent,
  vehicleClassRu,
  vehicleLabelRu,
  vehicleShortName,
} from "@/lib/rpVehicleLabels";

export type RpPlayerMatch = {
  id: string;
  map: string;
  date: string;
  /** Start time HH:MM for chronology. Training ids have no clock in the id. */
  time?: string;
  net: number;
  /** Enemy final kills (gained) */
  kills: RpMatchEvent[];
  /** Final deaths — enemy or TK victim (lost) */
  deaths: RpMatchEvent[];
  /** Own teamkills as killer (lost) */
  teamkills?: RpMatchEvent[];
  /** Medic revives this player performed (patient in victim field) */
  revives?: RpMatchEvent[];
  /** Knockdowns dealt (Wound). RP from cutover. */
  noks?: RpMatchEvent[];
  /** Knockdowns received (Wound as victim). */
  gotNoks?: RpMatchEvent[];
  /**
   * Vehicle RP rows for the drilldown «техника» column:
   * vehicle_kill (+) and vehicle_loss / vehicle_loss_driver (−).
   * Not kills and not infantry deaths.
   */
  vehicles?: RpMatchEvent[];
  /** Public: combat damage from KillingDamage on enemy Die/nok (TK excluded). */
  dmg?: number;
  /** Match net RP (slim public ladder). */
  net?: number;
  /** Public PB1: won the layer (from team assignment) */
  won?: boolean | null;
};

export type RpPlayer = {
  nick: string;
  rp: number;
  rankLabel: string;
  rankKey: string;
  roman?: string;
  predator?: boolean;
  predatorPlace?: number | null;
  matches: RpPlayerMatch[];
};

export type RpLeaderRow = {
  nick: string;
  rp: number;
  rankLabel: string;
  rankKey: string;
  predatorPlace?: number | null;
  place: number;
  games: number;
};

export type RpLedger = {
  version: number;
  startRp: number;
  step: number;
  radiant3Max: number;
  pMax: number;
  /** Public: rating epoch YYYY-MM-DD (ignore older log matches). */
  epoch?: string;
  /** Public: only matches linked to site match history. */
  historyOnly?: boolean;
  updatedAt?: string;
  matches: {
    id: string;
    map: string;
    date: string;
    netByNick: Record<string, number>;
    events: RpMatchEvent[];
    giveUpKills?: number;
    teamkills?: number;
    revives?: number;
  }[];
  players: Record<string, RpPlayer>;
  leaderboard: Omit<RpLeaderRow, "place" | "games">[];
};

/** Slim ladder — no Die/Revive event arrays. */
export type RpLadder = {
  version: number;
  startRp: number;
  step: number;
  radiant3Max: number;
  pMax: number;
  updatedAt?: string;
  matches: {
    id: string;
    map: string;
    date: string;
    netByNick: Record<string, number>;
    giveUpKills?: number;
    teamkills?: number;
    revives?: number;
  }[];
  players: Record<
    string,
    {
      nick: string;
      rp: number;
      rankLabel: string;
      rankKey: string;
      roman?: string;
      predator?: boolean;
      predatorPlace?: number | null;
      matches: { id: string; map: string; date: string; net: number }[];
    }
  >;
  leaderboard: Omit<RpLeaderRow, "place" | "games">[];
};

const LADDER_TTL_MS = 90_000;

function nickKey(n: string) {
  return String(n || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
}

/** Clock time HH:MM. 00:24 is the start of the day, not the end of it. */
export function trainSortTime(raw?: string): string {
  const hm = /^(\d{1,2}):(\d{2})/.exec(String(raw || "").trim());
  if (!hm) return "";
  const h = Number(hm[1]);
  const mi = Number(hm[2]);
  return `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`;
}

let trainTimesMem: { at: number; map: Map<string, string> } | null = null;

/** id → start time from the training calendar (data/training/*.json). */
export async function trainMatchTimeById(): Promise<Map<string, string>> {
  const now = Date.now();
  if (trainTimesMem && now - trainTimesMem.at < LADDER_TTL_MS) {
    return trainTimesMem.map;
  }
  const map = new Map<string, string>();
  const index = await loadKvJsonCached<{
    months?: { url?: string }[];
  }>("data/training-index.json");
  for (const month of index?.months || []) {
    if (!month.url) continue;
    const doc = await loadKvJsonCached<{
      matches?: { id?: string; timeMsk?: string }[];
    }>(month.url.replace(/^\//, ""));
    for (const match of doc?.matches || []) {
      const id = String(match.id || "");
      const time = trainSortTime(match.timeMsk);
      if (id && time) map.set(id, time);
    }
  }
  trainTimesMem = { at: now, map };
  return map;
}

export async function withTrainMatchTimes<T extends { id: string; time?: string }>(
  matches: T[]
): Promise<T[]> {
  if (!matches.length) return matches;
  const times = await trainMatchTimeById();
  if (!times.size) return matches;
  return matches.map((m) => {
    const time = times.get(m.id);
    return time ? { ...m, time } : m;
  });
}

function slimPlayerToRp(p: RpLadder["players"][string]): RpPlayer {
  return {
    nick: p.nick,
    rp: p.rp,
    rankLabel: p.rankLabel,
    rankKey: p.rankKey,
    roman: p.roman,
    predator: p.predator,
    predatorPlace: p.predatorPlace,
    matches: (p.matches || []).map((m) => ({
      id: m.id,
      map: m.map,
      date: m.date,
      net: m.net,
      kills: [],
      deaths: [],
      teamkills: [],
      revives: [],
    })),
  };
}

/** Full ledger (~4MB) — drilldown / event timestamps only. */
export async function loadRpLedger(): Promise<RpLedger | null> {
  return null;
}

/** Cron/worker warm: slim train ladder (+ optional ledger) into RAM. */
export async function warmTrainRpCaches(): Promise<{
  ladder: boolean;
  ledger: boolean;
  players: number;
}> {
  return { ladder: false, ledger: false, players: 0 };
}

/** Slim ladder (~0.2MB) — home / TM / profile header / match ΔRP. */
export async function loadRpLadder(): Promise<RpLadder | null> {
  return null;
}

/** radiant3Max = ceiling before Predator (legacy name; Eclipse III ends here). */
export function rpRankFromScore(rp: number, step = 150, radiant3Max = 4950) {
  const names: [string, string][] = [
    ["Iron", "iron"],
    ["Bronze", "bronze"],
    ["Silver", "silver"],
    ["Gold", "gold"],
    ["Platinum", "platinum"],
    ["Diamond", "diamond"],
    ["Legend", "legend"],
    ["Immortal", "immortal"],
    ["Master", "master"],
    ["Radiant", "radiant"],
    ["Eclipse", "eclipse"],
  ];
  const roman = ["I", "II", "III"] as const;
  const namedLevels = names.length * 3;
  const rpI = Math.round(rp);
  if (rpI > radiant3Max) {
    return { label: "PREDATOR", rankKey: "predator", predator: true as const };
  }
  const idx =
    rpI < 1 ? 0 : Math.min(namedLevels - 1, Math.floor((rpI - 1) / step));
  const [name, key] = names[Math.floor(idx / 3)];
  return {
    label: `${name.toUpperCase()} ${roman[idx % 3]}`,
    rankKey: key,
    predator: false as const,
  };
}

export async function buildTrainRpLeaderboard(): Promise<{
  rows: RpLeaderRow[];
  players: number;
  matches: number;
  updatedAt: string;
}> {
  const ledger = await loadRpLadder();
  if (!ledger?.leaderboard?.length) {
    return { rows: [], players: 0, matches: 0, updatedAt: new Date().toISOString() };
  }
  const rows: RpLeaderRow[] = ledger.leaderboard.map((r, i) => {
    const p = ledger.players[nickKey(r.nick)];
    return {
      nick: r.nick,
      rp: r.rp,
      rankLabel: r.predatorPlace
        ? `PREDATOR #${r.predatorPlace}`
        : r.rankLabel,
      rankKey: r.rankKey,
      predatorPlace: r.predatorPlace ?? null,
      place: i + 1,
      games: p?.matches?.length || 0,
    };
  });
  return {
    rows,
    players: rows.length,
    matches: ledger.matches?.length || 0,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Player RP card. Default = slim ladder (no events).
 * Pass `{ full: true }` for drilldown API (kills/deaths/revives).
 */
export async function lookupPlayerTrainRp(
  nick: string,
  opts?: { full?: boolean }
): Promise<RpPlayer | null> {
  void nick;
  void opts;
  return null;
}

export async function trainMatchRpDeltas(
  matchId: string
): Promise<Record<string, number>> {
  void matchId;
  return {};
}

export type RpMatchListItem = {
  id: string;
  map: string;
  date: string;
  label: string;
};

/** Список тренировочных матчей из календаря (новые сверху). RP больше не источник. */
export async function listRpTrainingMatches(): Promise<RpMatchListItem[]> {
  const index = await loadKvJsonCached<{
    months?: { year?: number; month?: number; url?: string }[];
  }>("data/training-index.json");
  const out: RpMatchListItem[] = [];
  for (const month of index?.months || []) {
    if (!month.url) continue;
    const doc = await loadKvJsonCached<{
      matches?: { id?: string; map?: string; day?: number }[];
    }>(month.url.replace(/^\//, ""));
    const year = Number(month.year) || 0;
    const mon = Number(month.month) || 0;
    for (const match of doc?.matches || []) {
      const id = String(match.id || "");
      if (!id) continue;
      const day = Number(match.day) || 0;
      const date =
        year && mon && day
          ? `${year}-${String(mon).padStart(2, "0")}-${String(day).padStart(2, "0")}`
          : "";
      const map = String(match.map || id);
      out.push({
        id,
        map,
        date,
        label: date ? `${date} · ${map}` : map,
      });
    }
  }
  out.sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  return out;
}

/** Разбор RP одного игрока в конкретном матче (киллы / смерти / ресы / net). */
export async function playerRpMatchBreakdown(
  nick: string,
  matchId: string
): Promise<RpPlayerMatch | null> {
  void nick;
  void matchId;
  return null;
}
