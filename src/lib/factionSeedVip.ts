/**
 * VIP за SEED-заработок: каждые 100 000 B$ с Seed → 1 месяц VIP на PB1 или PB2.
 * Покупка реальная: grantPublicVip → Admins.cfg QueuePriority.
 */
import { prisma } from "@/lib/prisma";
import { isBuiltinSuperAdmin } from "@/lib/admin";
import {
  grantPublicVip,
  parseVipServersScope,
  vipServersScopeLabel,
  type VipServersScope,
} from "@/lib/panelkaVipBan";

export const SEED_VIP_THRESHOLD_STEP = 100_000;
export const SEED_VIP_DAYS = 30;

/**
 * Временно: у Keech первая кнопка (100 000) активна сразу для проверки выдачи.
 * После проверки — поставить false.
 */
export const SEED_VIP_TEST_FORCE_FIRST = true;

export function seedVipThresholdForTier(tier: number): number {
  return Math.max(1, Math.trunc(tier)) * SEED_VIP_THRESHOLD_STEP;
}

export function seedVipNextTier(purchases: number): number {
  return Math.max(0, Math.trunc(purchases)) + 1;
}

export type SeedVipRowState = {
  purchases: number;
  nextTier: number;
  nextThresholdBd: number;
  canBuy: boolean;
  /** Тестовый обход порога (только Keech, tier 1). */
  testForced: boolean;
};

export function computeSeedVipState(opts: {
  earnedBd: number;
  purchases: number;
  steamId?: string | null;
}): SeedVipRowState {
  const purchases = Math.max(0, Math.trunc(opts.purchases || 0));
  const nextTier = seedVipNextTier(purchases);
  const nextThresholdBd = seedVipThresholdForTier(nextTier);
  const earned = Math.max(0, Math.trunc(opts.earnedBd || 0));
  const testForced =
    SEED_VIP_TEST_FORCE_FIRST &&
    nextTier === 1 &&
    isBuiltinSuperAdmin(opts.steamId);
  const canBuy = testForced || earned >= nextThresholdBd;
  return {
    purchases,
    nextTier,
    nextThresholdBd,
    canBuy,
    testForced,
  };
}

export async function loadSeedVipPurchaseCounts(
  userIds: string[],
): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  if (!userIds.length) return map;
  const rows = await prisma.seedVipPurchase.groupBy({
    by: ["userId"],
    where: { userId: { in: userIds } },
    _count: { _all: true },
  });
  for (const r of rows) {
    map.set(r.userId, r._count._all);
  }
  return map;
}

export async function buySeedVip(opts: {
  actorUserId: string;
  actorSteamId: string;
  actorNick: string;
  /** pb1 | pb2 only (один сервер). */
  serverScope: string;
}): Promise<
  | {
      ok: true;
      tier: number;
      thresholdBd: number;
      serverScope: VipServersScope;
      serverLabel: string;
      endsAt: string | null;
      /** Была активная срочная VIP — срок удлинён на +30 дней от max(now, endsAt). */
      extended: boolean;
      /** Уже был бессрочный (клановый) VIP — срок не режем. */
      forever: boolean;
      reply?: string;
    }
  | { ok: false; error: string }
> {
  const scopeRaw = String(opts.serverScope || "").trim().toLowerCase();
  if (scopeRaw !== "pb1" && scopeRaw !== "pb2") {
    return { ok: false, error: "bad_server" };
  }
  const serverScope = parseVipServersScope(scopeRaw) as "pb1" | "pb2";

  const user = await prisma.user.findUnique({
    where: { id: opts.actorUserId },
    select: {
      id: true,
      steamId: true,
      nick: true,
      steamName: true,
      seedEarnedBd: true,
      factionMembership: { select: { id: true } },
    },
  });
  if (!user?.steamId) return { ok: false, error: "no_user" };
  if (user.id !== opts.actorUserId) return { ok: false, error: "forbidden" };
  if (user.steamId !== opts.actorSteamId) return { ok: false, error: "forbidden" };
  if (!user.factionMembership) return { ok: false, error: "no_faction" };

  const purchases = await prisma.seedVipPurchase.count({
    where: { userId: user.id },
  });
  const state = computeSeedVipState({
    earnedBd: user.seedEarnedBd || 0,
    purchases,
    steamId: user.steamId,
  });
  if (!state.canBuy) return { ok: false, error: "threshold" };

  const tier = state.nextTier;
  const thresholdBd = state.nextThresholdBd;
  const existing = await prisma.panelkaVipGrant.findFirst({
    where: { steamId: user.steamId, active: true },
    orderBy: { createdAt: "desc" },
  });
  const now = Date.now();
  const baseMs = Math.max(now, existing?.endsAt?.getTime() ?? 0);
  const startsAt = new Date(now);
  const endsAt = new Date(baseMs + SEED_VIP_DAYS * 86_400_000);
  const nick = user.nick || user.steamName || opts.actorNick || "игрок";

  // Сначала учёт покупки (уникальный tier) — защита от двойного клика.
  try {
    await prisma.seedVipPurchase.create({
      data: {
        userId: user.id,
        steamId: user.steamId,
        tier,
        thresholdBd,
        serverScope,
        startsAt,
        endsAt,
      },
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg.includes("Unique constraint") || msg.includes("unique")) {
      return { ok: false, error: "already_bought" };
    }
    throw e;
  }

  const granted = await grantPublicVip({
    steamId: user.steamId,
    nick,
    startsAt: existing?.startsAt || startsAt,
    endsAt,
    forever: false,
    byNick: nick,
    bySteamId: user.steamId,
    byUserId: user.id,
    note: `SEED VIP tier ${tier} (${thresholdBd.toLocaleString("ru-RU")} B$) · ${vipServersScopeLabel(serverScope)}`,
    serversScope: serverScope,
  });

  if (!granted.ok) {
    // Откат учёта — VIP в cfg не встал.
    await prisma.seedVipPurchase
      .deleteMany({ where: { userId: user.id, tier } })
      .catch(() => null);
    return { ok: false, error: granted.error || "grant_failed" };
  }

  const keptForever = Boolean(existing?.forever);
  const extended = Boolean(
    existing &&
      !existing.forever &&
      existing.endsAt &&
      existing.endsAt.getTime() > now,
  );

  return {
    ok: true,
    tier,
    thresholdBd,
    serverScope,
    serverLabel: vipServersScopeLabel(serverScope),
    endsAt: keptForever ? null : endsAt.toISOString(),
    extended,
    forever: keptForever,
    reply: granted.reply,
  };
}
