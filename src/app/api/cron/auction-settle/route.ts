import { NextRequest, NextResponse } from "next/server";
import {
  retargetOpenRecruitLotsTo0100,
  settleDueAuctions,
} from "@/lib/factionAuction";
import { cronSecretOk } from "@/lib/cronAuth";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

function authorized(req: NextRequest): boolean {
  return cronSecretOk(req);
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  try {
    const retargeted = await retargetOpenRecruitLotsTo0100();
    const settled = await settleDueAuctions();
    return NextResponse.json({ ok: true, retargeted, settled });
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: String((e as Error)?.message || e) },
      { status: 500 },
    );
  }
}

export async function GET(req: NextRequest) {
  return POST(req);
}
