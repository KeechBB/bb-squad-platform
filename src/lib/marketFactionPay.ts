/**
 * Оплата площадки из казны фракции (B$). Только глава / зам (+ Keech).
 */
import { prisma } from "@/lib/prisma";
import { isBuiltinSuperAdmin } from "@/lib/admin";
import { SITE_CREATOR_STEAM_ID } from "@/lib/profileBg";
import { BD_MARK } from "@/lib/blueberryDollar";
import { invalidateFxSupplyCache } from "@/lib/fxRate";
import {
  BD_TRANSFER_FEE_TREASURY_PCT,
  bdTransferFeeAmount,
  bdTransferFeePct,
  type BdTransferTarget,
} from "@/lib/bdTransferFees";

export type { BdTransferTarget };
export {
  BD_TRANSFER_FEE_SAME_PCT,
  BD_TRANSFER_FEE_CROSS_PCT,
  BD_TRANSFER_FEE_TREASURY_PCT,
  bdTransferFeeAmount,
  bdTransferFeePct,
} from "@/lib/bdTransferFees";

export type FactionPayCtx = {
  factionId: string;
  factionName: string;
  balance: number;
  seat: "LEADER" | "DEPUTY" | "MEMBER" | null;
  canSpend: boolean;
};

export type FactionMarketMember = {
  userId: string;
  nick: string;
  seat: "LEADER" | "DEPUTY" | "MEMBER";
};

export async function getFactionPayCtx(
  userId: string,
  steamId: string
): Promise<FactionPayCtx | null> {
  const mem = await prisma.factionMember.findUnique({
    where: { userId },
    select: {
      seat: true,
      faction: { select: { id: true, name: true, blueberryBalance: true } },
    },
  });
  if (!mem) return null;
  const keech =
    isBuiltinSuperAdmin(steamId) || steamId === SITE_CREATOR_STEAM_ID;
  const canSpend =
    keech || mem.seat === "LEADER" || mem.seat === "DEPUTY";
  return {
    factionId: mem.faction.id,
    factionName: mem.faction.name,
    balance: Math.max(0, mem.faction.blueberryBalance || 0),
    seat: mem.seat,
    canSpend,
  };
}

/** Состав фракции для подарка с площадки (B$). */
export async function listFactionMarketMembers(
  factionId: string
): Promise<FactionMarketMember[]> {
  const rows = await prisma.factionMember.findMany({
    where: { factionId },
    select: {
      userId: true,
      seat: true,
      user: { select: { nick: true, steamId: true } },
    },
    orderBy: [{ seat: "asc" }, { joinedAt: "asc" }],
  });
  const seatRank = { LEADER: 0, DEPUTY: 1, MEMBER: 2 } as const;
  return rows
    .filter((r) => !isBuiltinSuperAdmin(r.user.steamId))
    .map((r) => ({
      userId: r.userId,
      nick: r.user.nick || "—",
      seat: r.seat,
    }))
    .sort(
      (a, b) =>
        seatRank[a.seat] - seatRank[b.seat] ||
        a.nick.localeCompare(b.nick, "ru")
    );
}

/**
 * Кому уйдёт предмет за B$.
 * — без gift / gift=себе → себе, казна не нужна;
 * — gift другому → только глава/зам, списание с казны.
 */
export async function resolveBdGiftRecipient(opts: {
  buyerUserId: string;
  buyerSteamId: string;
  giftToUserId: string | null | undefined;
}): Promise<
  | {
      ok: true;
      recipientUserId: string;
      factionId: string;
      spendTreasury: boolean;
    }
  | { ok: false; error: string }
> {
  const ctx = await getFactionPayCtx(opts.buyerUserId, opts.buyerSteamId);
  if (!ctx) return { ok: false, error: "no_faction" };
  const giftTo = String(opts.giftToUserId || "").trim();
  if (!giftTo || giftTo === opts.buyerUserId) {
    return {
      ok: true,
      recipientUserId: opts.buyerUserId,
      factionId: ctx.factionId,
      spendTreasury: false,
    };
  }
  if (!ctx.canSpend) return { ok: false, error: "forbidden_seat" };
  const target = await prisma.factionMember.findUnique({
    where: { userId: giftTo },
    select: { factionId: true },
  });
  if (!target || target.factionId !== ctx.factionId) {
    return { ok: false, error: "gift_not_member" };
  }
  return {
    ok: true,
    recipientUserId: giftTo,
    factionId: ctx.factionId,
    spendTreasury: true,
  };
}

export async function debitFactionBd(opts: {
  factionId: string;
  amount: number;
  userId: string;
  note: string;
  sourceKey: string;
  /** По умолчанию market_buy; вклад из казны — bank_deposit. */
  kind?: string;
}): Promise<{ ok: true; balance: number } | { ok: false; error: string }> {
  const amount = Math.trunc(opts.amount);
  if (amount < 1) return { ok: false, error: "zero" };
  const kind = opts.kind || "market_buy";
  try {
    const balance = await prisma.$transaction(async (tx) => {
      const exists = await tx.factionLedgerEntry.findUnique({
        where: { sourceKey: opts.sourceKey },
      });
      if (exists) {
        // Тот же ключ, другая сумма — не «успех» (full-repay vs дневной платёж).
        if (Math.abs(Number(exists.amount) || 0) !== amount) {
          throw new Error("idempotent_mismatch");
        }
        const f = await tx.faction.findUnique({
          where: { id: opts.factionId },
          select: { blueberryBalance: true },
        });
        return Math.max(0, f?.blueberryBalance || 0);
      }
      const updated = await tx.faction.updateMany({
        where: { id: opts.factionId, blueberryBalance: { gte: amount } },
        data: { blueberryBalance: { decrement: amount } },
      });
      if (updated.count !== 1) throw new Error("insufficient");
      await tx.factionLedgerEntry.create({
        data: {
          factionId: opts.factionId,
          amount: -amount,
          kind,
          sourceKey: opts.sourceKey,
          note: opts.note,
          userId: opts.userId,
        },
      });
      const f = await tx.faction.findUnique({
        where: { id: opts.factionId },
        select: { blueberryBalance: true },
      });
      return Math.max(0, f?.blueberryBalance || 0);
    });
    return { ok: true, balance };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "insufficient") return { ok: false, error: "insufficient" };
    if (msg === "idempotent_mismatch") {
      return { ok: false, error: "idempotent_mismatch" };
    }
    return { ok: false, error: "debit" };
  }
}

export async function creditFactionBd(opts: {
  factionId: string;
  amount: number;
  userId: string;
  note: string;
  sourceKey: string;
  /** По умолчанию market_sell; возврат/%% вклада — bank_deposit_*. */
  kind?: string;
}): Promise<{ ok: true; balance: number } | { ok: false; error: string }> {
  const amount = Math.trunc(opts.amount);
  if (amount < 1) return { ok: false, error: "zero" };
  const kind = opts.kind || "market_sell";
  try {
    const balance = await prisma.$transaction(async (tx) => {
      const exists = await tx.factionLedgerEntry.findUnique({
        where: { sourceKey: opts.sourceKey },
      });
      if (exists) {
        const f = await tx.faction.findUnique({
          where: { id: opts.factionId },
          select: { blueberryBalance: true },
        });
        return Math.max(0, f?.blueberryBalance || 0);
      }
      const f = await tx.faction.update({
        where: { id: opts.factionId },
        data: { blueberryBalance: { increment: amount } },
        select: { blueberryBalance: true },
      });
      await tx.factionLedgerEntry.create({
        data: {
          factionId: opts.factionId,
          amount,
          kind,
          sourceKey: opts.sourceKey,
          note: opts.note,
          userId: opts.userId,
        },
      });
      return Math.max(0, f.blueberryBalance || 0);
    });
    return { ok: true, balance };
  } catch {
    return { ok: false, error: "credit" };
  }
}

export function bdPayErrorMessage(code: string): string {
  if (code === "no_faction")
    return "Нужна фракция: покупка/продажа за $ идёт через казну";
  if (code === "forbidden_seat")
    return `Казну (вывод / взнос) ведёт только глава / зам фракции (${BD_MARK})`;
  if (code === "insufficient") return `Недостаточно ${BD_MARK} в казне фракции`;
  if (code === "insufficient_personal")
    return `Недостаточно ${BD_MARK} на личном балансе`;
  if (code === "gift_not_member")
    return "Получатель должен быть в вашей фракции";
  if (code === "transfer_not_in_faction")
    return "Перевод только игрокам, которые состоят во фракции";
  if (code === "gift_self") return "Нельзя перевести себе с личного на личный";
  if (code === "gift_officer")
    return "Из казны нельзя другому главе/заму (себе или рядовому — можно)";
  if (code === "gift_required") return "Выбери получателя";
  if (code === "amount") return "Укажи сумму больше 0";
  return "Ошибка оплаты $";
}

export async function getPersonalBdBalance(userId: string): Promise<number> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: { blueberryBalance: true },
  });
  return Math.max(0, u?.blueberryBalance || 0);
}

export async function creditPersonalBd(opts: {
  userId: string;
  amount: number;
  kind?: string;
  note?: string | null;
  ref?: string | null;
}): Promise<{ ok: true; balance: number } | { ok: false; error: string }> {
  const amount = Math.trunc(opts.amount);
  if (amount < 1) return { ok: false, error: "zero" };
  const kind = String(opts.kind || "credit").slice(0, 64);
  const ref =
    opts.ref == null || opts.ref === "" ? null : String(opts.ref).slice(0, 120);
  try {
    const balance = await prisma.$transaction(async (tx) => {
      if (ref) {
        const exists = await tx.personalBdTx.findUnique({
          where: { userId_kind_ref: { userId: opts.userId, kind, ref } },
        });
        if (exists) {
          const u = await tx.user.findUnique({
            where: { id: opts.userId },
            select: { blueberryBalance: true },
          });
          return Math.max(0, u?.blueberryBalance || 0);
        }
      }
      const u = await tx.user.update({
        where: { id: opts.userId },
        data: { blueberryBalance: { increment: amount } },
        select: { blueberryBalance: true },
      });
      const next = Math.max(0, u.blueberryBalance || 0);
      await tx.personalBdTx.create({
        data: {
          userId: opts.userId,
          delta: amount,
          balanceAfter: next,
          kind,
          ref,
          note: opts.note || null,
        },
      });
      return next;
    });
    return { ok: true, balance };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg.includes("Unique constraint")) {
      return { ok: true, balance: await getPersonalBdBalance(opts.userId) };
    }
    return { ok: false, error: "credit" };
  }
}

export async function debitPersonalBd(opts: {
  userId: string;
  amount: number;
  kind?: string;
  note?: string | null;
  ref?: string | null;
}): Promise<{ ok: true; balance: number } | { ok: false; error: string }> {
  const amount = Math.trunc(opts.amount);
  if (amount < 1) return { ok: false, error: "zero" };
  const kind = String(opts.kind || "debit").slice(0, 64);
  const ref =
    opts.ref == null || opts.ref === "" ? null : String(opts.ref).slice(0, 120);
  try {
    const balance = await prisma.$transaction(async (tx) => {
      if (ref) {
        const exists = await tx.personalBdTx.findUnique({
          where: { userId_kind_ref: { userId: opts.userId, kind, ref } },
        });
        if (exists) {
          if (Math.abs(Number(exists.delta) || 0) !== amount) {
            throw new Error("idempotent_mismatch");
          }
          const u = await tx.user.findUnique({
            where: { id: opts.userId },
            select: { blueberryBalance: true },
          });
          return Math.max(0, u?.blueberryBalance || 0);
        }
      }
      const updated = await tx.user.updateMany({
        where: { id: opts.userId, blueberryBalance: { gte: amount } },
        data: { blueberryBalance: { decrement: amount } },
      });
      if (updated.count !== 1) throw new Error("insufficient");
      const u = await tx.user.findUnique({
        where: { id: opts.userId },
        select: { blueberryBalance: true },
      });
      const next = Math.max(0, u?.blueberryBalance || 0);
      await tx.personalBdTx.create({
        data: {
          userId: opts.userId,
          delta: -amount,
          balanceAfter: next,
          kind,
          ref,
          note: opts.note || null,
        },
      });
      return next;
    });
    return { ok: true, balance };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "insufficient") return { ok: false, error: "insufficient" };
    if (msg === "idempotent_mismatch") {
      return { ok: false, error: "idempotent_mismatch" };
    }
    if (msg.includes("Unique constraint")) {
      return { ok: true, balance: await getPersonalBdBalance(opts.userId) };
    }
    return { ok: false, error: "debit" };
  }
}

/**
 * Глава/зам: казна → личный баланс.
 * Можно себе (чтобы тратить на маркете) или рядовому игроку.
 * Другому главе/заму — нельзя.
 */
export async function giftFactionBdToMember(opts: {
  actorUserId: string;
  actorSteamId: string;
  toUserId: string;
  amount: number;
}): Promise<
  | {
      ok: true;
      factionBalance: number;
      recipientPersonalBalance: number;
      amount: number;
      toUserId: string;
      toSelf: boolean;
    }
  | { ok: false; error: string }
> {
  const amount = Math.trunc(Number(opts.amount) || 0);
  if (amount < 1) return { ok: false, error: "amount" };

  const ctx = await getFactionPayCtx(opts.actorUserId, opts.actorSteamId);
  if (!ctx) return { ok: false, error: "no_faction" };
  if (!ctx.canSpend) return { ok: false, error: "forbidden_seat" };

  const toSelf = opts.toUserId === opts.actorUserId;
  const target = await prisma.factionMember.findUnique({
    where: { userId: opts.toUserId },
    select: { factionId: true, seat: true },
  });
  if (!target || target.factionId !== ctx.factionId) {
    return { ok: false, error: "gift_not_member" };
  }
  if (
    !toSelf &&
    (target.seat === "LEADER" || target.seat === "DEPUTY")
  ) {
    return { ok: false, error: "gift_officer" };
  }

  const recipient = await prisma.user.findUnique({
    where: { id: opts.toUserId },
    select: { nick: true, steamName: true },
  });
  const toNick = recipient?.nick || recipient?.steamName || "игрок";
  const sourceKey = `member_gift:${ctx.factionId}:${opts.actorUserId}:${opts.toUserId}:${amount}:${Date.now()}`;
  const note = toSelf
    ? `Вывод ${amount.toLocaleString("ru-RU")} ${BD_MARK} из казны себе`
    : `Подарок ${amount.toLocaleString("ru-RU")} ${BD_MARK} → ${toNick}`;

  try {
    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.faction.updateMany({
        where: { id: ctx.factionId, blueberryBalance: { gte: amount } },
        data: { blueberryBalance: { decrement: amount } },
      });
      if (updated.count !== 1) throw new Error("insufficient");
      await tx.factionLedgerEntry.create({
        data: {
          factionId: ctx.factionId,
          amount: -amount,
          kind: toSelf ? "officer_withdraw" : "member_gift",
          sourceKey,
          note,
          userId: opts.actorUserId,
        },
      });
      const f = await tx.faction.findUnique({
        where: { id: ctx.factionId },
        select: { blueberryBalance: true },
      });
      const recipient = await tx.user.update({
        where: { id: opts.toUserId },
        data: { blueberryBalance: { increment: amount } },
        select: { blueberryBalance: true },
      });
      const recipBal = Math.max(0, recipient.blueberryBalance || 0);
      await tx.personalBdTx.create({
        data: {
          userId: opts.toUserId,
          delta: amount,
          balanceAfter: recipBal,
          kind: toSelf ? "treasury_withdraw" : "treasury_gift",
          ref: sourceKey,
          note,
        },
      });
      return {
        factionBalance: Math.max(0, f?.blueberryBalance || 0),
        recipientPersonalBalance: recipBal,
      };
    });
    return {
      ok: true,
      factionBalance: result.factionBalance,
      recipientPersonalBalance: result.recipientPersonalBalance,
      amount,
      toUserId: opts.toUserId,
      toSelf,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "insufficient") return { ok: false, error: "insufficient" };
    return { ok: false, error: "debit" };
  }
}

/**
 * Глава/зам: личный B$ → казна своей фракции.
 * Комиссия BD_TRANSFER_FEE_TREASURY_PCT% → касса банка.
 */
export async function depositPersonalBdToTreasury(opts: {
  actorUserId: string;
  actorSteamId: string;
  amount: number;
}): Promise<
  | {
      ok: true;
      personalBdBalance: number;
      factionBalance: number;
      amount: number;
      feeBd: number;
      feePct: number;
      totalDebit: number;
    }
  | { ok: false; error: string }
> {
  const amount = Math.trunc(Number(opts.amount) || 0);
  if (amount < 1) return { ok: false, error: "amount" };

  const ctx = await getFactionPayCtx(opts.actorUserId, opts.actorSteamId);
  if (!ctx) return { ok: false, error: "no_faction" };
  if (!ctx.canSpend) return { ok: false, error: "forbidden_seat" };

  const feePct = BD_TRANSFER_FEE_TREASURY_PCT;
  const feeBd = bdTransferFeeAmount(amount, feePct);
  const totalDebit = amount + feeBd;
  const sourceKey = `officer_deposit:${ctx.factionId}:${opts.actorUserId}:${amount}:${Date.now()}`;

  try {
    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: {
          id: opts.actorUserId,
          blueberryBalance: { gte: totalDebit },
        },
        data: { blueberryBalance: { decrement: totalDebit } },
      });
      if (updated.count !== 1) throw new Error("insufficient_personal");
      const sender = await tx.user.findUnique({
        where: { id: opts.actorUserId },
        select: { blueberryBalance: true },
      });
      const nextPersonal = Math.max(0, sender?.blueberryBalance || 0);
      const f = await tx.faction.update({
        where: { id: ctx.factionId },
        data: { blueberryBalance: { increment: amount } },
        select: { blueberryBalance: true },
      });
      if (feeBd > 0) {
        await tx.bankPool.upsert({
          where: { id: "global" },
          create: { id: "global", bbCoins: 0, blueberryBalance: feeBd },
          update: { blueberryBalance: { increment: feeBd } },
        });
      }
      const note = `Взнос ${amount.toLocaleString("ru-RU")} ${BD_MARK} в казну с личного`;
      await tx.factionLedgerEntry.create({
        data: {
          factionId: ctx.factionId,
          amount,
          kind: "officer_deposit",
          sourceKey,
          note,
          userId: opts.actorUserId,
        },
      });
      await tx.personalBdTx.create({
        data: {
          userId: opts.actorUserId,
          delta: -amount,
          balanceAfter: nextPersonal,
          kind: "treasury_deposit",
          ref: sourceKey,
          note,
        },
      });
      if (feeBd > 0) {
        await tx.personalBdTx.create({
          data: {
            userId: opts.actorUserId,
            delta: -feeBd,
            balanceAfter: nextPersonal,
            kind: "transfer_fee",
            ref: `tfee:treasury:${sourceKey}`,
            note: `Комиссия за взнос в казну ${feePct}% → банк (${feeBd.toLocaleString("ru-RU")} $)`,
          },
        });
      }
      return {
        personalBdBalance: nextPersonal,
        factionBalance: Math.max(0, f.blueberryBalance || 0),
      };
    });
    if (feeBd > 0) {
      invalidateFxSupplyCache();
      try {
        const { writeActionLog, personLabel } = await import("@/lib/actionLog");
        const actor = await prisma.user.findUnique({
          where: { id: opts.actorUserId },
          select: { nick: true, steamName: true, steamId: true },
        });
        await writeActionLog({
          category: "bank",
          action: "transfer_fee",
          message: `${personLabel(actor)} · комиссия ${feePct}% за взнос ${amount.toLocaleString("ru-RU")} $ в казну: +${feeBd.toLocaleString("ru-RU")} $ в кассу банка`,
          actorId: opts.actorUserId,
          actorNick: personLabel(actor),
          meta: {
            feeBd,
            feePct,
            amount,
            toTreasury: true,
          },
        });
      } catch {
        /* лог не блокирует взнос */
      }
    }
    return { ok: true, ...result, amount, feeBd, feePct, totalDebit };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "insufficient_personal") {
      return { ok: false, error: "insufficient_personal" };
    }
    return { ok: false, error: "debit" };
  }
}

/** Все игроки во фракциях — для перевода B$ с поиском по нику. */
export async function listAllFactionTransferTargets(opts?: {
  excludeUserId?: string | null;
}): Promise<BdTransferTarget[]> {
  const rows = await prisma.factionMember.findMany({
    select: {
      userId: true,
      seat: true,
      factionId: true,
      user: { select: { nick: true, steamId: true } },
      faction: { select: { name: true } },
    },
  });
  const seatRank = { LEADER: 0, DEPUTY: 1, MEMBER: 2 } as const;
  const exclude = opts?.excludeUserId || null;
  return rows
    .filter(
      (r) =>
        r.userId !== exclude &&
        !isBuiltinSuperAdmin(r.user.steamId)
    )
    .map((r) => ({
      userId: r.userId,
      nick: r.user.nick || "—",
      seat: r.seat,
      factionId: r.factionId,
      factionName: r.faction.name || "—",
    }))
    .sort(
      (a, b) =>
        a.nick.localeCompare(b.nick, "ru") ||
        seatRank[a.seat] - seatRank[b.seat] ||
        a.factionName.localeCompare(b.factionName, "ru")
    );
}

/**
 * Перевод личного B$ любому игроку во фракции.
 * Комиссия → банк: 20% внутри своей фракции, 10% в чужую.
 * Сумма — сколько получит адресат; с отправителя списывается сумма + комиссия.
 * Казна фракции не участвует (взнос в казну — отдельно, 10% в банк).
 */
export async function transferPersonalBd(opts: {
  actorUserId: string;
  toUserId: string;
  amount: number;
}): Promise<
  | {
      ok: true;
      personalBdBalance: number;
      recipientPersonalBalance: number;
      amount: number;
      feeBd: number;
      feePct: number;
      totalDebit: number;
      sameFaction: boolean;
      toUserId: string;
      toNick: string;
      toFactionName: string;
    }
  | { ok: false; error: string }
> {
  const amount = Math.trunc(Number(opts.amount) || 0);
  if (amount < 1) return { ok: false, error: "amount" };
  if (opts.toUserId === opts.actorUserId) return { ok: false, error: "gift_self" };

  const actorMember = await prisma.factionMember.findUnique({
    where: { userId: opts.actorUserId },
    select: { factionId: true },
  });
  if (!actorMember) return { ok: false, error: "no_faction" };

  const target = await prisma.factionMember.findUnique({
    where: { userId: opts.toUserId },
    select: {
      factionId: true,
      user: { select: { nick: true, steamId: true } },
      faction: { select: { name: true } },
    },
  });
  if (!target) return { ok: false, error: "transfer_not_in_faction" };
  if (isBuiltinSuperAdmin(target.user.steamId)) {
    return { ok: false, error: "transfer_not_in_faction" };
  }

  const sameFaction = target.factionId === actorMember.factionId;
  let feePct = bdTransferFeePct(sameFaction);
  if (sameFaction) {
    const { getFactionBaseBoostsByFactionId } = await import("@/lib/factionBase");
    const boosts = await getFactionBaseBoostsByFactionId(actorMember.factionId);
    feePct = boosts.transferSameFeePct;
  }
  const feeBd = bdTransferFeeAmount(amount, feePct);
  const totalDebit = amount + feeBd;

  const stamp = Date.now();
  const toNick = target.user.nick || "—";
  const toFactionName = target.faction.name || "—";
  try {
    const result = await prisma.$transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: {
          id: opts.actorUserId,
          blueberryBalance: { gte: totalDebit },
        },
        data: { blueberryBalance: { decrement: totalDebit } },
      });
      if (updated.count !== 1) throw new Error("insufficient_personal");
      const sender = await tx.user.findUnique({
        where: { id: opts.actorUserId },
        select: { blueberryBalance: true },
      });
      const recipient = await tx.user.update({
        where: { id: opts.toUserId },
        data: { blueberryBalance: { increment: amount } },
        select: { blueberryBalance: true },
      });
      if (feeBd > 0) {
        await tx.bankPool.upsert({
          where: { id: "global" },
          create: { id: "global", bbCoins: 0, blueberryBalance: feeBd },
          update: { blueberryBalance: { increment: feeBd } },
        });
      }
      const senderBal = Math.max(0, sender?.blueberryBalance || 0);
      const recipBal = Math.max(0, recipient.blueberryBalance || 0);
      // Журнал: перевод и комиссия отдельно (для фильтра «комиссии»).
      await tx.personalBdTx.create({
        data: {
          userId: opts.actorUserId,
          delta: -amount,
          balanceAfter: senderBal,
          kind: "transfer_out",
          ref: `tout:${opts.toUserId}:${stamp}`,
          note: `Перевод ${amount.toLocaleString("ru-RU")} $ → ${toNick} (${toFactionName})`,
        },
      });
      if (feeBd > 0) {
        await tx.personalBdTx.create({
          data: {
            userId: opts.actorUserId,
            delta: -feeBd,
            balanceAfter: senderBal,
            kind: "transfer_fee",
            ref: `tfee:${opts.toUserId}:${stamp}`,
            note: `Комиссия за перевод ${feePct}% → банк (${feeBd.toLocaleString("ru-RU")} $)`,
          },
        });
      }
      await tx.personalBdTx.create({
        data: {
          userId: opts.toUserId,
          delta: amount,
          balanceAfter: recipBal,
          kind: "transfer_in",
          ref: `tin:${opts.actorUserId}:${stamp}`,
          note: `Перевод ${amount.toLocaleString("ru-RU")} $ от игрока`,
        },
      });
      return {
        personalBdBalance: senderBal,
        recipientPersonalBalance: recipBal,
      };
    });
    if (feeBd > 0) {
      invalidateFxSupplyCache();
      try {
        const { writeActionLog, personLabel } = await import("@/lib/actionLog");
        const actor = await prisma.user.findUnique({
          where: { id: opts.actorUserId },
          select: { nick: true, steamName: true, steamId: true },
        });
        await writeActionLog({
          category: "bank",
          action: "transfer_fee",
          message: `${personLabel(actor)} · комиссия ${feePct}% за перевод ${amount.toLocaleString("ru-RU")} $ → ${toNick}: +${feeBd.toLocaleString("ru-RU")} $ в кассу банка`,
          actorId: opts.actorUserId,
          actorNick: personLabel(actor),
          targetId: opts.toUserId,
          targetNick: toNick,
          meta: {
            feeBd,
            feePct,
            amount,
            sameFaction,
            toUserId: opts.toUserId,
          },
        });
      } catch {
        /* лог не блокирует перевод */
      }
    }
    return {
      ok: true,
      ...result,
      amount,
      feeBd,
      feePct,
      totalDebit,
      sameFaction,
      toUserId: opts.toUserId,
      toNick,
      toFactionName,
    };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "insufficient_personal") {
      return { ok: false, error: "insufficient_personal" };
    }
    return { ok: false, error: "debit" };
  }
}
