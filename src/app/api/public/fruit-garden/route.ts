import { NextResponse } from "next/server";
import { getFruitGardenStatus } from "@/lib/fruitGardenStatus";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Публичный онлайн Фруктового сада (PB1): игроки / очередь / карта / минуты раунда. */
export async function GET() {
  const status = await getFruitGardenStatus();
  return NextResponse.json(status, {
    headers: {
      "Cache-Control": "public, max-age=8, stale-while-revalidate=20",
    },
  });
}
