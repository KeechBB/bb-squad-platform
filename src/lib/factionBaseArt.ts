import type { FactionBaseModuleKey } from "@/lib/factionBase";

/** Визуальный ярус арта (площадка / низ / середина / макс). */
export type BaseArtTier = 0 | 1 | 2 | 3;

export function baseArtTier(level: number, maxLevel: number): BaseArtTier {
  const l = Math.max(0, Math.round(level));
  if (l <= 0) return 0;
  if (maxLevel <= 3) {
    if (l <= 1) return 1;
    if (l <= 2) return 2;
    return 3;
  }
  if (maxLevel <= 5) {
    if (l <= 2) return 1;
    if (l <= 4) return 2;
    return 3;
  }
  // 10 уровней (Казна)
  if (l <= 3) return 1;
  if (l <= 7) return 2;
  return 3;
}

export function baseTerrainUrl(): string {
  return "/faction-base/terrain.jpg";
}

export function baseModuleArtUrl(
  key: FactionBaseModuleKey | string,
  tier: BaseArtTier,
): string {
  if (tier <= 0) return "/faction-base/modules/pad-t0.jpg";
  const t = tier === 1 ? "t1" : tier === 2 ? "t2" : "t3";
  return `/faction-base/modules/${key}-${t}.jpg`;
}
