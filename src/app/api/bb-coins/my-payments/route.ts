import { NextResponse } from "next/server";
import { requireMarketUser } from "@/lib/bbCoinMarketAuth";
import { loadPersonalWalletHistory } from "@/lib/personalWalletHistory";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const gate = await requireMarketUser();
  if ("error" in gate) return gate.error;
  const url = new URL(req.url);
  const data = await loadPersonalWalletHistory({
    userId: gate.user.id,
    filter: url.searchParams.get("filter") || "all",
    currency: url.searchParams.get("currency") || "all",
    fromYmd: url.searchParams.get("from"),
    toYmd: url.searchParams.get("to"),
    page: Number(url.searchParams.get("page") || "1"),
  });
  return NextResponse.json(data);
}
