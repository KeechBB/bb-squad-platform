import { NextResponse } from "next/server";
import { payoutFactionBaseVaults } from "@/lib/factionBase";
import { cronSecretOk } from "@/lib/cronAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(req: Request): boolean {
  return cronSecretOk(req);
}

export async function POST(req: Request) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const result = await payoutFactionBaseVaults();
  return NextResponse.json({ ok: true, ...result });
}

export async function GET(req: Request) {
  return POST(req);
}
