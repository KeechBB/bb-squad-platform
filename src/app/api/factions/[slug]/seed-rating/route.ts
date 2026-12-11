import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { loadFactionView } from "@/lib/factions";
import { loadSeedRating } from "@/lib/factionSeedPay";
import { buySeedVip } from "@/lib/factionSeedVip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const session = await getServerSession(authOptions);
  const loaded = await loadFactionView(
    decodeURIComponent(slug),
    session?.user?.steamId ?? null,
  );
  if (loaded.error || !loaded.view) {
    return NextResponse.json({ error: "notfound" }, { status: 404 });
  }
  if (!loaded.view.keech && !loaded.view.mySeat) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const data = await loadSeedRating({
    viewerUserId: loaded.me?.id || null,
    viewerSteamId: session?.user?.steamId ?? null,
  });
  return NextResponse.json(data);
}

export async function POST(req: Request, ctx: Ctx) {
  const { slug } = await ctx.params;
  const session = await getServerSession(authOptions);
  const loaded = await loadFactionView(
    decodeURIComponent(slug),
    session?.user?.steamId ?? null,
  );
  if (loaded.error || !loaded.view) {
    return NextResponse.json({ error: "notfound" }, { status: 404 });
  }
  if (!loaded.view.keech && !loaded.view.mySeat) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  const me = loaded.me;
  if (!me?.id || !me.steamId) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    op?: string;
    server?: string;
  };
  const op = String(body.op || "buy_vip");
  if (op !== "buy_vip") {
    return NextResponse.json({ error: "unknown_op" }, { status: 400 });
  }

  const res = await buySeedVip({
    actorUserId: me.id,
    actorSteamId: me.steamId,
    actorNick: me.nick || me.steamName || me.name || session?.user?.name || "игрок",
    serverScope: String(body.server || ""),
  });
  if (!res.ok) {
    const map: Record<string, string> = {
      bad_server: "Выбери сервер: PB1 или PB2",
      no_user: "Игрок не найден",
      forbidden: "Нельзя купить VIP за другого",
      no_faction: "Нужно быть во фракции",
      threshold: "Порог SEED ещё не достигнут",
      already_bought: "Этот порог уже куплен",
      grant_failed: "Не удалось записать VIP на сервер",
    };
    return NextResponse.json(
      { error: map[res.error] || res.error },
      { status: 400 },
    );
  }
  return NextResponse.json(res);
}
