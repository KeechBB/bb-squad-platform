import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/requireAdmin";
import { BD_MARK } from "@/lib/blueberryDollar";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Все денежные переводы B$ в ActionLog. */
const BD_MONEY_ACTIONS = [
  "bd_transfer",
  "bd_deposit",
  "bd_personal_to_treasury",
  "bd_gift",
  "bd_gift_reversal",
  "bd_withdraw",
] as const;

type Meta = {
  amount?: number;
  feeBd?: number;
  feePct?: number;
  sameFaction?: boolean;
  toFactionName?: string;
};

function asMeta(raw: unknown): Meta {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as Meta;
}

function kindLabel(action: string): string {
  switch (action) {
    case "bd_transfer":
      return "Перевод игроку";
    case "bd_deposit":
    case "bd_personal_to_treasury":
      return "Взнос в казну";
    case "bd_gift":
      return "Подарок из казны";
    case "bd_gift_reversal":
      return "Отмена подарка";
    case "bd_withdraw":
      return "Вывод из казны";
    default:
      return action;
  }
}

export async function GET(req: Request) {
  const gate = await requireAdmin();
  if (gate.error) return gate.error;

  const url = new URL(req.url);
  const suggest = String(url.searchParams.get("suggest") || "").trim();
  const q = String(url.searchParams.get("q") || "").trim();
  const sortRaw = String(url.searchParams.get("sort") || "desc").toLowerCase();
  const sort: "asc" | "desc" = sortRaw === "asc" ? "asc" : "desc";
  const pageRaw = Number(url.searchParams.get("page") || "1");
  const page = Math.max(1, Number.isFinite(pageRaw) ? Math.trunc(pageRaw) : 1);
  const pageSize = 50;
  const skipCount = url.searchParams.get("skipCount") === "1";

  // Подсказки: только User.nick (быстро), без тяжёлого ActionLog.
  if (suggest.length >= 1) {
    const users = await prisma.user.findMany({
      where: { nick: { startsWith: suggest, mode: "insensitive" } },
      select: { nick: true },
      orderBy: { nick: "asc" },
      take: 15,
    });
    const suggestions = users
      .map((u) => u.nick)
      .filter((n): n is string => Boolean(n));
    return NextResponse.json({ ok: true, suggestions });
  }

  const where = {
    category: "faction" as const,
    action: { in: [...BD_MONEY_ACTIONS] },
    ...(q
      ? {
          OR: [
            { actorNick: { contains: q, mode: "insensitive" as const } },
            { targetNick: { contains: q, mode: "insensitive" as const } },
            { searchText: { contains: q.toLowerCase() } },
          ],
        }
      : {}),
  };

  const rowsPromise = prisma.actionLog.findMany({
    where,
    orderBy: { createdAt: sort },
    skip: (page - 1) * pageSize,
    take: pageSize,
    select: {
      id: true,
      createdAt: true,
      action: true,
      message: true,
      actorNick: true,
      targetNick: true,
      meta: true,
    },
  });

  const totalPromise = skipCount
    ? Promise.resolve(-1)
    : prisma.actionLog.count({ where });

  const [total, rows] = await Promise.all([totalPromise, rowsPromise]);

  const entries = rows.map((r) => {
    const meta = asMeta(r.meta);
    const amount = Math.trunc(Number(meta.amount) || 0);
    const feeBd = Math.trunc(Number(meta.feeBd) || 0);
    const feePct = Number(meta.feePct);
    const toTreasury =
      r.action.includes("deposit") || r.action.includes("treasury");
    return {
      id: r.id,
      at: r.createdAt.toISOString(),
      action: r.action,
      kind: kindLabel(r.action),
      message: r.message,
      fromNick: r.actorNick || "—",
      toNick: r.targetNick || (toTreasury ? "Казна" : "—"),
      amount,
      feeBd,
      feePct: Number.isFinite(feePct) ? feePct : null,
      sameFaction:
        typeof meta.sameFaction === "boolean" ? meta.sameFaction : null,
      toFactionName: meta.toFactionName || null,
      amountLabel:
        amount > 0 ? `${amount.toLocaleString("ru-RU")} ${BD_MARK}` : "—",
      feeLabel:
        feeBd > 0
          ? `${feeBd.toLocaleString("ru-RU")} ${BD_MARK}${
              Number.isFinite(feePct) ? ` (${feePct}%)` : ""
            }`
          : "—",
    };
  });

  const pages =
    total < 0 ? Math.max(page, 1) : Math.max(1, Math.ceil(total / pageSize));
  return NextResponse.json({
    ok: true,
    entries,
    total: total < 0 ? null : total,
    page,
    pageSize,
    pages,
    sort,
    q,
    hasMore: entries.length === pageSize,
  });
}
