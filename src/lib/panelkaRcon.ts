import { spawn } from "child_process";
import fs from "fs";
import path from "path";

export type PanelkaServer = {
  key: string;
  name: string;
  map: string;
  layer: string;
  players: number;
  maxPlayers: number;
  /** Очередь входа (PublicQueue + ReservedQueue) */
  queue: number;
  /** Секунды с рестарта процесса SquadGameServer */
  uptimeSec?: number | null;
  /** Секунды с Match State → InProgress (если раунд идёт) */
  roundSec?: number | null;
  matchState?: string | null;
  /** Squad Dedicated Server steamapps buildid */
  buildId?: string | null;
  /** Слой из ShowNextMap, пусто если следующая карта не назначена */
  nextLayer?: string;
  error: string | null;
};

export type PanelkaGameVersionServer = {
  key: string;
  buildId?: string | null;
  stale?: boolean;
  unknown?: boolean;
};

export type PanelkaGameVersions = {
  ok?: boolean;
  appId?: string;
  appName?: string;
  steamBuildId?: string | null;
  steamTimeUpdated?: number | null;
  steamError?: string | null;
  servers?: PanelkaGameVersionServer[];
  anyStale?: boolean;
  error?: string;
};

export type PanelkaUpdateProgress = {
  ok?: boolean;
  key?: string;
  pct?: number | null;
  etaSec?: number | null;
  elapsedSec?: number | null;
  state?: string | null;
  done?: boolean;
  failed?: boolean;
  buildIdBefore?: string | null;
  buildIdNow?: string | null;
  targetBuildId?: string | null;
  steamcmdAlive?: boolean;
  serverAlive?: boolean;
  rawLine?: string;
  defaultApplied?: boolean;
  error?: string;
};

export type PanelkaPlayer = {
  id: number;
  name: string;
  steamId: string;
  team: string;
};

const KEYS = new Set(["TR1", "TR2", "TR3", "TR4", "PB1", "PB2"]);

function pythonBin(): string {
  return path.join(process.cwd(), "scripts", ".venv-collector", "bin", "python");
}

export function runPanelka(
  args: string[],
  timeoutMs = 35000,
  extra?: Record<string, unknown>
): Promise<unknown> {
  const script = path.join(process.cwd(), "scripts", "panelka_rcon.py");
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    if (extra && Object.keys(extra).length) {
      env.PANELKA_JSON = JSON.stringify(extra);
    }
    const child = spawn(pythonBin(), [script, ...args], {
      cwd: process.cwd(),
      env,
    });
    let out = "";
    let err = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("сервер не ответил вовремя"));
    }, timeoutMs);
    child.stdout.on("data", (chunk) => {
      out += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      err += String(chunk);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", () => {
      clearTimeout(timer);
      const text = out.trim();
      if (!text) {
        reject(new Error(err.trim() || "пустой ответ"));
        return;
      }
      try {
        resolve(JSON.parse(text));
        return;
      } catch {
        /* agent-sync noise may precede JSON — take last object line */
      }
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i -= 1) {
        const line = lines[i];
        if (!line.startsWith("{")) continue;
        try {
          resolve(JSON.parse(line));
          return;
        } catch {
          /* keep looking */
        }
      }
      reject(new Error(text.slice(0, 240)));
    });
  });
}

export function isPanelkaKey(key: string): boolean {
  return KEYS.has(key);
}

/** Plaza disk cache written by panelka_rcon.py — instant roster paint across PM2 workers. */
export function readPanelkaRosterDiskCache(
  key: string,
  maxAgeSec = 8
): { ok: true; teams: unknown[]; ms?: number; cached: true; cacheAge?: number; via?: string } | null {
  if (!isPanelkaKey(key)) return null;
  const file = path.join("/tmp/bb-panelka-roster-cache", `${key}.json`);
  try {
    const st = fs.statSync(file);
    const ageSec = (Date.now() - st.mtimeMs) / 1000;
    if (ageSec < 0 || ageSec > maxAgeSec) return null;
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as {
      ok?: boolean;
      teams?: unknown[];
      ms?: number;
      via?: string;
    };
    if (!raw?.ok || !Array.isArray(raw.teams)) return null;
    // Пустой диск-кэш не отдаём как «истину» — пусть сходим в agent (мигание UI).
    let people = 0;
    for (const team of raw.teams as { squads?: { players?: unknown[] }[]; loose?: unknown[] }[]) {
      for (const sq of team?.squads || []) people += (sq?.players || []).length;
      people += (team?.loose || []).length;
    }
    if (people === 0) return null;
    return {
      ok: true,
      teams: raw.teams,
      ms: raw.ms,
      via: raw.via,
      cached: true,
      cacheAge: Math.round(ageSec * 100) / 100,
    };
  } catch {
    return null;
  }
}
