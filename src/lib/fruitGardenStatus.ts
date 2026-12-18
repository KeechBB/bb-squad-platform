import { promises as fs } from "node:fs";
import path from "node:path";
import {
  readPanelkaRosterDiskCache,
  runPanelka,
  type PanelkaServer,
} from "@/lib/panelkaRcon";

export type FruitGardenKey = "PB1" | "PB2";

export type FruitGardenStatus = {
  ok: boolean;
  key: FruitGardenKey;
  name: string;
  map: string;
  layer: string;
  mode: string | null;
  players: number;
  maxPlayers: number;
  queue: number;
  fillPct: number;
  roundSec: number | null;
  roundMin: number | null;
  matchState: string | null;
  live: boolean;
  updatedAt: string;
  error: string | null;
  roster: string[];
};

function rosterNames(key: FruitGardenKey, maxAgeSec = 90): string[] {
  const cached = readPanelkaRosterDiskCache(key, maxAgeSec);
  if (!cached) return [];
  const names: string[] = [];
  for (const team of cached.teams as {
    squads?: { players?: { name?: string }[] }[];
    loose?: { name?: string }[];
  }[]) {
    for (const sq of team.squads || []) {
      for (const p of sq.players || []) {
        const name = String(p?.name || "").trim();
        if (name) names.push(name);
      }
    }
    for (const p of team.loose || []) {
      const name = String(p?.name || "").trim();
      if (name) names.push(name);
    }
  }
  return names;
}

const rosterRefresh = new Set<FruitGardenKey>();

function refreshRosterInBackground(key: FruitGardenKey) {
  if (rosterRefresh.has(key)) return;
  rosterRefresh.add(key);
  void runPanelka(["roster", key], 12000)
    .catch(() => null)
    .finally(() => {
      rosterRefresh.delete(key);
    });
}

async function withRoster(status: FruitGardenStatus): Promise<FruitGardenStatus> {
  let roster = rosterNames(status.key);
  if (!roster.length && status.players > 0) {
    // Last names stay on screen while RCON refreshes. The request itself does not wait.
    roster = rosterNames(status.key, 15 * 60);
    refreshRosterInBackground(status.key);
  }
  return { ...status, roster };
}

const CACHE_DIR = path.join(process.cwd(), "data", "cache");
const CACHE_TTL_MS = 8_000;
const CACHE_STALE_MS = 60_000;

function cachePath(key: FruitGardenKey): string {
  return path.join(
    CACHE_DIR,
    key === "PB1" ? "fruit-garden-status.json" : "fruit-garden-status-pb2.json"
  );
}

export function parseFruitGardenKey(raw: string | null | undefined): FruitGardenKey {
  const k = String(raw || "")
    .trim()
    .toUpperCase();
  if (k === "PB2" || k === "2" || k === "TPUB2") return "PB2";
  return "PB1";
}

function layerMode(layer: string): string | null {
  const l = String(layer || "").toLowerCase();
  if (!l) return null;
  if (l.includes("seed")) return "Seed";
  if (l.includes("skirmish")) return "Skirmish";
  if (l.includes("invasion")) return "Invasion";
  if (l.includes("raas")) return "RAAS";
  if (l.includes("aas")) return "AAS";
  if (l.includes("tc")) return "TC";
  return null;
}

function defaultName(key: FruitGardenKey): string {
  return key === "PB2" ? "Фруктовый сад #2" : "Фруктовый сад";
}

function normalize(
  key: FruitGardenKey,
  row: PanelkaServer | null | undefined
): FruitGardenStatus {
  const players = Math.max(0, Number(row?.players) || 0);
  const maxPlayers = Math.max(1, Number(row?.maxPlayers) || 100);
  const queue = Math.max(0, Number(row?.queue) || 0);
  const roundSec =
    row?.roundSec == null || !Number.isFinite(Number(row.roundSec))
      ? null
      : Math.max(0, Math.floor(Number(row.roundSec)));
  const map = String(row?.map || "—").trim() || "—";
  const layer = String(row?.layer || "").trim();
  const err = row?.error ? String(row.error) : null;
  return {
    ok: !err,
    key,
    name: String(row?.name || defaultName(key)).trim() || defaultName(key),
    map,
    layer,
    mode: layerMode(layer),
    players,
    maxPlayers,
    queue,
    fillPct: Math.max(0, Math.min(100, Math.round((players / maxPlayers) * 100))),
    roundSec,
    roundMin: roundSec == null ? null : Math.floor(roundSec / 60),
    matchState: row?.matchState ? String(row.matchState) : null,
    live: !err && map !== "нет ответа",
    updatedAt: new Date().toISOString(),
    error: err,
    roster: [],
  };
}

async function readCache(key: FruitGardenKey): Promise<FruitGardenStatus | null> {
  try {
    const raw = await fs.readFile(cachePath(key), "utf8");
    const data = JSON.parse(raw) as FruitGardenStatus & { cachedAt?: number };
    const age = Date.now() - Number(data.cachedAt || 0);
    if (!Number.isFinite(age) || age > CACHE_STALE_MS) return null;
    if (!data || data.key !== key) return null;
    return data;
  } catch {
    return null;
  }
}

async function writeCache(data: FruitGardenStatus): Promise<void> {
  try {
    await fs.mkdir(CACHE_DIR, { recursive: true });
    const file = cachePath(data.key);
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(
      tmp,
      JSON.stringify({ ...data, cachedAt: Date.now() }),
      "utf8"
    );
    await fs.rename(tmp, file);
  } catch {
    /* ignore cache write */
  }
}

export async function getFruitGardenStatus(
  opts?: { force?: boolean; key?: FruitGardenKey | string | null }
): Promise<FruitGardenStatus> {
  const key = parseFruitGardenKey(opts?.key);
  if (!opts?.force) {
    const cached = await readCache(key);
    if (cached) {
      const age = Date.now() - Number((cached as FruitGardenStatus & { cachedAt?: number }).cachedAt || 0);
      if (age > CACHE_TTL_MS) {
        void refreshFruitGarden(key);
      }
      return withRoster(cached);
    }
  }
  return refreshFruitGarden(key);
}

const refreshing = new Map<FruitGardenKey, Promise<FruitGardenStatus>>();

async function refreshFruitGarden(key: FruitGardenKey): Promise<FruitGardenStatus> {
  const pending = refreshing.get(key);
  if (pending) return pending;
  const job = refreshFruitGardenNow(key).finally(() => {
    refreshing.delete(key);
  });
  refreshing.set(key, job);
  return job;
}

async function refreshFruitGardenNow(key: FruitGardenKey): Promise<FruitGardenStatus> {
  try {
    const data = (await runPanelka(["status", key], 25000)) as {
      ok?: boolean;
      servers?: PanelkaServer[];
    };
    const row = Array.isArray(data?.servers) ? data.servers[0] : null;
    const status = normalize(key, row);
    await writeCache(status);
    return withRoster(status);
  } catch (e) {
    const cached = await readCache(key);
    if (cached) {
      return withRoster({
        ...cached,
        error: cached.error || (e instanceof Error ? e.message : "нет ответа"),
      });
    }
    return normalize(key, {
      key,
      name: defaultName(key),
      map: "нет ответа",
      layer: "",
      players: 0,
      maxPlayers: 100,
      queue: 0,
      uptimeSec: null,
      roundSec: null,
      matchState: null,
      error: e instanceof Error ? e.message : "нет ответа",
    });
  }
}
