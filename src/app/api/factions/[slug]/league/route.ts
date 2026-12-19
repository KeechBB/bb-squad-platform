import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { loadFactionView } from "@/lib/factions";
import { prisma } from "@/lib/prisma";
import { isBuiltinSuperAdmin } from "@/lib/admin";
import {
  ensureLeagueCalendar,
  isLeagueFactionName,
  leagueBoard,
  leagueMatchDetail,
  recordLeagueResult,
} from "@/lib/factionLeague";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string }> };

async function sessionUserId(steamId: string): Promise<string | null> {
  const user = await prisma.user.findFirst({
    where: { steamId },
    select: { id: true },
  });
  return user?.id || null;
}

async function gate(slug: string, steamId: string | null) {
  const loaded = await loadFactionView(decodeURIComponent(slug), steamId);
  if (loaded.error || !loaded.view) return { error: "Нет доступа", status: 404 as const };
  if (!steamId || (!loaded.view.mySeat && !loaded.view.keech)) {
    return { error: "Нет доступа", status: 403 as const };
  }
  if (!loaded.view.keech && !isLeagueFactionName(loaded.view.name)) {
    return { error: "Нет доступа", status: 403 as const };
  }
  return { view: loaded.view };
}

export async function GET(req: Request, ctx: Ctx) {
  const session = await getServerSession(authOptions);
  const { slug } = await ctx.params;
  const steamId = session?.user?.steamId ?? null;
  const g = await gate(slug, steamId);
  if ("error" in g) {
    return NextResponse.json({ error: g.error }, { status: g.status });
  }
  const url = new URL(req.url);
  const matchId = String(url.searchParams.get("matchId") || "").trim();
  if (matchId) {
    try {
      await ensureLeagueCalendar();
      const detail = await leagueMatchDetail(matchId);
      if (!detail) {
        return NextResponse.json({ error: "Матч не найден" }, { status: 404 });
      }
      return NextResponse.json(detail);
    } catch (err) {
      console.error("league match detail", err);
      return NextResponse.json({ error: "Не удалось открыть матч" }, { status: 500 });
    }
  }
  const keech = Boolean(steamId && isBuiltinSuperAdmin(steamId));
  const userId = steamId ? await sessionUserId(steamId) : null;
  const board = await leagueBoard({
    viewerFactionId: g.view.id,
    viewerUserId: userId,
    viewerSeat: g.view.mySeat,
    isKeech: keech,
  });
  return NextResponse.json(board);
}

export async function POST(req: Request, ctx: Ctx) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.steamId) {
    return NextResponse.json({ error: "Нужен вход" }, { status: 401 });
  }
  const { slug } = await ctx.params;
  const g = await gate(slug, session.user.steamId);
  if ("error" in g) {
    return NextResponse.json({ error: g.error }, { status: g.status });
  }
  const userId = await sessionUserId(session.user.steamId);
  if (!userId) {
    return NextResponse.json({ error: "Нет пользователя" }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as {
    action?: string;
    matchId?: string;
    r1Home?: number;
    r1Away?: number;
    r2Home?: number;
    r2Away?: number;
    roster?: unknown;
  };
  if (String(body.action || "") !== "result") {
    return NextResponse.json({ error: "Неизвестное действие" }, { status: 400 });
  }
  const matchId = String(body.matchId || "").trim();
  if (!matchId) {
    return NextResponse.json({ error: "Нет матча" }, { status: 400 });
  }
  const result = await recordLeagueResult({
    matchId,
    actorUserId: userId,
    actorSteamId: session.user.steamId,
    actorFactionId: g.view.id,
    actorSeat: g.view.mySeat,
    r1Home: body.r1Home,
    r1Away: body.r1Away,
    r2Home: body.r2Home,
    r2Away: body.r2Away,
    roster: body.roster,
  });
  if (!result.ok) {
    const map: Record<string, string> = {
      bad_tickets: "Тикеты — целые числа от 0 до 500",
      no_match: "Матч не найден",
      already_settled: "Матч уже закрыт",
      forbidden: "Итог вносят глава или зам играющей фракции",
      too_early: "Итог можно внести после старта матча",
    };
    return NextResponse.json(
      { error: map[result.error] || "Не удалось записать итог" },
      { status: 400 }
    );
  }
  const detail = await leagueMatchDetail(matchId);
  return NextResponse.json({ ok: true, detail });
}
