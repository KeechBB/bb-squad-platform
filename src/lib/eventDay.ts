/**
 * Ежедневный ивент дня (паблик «Фруктовый сад»).
 * Окно показа и подсчёта: 00:00–23:59 МСК (весь день).
 * Пул из 5 rare-нашивок Жатвы → каждый день (МСК) детерминированно 2 штуки:
 *   слот A = 100 киллов, слот B = 50 ресов.
 */
import { prisma } from "@/lib/prisma";
import { profileHistoryKey } from "@/lib/nickCollisions";
import {
  profilePatchUrl,
  type ProfilePatchId,
} from "@/lib/profilePatches";

/** Пул ивента дня (без шквала/разброса). */
export const EVENT_DAY_POOL = [
  "creator-immortal-c7a2-maple-neon",
  "creator-immortal-c7a2-aurora-ice",
  "creator-immortal-ak74m-ember-hex",
  "creator-immortal-malyuk-sunflower",
  "creator-immortal-malyuk-hex-tryzub",
] as const satisfies readonly ProfilePatchId[];

export type EventDayPoolId = (typeof EVENT_DAY_POOL)[number];

export const EVENT_DAY_KILLS_GOAL = 100;
export const EVENT_DAY_RES_GOAL = 50;

/** Минуты от полуночи МСК: старт подсчёта / показа */
export const EVENT_DAY_START_MIN = 0; // 00:00
/** Минуты от полуночи МСК: конец окна (включительно) */
export const EVENT_DAY_END_MIN = 23 * 60 + 59; // 23:59

export const EVENT_DAY_WINDOW_LABEL = "00:00–23:59";

const EVENT_DAY_TITLES: Record<EventDayPoolId, string> = {
  "creator-immortal-c7a2-maple-neon": "C7A2 «Кленовый неон»",
  "creator-immortal-c7a2-aurora-ice": "C7A2 «Аврора льда»",
  "creator-immortal-ak74m-ember-hex": "АК-74М «Тлеющий гекс»",
  "creator-immortal-malyuk-sunflower": "Малюк «Подсолнух»",
  "creator-immortal-malyuk-hex-tryzub": "Малюк «Тризуб-соты»",
};

export type EventDaySlotKind = "kills" | "res";

export type EventDaySlot = {
  patchId: EventDayPoolId;
  kind: EventDaySlotKind;
  goal: number;
  title: string;
  current: number;
  done: boolean;
  unlocked: boolean;
};

export type EventDayProgress = {
  /** YYYY-MM-DD МСК */
  day: string;
  /** «14.11.2026» */
  dayLabel: string;
  /** «с 00:00 до 23:59 МСК 14.11.2026» */
  untilLabel: string;
  /** Сейчас 00:00–23:59 МСК — блок на главной виден */
  live: boolean;
  kills: number;
  res: number;
  /** Две нашивки дня: [киллы, ресы] */
  slots: [EventDaySlot, EventDaySlot];
};

export function mskYmd(d = new Date()): string {
  return d.toLocaleDateString("en-CA", { timeZone: "Europe/Moscow" });
}

export function mskDayLabel(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return ymd;
  return `${m[3]}.${m[2]}.${m[1]}`;
}

export function mskMinutesNow(d = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Moscow",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(d);
  const h = Number(parts.find((p) => p.type === "hour")?.value || 0);
  const mi = Number(parts.find((p) => p.type === "minute")?.value || 0);
  return h * 60 + mi;
}

/** Блок на главной только в окне 00:00–23:59 МСК. */
export function isEventDayLive(d = new Date()): boolean {
  const min = mskMinutesNow(d);
  return min >= EVENT_DAY_START_MIN && min <= EVENT_DAY_END_MIN;
}

export function eventDayUntilLabel(ymd = mskYmd()): string {
  return `с 00:00 до 23:59 МСК ${mskDayLabel(ymd)}`;
}

function timeLabelMinutes(label: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(label || "").trim());
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(mi)) return null;
  return h * 60 + mi;
}

/** Катка попала в окно ивента (00:00–23:59 МСК). */
export function isEventDayMatchTime(timeLabel: string): boolean {
  const min = timeLabelMinutes(timeLabel);
  if (min == null) return false;
  return min >= EVENT_DAY_START_MIN && min <= EVENT_DAY_END_MIN;
}

function hashDay(ymd: string): number {
  let h = 2166136261;
  for (let i = 0; i < ymd.length; i++) {
    h ^= ymd.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Все неупорядоченные пары из пула (C(5,2)=10) — ротация без повтора подряд. */
function eventDayPairTable(): [EventDayPoolId, EventDayPoolId][] {
  const out: [EventDayPoolId, EventDayPoolId][] = [];
  for (let i = 0; i < EVENT_DAY_POOL.length; i++) {
    for (let j = i + 1; j < EVENT_DAY_POOL.length; j++) {
      out.push([EVENT_DAY_POOL[i]!, EVENT_DAY_POOL[j]!]);
    }
  }
  return out;
}

/**
 * Две нашивки на день МСК — одинаковые для всех.
 * Пара берётся из таблицы C(5,2) по номеру дня; [0]=киллы, [1]=ресы.
 */
export function pickEventDayPair(
  day = mskYmd()
): [EventDayPoolId, EventDayPoolId] {
  const pairs = eventDayPairTable();
  const dayMs = Date.parse(`${day}T12:00:00+03:00`);
  const dayIndex = Number.isFinite(dayMs)
    ? Math.floor(dayMs / 86_400_000)
    : hashDay(day);
  const pair = pairs[((dayIndex % pairs.length) + pairs.length) % pairs.length]!;
  // чередуем, кто на киллы / кто на ресы
  if (hashDay(day) % 2 === 1) return [pair[1], pair[0]];
  return [pair[0], pair[1]];
}

export function eventDayTitle(id: string): string {
  return EVENT_DAY_TITLES[id as EventDayPoolId] || id;
}

export function isEventDayPoolId(id: string): id is EventDayPoolId {
  return (EVENT_DAY_POOL as readonly string[]).includes(id);
}

/** Канон ивента дня: только Steam → nickKey `s#7656…`. */
export async function resolveEventDaySteamId(opts: {
  steamId?: string | null;
  nick?: string | null;
}): Promise<string | null> {
  const steam = String(opts.steamId || "").trim();
  if (/^7656\d{13}$/.test(steam)) return steam;
  const nick = String(opts.nick || "").trim();
  if (!nick) return null;
  const row = await prisma.user.findFirst({
    where: { nick: { equals: nick, mode: "insensitive" } },
    select: { steamId: true },
  });
  const sid = String(row?.steamId || "").trim();
  return /^7656\d{13}$/.test(sid) ? sid : null;
}

function ymdFromMatchId(id: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})-/.exec(String(id || ""));
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function hmFromMatchId(id: string): string | null {
  const m = /^\d{8}-(\d{2})(\d{2})-/.exec(String(id || ""));
  return m ? `${m[1]}:${m[2]}` : null;
}

function combatCount(v: unknown): number {
  if (typeof v === "number" && Number.isFinite(v)) return Math.max(0, v);
  if (Array.isArray(v)) return v.length;
  return 0;
}

/**
 * Канон прогресса ивента дня: slim public ladder (поля kills / revives).
 * ProfileMatchLine — только запасной путь (там раньше писали res=0 вместо revives).
 */
async function sumEventDayFromLadder(
  steamId: string,
  day: string
): Promise<{ kills: number; res: number } | null> {
  try {
    const { loadPublicRpLadder, lookupPlayerPublicRp } = await import(
      "@/lib/publicRp"
    );
    const ladder = await loadPublicRpLadder();
    if (!ladder?.players) return null;
    const player = await lookupPlayerPublicRp(`s#${steamId}`, { steamId });
    const matches = (player?.matches || []) as Array<{
      id?: string;
      date?: string;
      kills?: unknown;
      deaths?: unknown;
      revives?: unknown;
      res?: unknown;
      noks?: unknown;
      nok?: unknown;
    }>;
    if (!matches.length) return null;
    let kills = 0;
    let res = 0;
    let hit = 0;
    for (const m of matches) {
      const id = String(m.id || "");
      const ymd = String(m.date || "") || ymdFromMatchId(id) || "";
      if (ymd !== day) continue;
      const hm = hmFromMatchId(id) || "12:00";
      if (!isEventDayMatchTime(hm)) continue;
      hit += 1;
      kills += combatCount(m.kills);
      res += combatCount(m.revives ?? m.res);
    }
    if (!hit) return { kills: 0, res: 0 };
    return { kills, res };
  } catch {
    return null;
  }
}

export async function loadEventDayPublicStats(
  nick: string,
  steamId?: string | null
): Promise<{
  day: string;
  kills: number;
  res: number;
}> {
  const day = mskYmd();
  const sid = await resolveEventDaySteamId({ steamId, nick });
  if (!sid) return { day, kills: 0, res: 0 };

  const fromLadder = await sumEventDayFromLadder(sid, day);
  if (fromLadder) return { day, ...fromLadder };

  // Запас: ProfileMatchLine (может отставать / путать res↔revives).
  const steamKey = profileHistoryKey(sid, sid);
  const legacyNick = String(nick || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
  const keys = Array.from(
    new Set(
      [steamKey, legacyNick].filter((k) => Boolean(k) && k !== "angel#unresolved")
    )
  );

  const rows = await prisma.profileMatchLine.findMany({
    where: { kind: "public", playedOn: day, nickKey: { in: keys } },
    select: { kills: true, res: true, timeLabel: true, nickKey: true, matchId: true, payload: true },
  });

  const seen = new Set<string>();
  let kills = 0;
  let res = 0;
  for (const row of rows) {
    if (!isEventDayMatchTime(row.timeLabel)) continue;
    const mid = String(row.matchId || "");
    const dedupe = mid
      ? `${mid}|${row.nickKey}`
      : `${row.timeLabel}|${row.kills}|${row.res}|${row.nickKey}`;
    if (seen.has(dedupe)) continue;
    if (mid && row.nickKey !== steamKey) {
      const steamTwin = rows.some(
        (r) =>
          r.matchId === mid &&
          r.nickKey === steamKey &&
          isEventDayMatchTime(r.timeLabel)
      );
      if (steamTwin) continue;
    }
    seen.add(dedupe);
    kills += Math.max(0, Math.round(Number(row.kills) || 0));
    const payload = (row.payload || {}) as { revives?: unknown; res?: unknown };
    const resN = Math.max(
      0,
      Math.round(
        Number(payload.revives ?? row.res ?? payload.res) || 0
      )
    );
    res += resN;
  }
  return { day, kills, res };
}

export async function buildEventDayProgress(opts: {
  nick: string | null | undefined;
  steamId?: string | null;
  unlockedNickPatches?: readonly string[];
  now?: Date;
}): Promise<EventDayProgress> {
  const now = opts.now || new Date();
  const day = mskYmd(now);
  const live = isEventDayLive(now);
  const unlocks = new Set(opts.unlockedNickPatches || []);
  const stats =
    live && (opts.steamId || opts.nick)
      ? await loadEventDayPublicStats(opts.nick || "", opts.steamId)
      : { day, kills: 0, res: 0 };
  const kills = stats.kills;
  const res = stats.res;
  const [killsId, resId] = pickEventDayPair(day);

  const slotKills: EventDaySlot = {
    patchId: killsId,
    kind: "kills",
    goal: EVENT_DAY_KILLS_GOAL,
    title: eventDayTitle(killsId),
    current: kills,
    done: kills >= EVENT_DAY_KILLS_GOAL,
    unlocked: unlocks.has(killsId),
  };
  const slotRes: EventDaySlot = {
    patchId: resId,
    kind: "res",
    goal: EVENT_DAY_RES_GOAL,
    title: eventDayTitle(resId),
    current: res,
    done: res >= EVENT_DAY_RES_GOAL,
    unlocked: unlocks.has(resId),
  };

  return {
    day,
    dayLabel: mskDayLabel(day),
    untilLabel: eventDayUntilLabel(day),
    live,
    kills,
    res,
    slots: [slotKills, slotRes],
  };
}

export function eventDayRewardMeta(id: string): {
  title: string;
  body: string;
  imageUrl: string | null;
} | null {
  if (!isEventDayPoolId(id)) return null;
  const [killsId, resId] = pickEventDayPair();
  let body = `Нашивка ивента дня на паблике «Фруктовый сад» (00:00–23:59 МСК).`;
  if (id === killsId) {
    body = `Нашивка за ${EVENT_DAY_KILLS_GOAL} киллов в окне ивента дня (00:00–23:59 МСК) на паблике.`;
  } else if (id === resId) {
    body = `Нашивка за ${EVENT_DAY_RES_GOAL} ресов (подъёмы союзников из нока) в окне ивента дня (00:00–23:59 МСК) на паблике.`;
  }
  return {
    title: eventDayTitle(id),
    body,
    imageUrl: profilePatchUrl(id),
  };
}
