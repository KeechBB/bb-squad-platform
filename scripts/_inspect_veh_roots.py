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

# Build player_state_id -> name from viewer + sqrj players
d=json.loads(VIEWER.read_text(encoding="utf-8"))
print("viewer players", len(d.get("players") or []))

with SQRJ.open("rb") as fh:
    actors = next(ijson.items(fh, "actors"))

# Scan ALL properties for actors that have SeatAttachSocket OR SeatedPlayer
# Also collect leaf class names per actor, RepMovement, Health on those actors
n=0
sockets = defaultdict(list)  # actor -> [(t, socket)]
seated = []  # SeatedPlayer events with actor
leaves = defaultdict(Counter)  # actor -> leaf counts
reps = defaultdict(list)  # actor -> movement samples
healths = defaultdict(list)
owners = {}
teams = {}
prop_names_on_seat_actors = Counter()

seat_root_candidates = set()

with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        n+=1
        pn = ev.get("property_name") or ""
        actor = jint(ev.get("actor_guid"))
        t = jint(ev.get("t_ms")) or 0
        gp = ev.get("group_path") or ""
        leaf = gp.rsplit(".",1)[-1] if gp else ""
        dec = ev.get("decoded") or {}

        if pn == "SeatAttachSocket" and actor is not None:
            s = dec.get("string")
            if s:
                sockets[actor].append((t, s))
                seat_root_candidates.add(actor)

        if pn == "SeatedPlayer":
            seated.append({
                "t": t, "actor": actor,
                "ip": jint(dec.get("int_packed")),
                "bits": dec.get("bits"),
            })

        if actor in seat_root_candidates or actor is None:
            pass

        if actor is not None and leaf:
            leaves[actor][leaf] += 1

        if pn == "Health" and actor is not None:
            f = num(dec.get("float32"))
            if f is not None:
                healths[actor].append((t, f, leaf[:40]))

        if pn in ("ReplicatedMovement", "RepMovement", "RemoteRole") and actor is not None:
            rm = dec.get("rep_movement") or {}
            loc = rm.get("location") or {}
            x,y,z = num(loc.get("x")), num(loc.get("y")), num(loc.get("z"))
            if x is not None and y is not None:
                if len(reps[actor]) < 3 or t - reps[actor][-1][0] > 5000:
                    reps[actor].append((t,x,y,z))

        if pn == "Owner" and actor is not None and actor not in owners:
            owners[actor] = jint(dec.get("int_packed"))
        if pn == "Team" and actor is not None and actor not in teams:
            teams[actor] = jint(dec.get("int_packed"))

        if n % 500000 == 0:
            print("scanned", n, "seat_roots", len(seat_root_candidates), flush=True)

print("done scan", n)
print("seat_root_candidates", sorted(seat_root_candidates))
for a in sorted(seat_root_candidates):
    sock = [s for _,s in sockets[a]]
    # unique preserve order
    uniq=[]
    for s in sock:
        if s not in uniq: uniq.append(s)
    top_leaves = leaves[a].most_common(5)
    hp = healths.get(a, [])
    mov = reps.get(a, [])
    print(f"\n=== actor {a} team={teams.get(a)} owner={owners.get(a)} ===")
    print(" sockets", uniq)
    print(" leaves", top_leaves)
    print(" health n", len(hp), "first", hp[:2], "last", hp[-2:])
    print(" reps n", len(mov), "first", mov[:2], "last", mov[-2:])

# SeatedPlayer unique actors and player ids
print("\nSeatedPlayer events", len(seated))
by_actor = defaultdict(list)
for s in seated:
    by_actor[s["actor"]].append(s)
print("SeatedPlayer actors", {k: len(v) for k,v in by_actor.items()})
# sample mapping int_packed values
ips = Counter(s["ip"] for s in seated if s["ip"])
print("top seated ips", ips.most_common(20))

# Check if int_packed matches player actor guids or squad ids from tracks
with SQRJ.open("rb") as fh:
    tracks = next(ijson.items(fh, "tracks"))
players = tracks.get("players") or []
print("player tracks", len(players))
# sample player track keys
for p in players[:5]:
    print(" ptr", p.get("key"), "guid", p.get("actor_guid"), "ps", p.get("player_state_guid"), "cls", p.get("class_name"))

# Build ps guid set
ps_guids = set()
actor_guids = set()
for p in players:
    if p.get("player_state_guid") is not None: ps_guids.add(int(p["player_state_guid"]))
    if p.get("actor_guid") is not None: actor_guids.add(int(p["actor_guid"]))
print("ps overlap with seated ips", len(ps_guids & set(ips)))
print("actor overlap with seated ips", len(actor_guids & set(ips)))
print("sample seated ip in ps?", [ip for ip,_ in ips.most_common(10) if ip in ps_guids][:5])
print("sample seated ip in actor?", [ip for ip,_ in ips.most_common(10) if ip in actor_guids][:5])

# Also check actors.players for id mapping
ap = actors.get("players") if "players" in actors else None
print("actors has players?", "players" in actors)
# components that are SQPlayerState?
for cat, arr in actors.items():
    if not isinstance(arr, list): continue
    for a in arr[:0]:
        pass

# Find player state actors via class
print("\n--- looking for PlayerState class in all actors ---")
for cat, arr in actors.items():
    if not isinstance(arr, list): continue
    hits=[a for a in arr if a.get("class_name") and "playerstate" in a["class_name"].lower()]
    if hits:
        print(cat, len(hits), hits[0])
