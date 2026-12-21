#!/usr/bin/env python3
"""Slice closed layers from siphon archive into matches/YYYY/MM/DD/<matchKey>/.

Layout (append under BB_LOG_ARCHIVE_ROOT):
  matches/2026/10/25/2026-10-25_tr1_cslmutaha_2329/
    meta.json
    layer.log          # lines in [start,end] when extract ok
    source.ref         # relative path to full archive log

Called from squad_log_archive.run_once (BB_SIPHON_SLICE=1 default).
"""

from __future__ import annotations

import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import bb_log_fleet as FLEET  # noqa: E402
import rp_log_parse as R  # noqa: E402
from canon_match_write import make_match_key, slug_map  # noqa: E402

TRAINING_SLICE_VERSION = 2

def archive_root(env: dict[str, str]) -> Path:
    raw = (env.get("BB_LOG_ARCHIVE_ROOT") or "").strip()
    return Path(raw) if raw else Path("/var/www/bb-squad-logs")


def lookback_hours(env: dict[str, str]) -> int:
    try:
        return max(6, int(env.get("BB_SIPHON_SLICE_LOOKBACK_H") or "48"))
    except ValueError:
        return 48


def candidate_logs(root: Path, folders: list[str], *, lookback_h: int = 48) -> list[Path]:
    out: list[Path] = []
    cutoff = datetime.now(timezone.utc).timestamp() - max(6, lookback_h) * 3600
    for folder in folders:
        base = root / folder
        live = base / "_live" / "SquadGame.log"
        if live.is_file():
            out.append(live)
        # Only backups touched inside the lookback. Older multi-GB nights
        # were re-read on every siphon loop and burned a core for days.
        for month in sorted(base.glob("????-??"), reverse=True)[:2]:
            for p in sorted(month.glob("SquadGame-backup-*.log")):
                try:
                    if p.stat().st_mtime < cutoff:
                        continue
                except OSError:
                    continue
                out.append(p)
    # unique by resolve
    seen: set[str] = set()
    uniq: list[Path] = []
    for p in out:
        k = str(p.resolve())
        if k in seen:
            continue
        seen.add(k)
        uniq.append(p)
    return uniq


def match_key_for(m: dict[str, Any], server: str) -> str:
    start: datetime = m["start"]
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    msk = start.astimezone(timezone(timedelta(hours=3)))
    layer = str(m.get("map") or m.get("layer") or "map")
    return make_match_key(
        msk.year,
        msk.month,
        msk.day,
        server,
        layer,
        msk.strftime("%H:%M"),
    )


def slice_dir(root: Path, key: str) -> Path:
    # key: 2026-10-25_tr1_...
    day = key[:10]
    y, mo, d = day.split("-")
    return root / "matches" / y / mo / d / key


def extract_window(log_path: Path, t0: datetime, t1: datetime, dest: Path) -> int:
    """Write lines with timestamps in [t0,t1] to dest. Returns line count."""
    if t0.tzinfo is None:
        t0 = t0.replace(tzinfo=timezone.utc)
    if t1.tzinfo is None:
        t1 = t1.replace(tzinfo=timezone.utc)
    n = 0
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    # Stream the window even when the live log is large. Skipping here
    # left match folders with extractedLines=0, so the detail card had
    # no kills to show.
    try:
        log_path.stat().st_size
    except OSError:
        return 0
    try:
        with log_path.open("r", encoding="utf-8", errors="replace") as inf, tmp.open(
            "w", encoding="utf-8"
        ) as out:
            for line in inf:
                # Squad: [2026.10.25-20.29.01:...]
                if len(line) < 22 or line[0] != "[":
                    continue
                m = re.match(r"^\[(\d{4}\.\d{2}\.\d{2}-\d{2}\.\d{2}\.\d{2})", line)
                if not m:
                    continue
                try:
                    ts = R.parse_ts(m.group(1))
                except Exception:
                    continue
                if ts.tzinfo is None:
                    ts = ts.replace(tzinfo=timezone.utc)
                if ts < t0:
                    continue
                if ts > t1:
                    # logs are chronological — can break early for backups
                    if n > 100:
                        break
                    continue
                out.write(line)
                n += 1
        if n:
            os.replace(tmp, dest)
        else:
            tmp.unlink(missing_ok=True)
    except Exception as e:
        print(f"extract fail {log_path.name}: {e}", flush=True)
        tmp.unlink(missing_ok=True)
        return 0
    return n


def run_slice(env: dict[str, str] | None = None) -> dict[str, int]:
    env = env or {}
    if (env.get("BB_SIPHON_SLICE") or os.environ.get("BB_SIPHON_SLICE") or "1").lower() in (
        "0",
        "false",
        "no",
    ):
        return {"skipped": 1}

    root = archive_root(env)
    folders = FLEET.train_servers() or ["TR1", "TR2", "TR3"]
    # also PB1
    for extra in ("PB1", "TR4", "TR5"):
        if (root / extra).is_dir() and extra not in folders:
            folders.append(extra)

    logs = candidate_logs(root, folders, lookback_h=lookback_hours(env))
    if not logs:
        print("siphon slice: no logs", flush=True)
        return {"logs": 0, "new": 0}

    cutoff = datetime.now(timezone.utc) - timedelta(hours=lookback_hours(env))
    grace = datetime.now(timezone.utc) - timedelta(minutes=2)

    # Discovery dedupes within a server, never across servers playing the
    # same layer at the same time. Keep short scored training rounds too.
    by_server: dict[str, list[Path]] = {}
    for path in logs:
        by_server.setdefault(path.relative_to(root).parts[0], []).append(path)
    discovered = [
        m for server, paths in by_server.items()
        for m in R.discover_matches(
            paths, min_sec=180 if server.startswith("TR") else None, prefer_scored=server.startswith("TR"),
        )
    ]
    new = 0
    seen = 0
    training = {}
    for m in discovered:
        start: datetime = m["start"]
        end: datetime = m["end"]
        if start.tzinfo is None:
            start = start.replace(tzinfo=timezone.utc)
            end = end.replace(tzinfo=timezone.utc)
        if end < cutoff or end > grace:
            continue
        layer = str(m.get("map") or m.get("layer") or "")
        if R.is_seed_layer(layer, str(m.get("level") or "")):
            continue
        log_path = Path(m["logPath"]) if m.get("logPath") else None
        if log_path is None or not log_path.is_file():
            continue
        server = FLEET.infer_server_from_path(log_path) or "TR1"
        try:
            top = log_path.resolve().relative_to(root.resolve()).parts[0].upper()
            if re.fullmatch(r"TR\d+", top) or top in ("PB1", "TPUB1"):
                server = top
        except ValueError:
            pass
        is_train = bool(re.fullmatch(r"TR\d+", server))
        if (end - start).total_seconds() < (180 if is_train else 600):
            continue
        scored = (m.get("winnerTeam") in ("1", "2")
                  and m.get("score1") is not None and m.get("score2") is not None
                  and (m["score1"] > 0 or m["score2"] > 0))
        key = match_key_for(m, server)
        if is_train and (scored or m.get("winnerTeam") or m.get("score1") or m.get("score2")):
            training[(server, start.isoformat())] = {
                "key": key, "server": server, "start": start.isoformat(), "end": end.isoformat(),
            }
        dest = slice_dir(root, key)
        meta_path = dest / "meta.json"
        if meta_path.is_file():
            try:
                cached = json.loads(meta_path.read_text(encoding="utf-8"))
                current = cached.get("start") == start.isoformat() and cached.get("end") == end.isoformat()
                if (dest / "layer.log").stat().st_size > 0 and (
                    not is_train or not scored or (
                        cached.get("result") and current
                        and cached.get("trainingSliceVersion") == TRAINING_SLICE_VERSION
                    )
                ):
                    seen += 1
                    continue
            except (OSError, ValueError):
                pass
        dest.mkdir(parents=True, exist_ok=True)
        try:
            rel = str(log_path.resolve().relative_to(root.resolve()))
        except ValueError:
            rel = str(log_path)
        (dest / "source.ref").write_text(rel + "\n", encoding="utf-8")
        # Team assignments start in staging (the parser uses a five-minute
        # lookback). Ticket lines can follow WaitingPostMatch by a second.
        n_lines = extract_window(
            log_path, start - timedelta(minutes=5) if is_train else start,
            end + timedelta(seconds=3) if is_train else end, dest / "layer.log",
        )
        if not n_lines:
            continue
        meta = {
            "matchKey": key,
            "server": server,
            "map": layer,
            "mapStem": slug_map(layer),
            "start": start.isoformat(),
            "end": end.isoformat(),
            "sourceLog": rel,
            "extractedLines": n_lines,
            "slicedAt": datetime.now(timezone.utc).isoformat(),
        }
        if is_train and scored:
            meta["trainingSliceVersion"] = TRAINING_SLICE_VERSION
            meta["result"] = {k: m[k] for k in ("winnerTeam", "winnerName", "score1", "score2",
                                              "faction1", "faction2", "factionToTeam", "level")}
        tmp = meta_path.with_suffix(".tmp")
        tmp.write_text(json.dumps(meta, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        tmp.replace(meta_path)
        new += 1
        print(f"siphon slice +{key} lines={n_lines}", flush=True)

    print(f"siphon slice done new={new} already={seen} scanned_logs={len(logs)}", flush=True)

    if new and (env.get("BB_SIPHON_SLICE_TG") or "").strip() in ("1", "true", "yes"):
        try:
            import bb_alerts as AL  # noqa: WPS433

            AL.send(
                kind="выгрузка",
                title="Siphon: срезы матчей",
                level="ok",
                lines=[f"новых папок: {new}", f"корень: {root}/matches"],
                force=False,
            )
        except Exception as e:
            print(f"slice tg skip: {e}", flush=True)

    # Phase 7: re-check unverified canon rows when new slices appear
    if new and (env.get("BB_VERIFY_AFTER_SLICE") or "1").strip().lower() not in (
        "0",
        "false",
        "no",
    ):
        try:
            import canon_verify_match as V  # noqa: WPS433

            for m in V.list_pending(25):
                V.verify_one(m)
        except Exception as e:
            print(f"verify after slice skip: {e}", flush=True)

    # Phase 9: PUBLIC roster from new PB slices
    if new and (env.get("BB_FILL_PUBLIC_PLAYERS") or "1").strip().lower() not in (
        "0",
        "false",
        "no",
    ):
        try:
            import canon_fill_public_players as FP  # noqa: WPS433

            for m in FP.list_public_needing(30):
                n = FP.fill_match(m)
                if n:
                    print(f"public players +{m.get('matchKey')} n={n}", flush=True)
        except Exception as e:
            print(f"fill public players skip: {e}", flush=True)

    covered = env.get("BB_TRAIN_ARCHIVE_PULL_STARTED_AT")
    if covered:
        through = min(datetime.fromisoformat(covered), grace)
        path = root / "training-discovery.json"
        # A log rotated out of the scan does not erase a round already found.
        try:
            previous = json.loads(path.read_text(encoding="utf-8"))
            for row in previous["matches"]:
                if datetime.fromisoformat(row["end"]) >= cutoff:
                    training.setdefault((row["server"], row["start"]), row)
        except (OSError, ValueError, KeyError, TypeError):
            pass
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps({"through": through.isoformat(), "since": cutoff.isoformat(),
                                   "matches": list(training.values())}) + "\n", encoding="utf-8")
        tmp.replace(path)
    return {"logs": len(logs), "new": new, "already": seen}


if __name__ == "__main__":
    from squad_log_archive import load_env

    raise SystemExit(0 if run_slice(load_env()).get("new", 0) >= 0 else 1)
