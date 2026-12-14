#!/usr/bin/env python3
from __future__ import annotations
import os

"""Enrich viewer world with FOB HP, HAB ammo+placer, rally age/TTL/squad."""

import json
from collections import Counter, defaultdict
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


def classify(cls: str) -> str | None:
    low = (cls or "").lower()
    if "rally" in low:
        return "rally"
    if "radio" in low:
        return "radio"
    if any(x in low for x in ("hab", "bunker", "hescobunker", "forwardbase")) and "radio" not in low:
        return "hab"
    if "ammo" in low:
        return "ammo"
    if "repair" in low:
        return "repair"
    if "mortar" in low or "2b14" in low or "podnos" in low:
        return "mortar"
    return None


def viewer_team_from_raw(raw) -> int | None:
    """Same mapping as replay_fix_teams_from_raw: raw 2→Team1, raw 1→Team2."""
    if raw == 2:
        return 1
    if raw == 1:
        return 2
    return None


def team_from_class(cls: str | None, team) -> int | None:
    """Faction hint from blueprint name. Never invent Team1 for unknown."""
    c = (cls or "").upper()
    # Match sides on this layer family: RGF/RUS → 1, PLA → 2 (same as fix_teams).
    if (
        c.startswith("RGF")
        or "_RGF" in c
        or "RGF_" in c
        or "_RUS" in c
        or "RUS_" in c
        or "VDV" in c
    ):
        return 1
    if (
        c.startswith("PLA")
        or "_PLA" in c
        or "PLA_" in c
        or "PLAN" in c
        or "FOBRADIO_PLA" in c
        or "EQUIPPABLERALLYPOINT_PLA" in c
    ):
        return 2
    if team in (1, 2):
        return int(team)
    return None


def team_from_role(role: str | None, team_id) -> int | None:
    pref = ((role or "").split("_")[0] or "").upper()
    if pref in {"RGF", "RUS", "VDV", "MEA"}:
        return 1
    if pref in {"BAF", "USA", "USMC", "ADF", "CAF", "IMF"}:
        return 2
    # PLA/PLANMC etc. are side-agnostic in role names — don't trust collapsed
    # sqrj team_id=1 for everyone.
    if team_id in (1, 2) and pref not in {"PLA", "PLAN", "PLANMC", "PLAAG", "PLAMF"}:
        return int(team_id)
    return None


def radius_for(kind: str) -> int:
    if kind == "radio":
        return 150
    if kind == "hab":
        return 100
    return 0


def slim_series(arr, key, min_dt=400, min_d=None):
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
    with SQRJ.open("rb") as fh:
        players_raw = list(ijson.items(fh, "players.item"))
    by_ps: dict[int, str] = {}
    by_name_squad: dict[str, int | None] = {}
    by_name_team: dict[str, int | None] = {}
    by_name_ss: dict[str, int | None] = {}
    actor_to_name: dict[int, str] = {}
    for p in players_raw:
        name = (p.get("name") or "").strip()
        if not name:
            continue
        ps = jint(p.get("player_state_guid"))
        if ps is not None:
            by_ps[ps] = name
        role = p.get("current_role_name") or p.get("deploy_role_name")
        by_name_squad[name] = jint(p.get("squad_id"))
        by_name_ss[name] = jint(p.get("squad_state_guid"))
        by_name_team[name] = team_from_role(role, jint(p.get("team_id")))
        for key in ("soldier_guid", "current_pawn_guid"):
            g = jint(p.get(key))
            if g is not None:
                actor_to_name[g] = name

    with SQRJ.open("rb") as fh:
        actors = next(ijson.items(fh, "actors"))
    deps = actors.get("deployables") or []

    world_meta = []
    guids: set[int] = set()
    for dep in deps:
        cls = dep.get("class_name") or ""
        kind = classify(cls)
        if not kind:
            continue
        loc = dep.get("initial_location") or {}
        if not isinstance(loc, dict):
            continue
        guid = jint(dep.get("actor_guid"))
        if guid is not None:
            guids.add(guid)
        # Deployable.team is often a SquadState guid (90/93) — ignore unless 1/2.
        dep_team = jint(dep.get("team"))
        if dep_team not in (1, 2):
            dep_team = None
        world_meta.append(
            {
                "kind": kind,
                "class_name": cls,
                "team": team_from_class(cls, dep_team),
                "x": round1(num(loc.get("x")) or 0),
                "y": round1(num(loc.get("y")) or 0),
                "z": round1(num(loc.get("z")) or 0),
                "t0": jint(dep.get("open_time_ms")) or 0,
                "t1": jint(dep.get("close_time_ms")),
                "radius_m": radius_for(kind),
                "actor_guid": guid,
                "health0": num(dep.get("health")),
            }
        )

    health: dict[int, list] = defaultdict(list)
    ammo: dict[int, list] = defaultdict(list)
    owning_fob: dict[int, int] = {}
    instigator: dict[int, list] = defaultdict(list)
    squad_state: dict[int, list] = defaultdict(list)

    print("scan properties...")
    with SQRJ.open("rb") as fh:
        for ev in ijson.items(fh, "events.properties.item"):
            actor = jint(ev.get("actor_guid"))
            pn = ev.get("property_name") or ""
            t = jint(ev.get("t_ms")) or 0
            dec = ev.get("decoded") or {}
            if not isinstance(dec, dict):
                continue

            # Keep expanding player actor map (Owner / Soldier)
            if actor is not None and actor in by_ps and pn in ("Soldier", "CurrentPawn"):
                pawn = jint(dec.get("int_packed"))
                if pawn:
                    actor_to_name[pawn] = by_ps[actor]
            if actor is not None and pn == "Owner":
                owner = jint(dec.get("int_packed"))
                if owner in by_ps:
                    leaf = ((ev.get("group_path") or "").rsplit(".", 1)[-1] or "").lower()
                    if "soldier" in leaf or "pawn" in leaf or "character" in leaf:
                        actor_to_name[actor] = by_ps[owner]

            if actor not in guids:
                continue

            if pn == "Health":
                hp = num(dec.get("float32"))
                if hp is not None:
                    health[actor].append({"t": t, "hp": round1(hp)})
            elif pn == "Ammo":
                a = num(dec.get("float32"))
                if a is None:
                    a = num(dec.get("int32"))
                if a is not None and 0 <= a <= 20000:
                    ammo[actor].append({"t": t, "ammo": round1(a)})
            elif pn == "OwningFob":
                fob = jint(dec.get("int_packed"))
                if fob:
                    owning_fob[actor] = fob
            elif pn == "Instigator":
                inst = jint(dec.get("int_packed"))
                if inst:
                    instigator[actor].append({"t": t, "actor": inst})
            elif pn == "SquadState":
                ss = jint(dec.get("int_packed"))
                if ss is not None:
                    squad_state[actor].append({"t": t, "squad_state": ss})

    with SQRJ.open("rb") as fh:
        squads = list(ijson.items(fh, "squads.item"))
    ss_to_squad: dict[int, int] = {}
    ss_to_team: dict[int, int] = {}
    for s in squads:
        sid = jint(s.get("id"))
        g = jint(s.get("squad_state_guid"))
        if g is None:
            continue
        if sid is not None:
            ss_to_squad[g] = sid
        # Canon: raw_team_id → viewer team (sqrj team_id/faction often collapsed).
        tid = viewer_team_from_raw(jint(s.get("raw_team_id")))
        if tid not in (1, 2):
            lead = (s.get("leader_name") or s.get("creator_name") or "").strip()
            tid = by_name_team.get(lead) if lead else None
        if tid in (1, 2):
            ss_to_team[g] = tid

    # Back-fill player teams from their squad_state (fixes PLA-all-team1 collapse).
    for name, g in by_name_ss.items():
        if by_name_team.get(name) in (1, 2):
            continue
        if g is not None and g in ss_to_team:
            by_name_team[name] = ss_to_team[g]

    # resolve placer names from instigator actors
    placer_by_guid: dict[int, str] = {}
    for guid, events in instigator.items():
        for ev in events:
            name = actor_to_name.get(ev["actor"])
            if name:
                placer_by_guid[guid] = name
                break

    print(
        "actor_to_name",
        len(actor_to_name),
        "placers",
        len(placer_by_guid),
        "owning_fob",
        len(owning_fob),
    )

    # Build radio ammo lookup by guid
    ammo_slim = {g: slim_series(arr, "ammo", min_dt=800, min_d=5) for g, arr in ammo.items()}

    world = []
    for meta in world_meta:
        guid = meta["actor_guid"]
        row = {
            "kind": meta["kind"],
            "class_name": meta["class_name"],
            "team": meta["team"],
            "x": meta["x"],
            "y": meta["y"],
            "z": meta["z"],
            "t0": meta["t0"],
            "t1": meta["t1"],
            "radius_m": meta["radius_m"],
            "actor_guid": guid,
        }
        if guid is not None and health.get(guid):
            row["health"] = slim_series(health[guid], "hp", min_dt=500, min_d=3)
        elif meta["health0"] is not None:
            row["health"] = [{"t": meta["t0"], "hp": round1(meta["health0"])}]

        # Ammo: on FOB directly; HAB inherits from OwningFob
        ammo_src = None
        if guid is not None:
            if meta["kind"] == "radio" and guid in ammo_slim:
                ammo_src = ammo_slim[guid]
            elif meta["kind"] in ("hab", "ammo"):
                if meta["kind"] == "ammo" and guid in ammo_slim:
                    ammo_src = ammo_slim[guid]
                else:
                    fob = owning_fob.get(guid)
                    if fob and fob in ammo_slim:
                        ammo_src = ammo_slim[fob]
                        row["fob_guid"] = fob
        if ammo_src:
            row["ammo"] = ammo_src

        placer = placer_by_guid.get(guid) if guid is not None else None
        if placer:
            row["placed_by"] = placer
            if row["team"] not in (1, 2):
                tid = by_name_team.get(placer)
                if tid in (1, 2):
                    row["team"] = tid

        squad_id = None
        squad_team = None
        if guid is not None:
            for ss in squad_state.get(guid) or []:
                sid = ss_to_squad.get(ss["squad_state"])
                if sid is not None:
                    squad_id = sid
                tid = ss_to_team.get(ss["squad_state"])
                if tid in (1, 2):
                    squad_team = tid
            if squad_id is None and placer:
                squad_id = by_name_squad.get(placer)
            if squad_team is None and placer:
                tid = by_name_team.get(placer)
                if tid in (1, 2):
                    squad_team = tid
        if squad_id is not None:
            row["squad_id"] = squad_id
        # Rally: generic BP_SquadRallyPoint has no faction — SquadState is truth.
        # HAB/radio: trust blueprint faction (RGF_/PLA_) over a sticky SquadState.
        if meta["kind"] == "rally" and squad_team in (1, 2):
            row["team"] = squad_team
        elif meta["kind"] in ("hab", "radio"):
            cls_team = team_from_class(meta["class_name"], None)
            if cls_team in (1, 2):
                row["team"] = cls_team
            elif row.get("team") not in (1, 2) and squad_team in (1, 2):
                row["team"] = squad_team
            elif row.get("team") not in (1, 2):
                tid = by_name_team.get(placer) if placer else None
                if tid in (1, 2):
                    row["team"] = tid
        elif row.get("team") not in (1, 2) and squad_team in (1, 2):
            row["team"] = squad_team

        world.append(row)

    for kind in ("hab", "radio", "rally", "ammo"):
        items = [w for w in world if w["kind"] == kind]
        print(
            kind,
            "n",
            len(items),
            "teams",
            dict(Counter(w.get("team") for w in items)),
            "hp",
            sum(1 for w in items if w.get("health")),
            "ammo",
            sum(1 for w in items if w.get("ammo")),
            "placer",
            sum(1 for w in items if w.get("placed_by")),
            "squad",
            sum(1 for w in items if w.get("squad_id") is not None),
        )
        if items:
            s = items[0]
            print(
                "  sample",
                {
                    "placed_by": s.get("placed_by"),
                    "squad_id": s.get("squad_id"),
                    "hp_n": len(s.get("health") or []),
                    "ammo_n": len(s.get("ammo") or []),
                    "ammo0": (s.get("ammo") or [{}])[0],
                },
            )

    for path in PATHS:
        if not path.exists():
            continue
        d = json.loads(path.read_text(encoding="utf-8"))
        d["world"] = world
        path.write_text(
            json.dumps(d, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        print("wrote", path, path.stat().st_size)


if __name__ == "__main__":
    main()
