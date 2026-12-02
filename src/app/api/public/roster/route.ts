import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Cache-Control": "public, max-age=30, stale-while-revalidate=60",
};

function nickKey(nick: string): string {
  return nick.trim().toLowerCase().replace(/\s+/g, " ");
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

/** Публичная карта ник → клан/состав/номер регистрации для рейтинга КВ.
 * Без Steam ID и без write-на-GET (ensure* — только cron/admin). */
export async function GET() {
  const refreshed = await prisma.clan.findMany({
    select: {
      name: true,
      tag: true,
      isExternal: true,
      squads: {
        orderBy: { sortOrder: "asc" },
        select: {
          name: true,
          members: {
            select: { user: { select: { nick: true } } },
          },
        },
      },
      members: {
        select: { user: { select: { nick: true } } },
      },
    },
  });

  const registered = await prisma.user.findMany({
    where: { profileComplete: true, nick: { not: null } },
    orderBy: [{ regNo: "asc" }, { createdAt: "asc" }],
    select: { nick: true, createdAt: true, regNo: true },
  });

  const regByNick = new Map<string, number>();
  registered.forEach((u) => {
    const nick = (u.nick || "").trim();
    if (!nick || u.regNo == null) return;
    regByNick.set(nickKey(nick), u.regNo);
  });

  const byNick: Record<
    string,
    {
      clan: string;
      tag: string;
      squad: string | null;
      regNo: number | null;
    }
  > = {};

  for (const clan of refreshed) {
    const nickInSquad = new Set<string>();
    for (const squad of clan.squads) {
      for (const m of squad.members) {
        const nick = (m.user.nick || "").trim();
        if (!nick) continue;
        const key = nickKey(nick);
        byNick[key] = {
          clan: clan.name,
          tag: clan.tag,
          squad: squad.name,
          regNo: regByNick.get(key) ?? null,
        };
        nickInSquad.add(key);
      }
    }
    for (const m of clan.members) {
      const nick = (m.user.nick || "").trim();
      if (!nick) continue;
      const key = nickKey(nick);
      if (nickInSquad.has(key) || byNick[key]) continue;
      byNick[key] = {
        clan: clan.name,
        tag: clan.tag,
        squad: null,
        regNo: regByNick.get(key) ?? null,
      };
    }
  }

  for (const u of registered) {
    const nick = (u.nick || "").trim();
    if (!nick) continue;
    const key = nickKey(nick);
    if (!byNick[key]) {
      byNick[key] = {
        clan: "—",
        tag: "",
        squad: null,
        regNo: regByNick.get(key) ?? null,
      };
    } else {
      byNick[key].regNo = regByNick.get(key) ?? null;
    }
  }

  const siteClans = refreshed
    .filter((c) => !c.isExternal && c.tag)
    .map((c) => ({ tag: c.tag, name: c.name }))
    .sort((a, b) => a.tag.localeCompare(b.tag, "ru"));

  return NextResponse.json(
    {
      byNick,
      clans: siteClans,
      registeredCount: registered.length,
      updatedAt: new Date().toISOString(),
    },
    { headers: CORS }
  );
}
