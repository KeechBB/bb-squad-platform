import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/prisma";
import {
  isPublicServerKey,
  publicMatchServerOrFilter,
  publicServerUiLabel,
} from "@/lib/squadServers";

export type PublicMatchRow = {
  id: string;
  endedAt: string;
  mapName: string;
  layerName: string | null;
  serverKey: string;
  serverLabel: string;
  faction1: string;
  faction1Side: string | null;
  score1: number;
  faction2: string;
  faction2Side: string | null;
  score2: number;
  winnerTeam: number;
  winnerName: string;
};

export type PublicMatchIngestEvent = {
  type?: string;
  at: string;
  serverKey?: string;
  mapName: string;
  layerName?: string | null;
  faction1: string;
  faction1Side?: string | null;
  score1: number;
  faction2: string;
  faction2Side?: string | null;
  score2: number;
  winnerTeam: number;
  winnerName: string;
};

export function publicServerLabel(serverKey: string): string {
  return publicServerUiLabel(serverKey) || serverKey || "—";
}

export function publicMatchEventKey(input: {
  serverKey: string;
  endedAt: Date;
  layerName: string | null | undefined;
  score1: number;
  score2: number;
}): string {
  const layer = (input.layerName || input.serverKey || "layer").trim();
  return [
    input.serverKey,
    String(input.endedAt.getTime()),
    layer,
    String(input.score1),
    String(input.score2),
  ].join("|");
}

export function isSeedLayer(layerName: string | null | undefined): boolean {
  // Только режим Seed: Tallil_Seed_v1 / OskilRiver_Seed_v1 / Oskil_Seed_v1.
  // НЕ AAS / RAAS / Invasion / Skirmish / TC / Jensen — даже если в строке
  // случайно мелькнуло слово seed (ротация, next layer, кэш).
  const raw = String(layerName || "").trim();
  if (!raw) return false;
  const l = raw.toLowerCase();
  if (/(^|_)(aas|raas|invasion|skirmish|tc)(_|$)/i.test(raw)) return false;
  if (/jensen/i.test(l)) return false;
  // «_» — word-char, поэтому не \bseed\b, а сегмент _Seed_ / Seed_ / _Seed
  return /(^|_)seed(_|$)/i.test(l);
}

async function listPublicMatchesUncached(limit = 500): Promise<PublicMatchRow[]> {
  const rows = await prisma.publicMatch.findMany({
    where: {
      OR: publicMatchServerOrFilter(),
    },
    orderBy: { endedAt: "desc" },
    take: Math.min(Math.max(limit, 1), 2000),
  });
  return rows.map((r) => ({
    id: r.id,
    endedAt: r.endedAt.toISOString(),
    mapName: r.mapName,
    layerName: r.layerName,
    serverKey: r.serverKey,
    serverLabel: publicServerLabel(r.serverKey),
    faction1: r.faction1,
    faction1Side: r.faction1Side,
    score1: r.score1,
    faction2: r.faction2,
    faction2Side: r.faction2Side,
    score2: r.score2,
    winnerTeam: r.winnerTeam,
    winnerName: r.winnerName,
  }));
}

export async function listPublicMatches(limit = 500): Promise<PublicMatchRow[]> {
  try {
    const cached = unstable_cache(
      () => listPublicMatchesUncached(limit),
      ["public-matches-list-v2", String(limit)],
      { revalidate: 90 }
    );
    return await cached();
  } catch (err) {
    // Фоновый tsx вне Next: кэш Next недоступен, читаем матчи напрямую.
    const msg = err instanceof Error ? err.message : String(err);
    if (/incrementalCache missing/i.test(msg)) {
      return listPublicMatchesUncached(limit);
    }
    throw err;
  }
}

export function normalizePublicMatchServerKey(
  key: string | null | undefined
): string | null {
  const k = (key || "").trim().toUpperCase();
  if (!k) return null;
  if (!isPublicServerKey(k)) return null;
  if (k === "PB1" || k === "PUB") return "TPUB1";
  if (k === "PB2") return "TPUB2";
  return k;
}
