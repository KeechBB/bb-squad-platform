/**
 * Центробанк нашивок.
 * BBC: продать = 10% от купить. B$ (BD): продать = 80% от купить.
 * Канон: docs/PATCH-MARKETPLACE-CANON.md
 * UI idle/hover: .cursor/rules/nick-patches-hover-canon.mdc
 */
import { PROFILE_PATCH_OPTIONS, profilePatchUrl } from "@/lib/profilePatches";
import {
  MARKET_PATCH_ORDER,
  type MarketPatchId,
} from "@/lib/marketPatchIds";

export { MARKET_PATCH_ORDER } from "@/lib/marketPatchIds";

/** Доля скупки от цены покупки · BBC. */
export const PATCH_SELL_OF_BUY_BBC = 0.1;
/** Доля скупки от цены покупки · B$ / казна. */
export const PATCH_SELL_OF_BUY_BD = 0.8;
/** @deprecated Используй PATCH_SELL_OF_BUY_BBC / _BD. Alias = BBC (10%). */
export const PATCH_SELL_OF_BUY = PATCH_SELL_OF_BUY_BBC;

export function patchSellOfBuy(currency: "BBC" | "BD"): number {
  return currency === "BD" ? PATCH_SELL_OF_BUY_BD : PATCH_SELL_OF_BUY_BBC;
}

/** Короткое имя на карточке (без источника). */
export const PATCH_MARKET_TITLE: Record<MarketPatchId, string> = {
  "bp-l15-keech": "M4A1 «Золотой стандарт»",
  "creator-orange-phantom": "Протокол: Оранжевый призрак",
  "creator-fruit-strike-ak-v2": "АК «Цитрусовый шторм»",
  "creator-svd-faction-lord": "СВД «Повелитель фракций»",
  "creator-gp-drum-berry-lore": "РГ-6 «Ягодный барабан»",
  "creator-rpg7-orchard-harvest": "РПГ-7 «Урожайный удар»",
  "hw2-knife-hook": "Крюк «Жнец сада»",
  "hw2-ak-pumpkin": "АК «Тыквенный магазин»",
  "creator-event-scar-lemon": "АК-74 «Лимонный шквал»",
  "creator-event-saiga-apple": "АК-74 «Яблочный разброс»",
  "bd-faction-legion-ak74": "M4A1 «Орёл Легиона»",
  "bd-faction-orda-m4a1": "АК-74 «Клык Орды»",
  "bd-faction-sbord-scar": "FN FAL «Скрап-протокол»",
  "bd-faction-staya-svd": "AK-12 «Лунная Стая»",
  "bd-faction-tabor-m4": "AKM «Золото Табора»",
  "bd-faction-uley-pkm": "QBZ-191 «Янтарь Улья»",
  "creator-immortal-qbz191-orange-volt": "QBZ-191 «Оранжевый вольт»",
  "creator-immortal-qbz191-pink-slash": "QBZ-191 «Розовый разрез»",
  "creator-immortal-c7a2-maple-neon": "C7A2 «Кленовый неон»",
  "creator-immortal-c7a2-aurora-ice": "C7A2 «Аврора льда»",
  "creator-immortal-malyuk-sunflower": "Малюк «Подсолнух»",
  "creator-immortal-malyuk-hex-tryzub": "Малюк «Тризуб-соты»",
  "creator-immortal-ak74m-ember-hex": "АК-74М «Тлеющий гекс»",
  "bp-ny3-immortal-m4-mandarin-watch": "M4 «Мандариновый караул»",
  "bp-ny3-immortal-ak74-orchard-lights": "АК-74М «Гирлянда двора»",
  "bp-ny3-immortal-m9-midnight-toast": "M9 «Тост полночи»",
  "bp-ny3-immortal-knife-north-fang": "Нож «Северный клык»",
  "ny2027-arcana-m110-aurora": "M110 «Северное сияние»",
  "ny2027-immortal-m4-midnight-crown": "M4 «Корона полночи»",
  "ny2027-immortal-m249-snowfall": "M249 «Снегопад»",
  "ny2027-rare-g36-frost": "G3 «Иней»",
  "ny2027-rare-l129a1-polar-hunter": "L129A1 «Полярный охотник»",
  "ny2027-rare-m9-champagne": "M9 «Шампанское»",
  "ny2027-rare-mp443-frost-grach": "MP-443 «Морозный грач»",
  "ny2027-common-m72-cracker": "M72 «Хлопушка»",
  "ny2027-common-at4-garland": "AT4 «Гирлянда»",
};

/** Откуда награда (подпись под названием). */
export const PATCH_MARKET_SOURCE: Record<MarketPatchId, string> = {
  "bp-l15-keech": "Battle Pass · L15",
  "creator-orange-phantom": "Скрытая награда",
  "creator-fruit-strike-ak-v2": "Турнир Fruit Strike · 2 место",
  "creator-svd-faction-lord": "Кейс Сада · 0.01%",
  "creator-gp-drum-berry-lore": "Кейс Сада · 0.01%",
  "creator-rpg7-orchard-harvest": "Кейс Жатва · 0.05%",
  "hw2-knife-hook": "Halloween BP S2 · L5",
  "hw2-ak-pumpkin": "Halloween BP S2 · L20",
  "creator-event-scar-lemon": "Ивент дня · 50 ресов",
  "creator-event-saiga-apple": "Ивент дня · 100 киллов",
  "bd-faction-legion-ak74": "$ · Фракция Легион",
  "bd-faction-orda-m4a1": "$ · Фракция Орда",
  "bd-faction-sbord-scar": "$ · Фракция Сброд",
  "bd-faction-staya-svd": "$ · Фракция Стая",
  "bd-faction-tabor-m4": "$ · Фракция Табор",
  "bd-faction-uley-pkm": "$ · Фракция Улей",
  "creator-immortal-qbz191-orange-volt": "Кейс Жатва · v2 · Immortal 0.5%",
  "creator-immortal-qbz191-pink-slash": "Кейс Жатва · v2 · Immortal 0.5%",
  "creator-immortal-c7a2-maple-neon": "Кейс Жатва · v2 · Rare 2%",
  "creator-immortal-c7a2-aurora-ice": "Кейс Жатва · v2 · Rare 2%",
  "creator-immortal-malyuk-sunflower": "Кейс Жатва · v2 · Rare 2%",
  "creator-immortal-malyuk-hex-tryzub": "Кейс Жатва · v2 · Rare 2%",
  "creator-immortal-ak74m-ember-hex": "Кейс Жатва · v2 · Rare 2%",
  "bp-ny3-immortal-m4-mandarin-watch": "Battle Pass S3 · Immortal",
  "bp-ny3-immortal-ak74-orchard-lights": "Battle Pass S3 · Immortal",
  "bp-ny3-immortal-m9-midnight-toast": "Battle Pass S3 · Immortal",
  "bp-ny3-immortal-knife-north-fang": "Battle Pass S3 · Immortal",
  "ny2027-arcana-m110-aurora": "Новогодний кейс · Arcana · только дроп (купить нельзя)",
  "ny2027-immortal-m4-midnight-crown": "Новогодний кейс · Immortal",
  "ny2027-immortal-m249-snowfall": "Новогодний кейс · Immortal",
  "ny2027-rare-g36-frost": "Новогодний кейс · Интересное",
  "ny2027-rare-l129a1-polar-hunter": "Новогодний кейс · Интересное",
  "ny2027-rare-m9-champagne": "Новогодний кейс · Rare",
  "ny2027-rare-mp443-frost-grach": "Новогодний кейс · Rare",
  "ny2027-common-m72-cracker": "Новогодний кейс · Common",
  "ny2027-common-at4-garland": "Новогодний кейс · Common",
};

/**
 * Цена «купить» (BBC или B$, см. patchDefaultCurrency).
 * BBC-позиции уже ×10 к старым номиналам (2026-12-14).
 * Sell: BBC 10% / BD 80%.
 */
export const PATCH_BUY_PRICES_BBC: Record<MarketPatchId, number> = {
  "bp-l15-keech": 40_000,
  "creator-orange-phantom": 45_000,
  "creator-fruit-strike-ak-v2": 18_000,
  /** Купить недоступно; sell = 10% BBC. */
  "creator-svd-faction-lord": 625_000,
  /** Купить недоступно; sell = 10% BBC. */
  "creator-gp-drum-berry-lore": 500_000,
  /** B$ · без ×10. */
  "creator-rpg7-orchard-harvest": 43_750,
  "hw2-knife-hook": 3_000,
  "hw2-ak-pumpkin": 12_000,
  "creator-event-scar-lemon": 5_000,
  "creator-event-saiga-apple": 5_000,
  "bd-faction-legion-ak74": 10_000,
  "bd-faction-orda-m4a1": 10_000,
  "bd-faction-sbord-scar": 10_000,
  "bd-faction-staya-svd": 10_000,
  "bd-faction-tabor-m4": 10_000,
  "bd-faction-uley-pkm": 10_000,
  /** B$ Immortal Жатва. */
  "creator-immortal-qbz191-orange-volt": 100_000,
  "creator-immortal-qbz191-pink-slash": 100_000,
  "creator-immortal-c7a2-maple-neon": 31_250,
  "creator-immortal-c7a2-aurora-ice": 31_250,
  "creator-immortal-malyuk-sunflower": 31_250,
  "creator-immortal-malyuk-hex-tryzub": 31_250,
  "creator-immortal-ak74m-ember-hex": 31_250,
  /** B$ NY BP S3. */
  "bp-ny3-immortal-m4-mandarin-watch": 25_000,
  "bp-ny3-immortal-ak74-orchard-lights": 25_000,
  "bp-ny3-immortal-m9-midnight-toast": 25_000,
  "bp-ny3-immortal-knife-north-fang": 25_000,
  "ny2027-arcana-m110-aurora": 2_500_000,
  "ny2027-immortal-m4-midnight-crown": 500_000,
  "ny2027-immortal-m249-snowfall": 500_000,
  "ny2027-rare-g36-frost": 50_000,
  "ny2027-rare-l129a1-polar-hunter": 50_000,
  "ny2027-rare-m9-champagne": 100_000,
  "ny2027-rare-mp443-frost-grach": 100_000,
  "ny2027-common-m72-cracker": 10_000,
  "ny2027-common-at4-garland": 10_000,
};

/** Валюта по умолчанию: фракционные нашивки — казна ($). */
export function patchDefaultCurrency(id: MarketPatchId): "BBC" | "BD" {
  if (
    id.startsWith("bd-faction-") ||
    id === "creator-rpg7-orchard-harvest" ||
    id.startsWith("creator-immortal-") ||
    id.startsWith("bp-ny3-immortal-")
  ) {
    return "BD";
  }
  return "BBC";
}

export function patchBuyPriceBbc(id: MarketPatchId): number {
  return PATCH_BUY_PRICES_BBC[id];
}

export function patchSellPriceBbc(id: MarketPatchId): number {
  return Math.round(
    patchBuyPriceBbc(id) * patchSellOfBuy(patchDefaultCurrency(id))
  );
}

export type MarketPatchCard = {
  id: MarketPatchId;
  title: string;
  source: string;
  image: string;
  buy: number;
  sell: number;
  /** Базовая цена купить без дневной акции */
  buyBase: number;
  sellBase?: number;
  /** Сколько копий у текущего игрока */
  mine: number;
  /** Сколько копий всего у всех на площадке */
  total: number;
  owned: boolean;
  /** Дневная акция: скидка / наценка купить / бонус продажи */
  deal: "discount" | "markup" | "sellboost" | null;
  dealDay?: string;
  currency: "BBC" | "BD";
  /** Только продажа — кнопка купить неактивна. */
  buyDisabled?: boolean;
  /** Скидка базы фракции на покупку, %. */
  baseBuyDiscountPct?: number;
  /** Наценка базы фракции на продажу, %. */
  baseSellPremiumPct?: number;
};

export function marketPatchMeta(id: MarketPatchId) {
  const opt = PROFILE_PATCH_OPTIONS.find((o) => o.id === id);
  return {
    id,
    title: PATCH_MARKET_TITLE[id],
    source: PATCH_MARKET_SOURCE[id],
    image: profilePatchUrl(id) || (opt ? `/bp-assets/nick-flat/${opt.file}?v=flat4` : ""),
    buy: patchBuyPriceBbc(id),
    sell: patchSellPriceBbc(id),
    buyBase: patchBuyPriceBbc(id),
  };
}
