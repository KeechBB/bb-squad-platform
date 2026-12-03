import type { FactionBaseModuleKey } from "@/lib/factionBase";

/** Визуальный ярус (пусто / низ / середина / макс). */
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
  if (l <= 3) return 1;
  if (l <= 7) return 2;
  return 3;
}

/** Подписи отсеков казармы (ключ модуля → угол в разрезе). */
export function baseBayLabel(key: FactionBaseModuleKey | string): string {
  switch (key) {
    case "farm":
      return "Спальня";
    case "wire":
      return "Узел связи";
    case "stash":
      return "Оружейка";
    case "vault":
      return "Касса";
    case "hq":
      return "Штаб";
    case "buy":
      return "Приёмка";
    case "sell":
      return "Отгрузка";
    default:
      return String(key);
  }
}
