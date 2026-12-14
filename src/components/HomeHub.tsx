import Link from "next/link";
import { type HomeCwCard } from "@/components/HomeCwAnnounce";
import { HomeEventDay } from "@/components/HomeEventDay";
import { HomeBattlePassNyAnnounce } from "@/components/HomeBattlePassNyAnnounce";
import { HomeFruitGardenOnline } from "@/components/HomeFruitGardenOnline";
import { HomeHubCwDock } from "@/components/HomeHubCwDock";
import { HomeHubTiles } from "@/components/HomeHubTiles";
import { HOME_HUB_SHOW_TILES, type HomeHubTile } from "@/lib/homeHub";
import type { HubTileLayout } from "@/lib/homeHubLayoutShared";
import type { EventDayProgress } from "@/lib/eventDay";
import { isBattlePassNyAnnounceVisible } from "@/lib/battlePassSchedule";

type Props = {
  showCw: boolean;
  cwCards: HomeCwCard[];
  canEditTiles: boolean;
  tileLayout: HubTileLayout;
  tiles: HomeHubTile[];
  eventDay: EventDayProgress;
  eventDayLoggedIn: boolean;
};

const HUB_SNOW = Array.from({ length: 28 }, (_, i) => i);

export function HomeHub({
  showCw,
  cwCards,
  canEditTiles,
  tileLayout,
  tiles,
  eventDay,
  eventDayLoggedIn,
}: Props) {
  return (
    <div className="home-hub" aria-label="Разделы платформы">
      <div className="home-hub-snow" aria-hidden="true">
        {HUB_SNOW.map((i) => (
          <span
            key={i}
            className="home-hub-flake"
            style={{
              left: `${2 + ((i * 17) % 96)}%`,
              animationDelay: `${(i % 11) * 0.35}s`,
              animationDuration: `${5.2 + (i % 6) * 0.85}s`,
              fontSize: `${0.45 + (i % 4) * 0.18}rem`,
              opacity: 0.35 + (i % 5) * 0.1,
            }}
          >
            ❅
          </span>
        ))}
      </div>
      <header className="mobile-hub-heading">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/blackberry.png" alt="" width={64} height={64} />
        <div><p>BLACKBERRY SQUAD</p><h1>Твой игровой штаб</h1><span>Матчи, команда и твой прогресс</span></div>
      </header>
      <HomeHubCwDock
        showCw={showCw}
        cwCards={cwCards}
        canEdit={canEditTiles}
        initialLayout={tileLayout}
      />

      {showCw ? (
        <Link
          href="/lessons"
          className="home-hub-lessons-btn"
          aria-label="График занятий с Кичом"
        >
          <span className="home-hub-lessons-btn-kicker">теория</span>
          <span className="home-hub-lessons-btn-title">
            График занятий с Кичом
          </span>
        </Link>
      ) : null}

      {isBattlePassNyAnnounceVisible() ? (
        <HomeBattlePassNyAnnounce />
      ) : (
        <HomeEventDay progress={eventDay} loggedIn={eventDayLoggedIn} />
      )}

      <HomeFruitGardenOnline />

      <div className="home-hub-poly">
        {HOME_HUB_SHOW_TILES ? (
          <HomeHubTiles
            tiles={tiles}
            initialLayout={tileLayout}
            canEdit={canEditTiles}
          />
        ) : null}
      </div>
    </div>
  );
}
