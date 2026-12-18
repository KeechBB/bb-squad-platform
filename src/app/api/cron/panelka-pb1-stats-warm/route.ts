import { NextRequest, NextResponse } from "next/server";
import {
  warmPanelkaPb1StatsBatch,
  verifyPb1StatsSample,
} from "@/lib/panelkaPlayerPb1Stats";
import { cronSecretOk } from "@/lib/cronAuth";

export const dynamic = "force-dynamic";
export const maxDuration = 180;

function authorized(req: NextRequest): boolean {
  return cronSecretOk(req);
}

/** Warm PB1 player-card stats cache (admin panel). */
export async function POST(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const body = (await req.json().catch(() => ({}))) as {
      limit?: number;
      verify?: boolean;
      skipLiveIp?: boolean;
    };
    const warm = await warmPanelkaPb1StatsBatch({
      limit: body.limit,
      skipLiveIp: body.skipLiveIp !== false,
    });
    let verify = null as Awaited<ReturnType<typeof verifyPb1StatsSample>> | null;
    if (body.verify) {
      verify = await verifyPb1StatsSample({ sample: 10 });
    }
    return NextResponse.json({ ok: true, warm, verify });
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
