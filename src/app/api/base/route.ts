import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  canAccessSecretFaction,
  SECRET_FACTION_SLUG,
} from "@/lib/secretFaction";
import {
  buildFactionBaseReport,
  upgradeFactionBaseModule,
} from "@/lib/factionBase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Совместимость: /api/base → база Норы (только Keech). */
async function requireKeechSession() {
  const session = await getServerSession(authOptions);
  const steamId = session?.user?.steamId || null;
  if (!canAccessSecretFaction(steamId)) return null;
  return session;
}

export async function GET() {
  const session = await requireKeechSession();
  if (!session) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const report = await buildFactionBaseReport(SECRET_FACTION_SLUG);
  if (!report) {
    return NextResponse.json({ error: "faction_missing" }, { status: 404 });
  }
  return NextResponse.json({ ...report, canUpgrade: true });
}

export async function POST(req: Request) {
  const session = await requireKeechSession();
  if (!session?.user?.steamId) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  let body: { op?: string; key?: string };
  try {
    body = (await req.json()) as { op?: string; key?: string };
  } catch {
    return NextResponse.json({ error: "bad_json" }, { status: 400 });
  }
  if (body.op !== "upgrade") {
    return NextResponse.json({ error: "bad_op" }, { status: 400 });
  }

  const user = await prisma.user.findUnique({
    where: { steamId: session.user.steamId },
    select: { id: true },
  });
  const res = await upgradeFactionBaseModule({
    slug: SECRET_FACTION_SLUG,
    key: String(body.key || ""),
    userId: user?.id || null,
  });
  if (!res.ok) {
    const status =
      res.error === "treasury_low" ||
      res.error === "max_level" ||
      res.error === "bad_module"
        ? 400
        : res.error === "faction_missing"
          ? 404
          : 500;
    return NextResponse.json({ error: res.error }, { status });
  }
  return NextResponse.json(res);
}
