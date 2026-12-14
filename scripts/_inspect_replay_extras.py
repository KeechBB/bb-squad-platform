#!/usr/bin/env python3
"""Check HP coverage, track rotation, projectiles, kills, ConstructionPoints."""
from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

import ijson
from decimal import Decimal

STEM = "bb_20261213_232238_Narva_AAS_v1"
VIEWER = Path(f"/var/www/bb-squad-platform/data/replays/{STEM}.json")
SQRJ = Path(f"/opt/bb-replay/archive/{STEM}/match.sqrj.json")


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
    pls = d.get("players") or []
    with_hp = [p for p in pls if p.get("health")]
    no_hp = [p for p in pls if not p.get("health")]
    print("players", len(pls), "with_hp", len(with_hp), "no_hp", len(no_hp))
    print("no_hp names", [p.get("name") for p in no_hp[:20]])
    # sample health values extremes
    negs = 0
    for p in with_hp:
        for s in p["health"]:
            if s.get("hp", 0) < 0:
                negs += 1
                break
    print("players with negative hp samples", negs)

    tracks = (d.get("tracks") or {}).get("players") or []
    if tracks:
        s0 = (tracks[0].get("samples") or [{}])[0]
        print("track sample keys", sorted(s0.keys()))
    fx = (d.get("fx") or {}).get("projectiles") or []
    print("projectiles", len(fx), "kinds", Counter(p.get("kind") for p in fx))
    print("events keys", sorted((d.get("events") or {}).keys()) if isinstance(d.get("events"), dict) else type(d.get("events")))

    # sqrj: track fields, kills fields, ConstructionPoints, facing
    with SQRJ.open("rb") as fh:
        tracks_raw = next(ijson.items(fh, "tracks"))
    pt = (tracks_raw.get("players") or [])[:1]
    if pt:
        samp = (pt[0].get("samples") or [])[:1]
        print("raw track sample", samp[0] if samp else None)
        print("raw track keys", sorted(pt[0].keys()))

    with SQRJ.open("rb") as fh:
        kills = []
        for k in ijson.items(fh, "events.kills.item"):
            kills.append(k)
            if len(kills) >= 5:
                break
    print("kill sample keys", sorted(kills[0].keys()) if kills else None)
    print("kill sample", kills[0] if kills else None)

    # ConstructionPoints on deployables
    with SQRJ.open("rb") as fh:
        actors = next(ijson.items(fh, "actors"))
    deps = actors.get("deployables") or []
    guids = set()
    for dep in deps:
        cls = (dep.get("class_name") or "").lower()
        if "hab" in cls or "radio" in cls or "fob" in cls:
            g = jint(dep.get("actor_guid"))
            if g:
                guids.add(g)

    cp = Counter()
    yawish = Counter()
    muzzle = Counter()
    n = 0
    with SQRJ.open("rb") as fh:
        for ev in ijson.items(fh, "events.properties.item"):
            n += 1
            pn = (ev.get("property_name") or "")
            actor = jint(ev.get("actor_guid"))
            if actor in guids and pn == "ConstructionPoints":
                dec = ev.get("decoded") or {}
                cp[(actor, round(num(dec.get("float32")) or -1, 1))] += 1
            low = pn.lower()
            if any(x in low for x in ("yaw", "rotat", "aim", "view", "controlrot", "camer")):
                yawish[pn] += 1
            if any(x in low for x in ("muzzle", "fire", "shot", "trace", "suppress")):
                muzzle[pn] += 1
            if n > 2_500_000:
                break
    print("ConstructionPoints samples", list(cp.items())[:15])
    print("yawish props", yawish.most_common(20))
    print("muzzle props", muzzle.most_common(20))

    # kill count total + weapon fields
    with SQRJ.open("rb") as fh:
        allk = list(ijson.items(fh, "events.kills.item"))
    print("kills total", len(allk))
    if allk:
        keys = Counter()
        for k in allk:
            for kk in k:
                if k.get(kk) not in (None, "", [], {}):
                    keys[kk] += 1
        print("kill nonempty fields", keys.most_common())


if __name__ == "__main__":
    main()
