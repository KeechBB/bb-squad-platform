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
import { buildPaymentUrl, robokassaConfigured } from "@/lib/robokassa";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Создать заказ VIP (PENDING) и вернуть URL оплаты Robokassa (если ключи в .env).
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
  const payReady = robokassaConfigured();

  const user = await prisma.user.findUnique({
    where: { steamId },
    select: { id: true, steamId: true },
  });
  if (!user) {
    return NextResponse.json({ error: "Пользователь не найден" }, { status: 404 });
  }

  const since = new Date(Date.now() - 30 * 60 * 1000);
  let order = await prisma.vipPurchaseOrder.findFirst({
    where: {
      userId: user.id,
      planId,
      termId,
      status: "PENDING",
      createdAt: { gte: since },
    },
    orderBy: { createdAt: "desc" },
  });
  let reused = false;
  if (!order) {
    order = await prisma.vipPurchaseOrder.create({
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
        note: payReady
          ? "Создан с /vip · ожидает оплату Robokassa"
          : "Создан с /vip · Robokassa ещё без ключей",
      },
    });
  } else {
    reused = true;
  }

  let payUrl: string | null = null;
  if (payReady) {
    const built = buildPaymentUrl({
      invId: order.invId,
      rubles: order.rubles,
      planId,
      termId,
    });
    if (built.ok) {
      payUrl = built.url;
    } else {
      return NextResponse.json(
        { error: built.error || "Не удалось собрать ссылку оплаты" },
        { status: 500 }
      );
    }
  }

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
    reused,
    payReady: Boolean(payUrl),
    payUrl,
    message: payUrl
      ? "Переход к оплате Robokassa…"
      : "Заказ создан, но Robokassa ещё не настроена на сервере.",
  });
}
