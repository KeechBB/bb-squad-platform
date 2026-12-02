/**
 * Окно блокировки кейсов по МСК: вечерняя тренировка.
 * С 21:30 включительно до 01:00 исключительно — кейсы закрыты.
 * Исключения (могут крутить в окне): CASES_TRAINING_LOCK_BYPASS_STEAMS.
 */

export const CASES_TRAINING_LOCK_MSG = "Хорош крутить, иди на тренировку!";

/** Кому можно крутить кейсы в 21:30–01:00 МСК. */
export const CASES_TRAINING_LOCK_BYPASS_STEAMS = new Set<string>([
  "76561198160341804", // iKEppA
]);

export function canBypassCasesTrainingLock(
  steamId?: string | null
): boolean {
  const sid = String(steamId || "").trim();
  return Boolean(sid && CASES_TRAINING_LOCK_BYPASS_STEAMS.has(sid));
}

/** Минуты от полуночи МСК. */
export function mskMinutesOfDay(d = new Date()): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Moscow",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    hourCycle: "h23",
  }).formatToParts(d);
  const hour = Number(parts.find((p) => p.type === "hour")?.value || 0);
  const minute = Number(parts.find((p) => p.type === "minute")?.value || 0);
  return hour * 60 + minute;
}

/**
 * 21:30–01:00 МСК — кейсы не работают.
 * Если передан steamId из bypass — всегда открыто.
 */
export function isCasesClosedForTraining(
  d = new Date(),
  steamId?: string | null
): boolean {
  if (canBypassCasesTrainingLock(steamId)) return false;
  const m = mskMinutesOfDay(d);
  return m >= 21 * 60 + 30 || m < 1 * 60;
}
