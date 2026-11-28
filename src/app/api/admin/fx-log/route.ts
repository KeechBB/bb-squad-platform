import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/requireAdmin";
import { BD_MARK } from "@/lib/blueberryDollar";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Meta = {
  direction?: "bbc_to_bd" | "bd_to_bbc";
  rate?: number;
  spentBbc?: number;
  debitBbc?: number;
  gotBd?: number;
  spentBd?: number;
  gotBbc?: number;
  taxAmount?: number;
  taxCurrency?: "BBC" | "BD";
};

function asMeta(raw: unknown): Meta {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as Meta;
}

function todayMskYmd(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** Inclusive MSK calendar day → UTC [from, to). */
function mskDayRange(dateStr: string): { from: Date; to: Date } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const from = new Date(`${dateStr}T00:00:00+03:00`);
  const to = new Date(`${dateStr}T24:00:00+03:00`);
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return null;
  return { from, to };
}

/** Inclusive MSK range fromYmd..toYmd → UTC [from, to). */
function mskInclusiveRange(
  fromYmd: string,
  toYmd: string
): { from: Date; to: Date } | null {
  const a = mskDayRange(fromYmd);
  const b = mskDayRange(toYmd);
  if (!a || !b) return null;
  if (a.from.getTime() > b.from.getTime()) {
    return { from: b.from, to: a.to };
  }
  return { from: a.from, to: b.to };
}

function monthRange(ym: string): { from: Date; to: Date } | null {
  if (!/^\d{4}-\d{2}$/.test(ym)) return null;
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m || m < 1 || m > 12) return null;
  const fromYmd = `${ym}-01`;
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const toYmd = `${ym}-${String(lastDay).padStart(2, "0")}`;
  return mskInclusiveRange(fromYmd, toYmd);
}

function monthLabelRu(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  const d = new Date(Date.UTC(y, m - 1, 1, 12));
  const name = new Intl.DateTimeFormat("ru-RU", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(d);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

export async function GET(req: Request) {
  const gate = await requireAdmin();
  if (gate.error) return gate.error;

  const url = new URL(req.url);
  const q = String(url.searchParams.get("q") || "").trim().toLowerCase();
  const direction = String(url.searchParams.get("direction") || "").trim();
  const fromYmd = String(url.searchParams.get("from") || "").trim();
  const toYmd = String(url.searchParams.get("to") || "").trim();
  const month = String(url.searchParams.get("month") || "").trim();
  const limitRaw = Number(url.searchParams.get("limit") || "500");
  const limit = Math.min(
    2000,
    Math.max(20, Number.isFinite(limitRaw) ? limitRaw : 500)
  );

  let createdAt: { gte: Date; lt: Date } | undefined;
  if (month) {
    const r = monthRange(month);
    if (r) createdAt = { gte: r.from, lt: r.to };
  } else if (fromYmd && toYmd) {
    const r = mskInclusiveRange(fromYmd, toYmd);
    if (r) createdAt = { gte: r.from, lt: r.to };
  } else if (fromYmd) {
    const r = mskDayRange(fromYmd);
    if (r) createdAt = { gte: r.from, lt: r.to };
  }

  const [rows, monthSeed] = await Promise.all([
    prisma.actionLog.findMany({
      where: {
        category: "market",
        action: "fx_exchange",
        ...(createdAt ? { createdAt } : {}),
        ...(q
          ? { searchText: { contains: q, mode: "insensitive" as const } }
          : {}),
      },
      orderBy: { createdAt: "desc" },
      take: Math.min(5000, limit * 3),
    }),
    prisma.actionLog.findMany({
      where: { category: "market", action: "fx_exchange" },
      orderBy: { createdAt: "desc" },
      take: 2000,
      select: { createdAt: true },
    }),
  ]);

  const monthSet = new Set<string>();
  for (const r of monthSeed) {
    const ym = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Moscow",
      year: "numeric",
      month: "2-digit",
    }).format(r.createdAt);
    monthSet.add(ym);
  }
  const todayYm = todayMskYmd().slice(0, 7);
  monthSet.add(todayYm);
  const months = [...monthSet]
    .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0))
    .map((ym) => ({ value: ym, label: monthLabelRu(ym) }));

  const actorIds = [
    ...new Set(
      rows.map((r) => r.actorId).filter((id): id is string => Boolean(id))
    ),
  ];
  const users = actorIds.length
    ? await prisma.user.findMany({
        where: { id: { in: actorIds } },
        select: { id: true, nick: true, steamName: true, steamId: true },
      })
    : [];
  const userById = new Map(users.map((u) => [u.id, u]));

  const entries = rows
    .map((r) => {
      const m = asMeta(r.meta);
      const dir =
        m.direction === "bd_to_bbc" || m.direction === "bbc_to_bd"
          ? m.direction
          : /→\s*BBC/u.test(r.message)
            ? ("bd_to_bbc" as const)
            : ("bbc_to_bd" as const);
      const u = r.actorId ? userById.get(r.actorId) : null;
      const nick = r.actorNick || u?.nick || u?.steamName || "—";
      const spentBbc =
        dir === "bbc_to_bd"
          ? Math.max(0, Math.trunc(Number(m.spentBbc) || 0))
          : 0;
      const gotBd =
        dir === "bbc_to_bd"
          ? Math.max(0, Math.trunc(Number(m.gotBd) || 0))
          : 0;
      const spentBd =
        dir === "bd_to_bbc"
          ? Math.max(0, Math.trunc(Number(m.spentBd) || 0))
          : 0;
      const gotBbc =
        dir === "bd_to_bbc"
          ? Math.max(0, Math.trunc(Number(m.gotBbc) || 0))
          : 0;
      return {
        id: r.id,
        at: r.createdAt.toISOString(),
        nick,
        steamId: u?.steamId || "",
        direction: dir,
        rate: Number(m.rate) || 0,
        spentBbc,
        gotBd,
        spentBd,
        gotBbc,
        taxAmount: Math.max(0, Math.trunc(Number(m.taxAmount) || 0)),
        taxCurrency:
          m.taxCurrency === "BD" || m.taxCurrency === "BBC"
            ? m.taxCurrency
            : null,
        fromLabel:
          dir === "bbc_to_bd"
            ? `${Math.max(spentBbc, Math.trunc(Number(m.debitBbc) || spentBbc)).toLocaleString("ru-RU")} BBC`
            : `${spentBd.toLocaleString("ru-RU")} ${BD_MARK}`,
        toLabel:
          dir === "bbc_to_bd"
            ? `${gotBd.toLocaleString("ru-RU")} ${BD_MARK}`
            : `${gotBbc.toLocaleString("ru-RU")} BBC`,
        message: r.message,
      };
    })
    .filter((e) => {
      if (direction === "bbc_to_bd" || direction === "bd_to_bbc") {
        if (e.direction !== direction) return false;
      }
      return true;
    })
    .slice(0, limit);

  return NextResponse.json({
    ok: true,
    entries,
    months,
    today: todayMskYmd(),
    bdMark: BD_MARK,
  });
}
