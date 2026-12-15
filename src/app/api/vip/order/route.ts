import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  isVipPlanId,
  isVipTermId,
  vipPriceRub,
  type VipPlanId,
  type VipTermId,
} from "@/lib/vipCatalog";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Создать заказ VIP (PENDING). Редирект в Robokassa подключим после ключей;
 * заказ сразу попадает в админ-лог «Покупки VIP».
 */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  const steamId = session?.user?.steamId;
  if (!steamId) {
    return NextResponse.json({ error: "Нужен вход через Steam" }, { status: 401 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    planId?: string;
    termId?: string;
    consent?: boolean;
  };
  if (!isVipPlanId(body.planId) || !isVipTermId(body.termId)) {
    return NextResponse.json({ error: "Неверный тариф или срок" }, { status: 400 });
  }
  if (!body.consent) {
    return NextResponse.json(
      { error: "Нужно согласие с офертой и ПДн" },
      { status: 400 }
    );
  }

  const planId: VipPlanId = body.planId;
  const termId: VipTermId = body.termId;
  const rubles = vipPriceRub(planId, termId);

  const user = await prisma.user.findUnique({
    where: { steamId },
    select: { id: true, steamId: true },
  });
  if (!user) {
    return NextResponse.json({ error: "Пользователь не найден" }, { status: 404 });
  }

  // Не плодим дубли: свежий PENDING на тот же тариф/срок < 30 мин → вернуть его.
  const since = new Date(Date.now() - 30 * 60 * 1000);
  const existing = await prisma.vipPurchaseOrder.findFirst({
    where: {
      userId: user.id,
      planId,
      termId,
      status: "PENDING",
      createdAt: { gte: since },
    },
    orderBy: { createdAt: "desc" },
  });
  if (existing) {
    return NextResponse.json({
      ok: true,
      order: {
        id: existing.id,
        invId: existing.invId,
        planId: existing.planId,
        termId: existing.termId,
        rubles: existing.rubles,
        status: existing.status,
      },
      reused: true,
      payReady: false,
      message:
        "Заказ уже создан и ждёт оплату. Robokassa подключим после активации магазина — списания пока нет.",
    });
  }

  const order = await prisma.vipPurchaseOrder.create({
    data: {
      userId: user.id,
      steamId: user.steamId,
      planId,
      termId,
      rubles,
      status: "PENDING",
      provider: "robokassa",
      source: "site_vip",
      consentAt: new Date(),
      note: "Создан с /vip · ожидает подключения Robokassa",
    },
  });

  return NextResponse.json({
    ok: true,
    order: {
      id: order.id,
      invId: order.invId,
      planId: order.planId,
      termId: order.termId,
      rubles: order.rubles,
      status: order.status,
    },
    reused: false,
    payReady: false,
    message:
      "Заказ зафиксирован (ожидает оплаты). Переход к Robokassa подключим после активации магазина — сейчас списания нет.",
  });
}
