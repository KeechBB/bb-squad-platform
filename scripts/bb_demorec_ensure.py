#!/usr/bin/env python3
"""Plaza cron: keep /home/squad/bb_demorec.py running on the game host.

Reads the daemon from /usr/local/sbin/bb_demorec.py (copied from this repo
by deploy or by hand). Uploads when the hash changes and restarts then.
"""
from __future__ import annotations

import hashlib
import sys
from pathlib import Path

sys.path.insert(0, "/var/www/bb-squad-platform/scripts")

import panelka_rcon as P  # noqa: E402

LOCAL = Path("/usr/local/sbin/bb_demorec.py")
REMOTE = "/home/squad/bb_demorec.py"
REMOTE_SHA = "/home/squad/bb-demorec.sha"


def main() -> int:
    if not LOCAL.is_file():
        print("missing", LOCAL)
        return 1
    body = LOCAL.read_bytes()
    digest = hashlib.sha256(body).hexdigest()
    P.load_env()
    client = P._ssh_connect()
    sftp = client.open_sftp()
    try:
        try:
            with sftp.open(REMOTE_SHA, "r") as handle:
                remote_sha = handle.read().decode("ascii", "replace").strip()
        except OSError:
            remote_sha = ""
        changed = remote_sha != digest
        if changed:
            with sftp.open(REMOTE, "w") as handle:
                handle.write(body)
            with sftp.open(REMOTE_SHA, "w") as handle:
                handle.write(digest.encode("ascii"))
            try:
                sftp.chmod(REMOTE, 0o755)
            except OSError:
                pass
    finally:
        sftp.close()

    flag = "True" if changed else "False"
    cmd = f"""python3 - <<'PY'
import os, time, subprocess
remote = {REMOTE!r}
changed = {flag}
def pids():
    out = []
    for ent in os.listdir("/proc"):
        if not ent.isdigit():
            continue
        try:
            raw = open(f"/proc/{{ent}}/cmdline", "rb").read()
        except Exception:
            continue
        cmd = raw.replace(b"\\x00", b" ").decode("utf-8", "replace")
        if "bb_demorec.py" in cmd and "python" in cmd:
            out.append(int(ent))
    return out
found = pids()
if changed or not found:
    for pid in found:
        try:
            os.kill(pid, 15)
        except Exception:
            pass
    time.sleep(0.4)
    for pid in pids():
        try:
            os.kill(pid, 9)
        except Exception:
            pass
    log = open("/home/squad/bb-demorec.log", "a")
    proc = subprocess.Popen(
        ["python3", remote],
        stdout=log,
        stderr=log,
        start_new_session=True,
    )
    time.sleep(0.3)
    print("started", proc.pid, "changed", changed)
else:
    print("keep", min(found))
PY"""
    out, err = P._ssh_exec(cmd, timeout=30)
    print((out or "").strip())
    if err:
        print(err[:400])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
