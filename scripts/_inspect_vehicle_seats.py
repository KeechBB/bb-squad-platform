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

with SQRJ.open("rb") as fh:
    actors = next(ijson.items(fh, "actors"))
vehs = actors.get("vehicles") or []
print("actors.vehicles", len(vehs))
for v in vehs:
    print(v.get("class_name"), "guid", v.get("actor_guid"), "team", v.get("team"),
          "hp", v.get("health"), "t0", v.get("open_time_ms"), "t1", v.get("close_time_ms"),
          "xy", (round(num((v.get("initial_location") or {}).get("x")) or 0,1),
                 round(num((v.get("initial_location") or {}).get("y")) or 0,1)))

# SeatedPlayer events with group_path
seat_ev = []
health_by = defaultdict(list)
n=0
with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        n+=1
        pn = ev.get("property_name") or ""
        gp = ev.get("group_path") or ""
        actor = jint(ev.get("actor_guid"))
        t = jint(ev.get("t_ms")) or 0
        dec = ev.get("decoded") or {}
        if pn == "SeatedPlayer":
            if len(seat_ev) < 12:
                seat_ev.append({"t":t,"actor":actor,"gp":gp[:120],"dec":{k:dec.get(k) for k in ("bits","int_packed","boolean","string")}})
        if pn == "Health" and actor is not None:
            leaf = gp.rsplit(".",1)[-1].lower()
            if any(x in leaf for x in ("truck","jeep","logi","btr","bmp","tank","heli","matv","tigr","ural","m939","tapv","technical","mrap","util")):
                hp = num(dec.get("float32"))
                if hp is not None:
                    health_by[actor].append((t, hp, leaf[:40]))
        if n > 2000000: break

print("--- SeatedPlayer samples ---")
for s in seat_ev:
    print(s)
print("veh health actors", len(health_by))
for a, arr in list(health_by.items())[:5]:
    print("hp", a, "n", len(arr), "first", arr[0], "last", arr[-1])

# viewer vehicle class breakdown
d=json.loads(VIEWER.read_text(encoding="utf-8"))
vc=(d.get("tracks") or {}).get("vehicles") or []
print("viewer classes", Counter((v.get("class_name") or "")[:40] for v in vc))
print("viewer with >1 sample", sum(1 for v in vc if len(v.get("samples") or [])>1))
