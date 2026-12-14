#!/usr/bin/env python3
from decimal import Decimal
from pathlib import Path
import json
import ijson

SQRJ = Path("/opt/bb-replay/archive/bb_20261213_232238_Narva_AAS_v1/match.sqrj.json")


def jint(v):
    if isinstance(v, Decimal):
        v = float(v)
    if isinstance(v, (int, float)):
        return int(v)
    return None


vals = []
n = 0
with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        if (ev.get("property_name") or "") != "Rotation":
            continue
        leaf = ((ev.get("group_path") or "").rsplit(".", 1)[-1] or "").lower()
        if "soldier" not in leaf:
            continue
        v = jint((ev.get("decoded") or {}).get("int_packed"))
        if v is not None:
            vals.append(v)
        n += 1
        if n >= 20000:
            break
print("rot n", len(vals), "min", min(vals), "max", max(vals))

causers = []
n = 0
with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        n += 1
        if (ev.get("property_name") or "") != "ActualDamage":
            continue
        d = ev.get("decoded") or {}
        hp = d.get("float32")
        if hp is not None and float(hp) > 1:
            causers.append((jint(ev.get("t_ms")), jint(ev.get("actor_guid")), float(hp)))
            if len(causers) >= 8:
                break
        if n > 800000:
            break
print("damage samples", causers[:8])

v = json.loads(
    Path(
        "/var/www/bb-squad-platform/data/replays/bb_20261213_232238_Narva_AAS_v1.json"
    ).read_text(encoding="utf-8")
)
radios = [w for w in v["world"] if w.get("kind") == "radio"]
print("radios", len(radios), "radius", set(w.get("radius_m") for w in radios))
