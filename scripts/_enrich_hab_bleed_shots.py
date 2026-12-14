#!/usr/bin/env python3
from __future__ import annotations
import os

"""HAB siege/unlock timelines + player bleeding + denser shot FX for waves."""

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


def slim_bool(arr: list[dict]) -> list[dict]:
    arr = sorted(arr, key=lambda x: x["t"])
    out: list[dict] = []
    for s in arr:
        if out and out[-1]["t"] == s["t"]:
            out[-1] = s
            continue
        if out and out[-1]["v"] == s["v"]:
            continue
        out.append(s)
    return out


def slim_shots(arr: list[dict], min_dt=180) -> list[dict]:
    arr = sorted(arr, key=lambda x: x["t"])
    out: list[dict] = []
    for s in arr:
        if out and s["t"] - out[-1]["t"] < min_dt and out[-1].get("name") == s.get("name"):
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

    world = viewer.get("world") or []
    hab_guids = {
        jint(w.get("actor_guid"))
        for w in world
        if (w.get("kind") == "hab" or "hab" in (w.get("class_name") or "").lower())
    }
    hab_guids.discard(None)

    hab_to_spawn: dict[int, int] = {}
    spawn_to_hab: dict[int, int] = {}
    sieged: dict[int, list] = defaultdict(list)  # hab guid
    spawn_enabled: dict[int, list] = defaultdict(list)
    activate: dict[int, list] = defaultdict(list)
    bleeding: dict[str, list] = defaultdict(list)
    shots: list[dict] = []
    last_mags: dict[str, float] = {}

    print("scan hab/bleed/shots...")
    with SQRJ.open("rb") as fh:
        for ev in ijson.items(fh, "events.properties.item"):
            pn = ev.get("property_name") or ""
            actor = jint(ev.get("actor_guid"))
            t = jint(ev.get("t_ms")) or 0
            if t < 0 or actor is None:
                continue
            dec = ev.get("decoded") or {}
            if not isinstance(dec, dict):
                continue
            leaf = ((ev.get("group_path") or "").rsplit(".", 1)[-1] or "")
            low = leaf.lower()

            if actor in by_ps and pn in ("Soldier", "CurrentPawn"):
                pawn = jint(dec.get("int_packed"))
                if pawn:
                    actor_to_name[pawn] = by_ps[actor]
            if pn == "Owner":
                owner = jint(dec.get("int_packed"))
                if owner in by_ps:
                    actor_to_name[actor] = by_ps[owner]

            # HAB ↔ spawn link
            if actor in hab_guids and pn == "MySpawnPoint":
                sp = jint(dec.get("int_packed"))
                if sp:
                    hab_to_spawn[actor] = sp
                    spawn_to_hab[sp] = actor

            # Spawn / radio siege flags → HAB
            if pn == "bSieged":
                val = dec.get("boolean")
                if val is None:
                    continue
                hab = None
                if actor in hab_guids:
                    hab = actor
                elif actor in spawn_to_hab:
                    hab = spawn_to_hab[actor]
                elif "forwardbasespawn" in low and actor in spawn_to_hab:
                    hab = spawn_to_hab[actor]
                # FOB radio siege: mark all HABs with this fob_guid later; store on radio guid too
                if hab is not None:
                    sieged[hab].append({"t": t, "v": bool(val)})
                elif "radio" in low or "fob" in low:
                    sieged[actor].append({"t": t, "v": bool(val)})

            if pn == "bSpawningEnabled" and (
                actor in spawn_to_hab or "forwardbasespawn" in low
            ):
                hab = spawn_to_hab.get(actor)
                if hab is None and actor in spawn_to_hab:
                    hab = spawn_to_hab[actor]
                # resolve after map fills — also key by spawn for second pass
                spawn_enabled[actor].append({"t": t, "v": bool(dec.get("boolean"))})

            if pn == "ActivatedTimeStamp" and (
                actor in spawn_to_hab or "forwardbasespawn" in low
            ):
                f = num(dec.get("float32"))
                on = bool(f is not None and f > 1.0)
                activate[actor].append({"t": t, "v": on})

            # Bleeding (not the same as NOK)
            if pn == "bIsBleeding" and "soldier" in low:
                name = actor_to_name.get(actor)
                if name:
                    bleeding[name].append({"t": t, "v": bool(dec.get("boolean"))})

            # Shots: mag decrease on soldier
            if pn in ("NumMagazines", "Magazines", "AmmoCount", "SpareAmmo") and "soldier" in low:
                name = actor_to_name.get(actor)
                mag = num(dec.get("float32"))
                if mag is None:
                    mag = num(dec.get("int32"))
                if mag is None:
                    mag = num(dec.get("int_packed"))
                if name and mag is not None:
                    prev = last_mags.get(name)
                    last_mags[name] = mag
                    if prev is not None and mag < prev - 0.5:
                        shots.append({"t": t, "name": name})

            # Hits already in viewer.fx.hits — also treat ActualDamage causer as shot
            if pn == "ActualDamage" and "soldier" in low:
                dmg = num(dec.get("float32"))
                if dmg is not None and dmg >= 1:
                    # victim actor; shot wave on last DamageCauser resolved later via hits
                    pass

    # Second pass: remap spawn_* onto HAB using final hab_to_spawn
    for hab, sp in hab_to_spawn.items():
        spawn_to_hab[sp] = hab

    hab_sieged: dict[int, list] = defaultdict(list)
    hab_enabled: dict[int, list] = defaultdict(list)
    hab_unlock: dict[int, list] = defaultdict(list)

    for hab, arr in sieged.items():
        if hab in hab_guids:
            hab_sieged[hab].extend(arr)
    for sp, arr in spawn_enabled.items():
        hab = spawn_to_hab.get(sp)
        if hab is not None:
            hab_enabled[hab].extend(arr)
    for sp, arr in activate.items():
        hab = spawn_to_hab.get(sp)
        if hab is not None:
            hab_unlock[hab].extend(arr)

    # FOB radio siege → HABs that share fob_guid
    radio_siege = {g: arr for g, arr in sieged.items() if g not in hab_guids}
    for w in world:
        if w.get("kind") != "hab":
            continue
        fg = jint(w.get("fob_guid"))
        hg = jint(w.get("actor_guid"))
        if fg in radio_siege and hg is not None:
            hab_sieged[hg].extend(radio_siege[fg])

    n_hab = 0
    for w in world:
        if w.get("kind") != "hab":
            continue
        g = jint(w.get("actor_guid"))
        if g is None:
            continue
        n_hab += 1
        if hab_sieged.get(g):
            w["sieged"] = slim_bool(hab_sieged[g])
        if hab_enabled.get(g):
            w["spawn_enabled"] = slim_bool(hab_enabled[g])
        if hab_unlock.get(g):
            w["unlocking"] = slim_bool(hab_unlock[g])
        # default spawn link
        if g in hab_to_spawn:
            w["spawn_guid"] = hab_to_spawn[g]

    print(
        "habs",
        n_hab,
        "with sieged",
        sum(1 for w in world if w.get("sieged")),
        "unlocking",
        sum(1 for w in world if w.get("unlocking")),
        "spawn_enabled",
        sum(1 for w in world if w.get("spawn_enabled")),
    )

    bleed_n = 0
    for p in viewer.get("players") or []:
        name = p.get("name")
        if not name:
            continue
        arr = slim_bool(bleeding.get(name) or [])
        if arr:
            p["bleeding"] = arr
            bleed_n += 1
    print("bleeding players", bleed_n)

    # Mag timelines already resolved onto players (weapon Owner→pawn).
    # A drop is a shot even when the raw Magazines event was not on the soldier leaf.
    for p in viewer.get("players") or []:
        name = p.get("name")
        if not name:
            continue
        prev = None
        for row in p.get("mags") or []:
            mag = row.get("mags")
            t = row.get("t")
            if mag is None or t is None:
                continue
            if prev is not None and mag < prev:
                shots.append({"t": int(t), "name": name})
            prev = mag

    # Merge shot pulses into fx.shots (from mag drops + existing hits killers)
    hit_shots = []
    for h in (viewer.get("fx") or {}).get("hits") or []:
        if h.get("killer") and h.get("t") is not None:
            hit_shots.append({"t": int(h["t"]), "name": h["killer"]})
    all_shots = slim_shots(shots + hit_shots, min_dt=220)
    fx = viewer.get("fx") or {}
    fx["shots"] = all_shots
    viewer["fx"] = fx
    print("shots", len(all_shots), "from_mags", len(shots), "from_hits", len(hit_shots))

    viewer["world"] = world
    for path in PATHS:
        path.write_text(
            json.dumps(viewer, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        print("wrote", path, path.stat().st_size)


if __name__ == "__main__":
    main()
