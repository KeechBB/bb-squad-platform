import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { buildCwMatchAnalytics } from "@/lib/cwMatchAnalytics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Послематчевая аналитика КВ (вкладка в модалке статистики). */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "auth" }, { status: 401 });
  }

  const matchId = String(req.nextUrl.searchParams.get("matchId") || "").trim();
  const playersUrl = String(
    req.nextUrl.searchParams.get("playersUrl") || ""
  ).trim();
  const title = String(req.nextUrl.searchParams.get("title") || "").trim();
  const meeting = String(req.nextUrl.searchParams.get("meeting") || "").trim();
  const r1Tickets = String(
    req.nextUrl.searchParams.get("r1Tickets") || ""
  ).trim();
  const r2Tickets = String(
    req.nextUrl.searchParams.get("r2Tickets") || ""
  ).trim();

  const analytics = await buildCwMatchAnalytics({
    matchId,
    playersUrl,
    title,
    meeting,
    r1Tickets,
    r2Tickets,
  });
  if ("error" in analytics) {
    return NextResponse.json(analytics, { status: 404 });
  }
  return NextResponse.json(
    { ok: true, analytics },
    { headers: { "Cache-Control": "no-store" } }
  );
}
