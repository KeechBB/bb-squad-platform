#!/usr/bin/env python3
from __future__ import annotations
import os

"""Rebuild player status:
  nok/ранен = incapacitated, can be revived (bandage)
  dead      = give-up / bleed-out, waiting HAB/Rally redeploy (does not run)
  alive     = fighting
"""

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


def slim_status(arr: list[dict]) -> list[dict]:
    arr = sorted(arr, key=lambda x: x["t"])
    out: list[dict] = []
    for s in arr:
        if out and out[-1]["t"] == s["t"]:
            out[-1] = s
            continue
        if out and out[-1]["status"] == s["status"]:
            continue
        out.append(s)
    return out


def main() -> None:
    viewer = json.loads(PATHS[0].read_text(encoding="utf-8"))

    with SQRJ.open("rb") as fh:
        players_raw = list(ijson.items(fh, "players.item"))
    with SQRJ.open("rb") as fh:
        kills = list(ijson.items(fh, "events.kills.item"))

    ps_name: dict[int, str] = {}
    pawn_name: dict[int, str] = {}
    for p in players_raw:
        name = (p.get("name") or "").strip()
        ps = jint(p.get("player_state_guid"))
        if name and ps is not None:
            ps_name[ps] = name
        for key in ("soldier_guid", "current_pawn_guid"):
            g = jint(p.get(key))
            if name and g is not None:
                pawn_name[g] = name

    # Index incap times per victim for pairing
    incap_times: dict[str, list[int]] = defaultdict(list)
    for k in kills:
        t = jint(k.get("t_ms")) or 0
        if t < 5000:
            continue
        vic = (k.get("victim_name") or "").strip()
        if not vic:
            continue
        if k.get("was_incap"):
            incap_times[vic].append(t)

    status: dict[str, list] = defaultdict(list)

    for k in kills:
        t = jint(k.get("t_ms")) or 0
        if t < 5000:
            continue
        vic = (k.get("victim_name") or "").strip()
        if not vic:
            continue
        if k.get("was_incap"):
            status[vic].append({"t": t, "status": "nok"})
            continue
        # was_incap=False often pairs with NOK at same second (kill credit) —
        # that is NOT give-up. Only treat as dead if no recent NOK.
        paired = any(abs(ti - t) <= 1200 for ti in incap_times.get(vic) or [])
        if paired:
            continue
        status[vic].append({"t": t, "status": "dead"})

    print("scan life flags...")
    last_wounded: dict[int, bool] = {}
    last_hp: dict[int, float] = {}
    last_status_name: dict[str, str] = {}
    nok_since: dict[str, int] = {}
    health: dict[str, list] = defaultdict(list)

    with SQRJ.open("rb") as fh:
        for ev in ijson.items(fh, "events.properties.item"):
            pn = ev.get("property_name") or ""
            actor = jint(ev.get("actor_guid"))
            t = jint(ev.get("t_ms")) or 0
            if t < 5000 or actor is None:
                continue
            dec = ev.get("decoded") or {}
            if not isinstance(dec, dict):
                continue
            leaf = ((ev.get("group_path") or "").rsplit(".", 1)[-1] or "")
            low = leaf.lower()

            if pn in ("Soldier", "CurrentPawn") and actor in ps_name:
                pawn = jint(dec.get("int_packed"))
                if pawn:
                    pawn_name[pawn] = ps_name[actor]

            if pn == "Owner":
                owner = jint(dec.get("int_packed"))
                if owner in ps_name and "soldier" in low:
                    pawn_name[actor] = ps_name[owner]

            name = pawn_name.get(actor) or ps_name.get(actor)
            if not name:
                continue

            if pn in ("bIsWounded", "bWounded") and "soldier" in low:
                val = dec.get("boolean")
                if val is True:
                    last_wounded[actor] = True
                    status[name].append({"t": t, "status": "nok"})
                    last_status_name[name] = "nok"
                    nok_since[name] = t
                elif val is False and last_wounded.get(actor):
                    last_wounded[actor] = False
                    # Wound flag clear is NOT a revive by itself — engine clears it
                    # on give-up / pawn teardown while Health stays ≤0 or -300.
                    cur_hp = last_hp.get(actor)
                    if cur_hp is not None and cur_hp >= 1:
                        status[name].append({"t": t, "status": "alive"})
                        last_status_name[name] = "alive"
                        nok_since.pop(name, None)
                    elif cur_hp is not None and cur_hp <= -250:
                        status[name].append({"t": t, "status": "dead"})
                        last_status_name[name] = "dead"
                        nok_since.pop(name, None)
                    # else keep nok; wait for Health restore or bKilled

            if pn == "bKilled" and "soldier" in low:
                if dec.get("boolean") is True:
                    # Give-up / confirmed death while waiting redeploy
                    status[name].append({"t": t, "status": "dead"})
                    last_status_name[name] = "dead"
                    nok_since.pop(name, None)

            if pn == "Health" and "soldier" in low:
                hp = num(dec.get("float32"))
                if hp is None:
                    continue
                prev = last_hp.get(actor)
                last_hp[actor] = hp
                arr_hp = health[name]
                if (
                    not arr_hp
                    or abs(arr_hp[-1]["hp"] - hp) >= 1
                    or t - arr_hp[-1]["t"] > 4000
                ):
                    arr_hp.append({"t": t, "hp": round(hp, 1)})
                cur = last_status_name.get(name)
                # Respawn / revive: new pawn often starts at ≥50 from dead/nok
                # (actor guid changes, so don't require prev≤1 on same actor).
                if hp >= 50 and cur in ("dead", "nok"):
                    status[name].append({"t": t, "status": "alive"})
                    last_status_name[name] = "alive"
                    last_wounded[actor] = False
                    nok_since.pop(name, None)
                elif (
                    hp <= -250
                    and cur in ("alive", "nok")
                    and (prev is None or prev > -250)
                ):
                    # -300 sentinel while we thought they were up / nok → dead
                    status[name].append({"t": t, "status": "dead"})
                    last_status_name[name] = "dead"
                    last_wounded[actor] = False
                    nok_since.pop(name, None)
                elif (
                    cur == "alive"
                    and hp <= 0
                    and (prev is None or prev > 0)
                ):
                    # Dropped to 0 without a kill/wound event — treat as nok
                    status[name].append({"t": t, "status": "nok"})
                    last_status_name[name] = "nok"
                    last_wounded[actor] = True
                    nok_since[name] = t

    # Delayed unpaired kills while already nok → give-up
    for k in kills:
        t = jint(k.get("t_ms")) or 0
        if t < 5000 or k.get("was_incap"):
            continue
        vic = (k.get("victim_name") or "").strip()
        if not vic:
            continue
        # if there was a nok > 2s earlier and no alive since, add dead
        earlier_noks = [ti for ti in incap_times.get(vic) or [] if 2000 <= t - ti <= 180000]
        if earlier_noks:
            status[vic].append({"t": t, "status": "dead"})

    # Respawn often updates position before Health/status: big teleport while
    # dead/nok → insert alive so the corpse icon does not stick at the kill spot.
    tracks = {
        str(tr.get("key")): (tr.get("samples") or [])
        for tr in (viewer.get("tracks") or {}).get("players") or []
        if tr.get("key")
    }
    TELEPORT_UU = 8000.0
    for name, arr in list(status.items()):
        samp = tracks.get(name) or []
        if len(samp) < 2 or not arr:
            continue

        def pos_at(t: int):
            best = None
            for s in samp:
                if int(s.get("t") or 0) > t:
                    break
                best = s
            return best

        extra: list[dict] = []
        events = sorted(arr, key=lambda x: x["t"])
        ei = 0
        cur_st = "alive"
        down_pos: tuple[float, float] | None = None
        for s in samp:
            t = int(s.get("t") or 0)
            while ei < len(events) and int(events[ei]["t"]) <= t:
                cur_st = events[ei]["status"]
                if cur_st in ("dead", "nok", "wounded"):
                    p0 = pos_at(int(events[ei]["t"]))
                    down_pos = (
                        (float(p0["x"]), float(p0["y"])) if p0 else down_pos
                    )
                else:
                    down_pos = None
                ei += 1
            if cur_st not in ("dead", "nok", "wounded") or down_pos is None:
                continue
            dx = float(s["x"]) - down_pos[0]
            dy = float(s["y"]) - down_pos[1]
            if (dx * dx + dy * dy) ** 0.5 >= TELEPORT_UU:
                extra.append({"t": t, "status": "alive"})
                cur_st = "alive"
                down_pos = None
        if extra:
            status[name] = slim_status(list(arr) + extra)

    counts = {"nok": 0, "dead": 0, "alive": 0}
    for p in viewer.get("players") or []:
        name = p.get("name")
        if not name:
            continue
        arr = slim_status(status.get(name) or [])
        if not arr or arr[0]["t"] > 1000 or arr[0]["status"] != "alive":
            arr = [{"t": 0, "status": "alive"}] + [s for s in arr if s["t"] > 0 or s["status"] != "alive"]
        p["status"] = slim_status(arr)
        hp_arr = health.get(name) or []
        if hp_arr:
            p["health"] = hp_arr
        for s in p["status"]:
            counts[s["status"]] = counts.get(s["status"], 0) + 1

    print("status counts", counts)
    for want in ("r4mp", "Azure", "DirecTor", "MusKeR"):
        for p in viewer.get("players") or []:
            if p.get("name") == want:
                print(want, p.get("status")[:10], "n", len(p.get("status") or []))
                break

    for path in PATHS:
        path.write_text(
            json.dumps(viewer, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        print("wrote", path, path.stat().st_size)


if __name__ == "__main__":
    main()
