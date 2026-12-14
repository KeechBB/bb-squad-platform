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

# Find all unique group_path leaves that look like vehicle blueprints
VEH_HINTS = (
    "truck","jeep","logi","btr","bmp","tank","heli","matv","tigr","ural","m939",
    "tapv","technical","mrap","util","sa330","lppv","fv4034","t90","challenger",
    "warrior","bradley","stryker","mtlb","brdm","gaz","uaz","m1151","mraps",
    "cougar","husky","open_top","logistics","transport","wheeledvehicle","trackedvehicle",
)

n=0
# actor -> set of vehicle-ish leaves
veh_leaves = defaultdict(Counter)
# first/last health on chassis leaf (not wheel/track/ammobox)
chassis_hp = defaultdict(list)
# movement
reps = defaultdict(list)
# first seen t / last
span = {}

with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        n+=1
        actor = jint(ev.get("actor_guid"))
        if actor is None: continue
        gp = ev.get("group_path") or ""
        leaf = gp.rsplit(".",1)[-1] if gp else ""
        low = leaf.lower()
        if not any(h in low for h in VEH_HINTS):
            continue
        # skip obvious non-chassis
        if any(x in low for x in ("wheel","track","ammobox","seatcomponent","repair","projectile","damage","destroyed","obliterat","destroy_c","turret","pkt","2a42","2a72","konkurs","periscope","passenger_c")):
            # still record leaf for discovery
            if "destroyed" in low or "obliterat" in low or leaf.startswith("BP_") or leaf.startswith("Brit"):
                veh_leaves[actor][leaf] += 1
            continue
        veh_leaves[actor][leaf] += 1
        t = jint(ev.get("t_ms")) or 0
        if actor not in span:
            span[actor] = [t, t]
        else:
            span[actor][1] = t
        pn = ev.get("property_name") or ""
        dec = ev.get("decoded") or {}
        if pn == "Health" and not any(x in low for x in ("wheel","track","ammobox")):
            f = num(dec.get("float32"))
            if f is not None:
                chassis_hp[actor].append((t, f, leaf))
        if pn in ("ReplicatedMovement", "RepMovement"):
            rm = dec.get("rep_movement") or {}
            loc = rm.get("location") or {}
            x,y = num(loc.get("x")), num(loc.get("y"))
            z = num(loc.get("z"))
            if x is not None and y is not None and abs(x)+abs(y) > 1:
                if not reps[actor] or t - reps[actor][-1][0] >= 2000:
                    reps[actor].append((t, x, y, z))
        if n % 500000 == 0:
            print("scanned", n, "veh_actors", len(veh_leaves), flush=True)

print("done", n, "veh_actors", len(veh_leaves))
# Summarize by dominant leaf
print("\n--- vehicles by dominant class ---")
rows=[]
for a, ctr in veh_leaves.items():
    leaf, cnt = ctr.most_common(1)[0]
    low=leaf.lower()
    if any(x in low for x in ("wheel","track","ammobox","seat","repair","projectile","turret","pkt","2a","konkurs","periscope","passenger")):
        continue
    mov = reps.get(a) or []
    hp = chassis_hp.get(a) or []
    t0,t1 = span.get(a, [None,None])
    rows.append((leaf, a, cnt, t0, t1, len(mov), mov[0] if mov else None, mov[-1] if mov else None, hp[0] if hp else None, hp[-1] if hp else None))

rows.sort(key=lambda r: (r[0], r[1]))
for r in rows:
    print(r[0], "guid", r[1], "props", r[2], "t", r[3], r[4],
          "mov", r[5], "first", r[6], "last", r[7], "hp0", r[8], "hp1", r[9])

# Also list ALL unique leaves matched
print("\n--- all matched leaves ---")
all_leaves=Counter()
for ctr in veh_leaves.values():
    all_leaves.update(ctr)
for k,v in all_leaves.most_common(80):
    print(v, k)

# Map SeatedPlayer int_packed -> viewer player?
# Check player list for squad ids matching?
players=d.get("players") or []
print("\nplayer squad_ids", Counter(p.get("squad_id") for p in players))
# Maybe int_packed is channel_index?
with SQRJ.open("rb") as fh:
    actors=next(ijson.items(fh, "actors"))
# Look at deployables/components channel_index
print("\n--- channel_index samples from vehicles/helicopters ---")
for cat in ("vehicles","helicopters","components","deployables"):
    for a in (actors.get(cat) or [])[:3]:
        print(cat, a.get("class_name"), "guid", a.get("actor_guid"), "ch", a.get("channel_index"), "owner", a.get("owner"))
