import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const session = await getSession();
  if (!session?.user?.steamId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const nick = new URL(req.url).searchParams.get("nick")?.trim() || "";
  if (!nick) {
    return NextResponse.json({ error: "nick required" }, { status: 400 });
  }
  void nick;
  return NextResponse.json(
    { player: null, removed: true },
    {
      headers: {
        "Cache-Control": "private, max-age=60, stale-while-revalidate=120",
      },
    }
  );
}
