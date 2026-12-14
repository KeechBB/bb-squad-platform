#!/usr/bin/env python3
from __future__ import annotations
import os

"""Rebuild viewer vehicles from live chassis: movement, HP, per-seat occupants."""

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

# Known chassis (Narva woodland). Desert / other maps matched by keyword too.
CHASSIS_LEAVES = {
    "BP_FV4034_Woodland_C",
    "BP_T90A_C",
    "BP_T90A_Desert_C",
    "BP_LPPV_Woodland_C",
    "BP_LPPV_M2RWS_Woodland_C",
    "BP_ZTD05_C",
}

_VEH_KEYS = (
    "t90",
    "t72",
    "t62",
    "ztd",
    "zbl",
    "btr80",
    "btr82",
    "bmp",
    "mtlb",
    "mtl b",
    "ural",
    "logi",
    "mrap",
    "tapv",
    "warrior",
    "bradley",
    "fv4034",
    "lppv",
    "mi8",
    "z8",
    "tiger",
    "tigr",
    "m1a",
    "challenger",
)
_VEH_SKIP = (
    "soldier",
    "proj_",
    "periscope",
    "kpvt",
    "pkt",
    "destroy",
    "ammocook",
    "wheel",
    "track",
    "hab_",
    "ammocrate",
    "repair",
)


def is_chassis_leaf(leaf: str) -> bool:
    if leaf in CHASSIS_LEAVES:
        return True
    low = (leaf or "").lower()
    if not low.startswith("bp_"):
        return False
    if any(s in low for s in _VEH_SKIP):
        return False
    return any(k in low for k in _VEH_KEYS)

SKIP_HEALTH_LEAVES = {
    "SQVehicleWheel",
    "SQVehicleTrack",
    "SQVehicleAmmoBox",
}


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


def team_from_class(cls: str) -> int | None:
    c = (cls or "").upper()
    if any(x in c for x in ("T90", "T72", "BMP", "BTR", "TIGR", "RGF", "RUS", "URAL", "MTLB")):
        return 1
    if any(x in c for x in ("ZTD", "ZBL", "Z8", "PLA", "PLAN", "FV4034", "LPPV", "WARRIOR", "BAF")):
        return 2
    return None


def seat_label(raw: str) -> str:
    s = (raw or "").strip()
    low = s.lower()
    mapping = {
        "driver_seat": "Driver",
        "socket_driver_hatch": "Driver",
        "seat_driver": "Driver",
        "bone_turret": "Gunner",
        "gunner_l": "Gunner L",
        "gunner_r": "Gunner R",
        "rws_turret": "RWS",
        "loaders_rws": "Loader",
        "bone_citv": "CITV",
        "socket_kord": "Commander",
        "socket_commander": "Commander",
    }
    if low in mapping:
        return mapping[low]
    if "passenger" in low:
        digits = "".join(ch for ch in s if ch.isdigit())
        return f"Pass {digits}" if digits else "Passenger"
    if "gunner" in low:
        return s.replace("_", " ")
    if "driver" in low:
        return "Driver"
    if "commander" in low:
        return "Commander"
    return s.replace("socket_", "").replace("bone_", "").replace("_", " ") or "Seat"


def short_class(cls: str) -> str:
    c = cls or "Vehicle"
    for pref in ("BP_",):
        if c.startswith(pref):
            c = c[len(pref) :]
    if c.endswith("_C"):
        c = c[:-2]
    c = c.replace("_Woodland", "").replace("_M2RWS", " M2")
    return c


def main() -> None:
    # player_state_guid -> name
    ps_name: dict[int, str] = {}
    with SQRJ.open("rb") as fh:
        for p in ijson.items(fh, "players.item"):
            name = p.get("name")
            ps = jint(p.get("player_state_guid"))
            if name and ps is not None:
                ps_name[ps] = str(name)

    samples: dict[int, list[dict]] = defaultdict(list)
    health: dict[int, list[dict]] = defaultdict(list)
    class_of: dict[int, str] = {}
    span: dict[int, list[int]] = {}

    # seats: veh -> list of {sub, id, label} in discovery order
    seat_order: dict[int, list[dict]] = defaultdict(list)
    seat_by_sub: dict[int, tuple[int, str, str]] = {}  # sub -> (veh, id, label)
    channel_veh: dict[int, int] = {}

    # occupancy events: (veh, seat_id) -> [{t, name}]
    occ: dict[tuple[int, str], list[dict]] = defaultdict(list)

    n = 0
    with SQRJ.open("rb") as fh:
        for ev in ijson.items(fh, "events.properties.item"):
            n += 1
            pn = ev.get("property_name") or ""
            actor = jint(ev.get("actor_guid"))
            ch = jint(ev.get("channel_index"))
            sub = jint(ev.get("sub_object_net_guid"))
            t = jint(ev.get("t_ms")) or 0
            gp = ev.get("group_path") or ""
            leaf = gp.rsplit(".", 1)[-1] if gp else ""
            dec = ev.get("decoded") or {}

            if is_chassis_leaf(leaf) and actor is not None:
                class_of[actor] = leaf
                if actor not in span:
                    span[actor] = [t, t]
                else:
                    span[actor][1] = max(span[actor][1], t)
                if ch is not None:
                    channel_veh[ch] = actor

            if (
                pn in ("ReplicatedMovement", "RepMovement")
                and actor is not None
                and (is_chassis_leaf(leaf) or actor in class_of)
            ):
                loc = (dec.get("rep_movement") or {}).get("location") or {}
                x, y, z = num(loc.get("x")), num(loc.get("y")), num(loc.get("z"))
                if x is None or y is None:
                    continue
                if abs(x) + abs(y) <= 1:
                    continue
                if is_chassis_leaf(leaf):
                    class_of[actor] = leaf
                arr = samples[actor]
                if arr and t - arr[-1]["t"] < 1500:
                    continue
                arr.append({"t": t, "x": round1(x), "y": round1(y), "z": round1(z or 0)})

            if (
                pn == "Health"
                and is_chassis_leaf(leaf)
                and actor is not None
                and leaf not in SKIP_HEALTH_LEAVES
            ):
                hp = num(dec.get("float32"))
                if hp is None:
                    continue
                arr = health[actor]
                if not arr or abs(arr[-1]["hp"] - hp) >= 0.5 or t - arr[-1]["t"] > 5000:
                    arr.append({"t": t, "hp": round1(hp)})

            # Seat discovery via SeatAttachSocket or AttachSocketName
            if pn in ("SeatAttachSocket", "AttachSocketName") and sub is not None:
                s = dec.get("string")
                if not s or not isinstance(s, str):
                    continue
                slow = s.lower()
                if not any(
                    x in slow
                    for x in (
                        "driver",
                        "seat",
                        "turret",
                        "gunner",
                        "passenger",
                        "commander",
                        "kord",
                        "citv",
                        "loader",
                        "rws",
                    )
                ):
                    continue
                veh = actor if actor in class_of else channel_veh.get(ch) if ch is not None else None
                if veh is None and actor is not None and actor in samples:
                    veh = actor
                if veh is None:
                    continue
                label = seat_label(s)
                if sub in seat_by_sub:
                    prev_veh, prev_id, _prev_label = seat_by_sub[sub]
                    # upgrade placeholder or prefer commander over kord alias
                    upgrade = prev_id.startswith("seat_") or (
                        "commander" in slow and "kord" in prev_id.lower()
                    )
                    if upgrade and prev_id != s:
                        seat_by_sub[sub] = (prev_veh, s, label)
                        for item in seat_order[prev_veh]:
                            if item["sub"] == sub:
                                old_key = (prev_veh, prev_id)
                                new_key = (prev_veh, s)
                                if old_key in occ and new_key not in occ:
                                    occ[new_key] = occ.pop(old_key)
                                item["id"] = s
                                item["label"] = label
                                break
                    continue
                seat_by_sub[sub] = (veh, s, label)
                seat_order[veh].append({"sub": sub, "id": s, "label": label})
                if ch is not None:
                    channel_veh[ch] = veh

            if pn == "SeatedPlayer" and sub is not None:
                pid = jint(dec.get("int_packed"))
                name = ps_name.get(pid) if pid else None
                if pid == 0:
                    name = None
                meta = seat_by_sub.get(sub)
                if meta:
                    veh, sid, _ = meta
                else:
                    veh = (
                        actor
                        if actor in class_of
                        else channel_veh.get(ch)
                        if ch is not None
                        else None
                    )
                    if veh is None or veh not in class_of:
                        continue
                    sid = f"seat_{sub}"
                    if sub not in seat_by_sub:
                        label = f"Seat {len(seat_order[veh]) + 1}"
                        seat_by_sub[sub] = (veh, sid, label)
                        seat_order[veh].append({"sub": sub, "id": sid, "label": label})
                    else:
                        sid = seat_by_sub[sub][1]
                key = (veh, sid)
                arr = occ[key]
                val = name
                if not arr or arr[-1].get("name") != val:
                    arr.append({"t": t, "name": val})

    vehicles = []
    for actor, cls in sorted(class_of.items(), key=lambda x: x[1]):
        samp = samples.get(actor) or []
        if not samp:
            continue
        hp = health.get(actor) or []
        # seed HP at spawn from first positive reading (empty main vehicles)
        if hp and hp[0]["t"] > samp[0]["t"] + 1000 and hp[0]["hp"] > 0:
            hp = [{"t": samp[0]["t"], "hp": round1(hp[0]["hp"])}] + hp

        seats_out = []
        for sdef in seat_order.get(actor) or []:
            sid = sdef["id"]
            timeline = occ.get((actor, sid)) or []
            # ensure starts empty at spawn
            t0 = samp[0]["t"]
            if not timeline or timeline[0]["t"] > t0:
                timeline = [{"t": t0, "name": None}] + timeline
            seats_out.append(
                {
                    "id": sid,
                    "label": sdef["label"],
                    "occ": timeline,
                }
            )

        # death: first hp <= 0
        t1 = None
        for h in hp:
            if h["hp"] <= 0:
                t1 = h["t"]
                break

        vehicles.append(
            {
                "key": f"{cls}_{actor}",
                "class_name": cls,
                "label": short_class(cls),
                "team_id": team_from_class(cls),
                "actor_guid": actor,
                "samples": samp,
                "health": hp,
                "seats": seats_out,
                "t0": samp[0]["t"],
                "t1": t1,
            }
        )

    for path in PATHS:
        if not path.exists():
            print("skip missing", path)
            continue
        d = json.loads(path.read_text(encoding="utf-8"))
        tracks = d.setdefault("tracks", {})
        tracks["vehicles"] = vehicles
        path.write_text(
            json.dumps(d, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        print(
            "wrote",
            path,
            "vehicles",
            len(vehicles),
            [(v["label"], len(v["samples"]), len(v.get("seats") or [])) for v in vehicles],
        )


if __name__ == "__main__":
    main()
