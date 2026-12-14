/**
 * Disk + mem cache for /api/public/kit-tiers.
 *
 * Under concurrent «pour» (many servers / home widgets) kitAveragesByTier +
 * kitRankAnalytics stampede Prisma and return HTTP 500. Same pattern as
 * publicRatingPageCache: single-flight rebuild + stale-while-revalidate.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import type { KitRankAnalytics, TierKitAvg } from "@/lib/squadRoles";

export type KitTiersPayload = {
  ok: true;
  tiers: TierKitAvg[];
  ranking: KitRankAnalytics;
  updatedAt: string;
  builtAt: string;
};

const FRESH_MS = Number(process.env.KIT_TIERS_CACHE_FRESH_MS || 120_000);
const STALE_MS = Number(process.env.KIT_TIERS_CACHE_STALE_MS || 900_000);

function cachePath(): string {
  return (
    process.env.KIT_TIERS_CACHE_PATH ||
    path.join(process.cwd(), "data", "cache", "kit-tiers.json")
  );
}

let mem: { at: number; data: KitTiersPayload } | null = null;
let inflight: Promise<KitTiersPayload> | null = null;

async function readDisk(): Promise<KitTiersPayload | null> {
  try {
    const raw = await fs.readFile(cachePath(), "utf8");
    const data = JSON.parse(raw) as KitTiersPayload;
    if (!data?.ok || !Array.isArray(data.tiers) || !data.ranking || !data.builtAt) {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

async function writeDisk(data: KitTiersPayload): Promise<void> {
  const file = cachePath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data), "utf8");
  await fs.rename(tmp, file);
}

function ageMs(data: KitTiersPayload): number {
  const t = Date.parse(data.builtAt);
  if (!Number.isFinite(t)) return Number.POSITIVE_INFINITY;
  return Date.now() - t;
}

async function rebuild(): Promise<KitTiersPayload> {
  const { kitAveragesByTier, kitRankAnalytics } = await import(
    "@/lib/squadRoles"
  );
  const [tiers, ranking] = await Promise.all([
    kitAveragesByTier(),
    kitRankAnalytics(),
  ]);
  const now = new Date().toISOString();
  const data: KitTiersPayload = {
    ok: true,
    tiers,
    ranking,
    updatedAt: now,
    builtAt: now,
  };
  mem = { at: Date.now(), data };
  try {
    await writeDisk(data);
  } catch (e) {
    console.warn("[kitTiersCache] writeDisk failed", e);
  }
  return data;
}

function kickRefresh(): void {
  if (inflight) return;
  inflight = rebuild().finally(() => {
    inflight = null;
  });
}

/** Serve kit-tiers with SWR; never stampede Prisma on concurrent hits. */
export async function getKitTiersCached(): Promise<KitTiersPayload> {
  if (mem && ageMs(mem.data) <= FRESH_MS) {
    return mem.data;
  }

  const disk = mem?.data || (await readDisk());
  if (disk) {
    const age = ageMs(disk);
    if (age <= FRESH_MS) {
      mem = { at: Date.now(), data: disk };
      return disk;
    }
    if (age <= STALE_MS) {
      mem = { at: Date.now(), data: disk };
      kickRefresh();
      return disk;
    }
  }

  if (inflight) return inflight;
  inflight = rebuild().finally(() => {
    inflight = null;
  });
  try {
    return await inflight;
  } catch (e) {
    if (disk) {
      console.warn("[kitTiersCache] rebuild failed, serving stale", e);
      return disk;
    }
    throw e;
  }
}
