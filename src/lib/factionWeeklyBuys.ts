/**
 * Недельный лимит покупок игроков на фракцию.
 * Окно: пн 00:00 МСК → следующий пн 00:00 МСК. Лимит 5.
 * Считаем: победы на аукционе уже состоящих игроков (не рекрут и не выкуп своего лота)
 * + принятые трансфер-оферы (покупатель). Рекруты в лимит не входят.
 */
import { prisma } from "@/lib/prisma";
import { formatMskYmd, mskDayBoundsUtc } from "@/lib/squadHits";
import { mskWeekday } from "@/lib/factionRaceCanon";

export const FACTION_WEEKLY_PLAYER_BUY_LIMIT = 5;

/** Понедельник 00:00 МСК текущей недели (включает `at`). */
export function mskMondayWeekStart(at: Date = new Date()): Date {
  const ymd = formatMskYmd(at);
  const [y, mo, d] = ymd.split("-").map(Number);
  // Полдень МСК этого дня → стабильный weekday
  const noonMskAsUtc = new Date(Date.UTC(y, mo - 1, d, 9, 0, 0));
  const wd = mskWeekday(noonMskAsUtc); // 0=Sun … 6=Sat
  const sinceMon = wd === 0 ? 6 : wd - 1;
  const mon = new Date(Date.UTC(y, mo - 1, d - sinceMon, 12, 0, 0));
  const monYmd = `${mon.getUTCFullYear()}-${String(mon.getUTCMonth() + 1).padStart(2, "0")}-${String(mon.getUTCDate()).padStart(2, "0")}`;
  const bounds = mskDayBoundsUtc(monYmd);
  if (!bounds) {
    // fallback: now rounded
    return new Date(at.getTime() - sinceMon * 86_400_000);
  }
  return bounds.gte;
}

export function mskNextMondayReset(at: Date = new Date()): Date {
  const start = mskMondayWeekStart(at);
  return new Date(start.getTime() + 7 * 86_400_000);
}

export async function countFactionPlayerBuysThisWeek(
  factionId: string,
  at: Date = new Date(),
): Promise<number> {
  if (!factionId) return 0;
  const weekStart = mskMondayWeekStart(at);

  const [auctionN, transferN] = await Promise.all([
    prisma.factionAuctionLot.count({
      where: {
        status: "SETTLED",
        winnerFactionId: factionId,
        updatedAt: { gte: weekStart },
        // Рекруты без лимита. Выкуп своего лота тоже не считаем.
        lotKind: { in: ["race_penalty", "self_list", "faction_list"] },
        OR: [
          { sourceFactionId: null },
          { sourceFactionId: { not: factionId } },
        ],
      },
    }),
    prisma.transferOffer.count({
      where: {
        status: "ACCEPTED",
        fromFactionId: factionId,
        updatedAt: { gte: weekStart },
      },
    }),
  ]);

  return auctionN + transferN;
}

export type FactionWeeklyBuyQuota = {
  used: number;
  limit: number;
  remaining: number;
  weekStart: string;
  resetsAt: string;
};

export async function getFactionWeeklyBuyQuota(
  factionId: string,
  at: Date = new Date(),
): Promise<FactionWeeklyBuyQuota> {
  const used = await countFactionPlayerBuysThisWeek(factionId, at);
  const limit = FACTION_WEEKLY_PLAYER_BUY_LIMIT;
  return {
    used,
    limit,
    remaining: Math.max(0, limit - used),
    weekStart: mskMondayWeekStart(at).toISOString(),
    resetsAt: mskNextMondayReset(at).toISOString(),
  };
}

export async function factionCanBuyPlayerThisWeek(
  factionId: string,
  at: Date = new Date(),
): Promise<{ ok: true; quota: FactionWeeklyBuyQuota } | { ok: false; quota: FactionWeeklyBuyQuota }> {
  const quota = await getFactionWeeklyBuyQuota(factionId, at);
  if (quota.remaining <= 0) return { ok: false, quota };
  return { ok: true, quota };
}
