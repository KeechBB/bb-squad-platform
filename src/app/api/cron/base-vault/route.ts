import { NextResponse } from "next/server";
import { payoutFactionBaseVaults } from "@/lib/factionBase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(req: Request): boolean {
  const secret =
    process.env.CRON_SECRET || process.env.ATTENDANCE_CRON_SECRET || "";
  if (!secret) {
    return req.headers.get("x-bb-base-vault-cron") === "1";
  }
  const auth = req.headers.get("authorization") || "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const hdr = req.headers.get("x-cron-secret") || "";
  return (
    bearer === secret ||
    hdr === secret ||
    req.headers.get("x-bb-base-vault-cron") === "1"
  );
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
