import { ProfileKvMatchHistory } from "@/components/ProfileKvStats";
import { ProfileStatsTabs } from "@/components/ProfileStatsTabs";
import { ProfileMatchHistoryTabs } from "@/components/ProfileMatchHistoryTabs";
import { readStoredProfileView } from "@/lib/profileViewSnapshot";
import type {
  PlayerProfileHistories,
  PlayerProfileStats,
} from "@/lib/playerProfileHeavy";

type Props = {
  nick: string;
  /** Куда класть вкладки статы: внутри account или отдельно */
  mode?: "full" | "stats-only" | "histories-only";
  defaultHistTab?: "train" | "public";
};

export async function ProfileHeavySection({
  nick,
  mode = "full",
  defaultHistTab = "train",
}: Props) {
  const view = await readStoredProfileView(nick, { live: false });
  const statsView = (view.stats || {}) as PlayerProfileStats;
  const histView = (view.histories || {}) as PlayerProfileHistories;

  const stats = (
    <ProfileStatsTabs
      kvStats={statsView.kvStats}
      kvError={statsView.kvError}
      trainStats={statsView.trainCombat}
      publicStats={statsView.publicCombat}
    />
  );

  const histories = (
    <>
      <div className="profile-area-kv-hist">
        <ProfileKvMatchHistory
          matchHistory={histView.cwHistory || []}
          historyTotal={histView.cwTotal}
          highlightNick={nick}
        />
      </div>
      <div className="profile-area-train-hist">
        <ProfileMatchHistoryTabs
          trainHistory={histView.trainHistory || []}
          publicHistory={histView.publicHistory || []}
          trainTotal={histView.trainTotal}
          publicTotal={histView.publicTotal}
          highlightNick={nick}
          defaultTab={defaultHistTab}
        />
      </div>
    </>
  );

  if (mode === "stats-only") return stats;
  if (mode === "histories-only") return histories;
  return (
    <>
      {stats}
      {histories}
    </>
  );
}

export function ProfileHeavyFallback({ label }: { label?: string }) {
  return (
    <div className="card" style={{ padding: 16 }}>
      <p className="muted" style={{ margin: 0 }}>
        {label || "Загрузка статистики…"}
      </p>
    </div>
  );
}
