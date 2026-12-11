/**
 * Банк площадки. Банкир — Pymba (Keech тоже может управлять).
 * Кредит BBC/B$: заявка → одобрение → ежедневное списание в 01:00 МСК.
 * Кредит самому Pymba одобряет только Keech (самому себе банкир не может).
 */
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { isBuiltinSuperAdmin } from "@/lib/admin";
import { creditBbCoins, debitBbCoins } from "@/lib/bbCoins";
import {
  creditPersonalBd,
  debitPersonalBd,
  creditFactionBd,
  debitFactionBd,
} from "@/lib/marketFactionPay";
import { personLabel, writeActionLog } from "@/lib/actionLog";
import { BD_MARK } from "@/lib/blueberryDollar";
import { notifyRewardUnlock } from "@/lib/rewardNotice";
import { invalidateFxSupplyCache } from "@/lib/fxRate";

export const BANK_SEED_BBC = 10_000_000;
export const BANK_SEED_BD = 2_000_000;
export const BANKER_NICK = "Pymba";
export const BANK_MISS_AUCTION_AFTER = 3;
export const BANK_PAGE_SIZE = 10;
/** Закрытые заявки/кредиты в истории: 7 дней, потом удаляются. */
export const BANK_HISTORY_KEEP_DAYS = 7;
/** Два кредита сразу — только если сумма всех открытых + нового < этого порога. */
export const BANK_CREDIT_MULTI_SUM_LIMIT = 1_000_000;
/** Свыше этой суммы нужна кредитная история (≥30 дней без просрочек). */
export const BANK_CREDIT_HISTORY_AMOUNT = 5_000_000;
/** Сколько дней пользоваться кредитом без просрочек, чтобы открыть сумму > 5 млн. */
export const BANK_CREDIT_HISTORY_MIN_DAYS = 30;
/** Жёсткий потолок своей суммы / пакета (с историей). */
export const BANK_CREDIT_ABS_MAX = 10_000_000;

const OPEN_CREDIT_STATUSES = ["pending", "offered", "active"] as const;

export type BankCreditLimitError =
  | "multi_max"
  | "multi_large"
  | "need_history"
  | "amount";

/** Кредитная история: любой кредит ≥30 дней без просрочек (active или paid). */
export async function hasBankCreditHistory(userId: string): Promise<boolean> {
  const rows = await prisma.bankCredit.findMany({
    where: {
      userId,
      status: { in: ["active", "paid"] },
      missedTotal: 0,
      startedAt: { not: null },
    },
    select: {
      status: true,
      days: true,
      startedAt: true,
      updatedAt: true,
      missedStreak: true,
    },
  });
  const now = Date.now();
  const minMs = BANK_CREDIT_HISTORY_MIN_DAYS * 24 * 3600 * 1000;
  for (const r of rows) {
    if (r.status === "active" && r.missedStreak > 0) continue;
    const start = r.startedAt!.getTime();
    const end = r.status === "paid" ? r.updatedAt.getTime() : now;
    const livedMs = Math.max(0, end - start);
    if (livedMs >= minMs) return true;
    if (r.status === "paid" && r.days >= BANK_CREDIT_HISTORY_MIN_DAYS) {
      return true;
    }
  }
  return false;
}

/**
 * Лимиты параллельных кредитов и сумм >5 млн.
 * openRows — уже открытые (pending/offered/active), без текущей заявки.
 */
export function evaluateCreditLimits(opts: {
  amount: number;
  openRows: Array<{ amount: number }>;
  hasHistory: boolean;
}): { ok: true } | { ok: false; error: BankCreditLimitError } {
  const amount = Math.trunc(opts.amount);
  if (amount < 1) return { ok: false, error: "amount" };
  if (amount > BANK_CREDIT_ABS_MAX) return { ok: false, error: "amount" };
  if (amount > BANK_CREDIT_HISTORY_AMOUNT && !opts.hasHistory) {
    return { ok: false, error: "need_history" };
  }
  const open = opts.openRows;
  if (open.length >= 2) return { ok: false, error: "multi_max" };
  if (open.length >= 1) {
    const existingSum = open.reduce((s, r) => s + Math.max(0, r.amount), 0);
    const total = existingSum + amount;
    // Второй кредит только если все суммы вместе строго меньше 1 млн.
    if (
      amount >= BANK_CREDIT_MULTI_SUM_LIMIT ||
      existingSum >= BANK_CREDIT_MULTI_SUM_LIMIT ||
      total >= BANK_CREDIT_MULTI_SUM_LIMIT
    ) {
      return { ok: false, error: "multi_large" };
    }
  }
  return { ok: true };
}

function namesMatchBanker(names: Array<string | null | undefined>): boolean {
  return names.some(
    (n) => Boolean(n) && n!.toLowerCase() === BANKER_NICK.toLowerCase(),
  );
}

/** Заёмщик — банкир Pymba (по нику / steamName / name). */
export function isBankerBorrower(user: {
  nick?: string | null;
  steamName?: string | null;
  name?: string | null;
}): boolean {
  return namesMatchBanker([user.nick, user.steamName, user.name]);
}

/** Одобрять кредит Pymba может только Keech. */
export function canApproveBankerOwnCredit(
  bankerSteamId: string | null | undefined,
): boolean {
  return isBuiltinSuperAdmin(bankerSteamId);
}

export type BankCurrency = "BBC" | "BD";
export type BankCreditStatus =
  | "pending"
  | "offered"
  | "rejected"
  | "active"
  | "paid"
  | "defaulted";

export type BankRateRuleDto = {
  id: string;
  title: string;
  currency: BankCurrency;
  amount: number;
  days: number;
  percent: number;
};

export type BankQuote = {
  ratePct: number;
  dailyPayment: number;
  totalDue: number;
  matchedRuleId: string | null;
  schedule: Array<{ day: number; amount: number }>;
};

function todayYmdMsk(d = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

function nextMsk0100After(from = new Date()): Date {
  const ymd = todayYmdMsk(from);
  const today0100 = new Date(`${ymd}T01:00:00+03:00`);
  if (from.getTime() < today0100.getTime()) return today0100;
  const t = new Date(today0100.getTime() + 24 * 3600 * 1000);
  return t;
}

function addMskDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00+03:00`);
  d.setTime(d.getTime() + days * 24 * 3600 * 1000);
  return todayYmdMsk(d);
}

/** Только ник банкира Pymba (без Keech / суперадмина). */
export async function isNamedBankerSteam(
  steamId: string | null | undefined,
): Promise<boolean> {
  if (!steamId) return false;
  const u = await prisma.user.findUnique({
    where: { steamId },
    select: { nick: true, steamName: true, name: true },
  });
  return namesMatchBanker([u?.nick, u?.steamName, u?.name]);
}

export async function isBankerSteam(
  steamId: string | null | undefined,
): Promise<boolean> {
  if (!steamId) return false;
  if (isBuiltinSuperAdmin(steamId)) return true;
  return isNamedBankerSteam(steamId);
}

export async function ensureBankPool() {
  let row = await prisma.bankPool.upsert({
    where: { id: "global" },
    create: {
      id: "global",
      bbCoins: 0,
      blueberryBalance: 0,
    },
    update: {},
  });
  if (!row.seededAt) {
    row = await prisma.bankPool.update({
      where: { id: "global" },
      data: {
        bbCoins: BANK_SEED_BBC,
        blueberryBalance: BANK_SEED_BD,
        seededAt: new Date(),
      },
    });
  }
  const existing = await prisma.bankRateRule.findMany({ take: 20 });
  const needSeed =
    existing.length === 0 ||
    existing.every((r) => !String(r.title || "").trim() || !r.amount);
  if (needSeed) {
    await prisma.bankRateRule.deleteMany({});
    await prisma.bankRateRule.createMany({
      data: [
        { title: "Мелкий BBC", currency: "BBC", amount: 50_000, days: 14, percent: 5 },
        { title: "Средний BBC", currency: "BBC", amount: 250_000, days: 30, percent: 8 },
        { title: "Крупный BBC", currency: "BBC", amount: 1_000_000, days: 60, percent: 12 },
        { title: "Мелкий $", currency: "BD", amount: 20_000, days: 14, percent: 5 },
        { title: "Средний $", currency: "BD", amount: 100_000, days: 30, percent: 8 },
        { title: "Крупный $", currency: "BD", amount: 500_000, days: 60, percent: 12 },
      ],
    });
  }
  return row;
}

export async function listRateRules(): Promise<BankRateRuleDto[]> {
  await ensureBankPool();
  const rows = await prisma.bankRateRule.findMany({
    orderBy: [{ currency: "asc" }, { amount: "asc" }],
  });
  return rows.map((r) => ({
    id: r.id,
    title: r.title || "Кредит",
    currency: r.currency === "BD" ? "BD" : "BBC",
    amount: r.amount,
    days: r.days,
    percent: r.percent,
  }));
}

export function matchRate(
  rules: BankRateRuleDto[],
  currency: BankCurrency,
  amount: number,
  days: number,
): BankRateRuleDto | null {
  const exact = rules.find(
    (r) => r.currency === currency && r.amount === amount && r.days === days,
  );
  if (exact) return exact;
  const sameCur = rules
    .filter((r) => r.currency === currency)
    .sort(
      (a, b) =>
        Math.abs(a.amount - amount) + Math.abs(a.days - days) * 1000 -
        (Math.abs(b.amount - amount) + Math.abs(b.days - days) * 1000),
    );
  return sameCur[0] || null;
}

export function findRateById(
  rules: BankRateRuleDto[],
  id: string | null | undefined,
): BankRateRuleDto | null {
  if (!id) return null;
  return rules.find((r) => r.id === id) || null;
}

export function quoteCredit(opts: {
  amount: number;
  days: number;
  ratePct: number;
}): BankQuote {
  const amount = Math.max(1, Math.trunc(opts.amount));
  const days = Math.max(1, Math.trunc(opts.days));
  const ratePct = Math.max(0, Number(opts.ratePct) || 0);
  const totalDue = Math.max(amount, Math.ceil((amount * (100 + ratePct)) / 100));
  const dailyPayment = Math.max(1, Math.ceil(totalDue / days));
  const schedule: Array<{ day: number; amount: number }> = [];
  let left = totalDue;
  for (let d = 1; d <= days; d++) {
    const pay = d === days ? left : Math.min(dailyPayment, left);
    schedule.push({ day: d, amount: pay });
    left -= pay;
  }
  return {
    ratePct,
    dailyPayment,
    totalDue,
    matchedRuleId: null,
    schedule,
  };
}

async function factionSeat(userId: string) {
  const m = await prisma.factionMember.findUnique({
    where: { userId },
    select: { factionId: true, seat: true, faction: { select: { name: true } } },
  });
  return m;
}

async function debitBank(currency: BankCurrency, amount: number) {
  await ensureBankPool();
  const n = Math.trunc(amount);
  if (n < 1) return { ok: false as const, error: "amount" };
  try {
    await prisma.$transaction(async (tx) => {
      const p = await tx.bankPool.findUnique({ where: { id: "global" } });
      if (!p) throw new Error("pool");
      if (currency === "BBC") {
        if (p.bbCoins < n) throw new Error("insufficient");
        await tx.bankPool.update({
          where: { id: "global" },
          data: { bbCoins: p.bbCoins - n },
        });
      } else {
        if (p.blueberryBalance < n) throw new Error("insufficient");
        await tx.bankPool.update({
          where: { id: "global" },
          data: { blueberryBalance: p.blueberryBalance - n },
        });
      }
    });
    invalidateFxSupplyCache();
    return { ok: true as const };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "insufficient") return { ok: false as const, error: "bank_low" };
    return { ok: false as const, error: "bank" };
  }
}

async function creditBank(currency: BankCurrency, amount: number) {
  await ensureBankPool();
  const n = Math.trunc(amount);
  if (n < 1) return;
  if (currency === "BBC") {
    await prisma.bankPool.update({
      where: { id: "global" },
      data: { bbCoins: { increment: n } },
    });
  } else {
    await prisma.bankPool.update({
      where: { id: "global" },
      data: { blueberryBalance: { increment: n } },
    });
  }
  invalidateFxSupplyCache();
}

export async function applyForCredit(opts: {
  userId: string;
  steamId: string;
  currency: BankCurrency;
  amount: number;
  days: number;
  ruleId?: string | null;
  /** Своя сумма/дни — банкир потом выставит % (оффер). */
  custom?: boolean;
  /** Глава/зам + $: personal | treasury. BBC всегда personal. */
  payFrom?: "personal" | "treasury" | null;
}) {
  const rules = await listRateRules();
  const byId = findRateById(rules, opts.ruleId);
  const isCustom = Boolean(opts.custom) && !byId;
  if (!isCustom && !byId) {
    return { ok: false as const, error: "rule" };
  }
  const amount = Math.trunc(byId ? byId.amount : opts.amount);
  const days = Math.trunc(byId ? byId.days : opts.days);
  const currency = (byId ? byId.currency : opts.currency) as BankCurrency;
  if (amount < 1 || days < 1 || days > 365) {
    return { ok: false as const, error: "amount" };
  }
  const openRows = await prisma.bankCredit.findMany({
    where: {
      userId: opts.userId,
      status: { in: [...OPEN_CREDIT_STATUSES] },
    },
    select: { amount: true, status: true },
  });
  const hasHistory = await hasBankCreditHistory(opts.userId);
  const limits = evaluateCreditLimits({
    amount,
    openRows,
    hasHistory,
  });
  if (!limits.ok) return { ok: false as const, error: limits.error };
  const rule = byId || null;
  const ratePct = isCustom ? 0 : rule ? rule.percent : 0;
  const q = quoteCredit({ amount, days, ratePct });
  const fac = await factionSeat(opts.userId);
  const staff = fac?.seat === "LEADER" || fac?.seat === "DEPUTY";
  const wantTreasury = opts.payFrom === "treasury";
  // Казна фракции только в $. BBC — всегда личный кошелёк.
  const payFrom =
    currency === "BD" && staff && wantTreasury && fac?.factionId
      ? "treasury"
      : "personal";
  if (opts.payFrom === "treasury" && payFrom !== "treasury") {
    return {
      ok: false as const,
      error: currency !== "BD" ? "treasury_bbc" : "no_faction",
    };
  }
  const row = await prisma.bankCredit.create({
    data: {
      userId: opts.userId,
      factionId: fac?.factionId || null,
      payFrom,
      seat: fac?.seat || null,
      currency,
      amount,
      days,
      ratePct: q.ratePct,
      dailyPayment: q.dailyPayment,
      totalDue: q.totalDue,
      remaining: 0,
      customRequest: isCustom,
      status: "pending",
    },
  });
  const actor = await prisma.user.findUnique({
    where: { id: opts.userId },
    select: { nick: true, steamName: true, steamId: true },
  });
  const pack = rule?.title ? ` «${rule.title}»` : isCustom ? " (своя сумма)" : "";
  const dest =
    payFrom === "treasury" ? " · на казну" : staff && currency === "BD" ? " · на личный" : "";
  await writeActionLog({
    category: "bank",
    action: "bank_apply",
    message: `${personLabel(actor || { steamId: opts.steamId })} подал заявку${pack} на ${amount.toLocaleString("ru-RU")} ${currency === "BD" ? BD_MARK : "BBC"} на ${days} дн.${isCustom ? " — ждёт % от банкира" : ` (${q.ratePct}%)`}${dest}`,
    actorId: opts.userId,
    actorNick: personLabel(actor || { steamId: opts.steamId }),
    meta: {
      creditId: row.id,
      amount,
      days,
      currency,
      ratePct: q.ratePct,
      ruleId: rule?.id || null,
      title: rule?.title || null,
      customRequest: isCustom,
      payFrom,
    },
  });
  return { ok: true as const, credit: serializeCredit(row) };
}

export async function decideCredit(opts: {
  bankerUserId: string;
  bankerSteamId: string;
  creditId: string;
  approve: boolean;
  comment?: string;
}) {
  if (!(await isBankerSteam(opts.bankerSteamId))) {
    return { ok: false as const, error: "forbidden" };
  }
  const row = await prisma.bankCredit.findUnique({
    where: { id: opts.creditId },
    include: { user: { select: { nick: true, steamName: true, steamId: true } } },
  });
  if (!row || row.status !== "pending") {
    return { ok: false as const, error: "not_pending" };
  }
  if (
    opts.approve &&
    isBankerBorrower(row.user) &&
    !canApproveBankerOwnCredit(opts.bankerSteamId)
  ) {
    return { ok: false as const, error: "keech_only" };
  }
  if (opts.approve && row.customRequest) {
    return { ok: false as const, error: "need_offer" };
  }
  if (!opts.approve) {
    const comment = String(opts.comment || "").trim();
    if (!comment) return { ok: false as const, error: "comment" };
    const updated = await prisma.bankCredit.update({
      where: { id: row.id },
      data: {
        status: "rejected",
        rejectComment: comment.slice(0, 800),
        decidedById: opts.bankerUserId,
        decidedAt: new Date(),
      },
    });
    await notifyRewardUnlock({
      userId: row.userId,
      dedupeKey: `bank-reject-${row.id}`,
      title: "Банк · заявка отклонена",
      body: comment.slice(0, 400),
      href: "/marketplace",
      linkLabel: "В магазин",
    }).catch(() => null);
    await writeActionLog({
      category: "bank",
      action: "bank_reject",
      message: `Банкир отклонил кредит ${personLabel(row.user)}: ${comment.slice(0, 120)}`,
      actorId: opts.bankerUserId,
      targetId: row.userId,
      targetNick: personLabel(row.user),
      meta: { creditId: row.id },
    });
    return { ok: true as const, credit: serializeCredit(updated) };
  }

  const activated = await activateApprovedCredit({
    row,
    decidedById: opts.bankerUserId,
    logAction: "bank_approve",
    logMessage: `Банкир одобрил ${row.amount.toLocaleString("ru-RU")} ${row.currency} → ${personLabel(row.user)} на ${row.days} дн.`,
    notifyTitle: "Банк · кредит одобрен",
  });
  return activated;
}

async function activateApprovedCredit(opts: {
  row: {
    id: string;
    userId: string;
    factionId: string | null;
    payFrom: string;
    currency: string;
    amount: number;
    days: number;
    dailyPayment: number;
    totalDue: number;
    user: { nick: string | null; steamName: string | null; steamId: string };
  };
  decidedById: string | null;
  logAction: string;
  logMessage: string;
  notifyTitle: string;
}) {
  const { row } = opts;
  const otherOpen = await prisma.bankCredit.findMany({
    where: {
      userId: row.userId,
      id: { not: row.id },
      status: { in: [...OPEN_CREDIT_STATUSES] },
    },
    select: { amount: true },
  });
  const hasHistory = await hasBankCreditHistory(row.userId);
  const limits = evaluateCreditLimits({
    amount: row.amount,
    openRows: otherOpen,
    hasHistory,
  });
  if (!limits.ok) return { ok: false as const, error: limits.error };

  const out = await debitBank(row.currency as BankCurrency, row.amount);
  if (!out.ok) return out;

  const startedAt = new Date();
  const nextDueAt = nextMsk0100After(startedAt);
  try {
    if (row.currency === "BBC") {
      const cred = await creditBbCoins({
        userId: row.userId,
        amount: row.amount,
        kind: "bank_loan",
        ref: row.id,
        note: `Кредит банка ${row.amount.toLocaleString("ru-RU")} BBC`,
      });
      if (!cred.ok) {
        await creditBank("BBC", row.amount);
        return { ok: false as const, error: "credit" };
      }
    } else if (row.payFrom === "treasury" && row.factionId) {
      const cred = await creditFactionBd({
        factionId: row.factionId,
        amount: row.amount,
        userId: row.userId,
        note: `Кредит банка ${row.amount.toLocaleString("ru-RU")} ${BD_MARK}`,
        sourceKey: `bank_loan:${row.id}`,
      });
      if (!cred.ok) {
        await creditBank("BD", row.amount);
        return { ok: false as const, error: "credit" };
      }
    } else {
      const cred = await creditPersonalBd({
        userId: row.userId,
        amount: row.amount,
        kind: "bank_loan",
        note: `Кредит банка +${row.amount.toLocaleString("ru-RU")} $`,
        ref: `loan:${row.id}`,
      });
      if (!cred.ok) {
        await creditBank("BD", row.amount);
        return { ok: false as const, error: "credit" };
      }
    }
  } catch {
    await creditBank(row.currency as BankCurrency, row.amount);
    return { ok: false as const, error: "credit" };
  }

  const updated = await prisma.bankCredit.update({
    where: { id: row.id },
    data: {
      status: "active",
      remaining: row.totalDue,
      startedAt,
      nextDueAt,
      decidedById: opts.decidedById,
      decidedAt: startedAt,
    },
  });
  await notifyRewardUnlock({
    userId: row.userId,
    dedupeKey: `bank-ok-${row.id}`,
    title: opts.notifyTitle,
    body: `Зачислено ${row.amount.toLocaleString("ru-RU")} ${row.currency === "BD" ? BD_MARK : "BBC"}. Платёж ${row.dailyPayment.toLocaleString("ru-RU")} каждый день в 01:00 МСК.`,
    href: "/marketplace",
    linkLabel: "Банк",
  }).catch(() => null);
  await writeActionLog({
    category: "bank",
    action: opts.logAction,
    message: opts.logMessage,
    actorId: opts.decidedById || row.userId,
    targetId: row.userId,
    targetNick: personLabel(row.user),
    meta: { creditId: row.id },
  });
  return { ok: true as const, credit: serializeCredit(updated) };
}

/** Банкир выставляет % по кастомной заявке → оффер игроку. */
export async function proposeCreditOffer(opts: {
  bankerUserId: string;
  bankerSteamId: string;
  creditId: string;
  ratePct: number;
}) {
  if (!(await isBankerSteam(opts.bankerSteamId))) {
    return { ok: false as const, error: "forbidden" };
  }
  const ratePct = Math.round(Number(opts.ratePct) * 100) / 100;
  if (!Number.isFinite(ratePct) || ratePct < 0 || ratePct > 200) {
    return { ok: false as const, error: "rate" };
  }
  const row = await prisma.bankCredit.findUnique({
    where: { id: opts.creditId },
    include: { user: { select: { nick: true, steamName: true, steamId: true } } },
  });
  if (!row || row.status !== "pending" || !row.customRequest) {
    return { ok: false as const, error: "not_custom" };
  }
  if (
    isBankerBorrower(row.user) &&
    !canApproveBankerOwnCredit(opts.bankerSteamId)
  ) {
    return { ok: false as const, error: "keech_only" };
  }
  const q = quoteCredit({
    amount: row.amount,
    days: row.days,
    ratePct,
  });
  const updated = await prisma.bankCredit.update({
    where: { id: row.id },
    data: {
      ratePct: q.ratePct,
      dailyPayment: q.dailyPayment,
      totalDue: q.totalDue,
      status: "offered",
      decidedById: opts.bankerUserId,
      decidedAt: new Date(),
    },
  });
  await notifyRewardUnlock({
    userId: row.userId,
    dedupeKey: `bank-offer-${row.id}-${q.ratePct}`,
    title: "Банк · предложение по кредиту",
    body: `${row.amount.toLocaleString("ru-RU")} ${row.currency === "BD" ? BD_MARK : "BBC"} на ${row.days} дн. · ${q.ratePct}%. К возврату ${q.totalDue.toLocaleString("ru-RU")}, ежедневно ${q.dailyPayment.toLocaleString("ru-RU")}. Прими или откажись на площадке.`,
    href: "/marketplace",
    linkLabel: "Банк",
  }).catch(() => null);
  await writeActionLog({
    category: "bank",
    action: "bank_offer",
    message: `Банкир предложил ${q.ratePct}% по заявке ${personLabel(row.user)}: ${row.amount.toLocaleString("ru-RU")} ${row.currency} / ${row.days} дн.`,
    actorId: opts.bankerUserId,
    targetId: row.userId,
    targetNick: personLabel(row.user),
    meta: {
      creditId: row.id,
      ratePct: q.ratePct,
      totalDue: q.totalDue,
      dailyPayment: q.dailyPayment,
    },
  });
  return { ok: true as const, credit: serializeCredit(updated) };
}

/** Игрок принимает или отклоняет оффер банкира. */
export async function respondCreditOffer(opts: {
  userId: string;
  creditId: string;
  accept: boolean;
}) {
  const row = await prisma.bankCredit.findUnique({
    where: { id: opts.creditId },
    include: { user: { select: { nick: true, steamName: true, steamId: true } } },
  });
  if (!row || row.userId !== opts.userId) {
    return { ok: false as const, error: "forbidden" };
  }
  if (row.status !== "offered" || !row.customRequest) {
    return { ok: false as const, error: "not_offered" };
  }
  if (!opts.accept) {
    const updated = await prisma.bankCredit.update({
      where: { id: row.id },
      data: {
        status: "rejected",
        rejectComment: "Игрок отказался от предложения банкира",
        decidedAt: new Date(),
      },
    });
    await writeActionLog({
      category: "bank",
      action: "bank_offer_decline",
      message: `${personLabel(row.user)} отказался от оффера банка (${row.amount.toLocaleString("ru-RU")} ${row.currency}, ${row.ratePct}%)`,
      actorId: opts.userId,
      actorNick: personLabel(row.user),
      meta: { creditId: row.id },
    });
    return { ok: true as const, credit: serializeCredit(updated) };
  }
  return activateApprovedCredit({
    row,
    decidedById: row.decidedById,
    logAction: "bank_offer_accept",
    logMessage: `${personLabel(row.user)} принял оффер банка: ${row.amount.toLocaleString("ru-RU")} ${row.currency} · ${row.ratePct}%`,
    notifyTitle: "Банк · кредит выдан",
  });
}

async function takePayment(
  row: {
    id: string;
    userId: string;
    factionId: string | null;
    payFrom: string;
    currency: string;
    remaining: number;
    dailyPayment: number;
    /** LEADER | DEPUTY | MEMBER — с кредита; live seat уточняем при фолбэке. */
    seat?: string | null;
  },
  opts?: { mode?: "daily" | "full" | "partial"; tag?: string }
) {
  const amount = Math.min(row.remaining, row.dailyPayment);
  if (amount < 1) return { ok: true as const, paid: 0 };
  const ymd = todayYmdMsk();
  const mode = opts?.mode || "daily";
  // full/partial — отдельный ключ: иначе дневной sourceKey даёт ложный ok без списания.
  const keyTail =
    mode === "daily"
      ? ymd
      : `${mode}:${ymd}:${amount}:${opts?.tag || Date.now()}`;
  if (row.currency === "BBC") {
    const d = await debitBbCoins({
      userId: row.userId,
      amount,
      kind: "bank_payment",
      ref: `${row.id}:${keyTail}`,
      note: `Платёж по кредиту ${amount.toLocaleString("ru-RU")} BBC`,
    });
    if (!d.ok) return { ok: false as const, error: d.error };
  } else if (row.payFrom === "treasury" && row.factionId) {
    const d = await debitFactionBd({
      factionId: row.factionId,
      amount,
      userId: row.userId,
      note: `Платёж по кредиту ${amount.toLocaleString("ru-RU")} ${BD_MARK}`,
      sourceKey: `bank_pay:${row.id}:${keyTail}`,
    });
    if (!d.ok) return { ok: false as const, error: d.error };
  } else {
    // Личный $: сначала личный кошелёк.
    const d = await debitPersonalBd({
      userId: row.userId,
      amount,
      kind: "bank_payment",
      note: `Платёж по кредиту ${amount.toLocaleString("ru-RU")} $`,
      ref: `pay:${row.id}:${keyTail}`,
    });
    if (!d.ok) {
      // Глава/зам: нет на личном → казна только для ежедневного тика.
      // Досрочный full/partial — без автосписания с казны.
      if (mode !== "daily") {
        return { ok: false as const, error: d.error };
      }
      const live = await factionSeat(row.userId);
      const seat = live?.seat || row.seat || "MEMBER";
      const factionId = live?.factionId || row.factionId;
      const staff = seat === "LEADER" || seat === "DEPUTY";
      if (!staff || !factionId) {
        return { ok: false as const, error: d.error };
      }
      const t = await debitFactionBd({
        factionId,
        amount,
        userId: row.userId,
        note: `Платёж по кредиту ${amount.toLocaleString("ru-RU")} ${BD_MARK} (личный пуст → казна)`,
        sourceKey: `bank_pay_treasury_fallback:${row.id}:${keyTail}`,
      });
      if (!t.ok) return { ok: false as const, error: t.error };
    }
  }
  await creditBank(row.currency === "BD" ? "BD" : "BBC", amount);
  return { ok: true as const, paid: amount };
}

export async function repayCreditFull(opts: {
  userId: string;
  creditId: string;
  /** Частичное погашение; иначе весь остаток. */
  amount?: number;
}) {
  const row = await prisma.bankCredit.findUnique({ where: { id: opts.creditId } });
  if (!row || row.status !== "active") {
    return { ok: false as const, error: "not_active" };
  }
  if (row.userId !== opts.userId) {
    return { ok: false as const, error: "forbidden" };
  }
  const want =
    opts.amount != null && Number.isFinite(Number(opts.amount))
      ? Math.trunc(Number(opts.amount))
      : Math.max(0, row.remaining);
  if (want < 1) {
    return { ok: false as const, error: "amount" };
  }
  const amount = Math.min(want, Math.max(0, row.remaining));
  if (amount < 1) {
    await prisma.bankCredit.update({
      where: { id: row.id },
      data: { status: "paid", remaining: 0, trainingGarnish: false },
    });
    return { ok: true as const, paid: 0, remaining: 0 };
  }
  const mode = amount >= row.remaining ? "full" : "partial";
  const pay = await takePayment(
    { ...row, dailyPayment: amount, remaining: amount },
    { mode, tag: String(amount) }
  );
  if (!pay.ok) return pay;
  const remaining = Math.max(0, row.remaining - pay.paid);
  const paidOff = remaining <= 0;
  await prisma.bankCredit.update({
    where: { id: row.id },
    data: {
      status: paidOff ? "paid" : "active",
      remaining,
      missedStreak: paidOff ? 0 : row.missedStreak,
      trainingGarnish: paidOff ? false : row.trainingGarnish,
    },
  });
  return { ok: true as const, paid: pay.paid, remaining };
}

/** Банкир ставит обычного бойца «на счётчик»: ЗП с TR → в долг. */
export async function setTrainingGarnish(opts: {
  bankerSteamId: string;
  creditId: string;
  enabled: boolean;
}) {
  if (!(await isBankerSteam(opts.bankerSteamId))) {
    return { ok: false as const, error: "forbidden" };
  }
  const row = await prisma.bankCredit.findUnique({
    where: { id: opts.creditId },
    include: {
      user: { select: { nick: true, steamName: true, steamId: true } },
    },
  });
  if (!row || row.status !== "active") {
    return { ok: false as const, error: "not_active" };
  }
  if (row.currency !== "BD") {
    return { ok: false as const, error: "currency" };
  }
  if (opts.enabled) {
    if (row.missedTotal < 1 && row.missedStreak < 1) {
      return { ok: false as const, error: "no_miss" };
    }
    const seat = await factionSeat(row.userId);
    const liveSeat = seat?.seat || row.seat || "MEMBER";
    if (liveSeat === "LEADER" || liveSeat === "DEPUTY") {
      return { ok: false as const, error: "staff_seat" };
    }
  }
  const updated = await prisma.bankCredit.update({
    where: { id: row.id },
    data: { trainingGarnish: Boolean(opts.enabled) },
  });
  await writeActionLog({
    category: "bank",
    action: opts.enabled ? "bank_garnish_on" : "bank_garnish_off",
    message: opts.enabled
      ? `Банкир поставил ${personLabel(row.user)} на счётчик (кредит ${row.id})`
      : `Банкир снял ${personLabel(row.user)} со счётчика (кредит ${row.id})`,
    targetId: row.userId,
    targetNick: personLabel(row.user),
    meta: { creditId: row.id },
  });
  return { ok: true as const, credit: serializeCredit(updated) };
}

/**
 * ЗП с тренировок: часть (или всё) → погашение BD-кредитов с trainingGarnish.
 * Вызывать внутри prisma.$transaction.
 */
export async function applySalaryGarnishInTx(
  tx: Prisma.TransactionClient,
  userId: string,
  paidBd: number,
): Promise<{ toDebt: number; toPersonal: number }> {
  let left = Math.max(0, Math.trunc(paidBd));
  if (left < 1) return { toDebt: 0, toPersonal: 0 };

  const credits = await tx.bankCredit.findMany({
    where: {
      userId,
      status: "active",
      currency: "BD",
      trainingGarnish: true,
      remaining: { gt: 0 },
    },
    orderBy: { createdAt: "asc" },
    select: { id: true, remaining: true },
  });

  let toDebt = 0;
  for (const c of credits) {
    if (left < 1) break;
    const take = Math.min(Math.max(0, c.remaining), left);
    if (take < 1) continue;
    const newRem = c.remaining - take;
    await tx.bankCredit.update({
      where: { id: c.id },
      data:
        newRem < 1
          ? {
              remaining: 0,
              status: "paid",
              trainingGarnish: false,
              missedStreak: 0,
            }
          : { remaining: newRem },
    });
    left -= take;
    toDebt += take;
  }

  if (toDebt > 0) {
    await tx.bankPool.upsert({
      where: { id: "global" },
      create: {
        id: "global",
        bbCoins: 0,
        blueberryBalance: toDebt,
      },
      update: { blueberryBalance: { increment: toDebt } },
    });
  }

  return { toDebt, toPersonal: left };
}

async function pickRandomMember(factionId: string, excludeUserId: string) {
  const members = await prisma.factionMember.findMany({
    where: {
      factionId,
      seat: "MEMBER",
      userId: { not: excludeUserId },
      user: { steamId: { not: "76561198028435874" } },
    },
    select: { userId: true },
  });
  const free = [];
  for (const m of members) {
    const open = await prisma.factionAuctionLot.findFirst({
      where: { userId: m.userId, status: "OPEN" },
      select: { id: true },
    });
    if (!open) free.push(m.userId);
  }
  if (!free.length) return null;
  return free[Math.floor(Math.random() * free.length)];
}

async function sendMemberToAuction(opts: {
  factionId: string;
  userId: string;
  creditId: string;
}) {
  const { estimatePlayerPrice, ESTIMATE_BASE } = await import(
    "@/lib/blueberryDollar"
  );
  const member = await prisma.factionMember.findFirst({
    where: { factionId: opts.factionId, userId: opts.userId },
    include: {
      user: {
        select: {
          id: true,
          nick: true,
          name: true,
          steamName: true,
          steamId: true,
          seedEarnedBd: true,
        },
      },
      faction: { select: { id: true, name: true, clanId: true } },
    },
  });
  if (!member || member.seat !== "MEMBER") {
    return { ok: false as const, error: "not_member" };
  }
  const openLot = await prisma.factionAuctionLot.findFirst({
    where: { userId: opts.userId, status: "OPEN" },
  });
  if (openLot) return { ok: false as const, error: "already_on_auction" };

  const grindRows = await prisma.factionLedgerEntry.groupBy({
    by: ["userId"],
    where: { userId: opts.userId, kind: "grind", amount: { gt: 0 } },
    _sum: { amount: true },
  });
  const grindBroughtBd = Math.max(0, Math.round(grindRows[0]?._sum.amount || 0));
  const minBidBd = estimatePlayerPrice({
    grindBroughtBd,
    seedBroughtBd: Math.max(0, member.user.seedEarnedBd || 0),
  });
  const nick = personLabel(member.user);
  const startsAt = new Date();
  const { auctionEndsAt: endsFn } = await import("@/lib/factionAuction");
  const endsAt = endsFn(startsAt);

  await prisma.$transaction(async (tx) => {
    await tx.factionMember.deleteMany({
      where: { factionId: opts.factionId, userId: opts.userId },
    });
    await tx.factionInvite.updateMany({
      where: { userId: opts.userId, status: { in: ["PENDING", "ACCEPTED"] } },
      data: { status: "CANCELLED" },
    });
    await tx.transferListing.updateMany({
      where: { playerUserId: opts.userId, status: "ACTIVE" },
      data: { status: "WITHDRAWN" },
    });
    await tx.factionAuctionLot.create({
      data: {
        userId: opts.userId,
        status: "OPEN",
        startsAt,
        endsAt,
        lotKind: "bank_default",
        minBidBd,
        sourceFactionId: opts.factionId,
        note: `bank_default:${opts.creditId}`,
      },
    });
  });

  await writeActionLog({
    category: "bank",
    action: "bank_auction",
    message: `Банк: ${nick} с «${member.faction.name}» → аукцион (3 пропуска платежа). Мин. ${minBidBd} ${BD_MARK}.`,
    targetId: opts.userId,
    targetNick: nick,
    clanId: member.faction.clanId,
    clanTag: "BB",
    meta: { creditId: opts.creditId, minBidBd, base: ESTIMATE_BASE },
  });
  await notifyRewardUnlock({
    userId: opts.userId,
    dedupeKey: `bank-auction-${opts.creditId}-${opts.userId}`,
    title: "Аукцион · просрочка кредита",
    body: `Фракция «${member.faction.name}» трижды пропустила платёж по кредиту. Ты выставлен на аукцион.`,
  }).catch(() => null);
  return { ok: true as const, nick, minBidBd };
}

export async function collectDueBankPayments(now = new Date()) {
  await ensureBankPool();
  const due = await prisma.bankCredit.findMany({
    where: { status: "active", nextDueAt: { lte: now } },
    take: 200,
  });
  const ymd = todayYmdMsk(now);
  let charged = 0;
  let missed = 0;
  let auctions = 0;
  for (const row of due) {
    if (row.lastChargeYmd === ymd) continue;
    const pay = await takePayment(row);
    if (pay.ok && pay.paid > 0) {
      const remaining = Math.max(0, row.remaining - pay.paid);
      const paidOff = remaining <= 0;
      await prisma.bankCredit.update({
        where: { id: row.id },
        data: {
          remaining,
          missedStreak: 0,
          lastChargeYmd: ymd,
          nextDueAt: new Date(`${addMskDays(ymd, 1)}T01:00:00+03:00`),
          status: paidOff ? "paid" : "active",
          ...(paidOff ? { trainingGarnish: false } : {}),
        },
      });
      charged++;
      continue;
    }
    const streak = row.missedStreak + 1;
    const auctionsFired = row.auctionsFired;
    let fired = auctionsFired;
    if (
      streak >= BANK_MISS_AUCTION_AFTER &&
      row.payFrom === "treasury" &&
      row.factionId &&
      streak % BANK_MISS_AUCTION_AFTER === 0
    ) {
      const victim = await pickRandomMember(row.factionId, row.userId);
      if (victim) {
        const r = await sendMemberToAuction({
          factionId: row.factionId,
          userId: victim,
          creditId: row.id,
        });
        if (r.ok) {
          fired += 1;
          auctions++;
        }
      }
    }
    await prisma.bankCredit.update({
      where: { id: row.id },
      data: {
        missedStreak: streak,
        missedTotal: row.missedTotal + 1,
        auctionsFired: fired,
        lastChargeYmd: ymd,
        nextDueAt: new Date(`${addMskDays(ymd, 1)}T01:00:00+03:00`),
      },
    });
    missed++;
  }
  const deposits = await import("@/lib/bankDeposits").then((m) =>
    m.settleDueBankDeposits(now)
  );
  const purged = await purgeStaleBankHistory(now);
  return {
    charged,
    missed,
    auctions,
    scanned: due.length,
    depositsAccrued: deposits.accruedUpdated,
    depositsMatured: deposits.matured,
    depositsInterestPaid: deposits.interestPaid,
    purgedCredits: purged.credits,
    purgedDeposits: purged.deposits,
  };
}

/** Неактуальные кредиты/вклады старше BANK_HISTORY_KEEP_DAYS — стереть. */
export async function purgeStaleBankHistory(now = new Date()) {
  const cutoff = new Date(
    now.getTime() - BANK_HISTORY_KEEP_DAYS * 24 * 3600 * 1000
  );
  // paid ≥30 дней без просрочек — якорь кредитной истории, не трогаем.
  const credits = await prisma.bankCredit.deleteMany({
    where: {
      status: { in: ["rejected", "paid", "defaulted"] },
      updatedAt: { lt: cutoff },
      NOT: {
        AND: [
          { status: "paid" },
          { missedTotal: 0 },
          { days: { gte: BANK_CREDIT_HISTORY_MIN_DAYS } },
        ],
      },
    },
  });
  const { purgeStaleDepositHistory } = await import("@/lib/bankDeposits");
  const deposits = await purgeStaleDepositHistory(cutoff);
  return { credits: credits.count, deposits, cutoff: cutoff.toISOString() };
}

export async function bankerTransfer(opts: {
  userId: string;
  steamId: string;
  direction: "to_bank" | "from_bank";
  currency: BankCurrency;
  amount: number;
}) {
  if (!(await isBankerSteam(opts.steamId))) {
    return { ok: false as const, error: "forbidden" };
  }
  const amount = Math.trunc(opts.amount);
  if (amount < 1) return { ok: false as const, error: "amount" };
  if (opts.direction === "to_bank") {
    if (opts.currency === "BBC") {
      const d = await debitBbCoins({
        userId: opts.userId,
        amount,
        kind: "bank_deposit",
        ref: `dep:${Date.now()}`,
        note: `Взнос в банк ${amount.toLocaleString("ru-RU")} BBC`,
      });
      if (!d.ok) return d;
    } else {
      const d = await debitPersonalBd({
        userId: opts.userId,
        amount,
        kind: "bank_deposit",
        note: `Взнос в банк ${amount.toLocaleString("ru-RU")} $`,
        ref: `dep:${Date.now()}`,
      });
      if (!d.ok) return d;
    }
    await creditBank(opts.currency, amount);
  } else {
    const out = await debitBank(opts.currency, amount);
    if (!out.ok) return out;
    if (opts.currency === "BBC") {
      const c = await creditBbCoins({
        userId: opts.userId,
        amount,
        kind: "bank_withdraw",
        ref: `wd:${Date.now()}`,
        note: `Снятие с банка ${amount.toLocaleString("ru-RU")} BBC`,
      });
      if (!c.ok) {
        await creditBank("BBC", amount);
        return c;
      }
    } else {
      const c = await creditPersonalBd({
        userId: opts.userId,
        amount,
        kind: "bank_withdraw",
        note: `Снятие с банка ${amount.toLocaleString("ru-RU")} $`,
        ref: `wd:${Date.now()}`,
      });
      if (!c.ok) {
        await creditBank("BD", amount);
        return c;
      }
    }
  }
  const pool = await ensureBankPool();
  return {
    ok: true as const,
    pool: { bbc: pool.bbCoins, bd: pool.blueberryBalance },
  };
}

export async function saveRateRules(
  steamId: string,
  rules: Array<{
    title: string;
    currency: BankCurrency;
    amount: number;
    days: number;
    percent: number;
  }>,
) {
  // Пакеты кредитов: банкир (вкл. Keech). % уже выданных кредитов этими правками не трогается.
  if (!(await isBankerSteam(steamId))) {
    return { ok: false as const, error: "forbidden" };
  }
  if (!Array.isArray(rules) || rules.length > 40) {
    return { ok: false as const, error: "rules" };
  }
  const cleaned = rules
    .map((r) => ({
      title: String(r.title || "").trim().slice(0, 64) || "Кредит",
      currency: r.currency === "BD" ? "BD" : "BBC",
      amount: Math.max(1, Math.trunc(r.amount)),
      days: Math.max(1, Math.min(365, Math.trunc(r.days || 1))),
      percent: Math.max(0, Math.min(200, Number(r.percent) || 0)),
    }))
    .filter((r) => r.amount >= 1 && r.days >= 1);
  await prisma.$transaction(async (tx) => {
    await tx.bankRateRule.deleteMany({});
    if (cleaned.length) {
      await tx.bankRateRule.createMany({ data: cleaned });
    }
  });
  return { ok: true as const, rules: await listRateRules() };
}

function serializeCredit(row: {
  id: string;
  userId: string;
  factionId: string | null;
  payFrom: string;
  seat: string | null;
  currency: string;
  amount: number;
  days: number;
  ratePct: number;
  dailyPayment: number;
  totalDue: number;
  remaining: number;
  missedStreak: number;
  missedTotal: number;
  auctionsFired: number;
  trainingGarnish?: boolean;
  customRequest?: boolean;
  status: string;
  rejectComment: string | null;
  startedAt: Date | null;
  nextDueAt: Date | null;
  createdAt: Date;
  decidedAt: Date | null;
}) {
  return {
    id: row.id,
    userId: row.userId,
    factionId: row.factionId,
    payFrom: row.payFrom,
    seat: row.seat,
    currency: row.currency,
    amount: row.amount,
    days: row.days,
    ratePct: row.ratePct,
    dailyPayment: row.dailyPayment,
    totalDue: row.totalDue,
    remaining: row.remaining,
    missedStreak: row.missedStreak,
    missedTotal: row.missedTotal,
    auctionsFired: row.auctionsFired,
    trainingGarnish: Boolean(row.trainingGarnish),
    customRequest: Boolean(row.customRequest),
    status: row.status,
    rejectComment: row.rejectComment,
    startedAt: row.startedAt?.toISOString() || null,
    nextDueAt: row.nextDueAt?.toISOString() || null,
    createdAt: row.createdAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() || null,
  };
}

export async function getBankPayload(opts: {
  userId: string;
  steamId: string;
  page?: number;
}) {
  const pool = await ensureBankPool();
  const banker = await isBankerSteam(opts.steamId);
  const page = Math.max(1, Math.trunc(opts.page || 1));
  const take = BANK_PAGE_SIZE;
  const fac = await factionSeat(opts.userId);
  const rates = await listRateRules();
  // Чистим просроченную историю при каждом открытии вкладки (дёшево).
  await purgeStaleBankHistory();
  const historyCutoff = new Date(
    Date.now() - BANK_HISTORY_KEEP_DAYS * 24 * 3600 * 1000
  );

  const [mine, history, historyTotal, activeAll] = await Promise.all([
    prisma.bankCredit.findMany({
      where: {
        userId: opts.userId,
        status: { in: ["pending", "offered", "active"] },
      },
      orderBy: { createdAt: "desc" },
    }),
    prisma.bankCredit.findMany({
      where: {
        status: { in: ["rejected", "paid", "defaulted"] },
        updatedAt: { gte: historyCutoff },
      },
      orderBy: { updatedAt: "desc" },
      take: 200,
      include: {
        user: { select: { nick: true, steamName: true, steamId: true } },
      },
    }),
    prisma.bankCredit.count({
      where: {
        status: { in: ["rejected", "paid", "defaulted"] },
        updatedAt: { gte: historyCutoff },
      },
    }),
    prisma.bankCredit.findMany({
      where: { status: "active" },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: {
        user: { select: { nick: true, steamName: true, steamId: true } },
      },
    }),
  ]);

  const pending = banker
    ? await prisma.bankCredit.findMany({
        where: { status: "pending" },
        orderBy: { createdAt: "asc" },
        include: {
          user: { select: { nick: true, steamName: true, steamId: true } },
        },
      })
    : [];

  const borrowerIds = activeAll.map((r) => r.userId);
  const seats = borrowerIds.length
    ? await prisma.factionMember.findMany({
        where: { userId: { in: borrowerIds } },
        select: { userId: true, seat: true },
      })
    : [];
  const seatByUser = new Map(seats.map((s) => [s.userId, s.seat]));

  const mapRow = (
    r: (typeof history)[number] | (typeof activeAll)[number],
    extra?: { canTrainingGarnish?: boolean; needsKeechApprove?: boolean },
  ) => ({
    ...serializeCredit(r),
    nick: personLabel(r.user),
    steamId: r.user.steamId,
    needsKeechApprove: isBankerBorrower(r.user),
    ...extra,
  });

  const borrowers = activeAll.map((r) => {
    const liveSeat = seatByUser.get(r.userId) || r.seat || "MEMBER";
    const isStaff = liveSeat === "LEADER" || liveSeat === "DEPUTY";
    const hasMiss = r.missedTotal >= 1 || r.missedStreak >= 1;
    const canTrainingGarnish =
      banker &&
      r.currency === "BD" &&
      !isStaff &&
      hasMiss &&
      r.status === "active" &&
      r.remaining > 0;
    return mapRow(r, { canTrainingGarnish: Boolean(canTrainingGarnish) });
  });

  const {
    listDepositPresets,
    listUserDeposits,
    listActiveDepositsForBanker,
    listDepositLedger,
    ensureDepositPresets,
  } = await import("@/lib/bankDeposits");
  await ensureDepositPresets();
  const depositPresets = await listDepositPresets();
  const myDeposits = await listUserDeposits(opts.userId);
  const namedBanker = await isNamedBankerSteam(opts.steamId);
  const [activeDeposits, depositLedger] = await Promise.all([
    namedBanker || banker
      ? listActiveDepositsForBanker()
      : Promise.resolve([]),
    listDepositLedger({ take: 150 }),
  ]);

  const hasCreditHistory = await hasBankCreditHistory(opts.userId);

  return {
    pool: { bbc: pool.bbCoins, bd: pool.blueberryBalance },
    isBanker: banker,
    isNamedBanker: namedBanker,
    isKeech: isBuiltinSuperAdmin(opts.steamId),
    bankerNick: BANKER_NICK,
    factionSeat: fac?.seat || null,
    factionName: fac?.faction.name || null,
    rates,
    depositPresets,
    myDeposits,
    activeDeposits,
    depositLedger,
    mine: mine.map(serializeCredit),
    pending: pending.map((r) => mapRow(r)),
    borrowers,
    history: history.map((r) => mapRow(r)),
    historyKeepDays: BANK_HISTORY_KEEP_DAYS,
    creditPolicy: {
      multiSumLimit: BANK_CREDIT_MULTI_SUM_LIMIT,
      historyAmount: BANK_CREDIT_HISTORY_AMOUNT,
      historyMinDays: BANK_CREDIT_HISTORY_MIN_DAYS,
      absMax: BANK_CREDIT_ABS_MAX,
      hasHistory: hasCreditHistory,
    },
    page,
    pageSize: take,
    total: historyTotal,
    pages: Math.max(1, Math.ceil(historyTotal / take)),
  };
}
