import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { formatDuration } from "@/lib/replayFormat";
import type {
  ReplayIndex,
  ReplayIndexEntry,
  ReplayPayload,
} from "@/lib/replayTypes";

export type {
  ReplayIndex,
  ReplayIndexEntry,
  ReplayPayload,
  ReplaySample,
  ReplayTrack,
} from "@/lib/replayTypes";
export { formatDuration };

function replaysDir(): string {
  return join(process.cwd(), "data", "replays");
}

/** Drop git/demo stubs (3-track Jensen nights) from the Keech list. */
const MIN_REPLAY_MS = 20 * 60 * 1000;
const MIN_REPLAY_TRACKS = 20;

function entryFromPayload(d: ReplayPayload, fileStem: string): ReplayIndexEntry {
  return {
    id: d.id || fileStem,
    title: d.title || d.layer,
    layer: d.layer,
    mapKey: d.mapKey || "Unknown",
    duration_ms: d.duration_ms,
    server: d.server,
    recordedAt: d.recordedAt,
    tracks_players: d.tracks?.players?.length || 0,
    players: (d.tracks?.players || []).map((t) => t.key),
  };
}

function isRealReplay(m: ReplayIndexEntry): boolean {
  return (
    (m.duration_ms || 0) >= MIN_REPLAY_MS &&
    (m.tracks_players || 0) >= MIN_REPLAY_TRACKS
  );
}

export function listReplays(): ReplayIndexEntry[] {
  const dir = replaysDir();
  if (!existsSync(dir)) return [];

  // Prefer live bb_*.json on disk — deploy reset used to restore a stub index.json
  // from git and hide Mutaha/Narva nights that still sat next to it.
  const fromDisk: ReplayIndexEntry[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith(".json") || f === "index.json") continue;
    try {
      const d = JSON.parse(
        readFileSync(join(dir, f), "utf-8")
      ) as ReplayPayload;
      fromDisk.push(entryFromPayload(d, f.replace(/\.json$/, "")));
    } catch {
      /* skip corrupt */
    }
  }
  const real = fromDisk.filter(isRealReplay);
  if (real.length) {
    real.sort((a, b) => {
      const ta = a.recordedAt || "";
      const tb = b.recordedAt || "";
      return tb.localeCompare(ta);
    });
    return real;
  }

  const indexPath = join(dir, "index.json");
  if (existsSync(indexPath)) {
    const idx = JSON.parse(readFileSync(indexPath, "utf-8")) as ReplayIndex;
    return (idx.matches || []).filter(isRealReplay);
  }
  return [];
}

export function getReplay(id: string): ReplayPayload | null {
  const safe = id.replace(/[^a-zA-Z0-9._-]/g, "");
  if (!safe || safe !== id) return null;
  const path = join(replaysDir(), `${safe}.json`);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf-8")) as ReplayPayload;
}
