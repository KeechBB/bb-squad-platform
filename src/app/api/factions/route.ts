import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { factionPath, factionSlugForSteam } from "@/lib/factions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Список фракций BlackBerry для меню «Моя фракция» — доступен всем (гости тоже). */
export async function GET() {
  const session = await getServerSession(authOptions);
  const steamId = session?.user?.steamId ?? null;

  const bbClan = await prisma.clan.findFirst({
    where: { tag: "BB", isExternal: false },
    select: { id: true },
  });
  if (!bbClan) {
    return NextResponse.json({ factions: [], mineSlug: null });
  }

  const factions = await prisma.faction.findMany({
    where: { clanId: bbClan.id },
    orderBy: { name: "asc" },
    select: { id: true, name: true, slug: true, logoUrl: true },
  });
  const mineSlug = steamId ? await factionSlugForSteam(steamId) : null;

  return NextResponse.json({
    mineSlug,
    factions: factions.map((f) => ({
      id: f.id,
      name: f.name,
      slug: f.slug,
      href: factionPath(f.slug),
      logoUrl: f.logoUrl,
      mine: Boolean(mineSlug && mineSlug === f.slug),
      classified: false,
    })),
  });
}
