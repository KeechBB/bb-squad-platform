import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { viewerIsBlackberry } from "@/lib/cwReady";
import {
  buildHomeCwForecastDetail,
  type ForecastMode,
} from "@/lib/cwForecastDetail";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Подробный прогноз только для карточки КВ на главной. */
export async function GET(req: NextRequest) {
  const session = await getSession();
  const userId = session?.user?.id || "";
  if (!(await viewerIsBlackberry(userId))) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const matchId = String(req.nextUrl.searchParams.get("matchId") || "").trim();
  const modeRaw = String(req.nextUrl.searchParams.get("mode") || "baseline");
  const mode: ForecastMode = modeRaw === "roster" ? "roster" : "baseline";

  const detail = await buildHomeCwForecastDetail({ matchId, mode });
  if ("error" in detail) {
    const status =
      detail.error === "not_home_preview"
        ? 404
        : detail.error === "no_match"
          ? 400
          : 400;
    return NextResponse.json(detail, { status });
  }

  return NextResponse.json(
    { ok: true, forecast: detail },
    { headers: { "Cache-Control": "no-store" } }
  );
}
