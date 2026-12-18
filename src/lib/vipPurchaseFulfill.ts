import { prisma } from "@/lib/prisma";
import { grantPublicVip } from "@/lib/panelkaVipBan";
import {
  VIP_PLAN_LABEL,
  VIP_TERM_LABEL,
  isVipPlanId,
  isVipTermId,
  type VipPlanId,
  type VipTermId,
} from "@/lib/vipCatalog";

const TERM_MONTHS: Record<VipTermId, number> = {
  "1m": 1,
  "3m": 3,
  "12m": 12,
};

export async function fulfillVipPurchaseOrder(opts: {
  invId: number;
  outSum: string;
  providerPaymentId?: string | null;
}): Promise<{ ok: true; already?: boolean } | { ok: false; error: string }> {
  const order = await prisma.vipPurchaseOrder.findUnique({
    where: { invId: opts.invId },
    include: {
      user: { select: { id: true, nick: true, steamName: true, steamId: true } },
    },
  });
  if (!order) return { ok: false, error: "order_not_found" };
  if (order.status === "PAID") return { ok: true, already: true };
  if (order.status !== "PENDING" && order.status !== "FULFILLING") {
    return { ok: false, error: `bad_status_${order.status}` };
  }

  const paidSum = Math.round(Number(String(opts.outSum).replace(",", ".")));
  if (!Number.isFinite(paidSum) || paidSum !== order.rubles) {
    return { ok: false, error: "sum_mismatch" };
  }
  if (!isVipPlanId(order.planId) || !isVipTermId(order.termId)) {
    return { ok: false, error: "bad_plan" };
  }

  const staleBefore = new Date(Date.now() - 10 * 60_000);
  const claimed = await prisma.vipPurchaseOrder.updateMany({
    where: {
      id: order.id,
      OR: [
        { status: "PENDING" },
        { status: "FULFILLING", updatedAt: { lt: staleBefore } },
      ],
    },
    data: {
      status: "FULFILLING",
      providerPaymentId: opts.providerPaymentId || order.providerPaymentId,
    },
  });
  if (claimed.count !== 1) {
    const again = await prisma.vipPurchaseOrder.findUnique({
      where: { id: order.id },
      select: { status: true },
    });
    if (again?.status === "PAID") return { ok: true, already: true };
    return { ok: false, error: "already_fulfilling" };
  }

  const planId: VipPlanId = order.planId;
  const termId: VipTermId = order.termId;
  const months = TERM_MONTHS[termId];
  const now = new Date();
  const endsAt = new Date(now);
  endsAt.setMonth(endsAt.getMonth() + months);

  const nick =
    order.user.nick || order.user.steamName || order.steamId.slice(-6);
  const granted = await grantPublicVip({
    steamId: order.steamId,
    nick,
    startsAt: now,
    endsAt,
    forever: false,
    byNick: "Robokassa",
    byUserId: order.userId,
    note: `VIP ₽ · ${VIP_PLAN_LABEL[planId]} · ${VIP_TERM_LABEL[termId]} · inv ${order.invId}`,
    serversScope: planId,
  });
  if (!granted.ok) {
    await prisma.vipPurchaseOrder.update({
      where: { id: order.id },
      data: {
        status: "PENDING",
        note: `Оплата ок, выдача VIP не удалась: ${granted.error}`,
        providerPaymentId: opts.providerPaymentId || order.providerPaymentId,
      },
    });
    return { ok: false, error: granted.error };
  }

  const grantRow = await prisma.panelkaVipGrant.findFirst({
    where: { steamId: order.steamId, active: true },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });

  await prisma.vipPurchaseOrder.update({
    where: { id: order.id },
    data: {
      status: "PAID",
      paidAt: now,
      providerPaymentId: opts.providerPaymentId || order.providerPaymentId,
      grantId: grantRow?.id || null,
      note: `Оплачено · VIP выдан до ${endsAt.toISOString().slice(0, 10)}`,
    },
  });
  return { ok: true };
}
