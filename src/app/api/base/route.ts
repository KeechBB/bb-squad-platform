import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  canAccessSecretFaction,
  SECRET_FACTION_LOGO,
  SECRET_FACTION_NAME,
  SECRET_FACTION_SLUG,
} from "@/lib/secretFaction";
import {
  FACTION_BASE_MODULES,
  labBaseSlug,
  moduleByKey,
  readBaseLevels,
  writeBaseLevels,
  type FactionBaseModuleKey,
} from "@/lib/factionBase";
import { BD_MARK } from "@/lib/blueberryDollar";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function requireKeechSession() {
  const session = await getServerSession(authOptions);
  const steamId = session?.user?.steamId || null;
  if (!canAccessSecretFaction(steamId)) return null;
  return session;
}

export async function GET() {
  const session = await requireKeechSession();
  if (!session) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const slug = labBaseSlug();
  const faction = await prisma.faction.findUnique({
    where: { slug },
    select: {
      id: true,
      name: true,
      slug: true,
      logoUrl: true,
      blueberryBalance: true,
    },
  });
  if (!faction) {
    return NextResponse.json({ error: "faction_missing" }, { status: 404 });
  }

  const levels = await readBaseLevels(slug);
  return NextResponse.json({
    faction: {
      id: faction.id,
      name: faction.name || SECRET_FACTION_NAME,
      slug: faction.slug,
      logoUrl: faction.logoUrl || SECRET_FACTION_LOGO,
      treasury: faction.blueberryBalance,
    },
    levels,
    modules: FACTION_BASE_MODULES.map((m) => {
      const level = levels[m.key] || 0;
      const next = level < m.maxLevel ? level + 1 : null;
      return {
        key: m.key,
        name: m.name,
        blurb: m.blurb,
        maxLevel: m.maxLevel,
        level,
        x: m.x,
        y: m.y,
        currentEffect: level > 0 ? m.effectAt(level) : "Постройка не возведена",
        nextEffect: next ? m.effectAt(next) : null,
        nextCost: next ? m.costTo(next) : null,
      };
    }),
    mark: BD_MARK,
  });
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

  const def = moduleByKey(String(body.key || ""));
  if (!def) return NextResponse.json({ error: "bad_module" }, { status: 400 });

  const slug = labBaseSlug();
  const faction = await prisma.faction.findUnique({
    where: { slug },
    select: { id: true, blueberryBalance: true },
  });
  if (!faction) return NextResponse.json({ error: "faction_missing" }, { status: 404 });

  const levels = await readBaseLevels(slug);
  const cur = levels[def.key as FactionBaseModuleKey] || 0;
  if (cur >= def.maxLevel) {
    return NextResponse.json({ error: "max_level" }, { status: 400 });
  }
  const next = cur + 1;
  const cost = def.costTo(next);
  if (faction.blueberryBalance < cost) {
    return NextResponse.json({ error: "treasury_low" }, { status: 400 });
  }

  const user = await prisma.user.findUnique({
    where: { steamId: session.user.steamId },
    select: { id: true },
  });

  try {
    await prisma.$transaction(async (tx) => {
      const fresh = await tx.faction.findUnique({
        where: { id: faction.id },
        select: { blueberryBalance: true },
      });
      if (!fresh || fresh.blueberryBalance < cost) throw new Error("treasury_low");
      await tx.faction.update({
        where: { id: faction.id },
        data: { blueberryBalance: { decrement: cost } },
      });
      await tx.factionLedgerEntry.create({
        data: {
          factionId: faction.id,
          amount: -cost,
          kind: "base_upgrade",
          sourceKey: `base_upgrade:${slug}:${def.key}:${next}:${Date.now()}`,
          note: `База · ${def.name} → ур. ${next} (−${cost.toLocaleString("ru-RU")} ${BD_MARK})`,
          userId: user?.id || null,
        },
      });
    });
  } catch (e) {
    if (e instanceof Error && e.message === "treasury_low") {
      return NextResponse.json({ error: "treasury_low" }, { status: 400 });
    }
    console.error("base upgrade", e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }

  levels[def.key as FactionBaseModuleKey] = next;
  await writeBaseLevels(slug, levels);

  return NextResponse.json({ ok: true, key: def.key, level: next, cost });
}
