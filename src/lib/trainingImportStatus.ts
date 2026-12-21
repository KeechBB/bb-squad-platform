import { readFile } from "node:fs/promises";
import { join } from "node:path";

type TrainingRound = { legacyId: string; server: string; start: Date; end: Date };

/** Null means the archive/import pipeline has not yet certified this window. */
export function trainingRoundsForWindow(
  status: unknown,
  from: Date,
  until: Date,
): TrainingRound[] | null {
  if (!status || typeof status !== "object") return null;
  const { since, through, matches } = status as Record<string, unknown>;
  const timestamp = (x: unknown) => typeof x === "string" ? Date.parse(x) : NaN;
  if (!(timestamp(since) <= from.getTime() && timestamp(through) >= until.getTime()) ||
      !Array.isArray(matches)) return null;

  const rounds: TrainingRound[] = [];
  for (const raw of matches) {
    if (!raw || typeof raw !== "object") return null;
    const { start, end, excluded, legacyId, server } = raw;
    const began = timestamp(start);
    const finished = timestamp(end);
    if (!(finished > began) || typeof server !== "string" || !/^TR\d+$/.test(server)) return null;
    if (finished < from.getTime() || finished >= until.getTime() || excluded === true) continue;
    if (typeof legacyId !== "string" || !legacyId) return null;
    rounds.push({ legacyId, server, start: new Date(began), end: new Date(finished) });
  }
  return rounds;
}

export async function readTrainingRounds(from: Date, until: Date) {
  const root = process.env.BB_LOG_ARCHIVE_ROOT?.trim() || "/var/www/bb-squad-logs";
  try {
    return trainingRoundsForWindow(JSON.parse(await readFile(join(root, "training-import.json"), "utf8")), from, until);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      console.error("training import status unreadable", error);
    }
    return null;
  }
}
