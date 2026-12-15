#!/usr/bin/env python3
"""Copy role/kit/is_sl/is_cmd from match.sqrj.json onto viewer players."""
from __future__ import annotations

import json
import os
import re
from pathlib import Path

import ijson

STEM = os.environ.get("REPLAY_STEM", "bb_20261214_234434_Mutaha_AAS_v2")
SQRJ = Path(f"/opt/bb-replay/archive/{STEM}/match.sqrj.json")
PATHS = [
    Path(f"/var/www/bb-squad-platform/data/replays/{STEM}.json"),
    Path(f"/opt/bb-replay/archive/{STEM}/viewer.json"),
]


def kit_from_role(role: str) -> str:
    s = role or ""
    low = s.lower()
    if re.search(r"slcrewman|crewman.*squadleader", low):
        return "crew"
    if re.search(r"pilot", low) and re.search(r"sl|squadleader|lead", low):
        return "pilot"
    if re.search(r"(^|_)sl(_|$)|squadleader", low):
        return "sl"
    if "medic" in low or "corpsman" in low:
        return "medic"
    if re.search(r"(^|_)hat(_|$)|heavyantitank", low):
        return "hat"
    if re.search(r"(^|_)lat(_|$)|lightantitank", low):
        return "lat"
    if "automaticrifleman" in low or re.search(r"(^|_)ar(_|$)", low):
        return "ar"
    if "machinegunner" in low or re.search(r"(^|_)mg(_|$)", low):
        return "mg"
    if "grenadier" in low:
        return "grenadier"
    if "sniper" in low:
        return "sniper"
    if "marksman" in low:
        return "marksman"
    if "sapper" in low:
        return "sapper"
    if "engineer" in low:
        return "engineer"
    if "raider" in low:
        return "raider"
    if "scout" in low:
        return "scout"
    if "crewman" in low:
        return "crew"
    if "pilot" in low:
        return "pilot"
    if "recruit" in low or "rifleman" in low:
        return "rifle"
    return "rifle"


def is_sl_role(role: str) -> bool:
    low = (role or "").lower()
    if "slcrewman" in low:
        return True
    return bool(re.search(r"(^|_)sl(_|$)|squadleader", low)) and "pilot" not in low


def is_cmd_role(role: str) -> bool:
    low = (role or "").lower()
    return "commander" in low and "squad" not in low


def main() -> None:
    if not SQRJ.exists():
        raise SystemExit(f"missing {SQRJ}")
    by_name: dict[str, dict] = {}
    with SQRJ.open("rb") as fh:
        for p in ijson.items(fh, "players.item"):
            name = (p.get("name") or "").strip()
            if not name:
                continue
            role = (
                p.get("current_role_name")
                or p.get("deploy_role_name")
                or p.get("role")
                or ""
            )
            role = str(role).strip()
            if not role:
                continue
            by_name[name] = {
                "role": role,
                "kit": kit_from_role(role),
                "is_sl": is_sl_role(role),
                "is_cmd": is_cmd_role(role),
            }

    for path in PATHS:
        if not path.exists():
            print("skip", path)
            continue
        doc = json.loads(path.read_text(encoding="utf-8"))
        n = 0
        for pl in doc.get("players") or []:
            name = (pl.get("name") or "").strip()
            meta = by_name.get(name)
            if not meta:
                continue
            pl["role"] = meta["role"]
            pl["kit"] = meta["kit"]
            pl["is_sl"] = meta["is_sl"]
            pl["is_cmd"] = meta["is_cmd"]
            n += 1
        path.write_text(
            json.dumps(doc, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        print("wrote", path, "patched", n, "of", len(doc.get("players") or []))


if __name__ == "__main__":
    main()
