/**
 * Курс Черничный доллар ($) ↔ BBC.
 * База: при равных массах валют 1 $ = 100 BBC.
 * Дальше rate = 100 × (BBC_supply / BD_supply).
 * Масса = кэш (кошельки + казны) + касса банка + активы инвентаря
 * (нашивки/фоны/шрифты по цене продажи).
 * Keech не входит в массу (как в экономике маркета).
 * Налог 5% с обмена → касса банка (BankPool). FxTaxPool — счётчик для Keech.
 */
import { prisma } from "@/lib/prisma";
import { SITE_CREATOR_STEAM_ID } from "@/lib/profileBg";
import { isBuiltinSuperAdmin } from "@/lib/admin";
import { creditBbCoins, debitBbCoins, getBbCoinBalance } from "@/lib/bbCoins";
import {
  creditPersonalBd,
  debitPersonalBd,
  getPersonalBdBalance,
} from "@/lib/marketFactionPay";
import { personLabel, writeActionLog } from "@/lib/actionLog";
import { BD_MARK } from "@/lib/blueberryDollar";
import { livePublishSite } from "@/lib/liveBus";
import { economyStockUserFilter } from "@/lib/marketEconomyExclude";
import { resolveListingPrice } from "@/lib/marketListingPrices";
import { MARKET_PATCH_IDS } from "@/lib/marketPatchIds";
import { MARKET_BG_IDS } from "@/lib/marketBgIds";
import { MARKET_FONT_IDS } from "@/lib/marketFontIds";

/** Паритет масс → столько BBC за 1 $. */
export const FX_BASE_RATE = 100;

/** Налог с обмена (доля от суммы списания / конвертации). */
export const FX_TAX_RATE = 0.05;

/** Не чаще одного авто-снимка в час (плюс снимок после обмена). */
export const FX_SNAPSHOT_MIN_MS = 60 * 60 * 1000;

/** Кэш массы — опрос обменника каждые ~4с не должен бить БД впустую. */
const SUPPLY_CACHE_MS = 15_000;
let supplyCache: { at: number; value: FxMoneySupply } | null = null;

export type FxMoneySupply = {
  bbcSupply: number;
  bdSupply: number;
  bbcCash: number;
  bdCash: number;
  /** Касса банка площадки (BankPool). */
  bbcBank: number;
  bdBank: number;
  bbcAssets: number;
  bdAssets: number;
  /** BBC за 1 $ */
  rate: number;
};

export type FxHistoryPoint = {
  at: string;
  rate: number;
  bbcSupply: number;
  bdSupply: number;
};

function excludeKeech() {
  return { steamId: { not: SITE_CREATOR_STEAM_ID } } as const;
}

export function computeFxRate(bbcSupply: number, bdSupply: number): number {
  const bbc = Math.max(0, Math.trunc(bbcSupply));
  const bd = Math.max(0, Math.trunc(bdSupply));
  if (bd <= 0) {
    // нет долларов в обороте — курс «дорогой»
    return Math.max(FX_BASE_RATE, bbc > 0 ? FX_BASE_RATE * 10 : FX_BASE_RATE);
  }
  if (bbc <= 0) {
    // нет BBC — доллар дешёвый относительно базы, но не ниже разумного пола
    return Math.max(1, FX_BASE_RATE * 0.1);
  }
  const raw = FX_BASE_RATE * (bbc / bd);
  return Math.round(raw * 100) / 100;
}

/** Оценка инвентаря по цене продажи на центробанк (без Keech). */
async function inventoryAssetValue(): Promise<{ bbc: number; bd: number }> {
  const exclude = await economyStockUserFilter();
  const [patchRows, bgRows, fontRows] = await Promise.all([
    prisma.nickPatchStock.groupBy({
      by: ["patchId"],
      where: { qty: { gt: 0 }, ...exclude },
      _sum: { qty: true },
    }),
    prisma.profileBgStock.groupBy({
      by: ["bgId"],
      where: { qty: { gt: 0 }, ...exclude },
      _sum: { qty: true },
    }),
    prisma.nickStyleStock.groupBy({
      by: ["styleId"],
      where: { qty: { gt: 0 }, ...exclude },
      _sum: { qty: true },
    }),
  ]);

  let bbc = 0;
  let bd = 0;
  const priceCache = new Map<string, { sell: number; currency: "BBC" | "BD" }>();

  async function priceOf(
    catalog: "patch" | "bg" | "font",
    itemId: string
  ): Promise<{ sell: number; currency: "BBC" | "BD" } | null> {
    const key = `${catalog}:${itemId}`;
    const hit = priceCache.get(key);
    if (hit) return hit;
    const p = await resolveListingPrice(catalog, itemId);
    if (!p) return null;
    const row = { sell: Math.max(0, Math.trunc(p.sell)), currency: p.currency };
    priceCache.set(key, row);
    return row;
  }

  for (const row of patchRows) {
    if (!MARKET_PATCH_IDS.has(row.patchId)) continue;
    const qty = Math.max(0, row._sum.qty || 0);
    if (!qty) continue;
    const p = await priceOf("patch", row.patchId);
    if (!p || p.sell <= 0) continue;
    const value = qty * p.sell;
    if (p.currency === "BD") bd += value;
    else bbc += value;
  }
  for (const row of bgRows) {
    if (!MARKET_BG_IDS.has(row.bgId)) continue;
    const qty = Math.max(0, row._sum.qty || 0);
    if (!qty) continue;
    const p = await priceOf("bg", row.bgId);
    if (!p || p.sell <= 0) continue;
    const value = qty * p.sell;
    if (p.currency === "BD") bd += value;
    else bbc += value;
  }
  for (const row of fontRows) {
    if (!MARKET_FONT_IDS.has(row.styleId)) continue;
    const qty = Math.max(0, row._sum.qty || 0);
    if (!qty) continue;
    const p = await priceOf("font", row.styleId);
    if (!p || p.sell <= 0) continue;
    const value = qty * p.sell;
    if (p.currency === "BD") bd += value;
    else bbc += value;
  }
  return { bbc, bd };
}

export async function readMoneySupply(
  opts?: { force?: boolean }
): Promise<FxMoneySupply> {
  const now = Date.now();
  if (
    !opts?.force &&
    supplyCache &&
    now - supplyCache.at < SUPPLY_CACHE_MS
  ) {
    return supplyCache.value;
  }

  const [users, factions, bank, assets] = await Promise.all([
    prisma.user.aggregate({
      where: excludeKeech(),
      _sum: { bbCoins: true, blueberryBalance: true },
    }),
    prisma.faction.aggregate({
      _sum: { blueberryBalance: true },
    }),
    prisma.bankPool.findUnique({
      where: { id: "global" },
      select: { bbCoins: true, blueberryBalance: true },
    }),
    inventoryAssetValue(),
  ]);
  const bbcCash = Math.max(0, users._sum.bbCoins || 0);
  const bdPersonal = Math.max(0, users._sum.blueberryBalance || 0);
  const bdTreasury = Math.max(0, factions._sum.blueberryBalance || 0);
  const bdCash = bdPersonal + bdTreasury;
  const bbcBank = Math.max(0, bank?.bbCoins || 0);
  const bdBank = Math.max(0, bank?.blueberryBalance || 0);
  const bbcAssets = Math.max(0, assets.bbc);
  const bdAssets = Math.max(0, assets.bd);
  const bbcSupply = bbcCash + bbcBank + bbcAssets;
  const bdSupply = bdCash + bdBank + bdAssets;
  const value: FxMoneySupply = {
    bbcSupply,
    bdSupply,
    bbcCash,
    bdCash,
    bbcBank,
    bdBank,
    bbcAssets,
    bdAssets,
    rate: computeFxRate(bbcSupply, bdSupply),
  };
  supplyCache = { at: now, value };
  return value;
}

export function invalidateFxSupplyCache() {
  supplyCache = null;
}

export async function ensureFxSnapshot(force = false): Promise<FxMoneySupply> {
  if (force) invalidateFxSupplyCache();
  const supply = await readMoneySupply({ force });
  const last = await prisma.fxRateSnapshot.findFirst({
    orderBy: { createdAt: "desc" },
    select: { createdAt: true, rate: true },
  });
  const stale =
    !last ||
    Date.now() - last.createdAt.getTime() >= FX_SNAPSHOT_MIN_MS ||
    Math.abs(last.rate - supply.rate) >= 0.05;
  if (force || stale) {
    await prisma.fxRateSnapshot.create({
      data: {
        rate: supply.rate,
        bbcSupply: supply.bbcSupply,
        bdSupply: supply.bdSupply,
      },
    });
  }
  return supply;
}

export async function listFxHistory(
  limit = 96
): Promise<FxHistoryPoint[]> {
  await ensureFxSnapshot(false);
  const take = Math.max(2, Math.min(400, limit));
  const newest = await prisma.fxRateSnapshot.findMany({
    orderBy: { createdAt: "desc" },
    take,
    select: {
      createdAt: true,
      rate: true,
      bbcSupply: true,
      bdSupply: true,
    },
  });
  const rows = newest.slice().reverse();
  // если точек мало — добиваем текущим
  if (rows.length < 2) {
    const now = await readMoneySupply();
    const seedAt = new Date(Date.now() - 24 * 60 * 60 * 1000);
    return [
      {
        at: seedAt.toISOString(),
        rate: now.rate,
        bbcSupply: now.bbcSupply,
        bdSupply: now.bdSupply,
      },
      {
        at: new Date().toISOString(),
        rate: now.rate,
        bbcSupply: now.bbcSupply,
        bdSupply: now.bdSupply,
      },
    ];
  }
  return rows.map((r) => ({
    at: r.createdAt.toISOString(),
    rate: r.rate,
    bbcSupply: r.bbcSupply,
    bdSupply: r.bdSupply,
  }));
}

export type FxQuote = {
  fromAmount: number;
  toAmount: number;
  /** Налог в валюте списания. */
  taxAmount: number;
  taxCurrency: "BBC" | "BD";
  /** Сколько реально списываем с кошелька (buy: cost+tax; sell: полная сумма $). */
  debitAmount: number;
};

function taxOf(amount: number): number {
  const n = Math.max(0, Math.trunc(amount));
  if (n < 1) return 0;
  return Math.max(1, Math.ceil(n * FX_TAX_RATE));
}

async function ensureFxTaxPool() {
  return prisma.fxTaxPool.upsert({
    where: { id: "global" },
    create: { id: "global", bbCoins: 0, blueberryBalance: 0 },
    update: {},
  });
}

/** Разовый перенос накопленного налога из FxTaxPool → касса банка. */
export async function migrateFxTaxPoolToBankOnce(): Promise<void> {
  const already = await prisma.actionLog.findFirst({
    where: { action: "fx_tax_migrate_to_bank" },
    select: { id: true },
  });
  if (already) return;
  const tax = await ensureFxTaxPool();
  const bbc = Math.max(0, tax.bbCoins || 0);
  const bd = Math.max(0, tax.blueberryBalance || 0);
  if (bbc < 1 && bd < 1) {
    await writeActionLog({
      category: "bank",
      action: "fx_tax_migrate_to_bank",
      message: "Миграция налога обмена → банк: пусто, помечено",
      meta: { bbc: 0, bd: 0 },
    });
    return;
  }
  // Деньги → касса; FxTaxPool оставляем как счётчик «сколько налога собрано».
  await prisma.bankPool.upsert({
    where: { id: "global" },
    create: {
      id: "global",
      bbCoins: bbc,
      blueberryBalance: bd,
    },
    update: {
      ...(bbc ? { bbCoins: { increment: bbc } } : {}),
      ...(bd ? { blueberryBalance: { increment: bd } } : {}),
    },
  });
  await writeActionLog({
    category: "bank",
    action: "fx_tax_migrate_to_bank",
    message: `Миграция налога обмена → касса банка: +${bbc.toLocaleString("ru-RU")} BBC / +${bd.toLocaleString("ru-RU")} ${BD_MARK}`,
    meta: { bbc, bd },
  });
  invalidateFxSupplyCache();
}

export async function readFxTaxPool(): Promise<{ bbc: number; bd: number }> {
  await migrateFxTaxPoolToBankOnce().catch(() => undefined);
  const row = await ensureFxTaxPool();
  return {
    bbc: Math.max(0, row.bbCoins || 0),
    bd: Math.max(0, row.blueberryBalance || 0),
  };
}

/** Налог обмена → касса банка; FxTaxPool копится как счётчик для Keech. */
async function creditFxTax(opts: {
  bbc?: number;
  bd?: number;
}): Promise<{ bbc: number; bd: number }> {
  const addBbc = Math.max(0, Math.trunc(opts.bbc || 0));
  const addBd = Math.max(0, Math.trunc(opts.bd || 0));
  if (addBbc < 1 && addBd < 1) {
    return readFxTaxPool();
  }
  await migrateFxTaxPoolToBankOnce().catch(() => undefined);
  await prisma.bankPool.upsert({
    where: { id: "global" },
    create: {
      id: "global",
      bbCoins: addBbc,
      blueberryBalance: addBd,
    },
    update: {
      ...(addBbc ? { bbCoins: { increment: addBbc } } : {}),
      ...(addBd ? { blueberryBalance: { increment: addBd } } : {}),
    },
  });
  await ensureFxTaxPool();
  const row = await prisma.fxTaxPool.update({
    where: { id: "global" },
    data: {
      ...(addBbc ? { bbCoins: { increment: addBbc } } : {}),
      ...(addBd ? { blueberryBalance: { increment: addBd } } : {}),
    },
  });
  invalidateFxSupplyCache();
  return {
    bbc: Math.max(0, row.bbCoins || 0),
    bd: Math.max(0, row.blueberryBalance || 0),
  };
}

export function quoteExchange(opts: {
  direction: "bbc_to_bd" | "bd_to_bbc";
  amount: number;
  rate: number;
}): { ok: true } & FxQuote | { ok: false; error: string } {
  const amount = Math.trunc(Number(opts.amount) || 0);
  const rate = Number(opts.rate);
  if (amount < 1) return { ok: false, error: "amount" };
  if (!Number.isFinite(rate) || rate <= 0) return { ok: false, error: "rate" };

  if (opts.direction === "bbc_to_bd") {
    // amount = сколько $ хотим купить; налог 5% сверху в BBC
    const bbcCost = Math.ceil(amount * rate);
    if (bbcCost < 1) return { ok: false, error: "amount" };
    const taxAmount = taxOf(bbcCost);
    return {
      ok: true,
      fromAmount: bbcCost,
      toAmount: amount,
      taxAmount,
      taxCurrency: "BBC",
      debitAmount: bbcCost + taxAmount,
    };
  }
  // amount = сколько $ продаём; 5% $ уходит в налог, остальное → BBC
  const taxAmount = taxOf(amount);
  const convertible = amount - taxAmount;
  if (convertible < 1) return { ok: false, error: "amount" };
  const bbcGet = Math.floor(convertible * rate);
  if (bbcGet < 1) return { ok: false, error: "amount" };
  return {
    ok: true,
    fromAmount: amount,
    toAmount: bbcGet,
    taxAmount,
    taxCurrency: "BD",
    debitAmount: amount,
  };
}

export async function exchangeCurrency(opts: {
  userId: string;
  steamId: string;
  direction: "bbc_to_bd" | "bd_to_bbc";
  /** Для bbc_to_bd — сколько $ купить; для bd_to_bbc — сколько $ продать. */
  amount: number;
}): Promise<
  | {
      ok: true;
      direction: "bbc_to_bd" | "bd_to_bbc";
      rate: number;
      spentBbc?: number;
      gotBd?: number;
      spentBd?: number;
      gotBbc?: number;
      taxAmount: number;
      taxCurrency: "BBC" | "BD";
      bbcBalance: number;
      bdBalance: number;
      supply: FxMoneySupply;
      taxPool?: { bbc: number; bd: number };
    }
  | { ok: false; error: string }
> {
  const supply = await readMoneySupply();
  const q = quoteExchange({
    direction: opts.direction,
    amount: opts.amount,
    rate: supply.rate,
  });
  if (!q.ok) return q;

  const ref = `fx:${opts.direction}:${Date.now()}:${Math.random()
    .toString(36)
    .slice(2, 10)}`;
  const showTax = isBuiltinSuperAdmin(opts.steamId);

  invalidateFxSupplyCache();

  if (opts.direction === "bbc_to_bd") {
    const spentBbc = q.debitAmount;
    const exchangeBbc = q.fromAmount;
    const taxBbc = q.taxAmount;
    const gotBd = q.toAmount;
    const deb = await debitBbCoins({
      userId: opts.userId,
      amount: spentBbc,
      kind: "fx_exchange",
      ref,
      note: `Обмен: −${exchangeBbc.toLocaleString("ru-RU")} BBC → +${gotBd.toLocaleString("ru-RU")} ${BD_MARK} · налог ${taxBbc.toLocaleString("ru-RU")} BBC (курс ${supply.rate})`,
    });
    if (!deb.ok) return { ok: false, error: deb.error };
    const cred = await creditPersonalBd({
      userId: opts.userId,
      amount: gotBd,
      kind: "fx_exchange",
      note: `Обмен: +${gotBd.toLocaleString("ru-RU")} $ за BBC`,
      ref,
    });
    if (!cred.ok) {
      await creditBbCoins({
        userId: opts.userId,
        amount: spentBbc,
        kind: "fx_exchange_rollback",
        ref: `${ref}:rb`,
        note: "Откат обмена валюты",
      });
      return { ok: false, error: "credit_bd" };
    }
    const taxPool = await creditFxTax({ bbc: taxBbc });
    const after = await ensureFxSnapshot(true);
    const actor = await prisma.user.findUnique({
      where: { id: opts.userId },
      select: { nick: true, steamName: true, steamId: true },
    });
    const actorLbl = personLabel(actor || { steamId: opts.steamId });
    await writeActionLog({
      category: "market",
      action: "fx_exchange",
      message: `${actorLbl} обменял ${exchangeBbc.toLocaleString("ru-RU")} BBC → ${gotBd.toLocaleString("ru-RU")} ${BD_MARK} · налог ${taxBbc.toLocaleString("ru-RU")} BBC → банк (курс ${supply.rate})`,
      actorId: opts.userId,
      actorNick: actorLbl,
      meta: {
        direction: opts.direction,
        rate: supply.rate,
        spentBbc: exchangeBbc,
        debitBbc: spentBbc,
        gotBd,
        taxAmount: taxBbc,
        taxCurrency: "BBC",
        steamId: opts.steamId,
      },
    });
    if (taxBbc > 0) {
      await writeActionLog({
        category: "bank",
        action: "fx_tax",
        message: `${actorLbl} · налог обмена ${taxBbc.toLocaleString("ru-RU")} BBC → касса банка (BBC→$)`,
        actorId: opts.userId,
        actorNick: actorLbl,
        meta: {
          taxAmount: taxBbc,
          taxCurrency: "BBC",
          direction: opts.direction,
          rate: supply.rate,
        },
      });
    }
    livePublishSite({
      kind: "fx_rate",
      rate: after.rate,
      bbcSupply: after.bbcSupply,
      bdSupply: after.bdSupply,
      t: Date.now(),
    });
    return {
      ok: true,
      direction: opts.direction,
      rate: supply.rate,
      spentBbc,
      gotBd,
      taxAmount: taxBbc,
      taxCurrency: "BBC",
      bbcBalance: deb.balance,
      bdBalance: cred.balance,
      supply: after,
      ...(showTax ? { taxPool } : {}),
    };
  }

  const spentBd = q.fromAmount;
  const taxBd = q.taxAmount;
  const gotBbc = q.toAmount;
  const debBd = await debitPersonalBd({
    userId: opts.userId,
    amount: spentBd,
    kind: "fx_exchange",
    note: `Обмен: −${spentBd.toLocaleString("ru-RU")} ${BD_MARK} → BBC`,
    ref,
  });
  if (!debBd.ok) return { ok: false, error: debBd.error };
  const credBbc = await creditBbCoins({
    userId: opts.userId,
    amount: gotBbc,
    kind: "fx_exchange",
    ref,
    note: `Обмен: −${spentBd.toLocaleString("ru-RU")} ${BD_MARK} → +${gotBbc.toLocaleString("ru-RU")} BBC · налог ${taxBd.toLocaleString("ru-RU")} ${BD_MARK} (курс ${supply.rate})`,
  });
  if (!credBbc.ok) {
    await creditPersonalBd({
      userId: opts.userId,
      amount: spentBd,
      kind: "fx_exchange_rollback",
      note: "Откат обмена валюты",
      ref: `${ref}:rb`,
    });
    return { ok: false, error: "credit_bbc" };
  }
  const taxPool = await creditFxTax({ bd: taxBd });
  const after = await ensureFxSnapshot(true);
  const actor = await prisma.user.findUnique({
    where: { id: opts.userId },
    select: { nick: true, steamName: true, steamId: true },
  });
  const actorLbl = personLabel(actor || { steamId: opts.steamId });
  await writeActionLog({
    category: "market",
    action: "fx_exchange",
    message: `${actorLbl} обменял ${spentBd.toLocaleString("ru-RU")} ${BD_MARK} → ${gotBbc.toLocaleString("ru-RU")} BBC · налог ${taxBd.toLocaleString("ru-RU")} ${BD_MARK} → банк (курс ${supply.rate})`,
    actorId: opts.userId,
    actorNick: actorLbl,
    meta: {
      direction: opts.direction,
      rate: supply.rate,
      spentBd,
      gotBbc,
      taxAmount: taxBd,
      taxCurrency: "BD",
      steamId: opts.steamId,
    },
  });
  if (taxBd > 0) {
    await writeActionLog({
      category: "bank",
      action: "fx_tax",
      message: `${actorLbl} · налог обмена ${taxBd.toLocaleString("ru-RU")} ${BD_MARK} → касса банка ($→BBC)`,
      actorId: opts.userId,
      actorNick: actorLbl,
      meta: {
        taxAmount: taxBd,
        taxCurrency: "BD",
        direction: opts.direction,
        rate: supply.rate,
      },
    });
  }
  livePublishSite({
    kind: "fx_rate",
    rate: after.rate,
    bbcSupply: after.bbcSupply,
    bdSupply: after.bdSupply,
    t: Date.now(),
  });
  return {
    ok: true,
    direction: opts.direction,
    rate: supply.rate,
    spentBd,
    gotBbc,
    taxAmount: taxBd,
    taxCurrency: "BD",
    bbcBalance: credBbc.balance,
    bdBalance: debBd.balance,
    supply: after,
    ...(showTax ? { taxPool } : {}),
  };
}

export async function getFxExchangePayload(userId: string, steamId?: string | null) {
  const showTax = isBuiltinSuperAdmin(steamId);
  const [supply, history, bbcBalance, bdBalance, taxPool] = await Promise.all([
    ensureFxSnapshot(false),
    listFxHistory(120),
    getBbCoinBalance(userId),
    getPersonalBdBalance(userId),
    showTax ? readFxTaxPool() : Promise.resolve(null),
  ]);
  return {
    rate: supply.rate,
    baseRate: FX_BASE_RATE,
    taxRate: FX_TAX_RATE,
    bbcSupply: supply.bbcSupply,
    bdSupply: supply.bdSupply,
    bbcCash: supply.bbcCash,
    bdCash: supply.bdCash,
    bbcBank: supply.bbcBank,
    bdBank: supply.bdBank,
    bbcAssets: supply.bbcAssets,
    bdAssets: supply.bdAssets,
    bbcBalance,
    bdBalance,
    history,
    ...(taxPool
      ? { taxPool, showTaxPool: true as const }
      : { showTaxPool: false as const }),
  };
}
