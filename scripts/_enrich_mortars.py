#!/usr/bin/env python3
from __future__ import annotations
import os

"""Mortar emplacements + inbound impacts; also grenade/smoke projectiles."""

import json
import math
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

# 82mm HE visualization radius (~20 m)
BLAST_RADIUS_M = 20
FLIGHT_MIN_MS = 3200
FLIGHT_MAX_MS = 13000
DEFAULT_FLIGHT_MS = 7000
RIFLE_WEAP = (
    "ak",
    "qbz",
    "rpk",
    "svd",
    "qnl",
    "holo",
    "1p63",
    "1p78",
    "rifle",
    "bayonet",
    "pkm",
    "pkp",
)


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


def team_from_class(cls: str | None, team) -> int | None:
    c = (cls or "").upper()
    if any(x in c for x in ("RGF", "RUS", "2B14", "PODNOS", "VDV")):
        # 2b14 is RGF emplaced; team field may still be wrong
        if "PLA" in c or "PLAN" in c:
            return 2
        if "RGF" in c or "RUS" in c or "2B14" in c or "PODNOS" in c:
            return 1
    if "PLA" in c or "PLAN" in c:
        return 2
    if team in (1, 2):
        return int(team)
    return None


def is_rifle_weapon(w: str | None) -> bool:
    low = (w or "").lower()
    if not low:
        return False
    if "mort" in low or "2b14" in low or "frag" in low or "smoke" in low:
        return False
    return any(x in low for x in RIFLE_WEAP)


def scale_xy(x: float, y: float) -> tuple[float, float]:
    """ReplicatedMovement for grenades often lands in metres — promote to UU."""
    if abs(x) < 5000 and abs(y) < 5000:
        return x * 100.0, y * 100.0
    return x, y


def pos_at(samples: list[dict], t: int) -> dict | None:
    best = None
    for s in samples:
        if int(s.get("t") or 0) > t:
            break
        best = s
    return best


def main() -> None:
    viewer = None
    for path in PATHS:
        if path.exists():
            viewer = json.loads(path.read_text(encoding="utf-8"))
            break
    if not viewer:
        raise SystemExit("no viewer json")

    player_pos = {
        tr["key"]: tr.get("samples") or []
        for tr in (viewer.get("tracks") or {}).get("players") or []
    }
    feed = (viewer.get("events") or {}).get("feed") or []

    mortars_world: list[dict] = []
    fires: list[dict] = []  # {t, mortar_key, mx, my, team}
    mortar_by_actor: dict[int, dict] = {}
    proj_tracks: dict[int, list] = defaultdict(list)

    # Pass 1: actors deployables for mortar pads
    with SQRJ.open("rb") as fh:
        actors = next(ijson.items(fh, "actors"))
    for row in actors.get("deployables") or []:
        cls = str(row.get("class_name") or "")
        low = cls.lower()
        if "mortar" not in low and "2b14" not in low and "podnos" not in low:
            continue
        if "smoke" in low and "deployable" not in low:
            continue
        loc = row.get("initial_location") or {}
        x, y = num(loc.get("x")), num(loc.get("y"))
        z = num(loc.get("z")) or 0
        if x is None or y is None or abs(x) + abs(y) < 1:
            continue
        guid = jint(row.get("actor_guid"))
        t0 = jint(row.get("open_time_ms")) or 0
        t1 = jint(row.get("close_time_ms"))
        team = team_from_class(cls, jint(row.get("team")))
        item = {
            "kind": "mortar",
            "class_name": cls,
            "team": team or 1,
            "x": round1(x),
            "y": round1(y),
            "z": round1(z),
            "t0": t0,
            "t1": t1,
            "radius_m": BLAST_RADIUS_M,
            "actor_guid": guid,
        }
        mortars_world.append(item)
        if guid is not None:
            mortar_by_actor[guid] = item

    # Pass 2: properties — fires + grenade tracks + link weapon actor to pad
    n = 0
    weapon_to_pad: dict[int, dict] = {}
    with SQRJ.open("rb") as fh:
        for ev in ijson.items(fh, "events.properties.item"):
            n += 1
            gp = ev.get("group_path") or ""
            leaf = gp.rsplit(".", 1)[-1] if gp else ""
            low = leaf.lower()
            pn = ev.get("property_name") or ""
            actor = jint(ev.get("actor_guid"))
            t = jint(ev.get("t_ms")) or 0
            dec = ev.get("decoded") or {}

            if "2b14" in low and "mortar" in low and "deployable" not in low and "smoke" not in low and actor is not None:
                # bind weapon to nearest pad
                if actor not in weapon_to_pad and mortars_world:
                    weapon_to_pad[actor] = min(
                        mortars_world,
                        key=lambda m: abs((m.get("t0") or 0) - t),
                    )
                if pn == "bReloading" and dec.get("boolean") is True:
                    pad = weapon_to_pad.get(actor) or (
                        mortars_world[0] if mortars_world else None
                    )
                    if pad:
                        fires.append(
                            {
                                "t": t,
                                "mx": pad["x"],
                                "my": pad["y"],
                                "team": pad.get("team"),
                                "mortar_guid": pad.get("actor_guid"),
                            }
                        )

            if pn in ("ReplicatedMovement", "RepMovement") and (
                low.startswith("bp_proj_") or "frag" in low or "smoke" in low
            ):
                if actor is None:
                    continue
                loc = (dec.get("rep_movement") or {}).get("location") or {}
                x, y = num(loc.get("x")), num(loc.get("y"))
                z = num(loc.get("z")) or 0
                if x is None or y is None:
                    continue
                x, y = scale_xy(x, y)
                if abs(x) + abs(y) < 1:
                    continue
                arr = proj_tracks[actor]
                if arr and t - arr[-1]["t"] < 80:
                    arr[-1] = {
                        "t": t,
                        "x": round1(x),
                        "y": round1(y),
                        "z": round1(z),
                        "leaf": leaf,
                    }
                else:
                    arr.append(
                        {
                            "t": t,
                            "x": round1(x),
                            "y": round1(y),
                            "z": round1(z),
                            "leaf": leaf,
                        }
                    )

    print("scan", n, "mortars", len(mortars_world), "fires", len(fires), "proj", len(proj_tracks))

    # --- impact candidates ---
    impacts: list[dict] = []

    # 1) world HP splash clusters
    world_drops = []
    for w in viewer.get("world") or []:
        hp = w.get("health") or []
        for i in range(1, len(hp)):
            drop = float(hp[i - 1]["hp"]) - float(hp[i]["hp"])
            if drop < 8:
                continue
            world_drops.append(
                {
                    "t": int(hp[i]["t"]),
                    "drop": drop,
                    "x": float(w["x"]),
                    "y": float(w["y"]),
                    "kind": w.get("kind"),
                }
            )
    world_drops.sort(key=lambda x: x["t"])
    used_w = [False] * len(world_drops)
    for i, a in enumerate(world_drops):
        if used_w[i]:
            continue
        group = [a]
        used_w[i] = True
        for j in range(i + 1, len(world_drops)):
            if used_w[j]:
                continue
            b = world_drops[j]
            if b["t"] - a["t"] > 800:
                break
            if math.hypot(b["x"] - a["x"], b["y"] - a["y"]) <= 5000:
                used_w[j] = True
                group.append(b)
        total = sum(g["drop"] for g in group)
        # Single big FOB/HAB hit or multi-object splash
        if total >= 35 or (len(group) >= 2 and total >= 20):
            impacts.append(
                {
                    "t": min(g["t"] for g in group),
                    "x": sum(g["x"] for g in group) / len(group),
                    "y": sum(g["y"] for g in group) / len(group),
                    "score": total + 20 * len(group),
                    "src": "world",
                }
            )

    # 2) multi-player splash (unique names ≥ 2), not rifle-explained
    buckets: dict[int, list] = defaultdict(list)
    for p in viewer.get("players") or []:
        name = p.get("name")
        hp = p.get("health") or []
        for i in range(1, len(hp)):
            drop = float(hp[i - 1]["hp"]) - float(hp[i]["hp"])
            if drop < 25:
                continue
            t = int(hp[i]["t"])
            buckets[t // 300 * 300].append((name, drop, t))

    for t0, rows in buckets.items():
        # unique players
        by_name: dict[str, float] = {}
        for name, drop, t in rows:
            by_name[name] = by_name.get(name, 0) + drop
        if len(by_name) < 2:
            continue
        # How many victims have a rifle killfeed line near this tick?
        rifle_victims = 0
        for name in by_name:
            for e in feed:
                et = int(e.get("t") or 0)
                if abs(et - t0) > 900:
                    continue
                if e.get("victim") != name:
                    continue
                if is_rifle_weapon(e.get("weapon")):
                    rifle_victims += 1
                    break
        # Pure gunfight if every victim is explained by rifle
        if rifle_victims >= len(by_name):
            continue
        pts = []
        for name, drop in by_name.items():
            p = pos_at(player_pos.get(name) or [], t0)
            if p:
                pts.append((float(p["x"]), float(p["y"]), drop))
        if len(pts) < 2:
            continue
        # must be spatially close (blast radius)
        ok = False
        for i in range(len(pts)):
            for j in range(i + 1, len(pts)):
                if math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]) < 2800:
                    ok = True
        if not ok:
            continue
        # Prefer tight same-tick splash (≤200ms spread of raw times)
        raw_ts = [t for _n, _d, t in rows if _n in by_name]
        tight = (max(raw_ts) - min(raw_ts)) <= 250 if raw_ts else False
        cx = sum(p[0] for p in pts) / len(pts)
        cy = sum(p[1] for p in pts) / len(pts)
        impacts.append(
            {
                "t": t0,
                "x": cx,
                "y": cy,
                "score": sum(p[2] for p in pts)
                + 15 * len(pts)
                + (40 if tight else 0)
                + (25 if rifle_victims == 0 else 0),
                "src": "players",
            }
        )

    # Pair fires → impacts (greedy, prefer ~7s flight)
    fires_sorted = sorted(fires, key=lambda f: f["t"])
    impacts_sorted = sorted(impacts, key=lambda i: i["t"])
    used_imp = set()
    mortars_fx: list[dict] = []

    last_impact_xy: tuple[float, float] | None = None
    last_impact_t = 0
    for f in fires_sorted:
        best = None
        best_key = None
        for ii, imp in enumerate(impacts_sorted):
            if ii in used_imp:
                continue
            dt = imp["t"] - f["t"]
            if dt < FLIGHT_MIN_MS or dt > FLIGHT_MAX_MS:
                continue
            # must be away from the tube
            if math.hypot(imp["x"] - f["mx"], imp["y"] - f["my"]) < 8000:
                continue
            # score: impact quality − flight error from 7s
            err = abs(dt - DEFAULT_FLIGHT_MS) / 1000.0
            key = imp["score"] - err * 8
            if best is None or key > best_key:
                best = (ii, imp, dt)
                best_key = key
        if best:
            ii, imp, dt = best
            used_imp.add(ii)
            mortars_fx.append(
                {
                    "fire_t": f["t"],
                    "impact_t": imp["t"],
                    "x": round1(imp["x"]),
                    "y": round1(imp["y"]),
                    "mx": round1(f["mx"]),
                    "my": round1(f["my"]),
                    "radius_m": BLAST_RADIUS_M,
                    "team": f.get("team"),
                    "src": imp["src"],
                }
            )
            last_impact_xy = (imp["x"], imp["y"])
            last_impact_t = imp["t"]
            continue
        # Barrage continuity: same aim point as last hit within 45s
        if (
            last_impact_xy
            and f["t"] - last_impact_t < 45000
            and math.hypot(last_impact_xy[0] - f["mx"], last_impact_xy[1] - f["my"])
            >= 8000
        ):
            impact_t = f["t"] + DEFAULT_FLIGHT_MS
            mortars_fx.append(
                {
                    "fire_t": f["t"],
                    "impact_t": impact_t,
                    "x": round1(last_impact_xy[0]),
                    "y": round1(last_impact_xy[1]),
                    "mx": round1(f["mx"]),
                    "my": round1(f["my"]),
                    "radius_m": BLAST_RADIUS_M,
                    "team": f.get("team"),
                    "src": "barrage",
                }
            )
            last_impact_t = impact_t

    # Projectiles: last sample of each grenade/smoke track as burst + slim trail samples
    projectiles = []
    for actor, arr in proj_tracks.items():
        if len(arr) < 2:
            continue
        leaf = (arr[0].get("leaf") or "").lower()
        if "smoke" in leaf:
            kind = "smoke"
        else:
            kind = "grenade"
        # keep every ~120ms + last
        slim = [arr[0]]
        for s in arr[1:]:
            if s["t"] - slim[-1]["t"] >= 120:
                slim.append(s)
        if slim[-1] is not arr[-1]:
            slim.append(arr[-1])
        for s in slim:
            projectiles.append(
                {
                    "t": s["t"],
                    "x": s["x"],
                    "y": s["y"],
                    "z": s.get("z"),
                    "kind": kind,
                }
            )
    projectiles.sort(key=lambda p: p["t"])
    if len(projectiles) > 4000:
        step = len(projectiles) // 4000 + 1
        projectiles = projectiles[::step]

    # Merge mortar pads into world (replace prior mortar kinds)
    world = [w for w in (viewer.get("world") or []) if w.get("kind") != "mortar"]
    world.extend(mortars_world)
    viewer["world"] = world

    fx = viewer.get("fx") or {}
    fx["mortars"] = mortars_fx
    # keep existing shots/hits; replace projectiles with scaled ones
    fx["projectiles"] = projectiles
    viewer["fx"] = fx

    for path in PATHS:
        if not path.exists():
            continue
        path.write_text(
            json.dumps(viewer, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        print(
            "wrote",
            path,
            "mortars_world",
            len(mortars_world),
            "mortar_fx",
            len(mortars_fx),
            "projectiles",
            len(projectiles),
        )


if __name__ == "__main__":
    main()
