#!/usr/bin/env python3
from __future__ import annotations
import os

"""Rebuild player facing from ReplicatedMovement.rotation.yaw (all soldiers)."""

import json
from collections import defaultdict
from decimal import Decimal
from pathlib import Path

import ijson

STEM = os.environ.get("REPLAY_STEM", "bb_20261213_232238_Narva_AAS_v1")
SQRJ = Path(f"/opt/bb-replay/archive/{STEM}/match.sqrj.json")
PATHS = [
    Path(f"/var/www/bb-squad-platform/data/replays/{STEM}.json"),
    Path(f"/opt/bb-replay/archive/{STEM}/viewer.json"),
]


def num(v):
    if isinstance(v, Decimal):
        return float(v)
    if isinstance(v, (int, float)):
        return float(v)
    return None


def jint(v):
    n = num(v)
    return int(n) if n is not None else None


def round1(v: float) -> float:
    return round(float(v), 1)


def slim(arr, key, min_dt=120, min_d=2.5):
    arr = sorted(arr, key=lambda x: x["t"])
    out = []
    for s in arr:
        if not out:
            out.append(s)
            continue
        if s["t"] - out[-1]["t"] < min_dt and abs(s[key] - out[-1][key]) < min_d:
            out[-1] = s
            continue
        out.append(s)
    return out


def main() -> None:
    viewer = json.loads(PATHS[0].read_text(encoding="utf-8"))

    with SQRJ.open("rb") as fh:
        players_raw = list(ijson.items(fh, "players.item"))
    by_ps: dict[int, str] = {}
    actor_to_name: dict[int, str] = {}
    for p in players_raw:
        name = (p.get("name") or "").strip()
        if not name:
            continue
        ps = jint(p.get("player_state_guid"))
        if ps is not None:
            by_ps[ps] = name
        for key in ("soldier_guid", "current_pawn_guid"):
            g = jint(p.get(key))
            if g is not None:
                actor_to_name[g] = name

    facing: dict[str, list] = defaultdict(list)
    print("scan ReplicatedMovement yaw...")
    with SQRJ.open("rb") as fh:
        for ev in ijson.items(fh, "events.properties.item"):
            pn = ev.get("property_name") or ""
            actor = jint(ev.get("actor_guid"))
            t = jint(ev.get("t_ms")) or 0
            dec = ev.get("decoded") or {}
            if not isinstance(dec, dict):
                continue
            leaf = ((ev.get("group_path") or "").rsplit(".", 1)[-1] or "")
            low = leaf.lower()

            if actor is not None and actor in by_ps and pn in ("Soldier", "CurrentPawn"):
                pawn = jint(dec.get("int_packed"))
                if pawn:
                    actor_to_name[pawn] = by_ps[actor]

            # Broad Owner→pawn bind (needed for later kits / respawns)
            if actor is not None and pn == "Owner":
                owner = jint(dec.get("int_packed"))
                if owner in by_ps:
                    actor_to_name[actor] = by_ps[owner]

            if pn != "ReplicatedMovement":
                continue
            if "soldier" not in low:
                continue
            name = actor_to_name.get(actor) if actor is not None else None
            if not name:
                continue
            rm = dec.get("rep_movement")
            if not isinstance(rm, dict):
                continue
            rot = rm.get("rotation") or {}
            yaw = num(rot.get("yaw"))
            if yaw is None:
                continue
            facing[name].append({"t": t, "yaw": round1(yaw % 360)})

    counts = []
    for p in viewer.get("players") or []:
        name = p.get("name")
        arr = facing.get(name) or []
        if arr:
            p["facing"] = slim(arr, "yaw")
        else:
            p.pop("facing", None)
        counts.append((name, len(p.get("facing") or [])))

    counts.sort(key=lambda x: -x[1])
    print("facing players", sum(1 for _, n in counts if n > 0), "/", len(counts))
    print("top", counts[:8])
    print("low", [c for c in counts if c[1] < 5][:15])

    for path in PATHS:
        path.write_text(
            json.dumps(viewer, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        print("wrote", path, path.stat().st_size)


if __name__ == "__main__":
    main()
