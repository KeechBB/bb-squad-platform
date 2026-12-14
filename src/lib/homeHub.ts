/** Home hub rebrand. Set false to restore classic homepage. */
export const HOME_HUB_REBRAND = true;

/**
 * Hub background: `public/home-hub/hub-poly-empty-shell.jpg`
 * NY2026 calm winter fruit-orchard shell (gold hex frame + empty slots).
 * Pre-NY bak: `public/home-hub/_pre-ny2026-bak/`.
 */
export const HOME_HUB_BG_FILE = "/home-hub/hub-poly-empty-shell.jpg";

/** All 9 section tiles on hub. Positions: data/home-hub-tile-layout.json */
export const HOME_HUB_SHOW_TILES = true;

export type HomeHubTile = {
  id: string;
  title: string;
  /** Large readable caption on the tile (yellow). */
  label: string;
  image: string;
  /** Real route or WIP stub. */
  href: string;
  stub?: boolean;
};

/** 3×3 grid: mid-right = marketplace, bottom-right = faction. */
export const HOME_HUB_TILES: HomeHubTile[] = [
  {
    id: "tournaments",
    title: "Турниры",
    label: "ТУРНИРЫ",
    image: "/home-hub/tournaments.png",
    href: "/tournaments",
  },
  {
    id: "public",
    title: "Рейтинг паблика",
    label: "РЕЙТИНГ\nПАБЛИКА",
    image: "/home-hub/public-rating.png",
    href: "/public",
  },
  {
    id: "cw",
    title: "Клановые войны",
    label: "КЛАНОВЫЕ\nВОЙНЫ",
    image: "/home-hub/clan-wars.png",
    href: "/cw",
  },
  {
    id: "training",
    title: "Тренировка BlackBerry",
    label: "ТРЕНИРОВКА",
    image: "/home-hub/training.png",
    href: "/tm",
  },
  {
    id: "battle-pass",
    title: "Battle Pass",
    label: "BATTLE PASS",
    image: "/home-hub/battle-pass.png",
    href: "/battle-pass",
    /** Season 3 live — PB1/PB2 в зачёте; TR1–TR5 feed подключаем отдельно. */
    stub: false,
  },
  {
    id: "marketplace",
    title: "Торговая Площадка",
    label: "ТОРГОВАЯ\nПЛОЩАДКА",
    image: "/home-hub/marketplace.png",
    href: "/marketplace",
    stub: false,
  },
  {
    id: "my-clan",
    title: "Мой клан",
    label: "МОЙ КЛАН",
    image: "/home-hub/my-clan.png",
    /** Fallback; page resolves to /clans/{id} for the viewer's clan. */
    href: "/clans",
  },
  {
    id: "my-team",
    title: "Моя команда",
    label: "МОЯ\nКОМАНДА",
    image: "/home-hub/my-team.png",
    href: "/tournaments?tab=teams&sub=my-team",
  },
  {
    id: "my-faction",
    title: "Моя фракция",
    label: "МОЯ\nФРАКЦИЯ",
    image: "/home-hub/my-faction.png",
    href: "/factions/me",
  },
];

export const HOME_HUB_WIP_TITLES: Record<string, string> = {
  marketplace: "Торговая Площадка",
};

/** Personalize hub tile hrefs for the logged-in viewer. */
export function withViewerHubHrefs(
  tiles: HomeHubTile[],
  opts: {
    clanId: string | null;
    factionSlug?: string | null;
    /** @deprecated площадка открыта всем; флаг оставлен для совместимости. */
    marketplaceLive?: boolean;
  }
): HomeHubTile[] {
  return tiles.map((tile) => {
    if (tile.id === "marketplace") {
      return { ...tile, href: "/marketplace", stub: false };
    }
    if (tile.id === "my-clan") {
      return {
        ...tile,
        href: opts.clanId ? `/clans/${opts.clanId}` : "/clans",
        stub: false,
      };
    }
    if (tile.id === "my-team") {
      return {
        ...tile,
        href: "/tournaments?tab=teams&sub=my-team",
        stub: false,
      };
    }
    if (tile.id === "my-faction") {
      return {
        ...tile,
        href: opts.factionSlug
          ? `/factions/${encodeURIComponent(opts.factionSlug)}`
          : "/factions/me",
        stub: false,
      };
    }
    return tile;
  });
}
