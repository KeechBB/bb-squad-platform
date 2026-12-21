/**
 * Лига фракций FCL.
 * Пять пехотных: Орда, Сброд, Табор, Улей, Стая.
 * Календарь с 22.12.2026, шаг 3 дня, без 24–28.12.2026.
 * Победитель — сумма тикетов за 2 раунда. Равная сумма матч не закрывает.
 * За 24 часа карта выбирается по явке большей стороны.
 */
import { prisma } from "@/lib/prisma";
import { factionUiColor } from "@/lib/factionColors";
import { BD_MARK } from "@/lib/blueberryDollar";
import { isBuiltinSuperAdmin } from "@/lib/admin";
import { loadKvJsonCached } from "@/lib/kvLocal";
import {
  isLeagueFactionName,
  isLegionFactionName,
  legionCyclePlayed,
  LEAGUE_FACTION_NAMES,
  type HomeLeagueCard,
} from "@/lib/factionLeagueNames";

export { isLeagueFactionName, isLegionFactionName, LEAGUE_FACTION_NAMES };

export const LEAGUE_START_YMD = "2026-12-22";
export const LEAGUE_STEP_DAYS = 3;
export const LEAGUE_BLACKOUT_FROM = "2026-12-24";
export const LEAGUE_BLACKOUT_TO = "2026-12-28";
export const LEAGUE_RATING_DELTA = 25;
export const LEAGUE_BET_MIN = 1;
export const LEAGUE_MAP_PENDING = "карта за 24 часа";
export const LEAGUE_START_HM = "20:00";
const LEAGUE_SLOT_MIN = 20 * 60;
const LEAGUE_SLOT_END_MIN = 21 * 60;
const EVENT_HOLD_MIN = 120;
const MAP_LOCK_MS = 24 * 60 * 60 * 1000;
/** Арены с модом FCL. На TR2 мода сейчас нет, слой туда не встанет. */
const LEAGUE_ARENAS = [
  { key: "TR3", label: "FCL ARENA 3" },
  { key: "TR4", label: "FCL ARENA 4" },
] as const;

/** Пул с живых арен FCL ARENA 3 и 4, ListLayers 19.12.2026. */
export const LEAGUE_MAP_POOL = {
  "8x8": [
    "FCL_8x8_AlBasrah_v1",
    "FCL_8x8_BlackCoast_v1",
    "FCL_8x8_Fallujah_v1",
    "FCL_8x8_GooseBay_v1",
    "FCL_8x8_Harju_v1",
    "FCL_8x8_Kamdesh_v1",
    "FCL_8x8_Kokan_v1",
    "FCL_8x8_Lashkar_v1",
    "FCL_8x8_Mutaha_v1",
    "FCL_8x8_Mutaha_v2",
    "FCL_8x8_Narva_v1",
    "FCL_8x8_Narva_v2",
    "FCL_8x8_Sanxian_v1",
    "FCL_8x8_Sumari_v1",
    "FCL_8x8_Tallil_v1",
  ],
  "16x16": [
    "FCL_16x16_Anvil_v1",
    "FCL_16x16_BlackCoast_v1",
    "FCL_16x16_Harju_v1",
    "FCL_16x16_Kamdesh_v1",
    "FCL_16x16_Mutaha_v1",
  ],
  /** В установленном моде FCL слоя 24×24 нет. */
  "24x24": [] as string[],
} as const;

export type LeagueMapSize = keyof typeof LEAGUE_MAP_POOL;
const HORIZON_DAYS = 120;

export type LeagueBetSource = "treasury" | "personal";

export type LeaguePlayerRow = {
  nick: string;
  side: "home" | "away";
  kills: number;
  deaths: number;
  res: number;
  hours: number | null;
  squad: string;
};

type FactionLite = {
  id: string;
  name: string;
  slug: string;
};

function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function addDaysYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, (m || 1) - 1, (d || 1) + days));
  return dt.toISOString().slice(0, 10);
}

export function mskTodayYmd(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function mskAt(ymd: string, hh: number, mm: number): Date {
  const h = String(hh).padStart(2, "0");
  const m = String(mm).padStart(2, "0");
  return new Date(`${ymd}T${h}:${m}:00+03:00`);
}

function inBlackout(ymd: string): boolean {
  return ymd >= LEAGUE_BLACKOUT_FROM && ymd <= LEAGUE_BLACKOUT_TO;
}

/** Дни лиги от старта до endYmd включительно. Шаг не сдвигается из‑за паузы. */
export function listLeagueDays(endYmd: string): string[] {
  const out: string[] = [];
  let day = LEAGUE_START_YMD;
  let guard = 0;
  while (day <= endYmd && guard < 400) {
    if (!inBlackout(day)) out.push(day);
    day = addDaysYmd(day, LEAGUE_STEP_DAYS);
    guard += 1;
  }
  return out;
}

function formatDayRu(ymd: string): string {
  const [y, m, d] = ymd.split("-");
  if (!y || !m || !d) return ymd;
  return `${d}.${m}.${y}`;
}

async function listBbClanId(): Promise<string | null> {
  const bb = await prisma.clan.findFirst({
    where: { tag: "BB", isExternal: false },
    select: { id: true },
  });
  return bb?.id || null;
}

export async function listLeagueFactions(): Promise<FactionLite[]> {
  const clanId = await listBbClanId();
  if (!clanId) return [];
  const rows = await prisma.faction.findMany({
    where: { clanId, name: { in: [...LEAGUE_FACTION_NAMES] } },
    select: { id: true, name: true, slug: true },
  });
  const order = new Map(LEAGUE_FACTION_NAMES.map((n, i) => [n, i]));
  return rows.sort(
    (a, b) => (order.get(a.name as (typeof LEAGUE_FACTION_NAMES)[number]) ?? 99) -
      (order.get(b.name as (typeof LEAGUE_FACTION_NAMES)[number]) ?? 99)
  );
}

function pickMatch(
  day: string,
  factions: FactionLite[],
  played: Map<string, number>
): { home: FactionLite; away: FactionLite; mapKey: string } | null {
  if (factions.length < 2) return null;
  const ranked = [...factions].sort((a, b) => {
    const da = played.get(a.id) || 0;
    const db = played.get(b.id) || 0;
    if (da !== db) return da - db;
    return hash32(`${day}:${a.id}`) - hash32(`${day}:${b.id}`);
  });
  let home = ranked[0]!;
  let away = ranked[1]!;
  if (hash32(`${day}:side`) % 2 === 1) {
    const tmp = home;
    home = away;
    away = tmp;
  }
  const mapKey = "pending";
  return { home, away, mapKey };
}

export function leagueSizeForSide(people: number): LeagueMapSize {
  const n = people <= 0 ? 1 : people;
  if (n <= 8) return "8x8";
  if (n <= 16) return "16x16";
  return "24x24";
}

function prettyLeagueLayer(layer: string): string {
  return layer
    .replace(/^FCL_(8x8|16x16|24x24)_/, "")
    .replace(/_v\d+$/, "")
    .replace(/_/g, " ");
}

export function leagueMapLabel(
  match: {
    mapKey: string;
    mapSize?: string | null;
    mapPickedAt?: Date | null;
    startsAt: Date;
  },
  now = new Date()
): string {
  if (now.getTime() < match.startsAt.getTime() - MAP_LOCK_MS) return "";
  if (!match.mapPickedAt) return LEAGUE_MAP_PENDING;
  const size = (match.mapSize || "").replace("x", "×");
  if (match.mapSize === "24x24" && !match.mapKey.startsWith("FCL_24")) {
    return "24×24 · в моде FCL нет слоя 24×24";
  }
  if (!match.mapKey.startsWith("FCL_")) return size || LEAGUE_MAP_PENDING;
  return `${prettyLeagueLayer(match.mapKey)} · ${size}`;
}

function arenaKeyOf(serverKey?: string | null, serverLabel?: string | null): string | null {
  const blob = `${serverKey || ""} ${serverLabel || ""}`.toUpperCase();
  if (/\bTR2\b/.test(blob) || /ARENA\s*#?\s*2\b/.test(blob)) return "TR2";
  if (/\bTR3\b/.test(blob) || /ARENA\s*#?\s*3\b/.test(blob)) return "TR3";
  if (/\bTR4\b/.test(blob) || /ARENA\s*#?\s*4\b/.test(blob)) return "TR4";
  return null;
}

function hmToMin(hm?: string | null): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hm || "").trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function overlapsLeagueSlot(startMin: number): boolean {
  const end = startMin + EVENT_HOLD_MIN;
  return startMin < LEAGUE_SLOT_END_MIN && end > LEAGUE_SLOT_MIN;
}

type BusyBooking = { day: string; arena: string; startMin: number };

async function loadScheduleBookings(days: string[]): Promise<BusyBooking[]> {
  const out: BusyBooking[] = [];
  const months = new Set(days.map((d) => d.slice(0, 7)));
  for (const ym of months) {
    const doc = await loadKvJsonCached<{
      matches?: Array<{
        day?: number;
        timeMsk?: string;
        server?: string;
        status?: string;
      }>;
    }>(`data/${ym}.json`);
    const [y, m] = ym.split("-").map(Number);
    for (const row of doc?.matches || []) {
      const dayNum = Number(row.day);
      if (!dayNum || !y || !m) continue;
      const day = `${y}-${String(m).padStart(2, "0")}-${String(dayNum).padStart(2, "0")}`;
      const arena = arenaKeyOf(null, row.server);
      const startMin = hmToMin(row.timeMsk);
      if (!arena || startMin == null) continue;
      out.push({ day, arena, startMin });
    }
  }

  const canon = await prisma.canonMatch.findMany({
    where: {
      kind: { in: ["CW", "TRAIN"] },
      OR: days.map((day) => {
        const [y, m, d] = day.split("-").map(Number);
        return { year: y, month: m, day: d };
      }),
    },
    select: {
      year: true,
      month: true,
      day: true,
      timeMsk: true,
      serverKey: true,
      serverLabel: true,
    },
  });
  for (const row of canon) {
    const day = `${row.year}-${String(row.month).padStart(2, "0")}-${String(row.day).padStart(2, "0")}`;
    const arena = arenaKeyOf(row.serverKey, row.serverLabel);
    const startMin = hmToMin(row.timeMsk);
    if (!arena || startMin == null) continue;
    out.push({ day, arena, startMin });
  }
  return out;
}

function pickFreeArena(
  day: string,
  bookings: BusyBooking[],
  taken: Set<string>
): { key: string; label: string } | null {
  for (const arena of LEAGUE_ARENAS) {
    if (taken.has(`${day}:${arena.key}`)) continue;
    const busy = bookings.some(
      (b) => b.day === day && b.arena === arena.key && overlapsLeagueSlot(b.startMin)
    );
    if (!busy) return arena;
  }
  return null;
}

async function assignLeagueServers(now = new Date()): Promise<void> {
  const matches = await prisma.factionLeagueMatch.findMany({
    where: { status: { in: ["scheduled", "tied"] } },
    select: { id: true, day: true, startsAt: true, serverKey: true, status: true },
    orderBy: { day: "asc" },
  });
  if (!matches.length) return;
  const bookings = await loadScheduleBookings(matches.map((m) => m.day));
  const taken = new Set<string>();
  for (const m of matches) {
    const start = mskAt(m.day, 20, 0);
    const locked = now.getTime() >= start.getTime() - 30 * 60 * 1000;
    let serverKey: string | null = m.serverKey;
    let serverLabel: string | null =
      LEAGUE_ARENAS.find((a) => a.key === serverKey)?.label || null;
    const arenaOk = Boolean(serverLabel);
    if (!locked || !serverKey || !arenaOk) {
      const free = pickFreeArena(m.day, bookings, taken);
      if (free) {
        serverKey = free.key;
        serverLabel = free.label;
      }
    }
    if (serverKey) taken.add(`${m.day}:${serverKey}`);
    await prisma.factionLeagueMatch.update({
      where: { id: m.id },
      data: {
        startsAt: start,
        serverKey,
        serverLabel,
      },
    });
  }
}

/** Создаёт недостающие матчи. Уже стоящие пары не перетасовывает. */
export async function ensureLeagueCalendar(now = new Date()): Promise<void> {
  await prisma.factionLeagueMatch.deleteMany({
    where: {
      day: { lt: LEAGUE_START_YMD },
      status: "scheduled",
      bets: { none: {} },
    },
  });
  const factions = await listLeagueFactions();
  if (factions.length < 2) return;
  const end = addDaysYmd(mskTodayYmd(now), HORIZON_DAYS);
  const days = listLeagueDays(end);
  const existing = await prisma.factionLeagueMatch.findMany({
    where: { day: { in: days } },
    select: { day: true, homeFactionId: true, awayFactionId: true },
  });
  const byDay = new Map(existing.map((m) => [m.day, m]));
  const played = new Map<string, number>();
  for (const f of factions) played.set(f.id, 0);

  for (const day of days) {
    const have = byDay.get(day);
    if (have) {
      played.set(have.homeFactionId, (played.get(have.homeFactionId) || 0) + 1);
      played.set(have.awayFactionId, (played.get(have.awayFactionId) || 0) + 1);
      continue;
    }
    const picked = pickMatch(day, factions, played);
    if (!picked) continue;
    try {
      await prisma.factionLeagueMatch.create({
        data: {
          day,
          homeFactionId: picked.home.id,
          awayFactionId: picked.away.id,
          mapKey: picked.mapKey,
          status: "scheduled",
          startsAt: mskAt(day, 20, 0),
        },
      });
    } catch {
      const raced = await prisma.factionLeagueMatch.findUnique({
        where: { day },
        select: { homeFactionId: true, awayFactionId: true },
      });
      if (raced) {
        played.set(raced.homeFactionId, (played.get(raced.homeFactionId) || 0) + 1);
        played.set(raced.awayFactionId, (played.get(raced.awayFactionId) || 0) + 1);
      }
      continue;
    }
    played.set(picked.home.id, (played.get(picked.home.id) || 0) + 1);
    played.set(picked.away.id, (played.get(picked.away.id) || 0) + 1);
  }
  await assignLeagueServers(now);
  await pickDueLeagueMaps(now).catch(() => {});
  await ingestLeagueResults(now).catch(() => {});
}

async function pickDueLeagueMaps(now = new Date()): Promise<void> {
  const due = await prisma.factionLeagueMatch.findMany({
    where: {
      status: "scheduled",
      mapPickedAt: null,
      startsAt: { lte: new Date(now.getTime() + MAP_LOCK_MS) },
    },
    select: {
      id: true,
      homeFactionId: true,
      awayFactionId: true,
    },
  });
  for (const match of due) {
    const ready = await prisma.factionLeagueReady.findMany({
      where: { matchId: match.id, going: true },
      select: { factionId: true },
    });
    const homeN = ready.filter((r) => r.factionId === match.homeFactionId).length;
    const awayN = ready.filter((r) => r.factionId === match.awayFactionId).length;
    const size = leagueSizeForSide(Math.max(homeN, awayN));
    const pool = LEAGUE_MAP_POOL[size];
    const layer = pool.length ? pool[hash32(`${match.id}:${size}`) % pool.length]! : "pending";
    await prisma.factionLeagueMatch.updateMany({
      where: { id: match.id, mapPickedAt: null },
      data: {
        mapKey: layer,
        mapSize: size,
        mapPickedAt: now,
      },
    });
  }
}

function parseRoster(raw: string | null | undefined): LeaguePlayerRow[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: LeaguePlayerRow[] = [];
    for (const row of parsed) {
      if (!row || typeof row !== "object") continue;
      const r = row as Record<string, unknown>;
      const nick = String(r.nick || "").trim();
      const side = r.side === "away" ? "away" : r.side === "home" ? "home" : null;
      if (!nick || !side) continue;
      const hoursRaw = r.hours;
      const hours =
        hoursRaw == null || hoursRaw === ""
          ? null
          : Math.max(0, Number(hoursRaw) || 0);
      out.push({
        nick,
        side,
        kills: Math.max(0, Math.trunc(Number(r.kills) || 0)),
        deaths: Math.max(0, Math.trunc(Number(r.deaths) || 0)),
        res: Math.max(0, Math.trunc(Number(r.res) || 0)),
        hours: hours != null && Number.isFinite(hours) ? hours : null,
        squad: String(r.squad || "").trim() || "без отряда",
      });
    }
    return out;
  } catch {
    return [];
  }
}

function ticketSum(match: {
  r1Home: number | null;
  r1Away: number | null;
  r2Home: number | null;
  r2Away: number | null;
}): { home: number; away: number } | null {
  if (
    match.r1Home == null ||
    match.r1Away == null ||
    match.r2Home == null ||
    match.r2Away == null
  ) {
    return null;
  }
  return {
    home: match.r1Home + match.r2Home,
    away: match.r1Away + match.r2Away,
  };
}

function calcPayouts(
  bets: { id: string; amount: number; pickFactionId: string }[],
  winnerId: string | null,
  pot: number
): Map<string, number> {
  const payouts = new Map<string, number>();
  if (!bets.length) return payouts;
  if (!winnerId || pot <= 0) {
    for (const b of bets) payouts.set(b.id, b.amount);
    return payouts;
  }
  const winners = bets.filter((b) => b.pickFactionId === winnerId);
  if (!winners.length) {
    for (const b of bets) payouts.set(b.id, b.amount);
    return payouts;
  }
  const winStake = winners.reduce((s, b) => s + b.amount, 0);
  if (winStake <= 0) {
    for (const b of bets) payouts.set(b.id, b.amount);
    return payouts;
  }
  let distributed = 0;
  const sorted = [...winners].sort((a, b) => b.amount - a.amount);
  for (let i = 0; i < sorted.length; i += 1) {
    const b = sorted[i]!;
    let pay =
      i === sorted.length - 1
        ? pot - distributed
        : Math.floor((b.amount / winStake) * pot);
    if (pay < 0) pay = 0;
    payouts.set(b.id, pay);
    distributed += pay;
  }
  for (const b of bets) {
    if (!payouts.has(b.id)) payouts.set(b.id, 0);
  }
  return payouts;
}

async function settleLeagueBets(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  matchId: string,
  winnerId: string | null
): Promise<void> {
  const bets = await tx.factionLeagueBet.findMany({
    where: { matchId, status: "pending" },
  });
  const pot = bets.reduce((s, b) => s + b.amount, 0);
  const payouts = calcPayouts(
    bets.map((b) => ({
      id: b.id,
      amount: b.amount,
      pickFactionId: b.pickFactionId,
    })),
    winnerId,
    pot
  );
  const refundAll = !winnerId || !bets.some((b) => b.pickFactionId === winnerId);

  for (const b of bets) {
    const pay = payouts.get(b.id) ?? 0;
    let status: string;
    if (refundAll) status = "refunded";
    else if (b.pickFactionId === winnerId) status = "won";
    else status = "lost";

    await tx.factionLeagueBet.update({
      where: { id: b.id },
      data: { status, payout: pay },
    });

    if (pay <= 0) continue;
    const sourceKey = `league_bet_payout:${matchId}:${b.id}`;
    const note =
      status === "refunded"
        ? `Возврат ставки ${pay.toLocaleString("ru-RU")} ${BD_MARK} на матч лиги`
        : `Выигрыш ставки ${pay.toLocaleString("ru-RU")} ${BD_MARK} на матч лиги`;
    if (b.isPersonal || !b.fromFactionId) {
      await tx.user.update({
        where: { id: b.placedByUserId },
        data: { blueberryBalance: { increment: pay } },
      });
    } else {
      await tx.factionLedgerEntry.create({
        data: {
          factionId: b.fromFactionId,
          amount: pay,
          kind: status === "refunded" ? "league_bet_refund" : "league_bet_win",
          sourceKey,
          note,
          userId: b.placedByUserId,
        },
      });
      await tx.faction.update({
        where: { id: b.fromFactionId },
        data: { blueberryBalance: { increment: pay } },
      });
    }
  }
}

function sideView(f: { id: string; name: string; slug: string }) {
  return {
    id: f.id,
    name: f.name,
    slug: f.slug,
    color: factionUiColor(f.name, f.slug),
  };
}

function nickKey(n: string): string {
  return n.trim().toLowerCase();
}

async function factionNickMap(factionIds: string[]) {
  const members = await prisma.factionMember.findMany({
    where: { factionId: { in: factionIds } },
    select: {
      factionId: true,
      user: { select: { nick: true, steamId: true, steamName: true } },
    },
  });
  const byNick = new Map<string, string>();
  const bySteam = new Map<string, string>();
  for (const m of members) {
    for (const raw of [m.user.nick, m.user.steamName]) {
      const k = nickKey(String(raw || ""));
      if (k) byNick.set(k, m.factionId);
    }
    if (m.user.steamId) bySteam.set(m.user.steamId, m.factionId);
  }
  return { byNick, bySteam };
}

function normSide(side: string | null | undefined): string {
  const s = String(side || "").trim().toUpperCase();
  if (s === "1" || s === "TEAM1" || s === "TEAM 1") return "A";
  if (s === "2" || s === "TEAM2" || s === "TEAM 2") return "B";
  return s;
}

function sideFaction(
  players: { nick: string; steamId: string | null; side: string | null }[],
  side: string,
  maps: { byNick: Map<string, string>; bySteam: Map<string, string> }
): { factionId: string | null; matched: number; total: number } {
  const rows = players.filter((p) => normSide(p.side) === side);
  const counts = new Map<string, number>();
  let matched = 0;
  for (const p of rows) {
    const fid =
      (p.steamId && maps.bySteam.get(p.steamId)) ||
      maps.byNick.get(nickKey(p.nick)) ||
      null;
    if (!fid) continue;
    matched += 1;
    counts.set(fid, (counts.get(fid) || 0) + 1);
  }
  let best: string | null = null;
  let bestN = 0;
  for (const [fid, n] of counts) {
    if (n > bestN) {
      best = fid;
      bestN = n;
    }
  }
  if (!rows.length || bestN < Math.max(2, Math.ceil(rows.length * 0.4))) {
    return { factionId: null, matched, total: rows.length };
  }
  return { factionId: best, matched, total: rows.length };
}

function isFullLeagueRound(row: {
  durationSec: number | null;
  ticketsA: number | null;
  ticketsB: number | null;
  players: { kills: number; deaths: number; side: string | null }[];
}): boolean {
  if (row.ticketsA == null || row.ticketsB == null) return false;
  if (row.ticketsA === 0 && row.ticketsB === 0) return false;
  const dur = row.durationSec;
  if (dur != null && dur < 7 * 60) return false;
  const a = row.players.filter((p) => normSide(p.side) === "A");
  const b = row.players.filter((p) => normSide(p.side) === "B");
  if (a.length < 3 || b.length < 3) return false;
  const active = row.players.filter((p) => p.kills + p.deaths > 0).length;
  if (active < 4) return false;
  return true;
}

async function settleLeagueScore(opts: {
  matchId: string;
  r1Home: number;
  r1Away: number;
  r2Home: number;
  r2Away: number;
  roster: LeaguePlayerRow[];
}): Promise<void> {
  const homeSum = opts.r1Home + opts.r2Home;
  const awaySum = opts.r1Away + opts.r2Away;
  const rosterJson = JSON.stringify(opts.roster);
  if (homeSum === awaySum) {
    await prisma.factionLeagueMatch.updateMany({
      where: { id: opts.matchId, status: { not: "settled" } },
      data: {
        r1Home: opts.r1Home,
        r1Away: opts.r1Away,
        r2Home: opts.r2Home,
        r2Away: opts.r2Away,
        status: "tied",
        winnerFactionId: null,
        rosterJson,
      },
    });
    return;
  }
  const match = await prisma.factionLeagueMatch.findUnique({
    where: { id: opts.matchId },
    select: { homeFactionId: true, awayFactionId: true, status: true },
  });
  if (!match || match.status === "settled") return;
  const winnerFactionId =
    homeSum > awaySum ? match.homeFactionId : match.awayFactionId;
  await prisma.$transaction(async (tx) => {
    const fresh = await tx.factionLeagueMatch.findUnique({
      where: { id: opts.matchId },
    });
    if (!fresh || fresh.status === "settled") return;
    await tx.factionLeagueMatch.update({
      where: { id: opts.matchId },
      data: {
        r1Home: opts.r1Home,
        r1Away: opts.r1Away,
        r2Home: opts.r2Home,
        r2Away: opts.r2Away,
        status: "settled",
        winnerFactionId,
        rosterJson,
        settledAt: new Date(),
      },
    });
    await settleLeagueBets(tx, opts.matchId, winnerFactionId);
  });
}

/** Автозачёт: время, сервер, ники фракций, только полная игра. */
export async function ingestLeagueResults(now = new Date()): Promise<void> {
  const due = await prisma.factionLeagueMatch.findMany({
    where: {
      status: { in: ["scheduled", "tied"] },
      startsAt: { lte: new Date(now.getTime() + 20 * 60 * 1000) },
      NOT: { serverKey: null },
    },
    include: {
      homeFaction: { select: { id: true } },
      awayFaction: { select: { id: true } },
    },
  });
  for (const match of due) {
    if (!match.serverKey) continue;
    const [y, mo, d] = match.day.split("-").map(Number);
    const maps = await factionNickMap([match.homeFactionId, match.awayFactionId]);
    const rows = await prisma.canonMatch.findMany({
      where: {
        year: y,
        month: mo,
        day: d,
        kind: { in: ["TRAIN", "CW", "PUBLIC"] },
      },
      include: {
        players: {
          select: {
            nick: true,
            steamId: true,
            side: true,
            kills: true,
            deaths: true,
            res: true,
            round: true,
          },
        },
      },
      orderBy: [{ timeMsk: "asc" }, { startedAt: "asc" }],
    });
    const rounds: {
      homeTickets: number;
      awayTickets: number;
      players: LeaguePlayerRow[];
    }[] = [];
    for (const row of rows) {
      if (arenaKeyOf(row.serverKey, row.serverLabel) !== match.serverKey) continue;
      const startMin = hmToMin(row.timeMsk);
      if (startMin == null || startMin < 19 * 60 + 15 || startMin > 21 * 60) continue;
      const players = row.players.filter((p) => p.round == null || p.round === 1 || p.round === 2);
      if (!isFullLeagueRound({ ...row, players })) continue;
      const sideA = sideFaction(players, "A", maps);
      const sideB = sideFaction(players, "B", maps);
      if (!sideA.factionId || !sideB.factionId || sideA.factionId === sideB.factionId) {
        continue;
      }
      const homeIsA = sideA.factionId === match.homeFactionId;
      const awayIsB = sideB.factionId === match.awayFactionId;
      const homeIsB = sideB.factionId === match.homeFactionId;
      const awayIsA = sideA.factionId === match.awayFactionId;
      if (!((homeIsA && awayIsB) || (homeIsB && awayIsA))) continue;
      const homeTickets = homeIsA ? row.ticketsA! : row.ticketsB!;
      const awayTickets = homeIsA ? row.ticketsB! : row.ticketsA!;
      const roster: LeaguePlayerRow[] = players.map((p) => {
        const sideLetter = normSide(p.side);
        const factionId = sideLetter === "A" ? sideA.factionId : sideB.factionId;
        return {
          nick: p.nick,
          side: factionId === match.homeFactionId ? "home" : "away",
          kills: p.kills,
          deaths: p.deaths,
          res: p.res,
          hours: null,
          squad: "без отряда",
        };
      });
      rounds.push({ homeTickets, awayTickets, players: roster });
      if (rounds.length >= 2) break;
    }
    if (rounds.length < 2) continue;
    const merged = new Map<string, LeaguePlayerRow>();
    for (const r of rounds) {
      for (const p of r.players) {
        const k = `${p.side}:${nickKey(p.nick)}`;
        const prev = merged.get(k);
        if (!prev) merged.set(k, { ...p });
        else {
          prev.kills += p.kills;
          prev.deaths += p.deaths;
          prev.res += p.res;
        }
      }
    }
    await settleLeagueScore({
      matchId: match.id,
      r1Home: rounds[0]!.homeTickets,
      r1Away: rounds[0]!.awayTickets,
      r2Home: rounds[1]!.homeTickets,
      r2Away: rounds[1]!.awayTickets,
      roster: [...merged.values()],
    });
  }
}

export async function leagueBoard(opts: {
  viewerFactionId: string;
  viewerUserId: string | null;
  viewerSeat: string | null;
  isKeech: boolean;
}) {
  await ensureLeagueCalendar();
  const factions = await listLeagueFactions();
  const matches = await prisma.factionLeagueMatch.findMany({
    include: {
      homeFaction: { select: { id: true, name: true, slug: true } },
      awayFaction: { select: { id: true, name: true, slug: true } },
    },
    orderBy: { day: "asc" },
  });

  const rating = new Map<string, { played: number; wins: number; losses: number; rating: number }>();
  for (const f of factions) {
    rating.set(f.id, { played: 0, wins: 0, losses: 0, rating: 0 });
  }

  const results = [];
  const calendar = [];
  const today = mskTodayYmd();

  for (const m of matches) {
    const sums = ticketSum(m);
    const row = {
      id: m.id,
      day: m.day,
      dayLabel: formatDayRu(m.day),
      mapLabel: leagueMapLabel(m),
      timeLabel: LEAGUE_START_HM,
      serverLabel: m.serverLabel || "сервер уточняется",
      status: m.status,
      startsAt: m.startsAt.toISOString(),
      home: sideView(m.homeFaction),
      away: sideView(m.awayFaction),
      r1: m.r1Home == null ? null : `${m.r1Home}:${m.r1Away}`,
      r2: m.r2Home == null ? null : `${m.r2Home}:${m.r2Away}`,
      sum: sums ? `${sums.home}:${sums.away}` : null,
      winnerId: m.winnerFactionId,
      winnerName:
        m.winnerFactionId === m.homeFactionId
          ? m.homeFaction.name
          : m.winnerFactionId === m.awayFactionId
            ? m.awayFaction.name
            : null,
      betsOpen: m.status !== "settled" && Date.now() < m.startsAt.getTime(),
    };
    calendar.push(row);
    if (m.status === "settled" && m.winnerFactionId && sums) {
      const loserId =
        m.winnerFactionId === m.homeFactionId ? m.awayFactionId : m.homeFactionId;
      const win = rating.get(m.winnerFactionId);
      const lose = rating.get(loserId);
      if (win) {
        win.played += 1;
        win.wins += 1;
        win.rating += LEAGUE_RATING_DELTA;
      }
      if (lose) {
        lose.played += 1;
        lose.losses += 1;
        lose.rating -= LEAGUE_RATING_DELTA;
      }
      results.push({
        ...row,
        winnerDelta: LEAGUE_RATING_DELTA,
        loserName:
          loserId === m.homeFactionId ? m.homeFaction.name : m.awayFaction.name,
        loserDelta: -LEAGUE_RATING_DELTA,
      });
    }
  }

  const standings = factions
    .map((f) => {
      const r = rating.get(f.id)!;
      return {
        factionId: f.id,
        name: f.name,
        color: factionUiColor(f.name, f.slug),
        played: r.played,
        wins: r.wins,
        losses: r.losses,
        rating: r.rating,
      };
    })
    .sort((a, b) => b.rating - a.rating || b.wins - a.wins || a.name.localeCompare(b.name, "ru"));

  const officer =
    opts.isKeech || opts.viewerSeat === "LEADER" || opts.viewerSeat === "DEPUTY";

  return {
    today,
    mapHidden: true,
    canRecordAny: opts.isKeech || officer,
    viewerFactionId: opts.viewerFactionId,
    standings,
    results: results.reverse(),
    calendar: calendar.filter((m) => m.day >= today || m.status !== "settled"),
    history: calendar.filter((m) => m.status === "settled" || m.status === "tied"),
  };
}

async function leagueAverages(
  nicks: string[],
  exceptMatchId: string
): Promise<Map<string, { avgKills: number; games: number }>> {
  const want = new Set(nicks.map((n) => n.trim().toLowerCase()));
  const out = new Map<string, { avgKills: number; games: number }>();
  if (!want.size) return out;
  const prev = await prisma.factionLeagueMatch.findMany({
    where: {
      status: "settled",
      id: { not: exceptMatchId },
      NOT: { rosterJson: null },
    },
    select: { rosterJson: true },
  });
  const sums = new Map<string, { kills: number; games: number }>();
  for (const m of prev) {
    const seen = new Set<string>();
    for (const p of parseRoster(m.rosterJson)) {
      const k = p.nick.trim().toLowerCase();
      if (!want.has(k) || seen.has(k)) continue;
      seen.add(k);
      const cur = sums.get(k) || { kills: 0, games: 0 };
      cur.kills += p.kills;
      cur.games += 1;
      sums.set(k, cur);
    }
  }
  for (const [k, v] of sums) {
    out.set(k, {
      avgKills: v.games ? Math.round((10 * v.kills) / v.games) / 10 : 0,
      games: v.games,
    });
  }
  return out;
}

export async function leagueMatchDetail(matchId: string) {
  const m = await prisma.factionLeagueMatch.findUnique({
    where: { id: matchId },
    include: {
      homeFaction: { select: { id: true, name: true, slug: true } },
      awayFaction: { select: { id: true, name: true, slug: true } },
    },
  });
  if (!m) return null;
  const roster = parseRoster(m.rosterJson);
  const sums = ticketSum(m);

  const hoursOf = async (rows: LeaguePlayerRow[]) => {
    const nicks = rows.map((r) => r.nick);
    const users = nicks.length
      ? await prisma.user.findMany({
          where: { nick: { in: nicks } },
          select: { nick: true, pcSurvey: { select: { squadHours: true } } },
        })
      : [];
    const byNick = new Map(
      users.map((u) => [String(u.nick || "").trim().toLowerCase(), u])
    );
    return rows.map((r) => {
      if (r.hours != null) return r;
      const u = byNick.get(r.nick.trim().toLowerCase());
      const raw = u?.pcSurvey?.squadHours;
      const n = raw == null ? NaN : Number(String(raw).replace(",", ".").replace(/[^\d.]/g, ""));
      return { ...r, hours: Number.isFinite(n) ? n : null };
    });
  };

  const filled = await hoursOf(roster);
  const sideBalance = (side: "home" | "away", factionName: string) => {
    const players = filled.filter((p) => p.side === side);
    const squads = new Map<string, { name: string; hours: number; people: number }>();
    let hoursSum = 0;
    let hoursKnown = 0;
    for (const p of players) {
      if (p.hours != null) {
        hoursSum += p.hours;
        hoursKnown += 1;
      }
      const sq = squads.get(p.squad) || { name: p.squad, hours: 0, people: 0 };
      sq.people += 1;
      sq.hours += p.hours || 0;
      squads.set(p.squad, sq);
    }
    return {
      faction: factionName,
      people: players.length,
      hoursSum: Math.round(hoursSum * 10) / 10,
      hoursKnown,
      squads: [...squads.values()].sort((a, b) => b.hours - a.hours),
      players: players
        .slice()
        .sort((a, b) => (b.hours || 0) - (a.hours || 0))
        .map((p) => ({
          nick: p.nick,
          squad: p.squad,
          hours: p.hours,
          kills: p.kills,
          deaths: p.deaths,
        })),
    };
  };

  const avgs = await leagueAverages(
    filled.map((p) => p.nick),
    m.id
  );
  const swings = filled.map((p) => {
    const avg = avgs.get(p.nick.trim().toLowerCase());
    const avgKills = avg?.avgKills ?? p.kills;
    const kd = p.deaths > 0 ? Math.round((100 * p.kills) / p.deaths) / 100 : p.kills;
    return {
      nick: p.nick,
      side: p.side,
      kills: p.kills,
      avgKills,
      delta: Math.round((p.kills - avgKills) * 10) / 10,
      deaths: p.deaths,
      kd,
      games: avg?.games || 0,
    };
  });

  const rounds = [];
  if (m.r1Home != null && m.r1Away != null) {
    const delta = m.r1Home - m.r1Away;
    rounds.push({
      key: "r1",
      tickets: `${m.r1Home}:${m.r1Away}`,
      home: m.r1Home,
      away: m.r1Away,
      delta,
      note:
        Math.abs(delta) >= 40
          ? "крупный разрыв по тикетам"
          : Math.abs(delta) >= 10
            ? "уверенный раунд"
            : "ровный раунд",
    });
  }
  if (m.r2Home != null && m.r2Away != null) {
    const delta = m.r2Home - m.r2Away;
    rounds.push({
      key: "r2",
      tickets: `${m.r2Home}:${m.r2Away}`,
      home: m.r2Home,
      away: m.r2Away,
      delta,
      note:
        Math.abs(delta) >= 40
          ? "крупный разрыв по тикетам"
          : Math.abs(delta) >= 10
            ? "уверенный раунд"
            : "ровный раунд",
    });
  }

  const bullets: { tone: "good" | "bad" | "neutral"; text: string }[] = [];
  if (sums) {
    if (sums.home === sums.away) {
      bullets.push({
        tone: "neutral",
        text: `Сумма тикетов равна ${sums.home}:${sums.away}. Матч не закрыт, рейтинг и ставки ждут решения.`,
      });
    } else {
      const winner =
        sums.home > sums.away ? m.homeFaction.name : m.awayFaction.name;
      const margin = Math.abs(sums.home - sums.away);
      bullets.push({
        tone: "good",
        text: `${winner} взяла встречу по сумме тикетов ${Math.max(sums.home, sums.away)}:${Math.min(sums.home, sums.away)} (+${margin}).`,
      });
    }
  } else {
    bullets.push({
      tone: "neutral",
      text: "Матч ещё без тикетов. Разбор появится после двух раундов со сменой сторон.",
    });
  }
  if (filled.length) {
    const homeN = filled.filter((p) => p.side === "home").length;
    const awayN = filled.filter((p) => p.side === "away").length;
    bullets.push({
      tone: homeN === awayN ? "neutral" : "neutral",
      text: `На сервер вышли все, кто пришёл: ${m.homeFaction.name} — ${homeN}, ${m.awayFaction.name} — ${awayN}. Лимита слота нет.`,
    });
  } else if (m.status === "settled" || m.status === "tied") {
    bullets.push({
      tone: "neutral",
      text: "Состав в разбор ещё не занесён: баланс часов и сравнение игроков появятся после списка.",
    });
  }

  const worse = swings
    .filter((s) => s.games > 0 && s.delta <= -2)
    .sort((a, b) => a.delta - b.delta)
    .slice(0, 5);
  const better = swings
    .filter((s) => s.games > 0 && s.delta >= 2)
    .sort((a, b) => b.delta - a.delta)
    .slice(0, 5);

  return {
    id: m.id,
    day: m.day,
    dayLabel: formatDayRu(m.day),
    mapLabel: leagueMapLabel(m),
    timeLabel: LEAGUE_START_HM,
    serverLabel: m.serverLabel || "сервер уточняется",
    status: m.status,
    startsAt: m.startsAt.toISOString(),
    home: sideView(m.homeFaction),
    away: sideView(m.awayFaction),
    r1Home: m.r1Home,
    r1Away: m.r1Away,
    r2Home: m.r2Home,
    r2Away: m.r2Away,
    sum: sums,
    winnerId: m.winnerFactionId,
    betsOpen: m.status !== "settled" && Date.now() < m.startsAt.getTime(),
    balance: {
      home: sideBalance("home", m.homeFaction.name),
      away: sideBalance("away", m.awayFaction.name),
    },
    analytics: {
      ticketSum: sums
        ? { home: sums.home, away: sums.away }
        : null,
      rounds,
      bullets,
      worse,
      better,
      rosterCount: filled.length,
    },
  };
}

function clampTicket(n: unknown): number | null {
  const v = Math.trunc(Number(n));
  if (!Number.isFinite(v) || v < 0 || v > 500) return null;
  return v;
}

export async function recordLeagueResult(opts: {
  matchId: string;
  actorUserId: string;
  actorSteamId: string | null;
  actorFactionId: string;
  actorSeat: string | null;
  r1Home: unknown;
  r1Away: unknown;
  r2Home: unknown;
  r2Away: unknown;
  roster?: unknown;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const r1Home = clampTicket(opts.r1Home);
  const r1Away = clampTicket(opts.r1Away);
  const r2Home = clampTicket(opts.r2Home);
  const r2Away = clampTicket(opts.r2Away);
  if (r1Home == null || r1Away == null || r2Home == null || r2Away == null) {
    return { ok: false, error: "bad_tickets" };
  }

  const match = await prisma.factionLeagueMatch.findUnique({
    where: { id: opts.matchId },
  });
  if (!match) return { ok: false, error: "no_match" };
  if (match.status === "settled") return { ok: false, error: "already_settled" };

  const keech = Boolean(
    opts.actorSteamId && isBuiltinSuperAdmin(opts.actorSteamId)
  );
  const officer = opts.actorSeat === "LEADER" || opts.actorSeat === "DEPUTY";
  const plays =
    opts.actorFactionId === match.homeFactionId ||
    opts.actorFactionId === match.awayFactionId;
  if (!keech && !(officer && plays)) {
    return { ok: false, error: "forbidden" };
  }
  if (!keech && Date.now() < match.startsAt.getTime()) {
    return { ok: false, error: "too_early" };
  }

  let rosterJson = match.rosterJson;
  if (Array.isArray(opts.roster)) {
    const cleaned = parseRoster(JSON.stringify(opts.roster));
    rosterJson = JSON.stringify(cleaned);
  }

  const homeSum = r1Home + r2Home;
  const awaySum = r1Away + r2Away;

  if (homeSum === awaySum) {
    await prisma.factionLeagueMatch.update({
      where: { id: match.id },
      data: {
        r1Home,
        r1Away,
        r2Home,
        r2Away,
        status: "tied",
        winnerFactionId: null,
        rosterJson,
        settledByUserId: opts.actorUserId,
      },
    });
    return { ok: true };
  }

  const winnerFactionId =
    homeSum > awaySum ? match.homeFactionId : match.awayFactionId;

  await prisma.$transaction(async (tx) => {
    const fresh = await tx.factionLeagueMatch.findUnique({
      where: { id: match.id },
    });
    if (!fresh || fresh.status === "settled") return;
    await tx.factionLeagueMatch.update({
      where: { id: match.id },
      data: {
        r1Home,
        r1Away,
        r2Home,
        r2Away,
        status: "settled",
        winnerFactionId,
        rosterJson,
        settledAt: new Date(),
        settledByUserId: opts.actorUserId,
      },
    });
    await settleLeagueBets(tx, match.id, winnerFactionId);
  });

  return { ok: true };
}

export async function leagueBetBoard(opts: {
  viewerFactionId: string;
  viewerUserId: string | null;
  canBetTreasury: boolean;
  canBet: boolean;
}) {
  await ensureLeagueCalendar();
  const today = mskTodayYmd();
  const matches = await prisma.factionLeagueMatch.findMany({
    where: {
      OR: [{ day: { gte: today } }, { status: { in: ["scheduled", "tied"] } }],
    },
    include: {
      homeFaction: { select: { id: true, name: true, slug: true } },
      awayFaction: { select: { id: true, name: true, slug: true } },
      bets: {
        include: {
          placedBy: { select: { nick: true, name: true, steamName: true } },
          fromFaction: { select: { name: true } },
          pickFaction: { select: { name: true } },
        },
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy: { day: "asc" },
    take: 24,
  });

  let myPersonal = 0;
  let myTreasury = 0;
  if (opts.viewerUserId) {
    const u = await prisma.user.findUnique({
      where: { id: opts.viewerUserId },
      select: { blueberryBalance: true },
    });
    myPersonal = Math.max(0, u?.blueberryBalance || 0);
  }
  const fac = await prisma.faction.findUnique({
    where: { id: opts.viewerFactionId },
    select: { blueberryBalance: true },
  });
  myTreasury = Math.max(0, fac?.blueberryBalance || 0);

  const now = Date.now();
  return {
    canBet: opts.canBet,
    canBetTreasury: opts.canBetTreasury,
    canBetPersonal: opts.canBet,
    myPersonal,
    myTreasury,
    matches: matches.map((m) => {
      const pending = m.bets.filter((b) => b.status === "pending" || m.status === "settled");
      const pot = m.bets
        .filter((b) => (m.status === "settled" ? b.status !== "refunded" : b.status === "pending"))
        .reduce((s, b) => s + b.amount, 0);
      const counted = (b: { status: string }) =>
        m.status === "settled" ? b.status !== "refunded" : b.status === "pending";
      const homeStake = m.bets
        .filter((b) => b.pickFactionId === m.homeFactionId && counted(b))
        .reduce((s, b) => s + b.amount, 0);
      const awayStake = m.bets
        .filter((b) => b.pickFactionId === m.awayFactionId && counted(b))
        .reduce((s, b) => s + b.amount, 0);
      const myBets = m.bets.filter((b) => {
        if (opts.viewerUserId && b.isPersonal && b.placedByUserId === opts.viewerUserId) {
          return true;
        }
        if (!b.isPersonal && b.fromFactionId === opts.viewerFactionId) return true;
        return false;
      });
      const liveBets = m.bets.filter((b) =>
        m.status === "settled" ? b.status !== "refunded" : b.status === "pending"
      );
      const oddsOf = (stake: number) =>
        pot > 0 && stake > 0 ? Math.round((pot / stake) * 100) / 100 : null;
      return {
        id: m.id,
        day: m.day,
        dayLabel: formatDayRu(m.day),
        mapLabel: leagueMapLabel(m),
        timeLabel: LEAGUE_START_HM,
        serverLabel: m.serverLabel || "сервер уточняется",
        status: m.status,
        startsAt: m.startsAt.toISOString(),
        betsOpen: m.status !== "settled" && now < m.startsAt.getTime(),
        home: sideView(m.homeFaction),
        away: sideView(m.awayFaction),
        pot,
        homeStake,
        awayStake,
        homeOdds: oddsOf(homeStake),
        awayOdds: oddsOf(awayStake),
        winnerId: m.winnerFactionId,
        myBets: myBets.map((b) => ({
          id: b.id,
          pickFactionId: b.pickFactionId,
          amount: b.amount,
          isPersonal: b.isPersonal,
          status: b.status,
          payout: b.payout,
        })),
        bets: liveBets.map((b) => ({
          id: b.id,
          nick: b.placedBy.nick || b.placedBy.name || b.placedBy.steamName || "игрок",
          from: b.isPersonal ? "личный" : b.fromFaction?.name || "казна",
          pickFactionId: b.pickFactionId,
          pick: b.pickFaction.name,
          amount: b.amount,
          status: b.status,
          payout: b.payout,
        })),
        recent: pending.slice(-8).map((b) => ({
          nick: b.placedBy.nick || b.placedBy.name || b.placedBy.steamName || "игрок",
          from: b.isPersonal ? "личный" : b.fromFaction?.name || "казна",
          pick: b.pickFaction.name,
          amount: b.amount,
          status: b.status,
        })),
      };
    }),
  };
}

export async function placeLeagueBet(opts: {
  actorUserId: string;
  actorSteamId: string | null;
  fromFactionId: string;
  matchId: string;
  pickFactionId: string;
  amount: number;
  source?: LeagueBetSource;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const amount = Math.trunc(Number(opts.amount) || 0);
  if (amount < LEAGUE_BET_MIN) return { ok: false, error: "min_bet" };

  const keech = Boolean(
    opts.actorSteamId && isBuiltinSuperAdmin(opts.actorSteamId)
  );
  const mem = await prisma.factionMember.findUnique({
    where: { userId: opts.actorUserId },
    select: { factionId: true, seat: true },
  });
  let seat: string | null = null;
  if (!keech) {
    if (!mem || mem.factionId !== opts.fromFactionId) {
      return { ok: false, error: "not_member" };
    }
    seat = mem.seat;
  } else if (mem && mem.factionId === opts.fromFactionId) {
    seat = mem.seat;
  }

  const staffSeat = seat === "LEADER" || seat === "DEPUTY";
  const usePersonal =
    opts.source === "personal" || opts.source !== "treasury" || !staffSeat;
  if (!usePersonal && !staffSeat) return { ok: false, error: "forbidden_seat" };

  const match = await prisma.factionLeagueMatch.findUnique({
    where: { id: opts.matchId },
    include: {
      homeFaction: { select: { id: true, name: true } },
      awayFaction: { select: { id: true, name: true } },
    },
  });
  if (!match) return { ok: false, error: "no_match" };
  if (match.status === "settled") return { ok: false, error: "window_closed" };
  if (Date.now() >= match.startsAt.getTime()) {
    return { ok: false, error: "window_closed" };
  }
  if (
    opts.pickFactionId !== match.homeFactionId &&
    opts.pickFactionId !== match.awayFactionId
  ) {
    return { ok: false, error: "bad_pick" };
  }

  const pickName =
    opts.pickFactionId === match.homeFactionId
      ? match.homeFaction.name
      : match.awayFaction.name;

  const existing = usePersonal
    ? await prisma.factionLeagueBet.findFirst({
        where: {
          matchId: match.id,
          isPersonal: true,
          placedByUserId: opts.actorUserId,
          status: "pending",
        },
      })
    : await prisma.factionLeagueBet.findFirst({
        where: {
          matchId: match.id,
          fromFactionId: opts.fromFactionId,
          isPersonal: false,
          status: "pending",
        },
      });
  if (existing && existing.pickFactionId !== opts.pickFactionId) {
    return { ok: false, error: "other_pick" };
  }

  try {
    await prisma.$transaction(async (tx) => {
      if (usePersonal) {
        const u = await tx.user.findUnique({
          where: { id: opts.actorUserId },
          select: { blueberryBalance: true },
        });
        if (!u) throw new Error("user");
        const bal = Math.max(0, u.blueberryBalance || 0);
        if (bal < amount) throw new Error("insufficient_personal");
        if (existing) {
          await tx.factionLeagueBet.update({
            where: { id: existing.id },
            data: { amount: existing.amount + amount },
          });
        } else {
          await tx.factionLeagueBet.create({
            data: {
              matchId: match.id,
              fromFactionId: null,
              pickFactionId: opts.pickFactionId,
              amount,
              placedByUserId: opts.actorUserId,
              isPersonal: true,
              status: "pending",
            },
          });
        }
        await tx.user.update({
          where: { id: opts.actorUserId },
          data: { blueberryBalance: bal - amount },
        });
      } else {
        const f = await tx.faction.findUnique({
          where: { id: opts.fromFactionId },
          select: { blueberryBalance: true },
        });
        if (!f) throw new Error("faction");
        const treasury = Math.max(0, f.blueberryBalance || 0);
        if (treasury < amount) throw new Error("insufficient");
        let betId = existing?.id;
        if (existing) {
          await tx.factionLeagueBet.update({
            where: { id: existing.id },
            data: { amount: existing.amount + amount },
          });
        } else {
          const bet = await tx.factionLeagueBet.create({
            data: {
              matchId: match.id,
              fromFactionId: opts.fromFactionId,
              pickFactionId: opts.pickFactionId,
              amount,
              placedByUserId: opts.actorUserId,
              isPersonal: false,
              status: "pending",
            },
          });
          betId = bet.id;
        }
        await tx.factionLedgerEntry.create({
          data: {
            factionId: opts.fromFactionId,
            amount: -amount,
            kind: "league_bet",
            sourceKey: existing
              ? `league_bet_topup:${match.id}:${existing.id}:${Date.now()}`
              : `league_bet:${match.id}:${betId}`,
            note: `Ставка ${amount.toLocaleString("ru-RU")} ${BD_MARK} на «${pickName}» · лига ${match.day}`,
            userId: opts.actorUserId,
          },
        });
        await tx.faction.update({
          where: { id: opts.fromFactionId },
          data: { blueberryBalance: treasury - amount },
        });
      }
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "debit";
    if (
      msg === "insufficient" ||
      msg === "insufficient_personal" ||
      msg === "user" ||
      msg === "faction"
    ) {
      return { ok: false, error: msg === "user" || msg === "faction" ? "debit" : msg };
    }
      return { ok: false, error: "debit" };
  }

  return { ok: true };
}

export type { HomeLeagueCard };

export async function viewerLeagueAccess(opts: {
  userId: string | null;
  steamId: string | null;
}): Promise<{
  keech: boolean;
  factionId: string | null;
  factionName: string | null;
  canSeeLeague: boolean;
}> {
  const keech = Boolean(opts.steamId && isBuiltinSuperAdmin(opts.steamId));
  if (!opts.userId) {
    return { keech, factionId: null, factionName: null, canSeeLeague: keech };
  }
  const mem = await prisma.factionMember.findUnique({
    where: { userId: opts.userId },
    select: { factionId: true, faction: { select: { name: true } } },
  });
  const factionName = mem?.faction.name || null;
  return {
    keech,
    factionId: mem?.factionId || null,
    factionName,
    canSeeLeague:
      keech || isLeagueFactionName(factionName) || isLegionFactionName(factionName),
  };
}

const leagueMatchInclude = {
  homeFaction: { select: { id: true, name: true } },
  awayFaction: { select: { id: true, name: true } },
  ready: {
    where: { going: true },
    select: { userId: true, factionId: true, nick: true },
    orderBy: { nick: "asc" as const },
  },
};

async function nearestMatchForFaction(factionId: string, now = new Date()) {
  return prisma.factionLeagueMatch.findFirst({
    where: {
      status: "scheduled",
      startsAt: { gte: new Date(now.getTime() - 4 * 60 * 60 * 1000) },
      OR: [{ homeFactionId: factionId }, { awayFactionId: factionId }],
    },
    orderBy: { startsAt: "asc" },
    include: leagueMatchInclude,
  });
}

const LEGION_PLAYED_LOCK =
  "Ты уже играл за эту фракцию. Нельзя играть, пока не сыграешь за другие фракции.";
const LEGION_RESERVED_LOCK =
  "Эта фракция уже выбрана на другой матч. Сначала сыграй за остальные фракции круга.";
const LEGION_SIDE_LOCK = "В этом матче играют другие фракции.";

async function legionLocks(userId: string, factions: { id: string; name: string }[]) {
  const rows = await prisma.factionLeagueReady.findMany({
    where: { userId, going: true },
    select: {
      matchId: true,
      factionId: true,
      match: { select: { status: true, startsAt: true, homeFactionId: true, awayFactionId: true } },
    },
    orderBy: { match: { startsAt: "asc" } },
  });
  const leagueIds = new Set(factions.map((f) => f.id));
  const played: string[] = [];
  const reserved = new Set<string>();
  for (const row of rows) {
    if (!leagueIds.has(row.factionId)) continue;
    const side =
      row.factionId === row.match.homeFactionId ||
      row.factionId === row.match.awayFactionId;
    if (!side) continue;
    if (row.match.status === "settled" || row.match.status === "tied") {
      played.push(row.factionId);
    } else {
      reserved.add(row.factionId);
    }
  }
  const cycle = new Set(legionCyclePlayed(played));
  return { cycle, reserved };
}

function legionSides(
  match: NonNullable<Awaited<ReturnType<typeof nearestMatchForFaction>>>,
  factions: { id: string; name: string }[],
  locks: { cycle: Set<string>; reserved: Set<string> },
  currentPick: string | null
) {
  return factions.map((faction) => {
    const inMatch =
      faction.id === match.homeFactionId || faction.id === match.awayFactionId;
    const played = locks.cycle.has(faction.id);
    const reserved = locks.reserved.has(faction.id) && faction.id !== currentPick;
    let reason = "";
    if (played) reason = LEGION_PLAYED_LOCK;
    else if (!inMatch) reason = LEGION_SIDE_LOCK;
    else if (reserved) reason = LEGION_RESERVED_LOCK;
    return {
      id: faction.id,
      name: faction.name,
      color: factionUiColor(faction.name),
      inMatch,
      locked: Boolean(reason),
      reason,
    };
  });
}

function cardFromMatch(
  match: NonNullable<Awaited<ReturnType<typeof nearestMatchForFaction>>>,
  factionName: string,
  opts: {
    going: boolean | null;
    canRsvp: boolean;
    legion?: boolean;
    pickFactionId?: string | null;
    sides?: HomeLeagueCard["sides"];
  }
): HomeLeagueCard {
  const homeReady = match.ready
    .filter((r) => r.factionId === match.homeFactionId)
    .map((r) => r.nick);
  const awayReady = match.ready
    .filter((r) => r.factionId === match.awayFactionId)
    .map((r) => r.nick);
  return {
    id: match.id,
    factionName,
    dayLabel: formatDayRu(match.day),
    timeLabel: LEAGUE_START_HM,
    homeName: match.homeFaction.name,
    awayName: match.awayFaction.name,
    homeColor: factionUiColor(match.homeFaction.name),
    awayColor: factionUiColor(match.awayFaction.name),
    serverLabel: match.serverLabel || "сервер уточняется",
    mapLabel: leagueMapLabel(match),
    mapReady: Boolean(match.mapPickedAt),
    going: opts.going,
    canRsvp: opts.canRsvp,
    homeReady,
    awayReady,
    homeGoing: homeReady.length,
    awayGoing: awayReady.length,
    legion: Boolean(opts.legion),
    pickFactionId: opts.pickFactionId || null,
    pickName:
      opts.pickFactionId === match.homeFactionId
        ? match.homeFaction.name
        : opts.pickFactionId === match.awayFactionId
          ? match.awayFaction.name
          : null,
    sides: opts.sides || [],
  };
}

export async function homeLeaguePreview(opts: {
  userId: string | null;
  steamId: string | null;
  now?: Date;
}): Promise<HomeLeagueCard[]> {
  const access = await viewerLeagueAccess(opts);
  if (!access.keech && !access.canSeeLeague) return [];
  await ensureLeagueCalendar(opts.now);
  const factions = await listLeagueFactions();
  const legion = isLegionFactionName(access.factionName);
  const visible = access.keech || legion
    ? factions
    : factions.filter((f) => f.id === access.factionId);
  const locks =
    legion && opts.userId ? await legionLocks(opts.userId, factions) : null;
  const cards: HomeLeagueCard[] = [];
  const seen = new Set<string>();
  const dated: { day: string; card: HomeLeagueCard }[] = [];
  for (const faction of visible) {
    const match = await nearestMatchForFaction(faction.id, opts.now);
    if (!match || seen.has(match.id)) continue;
    seen.add(match.id);
    const inMatch =
      access.factionId === match.homeFactionId ||
      access.factionId === match.awayFactionId;
    const mine =
      opts.userId && (inMatch || legion)
        ? await prisma.factionLeagueReady.findUnique({
            where: {
              matchId_userId: { matchId: match.id, userId: opts.userId },
            },
            select: { going: true, factionId: true },
          })
        : null;
    const open = Date.now() < match.startsAt.getTime();
    const pickFactionId = mine?.going ? mine.factionId : null;
    dated.push({
      day: match.day,
      card: cardFromMatch(match, faction.name, {
        going: mine ? mine.going : null,
        canRsvp: Boolean((inMatch || legion) && open),
        legion,
        pickFactionId,
        sides: locks ? legionSides(match, factions, locks, pickFactionId) : [],
      }),
    });
  }
  dated.sort((a, b) => a.day.localeCompare(b.day));
  for (const row of dated) cards.push(row.card);
  return cards;
}

export async function setLeagueReady(opts: {
  matchId: string;
  userId: string;
  steamId: string | null;
  nick: string;
  going: boolean;
  sideFactionId?: string | null;
}): Promise<{ ok: true; cards: HomeLeagueCard[] } | { ok: false; error: string }> {
  await ensureLeagueCalendar();
  const access = await viewerLeagueAccess({
    userId: opts.userId,
    steamId: opts.steamId,
  });
  if (!access.factionId) return { ok: false, error: "forbidden" };
  const legion = isLegionFactionName(access.factionName);
  const match = legion
    ? await prisma.factionLeagueMatch.findUnique({
        where: { id: opts.matchId },
        include: leagueMatchInclude,
      })
    : await nearestMatchForFaction(access.factionId);
  if (!match || match.id !== opts.matchId) return { ok: false, error: "no_match" };
  if (legion) {
    if (match.status !== "scheduled") return { ok: false, error: "no_match" };
    const homeNearest = await nearestMatchForFaction(match.homeFactionId);
    const awayNearest = await nearestMatchForFaction(match.awayFactionId);
    if (homeNearest?.id !== match.id && awayNearest?.id !== match.id) {
      return { ok: false, error: "no_match" };
    }
  }
  if (Date.now() >= match.startsAt.getTime()) return { ok: false, error: "closed" };
  const inMatch =
    access.factionId === match.homeFactionId ||
    access.factionId === match.awayFactionId;
  if (!inMatch && !legion) return { ok: false, error: "forbidden" };
  let factionId = access.factionId;
  if (legion && opts.going) {
    const side = String(opts.sideFactionId || "");
    if (side !== match.homeFactionId && side !== match.awayFactionId) {
      return { ok: false, error: "need_side" };
    }
    const factions = await listLeagueFactions();
    const locks = await legionLocks(opts.userId, factions);
    const already =
      (
        await prisma.factionLeagueReady.findUnique({
          where: { matchId_userId: { matchId: match.id, userId: opts.userId } },
          select: { going: true, factionId: true },
        })
      ) || null;
    const currentPick = already?.going ? already.factionId : null;
    if (locks.cycle.has(side)) return { ok: false, error: "legion_played" };
    if (locks.reserved.has(side) && side !== currentPick) {
      return { ok: false, error: "legion_reserved" };
    }
    factionId = side;
  } else if (legion) {
    factionId = access.factionId;
  }
  const nick = opts.nick.trim() || "игрок";
  await prisma.factionLeagueReady.upsert({
    where: { matchId_userId: { matchId: match.id, userId: opts.userId } },
    create: {
      matchId: match.id,
      userId: opts.userId,
      factionId,
      nick,
      going: opts.going,
    },
    update: { going: opts.going, nick, factionId },
  });
  const cards = await homeLeaguePreview({
    userId: opts.userId,
    steamId: opts.steamId,
  });
  if (!cards.length) return { ok: false, error: "no_match" };
  return { ok: true, cards };
}
