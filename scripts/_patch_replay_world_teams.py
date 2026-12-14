#!/usr/bin/env python3
"""Fix viewer.json: team_id from role faction, reclassify rally/radio/hab."""
from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

STEM = "bb_20261213_232238_Narva_AAS_v1"
PATHS = [
    Path(f"/var/www/bb-squad-platform/data/replays/{STEM}.json"),
    Path(f"/opt/bb-replay/archive/{STEM}/viewer.json"),
]


def team_from_role(role: str | None, team_id) -> int | None:
    pref = ((role or "").split("_")[0] or "").upper()
    if pref in {"RGF", "RUS", "VDV", "MEA"}:
        return 1
    if pref in {"BAF", "USA", "USMC", "ADF", "CAF", "IMF"}:
        return 2
    if team_id in (1, 2):
        return int(team_id)
    if team_id == 0:
        return 1
    return team_id if team_id is not None else None


def team_from_class(cls: str | None, team) -> int | None:
    c = (cls or "").upper()
    if "_RGF" in c or "RGF_" in c:
        return 1
    if "_BAF" in c or "BAF_" in c or "WOODLAND" in c:
        return 2
    if team in (1, 2):
        return int(team)
    if team == 0:
        return 1
    return None


def kind_from_class(kind: str, cls: str | None) -> str:
    c = (cls or "").lower()
    if "rally" in c:
        return "rally"
    if "radio" in c:
        return "radio"
    if any(x in c for x in ("hab", "bunker", "hescobunker", "forwardbase")):
        return "hab"
    if "ammo" in c:
        return "ammo"
    if "repair" in c:
        return "repair"
    return kind


def radius_for(kind: str) -> int:
    if kind == "radio":
        return 150
    if kind == "hab":
        return 100
    if kind == "rally":
        return 0
    return 30


def patch(path: Path) -> None:
    d = json.loads(path.read_text(encoding="utf-8"))
    for pl in d.get("players") or []:
        pl["team_id"] = team_from_role(pl.get("role"), pl.get("team_id"))
        fac = ((pl.get("role") or "").split("_")[0] or "").upper()
        if fac and not pl.get("faction"):
            pl["faction"] = fac
        elif fac in {"BAF", "RGF"} and pl.get("faction") != fac:
            pl["faction"] = fac
    kinds = Counter()
    teams = Counter()
    for w in d.get("world") or []:
        kind = kind_from_class(w.get("kind") or "", w.get("class_name"))
        w["kind"] = kind
        w["team"] = team_from_class(w.get("class_name"), w.get("team"))
        w["radius_m"] = radius_for(kind)
        kinds[kind] += 1
        teams[w["team"]] += 1
    path.write_text(
        json.dumps(d, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    pt = Counter(p.get("team_id") for p in d.get("players") or [])
    print(path, "players", dict(pt), "world", dict(kinds), "wteams", dict(teams))


def main() -> None:
    for p in PATHS:
        if p.exists():
            patch(p)
        else:
            print("skip missing", p)


if __name__ == "__main__":
    main()
