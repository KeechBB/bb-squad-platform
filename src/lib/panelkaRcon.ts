import { spawn } from "child_process";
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
  error: string | null;
};

export type PanelkaPlayer = {
  id: number;
  name: string;
  steamId: string;
  team: string;
};

const KEYS = new Set(["TR1", "TR2", "TR3", "TR4", "TR5", "PB1"]);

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
