/**
 * Платные бусты одного прокрута. Цена кнопки — вместо обычной цены кейса.
 * Прибавка в процентных пунктах к выбранной группе, остальное сжимается.
 * Джекпот красной кнопкой НЕ трогаем — всегда фиксированный CASE_JACKPOT_CHANCE_PCT.
 * ALL IN (только Новогодний кейс): весь BBC + весь личный $ · джекпот = CASE_ALLIN_JACKPOT_PCT.
 */
export type CaseBoostKind = "red" | "allin";

/** Красная кнопка: Rare (РПГ) +2.5 п.п. каждому. */
export const CASE_RED_RARE_ADD = 2.5;
/** Красная кнопка: Immortal +1.5 п.п. каждому. */
export const CASE_RED_IMMORTAL_ADD = 1.5;

/** ALL IN: суммарный шанс джекпота (%). Только bbc-ny2027. */
export const CASE_ALLIN_JACKPOT_PCT = 5;
/** ALL IN: минимум BBC на балансе. */
export const CASE_ALLIN_MIN_BBC = 1_000_000;
/** ALL IN: минимум личного черничного $ на балансе. */
export const CASE_ALLIN_MIN_BD = 200_000;

export function caseAllowsAllIn(caseId: string): boolean {
  return caseId === "bbc-ny2027";
}

/** @deprecated джекпот больше не бустится красной. */
export const CASE_RED_JACKPOT_ADD_BBC = 0;
/** @deprecated джекпот больше не бустится красной. */
export const CASE_RED_JACKPOT_ADD = 0;

export function caseRedJackpotAdd(_caseId: string): number {
  void _caseId;
  return 0;
}

export const CASE_IMMORTAL_BOOST_ADD_PCT = CASE_RED_IMMORTAL_ADD;

/** Длительность анимации рулетки — синхрон с UI и серверным confirm. */
export const CASE_SPIN_MS = 11_000;

/** Фиксированный шанс джекпота (%). Красная кнопка его не меняет. */
export const CASE_JACKPOT_CHANCE_PCT = 0.002;

export type BoostPricedCaseId =
  | "bbc-urozhay"
  | "bbc-ny2027"
  | "faction-sad"
  | "faction-sad-v2";

export const CASE_BOOST_KIND_PRICE: Record<
  "red",
  Record<BoostPricedCaseId, number>
> = {
  red: {
    "bbc-urozhay": 15_000,
    "bbc-ny2027": 25_000,
    "faction-sad": 20_000,
    "faction-sad-v2": 20_000,
  },
};

/** @deprecated цена красной кнопки. */
export const CASE_BOOST_PRICE = CASE_BOOST_KIND_PRICE.red;

export function caseBoostPrice(caseId: string): number | null {
  if (
    caseId === "bbc-urozhay" ||
    caseId === "bbc-ny2027" ||
    caseId === "faction-sad" ||
    caseId === "faction-sad-v2"
  ) {
    return CASE_BOOST_PRICE[caseId as BoostPricedCaseId];
  }
  return null;
}

export function caseBoostKindPrice(
  kind: CaseBoostKind,
  caseId: BoostPricedCaseId
): number {
  if (kind === "allin") {
    throw new Error("allin price is dynamic (full wallet)");
  }
  return CASE_BOOST_KIND_PRICE.red[caseId];
}

type ChanceRow = { itemId: string | null; chancePct: number };

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export type ChanceBoostGroup = {
  ids: ReadonlySet<string>;
  addPct: number;
  /** true: +addPct каждому предмету. Иначе +addPct к сумме группы. */
  perItem?: boolean;
};

/**
 * Буст группы. perItem прибавляет пункты каждому предмету отдельно.
 * Иначе прибавка одна на всю группу и делится пропорционально.
 * Пустая группа пропускается. Остальные исходы сжимаются, сумма остаётся 100.
 */
export function applyGroupBoost<T extends ChanceRow>(
  entries: T[],
  groups: ChanceBoostGroup[]
): T[] {
  const groupIndex = (e: ChanceRow): number => {
    if (!e.itemId) return -1;
    for (let i = 0; i < groups.length; i++) {
      if (groups[i].addPct > 0 && groups[i].ids.has(e.itemId)) return i;
    }
    return -1;
  };

  const buckets: T[][] = groups.map(() => []);
  const rest: T[] = [];
  for (const e of entries) {
    const idx = groupIndex(e);
    if (idx >= 0) buckets[idx].push(e);
    else rest.push(e);
  }

  const active = groups
    .map((g, i) => ({
      addPct: g.addPct,
      perItem: g.perItem === true,
      items: buckets[i],
      sum: buckets[i].reduce((a, e) => a + e.chancePct, 0),
    }))
    .filter((g) => g.items.length > 0 && g.sum > 0 && g.addPct > 0);

  if (!active.length || !rest.length) {
    return entries.map((e) => ({ ...e }));
  }

  const restSum = rest.reduce((a, e) => a + e.chancePct, 0);
  const total = entries.reduce((a, e) => a + e.chancePct, 0) || 100;
  const addedOf = (g: (typeof active)[number]) =>
    g.perItem ? g.addPct * g.items.length : g.addPct;
  let addSum = active.reduce((a, g) => a + addedOf(g), 0);
  const maxAdd = Math.max(0, restSum - 0.5);
  if (addSum > maxAdd && addSum > 0) {
    const scale = maxAdd / addSum;
    for (const g of active) g.addPct *= scale;
    addSum = active.reduce((a, g) => a + addedOf(g), 0);
  }

  const targetRest = total - active.reduce((a, g) => a + g.sum + addedOf(g), 0);
  const scaled: T[] = [];
  for (const g of active) {
    if (g.perItem) {
      for (const e of g.items) {
        scaled.push({ ...e, chancePct: round2(e.chancePct + g.addPct) });
      }
      continue;
    }
    const target = g.sum + g.addPct;
    for (const e of g.items) {
      scaled.push({
        ...e,
        chancePct: round2(e.chancePct * (target / g.sum)),
      });
    }
  }
  for (const e of rest) {
    scaled.push({
      ...e,
      chancePct: round2(
        restSum > 0 ? e.chancePct * (targetRest / restSum) : e.chancePct
      ),
    });
  }

  const sum = scaled.reduce((a, e) => a + e.chancePct, 0);
  const pad = scaled
    .filter((e) => groupIndex(e) < 0)
    .sort((a, b) => b.chancePct - a.chancePct)[0];
  if (pad) {
    pad.chancePct = round2(pad.chancePct + (100 - sum));
    if (pad.chancePct < 0) pad.chancePct = 0;
  }
  return scaled.sort((a, b) => b.chancePct - a.chancePct);
}

/** Каждому Immortal +addPct пунктов. */
export function applyImmortalBoost<T extends ChanceRow>(
  entries: T[],
  immortalIds: ReadonlySet<string>,
  addPct = CASE_IMMORTAL_BOOST_ADD_PCT
): T[] {
  return applyGroupBoost(entries, [{ ids: immortalIds, addPct, perItem: true }]);
}

/**
 * ALL IN: суммарный шанс джекпота → targetPct, остальное пропорционально сжимается.
 * Несколько джекпот-строк делят targetPct пропорционально текущим весам.
 */
export function applyJackpotTargetPct<T extends ChanceRow>(
  entries: T[],
  jackpotIds: ReadonlySet<string>,
  targetPct = CASE_ALLIN_JACKPOT_PCT
): T[] {
  const jps = entries.filter((e) => e.itemId && jackpotIds.has(e.itemId));
  const rest = entries.filter((e) => !(e.itemId && jackpotIds.has(e.itemId)));
  if (!jps.length || !rest.length) return entries.map((e) => ({ ...e }));

  const total = entries.reduce((a, e) => a + e.chancePct, 0) || 100;
  const target = Math.min(Math.max(0, targetPct), total - 0.5);
  const jpSum = jps.reduce((a, e) => a + e.chancePct, 0) || jps.length;
  const restSum = rest.reduce((a, e) => a + e.chancePct, 0) || 1;
  const restTarget = total - target;

  const scaled: T[] = [
    ...jps.map((e) => ({
      ...e,
      chancePct: round2(target * (e.chancePct / jpSum)),
    })),
    ...rest.map((e) => ({
      ...e,
      chancePct: round2(e.chancePct * (restTarget / restSum)),
    })),
  ];
  const sum = scaled.reduce((a, e) => a + e.chancePct, 0);
  const pad = scaled
    .filter((e) => !(e.itemId && jackpotIds.has(e.itemId)))
    .sort((a, b) => b.chancePct - a.chancePct)[0];
  if (pad) {
    pad.chancePct = round2(pad.chancePct + (100 - sum));
    if (pad.chancePct < 0) pad.chancePct = 0;
  }
  return scaled.sort((a, b) => b.chancePct - a.chancePct);
}
