import { NextResponse } from "next/server";
import { requireMarketUser } from "@/lib/bbCoinMarketAuth";
import {
  bdPayErrorMessage,
  depositPersonalBdToTreasury,
  listAllFactionTransferTargets,
  transferPersonalBd,
} from "@/lib/marketFactionPay";
import { personLabel, writeActionLog } from "@/lib/actionLog";
import { prisma } from "@/lib/prisma";
import { BD_MARK } from "@/lib/blueberryDollar";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Справочник получателей: все игроки во фракциях (поиск по нику на клиенте). */
export async function GET() {
  const gate = await requireMarketUser();
  if ("error" in gate) return gate.error;
  const { user } = gate;

  const actorMember = await prisma.factionMember.findUnique({
    where: { userId: user.id },
    select: { factionId: true },
  });
  if (!actorMember) {
    return NextResponse.json(
      { ok: false, error: "no_faction", message: bdPayErrorMessage("no_faction") },
      { status: 400 }
    );
  }

  const targets = await listAllFactionTransferTargets({
    excludeUserId: user.id,
  });
  const { getFactionBaseBoostsByFactionId } = await import("@/lib/factionBase");
  const boosts = await getFactionBaseBoostsByFactionId(actorMember.factionId);
  return NextResponse.json({
    ok: true,
    myFactionId: actorMember.factionId,
    targets,
    transferSameFeePct: boosts.transferSameFeePct,
  });
}

/** Личный B$ → игрок во фракции (комиссия в банк) или (глава/зам) → казна. */
export async function POST(req: Request) {
  const gate = await requireMarketUser();
  if ("error" in gate) return gate.error;
  const { user } = gate;

  const body = (await req.json().catch(() => ({}))) as {
    toUserId?: string;
    toTreasury?: boolean;
    amount?: number;
  };
  const amount = Math.trunc(Number(body.amount) || 0);
  const toTreasury = Boolean(body.toTreasury);

  if (toTreasury) {
    const res = await depositPersonalBdToTreasury({
      actorUserId: user.id,
      actorSteamId: user.steamId,
      amount,
    });
    if (!res.ok) {
      const status =
        res.error === "insufficient_personal"
          ? 402
          : res.error === "forbidden_seat"
            ? 403
            : 400;
      return NextResponse.json(
        { ok: false, error: res.error, message: bdPayErrorMessage(res.error) },
        { status }
      );
    }
    const actor = await prisma.user.findUnique({
      where: { id: user.id },
      select: { nick: true, steamName: true, steamId: true },
    });
    const actorLabel = personLabel(actor || user);
    const feeNote =
      res.feeBd > 0
        ? ` (комиссия ${res.feePct}% = ${res.feeBd.toLocaleString("ru-RU")} ${BD_MARK} → банк)`
        : "";
    await writeActionLog({
      category: "faction",
      action: "bd_deposit",
      message: `${actorLabel} внёс ${res.amount.toLocaleString("ru-RU")} ${BD_MARK} в казну с личного${feeNote}`,
      actorId: user.id,
      actorNick: actorLabel,
      meta: {
        amount: res.amount,
        feeBd: res.feeBd,
        feePct: res.feePct,
        totalDebit: res.totalDebit,
        personalBdBalance: res.personalBdBalance,
        factionBalance: res.factionBalance,
      },
    });
    return NextResponse.json({
      ok: true,
      toTreasury: true,
      amount: res.amount,
      feeBd: res.feeBd,
      feePct: res.feePct,
      totalDebit: res.totalDebit,
      personalBdBalance: res.personalBdBalance,
      factionBalance: res.factionBalance,
    });
  }

  const toUserId = String(body.toUserId || "").trim();
  const res = await transferPersonalBd({
    actorUserId: user.id,
    toUserId,
    amount,
  });
  if (!res.ok) {
    const status = res.error === "insufficient_personal" ? 402 : 400;
    return NextResponse.json(
      { ok: false, error: res.error, message: bdPayErrorMessage(res.error) },
      { status }
    );
  }

  const actor = await prisma.user.findUnique({
    where: { id: user.id },
    select: { nick: true, steamName: true, steamId: true },
  });
  const actorLabel = personLabel(actor || user);
  const targetLabel = res.toNick;
  await writeActionLog({
    category: "faction",
    action: "bd_transfer",
    message: `${actorLabel} перевёл ${res.amount.toLocaleString("ru-RU")} ${BD_MARK} → ${targetLabel} (${res.toFactionName}, комиссия ${res.feePct}% = ${res.feeBd.toLocaleString("ru-RU")} ${BD_MARK} → банк)`,
    actorId: user.id,
    actorNick: actorLabel,
    targetId: res.toUserId,
    targetNick: targetLabel,
    meta: {
      amount: res.amount,
      feeBd: res.feeBd,
      feePct: res.feePct,
      totalDebit: res.totalDebit,
      sameFaction: res.sameFaction,
      toFactionName: res.toFactionName,
      personalBdBalance: res.personalBdBalance,
      recipientPersonalBalance: res.recipientPersonalBalance,
    },
  });

  return NextResponse.json({
    ok: true,
    amount: res.amount,
    feeBd: res.feeBd,
    feePct: res.feePct,
    totalDebit: res.totalDebit,
    sameFaction: res.sameFaction,
    toUserId: res.toUserId,
    toNick: res.toNick,
    toFactionName: res.toFactionName,
    personalBdBalance: res.personalBdBalance,
    recipientPersonalBalance: res.recipientPersonalBalance,
  });
}
