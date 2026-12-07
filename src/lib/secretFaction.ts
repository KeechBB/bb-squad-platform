/**
 * Фракция «Нора» (slug nora) — обычная пехотная фракция BlackBerry.
 * Раньше была скрытым полигоном Keech; с 07.12.2026 — в гонке / СРИ / аукционе / балансах.
 * Хелперы isSecret* оставлены для совместимости импортов и всегда «выключены».
 */
export const SECRET_FACTION_NAME = "Нора";
export const SECRET_FACTION_SLUG = "nora";
export const SECRET_FACTION_LOGO = "/faction-base/nora-logo.jpg";
export const SECRET_FACTION_BG = "/profile-bgs/nora-orchard-fresco-4k.jpg";
/** @deprecated Нора больше не засекречена */
export const SECRET_FACTION_CLASSIFIED = "Информация засекречена";
/** Исторический сид казны (не доливать). */
export const SECRET_FACTION_SEED_BD = 2_000_000;

/** Секретный режим выключен — Нора публична. */
export function isSecretFactionSlug(_slug: string | null | undefined): boolean {
  return false;
}

export function isSecretFactionName(_name: string | null | undefined): boolean {
  return false;
}

/** /base ярлык: любой залогиненный (Нора больше не секрет). */
export function canAccessSecretFaction(steamId: string | null | undefined): boolean {
  return Boolean(steamId && String(steamId).trim());
}

/** Больше не исключаем Нору из выборок. */
export function excludeSecretFactionWhere<T extends Record<string, unknown>>(
  where: T = {} as T,
): T {
  return where;
}
