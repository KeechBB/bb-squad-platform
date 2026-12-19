import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { setLeagueReady } from "@/lib/factionLeague";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const session = await getSession();
  const userId = session?.user?.id || "";
  if (!userId) {
    return NextResponse.json({ error: "Нужен вход" }, { status: 401 });
  }
  const body = (await req.json().catch(() => ({}))) as {
    matchId?: string;
    going?: boolean;
    sideFactionId?: string;
  };
  const matchId = String(body.matchId || "").trim();
  if (!matchId || typeof body.going !== "boolean") {
    return NextResponse.json({ error: "Нет матча" }, { status: 400 });
  }
  const nick = String(session?.user?.nick || session?.user?.name || "").trim();
  const result = await setLeagueReady({
    matchId,
    userId,
    steamId: session?.user?.steamId || null,
    nick,
    going: body.going,
    sideFactionId: body.sideFactionId || null,
  });
  if (!result.ok) {
    const map: Record<string, string> = {
      no_match: "Это уже не ближайший матч",
      closed: "Явка закрыта: матч уже начался",
      forbidden: "Явку отмечают только участники этих двух фракций",
      need_side: "Выбери, за какую фракцию будешь играть",
      legion_played:
        "Ты уже играл за эту фракцию. Нельзя играть, пока не сыграешь за другие фракции.",
      legion_reserved:
        "Эта фракция уже выбрана на другой матч. Сначала сыграй за остальные фракции круга.",
    };
    return NextResponse.json(
      { error: map[result.error] || "Не удалось отметить явку" },
      { status: 400 }
    );
  }
  return NextResponse.json({ cards: result.cards });
}
