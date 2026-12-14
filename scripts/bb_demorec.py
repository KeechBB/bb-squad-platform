#!/usr/bin/env python3
"""TR1 server demos: AdminDemoRec after a real layer is up, AdminDemoStop on travel.

Runs on the game host as user squad. RecordDemos=true in Server.cfg does not
actually open a file on this build, so the watcher issues RCON itself.
Skips Jensen / ModLoader / Seed / lobby. One file per map stint.
"""
from __future__ import annotations

import fcntl
import json
import os
import re
import socket
import struct
import time
from datetime import datetime
from pathlib import Path

KEY = "TR1"
HOST_DIR = "TR1"
RCON_CFG = f"/home/squad/servers/{HOST_DIR}/SquadGame/ServerConfig/Rcon.cfg"
LOG = f"/home/squad/servers/{HOST_DIR}/SquadGame/Saved/Logs/SquadGame.log"
DEMOS = Path(f"/home/squad/servers/{HOST_DIR}/SquadGame/Saved/Demos")
STATE = Path("/home/squad/bb-demorec-state.json")
INDEX = Path("/home/squad/bb-demorec-index.jsonl")
LOCK = Path("/tmp/bb_demorec.lock")
PAUSE = f"/tmp/bb_panelka_pause_{KEY}"

POLL_SEC = 20
TRAVEL_WAIT_SEC = 25
EMPTY_STOP_POLLS = 6  # ~2 min with no players
STALL_SEC = 90
# Never record these — including RecordDemos=?DemoRec auto-start on travel.
SKIP_PARTS = (
    "jensen",
    "jensensrange",
    "modloader",
    "tutorial",
    "automation",
    "lobby",
    "seed",  # *_Seed_* / Seed
)
LAYER_RE = re.compile(r"layer is ([A-Za-z0-9][A-Za-z0-9_-]{2,80})")
STEAM_RE = re.compile(r"steam:\s*(7656\d{13})", re.I)
TRAVEL_MARK = "ProcessServerTravel:"
RECORD_MARK = "UReplaySubsystem::RecordReplay"


def log(msg: str) -> None:
    print(f"{datetime.now().isoformat(timespec='seconds')} {msg}", flush=True)


def is_skip_layer(layer: str | None) -> bool:
    if not layer:
        return True
    low = layer.lower().replace(" ", "").replace("'", "")
    if any(part in low for part in SKIP_PARTS):
        return True
    # explicit Seed token: Foo_Seed_v1 / Seed_v1
    if re.search(r"(^|_)seed(_|$)", low):
        return True
    return False


def rcon(cmd: str) -> str:
    text = Path(RCON_CFG).read_text(encoding="utf-8", errors="replace")
    port = 21114
    pw = ""
    for line in text.splitlines():
        line = line.strip()
        m = re.match(r"Port\s*=\s*(\d+)", line, re.I)
        if m:
            port = int(m.group(1))
        m = re.match(r"Password\s*=\s*(.+)", line, re.I)
        if m:
            pw = m.group(1).strip().strip('"').strip("'")
    Path(PAUSE).write_text(str(time.time()), encoding="utf-8")
    time.sleep(0.35)
    last = "rcon failed"
    try:
        for attempt in range(3):
            s = None
            try:
                s = socket.create_connection(("127.0.0.1", port), timeout=8)
                s.settimeout(8)

                def send(i: int, t: int, b: str) -> None:
                    payload = struct.pack("<ii", i, t) + b.encode("utf-8") + b"\x00\x00"
                    s.sendall(struct.pack("<i", len(payload)) + payload)

                def recvall(n: int) -> bytes:
                    buf = b""
                    while len(buf) < n:
                        chunk = s.recv(n - len(buf))
                        if not chunk:
                            raise RuntimeError("rcon closed")
                        buf += chunk
                    return buf

                def recv():
                    n = struct.unpack("<i", recvall(4))[0]
                    if n < 10 or n > 4_000_000:
                        raise RuntimeError("bad packet")
                    d = recvall(n)
                    i, t = struct.unpack("<ii", d[:8])
                    return i, t, d[8:-2].decode("utf-8", "replace")

                send(1, 3, pw)
                while True:
                    i, t, _b = recv()
                    if t == 2:
                        if i == -1:
                            raise RuntimeError("rcon auth failed")
                        break
                send(2, 2, cmd)
                parts: list[str] = []
                s.settimeout(2.0)
                try:
                    while True:
                        i, t, b = recv()
                        if i == 2 and t == 0:
                            parts.append(b)
                            s.settimeout(0.15)
                            if len(parts) > 80:
                                break
                        elif i == -1:
                            raise RuntimeError("rcon rejected")
                except (socket.timeout, TimeoutError, RuntimeError):
                    if not parts:
                        raise
                return "".join(parts)
            except Exception as exc:
                last = str(exc)
                time.sleep(0.35 * (attempt + 1))
            finally:
                if s is not None:
                    try:
                        s.close()
                    except Exception:
                        pass
        raise RuntimeError(last)
    finally:
        try:
            os.remove(PAUSE)
        except OSError:
            pass


def current_layer() -> str | None:
    try:
        text = rcon("ShowCurrentMap")
    except Exception as exc:
        log(f"map fail: {exc}")
        return None
    m = LAYER_RE.search(text or "")
    return m.group(1) if m else None


def player_count() -> int | None:
    try:
        text = rcon("ListPlayers")
    except Exception as exc:
        log(f"players fail: {exc}")
        return None
    return len(set(STEAM_RE.findall(text or "")))


def should_record(layer: str | None) -> bool:
    return bool(layer) and not is_skip_layer(layer)


def force_stop(why: str) -> None:
    """Stop whatever demo is open — ours or RecordDemos auto-start."""
    try:
        reply = (rcon("AdminDemoStop") or "").strip()
        if reply:
            log(f"force-stop {why}: {reply[:180]}")
    except Exception as exc:
        log(f"force-stop fail {why}: {exc}")


def load_state() -> dict:
    try:
        return json.loads(STATE.read_text(encoding="utf-8"))
    except Exception:
        return {}


def save_state(state: dict) -> None:
    STATE.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")


def append_index(row: dict) -> None:
    with INDEX.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(row, ensure_ascii=False) + "\n")


def demo_path(name: str) -> Path:
    return DEMOS / f"{name}.replay"


def file_size(path: Path) -> int:
    try:
        return path.stat().st_size
    except OSError:
        return -1


def stop_demo(state: dict, why: str) -> dict:
    if not state.get("recording"):
        return state
    try:
        reply = rcon("AdminDemoStop")
        log(f"stop {why}: {(reply or '').strip()[:180]}")
    except Exception as exc:
        log(f"stop fail {why}: {exc}")
    name = state.get("file") or ""
    size = file_size(demo_path(name)) if name else -1
    append_index(
        {
            "event": "stop",
            "why": why,
            "file": name,
            "layer": state.get("layer"),
            "bytes": size,
            "at": datetime.now().isoformat(timespec="seconds"),
        }
    )
    state["recording"] = False
    save_state(state)
    return state


def start_demo(layer: str) -> dict:
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    safe = re.sub(r"[^A-Za-z0-9_-]", "_", layer)[:60]
    name = f"bb_{stamp}_{safe}"
    try:
        reply = (rcon(f"AdminDemoRec {name}") or "").strip()
    except Exception as exc:
        log(f"start fail: {exc}")
        return load_state()
    log(f"start {name}: {reply[:180]}")
    low = reply.lower()
    if any(word in low for word in ("fail", "error", "unable", "invalid")):
        return load_state()
    state = {
        "recording": True,
        "layer": layer,
        "file": name,
        "started": datetime.now().isoformat(timespec="seconds"),
        "bytes": 0,
        "grewAt": time.time(),
    }
    save_state(state)
    append_index(
        {
            "event": "start",
            "file": name,
            "layer": layer,
            "reply": reply[:180],
            "at": state["started"],
        }
    )
    return state


def note_growth(state: dict) -> dict:
    name = state.get("file") or ""
    size = file_size(demo_path(name)) if name else -1
    prev = int(state.get("bytes") or 0)
    if size > prev:
        state["bytes"] = size
        state["grewAt"] = time.time()
        save_state(state)
    return state


def main() -> None:
    LOCK.parent.mkdir(parents=True, exist_ok=True)
    lock_f = LOCK.open("w")
    try:
        fcntl.flock(lock_f, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return
    log("bb-demorec up")
    DEMOS.mkdir(parents=True, exist_ok=True)
    try:
        offset = os.path.getsize(LOG)
    except OSError:
        offset = 0
    state = load_state()
    # A previous process may have died mid-recording. Trust a growing file.
    if state.get("recording") and state.get("file"):
        size = file_size(demo_path(state["file"]))
        if size < 0:
            state["recording"] = False
            save_state(state)
    pending_travel = False
    travel_at = 0.0
    empty_polls = 0
    while True:
        try:
            try:
                size_now = os.path.getsize(LOG)
            except OSError:
                size_now = offset
            if size_now < offset:
                offset = 0
            chunk = ""
            if size_now > offset:
                with open(LOG, "r", encoding="utf-8", errors="replace") as handle:
                    handle.seek(offset)
                    chunk = handle.read(size_now - offset)
                offset = size_now
            # ProcessServerTravel → стоп. Свой AdminDemoRec тоже пишет
            # UReplaySubsystem::RecordReplay в лог — НЕ стопать (иначе 1-мин огрызки).
            if TRAVEL_MARK in chunk:
                log("travel seen")
                state = stop_demo(state, "travel")
                force_stop("travel")
                pending_travel = True
                travel_at = time.time()
                empty_polls = 0
            elif RECORD_MARK in chunk and "bb_" not in chunk:
                log("foreign RecordReplay seen")
                if state.get("recording"):
                    state = stop_demo(state, "foreign-rec")
                force_stop("foreign-rec")
                empty_polls = 0

            layer = current_layer()
            players = player_count()
            recording = bool(state.get("recording"))
            log(f"layer={layer or '-'} players={players if players is not None else '-'} rec={recording}")

            # Hard ban: Jensen / Seed / lobby — never leave a demo open.
            if is_skip_layer(layer):
                if recording:
                    state = stop_demo(state, "skip-layer")
                    recording = False
                force_stop("skip-layer")
                empty_polls = 0
                time.sleep(POLL_SEC)
                continue

            if recording and state.get("layer") and layer and layer != state.get("layer"):
                state = stop_demo(state, "layer-change")
                force_stop("layer-change")
                pending_travel = True
                travel_at = time.time()
                recording = False

            if recording:
                state = note_growth(state)
                grew = float(state.get("grewAt") or time.time())
                if players == 0:
                    empty_polls += 1
                elif players is not None:
                    empty_polls = 0
                if empty_polls >= EMPTY_STOP_POLLS:
                    state = stop_demo(state, "empty")
                    empty_polls = 0
                elif time.time() - grew > STALL_SEC and (players or 0) >= 2:
                    log("stall, restart")
                    state = stop_demo(state, "stall")
                    state = start_demo(layer or state.get("layer") or "unknown")
            else:
                ready = should_record(layer) and players is not None and players >= 2
                waited = (not pending_travel) or (time.time() - travel_at >= TRAVEL_WAIT_SEC)
                if ready and waited and layer:
                    state = start_demo(layer)
                    pending_travel = False
                    empty_polls = 0
        except Exception as exc:
            log(f"loop: {type(exc).__name__}: {exc}")
        time.sleep(POLL_SEC)


if __name__ == "__main__":
    main()
