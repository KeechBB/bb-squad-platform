/**
 * SEED pay + рейтинг сидеров.
 * PB1/PB2 Seed: +400 B$ / 10 мин на участника фракции —
 * 50% на личный кошелёк, 50% в казну (и в прогресс гонки).
 * seedEarnedBd += полные 400 (рейтинг / 50% в стоимость игрока).
 */
import { prisma } from "@/lib/prisma";
import {
  SEED_PAY_BD,
  SEED_PAY_INTERVAL_MIN,
  SEED_VALUE_RATIO,
  seedPaySplit,
} from "@/lib/blueberryDollar";
import { listBalanceFactions } from "@/lib/factionBalances";
import { getFruitGardenStatus } from "@/lib/fruitGardenStatus";
import { isSeedLayer } from "@/lib/publicMatches";

export { SEED_PAY_BD, SEED_PAY_INTERVAL_MIN, SEED_VALUE_RATIO, seedPaySplit };

const BUCKET_MS = SEED_PAY_INTERVAL_MIN * 60 * 1000;

function seedBucket(nowMs = Date.now()): number {
  return Math.floor(nowMs / BUCKET_MS);
}

/** UI PB1/PB2 → ключи сессий в БД. */
function sessionKeysForUi(ui: "PB1" | "PB2"): string[] {
  if (ui === "PB2") return ["TPUB2", "PB2"];
  return ["TPUB1", "PB1", "PUB"];
}

export type SeedPayTickReport = {
  ok: true;
  bucket: number;
  seedServers: string[];
  onlineFaction: number;
  paid: number;
  skippedDup: number;
  skippedNoUser: number;
  errors: number;
};

export async function tickSeedPay(): Promise<SeedPayTickReport> {
  const bucket = seedBucket();
  const seedServers: string[] = [];
  const steamIds = new Set<string>();
  const steamToServer = new Map<string, string>();

  for (const ui of ["PB1", "PB2"] as const) {
    const st = await getFruitGardenStatus({ key: ui, force: true }).catch(
      () => null,
    );
    // Только явный layer (не map name) + mode Seed. Map «Oskil River» без
    // layer не должен триггерить выплату.
    const layer = String(st?.layer || "").trim();
    const mode = String(st?.mode || "").trim().toLowerCase();
    if (!st || !layer || !isSeedLayer(layer) || mode !== "seed") continue;
    seedServers.push(ui);
    const keys = sessionKeysForUi(ui);
    const open = await prisma.squadServerSession.findMany({
      where: { leftAt: null, serverKey: { in: keys } },
      select: { steamId: true, userId: true, serverKey: true },
      take: 200,
    });
    for (const row of open) {
      const sid = String(row.steamId || "").trim();
      if (!sid) continue;
      steamIds.add(sid);
      if (!steamToServer.has(sid)) steamToServer.set(sid, ui);
    }
  }

  if (!seedServers.length || !steamIds.size) {
    return {
      ok: true,
      bucket,
      seedServers,
      onlineFaction: 0,
      paid: 0,
      skippedDup: 0,
      skippedNoUser: 0,
      errors: 0,
    };
  }

  const users = await prisma.user.findMany({
    where: { steamId: { in: [...steamIds] } },
    select: {
      id: true,
      steamId: true,
      nick: true,
      steamName: true,
      factionMembership: { select: { factionId: true } },
    },
  });

  const eligible: {
    userId: string;
    factionId: string;
    nick: string;
    serverUi: string;
  }[] = [];
  let skippedNoUser = steamIds.size;
  for (const u of users) {
    skippedNoUser -= 1;
    if (!u.factionMembership?.factionId) continue;
    const sid = String(u.steamId || "");
    eligible.push({
      userId: u.id,
      factionId: u.factionMembership.factionId,
      nick: u.nick || u.steamName || "игрок",
      serverUi: steamToServer.get(sid) || seedServers[0] || "PB1",
    });
  }

  let paid = 0;
  let skippedDup = 0;
  let errors = 0;
  const kind = "seed_pay";
  const { personal: personalShare, treasury: treasuryShare } =
    seedPaySplit(SEED_PAY_BD);

  for (const row of eligible) {
    const ref = String(bucket);
    const note = `SEED · ${SEED_PAY_INTERVAL_MIN} мин · ${row.serverUi} · ${personalShare}/${treasuryShare} лично/казна`;
    try {
      const result = await prisma.$transaction(async (tx) => {
        const exists = await tx.personalBdTx.findUnique({
          where: {
            userId_kind_ref: { userId: row.userId, kind, ref },
          },
          select: { id: true },
        });
        if (exists) return "dup" as const;

        const u = await tx.user.update({
          where: { id: row.userId },
          data: {
            blueberryBalance: { increment: personalShare },
            seedEarnedBd: { increment: SEED_PAY_BD },
            seedMinutes: { increment: SEED_PAY_INTERVAL_MIN },
          },
          select: { blueberryBalance: true },
        });
        await tx.personalBdTx.create({
          data: {
            userId: row.userId,
            delta: personalShare,
            balanceAfter: Math.max(0, u.blueberryBalance || 0),
            kind,
            ref,
            note,
          },
        });

        if (treasuryShare > 0) {
          await tx.faction.update({
            where: { id: row.factionId },
            data: { blueberryBalance: { increment: treasuryShare } },
          });
          await tx.factionLedgerEntry.create({
            data: {
              factionId: row.factionId,
              amount: treasuryShare,
              kind: "seed_pay",
              sourceKey: `seed_pay:${row.userId}:${ref}`,
              note: `SEED · ${row.nick} · ${SEED_PAY_INTERVAL_MIN} мин · ${row.serverUi} (+${treasuryShare.toLocaleString("ru-RU")} B$ в казну)`,
              userId: row.userId,
            },
          });
        }
        return "paid" as const;
      });
      if (result === "dup") skippedDup += 1;
      else paid += 1;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      if (msg.includes("Unique constraint")) {
        skippedDup += 1;
        continue;
      }
      console.error("tickSeedPay user", row.userId, e);
      errors += 1;
    }
  }

  return {
    ok: true,
    bucket,
    seedServers,
    onlineFaction: eligible.length,
    paid,
    skippedDup,
    skippedNoUser: Math.max(0, skippedNoUser),
    errors,
  };
}

export type SeedRatingFaction = {
  id: string;
  name: string;
  slug: string;
  logoUrl: string | null;
  color: string;
};

export type SeedRatingRow = {
  place: number;
  userId: string;
  nick: string;
  factionId: string;
  factionName: string;
  factionSlug: string;
  factionLogoUrl: string | null;
  factionColor: string;
  earnedBd: number;
  minutes: number;
  hours: number;
  vipPurchases: number;
  vipNextTier: number;
  vipNextThresholdBd: number;
  vipCanBuy: boolean;
  vipTestForced: boolean;
  vipIsMe: boolean;
};

export type SeedRatingPayload = {
  payBd: number;
  intervalMin: number;
  valueRatio: number;
  seedLive: string[];
  updatedAt: string;
  factions: SeedRatingFaction[];
  rows: SeedRatingRow[];
  meUserId: string | null;
  vipThresholdStep: number;
  vipTestForceFirst: boolean;
};

export async function loadSeedRating(opts?: {
  viewerUserId?: string | null;
  viewerSteamId?: string | null;
}): Promise<SeedRatingPayload> {
  const { loadSeedVipPurchaseCounts, computeSeedVipState, SEED_VIP_THRESHOLD_STEP, SEED_VIP_TEST_FORCE_FIRST } =
    await import("@/lib/factionSeedVip");

  const factions = await listBalanceFactions();
  const facMeta: SeedRatingFaction[] = factions.map((f) => ({
    id: f.id,
    name: f.name,
    slug: f.slug,
    logoUrl: f.logoUrl,
    color: f.color,
  }));
  const facById = new Map(facMeta.map((f) => [f.id, f]));

  const members = await prisma.factionMember.findMany({
    where: { factionId: { in: factions.map((f) => f.id) } },
    select: {
      userId: true,
      factionId: true,
      user: {
        select: {
          id: true,
          nick: true,
          steamName: true,
          name: true,
          steamId: true,
          seedEarnedBd: true,
          seedMinutes: true,
        },
      },
    },
  });

  const purchaseCounts = await loadSeedVipPurchaseCounts(
    members.map((m) => m.userId),
  );
  const meUserId = opts?.viewerUserId || null;

  // Все участники фракций — даже с 0 B$ / 0 часов (место по заработку).
  const raw = members
    .map((m) => {
      const earned = Math.max(0, m.user.seedEarnedBd || 0);
      const minutes = Math.max(0, m.user.seedMinutes || 0);
      const fac = facById.get(m.factionId);
      if (!fac) return null;
      const nick =
        String(m.user.nick || m.user.steamName || m.user.name || "—").trim() ||
        "—";
      const purchases = purchaseCounts.get(m.userId) || 0;
      const vip = computeSeedVipState({
        earnedBd: earned,
        purchases,
        steamId: m.user.steamId,
      });
      const vipIsMe = Boolean(meUserId && m.userId === meUserId);
      return {
        userId: m.userId,
        nick,
        factionId: fac.id,
        factionName: fac.name,
        factionSlug: fac.slug,
        factionLogoUrl: fac.logoUrl,
        factionColor: fac.color,
        earnedBd: earned,
        minutes,
        hours: Math.round((minutes / 60) * 10) / 10,
        vipPurchases: vip.purchases,
        vipNextTier: vip.nextTier,
        vipNextThresholdBd: vip.nextThresholdBd,
        // Кнопка активна только у себя и при пороге (или тест Keech).
        vipCanBuy: vipIsMe && vip.canBuy,
        vipTestForced: vipIsMe && vip.testForced,
        vipIsMe,
      };
    })
    .filter((r): r is NonNullable<typeof r> => Boolean(r))
    .sort(
      (a, b) =>
        b.earnedBd - a.earnedBd ||
        b.minutes - a.minutes ||
        a.nick.localeCompare(b.nick, "ru", { sensitivity: "base" }),
    );

  const rows: SeedRatingRow[] = raw.map((r, i) => ({
    ...r,
    place: i + 1,
  }));

  const seedLive: string[] = [];
  for (const ui of ["PB1", "PB2"] as const) {
    const st = await getFruitGardenStatus({ key: ui }).catch(() => null);
    const layer = String(st?.layer || "").trim();
    const mode = String(st?.mode || "").trim().toLowerCase();
    if (st && layer && isSeedLayer(layer) && mode === "seed") seedLive.push(ui);
  }

  return {
    payBd: SEED_PAY_BD,
    intervalMin: SEED_PAY_INTERVAL_MIN,
    valueRatio: SEED_VALUE_RATIO,
    seedLive,
    updatedAt: new Date().toISOString(),
    factions: facMeta,
    rows,
    meUserId,
    vipThresholdStep: SEED_VIP_THRESHOLD_STEP,
    vipTestForceFirst: SEED_VIP_TEST_FORCE_FIRST,
  };
}
