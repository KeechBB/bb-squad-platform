import { promises as fs } from "node:fs";
import path from "node:path";
import { runPanelka, type PanelkaServer } from "@/lib/panelkaRcon";

export type FruitGardenStatus = {
  ok: boolean;
  key: "PB1";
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
};

const CACHE_PATH = path.join(
  process.cwd(),
  "data",
  "cache",
  "fruit-garden-status.json"
);
const CACHE_TTL_MS = 12_000;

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

function normalize(row: PanelkaServer | null | undefined): FruitGardenStatus {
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
    key: "PB1",
    name: String(row?.name || "Фруктовый сад").trim() || "Фруктовый сад",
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
  };
}

async function readCache(): Promise<FruitGardenStatus | null> {
  try {
    const raw = await fs.readFile(CACHE_PATH, "utf8");
    const data = JSON.parse(raw) as FruitGardenStatus & { cachedAt?: number };
    const age = Date.now() - Number(data.cachedAt || 0);
    if (!Number.isFinite(age) || age > CACHE_TTL_MS) return null;
    if (!data || data.key !== "PB1") return null;
    return data;
  } catch {
    return null;
  }
}

async function writeCache(data: FruitGardenStatus): Promise<void> {
  try {
    await fs.mkdir(path.dirname(CACHE_PATH), { recursive: true });
    const tmp = `${CACHE_PATH}.${process.pid}.tmp`;
    await fs.writeFile(
      tmp,
      JSON.stringify({ ...data, cachedAt: Date.now() }),
      "utf8"
    );
    await fs.rename(tmp, CACHE_PATH);
  } catch {
    /* ignore cache write */
  }
}

export async function getFruitGardenStatus(
  opts?: { force?: boolean }
): Promise<FruitGardenStatus> {
  if (!opts?.force) {
    const cached = await readCache();
    if (cached) return cached;
  }
  try {
    const data = (await runPanelka(["status", "PB1"], 25000)) as {
      ok?: boolean;
      servers?: PanelkaServer[];
    };
    const row = Array.isArray(data?.servers) ? data.servers[0] : null;
    const status = normalize(row);
    await writeCache(status);
    return status;
  } catch (e) {
    const cached = await readCache();
    if (cached) {
      return {
        ...cached,
        error: cached.error || (e instanceof Error ? e.message : "нет ответа"),
      };
    }
    return normalize({
      key: "PB1",
      name: "Фруктовый сад",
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
