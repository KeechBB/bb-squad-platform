import { NextResponse } from "next/server";
import { requireMarketUser } from "@/lib/bbCoinMarketAuth";
import {
  applyForCredit,
  bankerTransfer,
  collectDueBankPayments,
  decideCredit,
  getBankPayload,
  matchRate,
  proposeCreditOffer,
  quoteCredit,
  repayCreditFull,
  respondCreditOffer,
  saveRateRules,
  setTrainingGarnish,
  type BankCurrency,
} from "@/lib/bank";
import {
  earlyCloseBankDeposit,
  openBankDeposit,
  saveDepositPresetRates,
} from "@/lib/bankDeposits";
import { canAccessBbClanMarketExtras } from "@/lib/marketBbClanAccess";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function asCurrency(v: unknown): BankCurrency | null {
  if (v === "BD" || v === "BBC") return v;
  return null;
}

async function requireBbClanBank(steamId: string | null | undefined) {
  const access = await canAccessBbClanMarketExtras(steamId);
  if (!access) {
    return NextResponse.json(
      { ok: false, access: false, error: "bb_only" },
      { status: 403 }
    );
  }
  return null;
}

export async function GET(req: Request) {
  const gate = await requireMarketUser();
  if ("error" in gate) return gate.error;
  const denied = await requireBbClanBank(gate.user.steamId);
  if (denied) return denied;
  const url = new URL(req.url);
  if (url.searchParams.get("view") === "desk") {
    const { loadBankDesk } = await import("@/lib/bankDesk");
    const desk = await loadBankDesk({ steamId: gate.user.steamId });
    if (!desk.ok) {
      return NextResponse.json(desk, { status: 403 });
    }
    return NextResponse.json(desk);
  }
  const page = Number(url.searchParams.get("page") || "1");
  const payload = await getBankPayload({
    userId: gate.user.id,
    steamId: gate.user.steamId,
    page,
  });
  return NextResponse.json({ ok: true, access: true, ...payload });
}

export async function POST(req: Request) {
  const gate = await requireMarketUser();
  if ("error" in gate) return gate.error;
  const denied = await requireBbClanBank(gate.user.steamId);
  if (denied) return denied;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action || "");

  if (action === "quote") {
    const payload = await getBankPayload({
      userId: gate.user.id,
      steamId: gate.user.steamId,
    });
    const byId =
      body.ruleId != null
        ? payload.rates.find((r) => r.id === String(body.ruleId))
        : null;
    const currency = byId?.currency || asCurrency(body.currency);
    const amount = Math.trunc(byId ? byId.amount : Number(body.amount) || 0);
    const days = Math.trunc(byId ? byId.days : Number(body.days) || 0);
    if (!currency || amount < 1 || days < 1) {
      return NextResponse.json({ ok: false, error: "amount" }, { status: 400 });
    }
    const rule =
      byId || matchRate(payload.rates, currency, amount, days);
    const q = quoteCredit({
      amount,
      days,
      ratePct: rule ? rule.percent : 0,
    });
    return NextResponse.json({
      ok: true,
      ...q,
      matchedRuleId: rule?.id || null,
      title: rule?.title || null,
      individual: !rule,
    });
  }

  if (action === "apply") {
    const currency = asCurrency(body.currency) || "BBC";
    const payFromRaw = String(body.payFrom || "");
    const payFrom =
      payFromRaw === "treasury" || payFromRaw === "personal"
        ? payFromRaw
        : null;
    const res = await applyForCredit({
      userId: gate.user.id,
      steamId: gate.user.steamId,
      currency,
      amount: Number(body.amount),
      days: Number(body.days),
      ruleId: body.ruleId != null ? String(body.ruleId) : null,
      custom: Boolean(body.custom),
      payFrom,
    });
    if (!res.ok) {
      return NextResponse.json(res, { status: 400 });
    }
    return NextResponse.json(res);
  }

  if (action === "propose") {
    const res = await proposeCreditOffer({
      bankerUserId: gate.user.id,
      bankerSteamId: gate.user.steamId,
      creditId: String(body.id || ""),
      ratePct: Number(body.ratePct),
    });
    if (!res.ok) {
      const status = res.error === "forbidden" ? 403 : 400;
      return NextResponse.json(res, { status });
    }
    return NextResponse.json(res);
  }

  if (action === "respondOffer") {
    const res = await respondCreditOffer({
      userId: gate.user.id,
      creditId: String(body.id || ""),
      accept: Boolean(body.accept),
    });
    if (!res.ok) {
      const status = res.error === "forbidden" ? 403 : 400;
      return NextResponse.json(res, { status });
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
    const rawAmt = body.amount;
    const amount =
      rawAmt == null || rawAmt === ""
        ? undefined
        : Math.trunc(Number(rawAmt));
    const res = await repayCreditFull({
      userId: gate.user.id,
      creditId: String(body.id || ""),
      amount,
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
          title: String(row.title || ""),
          currency: asCurrency(row.currency) || "BBC",
          amount: Number(row.amount),
          days: Number(row.days),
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

  if (action === "garnish") {
    const res = await setTrainingGarnish({
      bankerSteamId: gate.user.steamId,
      creditId: String(body.id || ""),
      enabled: body.enabled !== false,
    });
    if (!res.ok) {
      const status = res.error === "forbidden" ? 403 : 400;
      return NextResponse.json(res, { status });
    }
    return NextResponse.json(res);
  }

  if (action === "openDeposit") {
    const currency = asCurrency(body.currency) || "BBC";
    const payFromRaw = String(body.payFrom || "");
    const payFrom =
      payFromRaw === "treasury" || payFromRaw === "personal"
        ? payFromRaw
        : null;
    const res = await openBankDeposit({
      userId: gate.user.id,
      steamId: gate.user.steamId,
      presetKey: String(body.presetKey || ""),
      currency,
      amount: Number(body.amount),
      payFrom,
    });
    if (!res.ok) {
      return NextResponse.json(res, { status: 400 });
    }
    return NextResponse.json(res);
  }

  if (action === "earlyCloseDeposit") {
    const res = await earlyCloseBankDeposit({
      userId: gate.user.id,
      depositId: String(body.id || ""),
    });
    if (!res.ok) {
      return NextResponse.json(res, { status: 400 });
    }
    return NextResponse.json(res);
  }

  if (action === "saveDepositPresets") {
    const updates = Array.isArray(body.presets) ? body.presets : [];
    const res = await saveDepositPresetRates(
      gate.user.steamId,
      updates.map((p) => {
        const row = p as Record<string, unknown>;
        return {
          key: String(row.key || ""),
          percentBbc:
            row.percentBbc != null ? Number(row.percentBbc) : undefined,
          percentBd: row.percentBd != null ? Number(row.percentBd) : undefined,
          minAmount: row.minAmount != null ? Number(row.minAmount) : undefined,
          maxAmount: row.maxAmount != null ? Number(row.maxAmount) : undefined,
        };
      }),
    );
    if (!res.ok) {
      const status = res.error === "forbidden" ? 403 : 400;
      return NextResponse.json(res, { status });
    }
    return NextResponse.json(res);
  }

  return NextResponse.json({ ok: false, error: "action" }, { status: 400 });
}
