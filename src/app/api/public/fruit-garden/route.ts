import { NextResponse } from "next/server";
import {
  getFruitGardenStatus,
  parseFruitGardenKey,
} from "@/lib/fruitGardenStatus";
import { clientIp, rateLimitOk } from "@/lib/rateLimit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Публичный онлайн Фруктового сада (PB1/PB2): игроки / очередь / карта / минуты раунда. */
export async function GET(req: Request) {
  if (!rateLimitOk(`fruit:${clientIp(req)}`, 40, 10_000)) {
    return NextResponse.json({ error: "slow down" }, { status: 429 });
  }
  const url = new URL(req.url);
  const key = parseFruitGardenKey(url.searchParams.get("key"));
  const status = await getFruitGardenStatus({ key });
  return NextResponse.json(status, {
    headers: {
      "Cache-Control": "public, max-age=5, stale-while-revalidate=15",
    },
  });
}
