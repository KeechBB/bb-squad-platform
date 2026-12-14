#!/usr/bin/env python3
from __future__ import annotations
import os

"""Densify player position tracks to ~0.5s heartbeat.

Unreal only replicates movement when the pawn moves (or rarely while idle),
so viewer tracks have multi-second gaps while standing still. Fill those with
lerp samples every STEP_MS. Large teleports (respawn / vehicle hop) are left
as a single jump so freeze/respawn logic still sees them.
"""

import json
import math
from pathlib import Path

STEM = os.environ.get("REPLAY_STEM", "bb_20261213_232238_Narva_AAS_v1")
PATHS = [
    Path(f"/var/www/bb-squad-platform/data/replays/{STEM}.json"),
    Path(f"/opt/bb-replay/archive/{STEM}/viewer.json"),
]

STEP_MS = 500
# ~80 m in Unreal units — same ballpark as UI respawn teleport break
TELEPORT_UU = 8000.0


def densify(samples: list[dict]) -> list[dict]:
    if len(samples) < 2:
        return samples
    out: list[dict] = [samples[0]]
    for nxt in samples[1:]:
        prev = out[-1]
        t0 = int(prev["t"])
        t1 = int(nxt["t"])
        dt = t1 - t0
        if dt <= STEP_MS:
            out.append(nxt)
            continue
        dx = float(nxt["x"]) - float(prev["x"])
        dy = float(nxt["y"]) - float(prev["y"])
        dist = math.hypot(dx, dy)
        if dist >= TELEPORT_UU:
            # Keep the hard edge (HAB / seat hop)
            out.append(nxt)
            continue
        # Heartbeat: lerp every STEP_MS while the pawn is continuous
        t = t0 + STEP_MS
        while t < t1:
            u = (t - t0) / dt
            out.append(
                {
                    "t": t,
                    "x": round(float(prev["x"]) + dx * u, 1),
                    "y": round(float(prev["y"]) + dy * u, 1),
                    "z": round(
                        float(prev.get("z") or 0)
                        + (float(nxt.get("z") or 0) - float(prev.get("z") or 0)) * u,
                        1,
                    ),
                }
            )
            t += STEP_MS
        out.append(nxt)
    return out


def main() -> None:
    added_total = 0
    tracks_n = 0
    for path in PATHS:
        if not path.exists():
            print("skip missing", path)
            continue
        d = json.loads(path.read_text(encoding="utf-8"))
        players = (d.get("tracks") or {}).get("players") or []
        for tr in players:
            before = tr.get("samples") or []
            after = densify(before)
            added_total += max(0, len(after) - len(before))
            tr["samples"] = after
            tracks_n += 1
        path.write_text(
            json.dumps(d, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        print("wrote", path, "tracks", tracks_n, "added_samples", added_total)


if __name__ == "__main__":
    main()
