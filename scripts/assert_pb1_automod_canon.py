#!/usr/bin/env python3
"""Fail if «Глаз бога» TK/daily-kick canon pins are missing or wrong."""
from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CANDIDATES = [
    ROOT / "scripts" / "bb_pb1_automod.py",
    Path("/home/squad/bb_pb1_automod.py"),
    Path("/var/www/bb-squad-platform/scripts/bb_pb1_automod.py"),
]

# Canon PIN (Alex 11.12.2026): two TK kick types + 3rd any-kick/24h → ban 1d
NEED = {
    "TK_KICK_N": 2,  # burst: 2 TK ≤30s → kick
    "TK_BURST_SEC": 30,
    "TK_ACCUM_KICK_N": 3,  # accum: 3rd TK even if >30s gaps → kick (log 1/3)
    "DAILY_KICK_BAN_AFTER": 3,  # 3rd automod kick / 24h → ban
    "DAILY_KICK_BAN_DAYS": 1,
}
NEED_STEAMS = (
    "76561198028435874",  # Keech
    "76561199421997729",  # Shmeliys YouTube
)


def check(path: Path) -> list[str]:
    if not path.is_file():
        return [f"missing {path}"]
    text = path.read_text(encoding="utf-8", errors="replace")
    errs: list[str] = []
    for name, want in NEED.items():
        m = re.search(rf"^{name}\s*=\s*(\d+)", text, re.M)
        if not m:
            errs.append(f"{path}: {name} not found")
        elif int(m.group(1)) != want:
            errs.append(f"{path}: {name}={m.group(1)} want {want}")
    if "DAILY_KICK_WINDOW_SEC" not in text:
        errs.append(f"{path}: DAILY_KICK_WINDOW_SEC missing")
    if "IMMUNE_STEAMS" not in text:
        errs.append(f"{path}: IMMUNE_STEAMS missing")
    for sid in NEED_STEAMS:
        if sid not in text:
            errs.append(f"{path}: immune steam {sid} missing")
    return errs


def main() -> int:
    paths = [Path(p) for p in sys.argv[1:]] or [p for p in CANDIDATES if p.is_file()]
    if not paths:
        print("no automod files to check", file=sys.stderr)
        return 2
    bad: list[str] = []
    for p in paths:
        bad.extend(check(p))
        if not bad or bad[-1].startswith("missing"):
            continue
        print(f"ok {p}")
    if bad:
        for line in bad:
            print(line, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
