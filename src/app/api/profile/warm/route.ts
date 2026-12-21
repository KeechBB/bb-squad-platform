import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { readSnapshot } from "@/lib/diskSnapshot";
import { markProfileViewStale } from "@/lib/profileViewQueue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function fileFor(nick: string): string {
  const key = nick
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9а-яё_-]+/gi, "_")
    .slice(0, 80);
  return `profiles/lines/${key || "unknown"}.json`;
}

/**
 * POST /api/profile/warm?nick=
 * Только очередь. Пересчёт файла делает фоновый процесс, не воркер сайта.
 */
export async function POST(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.steamId || !session.user.profileComplete) {
    return NextResponse.json({ error: "auth" }, { status: 401 });
  }

  const url = new URL(req.url);
  let nick = String(url.searchParams.get("nick") || "").trim();
  if (!nick) {
    try {
      const body = (await req.json().catch(() => null)) as { nick?: string } | null;
      nick = String(body?.nick || "").trim();
    } catch {
      /* ignore */
    }
  }
  if (nick.length < 2 || nick.length > 64) {
    return NextResponse.json({ error: "nick" }, { status: 400 });
  }

  await markProfileViewStale(nick);
  const hit = await readSnapshot(fileFor(nick));
  return NextResponse.json({ ok: true, cached: Boolean(hit), queued: true });
}
