#!/usr/bin/env python3
from __future__ import annotations
import os

"""Fill viewer `tickets` timelines for team 1 / team 2.

1) Prefer SQTeamState.Tickets from demorec (interleaved stream → split by upward jumps).
2) If empty (Squad 10.7 demorec often omits Tickets): rebuild from kill-feed +
   TR1 SquadGame log match result (won/lost with N Tickets).
"""

import json
import re
from datetime import datetime, timezone, timedelta
from decimal import Decimal
from pathlib import Path

import ijson

STEM = os.environ.get("REPLAY_STEM", "bb_20261213_232238_Narva_AAS_v1")
SQRJ = Path(f"/opt/bb-replay/archive/{STEM}/match.sqrj.json")
PATHS = [
    Path(f"/var/www/bb-squad-platform/data/replays/{STEM}.json"),
    Path(f"/opt/bb-replay/archive/{STEM}/viewer.json"),
]
LOG_ROOT = Path(os.environ.get("BB_LOG_ARCHIVE_ROOT", "/var/www/bb-squad-logs"))
JUMP = 3

# Viewer faction → team id (same side colors as ReplayViewer).
FAC_TEAM = {
    "RGF": 1,
    "RUS": 1,
    "VDV": 1,
    "MEA": 1,
    "IMF": 1,
    "PLA": 2,
    "PLANMC": 2,
    "BAF": 2,
    "USA": 2,
    "USMC": 2,
    "ADF": 2,
    "CAF": 2,
    "WPMC": 2,
}

WIN_RE = re.compile(
    r"Team\s+(?P<id>\d+),\s+.+?\(\s*(?P<fac>[^)]+?)\s*\)\s+has\s+"
    r"(?P<outcome>won|lost)\s+the\s+match\s+with\s+(?P<n>\d+)\s+Tickets\s+"
    r"on\s+layer\s+(?P<layer>.+?)\s+\(",
    re.I,
)
TS_RE = re.compile(
    r"^\[(?P<y>\d{4})\.(?P<mo>\d{2})\.(?P<d>\d{2})-"
    r"(?P<h>\d{2})\.(?P<mi>\d{2})\.(?P<s>\d{2}):(?P<ms>\d{3})\]"
)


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
        if bucket and bucket[-1]["v"] == v and bucket[-1]["t"] == t:
            prev = v
            continue
        if bucket and bucket[-1]["v"] == v:
            bucket[-1]["t"] = t
        else:
            bucket.append({"t": t, "v": v})
        prev = v
    return a, b


def fac_short(fac: str) -> str:
    f = (fac or "").strip().upper()
    aliases = {
        "RUSSIAN GROUND FORCES": "RGF",
        "RUSSIAN AIRBORNE FORCES": "VDV",
        "PLA NAVY MARINE CORPS": "PLANMC",
        "PEOPLE'S LIBERATION ARMY": "PLA",
        "UNITED STATES ARMY": "USA",
        "UNITED STATES MARINE CORPS": "USMC",
        "BRITISH ARMED FORCES": "BAF",
        "AUSTRALIAN DEFENCE FORCE": "ADF",
        "CANADIAN ARMED FORCES": "CAF",
        "IRREGULAR MILITIA FORCES": "IMF",
        "MIDDLE EASTERN ALLIANCE": "MEA",
        "WESTERN PRIVATE MILITARY CONTRACTORS": "WPMC",
    }
    if f in aliases:
        return aliases[f]
    # already short?
    if f in FAC_TEAM:
        return f
    for key, short in aliases.items():
        if key in f or f in key:
            return short
    return f.split()[0] if f else ""


def append_point(series: list[dict], t: int, v: int) -> None:
    v = max(0, int(v))
    if series and series[-1]["v"] == v:
        series[-1]["t"] = t
        return
    series.append({"t": t, "v": v})


def demorec_tickets() -> tuple[list[dict], list[dict]]:
    if not SQRJ.exists():
        print("no sqrj", SQRJ)
        return [], []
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
    return split_tickets(rows)


def parse_recorded_at(data: dict) -> datetime | None:
    raw = data.get("recordedAt")
    if isinstance(raw, str) and raw.strip():
        try:
            # ISO or "2026-12-14T23:44:00+03:00"
            return datetime.fromisoformat(raw.replace("Z", "+00:00"))
        except ValueError:
            pass
    # fallback from stem bb_YYYYMMDD_HHMMSS_
    m = re.match(r"bb_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})_", STEM)
    if not m:
        return None
    # demorec timestamps on TR are local MSK
    msk = timezone(timedelta(hours=3))
    return datetime(
        int(m.group(1)),
        int(m.group(2)),
        int(m.group(3)),
        int(m.group(4)),
        int(m.group(5)),
        int(m.group(6)),
        tzinfo=msk,
    )


def layer_key(layer: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (layer or "").lower())


def find_log_finals(data: dict) -> dict[int, int] | None:
    """Return viewer-team → final tickets from SquadGame log match-end lines."""
    server = str(data.get("server") or "TR1").upper()
    if server not in {"TR1", "TR2", "TR3", "TR4", "TR5", "PB1", "PB2"}:
        server = "TR1"
    layer = str(data.get("layer") or data.get("title") or "")
    want = layer_key(layer)
    start = parse_recorded_at(data)
    if not start:
        print("no recordedAt — skip log finals")
        return None
    # Log timestamps are UTC-ish UE; TR archive uses same clock as demorec stem (MSK wall).
    # Match end usually within duration + 5 min of start.
    duration_ms = int(data.get("duration_ms") or 0)
    window_end = start + timedelta(milliseconds=max(duration_ms, 0) + 10 * 60 * 1000)
    window_start = start - timedelta(minutes=5)

    candidates = []
    live = LOG_ROOT / server / "_live" / "SquadGame.log"
    if live.exists():
        candidates.append(live)
    month = LOG_ROOT / server / f"{start.year:04d}-{start.month:02d}"
    if month.exists():
        candidates.extend(sorted(month.glob("SquadGame*.log"), reverse=True))

    print("scan logs for finals…", [str(p) for p in candidates[:4]])
    finals_engine: dict[int, tuple[int, str]] = {}  # engine team id → (tickets, fac)
    matched_layer = None
    win_utc0 = window_start.astimezone(timezone.utc)
    win_utc1 = window_end.astimezone(timezone.utc)

    import subprocess

    for path in candidates:
        if not path.exists():
            continue
        # Fast prefilter: only match-end lines (2.6GB logs otherwise crawl).
        try:
            proc = subprocess.run(
                ["grep", "-E", "won the match with|lost the match with", str(path)],
                capture_output=True,
                text=True,
                timeout=120,
                check=False,
            )
            lines = proc.stdout.splitlines()
        except Exception as e:
            print("grep failed", path, e)
            continue
        for line in lines:
            ts_m = TS_RE.match(line)
            if not ts_m:
                continue
            # SquadGame.log timestamps are UTC wall clock.
            ts = datetime(
                int(ts_m.group("y")),
                int(ts_m.group("mo")),
                int(ts_m.group("d")),
                int(ts_m.group("h")),
                int(ts_m.group("mi")),
                int(ts_m.group("s")),
                int(ts_m.group("ms")) * 1000,
                tzinfo=timezone.utc,
            )
            if ts < win_utc0 or ts > win_utc1:
                continue
            m = WIN_RE.search(line)
            if not m:
                continue
            lay = m.group("layer")
            # Layer match: "Mutaha AAS v2" vs "Mutaha_AAS_v2" / title.
            lk = layer_key(lay)
            if want and lk != want and want not in lk and lk not in want:
                continue
            eng_id = int(m.group("id"))
            n = int(m.group("n"))
            fac = fac_short(m.group("fac"))
            finals_engine[eng_id] = (n, fac)
            matched_layer = lay
        if len(finals_engine) >= 2:
            break

    if len(finals_engine) < 2:
        print("log finals not found", finals_engine, "layer", matched_layer)
        return None

    # Map engine team → viewer team via faction.
    out: dict[int, int] = {}
    for eng_id, (n, fac) in finals_engine.items():
        vid = FAC_TEAM.get(fac)
        if vid is None:
            # engine 1/2 often matches viewer 1/2 on TR
            vid = 1 if eng_id == 1 else 2
        out[vid] = n
        print(f"  log team eng={eng_id} fac={fac} → viewer {vid} tickets={n}")
    return out


def rebuild_from_feed(
    data: dict, finals: dict[int, int] | None
) -> tuple[list[dict], list[dict]]:
    """Death-based ticket timeline anchored so the end matches log finals when known."""
    team_of: dict[str, int] = {}
    for p in data.get("players") or []:
        name = p.get("name")
        tid = p.get("team_id")
        if name and tid in (1, 2):
            team_of[str(name)] = int(tid)

    feed = (data.get("events") or {}).get("feed") or []
    # Deduped death events (prefer incap=true rows; one life = one ticket).
    deaths: list[tuple[int, int]] = []
    seen: set[tuple[int, str]] = set()
    for e in feed:
        if e.get("revive") or e.get("world"):
            continue
        if e.get("incap") is False:
            continue
        vic = e.get("victim")
        if not vic:
            continue
        tid = team_of.get(str(vic))
        if tid not in (1, 2):
            continue
        t = int(e.get("t") or 0)
        key = (t // 1500, str(vic))
        if key in seen:
            continue
        seen.add(key)
        deaths.append((t, tid))
    deaths.sort(key=lambda x: x[0])

    death_count = {1: 0, 2: 0}
    for _, tid in deaths:
        death_count[tid] += 1

    duration = int(data.get("duration_ms") or 0)
    # AAS layers start equal. Default 250; raise if death-implied start is higher.
    if finals and 1 in finals and 2 in finals:
        implied = max(finals[1] + death_count[1], finals[2] + death_count[2], 250)
        start_n = implied
    else:
        start_n = 250
        finals = {
            1: max(0, start_n - death_count[1]),
            2: max(0, start_n - death_count[2]),
        }
    start = {1: start_n, 2: start_n}

    print(
        "rebuild deaths",
        death_count,
        "start",
        start,
        "finals",
        finals,
    )

    cur = {1: start[1], 2: start[2]}
    s1: list[dict] = [{"t": 0, "v": cur[1]}]
    s2: list[dict] = [{"t": 0, "v": cur[2]}]
    for t, tid in deaths:
        cur[tid] = max(0, cur[tid] - 1)
        if tid == 1:
            append_point(s1, t, cur[1])
        else:
            append_point(s2, t, cur[2])

    # Snap to log finals (bleed/vehicles not fully in feed).
    end_t = max(duration, s1[-1]["t"] if s1 else 0, s2[-1]["t"] if s2 else 0)
    append_point(s1, end_t, finals[1])
    append_point(s2, end_t, finals[2])
    return s1, s2


def assign_series_to_viewer(
    a: list[dict], b: list[dict], data: dict, finals: dict[int, int] | None
) -> dict[str, list[dict]]:
    """Attach demorec series a/b to viewer teams 1/2 using finals/factions when possible."""
    if not a and not b:
        return {"1": [], "2": []}
    if not b:
        return {"1": a, "2": []}
    if not a:
        return {"1": [], "2": b}

    # Prefer matching end values to log/team meta finals.
    end_a = a[-1]["v"]
    end_b = b[-1]["v"]
    meta_finals = finals or {}
    if not meta_finals:
        for tm in data.get("teams") or []:
            fac = fac_short(str(tm.get("faction") or ""))
            tid = FAC_TEAM.get(fac) or (
                1 if tm.get("id") in (1, "1") else 2 if tm.get("id") in (2, "2", 0, "0") else None
            )
            if tid and tm.get("tickets") is not None:
                meta_finals[tid] = int(tm["tickets"])

    if meta_finals.get(1) is not None and meta_finals.get(2) is not None:
        # Choose orientation minimizing error on finals.
        err_direct = abs(end_a - meta_finals[1]) + abs(end_b - meta_finals[2])
        err_swap = abs(end_b - meta_finals[1]) + abs(end_a - meta_finals[2])
        if err_swap < err_direct:
            return {"1": b, "2": a}
        return {"1": a, "2": b}

    return {"1": a, "2": b}


def main() -> None:
    a, b = demorec_tickets()
    print(f"raw demorec team1={len(a)} team2={len(b)}")
    if a:
        print(" team1", a[0], "→", a[-1])
    if b:
        print(" team2", b[0], "→", b[-1])

    for path in PATHS:
        if not path.exists():
            print("skip missing", path)
            continue
        data = json.loads(path.read_text(encoding="utf-8"))
        finals = find_log_finals(data)

        if len(a) + len(b) < 4:
            print("demorec tickets sparse → rebuild from feed + log")
            a2, b2 = rebuild_from_feed(data, finals)
            tickets = {"1": a2, "2": b2}
        else:
            tickets = assign_series_to_viewer(a, b, data, finals)

        data["tickets"] = tickets
        teams = data.get("teams") or []
        for tm in teams:
            fac = fac_short(str(tm.get("faction") or ""))
            tid = FAC_TEAM.get(fac)
            if tid is None:
                tid = 1 if tm.get("id") in (1, "1") else 2 if tm.get("id") in (2, 0, "2", "0") else None
            series = tickets.get(str(tid) or "") or []
            if series:
                tm["tickets"] = series[-1]["v"]
            elif finals and tid in finals:
                tm["tickets"] = finals[tid]
        data["teams"] = teams
        path.write_text(
            json.dumps(data, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        print(
            "wrote",
            path,
            "tickets",
            {k: (len(v), v[0] if v else None, v[-1] if v else None) for k, v in tickets.items()},
        )


if __name__ == "__main__":
    main()
