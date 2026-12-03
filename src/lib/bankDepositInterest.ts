/**
 * Чистая математика вкладов (без prisma) — сервер и UI.
 *
 * Неделя: ratePct — % за весь срок (7 дн.).
 * Месяц / Сезон: ratePct — % за месяц (30 дн.); за срок = rate × (days/30).
 * Начисление линейно по дням; выплата игроку — ежедневно (тик банка).
 */

export type DepositRateBasis = "term" | "month";

export function depositRateBasis(presetKey: string): DepositRateBasis {
  return presetKey === "week" ? "term" : "month";
}

export function depositRateBasisLabel(presetKey: string): string {
  return depositRateBasis(presetKey) === "term" ? "за срок" : "/мес";
}

/** Полный % к телу за весь срок вклада (целое). */
export function totalTermInterest(opts: {
  principal: number;
  ratePct: number;
  days: number;
  presetKey: string;
}): number {
  const principal = Math.max(0, Math.trunc(opts.principal));
  const days = Math.max(1, Math.trunc(opts.days));
  const rate = Math.max(0, Number(opts.ratePct) || 0);
  if (principal < 1 || rate <= 0) return 0;
  const basis = depositRateBasis(opts.presetKey);
  if (basis === "term") {
    return Math.floor((principal * rate) / 100);
  }
  // Месячная ставка: за 30 дн. = rate%; за N дн. пропорционально.
  return Math.floor((principal * rate * days) / (100 * 30));
}

/** Сколько % уже «заработано» линейно по дням срока (ещё не обязательно выплачено). */
export function accruedInterest(opts: {
  principal: number;
  ratePct: number;
  days: number;
  elapsedDays: number;
  presetKey: string;
}): number {
  const days = Math.max(1, Math.trunc(opts.days));
  const elapsed = Math.max(0, Math.min(days, Math.trunc(opts.elapsedDays)));
  const total = totalTermInterest(opts);
  if (elapsed <= 0 || total < 1) return 0;
  if (elapsed >= days) return total;
  return Math.floor((total * elapsed) / days);
}

export function dailyInterestApprox(opts: {
  principal: number;
  ratePct: number;
  days: number;
  presetKey: string;
}): number {
  const days = Math.max(1, Math.trunc(opts.days));
  return Math.floor(totalTermInterest(opts) / days);
}
