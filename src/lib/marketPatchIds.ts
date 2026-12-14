/**
 * Id нашивок в каталоге торговой площадки.
 * Владение = только unlockedNickPatches; продажа снимает id.
 */
export const MARKET_PATCH_ORDER = [
  "bp-l15-keech",
  "creator-orange-phantom",
  "creator-fruit-strike-ak-v2",
  "creator-svd-faction-lord",
  "creator-gp-drum-berry-lore",
  "creator-rpg7-orchard-harvest",
  "hw2-knife-hook",
  "hw2-ak-pumpkin",
  "creator-event-scar-lemon",
  "creator-event-saiga-apple",
  "bd-faction-legion-ak74",
  "bd-faction-orda-m4a1",
  "bd-faction-sbord-scar",
  "bd-faction-staya-svd",
  "bd-faction-tabor-m4",
  "bd-faction-uley-pkm",
  "creator-immortal-qbz191-orange-volt",
  "creator-immortal-qbz191-pink-slash",
  "creator-immortal-c7a2-maple-neon",
  "creator-immortal-c7a2-aurora-ice",
  "creator-immortal-malyuk-sunflower",
  "creator-immortal-malyuk-hex-tryzub",
  "creator-immortal-ak74m-ember-hex",
  // NY Battle Pass S3 · Immortal (одобрено Alex)
  "bp-ny3-immortal-m4-mandarin-watch",
  "bp-ny3-immortal-ak74-orchard-lights",
  "bp-ny3-immortal-m9-midnight-toast",
  "bp-ny3-immortal-knife-north-fang",
  // Новый год 2027 · Новогодний кейс
  "ny2027-arcana-m110-aurora",
  "ny2027-immortal-m4-midnight-crown",
  "ny2027-immortal-m249-snowfall",
  "ny2027-rare-g36-frost",
  "ny2027-rare-l129a1-polar-hunter",
  "ny2027-rare-m9-champagne",
  "ny2027-rare-mp443-frost-grach",
  "ny2027-common-m72-cracker",
  "ny2027-common-at4-garland",
] as const;

export const NY2027_PATCH_IDS = [
  "ny2027-arcana-m110-aurora",
  "ny2027-immortal-m4-midnight-crown",
  "ny2027-immortal-m249-snowfall",
  "ny2027-rare-g36-frost",
  "ny2027-rare-l129a1-polar-hunter",
  "ny2027-rare-m9-champagne",
  "ny2027-rare-mp443-frost-grach",
  "ny2027-common-m72-cracker",
  "ny2027-common-at4-garland",
] as const;

export type MarketPatchId = (typeof MARKET_PATCH_ORDER)[number];

export const MARKET_PATCH_IDS = new Set<string>(MARKET_PATCH_ORDER);

/** Только продажа в центробанк: купить недоступно (дроп из кейсов). */
export const MARKET_SELL_ONLY_PATCH_IDS = new Set<string>([
  "creator-svd-faction-lord",
  "creator-gp-drum-berry-lore",
  "creator-rpg7-orchard-harvest",
  "creator-immortal-qbz191-orange-volt",
  "creator-immortal-qbz191-pink-slash",
  "creator-immortal-c7a2-maple-neon",
  "creator-immortal-c7a2-aurora-ice",
  "creator-immortal-malyuk-sunflower",
  "creator-immortal-malyuk-hex-tryzub",
  "creator-immortal-ak74m-ember-hex",
  /** Arcana NY: только кейс → продать; купить с площадки нельзя. */
  "ny2027-arcana-m110-aurora",
]);

export function isMarketPatchId(id: string): id is MarketPatchId {
  return MARKET_PATCH_IDS.has(id);
}

export function isMarketSellOnlyPatch(id: string): boolean {
  return MARKET_SELL_ONLY_PATCH_IDS.has(id);
}
