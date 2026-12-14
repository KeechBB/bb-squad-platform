/**
 * Кейсы + Банк: только ClanMember [BB]. Нашивки/фон/шрифт — всем.
 * Орг. стримеры (не игроки BB) — закрыты. Канон: docs/BB-ORG-STREAMERS.md
 */
import { prisma } from "@/lib/prisma";

export const CASE_ORG_STREAMER_STEAM_IDS = new Set([
  "76561199421997729", // Shmeliys
]);

/** Текст заглушки для вкладок «Кейсы» / «Банк» вне [BB]. */
export const BB_CLAN_MARKET_EXTRAS_STUB =
  "Этот контент доступен только участникам клана BlackBerry";

export async function canAccessBbClanMarketExtras(
  steamId: string | null | undefined
): Promise<boolean> {
  const sid = String(steamId || "").trim();
  if (!sid) return false;
  if (CASE_ORG_STREAMER_STEAM_IDS.has(sid)) return false;
  const row = await prisma.clanMember.findFirst({
    where: {
      user: { steamId: sid },
      clan: { tag: "BB", isExternal: false },
    },
    select: { id: true },
  });
  return Boolean(row);
}
