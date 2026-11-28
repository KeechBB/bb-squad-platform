import { NextResponse } from "next/server";
import { requireAdminOrPublicStaff } from "@/lib/requireAdmin";
import { readGamestateBunchStatus } from "@/lib/gamestateBunch";
import {
  querySysLoad,
  takeSysLoadSample,
  type SysLoadRange,
} from "@/lib/sysLoad";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseRange(raw: string | null): SysLoadRange {
  const v = String(raw || "hours").toLowerCase();
  if (v === "minutes" || v === "hours" || v === "days") return v;
  return "hours";
}

export async function GET(req: Request) {
  const gate = await requireAdminOrPublicStaff();
  if (gate.error) return gate.error;

  const url = new URL(req.url);
  const range = parseRange(url.searchParams.get("range"));
  const sampleNow = url.searchParams.get("sample") === "1";

  if (sampleNow) {
    try {
      await takeSysLoadSample();
    } catch {
      /* keep going with history */
    }
  }

  const [data, gamestateBunch] = await Promise.all([
    querySysLoad(range),
    readGamestateBunchStatus(),
  ]);
  return NextResponse.json(
    { ...data, gamestateBunch },
    {
      headers: { "Cache-Control": "private, no-store" },
    },
  );
}
