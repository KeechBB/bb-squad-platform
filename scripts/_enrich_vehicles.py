#!/usr/bin/env python3
from __future__ import annotations
import os

"""Rebuild viewer vehicles from live chassis: movement, HP, per-seat occupants."""

import json
import math
import re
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
    "btr",
    "bmp",
    "mtlb",
    "mtl b",
    "ural",
    "logi",
    "ctm",
    "kamaz",
    "truck",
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

# Module actors / classes that carry per-part HP in demorec.
COMP_HEALTH_LEAVES = {
    "SQVehicleWheel",
    "SQVehicleTrack",
    "SQVehicleAmmoBox",
    "SQVehicleEngine",
}

COMP_HINT_SLOTS = {
    "TrackLeftComponent": ("trackL", "Левая гусеница"),
    "TrackRightComponent": ("trackR", "Правая гусеница"),
    "AmmoRackComponent": ("ammo", "Боеукладка"),
    "EngineComponent": ("engine", "Двигатель"),
    "MainRotorComponent": ("rotorMain", "Несущий винт"),
    "TailRotorComponent": ("rotorTail", "Хвостовой винт"),
}


def classify_comp_slot(
    path_hint: str | None, class_name: str | None
) -> tuple[str, int, str]:
    """Return (slot, idx, label) for schematic layout."""
    n = (path_hint or "").strip()
    cls = (class_name or "").strip()
    if n in COMP_HINT_SLOTS:
        slot, label = COMP_HINT_SLOTS[n]
        return slot, 0, label
    if cls == "SQVehicleEngine" or re.search(r"engine", n, re.I):
        return "engine", 0, "Двигатель"
    if cls == "SQVehicleAmmoBox" or re.search(r"ammo", n, re.I):
        return "ammo", 0, "Боеукладка"
    m = re.match(r"wheel_([LR])(\d+)", n, re.I)
    if m:
        side = m.group(1).upper()
        idx = int(m.group(2))
        slot = "wheelL" if side == "L" else "wheelR"
        return slot, idx, f"Колесо {side}{idx}"
    if re.search(r"TrackRight|track_?r", n, re.I):
        return "trackR", 0, "Правая гусеница"
    if re.search(r"TrackLeft|track_?l", n, re.I) or cls == "SQVehicleTrack":
        return "trackL", 0, "Левая гусеница"
    if re.search(r"Main.?Rotor|MainBlade", n, re.I):
        return "rotorMain", 0, "Несущий винт"
    if re.search(r"Tail.?Rotor|TailBlade", n, re.I):
        return "rotorTail", 0, "Хвостовой винт"
    if re.search(r"turret", n, re.I):
        return "turret", 0, "Башня"
    label = n.replace("Component", "") or cls or "Модуль"
    return "other", 0, label


def is_veh_module_meta(path_hint: str | None, class_name: str | None) -> bool:
    n = (path_hint or "").strip()
    cls = (class_name or "").strip()
    if cls in COMP_HEALTH_LEAVES:
        return True
    if n in COMP_HINT_SLOTS:
        return True
    if n.startswith("wheel_"):
        return True
    return False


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


def _load_player_samples() -> dict[str, list[dict]]:
    for path in PATHS:
        if not path.exists():
            continue
        try:
            doc = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        out: dict[str, list[dict]] = {}
        for tr in (doc.get("tracks") or {}).get("players") or []:
            key = tr.get("key")
            if key:
                out[str(key)] = tr.get("samples") or []
        if out:
            return out
    return {}


def _pos_at(samples: list[dict], t: int) -> dict | None:
    best = None
    for s in samples:
        if int(s.get("t") or 0) > t:
            break
        best = s
    return best


def _veh_xy(veh: dict, t: int) -> tuple[float, float] | None:
    best = None
    for s in veh.get("samples") or []:
        if int(s.get("t") or 0) > t:
            break
        best = s
    if not best:
        return None
    return float(best["x"]), float(best["y"])


def static_spawns(existing: list[dict]) -> list[dict]:
    """Hulls that never replicated movement: one icon per spawn pad.

    BTR commander periscope and CTM131 roof gun each sit on a real vehicle
    at Main. Destroy actors close the oldest living hull of that type.
    """
    if not SQRJ.exists():
        return []
    with SQRJ.open("rb") as fh:
        actors = next(ijson.items(fh, "actors"))

    spawns: list[dict] = []
    # (kind, t, x|None, y|None) — prefer nearest hull to the destroy actor
    destroys: list[tuple[str, int, float | None, float | None]] = []
    for bucket in ("vehicles", "helicopters"):
        for row in actors.get(bucket) or []:
            cls = str(row.get("class_name") or "")
            low = cls.lower()
            loc = row.get("initial_location") or {}
            x, y = num(loc.get("x")), num(loc.get("y"))
            z = num(loc.get("z")) or 0
            t0 = jint(row.get("open_time_ms")) or 0
            if any(s in low for s in ("destroy", "ammocook", "crash", "burn", "obliterate", "wreck")):
                kind = None
                if "btr" in low:
                    kind = "btr"
                elif "ctm" in low or "kamaz" in low or "zsl" in low:
                    kind = "truck"
                elif "tigr" in low:
                    kind = "mrap"
                elif "zbl" in low:
                    kind = "ifv"
                if kind and t0:
                    destroys.append((kind, t0, x, y))
                continue
            if x is None or y is None or abs(x) + abs(y) < 1:
                continue
            kind = None
            canon = None
            team = None
            label = None
            if "btr" in low and "periscope" in low:
                kind, canon, team, label = "btr", "BP_BTR82A_Desert_C", 1, "БТР-82"
            elif "qjz89_ctm" in low or ("ctm131" in low and "destroy" not in low):
                kind, canon, team, label = "truck", "BP_CTM131_Truck_C", 2, "CTM131"
            if not kind or not canon:
                continue
            if any(
                math.hypot(x - s["x"], y - s["y"]) < 300 and abs(t0 - s["t0"]) < 8000
                for s in spawns
                if s["kind"] == kind
            ):
                continue
            spawns.append(
                {
                    "kind": kind,
                    "class_name": canon,
                    "label": label,
                    "team_id": team,
                    "x": round1(x),
                    "y": round1(y),
                    "z": round1(z),
                    "t0": t0,
                    "t1": None,
                }
            )

    by_kind: dict[str, list[dict]] = defaultdict(list)
    for s in spawns:
        by_kind[s["kind"]].append(s)
    for kind, rows in by_kind.items():
        rows.sort(key=lambda r: r["t0"])
        deaths = sorted(
            ((t, dx, dy) for k, t, dx, dy in destroys if k == kind),
            key=lambda r: r[0],
        )
        for death, dx, dy in deaths:
            living = [r for r in rows if r["t1"] is None and r["t0"] <= death]
            if not living:
                continue
            # Nearest pad to the destroy actor; fall back to oldest living.
            if dx is not None and dy is not None:
                living.sort(
                    key=lambda r: (
                        math.hypot(float(r["x"]) - dx, float(r["y"]) - dy),
                        int(r["t0"]),
                    )
                )
            living[0]["t1"] = death

    out = []
    for i, s in enumerate(spawns):
        # Skip a pad that is already a moving chassis (same spot).
        if any(
            _veh_xy(v, s["t0"])
            and math.hypot(_veh_xy(v, s["t0"])[0] - s["x"], _veh_xy(v, s["t0"])[1] - s["y"]) < 800
            and (v.get("class_name") or "").lower().find(s["kind"] if s["kind"] != "ifv" else "zbl") >= 0
            for v in existing
        ):
            continue
        out.append(
            {
                "key": f"spawn_{s['kind']}_{i}_{s['t0']}",
                "class_name": s["class_name"],
                "label": s["label"],
                "team_id": s["team_id"],
                "actor_guid": None,
                "samples": [{"t": s["t0"], "x": s["x"], "y": s["y"], "z": s["z"]}],
                "health": [],
                "seats": [],
                "components": [],
                "t0": s["t0"],
                "t1": s["t1"],
            }
        )
    return out


def _debounce_occ(timeline: list[dict], min_empty_ms: int = 2500) -> list[dict]:
    """Drop brief empty blips between the same occupant (PlayerState flicker)."""
    if not timeline:
        return timeline
    out: list[dict] = []
    for ev in sorted(timeline, key=lambda e: int(e.get("t") or 0)):
        t = int(ev.get("t") or 0)
        name = ev.get("name")
        if not out:
            out.append({"t": t, "name": name})
            continue
        prev = out[-1]
        if prev.get("name") == name:
            continue
        # Ignore short empty gaps — keep previous occupant
        if (
            name is None
            and prev.get("name")
            and t - int(prev.get("t") or 0) < min_empty_ms
        ):
            continue
        # If empty was recorded too early, extend prev until this clear
        if name is None and prev.get("name"):
            out.append({"t": t, "name": None})
            continue
        out.append({"t": t, "name": name})
    return out


def attach_loose_seats(
    vehicles: list[dict],
    loose_occ: dict[int, list[dict]],
    loose_leaf: dict[int, str],
    player_samples: dict[str, list[dict]],
) -> None:
    """Pin passenger/turret actors onto the nearest static hull."""
    # Prefer hulls that never got chassis seats (BTR/CTM pads), but allow
    # any hull without ReplicatedMovement samples beyond the spawn point.
    open_hulls = [
        v
        for v in vehicles
        if len(v.get("samples") or []) <= 2
    ]
    for actor, timeline in loose_occ.items():
        named = next((e for e in timeline if e.get("name")), None)
        if not named:
            continue
        pos = _pos_at(player_samples.get(str(named["name"])) or [], int(named["t"]))
        if not pos:
            continue
        best = None
        best_d = 3500.0
        for veh in open_hulls:
            if int(veh.get("t0") or 0) > int(named["t"]) + 4000:
                continue
            if veh.get("t1") is not None and int(named["t"]) > int(veh["t1"]):
                continue
            xy = _veh_xy(veh, int(named["t"]))
            if not xy:
                continue
            d = math.hypot(xy[0] - float(pos["x"]), xy[1] - float(pos["y"]))
            if d < best_d:
                best_d = d
                best = veh
        if best is None:
            continue
        leaf = (loose_leaf.get(actor) or "").lower()
        if "commander" in leaf or "periscope" in leaf:
            label = "Commander"
        elif "tigr" in leaf or "turret" in leaf or "gunner" in leaf or "qjz" in leaf:
            label = "Gunner"
        elif "driver" in leaf:
            label = "Driver"
        else:
            n_pass = sum(
                1 for s in best["seats"] if str(s.get("label", "")).startswith("Pass")
            )
            label = f"Pass {n_pass + 1}"
        t0 = int(best.get("t0") or 0)
        occ = _debounce_occ(list(timeline))
        if not occ or int(occ[0]["t"]) > t0:
            occ = [{"t": t0, "name": None}] + occ
        # One logical seat id per actor
        sid = f"seat_{actor}"
        existing = next((s for s in best["seats"] if s.get("id") == sid), None)
        if existing:
            existing["occ"] = occ
            existing["label"] = label
        else:
            best["seats"].append({"id": sid, "label": label, "occ": occ})

    # Debounce chassis SeatedPlayer timelines too
    for veh in vehicles:
        for seat in veh.get("seats") or []:
            seat["occ"] = _debounce_occ(list(seat.get("occ") or []))

    # Static pads / CTM: demorec often has NO hull RepMovement. Ride with crew
    # samples + inject trip endpoints so the viewer can lerp the journey.
    for veh in vehicles:
        samp = list(veh.get("samples") or [])
        uniq = {
            (round(float(s.get("x") or 0)), round(float(s.get("y") or 0)))
            for s in samp
        }
        sparse = len(samp) <= 8 or len(uniq) <= 3
        crew_pts: list[dict] = []
        last_occ_t = 0
        for seat in veh.get("seats") or []:
            occ = seat.get("occ") or []
            for ev in occ:
                name = ev.get("name")
                t = int(ev.get("t") or 0)
                if name:
                    last_occ_t = max(last_occ_t, t)
            for i, ev in enumerate(occ):
                name = ev.get("name")
                t0 = int(ev.get("t") or 0)
                if not name:
                    continue
                t1 = int(occ[i + 1]["t"]) if i + 1 < len(occ) else None
                ps = player_samples.get(str(name)) or []
                # Board pose
                board = _pos_at(ps, t0)
                if board:
                    crew_pts.append(
                        {
                            "t": t0,
                            "x": round1(float(board["x"])),
                            "y": round1(float(board["y"])),
                            "z": round1(float(board.get("z") or 0)),
                        }
                    )
                # While seated peh samples usually freeze — still harvest any updates.
                if sparse:
                    for s in ps:
                        st = int(s.get("t") or 0)
                        if st < t0:
                            continue
                        if t1 is not None and st >= t1:
                            break
                        if crew_pts and st - int(crew_pts[-1]["t"]) < 1500:
                            continue
                        crew_pts.append(
                            {
                                "t": st,
                                "x": round1(float(s["x"])),
                                "y": round1(float(s["y"])),
                                "z": round1(float(s.get("z") or 0)),
                            }
                        )
                # Exit pose: first sample at/after leave (teleport to destination).
                if t1 is not None:
                    leave = None
                    for s in ps:
                        st = int(s.get("t") or 0)
                        if st < t1:
                            continue
                        leave = s
                        break
                    if leave:
                        crew_pts.append(
                            {
                                "t": t1,
                                "x": round1(float(leave["x"])),
                                "y": round1(float(leave["y"])),
                                "z": round1(float(leave.get("z") or 0)),
                            }
                        )
        # ONLY pad/static hulls: merge crew board/exit into the track.
        # Dense RepMovement chassis (T90/BTR with real samples) must stay intact —
        # overwriting enter/leave with frozen peh poses yanks the icon off the road.
        if crew_pts and sparse:
            merged = {int(s["t"]): s for s in samp}
            for s in crew_pts:
                merged[int(s["t"])] = s
            # Densify long jumps so playback doesn't snap — viewer also lerps.
            ordered = [merged[k] for k in sorted(merged)]
            dense: list[dict] = []
            for i, s in enumerate(ordered):
                if dense:
                    prev = dense[-1]
                    dt = int(s["t"]) - int(prev["t"])
                    dist = math.hypot(
                        float(s["x"]) - float(prev["x"]),
                        float(s["y"]) - float(prev["y"]),
                    )
                    if dt > 4000 and dist > 2500:
                        steps = max(1, min(40, dt // 2000))
                        for k in range(1, steps):
                            u = k / steps
                            dense.append(
                                {
                                    "t": int(prev["t"] + dt * u),
                                    "x": round1(
                                        float(prev["x"])
                                        + (float(s["x"]) - float(prev["x"])) * u
                                    ),
                                    "y": round1(
                                        float(prev["y"])
                                        + (float(s["y"]) - float(prev["y"])) * u
                                    ),
                                    "z": round1(
                                        float(prev.get("z") or 0)
                                        + (
                                            float(s.get("z") or 0)
                                            - float(prev.get("z") or 0)
                                        )
                                        * u
                                    ),
                                }
                            )
                dense.append(s)
            veh["samples"] = dense
        t1 = veh.get("t1")
        if t1 is not None:
            # Still occupied at/after destroy mark (wrong pad / early cook) → live.
            still = False
            for seat in veh.get("seats") or []:
                who = None
                for ev in seat.get("occ") or []:
                    if int(ev.get("t") or 0) > int(t1) + 500:
                        break
                    who = ev.get("name")
                if who:
                    still = True
                    break
            if still or last_occ_t > int(t1):
                veh["t1"] = None


def short_class(cls: str) -> str:
    c = cls or "Vehicle"
    for pref in ("BP_",):
        if c.startswith(pref):
            c = c[len(pref) :]
    if c.endswith("_C"):
        c = c[:-2]
    c = c.replace("_Woodland", "").replace("_M2RWS", " M2")
    return c


def _nearest_channel_veh(channel_veh: dict[int, int], ch: int, max_dist: int = 2) -> int | None:
    if ch in channel_veh:
        return channel_veh[ch]
    best: int | None = None
    best_d = max_dist + 1
    for vch, actor in channel_veh.items():
        d = abs(vch - ch)
        if d < best_d:
            best_d = d
            best = actor
    return best if best_d <= max_dist else None


def main() -> None:
    # player_state_guid -> name
    ps_name: dict[int, str] = {}
    with SQRJ.open("rb") as fh:
        for p in ijson.items(fh, "players.item"):
            name = p.get("name")
            ps = jint(p.get("player_state_guid"))
            if name and ps is not None:
                ps_name[ps] = str(name)

    # Module catalog from actors.components (path_hint + optional owner).
    comp_meta: dict[int, dict] = {}
    with SQRJ.open("rb") as fh:
        actors = next(ijson.items(fh, "actors"))
    for row in actors.get("components") or []:
        guid = jint(row.get("component_guid"))
        if guid is None:
            continue
        path_hint = (row.get("path_hint") or "").strip() or None
        cls = (row.get("component_class") or "").strip() or None
        if not is_veh_module_meta(path_hint, cls):
            continue
        comp_meta[guid] = {
            "path_hint": path_hint,
            "class_name": cls,
            "owner": jint(row.get("owner_actor_guid")),
        }
    for bucket in ("vehicles", "helicopters"):
        for row in actors.get(bucket) or []:
            ag = jint(row.get("actor_guid"))
            ch = jint(row.get("channel_index"))
            cls = row.get("class_name")
            if ag is None or not cls:
                continue
            # Seed chassis map from actor table (helps ±1 channel wheel link).
            pass  # filled below once channel_veh exists

    samples: dict[int, list[dict]] = defaultdict(list)
    health: dict[int, list[dict]] = defaultdict(list)
    class_of: dict[int, str] = {}
    span: dict[int, list[int]] = {}

    # seats: veh -> list of {sub, id, label} in discovery order
    seat_order: dict[int, list[dict]] = defaultdict(list)
    seat_by_sub: dict[int, tuple[int, str, str]] = {}  # sub -> (veh, id, label)
    channel_veh: dict[int, int] = {}

    # Module HP: sub_guid -> [{t, hp}]
    comp_health: dict[int, list[dict]] = defaultdict(list)
    comp_channel: dict[int, int] = {}

    # occupancy events: (veh, seat_id) -> [{t, name}]
    occ: dict[tuple[int, str], list[dict]] = defaultdict(list)
    # Seats on hulls the parser never gave a chassis (BTR / Tigr / ZBL).
    loose_occ: dict[int, list[dict]] = defaultdict(list)
    loose_leaf: dict[int, str] = {}

    for bucket in ("vehicles", "helicopters"):
        for row in actors.get(bucket) or []:
            ag = jint(row.get("actor_guid"))
            ch = jint(row.get("channel_index"))
            cls = str(row.get("class_name") or "")
            if ag is None or ch is None:
                continue
            if is_chassis_leaf(cls) or any(
                k in cls.lower() for k in _VEH_KEYS if " " not in k
            ):
                if "destroy" in cls.lower() or "ammocook" in cls.lower():
                    continue
                channel_veh[ch] = ag
                if is_chassis_leaf(cls) or cls.startswith("BP_"):
                    class_of.setdefault(ag, cls)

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
                # Keep hull nearly as dense as peh demorec (~0.2s). Old 1.5s
                # throttle made tanks/BTR teleport along long chords.
                if arr and t - arr[-1]["t"] < 200:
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

            # Per-module HP (wheels / tracks / ammo / engine).
            if pn == "Health" and sub is not None and (
                leaf in COMP_HEALTH_LEAVES or sub in comp_meta
            ):
                hp = num(dec.get("float32"))
                if hp is not None:
                    arr = comp_health[sub]
                    if (
                        not arr
                        or abs(arr[-1]["hp"] - hp) >= 0.5
                        or t - arr[-1]["t"] > 5000
                    ):
                        arr.append({"t": t, "hp": round1(hp)})
                    if ch is not None:
                        comp_channel[sub] = ch
                    if sub not in comp_meta:
                        comp_meta[sub] = {
                            "path_hint": None,
                            "class_name": leaf or None,
                            "owner": None,
                        }
                    elif not comp_meta[sub].get("class_name") and leaf:
                        comp_meta[sub]["class_name"] = leaf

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

            if pn == "PlayerState" and actor is not None:
                llow = leaf.lower()
                if any(
                    h in llow
                    for h in (
                        "bp_btr_passenger",
                        "tigr_kord",
                        "zbl08_turret",
                        "zbl08_commander",
                        "qjz89",
                        "ctm131",
                        "cupola_qjz",
                        "btr82a_turret",
                        "btr80_rus_turret",
                    )
                ):
                    pid = jint(dec.get("int_packed"))
                    lname = ps_name.get(pid) if pid else None
                    if not pid:
                        lname = None
                    arr = loose_occ[actor]
                    if not arr or arr[-1].get("name") != lname:
                        arr.append({"t": t, "name": lname})
                    loose_leaf[actor] = leaf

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
                "components": [],
                "t0": samp[0]["t"],
                "t1": t1,
            }
        )

    # Attach module HP timelines onto chassis (owner → channel → ±2 channel).
    veh_by_guid = {
        int(v["actor_guid"]): v
        for v in vehicles
        if v.get("actor_guid") is not None
    }
    for sub, meta in comp_meta.items():
        hp_arr = list(comp_health.get(sub) or [])
        owner = meta.get("owner")
        # Skip orphans with neither HP samples nor a chassis owner.
        if not hp_arr and owner not in veh_by_guid:
            continue
        veh = veh_by_guid.get(owner) if owner is not None else None
        if veh is None:
            ch = comp_channel.get(sub)
            if ch is not None:
                linked = _nearest_channel_veh(channel_veh, ch, max_dist=2)
                if linked is not None:
                    veh = veh_by_guid.get(linked)
        if veh is None:
            continue
        slot, idx, label = classify_comp_slot(
            meta.get("path_hint"), meta.get("class_name")
        )
        if slot == "other" and not hp_arr:
            continue
        max_hp = None
        for row in hp_arr:
            hpv = float(row["hp"])
            if hpv > 0:
                max_hp = hpv if max_hp is None else max(max_hp, hpv)
        # Defaults when demorec only replicates the destroy frame (0 HP).
        if max_hp is None or max_hp <= 0:
            if slot in ("trackL", "trackR"):
                max_hp = 600.0
            elif slot == "ammo":
                max_hp = 2000.0
            elif slot == "engine":
                max_hp = 1000.0
            elif slot in ("wheelL", "wheelR"):
                max_hp = 300.0
            else:
                max_hp = 100.0
        # Seed full HP at hull spawn if first sample is already damaged/late.
        t0 = int(veh.get("t0") or 0)
        if hp_arr:
            if int(hp_arr[0]["t"]) > t0 + 2000 and float(hp_arr[0]["hp"]) < max_hp:
                hp_arr = [{"t": t0, "hp": round1(max_hp)}] + hp_arr
            elif int(hp_arr[0]["t"]) > t0 + 2000:
                hp_arr = [{"t": t0, "hp": round1(float(hp_arr[0]["hp"]))}] + hp_arr
        else:
            hp_arr = [{"t": t0, "hp": round1(max_hp)}]
        veh.setdefault("components", []).append(
            {
                "id": f"c{sub}",
                "name": meta.get("path_hint") or label,
                "class_name": meta.get("class_name"),
                "slot": slot,
                "idx": idx,
                "label": label,
                "max_hp": round1(max_hp),
                "health": hp_arr,
            }
        )

    for veh in vehicles:
        comps = veh.get("components") or []
        comps.sort(
            key=lambda c: (
                str(c.get("slot") or ""),
                int(c.get("idx") or 0),
                str(c.get("label") or ""),
            )
        )
        veh["components"] = comps

    player_samples = _load_player_samples()
    vehicles.extend(static_spawns(vehicles))
    attach_loose_seats(vehicles, loose_occ, loose_leaf, player_samples)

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
