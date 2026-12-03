import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { loadFactionView } from "@/lib/factions";
import {
  buildFactionBaseReport,
  upgradeFactionBaseModule,
} from "@/lib/factionBase";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ slug: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const session = await getSession();
  const { slug: raw } = await ctx.params;
  const slug = decodeURIComponent(raw);
  const loaded = await loadFactionView(slug, session?.user?.steamId ?? null);
  if (loaded.error || !loaded.view) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  // Доклад базы: участник фракции или Keech.
  if (!loaded.view.keech && !loaded.view.mySeat) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const report = await buildFactionBaseReport(loaded.view.slug);
  if (!report) {
    return NextResponse.json({ error: "faction_missing" }, { status: 404 });
  }
  return NextResponse.json({
    ...report,
    canUpgrade: Boolean(loaded.view.keech || loaded.view.canManage),
  });
}

export async function POST(req: Request, ctx: Ctx) {
  const session = await getSession();
  const steamId = session?.user?.steamId || null;
  if (!steamId) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  const { slug: raw } = await ctx.params;
  const slug = decodeURIComponent(raw);
  const loaded = await loadFactionView(slug, steamId);
  if (loaded.error || !loaded.view) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }
  if (!loaded.view.keech && !loaded.view.canManage) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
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
    where: { steamId },
    select: { id: true },
  });
  const res = await upgradeFactionBaseModule({
    slug: loaded.view.slug,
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
