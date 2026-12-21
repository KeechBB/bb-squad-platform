import { NextResponse } from "next/server";
import {
  nightBetWindowAt,
  nightBetBoundsForDay,
  settleNightBetWindow,
} from "@/lib/factionNightBets";
import { cronSecretOk } from "@/lib/cronAuth";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(req: Request): boolean {
  return cronSecretOk(req);
}

/** Повторяем до готовности статистики, включая досрочно закрытые окна. */
export async function POST(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const now = new Date();
  const current = nightBetWindowAt(now);
  const due = await prisma.factionNightBetWindow.findMany({
    where: {
      status: { not: "settled" },
      endAt: { lte: now },
      OR: [{ status: "closing" }, { bets: { some: { status: "pending" } } }],
    },
    select: { id: true },
    orderBy: { endAt: "desc" },
  });
  const ids = new Set(due.map(({ id }) => id));
  if (now >= current.grindEnd) ids.add(current.id);
  const windows = [];
  for (const id of ids) {
    const bounds = nightBetBoundsForDay(id);
    if (bounds) windows.push({ windowId: id, ...await settleNightBetWindow(bounds, now) });
  }
  return NextResponse.json({ ok: true, windows });
}

export async function GET(req: Request) {
  return POST(req);
}
