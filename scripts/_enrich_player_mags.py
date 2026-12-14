#!/usr/bin/env python3
from __future__ import annotations
import os

"""Write player.mags timeline from weapon Magazines (int_packed) via Owner→pawn→name.

Soldier actors do not replicate NumMagazines in this sqrj; rifles/pistols do.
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

SKIP_LEAF = (
    "binocular",
    "bayonet",
    "smoke",
    "melee",
    "knife",
    "ammo bag",
    "ammobag",
)
PISTOL_LEAF = ("mp443", "l131a1", "m9", "pistol", "m17", "tt33")


def num(v):
    if isinstance(v, Decimal):
        return float(v)
    if isinstance(v, (int, float)):
        return float(v)
    return None


def jint(v):
    n = num(v)
    return int(n) if n is not None else None


def weapon_rank(leaf: str) -> int:
    low = leaf.lower()
    if any(x in low for x in SKIP_LEAF):
        return -1
    if any(x in low for x in PISTOL_LEAF):
        return 1
    if "vehicles" in low:
        return -1
    # rifles / LMGs / launchers
    return 3


def slim_mags(arr: list[dict]) -> list[dict]:
    arr = sorted(arr, key=lambda x: x["t"])
    out: list[dict] = []
    for s in arr:
        if out and out[-1]["t"] == s["t"]:
            out[-1] = s
            continue
        if out and out[-1]["mags"] == s["mags"]:
            continue
        out.append(s)
    return out


def main() -> None:
    viewer = json.loads(PATHS[0].read_text(encoding="utf-8"))

    ps_name: dict[int, str] = {}
    pawn_name: dict[int, str] = {}
    with SQRJ.open("rb") as fh:
        for p in ijson.items(fh, "players.item"):
            name = (p.get("name") or "").strip()
            ps = jint(p.get("player_state_guid"))
            if name and ps is not None:
                ps_name[ps] = name
            for key in ("soldier_guid", "current_pawn_guid"):
                g = jint(p.get(key))
                if name and g is not None:
                    pawn_name[g] = name

    owner: dict[int, int] = {}
    # name -> list of (t, mags, rank)
    raw: dict[str, list[tuple[int, int, int]]] = defaultdict(list)

    print("scan Magazines…")
    with SQRJ.open("rb") as fh:
        for ev in ijson.items(fh, "events.properties.item"):
            pn = ev.get("property_name") or ""
            actor = jint(ev.get("actor_guid"))
            if actor is None:
                continue
            dec = ev.get("decoded") or {}
            if not isinstance(dec, dict):
                continue
            gp = ev.get("group_path") or ""
            t = jint(ev.get("t_ms")) or 0
            low = gp.lower()

            if pn in ("Soldier", "CurrentPawn") and actor in ps_name:
                pawn = jint(dec.get("int_packed"))
                if pawn:
                    pawn_name[pawn] = ps_name[actor]

            if pn == "Owner":
                o = jint(dec.get("int_packed"))
                if o is not None:
                    owner[actor] = o
                continue

            if pn != "Magazines":
                continue
            if "vehicles/" in low or "fobradio" in low:
                continue
            leaf = gp.rsplit(".", 1)[-1]
            rank = weapon_rank(leaf)
            if rank < 0:
                continue
            ip = jint(dec.get("int_packed"))
            if ip is None or not (0 <= ip <= 30):
                continue
            ow = owner.get(actor)
            if ow is None:
                continue
            name = pawn_name.get(ow) or ps_name.get(ow)
            if not name:
                continue
            raw[name].append((t, ip, rank))

    # At each timestamp keep highest-rank weapon (rifle > pistol)
    n_players = 0
    for p in viewer.get("players") or []:
        name = p.get("name")
        if not name:
            continue
        rows = raw.get(name) or []
        if not rows:
            p["mags"] = []
            continue
        rows.sort(key=lambda x: (x[0], x[2]))
        best_at_t: dict[int, tuple[int, int]] = {}
        for t, mags, rank in rows:
            prev = best_at_t.get(t)
            if prev is None or rank >= prev[1]:
                best_at_t[t] = (mags, rank)
        # forward: also prefer keeping rifle count when pistol updates alone
        last_rifle: int | None = None
        timeline: list[dict] = []
        for t in sorted(best_at_t):
            mags, rank = best_at_t[t]
            if rank >= 3:
                last_rifle = mags
                timeline.append({"t": t, "mags": mags})
            elif last_rifle is None:
                timeline.append({"t": t, "mags": mags})
            # pistol-only update: ignore if we already have rifle mags
        p["mags"] = slim_mags(timeline)
        if p["mags"]:
            n_players += 1

    print("players with mags", n_players)
    for path in PATHS:
        path.write_text(
            json.dumps(viewer, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        print("wrote", path, path.stat().st_size)


if __name__ == "__main__":
    main()
