import { NextResponse } from "next/server";
import { requireMarketUser } from "@/lib/bbCoinMarketAuth";
import {
  exchangeCurrency,
  getFxExchangePayload,
} from "@/lib/fxRate";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const gate = await requireMarketUser();
  if ("error" in gate) return gate.error;
  const url = new URL(req.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const payload = await getFxExchangePayload(gate.user.id, gate.user.steamId, {
    from,
    to,
  });
  return NextResponse.json({ ok: true, ...payload });
}

export async function POST(req: Request) {
  const gate = await requireMarketUser();
  if ("error" in gate) return gate.error;
  const body = (await req.json().catch(() => ({}))) as {
    direction?: string;
    amount?: number;
  };
  const direction =
    body.direction === "bd_to_bbc" ? "bd_to_bbc" : body.direction === "bbc_to_bd"
      ? "bbc_to_bd"
      : null;
  if (!direction) {
    return NextResponse.json({ ok: false, error: "direction" }, { status: 400 });
  }
  const amount = Math.trunc(Number(body.amount) || 0);
  const res = await exchangeCurrency({
    userId: gate.user.id,
    steamId: gate.user.steamId,
    direction,
    amount,
  });
  if (!res.ok) {
    const status =
      res.error === "insufficient" ? 402 : res.error === "amount" ? 400 : 400;
    return NextResponse.json(res, { status });
  }
  return NextResponse.json(res);
}
