#!/usr/bin/env python3
"""Inspect deployable health/owner/ammo/squad/lifetime fields in sqrj + viewer."""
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
    with SQRJ.open("rb") as fh:
        actors = next(ijson.items(fh, "actors"))
    deps = actors.get("deployables") or []
    print("deployables", len(deps))
    for d in deps[:3]:
        print("sample keys", sorted(d.keys()))
        print({k: d.get(k) for k in d if k != "notes"})

    # classify
    by = {"hab": [], "radio": [], "rally": []}
    for d in deps:
        cls = (d.get("class_name") or "").lower()
        if "rally" in cls:
            by["rally"].append(d)
        elif "radio" in cls:
            by["radio"].append(d)
        elif "hab" in cls or "bunker" in cls:
            by["hab"].append(d)
    for k, arr in by.items():
        print("---", k, len(arr))
        for d in arr[:2]:
            print(
                {
                    "cls": d.get("class_name"),
                    "guid": d.get("actor_guid"),
                    "team": d.get("team"),
                    "owner": d.get("owner"),
                    "health": d.get("health"),
                    "build_state": d.get("build_state"),
                    "t0": d.get("open_time_ms"),
                    "t1": d.get("close_time_ms"),
                    "notes": d.get("notes"),
                }
            )

    # property events for these guids
    guids = set()
    for arr in by.values():
        for d in arr:
            g = jint(d.get("actor_guid"))
            if g is not None:
                guids.add(g)

    props = Counter()
    health_samples = defaultdict(list)
    other_samples = defaultdict(list)
    n = 0
    with SQRJ.open("rb") as fh:
        for ev in ijson.items(fh, "events.properties.item"):
            n += 1
            actor = jint(ev.get("actor_guid"))
            if actor not in guids:
                continue
            pn = ev.get("property_name") or ""
            props[pn] += 1
            t = jint(ev.get("t_ms")) or 0
            dec = ev.get("decoded") or {}
            if pn == "Health":
                hp = num(dec.get("float32"))
                if hp is not None and len(health_samples[actor]) < 8:
                    health_samples[actor].append((t, hp))
            elif len(other_samples[(actor, pn)]) < 3:
                other_samples[(actor, pn)].append((t, {k: dec.get(k) for k in list(dec)[:6]}))
    print("scanned", n, "prop hits on deployable guids", sum(props.values()))
    print("prop names", props.most_common(40))
    for actor, samples in list(health_samples.items())[:4]:
        print("health", actor, samples)
    for (actor, pn), samples in list(other_samples.items())[:20]:
        if pn == "Health":
            continue
        print("other", actor, pn, samples)

    # viewer world currently
    v = json.loads(VIEWER.read_text(encoding="utf-8"))
    print("viewer world fields sample", (v.get("world") or [{}])[0])


if __name__ == "__main__":
    main()
