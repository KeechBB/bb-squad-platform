#!/usr/bin/env python3
from __future__ import annotations
import os

"""Extract player map-marker sessions from SQMapMarkerManagerComponent.

Replay LocationVector is not usable world UU (scalar lifetime-like floats).
We place each pin at the placer's position at create time, keep team/placer,
and let the viewer draw a hollow team-outlined diamond (not peh discs).
"""

from collections import defaultdict
from decimal import Decimal
from pathlib import Path
import json
import math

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


def pos_at(samples: list[dict], t: int) -> dict | None:
    best = None
    for s in samples:
        st = s.get("t")
        if st is None:
            continue
        if st <= t:
            best = s
        else:
            break
    return best


def facing_at(player: dict | None, t: int) -> float | None:
    if not player:
        return None
    arr = player.get("facing") or []
    best = None
    for s in arr:
        st = s.get("t")
        if st is None:
            continue
        if st <= t:
            best = s
        else:
            break
    if not best:
        return None
    yaw = best.get("yaw")
    return float(yaw) if yaw is not None else None


def resolve_team(player: dict | None) -> int | None:
    if not player:
        return None
    role = (player.get("role") or "").strip()
    pref = role.split("_")[0].upper() if role else ""
    if pref in ("RGF", "RUS", "VDV", "MEA"):
        return 1
    if pref in ("BAF", "USA", "USMC", "ADF", "CAF"):
        return 2
    tid = player.get("team_id")
    if tid == 1 or tid == 2:
        return int(tid)
    if tid == 0:
        return 1
    return None


def main() -> None:
    viewer = json.loads(PATHS[0].read_text(encoding="utf-8"))
    tracks = {
        t["key"]: t.get("samples") or []
        for t in (viewer.get("tracks") or {}).get("players") or []
    }
    players = {p["name"]: p for p in (viewer.get("players") or []) if p.get("name")}

    ps_name: dict[int, str] = {}
    with SQRJ.open("rb") as fh:
        for ev in ijson.items(fh, "events.properties.item"):
            if (ev.get("property_name") or "") != "PlayerNamePrivate":
                continue
            if "PlayerState" not in (ev.get("group_path") or ""):
                continue
            name = (ev.get("decoded") or {}).get("string")
            guid = jint(ev.get("actor_guid"))
            if name and guid is not None:
                ps_name[guid] = name

    by_mgr: dict[int, list] = defaultdict(list)
    with SQRJ.open("rb") as fh:
        for ev in ijson.items(fh, "events.properties.item"):
            if "SQMapMarkerManager" not in (ev.get("group_path") or ""):
                continue
            actor = jint(ev.get("actor_guid"))
            if actor is None:
                continue
            by_mgr[actor].append(ev)

    markers: list[dict] = []
    for actor, arr in by_mgr.items():
        placer = ps_name.get(actor + 1)
        if not placer:
            continue
        pl = players.get(placer)
        team = resolve_team(pl)
        squad = pl.get("squad_id") if pl else None

        # DRV countdown ≈ marker lifetime (1→0). New series = new pin.
        series: list[tuple[int, float]] = []
        for ev in arr:
            if (ev.get("property_name") or "") != "DistanceRotationVector":
                continue
            t = jint(ev.get("t_ms")) or 0
            if t < 1000:
                continue
            f = num((ev.get("decoded") or {}).get("float32"))
            if f is None:
                continue
            series.append((t, f))

        if not series:
            continue

        starts: list[tuple[int, int | None]] = []
        prev_t = None
        i = 0
        while i < len(series):
            t0, f0 = series[i]
            if prev_t is None or t0 - prev_t > 8000:
                if f0 > 0.5:
                    # find end: last sample before gap or f≈0
                    t1 = None
                    j = i
                    while j < len(series):
                        tj, fj = series[j]
                        if j > i and tj - series[j - 1][0] > 8000:
                            break
                        t1 = tj
                        if fj < 0.05:
                            break
                        j += 1
                    starts.append((t0, t1))
                    i = max(i + 1, j)
                    prev_t = series[min(i, len(series) - 1)][0]
                    continue
            prev_t = t0
            i += 1

        for t0, t1 in starts:
            sample = pos_at(tracks.get(placer) or [], t0)
            if not sample or sample.get("x") is None or sample.get("y") is None:
                continue
            x = float(sample["x"])
            y = float(sample["y"])
            # Nudge off the player badge along facing (or NE) so pin is visible.
            yaw = facing_at(pl, t0)
            if yaw is not None:
                rad = math.radians(yaw)
                x += math.cos(rad) * 1800.0  # ~18 m
                y += math.sin(rad) * 1800.0
            else:
                x += 1200.0
                y -= 1200.0

            # Asset / squad hints near create
            asset = None
            uid = None
            for ev in arr:
                te = jint(ev.get("t_ms")) or 0
                if abs(te - t0) > 400:
                    continue
                pn = ev.get("property_name") or ""
                dec = ev.get("decoded") or {}
                if pn == "MapMarkerDataAsset":
                    asset = jint(dec.get("int_packed"))
                if pn == "UniqueID":
                    uid = jint(dec.get("int_packed"))
                if pn == "SquadId":
                    sq = jint(dec.get("int_packed"))
                    if sq and 0 < sq < 50:
                        squad = sq

            markers.append(
                {
                    "kind": "marker",
                    "class_name": "SQMapMarker",
                    "team": team,
                    "x": round(x, 1),
                    "y": round(y, 1),
                    "t0": t0,
                    "t1": t1,
                    "placed_by": placer,
                    "squad_id": squad,
                    "actor_guid": actor,
                    "marker_uid": uid,
                    "marker_asset": asset,
                }
            )

    # Drop previous marker rows, append fresh
    world = [
        w
        for w in (viewer.get("world") or [])
        if (w.get("kind") or "") != "marker"
        and "MapMarker" not in (w.get("class_name") or "")
    ]
    world.extend(markers)
    viewer["world"] = world

    text = json.dumps(viewer, ensure_ascii=False, separators=(",", ":"))
    for path in PATHS:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
        print("wrote", path, "markers", len(markers), "world", len(world))

    for m in markers:
        print(
            f"  {m['t0']}-{m['t1']} team={m['team']} by={m['placed_by']} "
            f"xy=({m['x']},{m['y']}) sq={m['squad_id']}"
        )


if __name__ == "__main__":
    main()
