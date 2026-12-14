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

d=json.loads(VIEWER.read_text())

# Build ps->name, and keep updating pawn->name during scan
with SQRJ.open("rb") as fh:
    players=list(ijson.items(fh, "players.item"))
ps_name={jint(p["player_state_guid"]): p["name"] for p in players if p.get("name") and p.get("player_state_guid") is not None}
print("ps", len(ps_name))

# Collect samples of PawnInstigator, EquippableInstigatorClass, DamageTypeClass with leaf class of causer guid
# Also map actor_guid -> last known class leaf from group_path
actor_class={}
pawn_name={}
n=0
pi_samples=[]; eq_samples=[]; dt_samples=[]
# For each ActualDamage after t>60000, try resolve
damage_events=[]
last_pi={}
last_eq={}
last_dc={}
last_dt={}
last_dmg={}

with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        n+=1
        pn=ev.get("property_name") or ""
        actor=jint(ev.get("actor_guid"))
        t=jint(ev.get("t_ms")) or 0
        dec=ev.get("decoded") or {}
        gp=ev.get("group_path") or ""
        leaf=gp.rsplit(".",1)[-1] if gp else ""
        if actor is not None and leaf and not leaf.startswith("SQ"):
            actor_class[actor]=leaf

        if actor is not None and "soldier" in leaf.lower():
            # Owner / link later
            pass

        if pn in ("Soldier","CurrentPawn") and actor in ps_name:
            pawn=jint(dec.get("int_packed"))
            if pawn:
                pawn_name[pawn]=ps_name[actor]

        if pn=="Owner" and actor is not None:
            owner=jint(dec.get("int_packed"))
            if owner in ps_name and "soldier" in leaf.lower():
                pawn_name[actor]=ps_name[owner]

        if pn=="PawnInstigator" and actor is not None:
            ip=jint(dec.get("int_packed"))
            last_pi[actor]=ip
            if len(pi_samples)<8 and t>60000:
                pi_samples.append({"t":t,"victim_actor":actor,"pi":ip,"victim_cls":leaf,"pi_name":pawn_name.get(ip),"pi_cls":actor_class.get(ip)})
        if pn=="EquippableInstigatorClass" and actor is not None:
            ip=jint(dec.get("int_packed"))
            last_eq[actor]=ip
            if len(eq_samples)<8 and t>60000:
                eq_samples.append({"t":t,"actor":actor,"eq":ip,"eq_cls":actor_class.get(ip),"leaf":leaf})
        if pn=="DamageCauser" and actor is not None:
            ip=jint(dec.get("int_packed"))
            if ip: last_dc[actor]=ip
        if pn=="DamageTypeClass" and actor is not None:
            ip=jint(dec.get("int_packed"))
            if ip: last_dt[actor]=ip
        if pn=="ActualDamage" and actor is not None:
            dmg=num(dec.get("float32"))
            if dmg is None or dmg<1: continue
            if t<60000: continue
            if len(damage_events)<40:
                pi=last_pi.get(actor)
                dc=last_dc.get(actor)
                eq=last_eq.get(actor)
                dt=last_dt.get(actor)
                damage_events.append({
                    "t":t,"dmg":dmg,"victim":pawn_name.get(actor),"vcls":leaf,
                    "pi":pi,"pi_name":pawn_name.get(pi) if pi else None,"pi_cls":actor_class.get(pi) if pi else None,
                    "dc":dc,"dc_name":pawn_name.get(dc) if dc else None,"dc_cls":actor_class.get(dc) if dc else None,
                    "eq":eq,"eq_cls":actor_class.get(eq) if eq else None,
                    "dt":dt,"dt_cls":actor_class.get(dt) if dt else None,
                })

print("pawn_name", len(pawn_name), "actor_class", len(actor_class))
print("\nPawnInstigator samples")
for s in pi_samples: print(s)
print("\nEquippable samples")
for s in eq_samples: print(s)
print("\nDamage events resolved")
ok=0
for e in damage_events:
    if e["pi_name"] or e["dc_name"]: ok+=1
    print(e)
print("resolved", ok, "/", len(damage_events))

# Check if DamageTypeClass int maps to something in actor_class / static
print("\nDamageTypeClass unique values mid-match")
# already have dt in events

# NumKills increments on player state - correlate with kills
print("\n--- NumKills bumps ---")
n=0; bumps=[]
prev={}
with SQRJ.open("rb") as fh:
    for ev in ijson.items(fh, "events.properties.item"):
        n+=1
        if (ev.get("property_name") or "")!="NumKills": continue
        actor=jint(ev.get("actor_guid"))
        t=jint(ev.get("t_ms")) or 0
        val=jint((ev.get("decoded") or {}).get("int_packed"))
        if actor is None or val is None: continue
        leaf=((ev.get("group_path") or "").rsplit(".",1)[-1])
        name=ps_name.get(actor) or pawn_name.get(actor)
        old=prev.get(actor)
        prev[actor]=val
        if old is not None and val>old and t>1000:
            bumps.append({"t":t,"name":name,"actor":actor,"from":old,"to":val,"leaf":leaf})
            if len(bumps)>=15: break
for b in bumps: print(b)
