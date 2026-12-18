import { NextResponse } from "next/server";
import { emptyHomeCwPwrBoard } from "@/lib/homeCwPwr";

export const dynamic = "force-dynamic";

const hdr = {
  "Cache-Control": "public, max-age=60, stale-while-revalidate=120",
};

export async function GET() {
  return NextResponse.json(emptyHomeCwPwrBoard(), { headers: hdr });
}
