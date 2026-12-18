import { NextRequest, NextResponse } from "next/server";
import { tickFactionRace } from "@/lib/factionRaceEngine";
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
    const report = await tickFactionRace();
    let auctionSettled = 0;
    try {
      const { settleDueAuctions } = await import("@/lib/factionAuction");
      auctionSettled = await settleDueAuctions();
    } catch (ae) {
      console.error("auction settle cron", ae);
    }
    return NextResponse.json({ ...report, auctionSettled });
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
