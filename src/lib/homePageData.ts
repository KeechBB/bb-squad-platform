import { snapshotOrBuild } from "@/lib/diskSnapshot";
import { buildCalendarMatches } from "@/lib/kvForecast";
import {
  buildHomeTrainPwrBoard,
  emptyHomeTrainPwrBoard,
  type HomeTrainPwrBoard,
} from "@/lib/homeTrainPwr";
import { buildHomeTierBoard, emptyHomeTierBoard } from "@/lib/homeTierBoard";
import { buildPublicRpLeaderboard } from "@/lib/publicRp";
import type { NickPatchPublicRow } from "@/lib/nickPatchesCache";

export type HomePublicTopRow = {
  nick: string;
  rp: number;
  rankLabel: string;
  rankKey: string;
  nickPatch?: string | null;
  nickStyle?: string | null;
};

type HomeDashboardCached = {
  previews: Awaited<ReturnType<typeof buildCalendarMatches>>["previews"];
  pwrBoard: HomeTrainPwrBoard;
  tierBoard: Awaited<ReturnType<typeof buildHomeTierBoard>>;
  publicTop: HomePublicTopRow[];
};

function nickKey(nick: string | null | undefined): string {
  return String(nick || "")
    .trim()
    .toLowerCase();
}

function applyLiveNickCosmetics<T extends { nick: string; nickPatch?: string | null; nickStyle?: string | null }>(
  rows: T[],
  cosmetics: Map<string, NickPatchPublicRow>
): T[] {
  if (!cosmetics.size) return rows;
  return rows.map((r) => {
    const cos = cosmetics.get(nickKey(r.nick));
    if (!cos) return { ...r, nickPatch: null, nickStyle: null };
    return {
      ...r,
      nickPatch: cos.patchId || null,
      nickStyle: cos.styleId || null,
    };
  });
}

/** Тяжёлые блоки главной. Файл общий для всех воркеров; стили ника подмешиваем отдельно. */
async function buildHomeDashboard(): Promise<HomeDashboardCached> {
    const [previews, pwrBoard, tierBoard, publicTop] = await Promise.all([
      buildCalendarMatches()
        .then((d) => d.previews)
        .catch(
          () =>
            [] as Awaited<
              ReturnType<typeof buildCalendarMatches>
            >["previews"]
        ),
      // Slim train ladder only (~0.2MB) — was stubbed empty; cron warms /api/home-train-pwr.
      buildHomeTrainPwrBoard().catch(() => emptyHomeTrainPwrBoard()),
      buildHomeTierBoard().catch(() => emptyHomeTierBoard()),
      livePublicTop(),
    ]);
    return { previews, pwrBoard, tierBoard, publicTop };
}

async function livePublicTop(): Promise<HomePublicTopRow[]> {
  try {
    const { loadPublicRpTopFromDb } = await import("@/lib/rpDbRead");
    const rows = await loadPublicRpTopFromDb(10);
    if (rows.length) {
      return rows.map((r) => ({
        nick: r.nick,
        rp: r.rp,
        rankLabel: r.predatorPlace
          ? `PREDATOR #${r.predatorPlace}`
          : r.rankLabel,
        rankKey: r.predatorPlace ? "predator" : r.rankKey,
        nickPatch: null,
        nickStyle: null,
      }));
    }
  } catch {
    /* fall through */
  }
  try {
    // Light DB board only — never JSON.parse the full slim ladder on home.
    const board = await buildPublicRpLeaderboard();
    if (board.available && board.rows.length) {
      return board.rows.slice(0, 10).map((r) => ({
        nick: r.nick,
        rp: r.rp,
        rankLabel: r.rankLabel,
        rankKey: r.rankKey,
        nickPatch: null,
        nickStyle: null,
      }));
    }
  } catch {
    /* fall through */
  }
  return [];
}

export async function getHomeDashboardData(): Promise<HomeDashboardCached> {
  const data = await snapshotOrBuild(
    "home-dashboard.json",
    90_000,
    buildHomeDashboard
  );
  const publicTop =
    data.publicTop.length > 0 ? data.publicTop : await livePublicTop();
  // Heal empty stub snapshots left from the intentional-empty era.
  const pwrBoard =
    data.pwrBoard.top10.length > 0
      ? data.pwrBoard
      : await buildHomeTrainPwrBoard().catch(() => data.pwrBoard);
  try {
    const { loadNickPatchByNick } = await import("@/lib/nickPatchesCache");
    const cosmetics = await loadNickPatchByNick();
    const next = {
      ...data,
      publicTop: applyLiveNickCosmetics(publicTop, cosmetics),
      pwrBoard: {
        ...pwrBoard,
        top10: applyLiveNickCosmetics(pwrBoard.top10, cosmetics),
      },
    };
    const nicks = [
      ...next.pwrBoard.top10.map((r) => r.nick),
      ...next.publicTop.map((r) => r.nick),
    ];
    void import("@/lib/profileViewSnapshot").then((m) =>
      m.kickProfileWarm(nicks)
    );
    return next;
  } catch {
    return { ...data, publicTop };
  }
}
