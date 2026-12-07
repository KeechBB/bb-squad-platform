/**
 * Фракция «Бездна» (slug bezdna, legacy nora) — пехотная фракция BlackBerry.
 * Была «Нора»; с 07.12.2026 переименована. Хелперы isSecret* — выключены.
 */
export const SECRET_FACTION_NAME = "Бездна";
export const SECRET_FACTION_SLUG = "bezdna";
/** Legacy slug до переименования. */
export const SECRET_FACTION_SLUG_LEGACY = "nora";
export const SECRET_FACTION_LOGO = "/faction-base/bezdna-logo.png";
export const SECRET_FACTION_BG = "/profile-bgs/bezdna-orchard-portal-grove-5k.jpg";
/** @deprecated Бездна публична */
export const SECRET_FACTION_CLASSIFIED = "Информация засекречена";
/** Исторический сид казны (не доливать). */
export const SECRET_FACTION_SEED_BD = 2_000_000;

/** Секретный режим выключен — Бездна публична. */
export function isSecretFactionSlug(_slug: string | null | undefined): boolean {
  return false;
}

export function isSecretFactionName(_name: string | null | undefined): boolean {
  return false;
}

/** /base ярлык: любой залогиненный. */
export function canAccessSecretFaction(steamId: string | null | undefined): boolean {
  return Boolean(steamId && String(steamId).trim());
}

/** Больше не исключаем из выборок. */
export function excludeSecretFactionWhere<T extends Record<string, unknown>>(
  where: T = {} as T,
): T {
  return where;
}
