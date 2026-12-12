import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { readSnapshot } from "@/lib/diskSnapshot";
import { markProfileViewStale } from "@/lib/profileViewQueue";
import { rebuildProfileViewFile } from "@/lib/profileViewSnapshot";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rebuilding = new Set<string>();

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
 * Очередь на cron + если снимка нет — фоновый rebuild одного ника (без ожидания).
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

  const rel = fileFor(nick);
  const hit = await readSnapshot(rel);
  if (hit) {
    return NextResponse.json({ ok: true, cached: true });
  }

  const key = nick.toLowerCase();
  if (rebuilding.has(key)) {
    return NextResponse.json({ ok: true, pending: true });
  }
  rebuilding.add(key);

  void (async () => {
    try {
      const user = await prisma.user.findFirst({
        where: {
          nick: { equals: nick, mode: "insensitive" },
          profileComplete: true,
        },
        select: { id: true, nick: true },
      });
      if (!user?.nick) return;
      await rebuildProfileViewFile(user.id, user.nick);
    } catch (e) {
      console.warn("[profile/warm] rebuild failed", nick, e);
    } finally {
      rebuilding.delete(key);
    }
  })();

  return NextResponse.json({ ok: true, started: true });
}
