import { NextResponse } from "next/server";
import { getKitTiersCached } from "@/lib/kitTiersCache";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "no-store",
};

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

/** Рейтинг китов без разбивки по тирам игроков. */
export async function GET() {
  try {
    const payload = await getKitTiersCached();
    const players = (payload.ranking.players || []).map(({ nick, total, levels }) => ({
      nick,
      total,
      levels,
    }));
    return NextResponse.json(
      {
        ok: true,
        tiers: [],
        ranking: {
          ...payload.ranking,
          players,
          byLevelTier: { 1: [], 2: [], 3: [] },
        },
        updatedAt: payload.updatedAt,
      },
      { headers: CORS }
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json(
      { ok: false, error: msg },
      { status: 500, headers: CORS }
    );
  }
}
