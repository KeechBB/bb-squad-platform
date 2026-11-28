/**
 * Мониторинг GameState >64 КБ (бесконечная загрузка при заходе).
 * Пишет scripts/watch_gamestate_bunch.py → data/ops/gamestate-bunch.json
 */
import { promises as fs } from "fs";
import path from "path";

export type GamestateBunchServer = {
  server: string;
  active: boolean;
  incident: boolean;
  lastErrorAt: number | null;
  lastBunchSize: number | null;
  lastLayer: string | null;
  errorsInWindow: number;
  limitBytes: number;
};

export type GamestateBunchEvent = {
  t: number;
  server: string;
  count: number;
  bunchSize: number;
  layer: string | null;
  limitBytes: number;
};

export type GamestateBunchStatus = {
  updatedAt: number;
  limitBytes: number;
  limitKb: number;
  quietSec: number;
  servers: GamestateBunchServer[];
  events: GamestateBunchEvent[];
  note: string;
};

const REL = path.join("data", "ops", "gamestate-bunch.json");

export function gamestateBunchPath(): string {
  return path.join(process.cwd(), REL);
}

export async function readGamestateBunchStatus(): Promise<GamestateBunchStatus | null> {
  try {
    const raw = await fs.readFile(gamestateBunchPath(), "utf8");
    const data = JSON.parse(raw) as GamestateBunchStatus;
    if (!data || !Array.isArray(data.servers)) return null;
    return data;
  } catch {
    return null;
  }
}
