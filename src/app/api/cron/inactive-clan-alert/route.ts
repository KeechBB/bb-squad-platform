import { NextRequest, NextResponse } from "next/server";
import { runInactiveClanAlerts } from "@/lib/inactiveClanAlert";
import { cronSecretOk } from "@/lib/cronAuth";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

function authorized(req: NextRequest): boolean {
  return cronSecretOk(req);
}

async function handle(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const url = new URL(req.url);
  const dryRun =
    url.searchParams.get("dry") === "1" ||
    url.searchParams.get("dryRun") === "1";
  const force =
    url.searchParams.get("force") === "1" ||
    url.searchParams.get("resend") === "1";
  try {
    const report = await runInactiveClanAlerts({ dryRun, force });
    return NextResponse.json(report);
  } catch (e) {
    return NextResponse.json(
      { ok: false, error: String((e as Error)?.message || e) },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  return handle(req);
}

export async function GET(req: NextRequest) {
  return handle(req);
}
