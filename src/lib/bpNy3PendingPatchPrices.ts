/**
 * NY Battle Pass S3 · Immortal нашивки.
 * Цены вынесены в bbCoinPatchPrices (площадка). Файл оставлен как якорь id.
 */

export const BP_NY3_PENDING_PATCH_IDS = [
  "bp-ny3-immortal-m4-mandarin-watch",
  "bp-ny3-immortal-ak74-orchard-lights",
  "bp-ny3-immortal-m9-midnight-toast",
  "bp-ny3-immortal-knife-north-fang",
] as const;

export type BpNy3PendingPatchId = (typeof BP_NY3_PENDING_PATCH_IDS)[number];

/** Канон площадки: купить 25 000 B$, продать 80%. */
export const BP_NY3_PENDING_BUY_BD: Record<BpNy3PendingPatchId, number> = {
  "bp-ny3-immortal-m4-mandarin-watch": 25_000,
  "bp-ny3-immortal-ak74-orchard-lights": 25_000,
  "bp-ny3-immortal-m9-midnight-toast": 25_000,
  "bp-ny3-immortal-knife-north-fang": 25_000,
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
