import { getSession } from "@/lib/auth";
import { BattlePassClient } from "@/components/BattlePassClient";
import {
  emptySelfProgress,
} from "@/lib/battlePass";
import { BP_NY_SCHEDULE } from "@/lib/battlePassSchedule";
import { BP_S3_LEVELS, BP_S3_REWARDS } from "@/lib/battlePassSeason3";
import {
  battlePassLeaderboardTop50,
  battlePassStatusNote,
  loadBattlePassState,
  progressForNick,
  withBattlePassNickCosmetics,
} from "@/lib/battlePassData";

export const dynamic = "force-dynamic";

/**
 * Season 3 live: PB1/PB2 скоринг из public rp-ledger.
 * TR1–TR5 — в продукте заявлены; feed в скорер подключаем отдельно.
 */
export default async function BattlePassPage() {
  const session = await getSession();
  const state = await loadBattlePassState().catch(() => null);
  const nick =
    session?.user?.nick ||
    session?.user?.steamName ||
    "Игрок";
  const avatarUrl =
    session?.user?.avatarUrl || session?.user?.steamAvatar || null;

  const registered = Boolean(session?.user?.profileComplete);
  const selfProgress = registered
    ? progressForNick(state, nick, session?.user?.steamId || undefined)
    : emptySelfProgress(nick);

  const boardRaw = battlePassLeaderboardTop50(state);
  const leaderboard = await withBattlePassNickCosmetics(boardRaw);

  const scoringEnabled = Boolean(
    state?.enabled && state.cutoverAfterMatchId
  );

  return (
    <BattlePassClient
      selfNick={nick}
      selfName=""
      selfAvatarUrl={avatarUrl}
      selfProgress={selfProgress}
      leaderboard={leaderboard}
      statusNote={
        scoringEnabled
          ? battlePassStatusNote(state)
          : "Подсчёт запускается — сетка уже живая. Зачёт живой: PB1 и PB2 (≥80% матча)."
      }
      scoringEnabled={scoringEnabled}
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
