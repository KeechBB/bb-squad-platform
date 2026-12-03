/**
 * Каталог и сделки центробанка фонов (BBC или B$ казны).
 */
import { prisma } from "@/lib/prisma";
import { isProfileBgId, SITE_CREATOR_STEAM_ID } from "@/lib/profileBg";
import { getBbCoinBalance } from "@/lib/bbCoins";
import { marketBgMeta, type MarketBgCard } from "@/lib/bbCoinBgPrices";
import { dailyBgDeals } from "@/lib/bbCoinBgDailyDeals";
import { MARKET_BG_ORDER, isMarketBgId } from "@/lib/marketBgIds";
import { isBuiltinSuperAdmin } from "@/lib/admin";
import {
  addBgQty,
  ensureAllBgStockMigratedOnce,
  getBgQty,
  getBgQtyMap,
  migrateBgUnlocksToStock,
  removeBgQty,
  sumBgSupply,
} from "@/lib/profileBgStock";
import { mskYmd } from "@/lib/eventDay";
import { resolveListingPrice } from "@/lib/marketListingPrices";
import { chargeMarketBuy, creditMarketSell } from "@/lib/marketCharge";
import { resolveBdGiftRecipient } from "@/lib/marketFactionPay";

const KEECH_BG_SEED_FLAG = "__market_keech_bg_seed_v1";

export async function ensureKeechBgStarterInventory(steamId: string) {
  if (!isBuiltinSuperAdmin(steamId) && steamId !== SITE_CREATOR_STEAM_ID) {
    return;
  }
  const u = await prisma.user.findUnique({
    where: { steamId },
    select: { id: true, unlockedProfileBgs: true },
  });
  if (!u) return;
  await migrateBgUnlocksToStock(u.id);
  const list = u.unlockedProfileBgs || [];
  const set = new Set(list);
  let changed = false;
  for (const id of MARKET_BG_ORDER) {
    const qty = await getBgQty(u.id, id);
    if (qty < 1) {
      await addBgQty(u.id, id, 1);
      changed = true;
    }
    if (!set.has(id)) {
      set.add(id);
      changed = true;
    }
  }
  if (!set.has(KEECH_BG_SEED_FLAG)) {
    set.add(KEECH_BG_SEED_FLAG);
    changed = true;
  }
  if (!changed) return;
  await prisma.user.update({
    where: { id: u.id },
    data: { unlockedProfileBgs: [...set] },
  });
}

export async function loadMarketBgCatalog(opts: {
  userId: string;
  steamId: string;
}): Promise<MarketBgCard[]> {
  await ensureKeechBgStarterInventory(opts.steamId);
  await ensureAllBgStockMigratedOnce();
  await migrateBgUnlocksToStock(opts.userId);

  const [mine, total] = await Promise.all([
    getBgQtyMap(opts.userId, MARKET_BG_ORDER),
    sumBgSupply(MARKET_BG_ORDER),
  ]);
  const day = mskYmd();
  const deals = dailyBgDeals(day);
  const { applyBaseBuyPrice, applyBaseSellPrice, getUserFactionBaseBoosts } =
    await import("@/lib/factionBase");
  const boosts = await getUserFactionBaseBoosts(opts.userId);

  const cards: MarketBgCard[] = [];
  for (const id of MARKET_BG_ORDER) {
    const meta = marketBgMeta(id);
    const myQty = mine.get(id) || 0;
    const price = await resolveListingPrice("bg", id, day);
    if (!price) continue;
    const buy = applyBaseBuyPrice(price.buy, boosts.marketBuyDiscountPct);
    const sell = applyBaseSellPrice(price.sell, boosts.marketSellPremiumPct);
    cards.push({
      ...meta,
      buy,
      sell,
      buyBase: price.buyBase,
      sellBase: price.sellBase,
      mine: myQty,
      total: total.get(id) || 0,
      owned: myQty > 0,
      deal: price.deal,
      dealDay: deals.day,
      currency: price.currency,
      baseBuyDiscountPct: boosts.marketBuyDiscountPct,
      baseSellPremiumPct: boosts.marketSellPremiumPct,
    });
  }
  return cards;
}

export async function buyMarketBg(opts: {
  userId: string;
  steamId: string;
  bgId: string;
  giftToUserId?: string | null;
}): Promise<
  | {
      ok: true;
      balance: number;
      mine: number;
      owned: true;
      currency: "BBC" | "BD";
      paidFrom?: "treasury" | "personal" | "bbc" | "infinite";
      giftedToUserId?: string;
    }
  | { ok: false; error: string }
> {
  if (!isProfileBgId(opts.bgId) || !isMarketBgId(opts.bgId)) {
    return { ok: false, error: "bg" };
  }
  const price = await resolveListingPrice("bg", opts.bgId);
  if (!price) return { ok: false, error: "bg" };

  let recipientId = opts.userId;
  let spendTreasury = false;
  if (price.currency === "BD") {
    const gift = await resolveBdGiftRecipient({
      buyerUserId: opts.userId,
      buyerSteamId: opts.steamId,
      giftToUserId: opts.giftToUserId,
    });
    if (!gift.ok) return gift;
    recipientId = gift.recipientUserId;
    spendTreasury = gift.spendTreasury;
  }

  const charged = await chargeMarketBuy({
    userId: opts.userId,
    steamId: opts.steamId,
    price,
    kind: "bg_buy",
    noteItem: `фона ${opts.bgId}${
      recipientId !== opts.userId ? ` → gift:${recipientId}` : ""
    }`,
    spendTreasury,
  });
  if (!charged.ok) return charged;

  await addBgQty(recipientId, opts.bgId, 1);
  const mine = await getBgQty(opts.userId, opts.bgId);
  return {
    ok: true,
    balance: charged.balance,
    mine,
    owned: true,
    currency: charged.currency,
    paidFrom: charged.paidFrom,
    giftedToUserId: recipientId !== opts.userId ? recipientId : undefined,
  };
}

export async function sellMarketBg(opts: {
  userId: string;
  steamId: string;
  bgId: string;
  qty?: number;
}): Promise<
  | {
      ok: true;
      balance: number;
      mine: number;
      owned: boolean;
      currency: "BBC" | "BD";
      sold: number;
      credited: number;
    }
  | { ok: false; error: string }
> {
  if (!isProfileBgId(opts.bgId) || !isMarketBgId(opts.bgId)) {
    return { ok: false, error: "bg" };
  }
  const price = await resolveListingPrice("bg", opts.bgId);
  if (!price) return { ok: false, error: "bg" };

  await migrateBgUnlocksToStock(opts.userId);
  const have = await getBgQty(opts.userId, opts.bgId);
  if (have < 1) return { ok: false, error: "not_owned" };
  const qty = Math.min(have, Math.max(1, Math.trunc(opts.qty ?? 1)));
  const removed = await removeBgQty(opts.userId, opts.bgId, qty);
  if (!removed.ok) return { ok: false, error: "not_owned" };

  const totalSell = price.sell * qty;
  const credited = await creditMarketSell({
    userId: opts.userId,
    steamId: opts.steamId,
    price: { ...price, sell: totalSell },
    kind: "bg_sell",
    noteItem: qty > 1 ? `фона ${opts.bgId} ×${qty}` : `фона ${opts.bgId}`,
    rollback: async () => {
      await addBgQty(opts.userId, opts.bgId, qty);
    },
  });
  if (!credited.ok) return credited;

  return {
    ok: true,
    balance: credited.balance,
    mine: removed.qty,
    owned: removed.qty > 0,
    currency: credited.currency,
    sold: qty,
    credited: totalSell,
  };
}

export async function sellAllMarketBgs(opts: {
  userId: string;
  steamId: string;
}): Promise<
  | {
      ok: true;
      sold: number;
      bbc: number;
      bd: number;
      balanceBbc: number;
      balanceBd: number;
    }
  | { ok: false; error: string }
> {
  const { getPersonalBdBalance } = await import("@/lib/marketFactionPay");
  const catalog = await loadMarketBgCatalog({
    userId: opts.userId,
    steamId: opts.steamId,
  });
  let sold = 0;
  let bbc = 0;
  let bd = 0;
  let balanceBbc = await getBbCoinBalance(opts.userId);
  let balanceBd = await getPersonalBdBalance(opts.userId);
  for (const p of catalog) {
    if (p.mine < 1) continue;
    const res = await sellMarketBg({
      userId: opts.userId,
      steamId: opts.steamId,
      bgId: p.id,
      qty: p.mine,
    });
    if (!res.ok) continue;
    sold += res.sold;
    if (res.currency === "BD") {
      bd += res.credited;
      balanceBd = res.balance;
    } else {
      bbc += res.credited;
      balanceBbc = res.balance;
    }
  }
  if (sold < 1) return { ok: false, error: "not_owned" };
  return { ok: true, sold, bbc, bd, balanceBbc, balanceBd };
}

/** @deprecated leftover import keep for callers that only need BBC balance */
export { getBbCoinBalance };
