import { getSession } from "@/lib/auth";
import { BattlePassClient } from "@/components/BattlePassClient";
import { BattlePassPreparing } from "@/components/BattlePassPreparing";
import { emptySelfProgress } from "@/lib/battlePass";
import { BP_NY_SCHEDULE } from "@/lib/battlePassSchedule";
import { BP_S3_LEVELS, BP_S3_REWARDS } from "@/lib/battlePassSeason3";
import { SITE_CREATOR_STEAM_ID } from "@/lib/profileBg";

export const dynamic = "force-dynamic";

/**
 * Season 3 WIP:
 * — всем «Готовимся»
 * — Keech видит превью трека/наград (скоринг выключен)
 * Открытие для всех — по команде Alex.
 */
export default async function BattlePassPage() {
  const session = await getSession();
  const isKeech =
    Boolean(session?.user?.steamId) &&
    session!.user!.steamId === SITE_CREATOR_STEAM_ID;

  if (!isKeech) {
    return <BattlePassPreparing />;
  }

  const nick = session?.user?.nick || session?.user?.steamName || "Keech";
  const avatarUrl =
    session?.user?.avatarUrl || session?.user?.steamAvatar || null;

  return (
    <BattlePassClient
      selfNick={nick}
      selfName=""
      selfAvatarUrl={avatarUrl}
      selfProgress={emptySelfProgress(nick)}
      leaderboard={[]}
      statusNote="Превью Season 3 · скоринг XP (PB1/PB2/TR1–5) к открытию · для всех пока «Готовимся»"
      scoringEnabled={false}
      layout="season2"
      seasonSkin="ny3"
      seasonOverride={{
        title: BP_NY_SCHEDULE.title,
        subtitle: BP_NY_SCHEDULE.subtitle,
        startLabel: BP_NY_SCHEDULE.startLabel,
        endLabel: BP_NY_SCHEDULE.endLabel,
      }}
      levelsOverride={BP_S3_LEVELS}
      rewardsOverride={BP_S3_REWARDS}
    />
  );
}
