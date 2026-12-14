#!/usr/bin/env python3
from __future__ import annotations
from decimal import Decimal
from pathlib import Path
import ijson, json

SQRJ = Path("/opt/bb-replay/archive/bb_20261213_232238_Narva_AAS_v1/match.sqrj.json")

def jint(v):
    if isinstance(v, Decimal): return int(v)
    if isinstance(v, (int, float)): return int(v)
    return None

# Dump FULL raw event keys for SeatedPlayer / SeatAttachSocket / VehicleSeats
n=0
samples={"SeatedPlayer":[], "SeatAttachSocket":[], "VehicleSeats":[], "SeatPawn":[], "SeatedSoldier":[]}
with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        n+=1
        pn=ev.get("property_name") or ""
        if pn not in samples: continue
        if len(samples[pn])>=3: 
            if all(len(v)>=3 for v in samples.values()): break
            continue
        # full event shallow
        samples[pn].append({k: ev.get(k) for k in ev.keys()})

for pn, arr in samples.items():
    print(f"\n==== {pn} ====")
    for s in arr:
        # stringify decimals
        print(json.dumps(s, default=str)[:1200])

# Also check if there's events.components or seat-specific actors in open/close
print("\n--- top-level sqrj keys ---")
with SQRJ.open("rb") as fh:
    # only keys
    import ijson as ij
    parser = ij.parse(fh)
    depth0=set()
    for prefix, event, value in parser:
        if event=="map_key" and prefix=="":
            depth0.add(value)
        if len(depth0)>20: break
print(depth0)
