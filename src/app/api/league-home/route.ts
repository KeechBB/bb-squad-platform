import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { homeLeaguePreview } from "@/lib/factionLeague";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getSession();
  const cards = await homeLeaguePreview({
    userId: session?.user?.id || null,
    steamId: session?.user?.steamId || null,
  });
  return NextResponse.json({ cards });
}
