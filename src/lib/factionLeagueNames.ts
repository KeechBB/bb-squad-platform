export const LEAGUE_FACTION_NAMES = [
  "Орда",
  "Сброд",
  "Табор",
  "Улей",
  "Стая",
] as const;

export function isLeagueFactionName(name: string | null | undefined): boolean {
  return Boolean(
    name && (LEAGUE_FACTION_NAMES as readonly string[]).includes(name)
  );
}

export type HomeLeagueCard = {
  id: string;
  factionName: string;
  dayLabel: string;
  timeLabel: string;
  homeName: string;
  awayName: string;
  homeColor: string;
  awayColor: string;
  serverLabel: string;
  mapLabel: string;
  mapReady: boolean;
  going: boolean | null;
  canRsvp: boolean;
  homeReady: string[];
  awayReady: string[];
  homeGoing: number;
  awayGoing: number;
};
