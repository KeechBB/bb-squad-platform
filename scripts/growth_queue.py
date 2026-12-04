#!/usr/bin/env python3
"""After a training or clan-war pour: refresh accuracy and the growth ladders.

Detached + single-flight (flock). A second pour while a rebuild is running is a
no-op; the hourly cron / next pour picks up again.
"""
from __future__ import annotations

import os
import shlex
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def _spawn_flock(lock: Path, argv: list[str], *, cwd: str, log_fh) -> None:
    """Run argv under flock -n; if lock held, exit 0 without starting a twin."""
    lock.parent.mkdir(parents=True, exist_ok=True)
    # flock -n FILE -c 'cmd' — Linux util-linux. argv via shlex for safety.
    inner = " ".join(shlex.quote(a) for a in argv)
    subprocess.Popen(
        ["flock", "-n", str(lock), "-c", inner],
        stdout=log_fh,
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
        start_new_session=True,
        cwd=cwd,
    )


def kick_growth_and_accuracy(reason: str = "") -> None:
    """Queue accuracy (shots/hits) and rifle/medic/LAT. Safe to call twice."""
    py = sys.executable or "python3"
    acc = HERE / "build_train_accuracy_stats.py"
    growth = Path("/var/www/bb-jobs/rebuild_growth_ladders.py")
    if not growth.is_file():
        growth = HERE / "rebuild_growth_ladders.py"
    log_path = Path("/var/log/bb-growth-ladders.log")
    try:
        log_fh = log_path.open("a", encoding="utf-8")
    except OSError:
        log_fh = open(os.devnull, "w", encoding="utf-8")
    cwd = "/var/www/bb-squad-platform"
    if not Path(cwd).is_dir():
        cwd = str(HERE)
    if reason:
        try:
            log_fh.write(f"\nqueue {reason}\n")
            log_fh.flush()
        except OSError:
            pass
    started: list[str] = []
    if acc.is_file():
        _spawn_flock(
            HERE / "_tmp_accuracy_stats.lock",
            [py, "-u", str(acc), "--since", "2026-10-20"],
            cwd=cwd,
            log_fh=log_fh,
        )
        started.append("accuracy")
    if growth.is_file():
        # rebuild_growth_ladders.py already has an internal lock; flock here
        # still prevents stampeding multiple interpreters before that lock.
        _spawn_flock(
            HERE / "_tmp_growth_ladders.lock",
            [py, "-u", str(growth)],
            cwd=cwd,
            log_fh=log_fh,
        )
        started.append("growth")
        print(
            f"growth+accuracy queued {reason}".strip()
            + f" · single-flight={','.join(started)}",
            flush=True,
        )
    elif started:
        print(f"accuracy queued {reason}".strip() + " · single-flight", flush=True)
    else:
        print("growth queue skip: script missing", flush=True)
