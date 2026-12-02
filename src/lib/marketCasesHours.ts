/**
 * Окно блокировки кейсов по МСК: вечерняя тренировка.
 * С 21:30 включительно до 01:00 исключительно — кейсы закрыты.
 */

export const CASES_TRAINING_LOCK_MSG = "Хорош крутить, иди на тренировку!";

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

/** 21:30–01:00 МСК — кейсы не работают. */
export function isCasesClosedForTraining(d = new Date()): boolean {
  const m = mskMinutesOfDay(d);
  return m >= 21 * 60 + 30 || m < 1 * 60;
}
