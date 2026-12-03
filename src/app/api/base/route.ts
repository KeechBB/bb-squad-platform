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
  investedInModule,
  labBaseSlug,
  moduleByKey,
  readBaseLevels,
  remainingToMax,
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
  const modules = FACTION_BASE_MODULES.map((m) => {
    const level = levels[m.key] || 0;
    const next = level < m.maxLevel ? level + 1 : null;
    const invested = investedInModule(m, level);
    const toMax = remainingToMax(m, level);
    return {
      key: m.key,
      name: m.name,
      blurb: m.blurb,
      maxLevel: m.maxLevel,
      level,
      x: m.x,
      y: m.y,
      currentEffect: level > 0 ? m.effectAt(level) : "Отсек пуст · купи 1 уровень",
      nextEffect: next ? m.effectAt(next) : null,
      nextCost: next ? m.costTo(next) : null,
      invested,
      remainingToMax: toMax,
    };
  });

  const farmL = levels.farm || 0;
  const wireL = levels.wire || 0;
  const stashL = levels.stash || 0;
  const vaultL = levels.vault || 0;
  const hqL = levels.hq || 0;
  const buyL = levels.buy || 0;
  const sellL = levels.sell || 0;
  const investedTotal = modules.reduce((s, m) => s + m.invested, 0);
  const remainingTotal = modules.reduce((s, m) => s + m.remainingToMax, 0);
  const levelsSum = modules.reduce((s, m) => s + m.level, 0);
  const levelsMax = modules.reduce((s, m) => s + m.maxLevel, 0);
  const nextUpgrades = modules
    .filter((m) => m.nextCost != null)
    .slice()
    .sort((a, b) => (a.nextCost || 0) - (b.nextCost || 0));
  const cheapest = nextUpgrades[0] || null;

  return NextResponse.json({
    faction: {
      id: faction.id,
      name: faction.name || SECRET_FACTION_NAME,
      slug: faction.slug,
      logoUrl: faction.logoUrl || SECRET_FACTION_LOGO,
      treasury: faction.blueberryBalance,
    },
    levels,
    modules,
    summary: {
      levelsSum,
      levelsMax,
      buildPct: levelsMax > 0 ? Math.round((100 * levelsSum) / levelsMax) : 0,
      investedTotal,
      remainingTotal,
      activeBays: modules.filter((m) => m.level > 0).length,
      emptyBays: modules.filter((m) => m.level <= 0).length,
      grindBonusPct: farmL * 5,
      transferFeePct: Math.max(0, 5 - wireL),
      caseDiscountPct: stashL * 5,
      vaultDaily: vaultL * 50_000,
      vaultMonthly: vaultL * 50_000 * 30,
      raceGraceHours: hqL * 8,
      marketBuyDiscountPct: buyL * 2,
      marketSellPremiumPct: sellL * 2,
      cheapestNext: cheapest
        ? { key: cheapest.key, name: cheapest.name, cost: cheapest.nextCost, toLevel: cheapest.level + 1 }
        : null,
      affordableCount: nextUpgrades.filter((m) => (m.nextCost || 0) <= faction.blueberryBalance).length,
    },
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
