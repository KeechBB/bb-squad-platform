/**
 * Скрытая тестовая фракция «Нора» — только для Keech (SUPER_ADMIN).
 * Не в СРИ / гонке / публичных списках; для остальных — модалка «Информация засекречена».
 */
import { isBuiltinSuperAdmin } from "@/lib/admin";

export const SECRET_FACTION_NAME = "Нора";
export const SECRET_FACTION_SLUG = "nora";
export const SECRET_FACTION_LOGO = "/faction-base/nora-logo.jpg";
export const SECRET_FACTION_BG = "/profile-bgs/bd-faction-nora-bg.jpg";
export const SECRET_FACTION_CLASSIFIED = "Информация засекречена";
/** Стартовая казна только при создании. Не доливать при ensure. */
export const SECRET_FACTION_SEED_BD = 2_000_000;

export function isSecretFactionSlug(slug: string | null | undefined): boolean {
  return String(slug || "").trim().toLowerCase() === SECRET_FACTION_SLUG;
}

export function isSecretFactionName(name: string | null | undefined): boolean {
  return String(name || "").trim() === SECRET_FACTION_NAME;
}

export function canAccessSecretFaction(steamId: string | null | undefined): boolean {
  return isBuiltinSuperAdmin(steamId);
}

/** Prisma where: исключить скрытую фракцию из любых публичных выборок. */
export function excludeSecretFactionWhere<T extends Record<string, unknown>>(
  where: T = {} as T,
): T & { slug?: { not: string } } {
  return {
    ...where,
    slug: { not: SECRET_FACTION_SLUG },
  };
}
