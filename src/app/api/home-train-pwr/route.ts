import { NextResponse } from "next/server";
import { emptyHomeTrainPwrBoard } from "@/lib/homeTrainPwr";

export const dynamic = "force-dynamic";

const hdr = {
  "Cache-Control": "public, max-age=60, stale-while-revalidate=120",
};

export async function GET() {
  try {
    return NextResponse.json(emptyHomeTrainPwrBoard(), { headers: hdr });
  } catch (e) {
    return NextResponse.json(
      {
        ...emptyHomeTrainPwrBoard(),
        error: String((e as Error)?.message || e),
      },
      { status: 200, headers: hdr }
    );
  }
}
