#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Watchdog: public RP ladder must not silently shrink / drop anchors.

Exit 0 = OK, 1 = broken (optionally --heal from gold / last good bak).

  python3 scripts/verify_public_rp_integrity.py
  python3 scripts/verify_public_rp_integrity.py --heal
  python3 scripts/verify_public_rp_integrity.py --json
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
PUB = ROOT / "data" / "public"
LADDER = PUB / "rp-ladder.json"
LEDGER = PUB / "rp-ledger.json"
GOLD = Path(os.environ.get("BB_RUNTIME_GOLD_ROOT", "/var/backups/bb-runtime-gold")) / "latest" / "public"
STATE = PUB / "_public_rp_integrity_state.json"

# Anchors: nick or steam — must stay near floor RP if present in baseline.
ANCHORS = [
    # (label, nick_substrings, steam_id, min_rp)
    ("bambozy", ["bambozy"], "76561199165379598", 7000.0),
]


def nick_key(n: str) -> str:
    return "".join(str(n or "").strip().lower().split())


def load_ladder(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def find_player(players: dict, nicks: list[str], steam: str | None) -> dict | None:
    want = {nick_key(n) for n in nicks}
    if steam:
        for k in (f"s#{steam}", steam):
            if k in players and isinstance(players[k], dict):
                return {"key": k, **players[k]}
    for k, v in players.items():
        if not isinstance(v, dict):
            continue
        if nick_key(k) in want or nick_key(str(v.get("nick") or "")) in want:
            return {"key": k, **v}
    return None


def summarize(path: Path) -> dict:
    d = load_ladder(path)
    players = d.get("players") or {}
    return {
        "path": str(path),
        "updatedAt": d.get("updatedAt"),
        "players": len(players),
        "matches": len(d.get("matches") or []),
        "size": path.stat().st_size if path.is_file() else 0,
    }


def check(ladder_path: Path) -> tuple[bool, dict]:
    if not ladder_path.is_file() or ladder_path.stat().st_size < 10_000:
        return False, {"error": "ladder missing/tiny", "path": str(ladder_path)}
    d = load_ladder(ladder_path)
    players = d.get("players") or {}
    matches = d.get("matches") or []
    report: dict = {
        "ok": True,
        "players": len(players),
        "matches": len(matches),
        "updatedAt": d.get("updatedAt"),
        "anchors": [],
        "problems": [],
    }
    # Absolute floors — wiped boards are ~199 matches / ~8k players after Dec wipe.
    # Healthy post-steam bak was 1271 matches / 23k players.
    if len(matches) < 400:
        report["ok"] = False
        report["problems"].append(f"matches too low: {len(matches)} (<400)")
    if len(players) < 10000:
        report["ok"] = False
        report["problems"].append(f"players too low: {len(players)} (<10000)")

    for label, nicks, steam, min_rp in ANCHORS:
        hit = find_player(players, nicks, steam)
        row = {"label": label, "found": bool(hit), "minRp": min_rp}
        if not hit:
            report["ok"] = False
            report["problems"].append(f"anchor missing: {label}")
            row["rp"] = None
        else:
            rp = float(hit.get("rp") or 0)
            row["rp"] = rp
            row["key"] = hit.get("key")
            row["nick"] = hit.get("nick")
            if rp < min_rp:
                report["ok"] = False
                report["problems"].append(
                    f"anchor {label} rp={rp} below floor {min_rp}"
                )
        report["anchors"].append(row)

    # Shrink vs last good state
    if STATE.is_file():
        try:
            prev = json.loads(STATE.read_text(encoding="utf-8"))
            prev_m = int(prev.get("matches") or 0)
            prev_p = int(prev.get("players") or 0)
            if prev_m >= 400 and len(matches) < int(prev_m * 0.85):
                report["ok"] = False
                report["problems"].append(
                    f"matches shrank {prev_m}→{len(matches)}"
                )
            if prev_p >= 10000 and len(players) < int(prev_p * 0.85):
                report["ok"] = False
                report["problems"].append(
                    f"players shrank {prev_p}→{len(players)}"
                )
        except Exception as e:
            report["problems"].append(f"state read: {e}")

    return report["ok"], report


def save_state(report: dict) -> None:
    payload = {
        "savedAt": datetime.now(timezone.utc).isoformat(),
        "players": report.get("players"),
        "matches": report.get("matches"),
        "updatedAt": report.get("updatedAt"),
        "anchors": report.get("anchors"),
    }
    STATE.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")


def best_bak() -> Path | None:
    cands: list[tuple[int, Path]] = []
    for p in PUB.glob("**/rp-ladder.json"):
        if p.resolve() == LADDER.resolve():
            continue
        try:
            d = load_ladder(p)
            players = d.get("players") or {}
            n = len(players)
            if n < 10000:
                continue
            if find_player(players, ["bambozy"], "76561199165379598"):
                cands.append((n, p))
        except Exception:
            continue
    if not cands:
        return None
    cands.sort(key=lambda x: -x[0])
    return cands[0][1]


def heal() -> dict:
    bak_ladder = best_bak()
    if not bak_ladder:
        gold_l = GOLD / "rp-ladder.json"
        if gold_l.is_file():
            bak_ladder = gold_l
    if not bak_ladder:
        return {"healed": False, "error": "no suitable bak/gold"}
    bak_dir = bak_ladder.parent
    bak_ledger = bak_dir / "rp-ledger.json"
    if not bak_ledger.is_file():
        return {"healed": False, "error": f"no ledger next to {bak_ladder}"}

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    safe = PUB / f"_bak_pre_heal_{stamp}"
    safe.mkdir(parents=True, exist_ok=True)
    if LADDER.is_file():
        shutil.copy2(LADDER, safe / "rp-ladder.json")
    if LEDGER.is_file():
        shutil.copy2(LEDGER, safe / "rp-ledger.json")
    shutil.copy2(bak_ladder, LADDER)
    shutil.copy2(bak_ledger, LEDGER)

    # steam remap if nick keys still present
    mig = HERE / "migrate_public_rp_steam_keys.py"
    if mig.is_file():
        subprocess.run([sys.executable, str(mig), "--apply"], cwd=str(ROOT), check=False)
    subprocess.run(
        [sys.executable, str(HERE / "rp_ladder_db.py"), "--scope", "PUBLIC"],
        cwd=str(ROOT),
        check=False,
    )
    cache = ROOT / "data" / "cache" / "public-rating-page.json"
    if cache.is_file():
        cache.unlink()
    gen = ROOT / "data" / "cache" / "public-rating-generation"
    gen.parent.mkdir(parents=True, exist_ok=True)
    gen.write_text(datetime.now(timezone.utc).isoformat() + "\n", encoding="utf-8")
    ok, report = check(LADDER)
    if ok:
        save_state(report)
    return {"healed": ok, "from": str(bak_ladder), "safe": str(safe), "report": report}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--heal", action="store_true")
    ap.add_argument("--json", action="store_true")
    ap.add_argument("--save-state", action="store_true", help="write baseline if OK")
    args = ap.parse_args()

    ok, report = check(LADDER)
    if (not ok) and args.heal:
        healed = heal()
        report = {"before": report, **healed}
        ok = bool(healed.get("healed"))
    elif ok and (args.save_state or not STATE.is_file()):
        save_state(report)

    if args.json:
        print(json.dumps({"ok": ok, **report}, ensure_ascii=False, indent=2))
    else:
        status = "OK" if ok else "FAIL"
        print(f"public RP integrity: {status}")
        print(
            f"  players={report.get('players')} matches={report.get('matches')} "
            f"updatedAt={report.get('updatedAt')}"
        )
        for a in report.get("anchors") or []:
            print(f"  anchor {a.get('label')}: found={a.get('found')} rp={a.get('rp')}")
        for p in report.get("problems") or []:
            print(f"  ! {p}")
        if "from" in report:
            print(f"  heal from {report.get('from')} → ok={report.get('healed')}")
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
