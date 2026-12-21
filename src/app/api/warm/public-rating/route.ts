import { NextResponse } from "next/server";
import { cronSecretOk, cronUnauthorized } from "@/lib/cronAuth";
import { getPublicRatingPagePayload } from "@/lib/publicRatingPageCache";


export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Прогрев паблик-таблицы + disk snapshot (cron) — секрет CRON_SECRET. */
export async function GET(req: Request) {
  if (!cronSecretOk(req)) return cronUnauthorized();
  const t0 = Date.now();
  // Только чтение готового файла. Пересчёт делает scripts/warm-public-rating.sh.
  const data = await getPublicRatingPagePayload();
  return NextResponse.json({
    ok: true,
    rows: data.board.rows.length,
    matches: data.board.matches,
    history: data.matchHistory.length,
    builtAt: data.builtAt,
    ms: Date.now() - t0,
  });
}
