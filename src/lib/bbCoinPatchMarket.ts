/**
 * Каталог и сделки центробанка нашивок за BB Coins.
 * Несколько копий одной нашивки: buy +1, sell −1.
 */
import { prisma } from "@/lib/prisma";
import { isProfilePatchId } from "@/lib/profilePatches";
import {
  marketPatchMeta,
  type MarketPatchCard,
} from "@/lib/bbCoinPatchPrices";
import { dailyMarketDeals } from "@/lib/bbCoinDailyDeals";
import {
  isMarketSellOnlyPatch,
  MARKET_PATCH_ORDER,
} from "@/lib/marketPatchIds";
import { SITE_CREATOR_STEAM_ID } from "@/lib/profileBg";
import { isBuiltinSuperAdmin } from "@/lib/admin";
import { writeNickPatchesCache } from "@/lib/nickPatchesCache";
import {
  addPatchQty,
  getPatchQty,
  getPatchQtyMap,
  migrateUnlocksToStock,
  removePatchQty,
  sumPatchSupply,
} from "@/lib/nickPatchStock";
import { mskYmd } from "@/lib/eventDay";
import { resolveListingPrice } from "@/lib/marketListingPrices";
import { chargeMarketBuy, creditMarketSell } from "@/lib/marketCharge";
import {
  getPersonalBdBalance,
  resolveBdGiftRecipient,
} from "@/lib/marketFactionPay";
import { getBbCoinBalance } from "@/lib/bbCoins";

/** Маркер: стартовый инвентарь Keech уже выдан. */
const KEECH_MARKET_SEED_FLAG = "__market_keech_seed_v1";

/**
 * Keech: один раз +1 каждой нашивки каталога.
 * Продажа уменьшает qty; повторный seed не делается.
 */
export async function ensureKeechMarketStarterInventory(steamId: string) {
  if (!isBuiltinSuperAdmin(steamId) && steamId !== SITE_CREATOR_STEAM_ID) {
    return;
  }
  const u = await prisma.user.findUnique({
    where: { steamId },
    select: { id: true, unlockedNickPatches: true },
  });
  if (!u) return;
  await migrateUnlocksToStock(u.id);
  const list = u.unlockedNickPatches || [];
  if (list.includes(KEECH_MARKET_SEED_FLAG)) return;

  const set = new Set(list);
  for (const id of MARKET_PATCH_ORDER) {
    const qty = await getPatchQty(u.id, id);
    if (qty < 1) await addPatchQty(u.id, id, 1);
    set.add(id);
  }
  set.add(KEECH_MARKET_SEED_FLAG);
  await prisma.user.update({
    where: { id: u.id },
    data: { unlockedNickPatches: [...set] },
  });
}

export async function loadMarketPatchCatalog(opts: {
  userId: string;
  steamId: string;
}): Promise<MarketPatchCard[]> {
  await ensureKeechMarketStarterInventory(opts.steamId);
  const { ensureAllMarketStockMigratedOnce } = await import(
    "@/lib/nickPatchStock"
  );
  await ensureAllMarketStockMigratedOnce();
  await migrateUnlocksToStock(opts.userId);

  const [mine, total] = await Promise.all([
    getPatchQtyMap(opts.userId, MARKET_PATCH_ORDER),
    sumPatchSupply(MARKET_PATCH_ORDER),
  ]);

  const day = mskYmd();
  const deals = dailyMarketDeals(day);
  const { applyBaseBuyPrice, applyBaseSellPrice, getUserFactionBaseBoosts } =
    await import("@/lib/factionBase");
  const boosts = await getUserFactionBaseBoosts(opts.userId);

  const cards: MarketPatchCard[] = [];
  for (const id of MARKET_PATCH_ORDER) {
    const meta = marketPatchMeta(id);
    const myQty = mine.get(id) || 0;
    const price = await resolveListingPrice("patch", id, day);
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
      deal: isMarketSellOnlyPatch(id) ? null : price.deal,
      dealDay: deals.day,
      currency: price.currency,
      buyDisabled: isMarketSellOnlyPatch(id),
      baseBuyDiscountPct: boosts.marketBuyDiscountPct,
      baseSellPremiumPct: boosts.marketSellPremiumPct,
    });
  }
  return cards;
}

export async function buyMarketPatch(opts: {
  userId: string;
  steamId: string;
  patchId: string;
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
  if (!isProfilePatchId(opts.patchId)) {
    return { ok: false, error: "patch" };
  }
  if (isMarketSellOnlyPatch(opts.patchId)) {
    return { ok: false, error: "buy_disabled" };
  }
  const price = await resolveListingPrice("patch", opts.patchId);
  if (!price) return { ok: false, error: "patch" };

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
    kind: "patch_buy",
    noteItem: `нашивки ${opts.patchId}${
      recipientId !== opts.userId ? ` → gift:${recipientId}` : ""
    }`,
    spendTreasury,
  });
  if (!charged.ok) return charged;

  const mine = await addPatchQty(recipientId, opts.patchId, 1);
  await writeNickPatchesCache().catch(() => null);
  return {
    ok: true,
    balance: charged.balance,
    mine: recipientId === opts.userId ? mine : await getPatchQty(opts.userId, opts.patchId),
    owned: true,
    currency: charged.currency,
    paidFrom: charged.paidFrom,
    giftedToUserId: recipientId !== opts.userId ? recipientId : undefined,
  };
}

export async function sellMarketPatch(opts: {
  userId: string;
  steamId: string;
  patchId: string;
  /** Сколько копий продать (по умолчанию 1). */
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
  if (!isProfilePatchId(opts.patchId)) {
    return { ok: false, error: "patch" };
  }
  const price = await resolveListingPrice("patch", opts.patchId);
  if (!price) return { ok: false, error: "patch" };

  await migrateUnlocksToStock(opts.userId);
  const have = await getPatchQty(opts.userId, opts.patchId);
  if (have < 1) return { ok: false, error: "not_owned" };
  const qty = Math.min(have, Math.max(1, Math.trunc(opts.qty ?? 1)));
  const removed = await removePatchQty(opts.userId, opts.patchId, qty);
  if (!removed.ok) return { ok: false, error: "not_owned" };

  const totalSell = price.sell * qty;
  const credited = await creditMarketSell({
    userId: opts.userId,
    steamId: opts.steamId,
    price: { ...price, sell: totalSell },
    kind: "patch_sell",
    noteItem: qty > 1 ? `нашивки ${opts.patchId} ×${qty}` : `нашивки ${opts.patchId}`,
    rollback: async () => {
      await addPatchQty(opts.userId, opts.patchId, qty);
    },
  });
  if (!credited.ok) return credited;

  await writeNickPatchesCache().catch(() => null);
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

/** Продать все копии всех нашивок с площадки. */
export async function sellAllMarketPatches(opts: {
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
  const catalog = await loadMarketPatchCatalog({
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
    const res = await sellMarketPatch({
      userId: opts.userId,
      steamId: opts.steamId,
      patchId: p.id,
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
