import { NextRequest, NextResponse } from "next/server";
import { publishAttendanceBoard } from "@/lib/attendancePublish";
import { cronSecretOk } from "@/lib/cronAuth";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

function authorized(req: NextRequest): boolean {
  return cronSecretOk(req);
}

/** Hourly MSK publish — called by cron at :00 Europe/Moscow. */
export async function POST(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const env = await publishAttendanceBoard();
    return NextResponse.json({
      ok: true,
      hourKey: env.hourKey,
      publishedAt: env.publishedAt,
      registered: env.board.registered,
      top10: env.board.top10.length,
    });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: String((e as Error)?.message || e) },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  return POST(req);
}
