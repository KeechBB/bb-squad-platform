/**
 * Редкость нашивок (кейсы / рейтинг).
 * Канон: Интересное = Uncommon (NY G3 / L129).
 */

export type PatchRarity =
  | "arcana"
  | "immortal"
  | "rare"
  | "excellent"
  | "interesting"
  | "common";

export const PATCH_RARITY_LABEL: Record<PatchRarity, string> = {
  arcana: "Arcana",
  immortal: "Immortal",
  rare: "Rare",
  excellent: "Отличное",
  interesting: "Интересное",
  common: "Common",
};

/** Arcana — ультра-редкий тир (Новый год 2027 · 0.08%, без гаранта). */
const ARCANA = new Set(["ny2027-arcana-m110-aurora"]);

/** Immortal — ультра из кейса (СВД / РГ-6) + QBZ из Жатвы v2 + NY M4/M249. */
const IMMORTAL = new Set([
  "creator-svd-faction-lord",
  "creator-gp-drum-berry-lore",
  "creator-immortal-qbz191-orange-volt",
  "creator-immortal-qbz191-pink-slash",
  "bp-ny3-immortal-m4-mandarin-watch",
  "bp-ny3-immortal-ak74-orchard-lights",
  "bp-ny3-immortal-m9-midnight-toast",
  "bp-ny3-immortal-knife-north-fang",
  "ny2027-immortal-m4-midnight-crown",
  "ny2027-immortal-m249-snowfall",
]);

/** Rare — скрытый протокол, BP L15, турнир, РПГ + дроп Жатвы v2 (не QBZ) + NY пистолеты. */
const RARE = new Set([
  "creator-orange-phantom",
  "bp-l15-keech",
  "creator-fruit-strike-ak-v2",
  "creator-rpg7-orchard-harvest",
  "creator-immortal-c7a2-maple-neon",
  "creator-immortal-c7a2-aurora-ice",
  "creator-immortal-malyuk-sunflower",
  "creator-immortal-malyuk-hex-tryzub",
  "creator-immortal-ak74m-ember-hex",
  "ny2027-rare-m9-champagne",
  "ny2027-rare-mp443-frost-grach",
]);

/** Отличное — фракционные B$. */
const EXCELLENT = new Set([
  "bd-faction-legion-ak74",
  "bd-faction-orda-m4a1",
  "bd-faction-sbord-scar",
  "bd-faction-staya-svd",
  "bd-faction-tabor-m4",
  "bd-faction-uley-pkm",
]);

/** Интересное (= Uncommon) — ивент/сезон + NY G3 / L129A1. */
const INTERESTING = new Set([
  "hw2-ak-pumpkin",
  "hw2-knife-hook",
  "ny2027-rare-g36-frost",
  "ny2027-rare-l129a1-polar-hunter",
]);

/** Common — ивент дня + NY трубы. */
const COMMON = new Set([
  "creator-event-scar-lemon",
  "creator-event-saiga-apple",
  "ny2027-common-m72-cracker",
  "ny2027-common-at4-garland",
]);

export function patchRarity(id: string | null | undefined): PatchRarity | null {
  if (!id) return null;
  if (ARCANA.has(id)) return "arcana";
  if (IMMORTAL.has(id)) return "immortal";
  if (RARE.has(id)) return "rare";
  if (EXCELLENT.has(id)) return "excellent";
  if (INTERESTING.has(id)) return "interesting";
  if (COMMON.has(id)) return "common";
  return null;
}

export function patchRarityLabel(id: string | null | undefined): string | null {
  const r = patchRarity(id);
  return r ? PATCH_RARITY_LABEL[r] : null;
}

export function patchRarityClass(id: string | null | undefined): string {
  const r = patchRarity(id);
  if (!r) return "";
  return `is-${r}`;
}
