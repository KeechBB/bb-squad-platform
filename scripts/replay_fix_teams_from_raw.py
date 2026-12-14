#!/usr/bin/env python3
"""Fix viewer team colors when sqrj collapsed all players to team_id=1.

Uses squad raw_team_id from match.sqrj.json:
  raw 2 → viewer Team 1 (red)
  raw 1 → viewer Team 2 (blue)

Usage:
  python3 scripts/replay_fix_teams_from_raw.py \\
    --archive /opt/bb-replay/archive/bb_YYYYMMDD_HHMMSS_Layer \\
    [--site /var/www/bb-squad-platform/data/replays/STEM.json]
"""
from __future__ import annotations

import argparse
import json
from collections import Counter
from pathlib import Path


def viewer_team(raw: int) -> int:
    return 1 if raw == 2 else 2


def viewer_faction(raw: int, teams_meta: list) -> str:
    # Prefer faction labels from sqrj teams if present (id 0/1 ≈ raw quirks).
    facs = [(t.get("faction") or "").upper() for t in teams_meta if t.get("faction")]
    if len(facs) >= 2:
        # Canon: team1 gets first non-PLA-ish if possible
        a, b = facs[0], facs[1]
        if raw == 2:
            return a if a else "RGF"
        return b if b else "PLA"
    return "RGF" if raw == 2 else "PLA"


def build_name_raw(sqrj: dict) -> dict[str, int]:
    squads = sqrj.get("squads") or []
    guid_raw: dict[int, int] = {}
    for s in squads:
        g = s.get("squad_state_guid")
        raw = s.get("raw_team_id")
        if g is None or raw not in (1, 2):
            continue
        guid_raw[int(g)] = int(raw)

    name_raw: dict[str, int] = {}
    for p in sqrj.get("players") or []:
        name = (p.get("name") or "").strip()
        if not name:
            continue
        g = p.get("squad_state_guid")
        if g is not None and int(g) in guid_raw:
            name_raw[name] = guid_raw[int(g)]
            continue
        sid = p.get("squad_id")
        cands = [
            s
            for s in squads
            if s.get("id") == sid and s.get("raw_team_id") in (1, 2)
        ]
        if len({int(s["raw_team_id"]) for s in cands}) == 1:
            name_raw[name] = int(cands[0]["raw_team_id"])
    return name_raw


def patch_viewer(path: Path, name_raw: dict[str, int], teams_meta: list) -> Counter:
    d = json.loads(path.read_text(encoding="utf-8"))
    fixed = 0
    for pl in d.get("players") or []:
        name = (pl.get("name") or "").strip()
        raw = name_raw.get(name)
        if raw not in (1, 2):
            continue
        pl["team_id"] = viewer_team(raw)
        pl["faction"] = viewer_faction(raw, teams_meta)
        fixed += 1
    d["teams"] = [
        {"id": 1, "name": None, "faction": viewer_faction(2, teams_meta), "tickets": None},
        {"id": 2, "name": None, "faction": viewer_faction(1, teams_meta), "tickets": None},
    ]
    path.write_text(json.dumps(d, ensure_ascii=False) + "\n", encoding="utf-8")
    c = Counter(p.get("team_id") for p in d.get("players") or [])
    print(path, "fixed", fixed, "counts", dict(c))
    return c


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--archive", required=True, type=Path)
    ap.add_argument("--site", type=Path, default=None)
    args = ap.parse_args()
    sqrj_path = args.archive / "match.sqrj.json"
    viewer_path = args.archive / "viewer.json"
    if not sqrj_path.is_file():
        raise SystemExit(f"missing {sqrj_path}")
    sqrj = json.loads(sqrj_path.read_text(encoding="utf-8"))
    name_raw = build_name_raw(sqrj)
    print("mapped", len(name_raw), Counter(name_raw.values()))
    teams_meta = sqrj.get("teams") or []
    if viewer_path.is_file():
        patch_viewer(viewer_path, name_raw, teams_meta)
    if args.site and args.site.is_file():
        patch_viewer(args.site, name_raw, teams_meta)
    elif args.site is None:
        stem = args.archive.name
        guess = Path("/var/www/bb-squad-platform/data/replays") / f"{stem}.json"
        if guess.is_file():
            patch_viewer(guess, name_raw, teams_meta)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
