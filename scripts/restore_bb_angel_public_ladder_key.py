#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Surgical restore of public RP key `angel` (BB Sanya) from a richer backup.

SAFE:
- Touches ONLY players['angel'] in rp-ladder.json (and optionally rp-ledger.json).
- Never rewrites other players, calendars, training boards, or kits.
- Refuses to run if live angel already has more matches than the donor.
- Writes a tiny sidecar backup of the previous angel key first.

Usage:
  python3 scripts/restore_bb_angel_public_ladder_key.py
  python3 scripts/restore_bb_angel_public_ladder_key.py --also-ledger
  python3 scripts/restore_bb_angel_public_ladder_key.py --dry-run
"""
from __future__ import annotations

import argparse
import json
import os
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BB_STEAM = "76561198941350361"
KEY = "angel"

DONOR_CANDIDATES = [
    Path("/var/backups/bb-runtime-gold/FROZEN_2026-11-19_value-lock/public/rp-ladder.json"),
    ROOT / "data" / "public" / "_bak_full_rescore_20261103T163901Z" / "rp-ladder.json",
]


def _angel_info(players: dict) -> tuple[float | None, int]:
    row = players.get(KEY) if isinstance(players, dict) else None
    if not isinstance(row, dict):
        return None, 0
    rp = row.get("rp")
    try:
        rp_f = float(rp) if rp is not None else None
    except (TypeError, ValueError):
        rp_f = None
    return rp_f, len(row.get("matches") or [])


def _load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def _atomic_write(path: Path, obj: dict) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def pick_donor() -> tuple[Path, dict] | None:
    best: tuple[Path, dict, int] | None = None
    for p in DONOR_CANDIDATES:
        if not p.is_file():
            continue
        try:
            d = _load(p)
        except Exception as e:
            print(f"skip donor {p}: {e}")
            continue
        players = d.get("players") or {}
        _, n = _angel_info(players)
        if n < 5:
            continue
        if best is None or n > best[2]:
            best = (p, players[KEY], n)
    if not best:
        return None
    return best[0], best[1]


def patch_file(path: Path, donor_row: dict, *, dry_run: bool) -> bool:
    if not path.is_file():
        print(f"missing {path}")
        return False
    data = _load(path)
    players = data.get("players")
    if not isinstance(players, dict):
        print(f"no players dict in {path}")
        return False
    live_rp, live_n = _angel_info(players)
    donor_n = len(donor_row.get("matches") or [])
    donor_rp = donor_row.get("rp")
    print(f"{path.name}: live angel rp={live_rp} n={live_n} | donor rp={donor_rp} n={donor_n}")
    if live_n >= donor_n and live_rp is not None and live_rp > 1000.5:
        print("  keep live (already richer) — no write")
        return False
    if live_n >= donor_n:
        print("  keep live (n >= donor) — no write")
        return False

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    side = path.parent / f"_bak_angel_key_{stamp}.json"
    side.write_text(
        json.dumps({"key": KEY, "steamHint": BB_STEAM, "prev": players.get(KEY)}, ensure_ascii=False, indent=2)
        + "\n",
        encoding="utf-8",
    )
    print(f"  sidecar {side.name}")
    if dry_run:
        print("  dry-run skip write")
        return False
    players[KEY] = donor_row
    data["players"] = players
    data["updatedAt"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    _atomic_write(path, data)
    print(f"  wrote {path} angel n={donor_n}")
    return True


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--also-ledger", action="store_true", help="also patch rp-ledger.json (heavy)")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--donor", default=None, help="explicit donor rp-ladder.json")
    args = ap.parse_args()

    if args.donor:
        p = Path(args.donor)
        d = _load(p)
        donor_row = (d.get("players") or {}).get(KEY)
        if not isinstance(donor_row, dict):
            print("donor has no angel key")
            return 2
        donor_path = p
    else:
        picked = pick_donor()
        if not picked:
            print("no rich donor found")
            return 2
        donor_path, donor_row = picked
    print(f"donor={donor_path}")

    ladder = ROOT / "data" / "public" / "rp-ladder.json"
    changed = patch_file(ladder, donor_row, dry_run=args.dry_run)
    # mirror to kv-cache (disk is canon)
    kv = ROOT / "data" / "kv-cache" / "data" / "public" / "rp-ladder.json"
    if changed and kv.is_file() and not args.dry_run:
        kv.write_bytes(ladder.read_bytes())
        print(f"  mirrored → {kv}")

    if args.also_ledger:
        # Prefer matching ledger next to donor ladder
        ledger_donor = donor_path.parent / "rp-ledger.json"
        if ledger_donor.is_file():
            ld = _load(ledger_donor)
            row = (ld.get("players") or {}).get(KEY)
            if isinstance(row, dict):
                patch_file(ROOT / "data" / "public" / "rp-ledger.json", row, dry_run=args.dry_run)
                if not args.dry_run:
                    kv_led = ROOT / "data" / "kv-cache" / "data" / "public" / "rp-ledger.json"
                    live_led = ROOT / "data" / "public" / "rp-ledger.json"
                    if kv_led.parent.is_dir() and live_led.is_file():
                        # ledger is huge — mirror only if we actually patched
                        print("  ledger patched on disk; kv-cache mirror skipped (too large) — disk is canon")
            else:
                print("donor ledger has no angel key")
        else:
            print(f"no ledger beside donor: {ledger_donor}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
