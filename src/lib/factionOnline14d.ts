/**
 * Онлайн фракционеров за 14 календарных дней (МСК):
 * TR1–TR5 + PB1/TPUB1/PUB → часы, дни, ср.ч/день.
 */
import { prisma } from "@/lib/prisma";
import { listBalanceFactions } from "@/lib/factionBalances";
import { mskParts } from "@/lib/squadSessions";
import {
  isPublicServerKey,
  isTrainingServerKey,
} from "@/lib/squadServers";

const HOURS_SERVERS = new Set([
  "TR1",
  "TR2",
  "TR3",
  "TR4",
  "TR5",
  "PB1",
  "TPUB1",
  "PUB",
]);

export type Online14dFaction = {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  color: string;
};

export type Online14dRow = {
  userId: string;
  nick: string;
  factionId: string;
  factionName: string;
  factionSlug: string;
  factionLogoUrl: string | null;
  factionColor: string;
  hours: number;
  trHours: number;
  pubHours: number;
  days: number;
  avgPerDay: number;
};

export type Online14dPayload = {
  startYmd: string;
  endYmd: string;
  rangeLabel: string;
  factions: Online14dFaction[];
  rows: Online14dRow[];
};

function ymdFromParts(y: number, m: number, day: number): string {
  return `${y}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function mskYmd(d: Date): string {
  const p = mskParts(d);
  return ymdFromParts(p.y, p.m, p.day);
}

/** Начало календарного дня МСК как UTC Date. */
function mskDayStartUtc(ymd: string): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 0, 0, 0) - 3 * 3600 * 1000);
}

function addDaysYmd(ymd: string, delta: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + delta);
  return ymdFromParts(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

function fmtRu(ymd: string): string {
  const [y, m, d] = ymd.split("-");
  return `${d}.${m}.${y}`;
}

type Span = { a: number; b: number };

function clipOnline(
  joined: Date,
  left: Date | null,
  nowMs: number,
  win0Ms: number,
  win1Ms: number,
): Span | null {
  let endMs: number;
  if (left == null) {
    endMs = Math.min(nowMs, joined.getTime() + 8 * 3600 * 1000);
  } else {
    endMs = left.getTime();
  }
  const startMs = joined.getTime();
  if (endMs < startMs) endMs = startMs;
  if (endMs - startMs > 14 * 3600 * 1000) {
    endMs = startMs + 14 * 3600 * 1000;
  }
  const a = Math.max(startMs, win0Ms);
  const b = Math.min(endMs, win1Ms);
  if (b <= a) return null;
  return { a, b };
}

function mergeSpans(spans: Span[]): Span[] {
  if (!spans.length) return [];
  const sorted = [...spans].sort((x, y) => x.a - y.a);
  const out: Span[] = [];
  let cur = { ...sorted[0] };
  for (let i = 1; i < sorted.length; i++) {
    const s = sorted[i];
    if (s.a <= cur.b) {
      cur.b = Math.max(cur.b, s.b);
    } else {
      out.push(cur);
      cur = { ...s };
    }
  }
  out.push(cur);
  return out;
}

/** Секунды по календарным дням МСК внутри окна START..END. */
function secondsByMskDay(
  spans: Span[],
  startYmd: string,
  endYmd: string,
): Map<string, number> {
  const by = new Map<string, number>();
  for (const { a, b } of spans) {
    let cur = a;
    while (cur < b) {
      const p = mskParts(new Date(cur));
      const ymd = ymdFromParts(p.y, p.m, p.day);
      const nextDay = mskDayStartUtc(addDaysYmd(ymd, 1)).getTime();
      const stop = Math.min(b, nextDay);
      if (ymd >= startYmd && ymd <= endYmd) {
        by.set(ymd, (by.get(ymd) || 0) + (stop - cur) / 1000);
      }
      cur = stop;
    }
  }
  return by;
}

function sumMap(m: Map<string, number>): number {
  let s = 0;
  for (const v of m.values()) s += v;
  return s;
}

export async function loadFactionOnline14d(): Promise<Online14dPayload> {
  const now = new Date();
  const endYmd = mskYmd(now);
  const startYmd = addDaysYmd(endYmd, -13);
  const win0 = mskDayStartUtc(startYmd);
  const win1 = mskDayStartUtc(addDaysYmd(endYmd, 1));
  const win0Ms = win0.getTime();
  const win1Ms = win1.getTime();
  const nowMs = now.getTime();

  const factions = await listBalanceFactions();
  const factionMeta: Online14dFaction[] = factions
    .map((f) => ({
      id: f.id,
      name: f.name,
      slug: f.slug,
      logoUrl: f.logoUrl,
      color: f.color,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "ru"));

  if (!factions.length) {
    return {
      startYmd,
      endYmd,
      rangeLabel: `${fmtRu(startYmd).slice(0, 5)}–${fmtRu(endYmd)}`,
      factions: [],
      rows: [],
    };
  }

  const byFaction = Object.fromEntries(factions.map((f) => [f.id, f]));
  const members = await prisma.factionMember.findMany({
    where: { factionId: { in: factions.map((f) => f.id) } },
    select: {
      factionId: true,
      user: {
        select: {
          id: true,
          nick: true,
          steamName: true,
          steamId: true,
        },
      },
    },
  });

  const userIds = members.map((m) => m.user.id);
  const steamIds = members
    .map((m) => m.user.steamId)
    .filter((s): s is string => Boolean(s));

  const queryFrom = new Date(win0Ms - 12 * 3600 * 1000);
  const queryTo = new Date(win1Ms + 2 * 3600 * 1000);

  const sessions =
    userIds.length === 0
      ? []
      : await prisma.squadServerSession.findMany({
          where: {
            joinedAt: { gte: queryFrom, lt: queryTo },
            OR: [
              { userId: { in: userIds } },
              ...(steamIds.length ? [{ steamId: { in: steamIds } }] : []),
            ],
          },
          select: {
            userId: true,
            steamId: true,
            serverKey: true,
            joinedAt: true,
            leftAt: true,
          },
        });

  const memberIds = new Set(userIds);
  const idBySteam = new Map(
    members
      .filter((m) => m.user.steamId)
      .map((m) => [m.user.steamId as string, m.user.id]),
  );

  const spansAll = new Map<string, Span[]>();
  const spansTr = new Map<string, Span[]>();
  const spansPub = new Map<string, Span[]>();

  for (const s of sessions) {
    const key = (s.serverKey || "").trim().toUpperCase();
    if (!HOURS_SERVERS.has(key)) continue;
    const uid =
      s.userId && memberIds.has(s.userId)
        ? s.userId
        : idBySteam.get(s.steamId) || "";
    if (!uid) continue;
    const span = clipOnline(s.joinedAt, s.leftAt, nowMs, win0Ms, win1Ms);
    if (!span) continue;
    const push = (map: Map<string, Span[]>) => {
      const list = map.get(uid) || [];
      list.push(span);
      map.set(uid, list);
    };
    push(spansAll);
    if (isTrainingServerKey(key)) push(spansTr);
    else if (isPublicServerKey(key)) push(spansPub);
  }

  const rows: Online14dRow[] = members.map((m) => {
    const f = byFaction[m.factionId]!;
    const all = secondsByMskDay(
      mergeSpans(spansAll.get(m.user.id) || []),
      startYmd,
      endYmd,
    );
    const tr = secondsByMskDay(
      mergeSpans(spansTr.get(m.user.id) || []),
      startYmd,
      endYmd,
    );
    const pub = secondsByMskDay(
      mergeSpans(spansPub.get(m.user.id) || []),
      startYmd,
      endYmd,
    );
    const totalSec = sumMap(all);
    const trSec = sumMap(tr);
    const pubSec = sumMap(pub);
    let days = 0;
    for (const v of all.values()) {
      if (v >= 60) days += 1;
    }
    const hours = totalSec / 3600;
    return {
      userId: m.user.id,
      nick: m.user.nick || m.user.steamName || "игрок",
      factionId: f.id,
      factionName: f.name,
      factionSlug: f.slug,
      factionLogoUrl: f.logoUrl,
      factionColor: f.color,
      hours,
      trHours: trSec / 3600,
      pubHours: pubSec / 3600,
      days,
      avgPerDay: days ? hours / days : 0,
    };
  });

  rows.sort(
    (a, b) =>
      a.hours - b.hours ||
      a.days - b.days ||
      a.nick.localeCompare(b.nick, "ru", { sensitivity: "base" }),
  );

  return {
    startYmd,
    endYmd,
    rangeLabel: `${fmtRu(startYmd).slice(0, 5)}–${fmtRu(endYmd)}`,
    factions: factionMeta,
    rows,
  };
}
