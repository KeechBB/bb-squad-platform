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

print("actor categories:", sorted(actors.keys()))
for cat, arr in actors.items():
    if not isinstance(arr, list): continue
    names = Counter()
    for a in arr:
        cn = (a.get("class_name") or "")
        low = cn.lower()
        if any(x in low for x in ("truck","jeep","logi","btr","bmp","tank","heli","matv","tigr","ural","m939","tapv","technical","mrap","util","sa330","transport","wheeled","tracked")):
            names[cn] += 1
    if names:
        print(f"--- {cat} ({len(arr)}) vehicle-ish ---")
        for k,v in names.most_common(40):
            print(f"  {v} {k}")

# sample non-destroyed trucks from any category
print("\n--- live-ish samples ---")
for cat, arr in actors.items():
    if not isinstance(arr, list): continue
    for a in arr:
        cn = (a.get("class_name") or "")
        low = cn.lower()
        if "destroyed" in low or "obliterat" in low or "destroy" in low: continue
        if any(x in low for x in ("utiltruck","logi","m939","ural","matv","tigr","tapv","technical","mrap","btr80","btr82","bmp2","sa330")):
            print(cat, cn, "guid", a.get("actor_guid"), "team", a.get("team"),
                  "hp", a.get("health"), "t0", a.get("open_time_ms"), "t1", a.get("close_time_ms"),
                  "loc", a.get("initial_location"), "notes", (a.get("notes") or [])[:2])

# tracks vehicles raw
with SQRJ.open("rb") as fh:
    tracks = next(ijson.items(fh, "tracks"))
print("\ntrack cats", sorted(tracks.keys()) if isinstance(tracks, dict) else type(tracks))
for cat in ("vehicles","helicopters","unknown"):
    arr = (tracks or {}).get(cat) or []
    print(cat, len(arr))
    for t in arr[:8]:
        print(" ", t.get("class_name"), "guid", t.get("actor_guid"), "ps", t.get("player_state_guid"), "samples", len(t.get("samples") or []))

# ParentSeatComponent linking seat actor -> parent?
print("\n--- ParentSeatComponent with actor ---")
n=0; samples=[]
seat_parent = []
with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        n+=1
        pn = ev.get("property_name") or ""
        if pn == "ParentSeatComponent":
            actor = jint(ev.get("actor_guid"))
            dec = ev.get("decoded") or {}
            leaf = (ev.get("group_path") or "").rsplit(".",1)[-1]
            if len(samples)<8:
                samples.append({"t":jint(ev.get("t_ms")),"actor":actor,"leaf":leaf,"ip":dec.get("int_packed"),"bits":dec.get("bits")})
        if pn in ("SeatedPlayer","SeatedSoldier") and jint(ev.get("actor_guid")) is not None:
            if len(seat_parent)<15:
                seat_parent.append({"pn":pn,"t":jint(ev.get("t_ms")),"actor":jint(ev.get("actor_guid")),
                                    "ip":(ev.get("decoded") or {}).get("int_packed"),
                                    "bits":(ev.get("decoded") or {}).get("bits"),
                                    "gp":(ev.get("group_path") or "")[:80]})
        if n>2500000: break
print("ParentSeat samples", samples)
print("Seated* with actor", seat_parent)

# Health on non-destroyed vehicle class leaves
print("\n--- Health by leaf containing vehicle words ---")
n=0
hp_leaves=Counter(); hp_samples=[]
with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        n+=1
        if (ev.get("property_name") or "") != "Health": continue
        leaf=((ev.get("group_path") or "").rsplit(".",1)[-1]).lower()
        if any(x in leaf for x in ("truck","jeep","logi","btr","bmp","tank","heli","matv","tigr","ural","m939","tapv","technical","mrap","util","sa330","wheeled","tracked","vehicle")):
            hp_leaves[leaf]+=1
            if len(hp_samples)<10:
                hp_samples.append({"t":jint(ev.get("t_ms")),"actor":jint(ev.get("actor_guid")),"leaf":leaf[:50],
                                   "f":num((ev.get("decoded") or {}).get("float32"))})
        if n>2500000: break
print(hp_leaves.most_common(30))
print(hp_samples)
