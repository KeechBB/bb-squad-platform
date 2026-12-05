/** Комиссия перевода личного B$ → банк. */
export const BD_TRANSFER_FEE_SAME_PCT = 20;
export const BD_TRANSFER_FEE_CROSS_PCT = 10;
/** Взнос личного $ в казну своей фракции → банк. */
export const BD_TRANSFER_FEE_TREASURY_PCT = 10;

export type BdTransferTarget = {
  userId: string;
  nick: string;
  seat: "LEADER" | "DEPUTY" | "MEMBER";
  factionId: string;
  factionName: string;
};

export function bdTransferFeePct(sameFaction: boolean): number {
  return sameFaction ? BD_TRANSFER_FEE_SAME_PCT : BD_TRANSFER_FEE_CROSS_PCT;
}

export function bdTransferFeeAmount(amount: number, feePct: number): number {
  const n = Math.trunc(amount);
  const pct = Math.max(0, Math.trunc(feePct));
  if (n < 1 || pct < 1) return 0;
  return Math.floor((n * pct) / 100);
}
