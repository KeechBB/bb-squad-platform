export type HomeSeason = "winter" | "spring" | "summer" | "autumn";

export const HOME_SEASON_LABEL: Record<HomeSeason, string> = {
  winter: "Зима",
  spring: "Весна",
  summer: "Лето",
  autumn: "Осень",
};

/** Moscow calendar month → season. December–February is winter. */
export function homeSeasonForDate(now: Date = new Date()): HomeSeason {
  const month = Number(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Moscow",
      month: "numeric",
    }).format(now)
  );
  if (month === 12 || month <= 2) return "winter";
  if (month <= 5) return "spring";
  if (month <= 8) return "summer";
  return "autumn";
}

export function isHomeSeason(value: string | null | undefined): value is HomeSeason {
  return value === "winter" || value === "spring" || value === "summer" || value === "autumn";
}
