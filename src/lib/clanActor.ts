import { prisma } from "@/lib/prisma";
import { isBuiltinSuperAdmin } from "@/lib/admin";
import { normalizeClanTag } from "@/lib/clanMapColor";
import type { ClanRole } from "@/lib/clan";

/**
 * Стартовый набор (до миграции / пустой БД). После появления Clan.vipGrantsEnabled
 * источник правды — колонка; админка «Вип для кланов» её крутит.
 */
export const DEFAULT_VIP_CLAN_TAGS = ["BB", "DL", "A", "HIVE"] as const;

type VipTagCache = { at: number; tags: Set<string> };
let vipTagCache: VipTagCache | null = null;
const VIP_TAG_TTL_MS = 15_000;

export function invalidateVipClanTagCache(): void {
  vipTagCache = null;
}

/** Теги кланов, которым разрешена выдача VIP с сайта. */
export async function loadVipClanTagSet(): Promise<Set<string>> {
  if (vipTagCache && Date.now() - vipTagCache.at < VIP_TAG_TTL_MS) {
    return vipTagCache.tags;
  }
  try {
    const rows = await prisma.clan.findMany({
      where: { vipGrantsEnabled: true, isExternal: false },
      select: { tag: true },
    });
    const tags = new Set(
      rows.map((r) => normalizeClanTag(r.tag)).filter(Boolean),
    );
    vipTagCache = { at: Date.now(), tags };
    return tags;
  } catch {
    // Колонки ещё нет / prisma client старый — fallback на канон.
    const tags = new Set<string>(DEFAULT_VIP_CLAN_TAGS);
    vipTagCache = { at: Date.now(), tags };
    return tags;
  }
}

export async function vipClanTags(): Promise<string[]> {
  return [...(await loadVipClanTagSet())].sort((a, b) => a.localeCompare(b));
}

export function isPlatformClanOwner(steamId: string | null | undefined): boolean {
  return isBuiltinSuperAdmin(steamId);
}

export async function clanAllowsVipGrants(
  tag: string | null | undefined,
): Promise<boolean> {
  const t = normalizeClanTag(tag);
  if (!t) return false;
  const set = await loadVipClanTagSet();
  return set.has(t);
}

export function canGrantClanVip(role: ClanRole | null | undefined): boolean {
  return role === "LEADER" || role === "DEPUTY";
}

export type ClanActor = {
  user: {
    id: string;
    nick: string | null;
    name: string | null;
    steamName: string | null;
    steamId: string | null;
  };
  member: {
    id: string;
    role: ClanRole;
    userId: string;
    clanId: string;
    title: { name: string } | null;
  };
  /** Владелец платформы без ClanMember — права главы, в составе не числится */
  virtual: boolean;
};

/**
 * Участник клана или владелец платформы с виртуальными правами главы.
 * В списке состава virtual-актор не появляется.
 */
export async function resolveClanActor(
  clanId: string,
  steamId: string
): Promise<ClanActor | null> {
  const user = await prisma.user.findUnique({
    where: { steamId },
    select: {
      id: true,
      nick: true,
      name: true,
      steamName: true,
      steamId: true,
    },
  });
  if (!user) return null;

  const member = await prisma.clanMember.findUnique({
    where: { clanId_userId: { clanId, userId: user.id } },
    include: { title: { select: { name: true } } },
  });
  if (member) {
    return {
      user,
      member: {
        id: member.id,
        role: member.role as ClanRole,
        userId: member.userId,
        clanId: member.clanId,
        title: member.title,
      },
      virtual: false,
    };
  }

  if (!isPlatformClanOwner(steamId)) return null;

  return {
    user,
    member: {
      id: `__platform__${user.id}`,
      role: "LEADER",
      userId: user.id,
      clanId,
      title: null,
    },
    virtual: true,
  };
}
