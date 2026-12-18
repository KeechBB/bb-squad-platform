import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/requireAdmin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Тиры игроков сняты. Лог больше не отдаём и не пишем. */
export async function GET() {
  const gate = await requireAdmin();
  if (gate.error) return gate.error;
  return NextResponse.json({ entries: [] });
}

export async function POST() {
  const gate = await requireAdmin();
  if (gate.error) return gate.error;
  return NextResponse.json({ error: "Тиры игроков сняты" }, { status: 410 });
}
