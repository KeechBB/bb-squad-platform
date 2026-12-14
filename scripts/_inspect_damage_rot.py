#!/usr/bin/env python3
from __future__ import annotations
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path
import ijson

SQRJ = Path("/opt/bb-replay/archive/bb_20261213_232238_Narva_AAS_v1/match.sqrj.json")

def num(v):
    if isinstance(v, Decimal): return float(v)
    if isinstance(v, (int, float)): return float(v)
    return None
def jint(v):
    n=num(v); return int(n) if n is not None else None

# sample ActualDamage / DamageCauser / DamageTypeClass / HitInfo / bIsWounded
want = {"ActualDamage","DamageCauser","DamageTypeClass","HitInfo","bIsWounded","bIsBleeding","bWounded","Rotation","ShotDirection"}
samples = {k:[] for k in want}
# also check events top-level keys
with SQRJ.open("rb") as fh:
    # peek event group names via first properties only
    n=0
    for ev in ijson.items(fh, "events.properties.item"):
        n+=1
        pn=ev.get("property_name") or ""
        if pn in want and len(samples[pn]) < 6:
            samples[pn].append({
                "t": jint(ev.get("t_ms")),
                "actor": jint(ev.get("actor_guid")),
                "leaf": ((ev.get("group_path") or "").rsplit(".",1)[-1])[:60],
                "dec": ev.get("decoded"),
            })
        if n > 2_500_000:
            break
        if all(len(v) >= 5 for v in samples.values()):
            break
for k,v in samples.items():
    print("====", k)
    for s in v[:3]:
        print(s)

# Rotation distribution of int_packed
rots=Counter(); n=0
with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        if (ev.get("property_name") or "") != "Rotation":
            continue
        leaf=((ev.get("group_path") or "").rsplit(".",1)[-1] or "").lower()
        if "soldier" not in leaf and "bp_soldier" not in leaf:
            continue
        dec=ev.get("decoded") or {}
        v=jint(dec.get("int_packed"))
        if v is not None:
            rots[v]+=1
        n+=1
        if n>=5000: break
print("soldier Rotation packed top", rots.most_common(15), "unique", len(rots), "n", n)
