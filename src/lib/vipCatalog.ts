/** Канон тарифов VIP за ₽ (/vip + заказы Robokassa). */

export type VipPlanId = "pb1" | "pb2" | "both";
export type VipTermId = "1m" | "3m" | "12m";

export function isVipPlanId(v: unknown): v is VipPlanId {
  return v === "pb1" || v === "pb2" || v === "both";
}

export function isVipTermId(v: unknown): v is VipTermId {
  return v === "1m" || v === "3m" || v === "12m";
}

const PRICE_RUB: Record<"single" | "both", Record<VipTermId, number>> = {
  single: { "1m": 499, "3m": 1199, "12m": 3999 },
  both: { "1m": 799, "3m": 1999, "12m": 4999 },
};

export function vipPriceRub(planId: VipPlanId, termId: VipTermId): number {
  return PRICE_RUB[planId === "both" ? "both" : "single"][termId];
}

export const VIP_PLAN_LABEL: Record<VipPlanId, string> = {
  pb1: "Яблоко (PB1)",
  pb2: "Киви (PB2)",
  both: "Банан (PB1+PB2)",
};

export const VIP_TERM_LABEL: Record<VipTermId, string> = {
  "1m": "1 месяц",
  "3m": "3 месяца",
  "12m": "12 месяцев",
};

export const VIP_STATUS_LABEL: Record<
  "PENDING" | "PAID" | "FAILED" | "CANCELLED" | "EXPIRED",
  string
> = {
  PENDING: "Ожидает оплаты",
  PAID: "Оплачено",
  FAILED: "Не прошло",
  CANCELLED: "Отменено",
  EXPIRED: "Просрочено",
};

export const VIP_SOURCE_LABEL: Record<string, string> = {
  site_vip: "Сайт /vip",
  admin: "Админка",
};
