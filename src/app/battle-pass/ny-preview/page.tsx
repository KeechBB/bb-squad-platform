import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSession } from "@/lib/auth";
import { SITE_CREATOR_STEAM_ID } from "@/lib/profileBg";
import { BattlePassNyIntermission } from "@/components/BattlePassNyIntermission";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * Скрытое превью раскладки /battle-pass:
 * арт Season 3 + нижний анонс (без топа S2).
 */
export default async function NyBattlePassPreviewPage() {
  const session = await getSession();
  if (!session?.user?.steamId || session.user.steamId !== SITE_CREATOR_STEAM_ID) {
    notFound();
  }

  return (
    <BattlePassNyIntermission previewNote="Скрытое превью Season 3 · только Keech" />
  );
}
