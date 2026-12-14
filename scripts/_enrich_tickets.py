#!/usr/bin/env python3
from __future__ import annotations
import os

"""Split interleaved SQTeamState.Tickets into team 1 / team 2 timelines.

SQRJ often emits a single Tickets stream. When the value jumps UP, treat that as
the other team's counter appearing / resuming. Hold-forward last known per team.
"""

import json
from decimal import Decimal
from pathlib import Path

import ijson

STEM = os.environ.get("REPLAY_STEM", "bb_20261213_232238_Narva_AAS_v1")
SQRJ = Path(f"/opt/bb-replay/archive/{STEM}/match.sqrj.json")
PATHS = [
    Path(f"/var/www/bb-squad-platform/data/replays/{STEM}.json"),
    Path(f"/opt/bb-replay/archive/{STEM}/viewer.json"),
]
JUMP = 3


def num(v):
    if isinstance(v, Decimal):
        return float(v)
    if isinstance(v, (int, float)):
        return float(v)
    return None


def jint(v):
    n = num(v)
    return int(n) if n is not None else None


def split_tickets(rows: list[tuple[int, int]], jump: int = JUMP):
    """rows: (t_ms, tickets). Return series for team1, team2."""
    a: list[dict] = []
    b: list[dict] = []
    active = "a"
    prev: int | None = None
    for t, v in rows:
        if prev is not None and v > prev + jump:
            active = "b" if active == "a" else "a"
        bucket = a if active == "a" else b
        # de-dupe identical consecutive values
        if bucket and bucket[-1]["v"] == v and bucket[-1]["t"] == t:
            prev = v
            continue
        if bucket and bucket[-1]["v"] == v:
            bucket[-1]["t"] = t
        else:
            bucket.append({"t": t, "v": v})
        prev = v
    return a, b


def main() -> None:
    rows: list[tuple[int, int]] = []
    print("scan Tickets…")
    with SQRJ.open("rb") as fh:
        for ev in ijson.items(fh, "events.properties.item"):
            if (ev.get("property_name") or "") != "Tickets":
                continue
            gp = ev.get("group_path") or ""
            if "SQTeamState" not in gp:
                continue
            dec = ev.get("decoded") or {}
            i32 = jint(dec.get("int32"))
            if i32 is None:
                continue
            t = jint(ev.get("t_ms")) or 0
            rows.append((t, i32))
    rows.sort(key=lambda x: x[0])
    a, b = split_tickets(rows)
    # Map first continuous series → team 1, second → team 2 (viewer team ids).
    tickets = {"1": a, "2": b}
    print(f"raw={len(rows)} team1={len(a)} team2={len(b)}")
    if a:
        print(" team1", a[0], "→", a[-1])
    if b:
        print(" team2", b[0], "→", b[-1])

    for path in PATHS:
        if not path.exists():
            print("skip missing", path)
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        data["tickets"] = tickets
        # also stamp final known onto teams meta when present
        teams = data.get("teams") or []
        finals = {
            1: a[-1]["v"] if a else None,
            2: b[-1]["v"] if b else None,
        }
        for tm in teams:
            # engine teams often 0/1; viewer uses 1/2 via faction
            fac = (tm.get("faction") or "").upper()
            tid = None
            if fac in ("RGF", "RUS", "VDV", "MEA"):
                tid = 1
            elif fac in ("BAF", "USA", "USMC", "ADF", "CAF"):
                tid = 2
            elif tm.get("id") in (0, 1):
                # fallback: id0→2 style unknown; leave tickets by finals order
                tid = 1 if tm.get("id") == 1 else 2
            if tid and finals.get(tid) is not None:
                tm["tickets"] = finals[tid]
        data["teams"] = teams
        path.write_text(
            json.dumps(data, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        print("wrote", path, path.stat().st_size)


if __name__ == "__main__":
    main()
