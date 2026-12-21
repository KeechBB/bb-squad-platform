import { NextResponse } from "next/server";
import { cronSecretOk, cronUnauthorized } from "@/lib/cronAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Раньше этот прогрев читал всю лестницу RP в память воркера сайта.
 * Страницы берут готовые файлы и строки из базы, поэтому cron больше
 * не поднимает лестницу внутри процесса сайта.
 */
export async function GET(req: Request) {
  if (!cronSecretOk(req)) return cronUnauthorized();
  return NextResponse.json({ ok: true, skipped: "ready-files" });
}
