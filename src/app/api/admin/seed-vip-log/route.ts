import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireMailAccess } from "@/lib/requireAdmin";
import { vipServersScopeLabel } from "@/lib/panelkaVipBan";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request) {
  const gate = await requireMailAccess();
  if (gate.error) return gate.error;

  const url = new URL(req.url);
  const q = String(url.searchParams.get("q") || "").trim();
  const limitRaw = Number(url.searchParams.get("limit") || "300");
  const limit = Math.min(
    1000,
    Math.max(20, Number.isFinite(limitRaw) ? limitRaw : 300),
  );

  const rows = await prisma.seedVipPurchase.findMany({
    where: q
      ? {
          OR: [
            { steamId: { contains: q } },
            {
              user: {
                OR: [
                  { nick: { contains: q, mode: "insensitive" } },
                  { steamName: { contains: q, mode: "insensitive" } },
                ],
              },
            },
          ],
        }
      : undefined,
    orderBy: { createdAt: "desc" },
    take: limit,
    select: {
      id: true,
      steamId: true,
      tier: true,
      thresholdBd: true,
      serverScope: true,
      startsAt: true,
      endsAt: true,
      createdAt: true,
      user: {
        select: {
          nick: true,
          steamName: true,
          factionMembership: {
            select: {
              faction: { select: { name: true, slug: true } },
            },
          },
        },
      },
    },
  });

  const entries = rows.map((r) => {
    const nick = (r.user.nick || r.user.steamName || "—").trim() || "—";
    const faction = r.user.factionMembership?.faction;
    return {
      id: r.id,
      at: r.createdAt.toISOString(),
      nick,
      steamId: r.steamId,
      factionName: faction?.name || null,
      factionSlug: faction?.slug || null,
      tier: r.tier,
      thresholdBd: r.thresholdBd,
      serverScope: r.serverScope,
      serverLabel: vipServersScopeLabel(r.serverScope),
      startsAt: r.startsAt.toISOString(),
      endsAt: r.endsAt.toISOString(),
    };
  });

  return NextResponse.json({
    ok: true,
    entries,
    total: entries.length,
  });
}
