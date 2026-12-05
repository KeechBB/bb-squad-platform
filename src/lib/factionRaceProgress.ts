/**
 * Прогресс гонки фракций: сумма релевантных проводок казны за окно
 * с вычетом «флипа» одного и того же игрока (продажа → покупка).
 */
import { prisma } from "@/lib/prisma";
import {
  raceProgressLedgerWhere,
  RACE_EXEMPT_SOURCE_KEYS,
  RACE_PROGRESS_KIND_SET,
  RACE_PLAYER_BUY_KINDS,
  RACE_PLAYER_SALE_KINDS,
  type RaceLedgerSlim,
} from "@/lib/factionRaceCanon";

function lotIdFromAuctionSourceKey(kind: string, sourceKey: string): string | null {
  if (kind === "auction_sale") {
    // auction_sale:${lotId}
    const parts = sourceKey.split(":");
    return parts[1] || null;
  }
  if (kind === "auction_bid") {
    // auction_bid:${lotId}:${factionId}:${amount}
    const parts = sourceKey.split(":");
    return parts[1] || null;
  }
  if (kind === "auction_refund" && sourceKey.startsWith("auction_refund:")) {
    // auction_refund:${lotId}:${factionId}
    const parts = sourceKey.split(":");
    return parts[1] || null;
  }
  return null;
}

function bidIdFromOutbidRefund(sourceKey: string): string | null {
  // auction_outbid_refund:${bidId}:${amount}:${ts}
  if (!sourceKey.startsWith("auction_outbid_refund:")) return null;
  return sourceKey.split(":")[1] || null;
}

/** Игрок лота для auction_* проводок (bid/refund/sale). */
async function resolveAuctionPlayers(
  entries: RaceLedgerSlim[]
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const lotIds = new Set<string>();
  const bidIds = new Set<string>();
  const byLotNeed: { id: string; lotId: string }[] = [];
  const byBidNeed: { id: string; bidId: string }[] = [];

  for (const e of entries) {
    if (
      e.kind !== "auction_bid" &&
      e.kind !== "auction_refund" &&
      e.kind !== "auction_sale"
    ) {
      continue;
    }
    if (e.kind === "auction_sale" && e.userId) {
      out.set(e.id, e.userId);
      continue;
    }
    const lotId = lotIdFromAuctionSourceKey(e.kind, e.sourceKey);
    if (lotId) {
      lotIds.add(lotId);
      byLotNeed.push({ id: e.id, lotId });
      continue;
    }
    const bidId = bidIdFromOutbidRefund(e.sourceKey);
    if (bidId) {
      bidIds.add(bidId);
      byBidNeed.push({ id: e.id, bidId });
    }
  }

  const lotUser = new Map<string, string>();
  if (lotIds.size) {
    const lots = await prisma.factionAuctionLot.findMany({
      where: { id: { in: [...lotIds] } },
      select: { id: true, userId: true },
    });
    for (const l of lots) lotUser.set(l.id, l.userId);
  }

  const bidLot = new Map<string, string>();
  if (bidIds.size) {
    const bids = await prisma.factionAuctionBid.findMany({
      where: { id: { in: [...bidIds] } },
      select: { id: true, lotId: true },
    });
    const missingLots = new Set<string>();
    for (const b of bids) {
      bidLot.set(b.id, b.lotId);
      if (!lotUser.has(b.lotId)) missingLots.add(b.lotId);
    }
    if (missingLots.size) {
      const lots = await prisma.factionAuctionLot.findMany({
        where: { id: { in: [...missingLots] } },
        select: { id: true, userId: true },
      });
      for (const l of lots) lotUser.set(l.id, l.userId);
    }
  }

  for (const { id, lotId } of byLotNeed) {
    const uid = lotUser.get(lotId);
    if (uid) out.set(id, uid);
  }
  for (const { id, bidId } of byBidNeed) {
    const lotId = bidLot.get(bidId);
    if (!lotId) continue;
    const uid = lotUser.get(lotId);
    if (uid) out.set(id, uid);
  }
  return out;
}

function playerKeyForEntry(
  e: RaceLedgerSlim,
  auctionPlayerById: Map<string, string>
): string | null {
  if (RACE_PLAYER_SALE_KINDS.has(e.kind) || e.kind === "transfer_out") {
    return e.userId || null;
  }
  if (
    e.kind === "auction_bid" ||
    e.kind === "auction_refund" ||
    e.kind === "auction_sale"
  ) {
    return auctionPlayerById.get(e.id) || e.userId || null;
  }
  return null;
}

/**
 * Сумма прогресса: только RACE_PROGRESS_KINDS;
 * флип (продажа → покупка того же) убирает сумму продаж из гонки.
 */
export function netRaceProgressByFaction(
  entries: RaceLedgerSlim[],
  auctionPlayerById: Map<string, string>
): Map<string, number> {
  const sumBy = new Map<string, number>();
  type FlipAcc = {
    sales: number;
    hasBuyOrder: boolean;
  };
  const flip = new Map<string, FlipAcc>();

  for (const e of entries) {
    if (RACE_EXEMPT_SOURCE_KEYS.has(e.sourceKey)) continue;
    if (RACE_PROGRESS_KIND_SET.has(e.kind)) {
      sumBy.set(e.factionId, (sumBy.get(e.factionId) || 0) + e.amount);
    }

    const playerId = playerKeyForEntry(e, auctionPlayerById);
    if (!playerId) continue;
    const key = `${e.factionId}\0${playerId}`;
    let acc = flip.get(key);
    if (!acc) {
      acc = { sales: 0, hasBuyOrder: false };
      flip.set(key, acc);
    }
    if (RACE_PLAYER_SALE_KINDS.has(e.kind)) {
      acc.sales += e.amount;
    } else if (RACE_PLAYER_BUY_KINDS.has(e.kind)) {
      if (e.kind === "transfer_out" || e.kind === "auction_bid") {
        acc.hasBuyOrder = true;
      }
    }
  }

  for (const [key, acc] of flip) {
    // Продали и купили того же — продажа уходит из гонки (покупка и так не в сумме).
    if (!(acc.sales > 0 && acc.hasBuyOrder)) continue;
    const factionId = key.split("\0")[0]!;
    sumBy.set(factionId, (sumBy.get(factionId) || 0) - acc.sales);
  }

  for (const [fid, v] of sumBy) {
    sumBy.set(fid, Math.max(0, Math.round(v)));
  }
  return sumBy;
}

/** Прогресс одной фракции за [start, end). */
export async function sumRaceProgress(
  factionId: string,
  start: Date,
  end: Date
): Promise<number> {
  const map = await raceProgressByFactionIds([factionId], start, end);
  return map.get(factionId) || 0;
}

/** Прогресс нескольких фракций за окно. */
export async function raceProgressByFactionIds(
  factionIds: string[],
  start: Date,
  end: Date
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const id of factionIds) out.set(id, 0);
  if (!factionIds.length) return out;

  const entries = (await prisma.factionLedgerEntry.findMany({
    where: raceProgressLedgerWhere(
      factionIds.length === 1 ? factionIds[0]! : { in: factionIds },
      start,
      end
    ),
    select: {
      id: true,
      factionId: true,
      kind: true,
      amount: true,
      userId: true,
      sourceKey: true,
      note: true,
    },
  })) as RaceLedgerSlim[];

  const auctionPlayers = await resolveAuctionPlayers(entries);
  const netted = netRaceProgressByFaction(entries, auctionPlayers);
  for (const id of factionIds) {
    out.set(id, netted.get(id) || 0);
  }
  return out;
}
