#!/usr/bin/env python3
from __future__ import annotations
from collections import defaultdict
from decimal import Decimal
from pathlib import Path
import ijson, json

SQRJ = Path("/opt/bb-replay/archive/bb_20261213_232238_Narva_AAS_v1/match.sqrj.json")
VIEWER = Path("/var/www/bb-squad-platform/data/replays/bb_20261213_232238_Narva_AAS_v1.json")

def num(v):
    if isinstance(v, Decimal): return float(v)
    if isinstance(v, (int, float)): return float(v)
    return None
def jint(v):
    n = num(v)
    return int(n) if n is not None else None

v = json.loads(VIEWER.read_text(encoding="utf-8"))
rallies = [w for w in v["world"] if w.get("kind") == "rally"]
print("rallies", len(rallies))
guids = {jint(w.get("actor_guid")) for w in rallies}
guids.discard(None)

props = defaultdict(list)
with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        actor = jint(ev.get("actor_guid"))
        if actor not in guids:
            continue
        pn = ev.get("property_name") or ""
        if pn not in ("WaveSpawnStartTime", "ActivatedTime", "SpawnPoints", "bIsSpawningEnabled"):
            continue
        dec = ev.get("decoded") or {}
        props[pn].append({
            "t": jint(ev.get("t_ms")),
            "actor": actor,
            "f32": num(dec.get("float32")),
            "i32": jint(dec.get("int32")),
            "packed": jint(dec.get("int_packed")),
            "bool": dec.get("boolean"),
        })

for k, arr in props.items():
    print("---", k, "n", len(arr))
    for s in arr[:6]:
        print(s)
