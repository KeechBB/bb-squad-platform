#!/usr/bin/env python3
from __future__ import annotations
from collections import Counter, defaultdict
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
    n=num(v); return int(n) if n is not None else None

# 1) top-level events keys
with SQRJ.open("rb") as fh:
    events = next(ijson.items(fh, "events"))
print("events keys", sorted(events.keys()) if isinstance(events, dict) else type(events))
for k,v in (events.items() if isinstance(events, dict) else []):
    if isinstance(v, list):
        print(f"  {k}: list {len(v)}", (v[0] if v else None))
    elif isinstance(v, dict):
        print(f"  {k}: dict keys", list(v.keys())[:20], "lens", {kk: (len(vv) if isinstance(vv,list) else type(vv).__name__) for kk,vv in list(v.items())[:12]})

# 2) property names related to damage/kill/weapon
n=0
pn_hits=Counter()
samples=defaultdict(list)
with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        n+=1
        pn=ev.get("property_name") or ""
        low=pn.lower()
        if any(x in low for x in ("damage","kill","death","weapon","causer","instigator","wound","incap","bleed","teamkill","score")):
            pn_hits[pn]+=1
            if len(samples[pn])<3:
                samples[pn].append({
                    "t": jint(ev.get("t_ms")),
                    "actor": jint(ev.get("actor_guid")),
                    "leaf": ((ev.get("group_path") or "").rsplit(".",1)[-1])[:50],
                    "dec": {k:ev.get("decoded",{}).get(k) for k in ("bits","int_packed","float32","string","boolean")},
                    "gp": (ev.get("group_path") or "")[:100],
                })
        if n>2000000: break
print("\ncombat-ish props", pn_hits.most_common(40))
for pn,_ in pn_hits.most_common(15):
    print(f"\n=== {pn} ===")
    for s in samples[pn]:
        print(s)

# 3) game_state / kills in sqrj if any
with SQRJ.open("rb") as fh:
    try:
        gs=next(ijson.items(fh, "game_state"))
        print("\ngame_state keys", list(gs.keys())[:30] if isinstance(gs,dict) else type(gs))
    except Exception as e:
        print("no game_state", e)

# 4) viewer kills time distribution
d=json.loads(VIEWER.read_text())
ks=d["events"]["kills"]
print("\nkills t_ms histogram buckets")
c=Counter((k.get("t_ms") or 0)//60000 for k in ks)
print(sorted(c.items())[:20], "... total", len(ks))
print("unique t_ms", len({k.get("t_ms") for k in ks}), "at t=16", sum(1 for k in ks if k.get("t_ms")==16))
