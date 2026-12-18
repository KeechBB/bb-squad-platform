import { NextResponse } from "next/server";
import {
  nightBetWindowAt,
  settleNightBetWindow,
} from "@/lib/factionNightBets";
import { cronSecretOk } from "@/lib/cronAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(req: Request): boolean {
  return cronSecretOk(req);
}

/** Итог ставок ровно после 01:00 МСК (кто набрал больше гринда за тренировку). */
export async function POST(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const now = new Date();
  const bounds = nightBetWindowAt(now);
  if (now.getTime() < bounds.grindEnd.getTime()) {
    return NextResponse.json({
      ok: true,
      skipped: true,
      reason: "before_01:00",
      windowId: bounds.id,
      grindEndIso: bounds.grindEnd.toISOString(),
    });
  }
  const result = await settleNightBetWindow(bounds, now);
  return NextResponse.json({
    ok: true,
    settled: result.settled,
    reason: result.reason,
    windowId: bounds.id,
  });
}

export async function GET(req: Request) {
  return POST(req);
}
