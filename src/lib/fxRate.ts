/**
 * Курс Черничный доллар ($) ↔ BBC.
 * База: при равных массах валют 1 $ = 40 BBC.
 * Дальше rate = 40 × (BBC_supply / BD_supply).
 * Масса = кэш (кошельки + казны) + активы инвентаря (нашивки/фоны по цене продажи).
 * Keech не входит в массу (как в экономике маркета).
 */
import { prisma } from "@/lib/prisma";
import { SITE_CREATOR_STEAM_ID } from "@/lib/profileBg";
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
export const FX_BASE_RATE = 40;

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

  const [users, factions, assets] = await Promise.all([
    prisma.user.aggregate({
      where: excludeKeech(),
      _sum: { bbCoins: true, blueberryBalance: true },
    }),
    prisma.faction.aggregate({
      _sum: { blueberryBalance: true },
    }),
    inventoryAssetValue(),
  ]);
  const bbcCash = Math.max(0, users._sum.bbCoins || 0);
  const bdPersonal = Math.max(0, users._sum.blueberryBalance || 0);
  const bdTreasury = Math.max(0, factions._sum.blueberryBalance || 0);
  const bdCash = bdPersonal + bdTreasury;
  const bbcAssets = Math.max(0, assets.bbc);
  const bdAssets = Math.max(0, assets.bd);
  const bbcSupply = bbcCash + bbcAssets;
  const bdSupply = bdCash + bdAssets;
  const value: FxMoneySupply = {
    bbcSupply,
    bdSupply,
    bbcCash,
    bdCash,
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

export function quoteExchange(opts: {
  direction: "bbc_to_bd" | "bd_to_bbc";
  amount: number;
  rate: number;
}): { ok: true; fromAmount: number; toAmount: number } | { ok: false; error: string } {
  const amount = Math.trunc(Number(opts.amount) || 0);
  const rate = Number(opts.rate);
  if (amount < 1) return { ok: false, error: "amount" };
  if (!Number.isFinite(rate) || rate <= 0) return { ok: false, error: "rate" };

  if (opts.direction === "bbc_to_bd") {
    // amount = сколько $ хотим купить
    const bbcCost = Math.ceil(amount * rate);
    if (bbcCost < 1) return { ok: false, error: "amount" };
    return { ok: true, fromAmount: bbcCost, toAmount: amount };
  }
  // amount = сколько $ продаём
  const bbcGet = Math.floor(amount * rate);
  if (bbcGet < 1) return { ok: false, error: "amount" };
  return { ok: true, fromAmount: amount, toAmount: bbcGet };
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
      bbcBalance: number;
      bdBalance: number;
      supply: FxMoneySupply;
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

  invalidateFxSupplyCache();

  if (opts.direction === "bbc_to_bd") {
    const spentBbc = q.fromAmount;
    const gotBd = q.toAmount;
    const deb = await debitBbCoins({
      userId: opts.userId,
      amount: spentBbc,
      kind: "fx_exchange",
      ref,
      note: `Обмен: −${spentBbc.toLocaleString("ru-RU")} BBC → +${gotBd.toLocaleString("ru-RU")} ${BD_MARK} (курс ${supply.rate})`,
    });
    if (!deb.ok) return { ok: false, error: deb.error };
    const cred = await creditPersonalBd({
      userId: opts.userId,
      amount: gotBd,
    });
    if (!cred.ok) {
      // откат BBC
      await creditBbCoins({
        userId: opts.userId,
        amount: spentBbc,
        kind: "fx_exchange_rollback",
        ref: `${ref}:rb`,
        note: "Откат обмена валюты",
      });
      return { ok: false, error: "credit_bd" };
    }
    const after = await ensureFxSnapshot(true);
    const actor = await prisma.user.findUnique({
      where: { id: opts.userId },
      select: { nick: true, steamName: true, steamId: true },
    });
    await writeActionLog({
      category: "market",
      action: "fx_exchange",
      message: `${personLabel(actor || { steamId: opts.steamId })} обменял ${spentBbc.toLocaleString("ru-RU")} BBC → ${gotBd.toLocaleString("ru-RU")} ${BD_MARK} (курс ${supply.rate})`,
      actorId: opts.userId,
      actorNick: personLabel(actor || { steamId: opts.steamId }),
      meta: {
        direction: opts.direction,
        rate: supply.rate,
        spentBbc,
        gotBd,
        steamId: opts.steamId,
      },
    });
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
      bbcBalance: deb.balance,
      bdBalance: cred.balance,
      supply: after,
    };
  }

  const spentBd = q.fromAmount;
  const gotBbc = q.toAmount;
  const debBd = await debitPersonalBd({
    userId: opts.userId,
    amount: spentBd,
  });
  if (!debBd.ok) return { ok: false, error: debBd.error };
  const credBbc = await creditBbCoins({
    userId: opts.userId,
    amount: gotBbc,
    kind: "fx_exchange",
    ref,
    note: `Обмен: −${spentBd.toLocaleString("ru-RU")} ${BD_MARK} → +${gotBbc.toLocaleString("ru-RU")} BBC (курс ${supply.rate})`,
  });
  if (!credBbc.ok) {
    await creditPersonalBd({ userId: opts.userId, amount: spentBd });
    return { ok: false, error: "credit_bbc" };
  }
  const after = await ensureFxSnapshot(true);
  const actor = await prisma.user.findUnique({
    where: { id: opts.userId },
    select: { nick: true, steamName: true, steamId: true },
  });
  await writeActionLog({
    category: "market",
    action: "fx_exchange",
    message: `${personLabel(actor || { steamId: opts.steamId })} обменял ${spentBd.toLocaleString("ru-RU")} ${BD_MARK} → ${gotBbc.toLocaleString("ru-RU")} BBC (курс ${supply.rate})`,
    actorId: opts.userId,
    actorNick: personLabel(actor || { steamId: opts.steamId }),
    meta: {
      direction: opts.direction,
      rate: supply.rate,
      spentBd,
      gotBbc,
      steamId: opts.steamId,
    },
  });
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
    bbcBalance: credBbc.balance,
    bdBalance: debBd.balance,
    supply: after,
  };
}

export async function getFxExchangePayload(userId: string) {
  const [supply, history, bbcBalance, bdBalance] = await Promise.all([
    ensureFxSnapshot(false),
    listFxHistory(120),
    getBbCoinBalance(userId),
    getPersonalBdBalance(userId),
  ]);
  return {
    rate: supply.rate,
    baseRate: FX_BASE_RATE,
    bbcSupply: supply.bbcSupply,
    bdSupply: supply.bdSupply,
    bbcCash: supply.bbcCash,
    bdCash: supply.bdCash,
    bbcAssets: supply.bbcAssets,
    bdAssets: supply.bdAssets,
    bbcBalance,
    bdBalance,
    history,
  };
}
