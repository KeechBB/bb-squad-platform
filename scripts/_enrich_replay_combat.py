#!/usr/bin/env python3
from __future__ import annotations
import os

"""Add facing yaw, construction, damage feed, hit tracers into viewer.json."""

import json
from collections import defaultdict
from decimal import Decimal
from pathlib import Path

import ijson

STEM = os.environ.get("REPLAY_STEM", "bb_20261213_232238_Narva_AAS_v1")
SQRJ = Path(f"/opt/bb-replay/archive/{STEM}/match.sqrj.json")
PATHS = [
    Path(f"/var/www/bb-squad-platform/data/replays/{STEM}.json"),
    Path(f"/opt/bb-replay/archive/{STEM}/viewer.json"),
]


def num(v):
    if isinstance(v, Decimal):
        return float(v)
    if isinstance(v, (int, float)):
        return float(v)
    return None


def jint(v):
    n = num(v)
    return int(n) if n is not None else None


def round1(v: float) -> float:
    return round(float(v), 1)


def yaw_from_packed(v: int) -> float:
    # Sparse Rotation int_packed on soldiers: 1..127 → degrees (fallback only)
    return (v % 128) * (360.0 / 128.0)


def slim(arr, key, min_dt=200, min_d=None):
    arr = sorted(arr, key=lambda x: x["t"])
    out = []
    for s in arr:
        if not out:
            out.append(s)
            continue
        if s["t"] - out[-1]["t"] < min_dt and (
            min_d is None or abs(s[key] - out[-1][key]) < min_d
        ):
            out[-1] = s
            continue
        out.append(s)
    return out


def main() -> None:
    viewer = json.loads(PATHS[0].read_text(encoding="utf-8"))

    with SQRJ.open("rb") as fh:
        players_raw = list(ijson.items(fh, "players.item"))
    by_ps: dict[int, str] = {}
    actor_to_name: dict[int, str] = {}
    for p in players_raw:
        name = (p.get("name") or "").strip()
        if not name:
            continue
        ps = jint(p.get("player_state_guid"))
        if ps is not None:
            by_ps[ps] = name
        for key in ("soldier_guid", "current_pawn_guid"):
            g = jint(p.get(key))
            if g is not None:
                actor_to_name[g] = name

    # world guid set + owning fob from current viewer
    world = viewer.get("world") or []
    world_guids = {jint(w.get("actor_guid")) for w in world if jint(w.get("actor_guid"))}
    world_guids.discard(None)

    facing: dict[str, list] = defaultdict(list)
    construction: dict[int, list] = defaultdict(list)
    weapon_owner: dict[int, str] = {}
    # pending damage: actor(victim) -> last causer / type
    last_causer: dict[int, int] = {}
    last_dtype: dict[int, int] = {}
    hits: list[dict] = []

    print("scan combat props...")
    n = 0
    with SQRJ.open("rb") as fh:
        for ev in ijson.items(fh, "events.properties.item"):
            n += 1
            pn = ev.get("property_name") or ""
            actor = jint(ev.get("actor_guid"))
            t = jint(ev.get("t_ms")) or 0
            dec = ev.get("decoded") or {}
            if not isinstance(dec, dict):
                continue
            leaf = ((ev.get("group_path") or "").rsplit(".", 1)[-1] or "")
            low_leaf = leaf.lower()

            if actor is not None and actor in by_ps and pn in ("Soldier", "CurrentPawn"):
                pawn = jint(dec.get("int_packed"))
                if pawn:
                    actor_to_name[pawn] = by_ps[actor]

            if actor is not None and pn == "Owner":
                owner = jint(dec.get("int_packed"))
                if owner in by_ps:
                    if "soldier" in low_leaf or "character" in low_leaf or "pawn" in low_leaf:
                        actor_to_name[actor] = by_ps[owner]
                    else:
                        weapon_owner[actor] = by_ps[owner]
                        if actor not in actor_to_name:
                            actor_to_name[actor] = by_ps[owner]

            # Dense facing from ReplicatedMovement.rotation.yaw
            if (
                pn == "ReplicatedMovement"
                and actor is not None
                and "soldier" in low_leaf
            ):
                name = actor_to_name.get(actor)
                rm = dec.get("rep_movement")
                if name and isinstance(rm, dict):
                    yaw = num((rm.get("rotation") or {}).get("yaw"))
                    if yaw is not None:
                        facing[name].append({"t": t, "yaw": round1(yaw % 360)})

            # Sparse Rotation fallback (only if no RM yet for this tick stream)
            if pn == "Rotation" and actor is not None and "soldier" in low_leaf:
                packed = jint(dec.get("int_packed"))
                name = actor_to_name.get(actor)
                if packed is not None and name and not facing.get(name):
                    facing[name].append({"t": t, "yaw": round1(yaw_from_packed(packed))})

            if pn == "ConstructionPoints" and actor in world_guids:
                cp = num(dec.get("float32"))
                if cp is not None and 0 <= cp <= 5000:
                    construction[actor].append({"t": t, "cp": round1(cp)})

            if pn == "DamageCauser" and actor is not None:
                c = jint(dec.get("int_packed"))
                if c:
                    last_causer[actor] = c
            if pn == "DamageTypeClass" and actor is not None:
                d = jint(dec.get("int_packed"))
                if d is not None:
                    last_dtype[actor] = d
            if pn == "ActualDamage" and actor is not None:
                dmg = num(dec.get("float32"))
                if dmg is None or dmg < 0.5 or dmg > 500:
                    continue
                victim = actor_to_name.get(actor)
                if not victim:
                    continue
                causer_actor = last_causer.get(actor)
                killer = None
                if causer_actor:
                    killer = (
                        actor_to_name.get(causer_actor)
                        or weapon_owner.get(causer_actor)
                    )
                hits.append(
                    {
                        "t": t,
                        "victim": victim,
                        "killer": killer,
                        "damage": round1(dmg),
                        "dtype": last_dtype.get(actor),
                    }
                )

    print(
        "facing players",
        len(facing),
        "construction guids",
        len(construction),
        "hits",
        len(hits),
        "weapon_owners",
        len(weapon_owner),
    )

    # attach facing to players
    for p in viewer.get("players") or []:
        name = p.get("name")
        if name and facing.get(name):
            p["facing"] = slim(facing[name], "yaw", min_dt=120, min_d=2.5)

    # attach construction to world; HAB inherits from fob_guid / owning
    fob_cp = {}
    for w in world:
        g = jint(w.get("actor_guid"))
        if g in construction:
            arr = slim(construction[g], "cp", min_dt=600, min_d=5)
            w["construction"] = arr
            if w.get("kind") == "radio":
                fob_cp[g] = arr
    for w in world:
        if w.get("kind") == "hab" and not w.get("construction"):
            fg = jint(w.get("fob_guid"))
            if fg in fob_cp:
                w["construction"] = fob_cp[fg]

    # slim hits + keep those with killer when possible; cap size
    hits.sort(key=lambda x: x["t"])
    # dedupe near-identical
    slim_hits = []
    for h in hits:
        if (
            slim_hits
            and h["t"] - slim_hits[-1]["t"] < 40
            and h["victim"] == slim_hits[-1]["victim"]
            and abs(h["damage"] - slim_hits[-1]["damage"]) < 0.5
        ):
            continue
        slim_hits.append(h)
    if len(slim_hits) > 4000:
        step = len(slim_hits) // 4000 + 1
        slim_hits = slim_hits[::step]
    viewer["fx"] = viewer.get("fx") or {}
    viewer["fx"]["hits"] = slim_hits

    # also rebuild kill feed from hits with killer + existing kills
    feed = []
    for h in slim_hits:
        if not h.get("killer"):
            continue
        feed.append(
            {
                "t": h["t"],
                "killer": h["killer"],
                "victim": h["victim"],
                "damage": h["damage"],
                "weapon": "HIT",
                "incap": False,
            }
        )
    # merge official kills (may lack killer)
    for k in (viewer.get("events") or {}).get("kills") or []:
        feed.append(
            {
                "t": jint(k.get("t")) or jint(k.get("t_ms")) or 0,
                "killer": k.get("killer_name") or k.get("killer"),
                "victim": k.get("victim_name") or k.get("victim"),
                "damage": None,
                "weapon": "NOK" if k.get("was_incap") else "KILL",
                "incap": bool(k.get("was_incap")),
            }
        )
    feed.sort(key=lambda x: x["t"])
    viewer["events"] = viewer.get("events") or {}
    viewer["events"]["feed"] = feed
    print("feed", len(feed), "with killer", sum(1 for x in feed if x.get("killer")))

    for path in PATHS:
        path.write_text(
            json.dumps(viewer, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        print("wrote", path, path.stat().st_size)


if __name__ == "__main__":
    main()
