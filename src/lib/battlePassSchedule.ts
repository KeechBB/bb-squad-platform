/**
 * Календарь Battle Pass (Москва, UTC+3).
 *
 * S1 «Фруктовый Сад» → 31.10.2026
 * Пауза 3 дня → 01.11–03.11.2026 (заглушка на /battle-pass)
 * Season 2 Halloween → 04.11.2026 — 01.12.2026 00:00
 * С 01.12: топ-10 S2 + тизер New Year (14.12.2026 — 10.01.2027)
 * Превью раскладки: /battle-pass/ny-preview (Keech)
 */

export const BP_S1_END_MS = Date.parse("2026-10-31T23:59:59+03:00");

/** S1 закрыт: после 31.10.2026 23:59:59 MSK */
export function isBattlePassS1Ended(now: Date = new Date()): boolean {
  return now.getTime() >= BP_S1_END_MS;
}

/** Включительно по календарю: 1, 2, 3 ноября 2026 */
export const BP_INTERMISSION = {
  startMs: Date.parse("2026-11-01T00:00:00+03:00"),
  /** exclusive — в этот момент уже Season 2 */
  endMs: Date.parse("2026-11-04T00:00:00+03:00"),
  title: "Battle Pass",
  eyebrow: "Между сезонами",
  headline: "Скоро новый Battle Pass",
  body:
    "Текущий сезон завершён. Готовим следующий — подождите совсем чуть-чуть.\nСпасибо за игру и за работу на Фруктовом Саде.",
  waitLabel: "Ждите · Season 2",
  windowLabel: "01.11.2026 — 03.11.2026",
} as const;

export const BP_S2_SCHEDULE = {
  startLabel: "04.11.2026",
  endLabel: "30.11.2026",
  title: "Battle Pass Season 2",
  subtitle: "Halloween · Фруктовый Сад",
} as const;

/**
 * S2 закрыт с 01.12.2026 00:00 MSK.
 * На /battle-pass — финальный топ-10 + тизер New Year BP.
 * New Year Season 3 старт: 14.12.2026 17:00 — 10.01.2027.
 * Превью той же раскладки: /battle-pass/ny-preview (только Keech).
 */
export const BP_S2_END_MS = Date.parse("2026-12-01T00:00:00+03:00");

export const BP_S2_S3_INTERMISSION = {
  startMs: BP_S2_END_MS,
  /** exclusive — старт New Year BP */
  endMs: Date.parse("2026-12-14T17:55:00+03:00"),
  title: "Battle Pass",
  eyebrow: "Сезон завершён",
  headline: "Halloween · итоги",
  body: "Подсчёт Season 2 остановлен. Ниже — превью Season 3 и анонс старта.",
  waitLabel: "Скоро · Season 3 · Новый год",
  windowLabel: "01.12.2026 — 14.12.2026 17:55",
} as const;

export const BP_NY_SCHEDULE = {
  startLabel: "14.12.2026",
  startShort: "14.12",
  startTimeLabel: "17:55 МСК",
  endLabel: "10.01.2027",
  title: "Battle Pass Season 3",
  subtitle: "Новый год · Фруктовый Сад",
  previewArt: "/bp-ny/preview-dawn-orchard-4k.jpg",
} as const;

/** Анонс на главной с утра 14.12 (даже до старта скоринга 17:00). */
export const BP_NY_ANNOUNCE_MS = Date.parse("2026-12-14T00:00:00+03:00");
export const BP_NY_END_MS = Date.parse("2027-01-10T23:59:59+03:00");

export function isBattlePassIntermission(now: Date = new Date()): boolean {
  const t = now.getTime();
  return t >= BP_INTERMISSION.startMs && t < BP_INTERMISSION.endMs;
}

/** Halloween S2 на живом /battle-pass: 04.11.2026 00:00 → 01.12.2026 00:00 MSK. */
export function isBattlePassSeason2Live(now: Date = new Date()): boolean {
  const t = now.getTime();
  return t >= BP_INTERMISSION.endMs && t < BP_S2_END_MS;
}

/**
 * С 01.12.2026 00:00 MSK: финал S2 + тизер NY.
 * Держим до явного старта Season 3 (даже после 14.12, пока S3 не выкатим).
 */
export function isBattlePassS2S3Intermission(now: Date = new Date()): boolean {
  return now.getTime() >= BP_S2_S3_INTERMISSION.startMs;
}

export function isBattlePassNyLive(now: Date = new Date()): boolean {
  return now.getTime() >= BP_S2_S3_INTERMISSION.endMs;
}

/** Season 3 открыт для всех на /battle-pass (скоринг PB1/PB2 + TR1–TR5). */
export function isBattlePassSeason3Open(now: Date = new Date()): boolean {
  return isBattlePassNyLive(now);
}

/** Новогодняя плашка на главной: с 14.12 до конца S3. */
export function isBattlePassNyAnnounceVisible(now: Date = new Date()): boolean {
  const t = now.getTime();
  return t >= BP_NY_ANNOUNCE_MS && t <= BP_NY_END_MS;
}
