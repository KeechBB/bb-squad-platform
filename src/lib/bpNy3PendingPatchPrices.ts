/**
 * NY Battle Pass S3 · Immortal нашивки — цены B$ (черничные доллары) на будущее.
 * НЕ в MARKET_PATCH_ORDER / площадке, пока Alex не одобрит арт.
 * Купить = эти числа; продать = 80% (как PATCH_SELL_OF_BUY).
 */

export const BP_NY3_PENDING_PATCH_IDS = [
  "bp-ny3-immortal-m4-mandarin-watch",
  "bp-ny3-immortal-ak74-orchard-lights",
  "bp-ny3-immortal-m9-midnight-toast",
  "bp-ny3-immortal-knife-north-fang",
] as const;

export type BpNy3PendingPatchId = (typeof BP_NY3_PENDING_PATCH_IDS)[number];

/** Цена «купить» в B$ (черничные доллары). Immortal-класс, выше обычных NY Immortal 50k. */
export const BP_NY3_PENDING_BUY_BD: Record<BpNy3PendingPatchId, number> = {
  "bp-ny3-immortal-m4-mandarin-watch": 65_000,
  "bp-ny3-immortal-ak74-orchard-lights": 65_000,
  "bp-ny3-immortal-m9-midnight-toast": 55_000,
  "bp-ny3-immortal-knife-north-fang": 75_000,
};

export const BP_NY3_PENDING_TITLE: Record<BpNy3PendingPatchId, string> = {
  "bp-ny3-immortal-m4-mandarin-watch": "M4 «Мандариновый караул»",
  "bp-ny3-immortal-ak74-orchard-lights": "АК-74М «Гирлянда двора»",
  "bp-ny3-immortal-m9-midnight-toast": "M9 «Тост полночи»",
  "bp-ny3-immortal-knife-north-fang": "Нож «Северный клык»",
};

export function bpNy3PendingSellBd(id: BpNy3PendingPatchId): number {
  return Math.round(BP_NY3_PENDING_BUY_BD[id] * 0.8);
}
