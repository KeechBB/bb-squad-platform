import { NextResponse } from "next/server";
import {
  buyMarketPatch,
  loadMarketPatchCatalog,
  sellAllMarketPatches,
  sellMarketPatch,
} from "@/lib/bbCoinPatchMarket";
import { requireMarketUser } from "@/lib/bbCoinMarketAuth";

export const dynamic = "force-dynamic";

export async function GET() {
  const gate = await requireMarketUser();
  if ("error" in gate) return gate.error;
  const { user } = gate;
  const patches = await loadMarketPatchCatalog({
    userId: user.id,
    steamId: user.steamId,
  });
  return NextResponse.json({ ok: true, patches });
}

export async function POST(req: Request) {
  const gate = await requireMarketUser();
  if ("error" in gate) return gate.error;
  const { user } = gate;

  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    patchId?: string;
    giftToUserId?: string;
    qty?: number;
  };
  const action = String(body.action || "");
  const patchId = String(body.patchId || "");
  const giftToUserId = body.giftToUserId
    ? String(body.giftToUserId)
    : undefined;
  const qty =
    typeof body.qty === "number" && Number.isFinite(body.qty)
      ? Math.trunc(body.qty)
      : undefined;

  if (action === "buy") {
    const res = await buyMarketPatch({
      userId: user.id,
      steamId: user.steamId,
      patchId,
      giftToUserId,
    });
    if (!res.ok) {
      const status =
        res.error === "insufficient"
          ? 402
          : res.error === "owned"
            ? 409
            : 400;
      return NextResponse.json(res, { status });
    }
    return NextResponse.json(res);
  }

  if (action === "sell") {
    const res = await sellMarketPatch({
      userId: user.id,
      steamId: user.steamId,
      patchId,
      qty,
    });
    if (!res.ok) {
      const status = res.error === "not_owned" ? 409 : 400;
      return NextResponse.json(res, { status });
    }
    return NextResponse.json(res);
  }

  if (action === "sell_all") {
    const res = await sellAllMarketPatches({
      userId: user.id,
      steamId: user.steamId,
    });
    if (!res.ok) {
      const status = res.error === "not_owned" ? 409 : 400;
      return NextResponse.json(res, { status });
    }
    return NextResponse.json(res);
  }

  return NextResponse.json({ ok: false, error: "action" }, { status: 400 });
}
