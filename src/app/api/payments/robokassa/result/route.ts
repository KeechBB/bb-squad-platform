import { NextResponse } from "next/server";
import { verifyResultSignature } from "@/lib/robokassa";
import { fulfillVipPurchaseOrder } from "@/lib/vipPurchaseFulfill";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Robokassa ResultURL (POST). Must reply plain text `OK{InvId}`.
 */
async function handle(req: Request) {
  const contentType = req.headers.get("content-type") || "";
  let params: URLSearchParams;
  if (contentType.includes("application/x-www-form-urlencoded")) {
    const raw = await req.text();
    params = new URLSearchParams(raw);
  } else if (contentType.includes("json")) {
    const body = (await req.json().catch(() => ({}))) as Record<string, string>;
    params = new URLSearchParams();
    for (const [k, v] of Object.entries(body)) params.set(k, String(v ?? ""));
  } else {
    // GET fallback / empty body
    params = new URL(req.url).searchParams;
    if (![...params.keys()].length) {
      const raw = await req.text().catch(() => "");
      if (raw) params = new URLSearchParams(raw);
    }
  }

  const outSum = String(params.get("OutSum") || "").trim();
  const invIdRaw = String(params.get("InvId") || "").trim();
  const signatureValue = String(params.get("SignatureValue") || "").trim();
  const paymentId =
    String(params.get("PaymentMethod") || params.get("IncCurrLabel") || "").trim() ||
    null;

  if (!outSum || !invIdRaw || !signatureValue) {
    return new NextResponse("bad request", { status: 400 });
  }
  if (!verifyResultSignature({ outSum, invId: invIdRaw, signatureValue })) {
    console.error("[robokassa] bad signature", { invIdRaw, outSum });
    return new NextResponse("bad signature", { status: 400 });
  }

  const invId = Number(invIdRaw);
  if (!Number.isInteger(invId) || invId <= 0) {
    return new NextResponse("bad inv", { status: 400 });
  }

  const result = await fulfillVipPurchaseOrder({
    invId,
    outSum,
    providerPaymentId: paymentId,
  });
  if (!result.ok) {
    console.error("[robokassa] fulfill fail", invId, result.error);
    // Still ACK if already paid; otherwise 500 so Robokassa retries
    if (result.error.startsWith("bad_status_")) {
      return new NextResponse(`OK${invId}`);
    }
    return new NextResponse(`fulfill:${result.error}`, { status: 500 });
  }
  return new NextResponse(`OK${invId}`);
}

export async function POST(req: Request) {
  return handle(req);
}

export async function GET(req: Request) {
  return handle(req);
}
