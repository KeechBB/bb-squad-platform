#!/usr/bin/env python3
from __future__ import annotations
import json
from collections import Counter
from decimal import Decimal
from pathlib import Path
import ijson

SQRJ = Path("/opt/bb-replay/archive/bb_20261213_232238_Narva_AAS_v1/match.sqrj.json")
VIEWER = Path("/var/www/bb-squad-platform/data/replays/bb_20261213_232238_Narva_AAS_v1.json")

def num(v):
    if isinstance(v, Decimal): return float(v)
    if isinstance(v, (int, float)): return float(v)
    return None
def jint(v):
    n=num(v); return int(n) if n is not None else None

d=json.loads(VIEWER.read_text(encoding="utf-8"))
for name in ("DirecTor","Jopllik","CAT"):
    p=next((x for x in d["players"] if x.get("name")==name), None)
    if not p:
        print(name, "missing"); continue
    h=p.get("health") or []
    print(name, "hp_n", len(h), "first", h[:2], "last", h[-2:], "status", (p.get("status") or [])[:4])

# Rotation / ShotDirection decode samples
want={"Current Rotation","Rotation","ShotDirection","RemoteViewPitch16","ControlRotation"}
samples={k:[] for k in want}
n=0
with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        n+=1
        pn=ev.get("property_name") or ""
        if pn not in want: continue
        if len(samples[pn])>=4: continue
        samples[pn].append({
            "t": jint(ev.get("t_ms")),
            "actor": jint(ev.get("actor_guid")),
            "leaf": ((ev.get("group_path") or "").rsplit(".",1)[-1]),
            "dec": ev.get("decoded"),
        })
        if all(len(v)>=4 for v in samples.values()):
            break
        if n>3_000_000: break
for k,v in samples.items():
    print("---", k, "n_shown", len(v))
    for s in v[:2]:
        print(s)

# kills with killer
with SQRJ.open("rb") as fh:
    kills=list(ijson.items(fh, "events.kills.item"))
print("kills", len(kills), "with killer", sum(1 for k in kills if k.get("killer_name")), "incap", sum(1 for k in kills if k.get("was_incap")))
print("sample with killer", next((k for k in kills if k.get("killer_name")), None))

# damage-like events?
hits=Counter()
n=0
with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        n+=1
        pn=(ev.get("property_name") or "")
        if any(x in pn.lower() for x in ("damage","wound","bleed","hit","armor","health")):
            hits[pn]+=1
        if n>2_000_000: break
print("damage-ish", hits.most_common(25))
