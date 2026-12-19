import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { loadFactionView } from "@/lib/factions";
import { prisma } from "@/lib/prisma";
import { isBuiltinSuperAdmin } from "@/lib/admin";
import {
  isLeagueFactionName,
  leagueBetBoard,
  placeLeagueBet,
  type LeagueBetSource,
} from "@/lib/factionLeague";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string }> };

function isOfficerSeat(seat: string | null | undefined): boolean {
  return seat === "LEADER" || seat === "DEPUTY";
}

function isMemberSeat(seat: string | null | undefined): boolean {
  return seat === "LEADER" || seat === "DEPUTY" || seat === "MEMBER";
}

async function sessionUserId(steamId: string): Promise<string | null> {
  const user = await prisma.user.findFirst({
    where: { steamId },
    select: { id: true },
  });
  return user?.id || null;
}

export async function GET(_req: Request, ctx: Ctx) {
  const session = await getServerSession(authOptions);
  const { slug } = await ctx.params;
  const steamId = session?.user?.steamId ?? null;
  const loaded = await loadFactionView(decodeURIComponent(slug), steamId);
  if (loaded.error || !loaded.view) {
    return NextResponse.json({ error: "Нет доступа" }, { status: 404 });
  }
  if (!steamId || (!loaded.view.mySeat && !loaded.view.keech)) {
    return NextResponse.json({ error: "Нет доступа" }, { status: 403 });
  }
  if (!loaded.view.keech && !isLeagueFactionName(loaded.view.name)) {
    return NextResponse.json({ error: "Нет доступа" }, { status: 403 });
  }
  const keech = Boolean(steamId && isBuiltinSuperAdmin(steamId));
  const userId = steamId ? await sessionUserId(steamId) : null;
  const officer = isOfficerSeat(loaded.view.mySeat);
  const member = isMemberSeat(loaded.view.mySeat) || keech;
  const board = await leagueBetBoard({
    viewerFactionId: loaded.view.id,
    viewerUserId: userId,
    canBetTreasury: officer || keech,
    canBet: member,
  });
  return NextResponse.json(board);
}

export async function POST(req: Request, ctx: Ctx) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.steamId) {
    return NextResponse.json({ error: "Нужен вход" }, { status: 401 });
  }
  const { slug } = await ctx.params;
  const loaded = await loadFactionView(
    decodeURIComponent(slug),
    session.user.steamId
  );
  if (loaded.error || !loaded.view) {
    return NextResponse.json({ error: "Нет доступа" }, { status: 404 });
  }
  const view = loaded.view;
  const keech = isBuiltinSuperAdmin(session.user.steamId);
  const officer = isOfficerSeat(view.mySeat);
  const member = isMemberSeat(view.mySeat) || keech;
  if (!member) {
    return NextResponse.json(
      { error: "Ставить может только участник фракции" },
      { status: 403 }
    );
  }
  if (!keech && !isLeagueFactionName(view.name)) {
    return NextResponse.json({ error: "Нет доступа" }, { status: 403 });
  }
  const userId = await sessionUserId(session.user.steamId);
  if (!userId) {
    return NextResponse.json({ error: "Нет пользователя" }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as {
    matchId?: string;
    pickFactionId?: string;
    amount?: number;
    source?: string;
  };
  const rawSource = String(body.source || "").trim().toLowerCase();
  let source: LeagueBetSource;
  if (rawSource === "treasury") {
    if (!officer && !keech) {
      return NextResponse.json(
        { error: "Из казны может ставить только глава или зам" },
        { status: 403 }
      );
    }
    source = "treasury";
  } else {
    source = "personal";
  }
  if (keech && rawSource !== "treasury") source = "personal";

  const result = await placeLeagueBet({
    actorUserId: userId,
    actorSteamId: session.user.steamId,
    fromFactionId: view.id,
    matchId: String(body.matchId || "").trim(),
    pickFactionId: String(body.pickFactionId || "").trim(),
    amount: Math.trunc(Number(body.amount) || 0),
    source,
  });
  if (!result.ok) {
    const map: Record<string, string> = {
      min_bet: "Минимальная ставка — 1 B$",
      not_member: "Ты не в этой фракции",
      forbidden_seat: "Из казны может ставить только глава или зам",
      no_match: "Матч не найден",
      window_closed: "Приём ставок на этот матч закрыт",
      bad_pick: "Ставить можно только на одну из двух фракций матча",
      other_pick: "На этот матч уже стоит другая сторона — можно только додеп",
      insufficient: "В казне не хватает B$",
      insufficient_personal: "На личном балансе не хватает B$",
      debit: "Не удалось списать ставку",
    };
    return NextResponse.json(
      { error: map[result.error] || "Ошибка ставки" },
      { status: 400 }
    );
  }
  const board = await leagueBetBoard({
    viewerFactionId: view.id,
    viewerUserId: userId,
    canBetTreasury: officer || keech,
    canBet: member,
  });
  return NextResponse.json({ ok: true, ...board });
}
