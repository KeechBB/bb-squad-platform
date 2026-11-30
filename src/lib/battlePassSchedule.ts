/**
 * Календарь Battle Pass (Москва, UTC+3).
 *
 * S1 «Фруктовый Сад» → 31.10.2026
 * Пауза 3 дня → 01.11–03.11.2026 (заглушка на /battle-pass)
 * Season 2 Halloween → с 04.11.2026 (превью: /battle-pass/halloween-preview, Keech)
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
 * Пауза → New Year Season 3: 14.12.2026 — 10.01.2027.
 * Превью раскладки: /battle-pass/ny-preview (только Keech).
 */
export const BP_S2_END_MS = Date.parse("2026-12-01T00:00:00+03:00");

export const BP_S2_S3_INTERMISSION = {
  startMs: BP_S2_END_MS,
  /** exclusive — в этот момент стартует New Year BP */
  endMs: Date.parse("2026-12-14T00:00:00+03:00"),
  title: "Battle Pass",
  eyebrow: "Сезон завершён",
  headline: "Halloween · итоги",
  body: "Подсчёт Season 2 остановлен. Ниже — финальный топ-10 и превью следующего сезона.",
  waitLabel: "Скоро · Season 3 · Новый год",
  windowLabel: "01.12.2026 — 13.12.2026",
} as const;

export const BP_NY_SCHEDULE = {
  startLabel: "14.12.2026",
  endLabel: "10.01.2027",
  title: "Battle Pass Season 3",
  subtitle: "Новый год · Фруктовый Сад",
  previewArt: "/bp-ny/preview-dawn-orchard-4k.jpg",
} as const;

export function isBattlePassIntermission(now: Date = new Date()): boolean {
  const t = now.getTime();
  return t >= BP_INTERMISSION.startMs && t < BP_INTERMISSION.endMs;
}

export function isBattlePassSeason2Live(now: Date = new Date()): boolean {
  /* Живой /battle-pass остаётся на S2, пока явно не выкатим ny-intermission. */
  return now.getTime() >= BP_INTERMISSION.endMs;
}

/** Пауза после Halloween, до New Year BP (для превью / будущего flip). */
export function isBattlePassS2S3Intermission(now: Date = new Date()): boolean {
  const t = now.getTime();
  return (
    t >= BP_S2_S3_INTERMISSION.startMs && t < BP_S2_S3_INTERMISSION.endMs
  );
}

export function isBattlePassNyLive(now: Date = new Date()): boolean {
  return now.getTime() >= BP_S2_S3_INTERMISSION.endMs;
}
