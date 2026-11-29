import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAdmin } from "@/lib/requireAdmin";
import {
  DEFAULT_VIP_CLAN_TAGS,
  invalidateVipClanTagCache,
} from "@/lib/clanActor";
import { normalizeClanTag } from "@/lib/clanMapColor";
import { writeActionLog } from "@/lib/actionLog";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type ClanVipRow = {
  id: string;
  tag: string;
  name: string;
  logoUrl: string | null;
  members: number;
  vipGrantsEnabled: boolean;
  /** Был в стартовом каноне BB/DL/A/HIVE */
  seededDefault: boolean;
};

/** Один раз включить канон BB/DL/A/HIVE, если ещё никто не включён. */
async function seedDefaultVipClansIfEmpty() {
  const enabled = await prisma.clan.count({
    where: { isExternal: false, vipGrantsEnabled: true },
  });
  if (enabled > 0) return;
  const tags = [...DEFAULT_VIP_CLAN_TAGS];
  await prisma.clan.updateMany({
    where: {
      isExternal: false,
      OR: tags.map((t) => ({ tag: { equals: t, mode: "insensitive" as const } })),
    },
    data: { vipGrantsEnabled: true },
  });
  invalidateVipClanTagCache();
}

/** Список всех не-external кланов + флаг доступа к выдаче VIP. */
export async function GET() {
  const { error } = await requireAdmin();
  if (error) return error;

  await seedDefaultVipClansIfEmpty();

  const clans = await prisma.clan.findMany({
    where: { isExternal: false },
    orderBy: [{ tag: "asc" }],
    select: {
      id: true,
      tag: true,
      name: true,
      logoUrl: true,
      vipGrantsEnabled: true,
      _count: { select: { members: true } },
    },
  });

  const defaultSet = new Set(
    DEFAULT_VIP_CLAN_TAGS.map((t) => normalizeClanTag(t)),
  );
  const rows: ClanVipRow[] = clans.map((c) => {
    const tag = normalizeClanTag(c.tag) || c.tag;
    return {
      id: c.id,
      tag: c.tag,
      name: c.name,
      logoUrl: c.logoUrl,
      members: c._count.members,
      vipGrantsEnabled: Boolean(c.vipGrantsEnabled),
      seededDefault: defaultSet.has(tag),
    };
  });

  // С доступом наверх
  rows.sort((a, b) => {
    if (a.vipGrantsEnabled !== b.vipGrantsEnabled) {
      return a.vipGrantsEnabled ? -1 : 1;
    }
    return a.tag.localeCompare(b.tag, "ru");
  });

  return NextResponse.json({
    ok: true,
    clans: rows,
    enabledCount: rows.filter((r) => r.vipGrantsEnabled).length,
    total: rows.length,
  });
}

/** Включить / выключить выдачу VIP для клана. */
export async function POST(req: Request) {
  const { session, error } = await requireAdmin();
  if (error) return error;

  const body = (await req.json().catch(() => null)) as {
    clanId?: string;
    enabled?: boolean;
  } | null;
  const clanId = String(body?.clanId || "").trim();
  const enabled = Boolean(body?.enabled);
  if (!clanId) {
    return NextResponse.json({ ok: false, error: "укажи clanId" }, { status: 400 });
  }

  const clan = await prisma.clan.findUnique({
    where: { id: clanId },
    select: { id: true, tag: true, name: true, isExternal: true },
  });
  if (!clan || clan.isExternal) {
    return NextResponse.json(
      { ok: false, error: "клан не найден" },
      { status: 404 },
    );
  }

  const updated = await prisma.clan.update({
    where: { id: clan.id },
    data: { vipGrantsEnabled: enabled },
    select: {
      id: true,
      tag: true,
      name: true,
      vipGrantsEnabled: true,
    },
  });
  invalidateVipClanTagCache();

  const byNick =
    String(session?.user?.nick || session?.user?.name || "штаб")
      .trim()
      .slice(0, 48) || "штаб";
  await writeActionLog({
    category: "admin",
    action: enabled ? "clan_vip_enable" : "clan_vip_disable",
    message: enabled
      ? `${byNick} включил VIP-доступ клану [${updated.tag}] ${updated.name}`
      : `${byNick} выключил VIP-доступ клану [${updated.tag}] ${updated.name}`,
    actorNick: byNick,
    actorId: (session?.user as { id?: string } | undefined)?.id || null,
    clanId: updated.id,
    clanTag: updated.tag,
  });

  return NextResponse.json({
    ok: true,
    clan: {
      id: updated.id,
      tag: updated.tag,
      name: updated.name,
      vipGrantsEnabled: updated.vipGrantsEnabled,
    },
  });
}
