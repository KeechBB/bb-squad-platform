export const LEAGUE_FACTION_NAMES = [
  "Орда",
  "Сброд",
  "Табор",
  "Улей",
  "Стая",
] as const;

export const LEGION_FACTION_NAME = "Легион";

export function isLeagueFactionName(name: string | null | undefined): boolean {
  return Boolean(
    name && (LEAGUE_FACTION_NAMES as readonly string[]).includes(name)
  );
}

export function isLegionFactionName(name: string | null | undefined): boolean {
  return name === LEGION_FACTION_NAME;
}

/** Фракции текущего круга: после пяти разных сыгранных круг начинается заново. */
export function legionCyclePlayed(playedFactionIds: string[]): string[] {
  const cycle: string[] = [];
  const seen = new Set<string>();
  for (const id of playedFactionIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    cycle.push(id);
    if (seen.size >= LEAGUE_FACTION_NAMES.length) {
      seen.clear();
      cycle.length = 0;
    }
  }
  return cycle;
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
  legion: boolean;
  pickFactionId: string | null;
  pickName: string | null;
  sides: {
    id: string;
    name: string;
    color: string;
    inMatch: boolean;
    locked: boolean;
    reason: string;
  }[];
};
