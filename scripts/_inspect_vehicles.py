#!/usr/bin/env python3
"""Inspect vehicle tracks, health, seats/occupants in sqrj + viewer."""
from __future__ import annotations

import json
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path

import ijson

STEM = "bb_20261213_232238_Narva_AAS_v1"
SQRJ = Path(f"/opt/bb-replay/archive/{STEM}/match.sqrj.json")
VIEWER = Path(f"/var/www/bb-squad-platform/data/replays/{STEM}.json")


def num(v):
    if isinstance(v, Decimal):
        return float(v)
    if isinstance(v, (int, float)):
        return float(v)
    return None


def jint(v):
    n = num(v)
    return int(n) if n is not None else None


def main() -> None:
    d = json.loads(VIEWER.read_text(encoding="utf-8"))
    vehs = (d.get("tracks") or {}).get("vehicles") or []
    print("viewer vehicles", len(vehs))
    if vehs:
        print("sample keys", sorted(vehs[0].keys()))
        print("sample", {k: vehs[0].get(k) for k in vehs[0] if k != "samples"})
        print("samples n", len(vehs[0].get("samples") or []), "first", (vehs[0].get("samples") or [None])[0])

    with SQRJ.open("rb") as fh:
        actors = next(ijson.items(fh, "actors"))
    raw_v = actors.get("vehicles") or []
    print("raw actors.vehicles", len(raw_v))
    if raw_v:
        print("raw keys", sorted(raw_v[0].keys()))
        for v in raw_v[:3]:
            print(
                {
                    "cls": v.get("class_name"),
                    "guid": v.get("actor_guid"),
                    "team": v.get("team"),
                    "health": v.get("health"),
                    "t0": v.get("open_time_ms"),
                    "t1": v.get("close_time_ms"),
                    "loc": v.get("initial_location"),
                    "notes": v.get("notes"),
                }
            )

    with SQRJ.open("rb") as fh:
        tracks = next(ijson.items(fh, "tracks"))
    tv = (tracks.get("vehicles") or []) + (tracks.get("helicopters") or [])
    print("raw tracks vehicles+heli", len(tv))
    if tv:
        print("track keys", sorted(tv[0].keys()))
        s0 = (tv[0].get("samples") or [{}])[0]
        print("track sample keys", sorted(s0.keys()), s0)

    # property names on vehicle-ish leaves
    hits = Counter()
    seat_hits = Counter()
    n = 0
    samples = defaultdict(list)
    with SQRJ.open("rb") as fh:
        for ev in ijson.items(fh, "events.properties.item"):
            n += 1
            pn = ev.get("property_name") or ""
            leaf = ((ev.get("group_path") or "").rsplit(".", 1)[-1] or "").lower()
            is_veh = any(
                x in leaf
                for x in (
                    "truck",
                    "jeep",
                    "logi",
                    "btr",
                    "bmp",
                    "tank",
                    "heli",
                    "mrap",
                    "technical",
                    "vehicle",
                    "matv",
                    "tigr",
                    "ural",
                    "m939",
                    "tapv",
                )
            )
            if not is_veh:
                continue
            if any(
                x in pn.lower()
                for x in (
                    "health",
                    "seat",
                    "occup",
                    "passenger",
                    "driver",
                    "crew",
                    "team",
                    "owner",
                )
            ):
                hits[pn] += 1
                if "seat" in pn.lower() or "occup" in pn.lower() or pn in (
                    "Driver",
                    "Passenger",
                    "Gunner",
                    "Seats",
                    "SeatOccupants",
                    "VehicleSeats",
                ):
                    seat_hits[pn] += 1
                    if len(samples[pn]) < 4:
                        samples[pn].append(
                            {
                                "t": jint(ev.get("t_ms")),
                                "actor": jint(ev.get("actor_guid")),
                                "leaf": leaf[:50],
                                "dec": ev.get("decoded"),
                            }
                        )
            if n > 2_000_000:
                break
    print("scanned", n)
    print("veh props", hits.most_common(40))
    print("seat-ish", seat_hits.most_common(30))
    for k, arr in samples.items():
        print("---", k)
        for s in arr[:2]:
            print(s)


if __name__ == "__main__":
    main()
