/**
 * Steam-first идентичность игрока.
 * Канон: docs/STEAM-IDENTITY-MIGRATION.md (старт 2026-12-03).
 *
 * Личность = Steam ID. Ник — только отображение.
 * Ключ истории: s#<steamId> при валидном Steam; иначе legacy nick-key.
 */
import {
  collisionBySiteNick,
  collisionBySteamId,
  isPlainAngelLabel,
  BB_ANGEL,
  profileHistoryKey as angelAwareHistoryKey,
} from "@/lib/nickCollisions";

const STEAM_RE = /^7656\d{13}$/;

export function isSteamId64(v: string | null | undefined): boolean {
  return STEAM_RE.test(String(v || "").trim());
}

export function normalizeSteamId(
  v: string | null | undefined
): string | null {
  const s = String(v || "").trim();
  return isSteamId64(s) ? s : null;
}

/** Канонический ключ личности для профилей / ledger / кэшей. */
export function steamHistoryKey(steamId: string): string {
  return `s#${String(steamId).trim()}`;
}

/**
 * Ключ истории: Steam first.
 * Angel-коллизии остаются совместимы через nickCollisions (angel#steam),
 * но при явном steamId всегда s#steam (единый путь вперёд).
 */
export function identityHistoryKey(opts: {
  nick?: string | null;
  steamId?: string | null;
}): string {
  const steam = normalizeSteamId(opts.steamId);
  if (steam) return steamHistoryKey(steam);

  const nick = String(opts.nick || "").trim();
  if (isSteamId64(nick)) return steamHistoryKey(nick);

  // Legacy angel helpers (без steam — не угадываем чужого).
  return angelAwareHistoryKey(nick, null);
}

/** Display-ник: коллизии angel по steam/нику, иначе как пришло. */
export function identityDisplayNick(opts: {
  nick?: string | null;
  steamId?: string | null;
}): string {
  const hit =
    collisionBySteamId(opts.steamId) || collisionBySiteNick(opts.nick);
  if (hit) return hit.publicNick || hit.siteNick;
  const n = String(opts.nick || "").trim();
  if (isPlainAngelLabel(n) && !opts.steamId) return BB_ANGEL.publicNick;
  return n;
}

export function legacyNickKey(nick: string | null | undefined): string {
  return String(nick || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "");
}
