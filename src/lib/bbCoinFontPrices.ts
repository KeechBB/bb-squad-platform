/**
 * Центробанк шрифтов ника (BB Coins).
 * BBC: продать = 10% от купить. Дневные акции — bbCoinFontDailyDeals.ts
 */
import {
  PROFILE_NICK_STYLE_OPTIONS,
  type ProfileNickStyleId,
} from "@/lib/profileNickStyles";
import { MARKET_FONT_ORDER, type MarketFontId } from "@/lib/marketFontIds";
import { PATCH_SELL_OF_BUY_BBC } from "@/lib/bbCoinPatchPrices";

export { MARKET_FONT_ORDER } from "@/lib/marketFontIds";

export const FONT_MARKET_TITLE: Record<MarketFontId, string> = {
  "bb-lime-mint": "Салатовый",
  "bp-l10-aurum-clean": "Aurum Clean",
  "hw2-violet-gothic": "Алая жатва",
};

export const FONT_MARKET_SOURCE: Record<MarketFontId, string> = {
  "bb-lime-mint": "Battle Pass · L10",
  "bp-l10-aurum-clean": "Battle Pass · L10 (S1)",
  "hw2-violet-gothic": "Halloween BP S2 · L15",
};

/** Цены купить (BBC уже ×10, 2026-12-14). */
export const FONT_BUY_PRICES_BBC: Record<MarketFontId, number> = {
  "bb-lime-mint": 30_000,
  "bp-l10-aurum-clean": 30_000,
  "hw2-violet-gothic": 25_000,
};

export function fontBuyPriceBbc(id: MarketFontId): number {
  return FONT_BUY_PRICES_BBC[id];
}

export function fontSellPriceBbc(id: MarketFontId): number {
  return Math.round(fontBuyPriceBbc(id) * PATCH_SELL_OF_BUY_BBC);
}

export type MarketFontCard = {
  id: MarketFontId;
  title: string;
  source: string;
  cssClass: string;
  sample: string;
  buy: number;
  sell: number;
  buyBase: number;
  sellBase?: number;
  mine: number;
  total: number;
  owned: boolean;
  deal: "discount" | "markup" | "sellboost" | null;
  dealDay?: string;
  currency: "BBC" | "BD";
  baseBuyDiscountPct?: number;
  baseSellPremiumPct?: number;
};

export function marketFontMeta(id: MarketFontId) {
  const opt = PROFILE_NICK_STYLE_OPTIONS.find((o) => o.id === id);
  return {
    id,
    title: FONT_MARKET_TITLE[id],
    source: FONT_MARKET_SOURCE[id],
    cssClass: opt?.cssClass || "",
    sample: "Keech",
    buy: fontBuyPriceBbc(id),
    sell: fontSellPriceBbc(id),
    buyBase: fontBuyPriceBbc(id),
  };
}

export type { ProfileNickStyleId };
