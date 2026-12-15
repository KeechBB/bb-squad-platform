import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireMailAccess } from "@/lib/requireAdmin";
import {
  VIP_PLAN_LABEL,
  VIP_SOURCE_LABEL,
  VIP_STATUS_LABEL,
  VIP_TERM_LABEL,
  isVipPlanId,
  isVipTermId,
  type VipPlanId,
  type VipTermId,
} from "@/lib/vipCatalog";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const STATUSES = ["PENDING", "PAID", "FAILED", "CANCELLED", "EXPIRED"] as const;

export async function GET(req: Request) {
  const gate = await requireMailAccess();
  if (gate.error) return gate.error;

  const url = new URL(req.url);
  const q = String(url.searchParams.get("q") || "").trim();
  const statusRaw = String(url.searchParams.get("status") || "").trim().toUpperCase();
  const status = (STATUSES as readonly string[]).includes(statusRaw)
    ? (statusRaw as (typeof STATUSES)[number])
    : null;
  const limitRaw = Number(url.searchParams.get("limit") || "300");
  const limit = Math.min(
    1000,
    Math.max(20, Number.isFinite(limitRaw) ? limitRaw : 300)
  );

  const rows = await prisma.vipPurchaseOrder.findMany({
    where: {
      ...(status ? { status } : {}),
      ...(q
        ? {
            OR: [
              { steamId: { contains: q } },
              { note: { contains: q, mode: "insensitive" as const } },
              {
                user: {
                  OR: [
                    { nick: { contains: q, mode: "insensitive" as const } },
                    { steamName: { contains: q, mode: "insensitive" as const } },
                  ],
                },
              },
            ],
          }
        : {}),
    },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      invId: true,
      steamId: true,
      planId: true,
      termId: true,
      rubles: true,
      status: true,
      provider: true,
      providerPaymentId: true,
      source: true,
      consentAt: true,
      paidAt: true,
      failedAt: true,
      cancelledAt: true,
      note: true,
      grantId: true,
      createdAt: true,
      updatedAt: true,
      user: {
        select: {
          nick: true,
          steamName: true,
          name: true,
        },
      },
    },
  });

  const entries = rows.map((r) => {
    const nick =
      (r.user.nick || r.user.steamName || r.user.name || "—").trim() || "—";
    const planId = isVipPlanId(r.planId) ? (r.planId as VipPlanId) : null;
    const termId = isVipTermId(r.termId) ? (r.termId as VipTermId) : null;
    return {
      id: r.id,
      invId: r.invId,
      at: r.createdAt.toISOString(),
      nick,
      steamId: r.steamId,
      planId: r.planId,
      planLabel: planId ? VIP_PLAN_LABEL[planId] : r.planId,
      termId: r.termId,
      termLabel: termId ? VIP_TERM_LABEL[termId] : r.termId,
      rubles: r.rubles,
      status: r.status,
      statusLabel: VIP_STATUS_LABEL[r.status] || r.status,
      provider: r.provider,
      providerPaymentId: r.providerPaymentId,
      source: r.source,
      sourceLabel: VIP_SOURCE_LABEL[r.source] || r.source,
      consentAt: r.consentAt?.toISOString() ?? null,
      paidAt: r.paidAt?.toISOString() ?? null,
      failedAt: r.failedAt?.toISOString() ?? null,
      cancelledAt: r.cancelledAt?.toISOString() ?? null,
      note: r.note,
      grantId: r.grantId,
      updatedAt: r.updatedAt.toISOString(),
    };
  });

  const counts = await prisma.vipPurchaseOrder.groupBy({
    by: ["status"],
    _count: { _all: true },
  });
  const byStatus: Record<string, number> = {};
  for (const c of counts) byStatus[c.status] = c._count._all;

  return NextResponse.json({
    ok: true,
    entries,
    total: entries.length,
    byStatus,
  });
}
