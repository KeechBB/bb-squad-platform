import { NextResponse } from "next/server";
import { requireMarketUser } from "@/lib/bbCoinMarketAuth";
import {
  applyForCredit,
  bankerTransfer,
  collectDueBankPayments,
  decideCredit,
  getBankPayload,
  matchRate,
  quoteCredit,
  repayCreditFull,
  saveRateRules,
  type BankCurrency,
} from "@/lib/bank";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function asCurrency(v: unknown): BankCurrency | null {
  if (v === "BD" || v === "BBC") return v;
  return null;
}

export async function GET(req: Request) {
  const gate = await requireMarketUser();
  if ("error" in gate) return gate.error;
  const url = new URL(req.url);
  const page = Number(url.searchParams.get("page") || "1");
  const payload = await getBankPayload({
    userId: gate.user.id,
    steamId: gate.user.steamId,
    page,
  });
  return NextResponse.json({ ok: true, ...payload });
}

export async function POST(req: Request) {
  const gate = await requireMarketUser();
  if ("error" in gate) return gate.error;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action || "");

  if (action === "quote") {
    const currency = asCurrency(body.currency);
    const amount = Math.trunc(Number(body.amount) || 0);
    const days = Math.trunc(Number(body.days) || 0);
    if (!currency || amount < 1 || days < 1) {
      return NextResponse.json({ ok: false, error: "amount" }, { status: 400 });
    }
    const payload = await getBankPayload({
      userId: gate.user.id,
      steamId: gate.user.steamId,
    });
    const rule = matchRate(payload.rates, currency, amount, days);
    const q = quoteCredit({
      amount,
      days,
      ratePct: rule ? rule.percent : 0,
    });
    return NextResponse.json({
      ok: true,
      ...q,
      matchedRuleId: rule?.id || null,
      individual: !rule,
    });
  }

  if (action === "apply") {
    const currency = asCurrency(body.currency);
    if (!currency) {
      return NextResponse.json({ ok: false, error: "currency" }, { status: 400 });
    }
    const res = await applyForCredit({
      userId: gate.user.id,
      steamId: gate.user.steamId,
      currency,
      amount: Number(body.amount),
      days: Number(body.days),
    });
    if (!res.ok) {
      return NextResponse.json(res, { status: 400 });
    }
    return NextResponse.json(res);
  }

  if (action === "decide") {
    const res = await decideCredit({
      bankerUserId: gate.user.id,
      bankerSteamId: gate.user.steamId,
      creditId: String(body.id || ""),
      approve: Boolean(body.approve),
      comment: body.comment != null ? String(body.comment) : "",
    });
    if (!res.ok) {
      const status = res.error === "forbidden" ? 403 : 400;
      return NextResponse.json(res, { status });
    }
    return NextResponse.json(res);
  }

  if (action === "repay") {
    const res = await repayCreditFull({
      userId: gate.user.id,
      creditId: String(body.id || ""),
    });
    if (!res.ok) {
      return NextResponse.json(res, { status: 400 });
    }
    return NextResponse.json(res);
  }

  if (action === "transfer") {
    const currency = asCurrency(body.currency);
    const direction =
      body.direction === "from_bank" ? "from_bank" : "to_bank";
    if (!currency) {
      return NextResponse.json({ ok: false, error: "currency" }, { status: 400 });
    }
    const res = await bankerTransfer({
      userId: gate.user.id,
      steamId: gate.user.steamId,
      direction,
      currency,
      amount: Number(body.amount),
    });
    if (!res.ok) {
      const status = res.error === "forbidden" ? 403 : 400;
      return NextResponse.json(res, { status });
    }
    return NextResponse.json(res);
  }

  if (action === "saveRates") {
    const rules = Array.isArray(body.rules) ? body.rules : [];
    const res = await saveRateRules(
      gate.user.steamId,
      rules.map((r) => {
        const row = r as Record<string, unknown>;
        return {
          currency: asCurrency(row.currency) || "BBC",
          minAmount: Number(row.minAmount),
          maxAmount:
            row.maxAmount == null || row.maxAmount === ""
              ? null
              : Number(row.maxAmount),
          minDays: Number(row.minDays),
          maxDays: Number(row.maxDays),
          percent: Number(row.percent),
        };
      }),
    );
    if (!res.ok) {
      const status = res.error === "forbidden" ? 403 : 400;
      return NextResponse.json(res, { status });
    }
    return NextResponse.json(res);
  }

  if (action === "collect") {
    if (!(await import("@/lib/bank")).isBankerSteam(gate.user.steamId)) {
      return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
    }
    const res = await collectDueBankPayments();
    return NextResponse.json({ ok: true, ...res });
  }

  return NextResponse.json({ ok: false, error: "action" }, { status: 400 });
}
