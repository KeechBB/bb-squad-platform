#!/usr/bin/env python3
"""Map SeatedPlayer int_packed to player names."""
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

d=json.loads(VIEWER.read_text(encoding="utf-8"))

# Collect player-ish id fields from property events: PlayerName, PlayerState, UniqueId, etc.
n=0
name_by_actor={}
name_events=[]
ps_props=Counter()
# Also SquadId / TeamId on same actors as names
with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        n+=1
        pn=ev.get("property_name") or ""
        actor=jint(ev.get("actor_guid"))
        dec=ev.get("decoded") or {}
        if pn in ("PlayerName","PlayerNameRP","NickName","Name","PlayerNameRaw"):
            s=dec.get("string")
            if s and actor is not None:
                name_by_actor[actor]=s
                if len(name_events)<5:
                    name_events.append((pn, actor, s, jint(ev.get("t_ms"))))
            ps_props[pn]+=1
        if pn in ("UniqueId","SteamID","EOSID","PlayerId","SquadId","TeamId","TeamNumber"):
            ps_props[pn]+=1
        if n>800000: break

print("name_by_actor", len(name_by_actor), "sample", list(name_by_actor.items())[:8])
print("name_events", name_events)
print("ps_props", ps_props.most_common(20))

# SeatedPlayer ips vs name actors
seated=[]
n=0
with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        n+=1
        if (ev.get("property_name") or "")!="SeatedPlayer": continue
        seated.append({
            "t": jint(ev.get("t_ms")),
            "veh": jint(ev.get("actor_guid")),
            "ip": jint((ev.get("decoded") or {}).get("int_packed")),
            "bits": (ev.get("decoded") or {}).get("bits"),
        })
print("seated", len(seated))
ips=sorted({s["ip"] for s in seated if s["ip"]})
print("unique ips", ips)
print("ips that are name actors", [i for i in ips if i in name_by_actor])

# Maybe SeatedPlayer is an index into a list, and Owner on vehicle is player controller
# Check Owner changes on vehicle 4236 alongside SeatedPlayer
print("\n--- Owner timeline on 4236/652/658 ---")
for want in (4236,652,658,5000):
    owners=[]
    n=0
    with SQRJ.open("rb") as fh:
        for ev in ijson.items(fh, "events.properties.item"):
            n+=1
            if jint(ev.get("actor_guid"))!=want: continue
            pn=ev.get("property_name") or ""
            if pn=="Owner":
                owners.append((jint(ev.get("t_ms")), jint((ev.get("decoded") or {}).get("int_packed"))))
            if pn=="SeatedPlayer":
                owners.append(("SEAT", jint(ev.get("t_ms")), jint((ev.get("decoded") or {}).get("int_packed"))))
    print(want, "owner/seat events", owners[:30], "... total", len(owners))

# Full property name dump for actor 4236 first 200 props after spawn
print("\n--- props on 4236 around first seat ---")
props=[]
n=0
with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        n+=1
        if jint(ev.get("actor_guid"))!=4236: continue
        t=jint(ev.get("t_ms")) or 0
        if t<78349 or t>130000: continue
        pn=ev.get("property_name") or ""
        dec=ev.get("decoded") or {}
        props.append({
            "t":t,"pn":pn,
            "leaf":((ev.get("group_path") or "").rsplit(".",1)[-1])[:40],
            "ip":dec.get("int_packed"),"f":num(dec.get("float32")),
            "s":dec.get("string"),"bits":dec.get("bits"),
        })
        if len(props)>=80: break
for p in props:
    print(p)
