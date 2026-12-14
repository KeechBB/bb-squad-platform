import { NextResponse } from "next/server";
import { requireMarketUser } from "@/lib/bbCoinMarketAuth";
import type { CaseBoostKind } from "@/lib/marketCaseBoost";
import { readCaseJackpots } from "@/lib/caseJackpotPool";
import {
  abortPendingCaseSpins,
  canAccessMarketCases,
  confirmPendingCaseSpins,
  getMarketCase,
  ensureCaseFunds,
  listMarketCasesPayload,
  openMarketCase,
  settlePendingCaseSpins,
  type MarketCaseId,
} from "@/lib/marketCases";
import { randomBytes } from "crypto";
import { CASE_SPIN_MS } from "@/lib/marketCaseBoost";
import { isCasesClosedForTraining } from "@/lib/marketCasesHours";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  const gate = await requireMarketUser();
  if ("error" in gate) return gate.error;
  const { user } = gate;
  const access = await canAccessMarketCases(user.steamId);
  if (!access) {
    return NextResponse.json({
      ok: true,
      access: false,
      wip: true,
      error: "bb_only",
      cases: [],
    });
  }
  // Вернулся после F5: если анимация уже «должна была» кончиться — зачислить лут (без возврата $).
  const pending = await prisma.caseSpinPending.findFirst({
    where: { userId: user.id },
    orderBy: { createdAt: "asc" },
    select: { createdAt: true },
  });
  if (
    pending &&
    Date.now() - pending.createdAt.getTime() >= CASE_SPIN_MS - 1500
  ) {
    await settlePendingCaseSpins({
      userId: user.id,
      steamId: user.steamId,
      force: true,
    });
  }
  const { getBbCoinBalance } = await import("@/lib/bbCoins");
  const { getPersonalBdBalance } = await import("@/lib/marketFactionPay");
  const { isNamedBankerSteam } = await import("@/lib/bank");
  const { applyBaseBuyPrice, getUserFactionBaseBoosts } = await import(
    "@/lib/factionBase"
  );
  const [casesRaw, jackpots, bbcBal, bdBal, allInBankerBlocked, boosts] =
    await Promise.all([
      listMarketCasesPayload(),
      readCaseJackpots(),
      getBbCoinBalance(user.id),
      getPersonalBdBalance(user.id),
      isNamedBankerSteam(user.steamId),
      getUserFactionBaseBoosts(user.id),
    ]);
  const cases = casesRaw.map((c) => {
    const priceBase = Number(c.price) || 0;
    const price = applyBaseBuyPrice(priceBase, boosts.caseDiscountPct);
    return {
      ...c,
      priceBase,
      price,
      caseDiscountPct: boosts.caseDiscountPct,
    };
  });
  return NextResponse.json({
    ok: true,
    access: true,
    wip: false,
    trainingLock: isCasesClosedForTraining(new Date(), user.steamId),
    cases,
    caseDiscountPct: boosts.caseDiscountPct,
    jackpots,
    balances: { BBC: bbcBal, BD: bdBal },
    allInBankerBlocked: Boolean(allInBankerBlocked),
  });
}

export async function POST(req: Request) {
  const gate = await requireMarketUser();
  if ("error" in gate) return gate.error;
  const { user } = gate;

  if (!(await canAccessMarketCases(user.steamId))) {
    return NextResponse.json({ ok: false, error: "wip" }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    caseId?: string;
    boost?: boolean;
    boostKind?: string;
    count?: number;
    batchId?: string;
  };

  // abort = force-settle (старый клиент / beacon): лут зачисляем, деньги не возвращаем.
  if (body.action === "abort" || body.action === "settle") {
    const res = await abortPendingCaseSpins({
      userId: user.id,
      steamId: user.steamId,
      batchId: body.batchId ? String(body.batchId) : undefined,
    });
    const jackpots = await readCaseJackpots();
    return NextResponse.json({ ok: true, ...res, jackpots });
  }

  if (body.action === "confirm") {
    const batchId = String(body.batchId || "");
    if (!batchId) {
      return NextResponse.json({ ok: false, error: "batch" }, { status: 400 });
    }
    const res = await confirmPendingCaseSpins({
      userId: user.id,
      steamId: user.steamId,
      batchId,
    });
    if (!res.ok) {
      const status = res.error === "too_early" ? 425 : 400;
      return NextResponse.json(res, { status });
    }
    return NextResponse.json(res);
  }

  if (isCasesClosedForTraining(new Date(), user.steamId)) {
    return NextResponse.json(
      { ok: false, error: "training_lock" },
      { status: 403 }
    );
  }

  const caseId = String(body.caseId || "") as MarketCaseId;
  if (!getMarketCase(caseId)) {
    return NextResponse.json({ ok: false, error: "case" }, { status: 400 });
  }
  const boostKind: CaseBoostKind | null =
    body.boostKind === "red"
      ? "red"
      : body.boostKind === "allin"
        ? "allin"
        : null;
  // ALL IN — только один прокрут на весь баланс.
  const count = boostKind === "allin" ? 1 : body.count === 2 ? 2 : 1;
  if (count === 2 || boostKind === "allin") {
    const funds = await ensureCaseFunds({
      caseId,
      userId: user.id,
      steamId: user.steamId,
      boostKind,
      count,
    });
    if (!funds.ok) {
      const status =
        funds.error === "insufficient" || funds.error === "insufficient_allin"
          ? 402
          : funds.error === "no_faction" ||
              funds.error === "allin_case" ||
              funds.error === "allin_banker"
            ? 403
            : 400;
      return NextResponse.json(funds, { status });
    }
  }

  const batchId = randomBytes(12).toString("hex");
  const spins = [];
  for (let i = 0; i < count; i++) {
    const res = await openMarketCase({
      caseId,
      userId: user.id,
      steamId: user.steamId,
      boostKind,
      batchId,
    });
    if (!res.ok) {
      if (!spins.length) {
        const status =
          res.error === "insufficient" || res.error === "insufficient_allin"
            ? 402
            : res.error === "wip" ||
                res.error === "coming_soon" ||
                res.error === "allin_case" ||
                res.error === "allin_banker" ||
                res.error === "training_lock"
              ? 403
              : res.error === "spin_in_progress"
                ? 409
                : res.error === "forbidden_seat" || res.error === "no_faction"
                  ? 403
                  : 400;
        return NextResponse.json(res, { status });
      }
      break;
    }
    spins.push(res);
  }
  if (!spins.length) {
    return NextResponse.json({ ok: false, error: "empty" }, { status: 400 });
  }
  const last = spins[spins.length - 1];
  return NextResponse.json({
    ...last,
    count: spins.length,
    batchId: last.batchId,
    spins: spins.map((spin) => ({
      result: spin.result,
      strip: spin.strip,
      landIndex: spin.landIndex,
      spent: spin.spent,
      spinId: spin.spinId,
    })),
  });
}
