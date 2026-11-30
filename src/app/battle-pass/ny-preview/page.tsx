import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSession } from "@/lib/auth";
import { SITE_CREATOR_STEAM_ID } from "@/lib/profileBg";
import { BattlePassNyIntermission } from "@/components/BattlePassNyIntermission";
import {
  battlePassLeaderboardTop10,
  loadBattlePassState,
  withBattlePassNickCosmetics,
} from "@/lib/battlePassData";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * Скрытое превью раскладки /battle-pass на 00:00 01.12.2026:
 * финальный топ-10 Season 2 + тизер New Year BP.
 * Живой /battle-pass не трогаем.
 */
export default async function NyBattlePassPreviewPage() {
  const session = await getSession();
  if (!session?.user?.steamId || session.user.steamId !== SITE_CREATOR_STEAM_ID) {
    notFound();
  }

  const nick = session.user.nick || session.user.steamName || "Keech";
  const state = await loadBattlePassState();
  const top10 = await withBattlePassNickCosmetics(
    battlePassLeaderboardTop10(state)
  );

  return (
    <BattlePassNyIntermission
      selfNick={nick}
      top10={top10}
      previewNote="Скрытое превью · как будет в 00:00 01.12.2026 · только Keech"
    />
  );
}
