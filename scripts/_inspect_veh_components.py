#!/usr/bin/env python3
from __future__ import annotations
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path
import ijson, json

SQRJ = Path("/opt/bb-replay/archive/bb_20261213_232238_Narva_AAS_v1/match.sqrj.json")

def num(v):
    if isinstance(v, Decimal): return float(v)
    if isinstance(v, (int, float)): return float(v)
    return None
def jint(v):
    n=num(v); return int(n) if n is not None else None

with SQRJ.open("rb") as fh:
    actors = next(ijson.items(fh, "actors"))

comps = actors.get("components") or []
print("components", len(comps))
# class name freq for vehicle-related
cnames = Counter((c.get("class_name") or "") for c in comps)
for k,v in cnames.most_common(60):
    low=k.lower()
    if any(x in low for x in ("truck","btr","bmp","heli","seat","vehicle","jeep","matv","util","ural","m939","sa330","wheeled","tracked","passenger","turret","driver")):
        print(f"  {v} {k}")

# Find BritUtilTruck / BP_BTR / BMP root chassis in components
print("\n--- chassis candidates ---")
for c in comps:
    cn=(c.get("class_name") or "")
    low=cn.lower()
    if "destroyed" in low or "obliterat" in low: continue
    if any(x in low for x in ("britutiltruck","bp_btr82","bp_btr80","bp_bmp2","sa330","m939","ural","matv")) and "turret" not in low and "pkt" not in low and "2a" not in low and "periscope" not in low and "passenger" not in low and "konkurs" not in low:
        print(cn, "guid", c.get("actor_guid"), "owner", c.get("owner"), "team", c.get("team"),
              "hp", c.get("health"), "t0", c.get("open_time_ms"), "t1", c.get("close_time_ms"),
              "loc", c.get("initial_location"), "notes", c.get("notes"))

# Also print any class containing UtilTruck without destroyed
print("\n--- any UtilTruck ---")
for c in comps:
    cn=(c.get("class_name") or "")
    if "utiltruck" in cn.lower() or "UtilTruck" in cn:
        print(cn, c.get("actor_guid"), c.get("initial_location"), c.get("open_time_ms"), c.get("close_time_ms"), c.get("health"), c.get("notes"))

# SeatAttachSocket strings by actor - map seat actors to socket names
print("\n--- SeatAttachSocket by actor ---")
n=0
sockets=defaultdict(list)
seat_actors=set()
with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        n+=1
        pn=ev.get("property_name") or ""
        actor=jint(ev.get("actor_guid"))
        if pn=="SeatAttachSocket" and actor is not None:
            s=(ev.get("decoded") or {}).get("string")
            if s and (not sockets[actor] or sockets[actor][-1][1]!=s):
                sockets[actor].append((jint(ev.get("t_ms")), s))
            seat_actors.add(actor)
        if n>500000: break  # early sockets often at spawn
print("seat actors with sockets", len(sockets))
for a, arr in list(sockets.items())[:20]:
    print(a, arr[:5])

# What class is actor 4236, 658, 652?
want={4236,658,652,812,816,814,452,456,680,706}
print("\n--- lookup specific guids ---")
for cat, arr in actors.items():
    if not isinstance(arr, list): continue
    for a in arr:
        g=a.get("actor_guid")
        if g in want:
            print(cat, a.get("class_name"), "guid", g, "owner", a.get("owner"), "team", a.get("team"),
                  "hp", a.get("health"), "loc", a.get("initial_location"), "t0", a.get("open_time_ms"), "t1", a.get("close_time_ms"))

# Owner field pattern for components - who owns seats?
print("\n--- seat-ish components sample ---")
for c in comps:
    cn=(c.get("class_name") or "").lower()
    if "seat" in cn or "passenger" in cn or "driver" in cn:
        print(c.get("class_name"), "guid", c.get("actor_guid"), "owner", c.get("owner"), "loc", c.get("initial_location"), "t0", c.get("open_time_ms"))
        if sum(1 for x in comps if "seat" in (x.get("class_name") or "").lower() or "passenger" in (x.get("class_name") or "").lower()) > 40:
            # print first 25 only
            pass
# limit print
shown=0
print("--- first 25 seat/passenger ---")
for c in comps:
    cn=(c.get("class_name") or "").lower()
    if "seat" in cn or "passenger" in cn:
        print(c.get("class_name"), "guid", c.get("actor_guid"), "owner", c.get("owner"), "t0", c.get("open_time_ms"), "t1", c.get("close_time_ms"))
        shown+=1
        if shown>=25: break
