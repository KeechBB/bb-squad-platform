#!/usr/bin/env python3
"""BlackBerry panelka agent on the game host.

Owns Squad RCON (one client per port) with a priority queue:
  P0 = moderation commands (kick/ban/warn/…)
  P1 = roster ListPlayers/ListSquads
  P2 = background (unused)

Also listens for chat: !admins / !roll / !r (reports).

HTTP API on 127.0.0.1:18765 only — never binds public interfaces.
Does NOT restart/stop the game server process.
"""
from __future__ import annotations

import json
import os
import queue
import random
import re
import socket
import struct
import threading
import time
import traceback
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable
from urllib.parse import parse_qs, urlparse

AGENT_VERSION = "2026-11-29-chat-cmds-v2"
LISTEN_HOST = "127.0.0.1"
LISTEN_PORT = 18765
KEYS = ("TR1", "TR2", "TR3", "TR4", "TR5", "PB1")
HOST = {"PB1": "TPUB1"}
CHAT_OUT = Path("/home/squad/bb-panelka-chat.jsonl")
ACTIONS_OUT = Path("/home/squad/bb-panelka-actions.jsonl")
ADMINS_LOG = Path("/tmp/bb_panelka_admins.log")
METRICS_PATH = Path("/tmp/bb_panelka_agent_metrics.json")
PID_PATH = Path("/tmp/bb_panelka_agent.pid")

CHAT_RE = re.compile(
    r"\[(ChatAll|ChatTeam|ChatSquad|ChatAdmin)\] \[Online IDs:([^\]]*)\] (.+?) : (.*)"
)
STEAM_RE = re.compile(r"steam:\s*(7656\d+)", re.I)
LABELS = {
    "ChatAll": "всем",
    "ChatTeam": "команда",
    "ChatSquad": "сквад",
    "ChatAdmin": "админам",
}
MSK = timezone(timedelta(hours=3))

# Forbidden in agent unless explicitly allowlisted — safety for game server
BLOCKED_CMDS = re.compile(
    r"^\s*(AdminRestartMatch|AdminEndMatch|AdminDestroy|Quit|Exit)\b",
    re.I,
)

ADMINS_BROADCAST = (
    "Админы всегда следят за сервером через бота. Пиши репорт: !r ник причина"
)
HELP_BROADCAST = (
    "Команды: !roll · !дудонька · !сдаться · !admins · !r ник причина · !help"
)
# Голосование !сдаться: нужно столько «+» (минус «-» не отменяет порог, только в счётчике).
SKIP_NEED_YES = 25
SKIP_TTL_SEC = 120.0

P0 = 0
P1 = 1
P2 = 2

_chat_lock = threading.Lock()
_seen_chat: dict[str, float] = {}
_last_admins: dict[str, float] = {}
_last_roll: dict[str, float] = {}
_last_dudka: dict[str, float] = {}
_last_report: dict[str, float] = {}
_last_help: dict[str, float] = {}
_last_skip_start: dict[str, float] = {}
_cmd_cd_lock = threading.Lock()
_skip_lock = threading.Lock()
# key -> {plus: set[steam], minus: set[steam], started: float, by: str, last_status: float}
_skip_votes: dict[str, dict[str, Any]] = {}

_metrics_lock = threading.Lock()
_metrics: dict[str, Any] = {
    "version": AGENT_VERSION,
    "startedAt": "",
    "rconOk": 0,
    "rconFail": 0,
    "rosterOk": 0,
    "rosterFail": 0,
    "cmdOk": 0,
    "cmdFail": 0,
    "lastRosterMs": {},
    "lastCmdMs": {},
    "queueWaitMs": {},
}


def _host(key: str) -> str:
    return HOST.get(key, key)


def _admins_log(line: str) -> None:
    try:
        stamp = datetime.now(MSK).strftime("%Y-%m-%d %H:%M:%S")
        with ADMINS_LOG.open("a", encoding="utf-8") as handle:
            handle.write(f"{stamp} {line}\n")
    except Exception:
        pass


def _metric(event: str, **kwargs: Any) -> None:
    with _metrics_lock:
        if event == "rcon_ok":
            _metrics["rconOk"] += 1
        elif event == "rcon_fail":
            _metrics["rconFail"] += 1
        elif event == "roster_ok":
            _metrics["rosterOk"] += 1
            key = str(kwargs.get("key") or "")
            _metrics["lastRosterMs"][key] = int(kwargs.get("ms") or 0)
        elif event == "roster_fail":
            _metrics["rosterFail"] += 1
        elif event == "cmd_ok":
            _metrics["cmdOk"] += 1
            key = str(kwargs.get("key") or "")
            _metrics["lastCmdMs"][key] = int(kwargs.get("ms") or 0)
        elif event == "cmd_fail":
            _metrics["cmdFail"] += 1
        wait = kwargs.get("wait_ms")
        if wait is not None:
            key = str(kwargs.get("key") or "")
            _metrics["queueWaitMs"][key] = int(wait)
        try:
            METRICS_PATH.write_text(json.dumps(_metrics, ensure_ascii=False), encoding="utf-8")
        except Exception:
            pass


def load_cfg(key: str) -> tuple[int, str]:
    text = Path(f"/home/squad/servers/{_host(key)}/SquadGame/ServerConfig/Rcon.cfg").read_text(
        encoding="utf-8", errors="replace"
    )
    port = 21114
    password = ""
    for line in text.splitlines():
        line = line.strip()
        m = re.match(r"Port\s*=\s*(\d+)", line, re.I)
        if m:
            port = int(m.group(1))
        m = re.match(r"Password\s*=\s*(.+)", line, re.I)
        if m:
            password = m.group(1).strip().strip('"').strip("'")
    return port, password


def encode(packet_type: int, marker: int, count: int, body: str) -> bytes:
    raw = body.encode("utf-8")
    size = len(raw) + 10
    buf = bytearray(4 + size)
    struct.pack_into("<I", buf, 0, size)
    buf[4] = marker
    struct.pack_into("<H", buf, 6, count & 0xFFFF)
    struct.pack_into("<I", buf, 8, packet_type)
    buf[12 : 12 + len(raw)] = raw
    return bytes(buf)


def source_rcon(key: str, cmd: str, timeout: float = 6.0) -> str:
    if BLOCKED_CMDS.search(cmd or ""):
        raise RuntimeError("команда запрещена агентом")
    port, password = load_cfg(key)
    sock = socket.create_connection(("127.0.0.1", port), timeout=timeout)
    sock.settimeout(timeout)
    try:

        def send(req_id: int, req_type: int, body: str) -> None:
            payload = struct.pack("<ii", req_id, req_type) + body.encode("utf-8") + b"\x00\x00"
            sock.sendall(struct.pack("<i", len(payload)) + payload)

        def recvall(n: int) -> bytes:
            buf = b""
            while len(buf) < n:
                chunk = sock.recv(n - len(buf))
                if not chunk:
                    raise RuntimeError("rcon closed")
                buf += chunk
            return buf

        def recv() -> tuple[int, int, str]:
            size = struct.unpack("<i", recvall(4))[0]
            if size < 10 or size > 4_000_000:
                raise RuntimeError("bad packet")
            data = recvall(size)
            req_id, req_type = struct.unpack("<ii", data[:8])
            return req_id, req_type, data[8:-2].decode("utf-8", "replace")

        send(1, 3, password)
        while True:
            req_id, req_type, _ = recv()
            if req_type == 2:
                if req_id == -1:
                    raise RuntimeError("rcon auth failed")
                break
        send(2, 2, cmd)
        parts: list[str] = []
        sock.settimeout(2.0)
        try:
            while True:
                req_id, req_type, body = recv()
                if req_id == 2 and req_type == 0:
                    parts.append(body)
                    sock.settimeout(0.15)
                    if len(parts) > 200:
                        break
                elif req_id == -1:
                    raise RuntimeError("rcon rejected")
        except (socket.timeout, TimeoutError, RuntimeError):
            if not parts:
                raise
        return "".join(parts)
    finally:
        try:
            sock.close()
        except Exception:
            pass


class KeyWorker:
    """Per-server RCON owner: chat listen + priority command queue."""

    def __init__(self, key: str) -> None:
        self.key = key
        self.q: queue.PriorityQueue[tuple[int, int, dict[str, Any]]] = queue.PriorityQueue()
        self._seq = 0
        self._seq_lock = threading.Lock()
        self.pause = threading.Event()
        self.paused_ack = threading.Event()
        self._sock: socket.socket | None = None
        self._sock_lock = threading.Lock()
        self._roster_cache: tuple[float, dict[str, Any]] | None = None
        self._thread = threading.Thread(target=self._run, daemon=True, name=f"worker-{key}")
        self._chat_thread = threading.Thread(target=self._listen_chat, daemon=True, name=f"chat-{key}")

    def start(self) -> None:
        self._thread.start()
        self._chat_thread.start()

    def submit(self, priority: int, fn: Callable[[], Any], timeout: float = 20.0) -> Any:
        with self._seq_lock:
            self._seq += 1
            seq = self._seq
        done = threading.Event()
        box: dict[str, Any] = {"done": done, "fn": fn, "result": None, "error": None, "t0": time.time()}
        self.q.put((priority, seq, box))
        self._break_sock()
        self.pause.set()
        if not done.wait(timeout=timeout):
            raise TimeoutError("очередь RCON не ответила вовремя")
        if box["error"] is not None:
            raise RuntimeError(str(box["error"]))
        return box["result"]

    def _break_sock(self) -> None:
        with self._sock_lock:
            sock = self._sock
        if sock is None:
            return
        try:
            sock.shutdown(socket.SHUT_RDWR)
        except Exception:
            pass
        try:
            sock.close()
        except Exception:
            pass

    def _run(self) -> None:
        while True:
            try:
                _prio, _seq, box = self.q.get(timeout=0.5)
            except queue.Empty:
                self.pause.clear()
                self.paused_ack.clear()
                continue
            self.pause.set()
            self._break_sock()
            # give chat listener a moment to drop the port
            time.sleep(0.12)
            wait_ms = int((time.time() - float(box["t0"])) * 1000)
            try:
                box["result"] = box["fn"]()
                _metric("rcon_ok", key=self.key, wait_ms=wait_ms)
            except Exception as exc:
                box["error"] = f"{type(exc).__name__}:{exc}"
                _metric("rcon_fail", key=self.key, wait_ms=wait_ms)
            finally:
                box["done"].set()
                if self.q.empty():
                    self.pause.clear()

    def _listen_chat(self) -> None:
        while True:
            while self.pause.is_set():
                self.paused_ack.set()
                time.sleep(0.1)
            sock = None
            try:
                port, password = load_cfg(self.key)
                sock = socket.create_connection(("127.0.0.1", port), timeout=8)
                sock.settimeout(8)
                with self._sock_lock:
                    self._sock = sock
                buf = bytearray()

                def pull() -> tuple[int, str] | None:
                    while True:
                        if self.pause.is_set():
                            raise RuntimeError("pause")
                        if len(buf) >= 4:
                            size = struct.unpack_from("<i", buf, 0)[0]
                            if size < 10 or size > 65536:
                                raise RuntimeError("bad packet")
                            if (
                                size == 10
                                and len(buf) >= 21
                                and buf[12:19] == b"\x00\x00\x00\x01\x00\x00\x00"
                            ):
                                del buf[:21]
                                continue
                            if len(buf) >= 4 + size:
                                data = bytes(buf[4 : 4 + size])
                                del buf[: 4 + size]
                                packet_type = struct.unpack_from("<I", data, 4)[0]
                                body = data[8:-2].decode("utf-8", "replace")
                                return packet_type, body
                        chunk = sock.recv(4096)
                        if not chunk:
                            raise RuntimeError("closed")
                        buf.extend(chunk)

                sock.sendall(encode(3, 2, 1, password))
                while True:
                    packet = pull()
                    if packet and packet[0] == 2:
                        break
                while True:
                    try:
                        packet = pull()
                    except socket.timeout:
                        if self.pause.is_set():
                            raise RuntimeError("pause")
                        continue
                    if packet and packet[0] == 1:
                        handle_chat(self.key, packet[1], self)
            except Exception as exc:
                if "pause" in str(exc).lower() or self.pause.is_set():
                    self.paused_ack.set()
                    while self.pause.is_set():
                        time.sleep(0.1)
                else:
                    time.sleep(1.0)
            finally:
                with self._sock_lock:
                    if self._sock is sock:
                        self._sock = None
                if sock is not None:
                    try:
                        sock.close()
                    except Exception:
                        pass


WORKERS: dict[str, KeyWorker] = {k: KeyWorker(k) for k in KEYS}


def append_chat(row: dict[str, Any]) -> None:
    line = json.dumps(row, ensure_ascii=False)
    with _chat_lock:
        with CHAT_OUT.open("a", encoding="utf-8") as handle:
            handle.write(line + "\n")
        if CHAT_OUT.stat().st_size > 1_500_000:
            kept = CHAT_OUT.read_text(encoding="utf-8", errors="replace").splitlines()[-200:]
            CHAT_OUT.write_text("\n".join(kept) + ("\n" if kept else ""), encoding="utf-8")


def _safe_rcon_text(s: str, limit: int = 180) -> str:
    out = re.sub(r"[\r\n\t]+", " ", (s or "").strip())
    out = out.replace('"', "'")
    return out[:limit]


def _cmd_cooldown(store: dict[str, float], steam_id: str, sec: float) -> bool:
    """True = allowed (and mark). False = still cooling down."""
    if not steam_id:
        return False
    now = time.time()
    with _cmd_cd_lock:
        prev = store.get(steam_id, 0.0)
        if now - prev < sec:
            return False
        store[steam_id] = now
        return True


def _cmd_cooldown_clear(store: dict[str, float], steam_id: str) -> None:
    with _cmd_cd_lock:
        store.pop(steam_id, None)


def _normalize_bang(text: str) -> str:
    raw = (text or "").strip()
    raw = re.sub(r"^[!！]+", "!", raw)
    return raw


def is_admins_command(text: str) -> bool:
    low = _normalize_bang(text).lower().strip(" !?.…")
    if not low:
        return False
    # !admins / !admin / !админ (+ optional junk after)
    head = low.split(None, 1)[0]
    return head in ("admins", "admin", "админ", "админы")


def is_roll_command(text: str) -> bool:
    low = _normalize_bang(text).lower().strip()
    head = low.split(None, 1)[0] if low else ""
    return head in ("!roll", "roll") or head == "roll"


def parse_report_command(text: str) -> tuple[str, str] | None:
    """Return (target_nick, reason) or None if not a report command."""
    raw = _normalize_bang(text)
    m = re.match(r"^!(?:r|report)\s+(\S+)(?:\s+(.+))?$", raw, re.I | re.S)
    if not m:
        return None
    target = (m.group(1) or "").strip()[:48]
    reason = (m.group(2) or "").strip()[:200]
    if not target:
        return None
    return target, reason


def append_action(row: dict[str, Any]) -> None:
    try:
        line = json.dumps(row, ensure_ascii=False)
        with ACTIONS_OUT.open("a", encoding="utf-8") as handle:
            handle.write(line + "\n")
        if ACTIONS_OUT.stat().st_size > 2_000_000:
            kept = ACTIONS_OUT.read_text(encoding="utf-8", errors="replace").splitlines()[-800:]
            ACTIONS_OUT.write_text("\n".join(kept) + ("\n" if kept else ""), encoding="utf-8")
    except Exception:
        pass


def _resolve_nick_steam(key: str, nick: str) -> str:
    """Best-effort Steam ID from recent ListPlayers cache / live query."""
    needle = (nick or "").strip().lower()
    if not needle:
        return ""
    worker = WORKERS.get(key)
    if not worker:
        return ""
    blob = ""
    if worker._roster_cache and isinstance(worker._roster_cache[1], dict):
        blob = str(worker._roster_cache[1].get("players") or "")
    if not blob:
        try:
            blob = worker.submit(P1, lambda: source_rcon(key, "ListPlayers"), timeout=8)
        except Exception:
            blob = ""
    # ID: 12 | Online IDs: EOS: … steam: 7656… | Name: Foo | Team ID: 1 | ...
    for block in re.split(r"(?=-----|\nID:\s*\d+)", blob):
        if not block.strip():
            continue
        name_m = re.search(r"Name:\s*(.+?)(?:\s*\|\s*Team|\s*$)", block, re.I | re.M)
        steam_m = STEAM_RE.search(block)
        if not name_m or not steam_m:
            continue
        nm = name_m.group(1).strip().lower()
        if nm == needle or needle in nm or nm in needle:
            return steam_m.group(1)
    return ""


def _announce(key: str, msg: str, worker: KeyWorker, timeout: float = 15) -> str:
    """Yellow server message. Squad has no 'chat-only yellow' over RCON — AdminBroadcast."""
    text = _safe_rcon_text(msg, 200)

    def _send() -> str:
        return source_rcon(key, f"AdminBroadcast {text}")

    return worker.submit(P0, _send, timeout=timeout)


def maybe_reply_admins(key: str, steam_id: str, name: str, worker: KeyWorker) -> None:
    if not steam_id:
        return
    if not _cmd_cooldown(_last_admins, steam_id, 30.0):
        return
    try:
        reply = _announce(key, ADMINS_BROADCAST, worker)
        _admins_log(f"{key} admins steam={steam_id} name={name!r} reply={str(reply)[:120]!r}")
    except Exception as exc:
        _admins_log(f"{key} ADMINS-FAIL steam={steam_id} err={exc}")
        _cmd_cooldown_clear(_last_admins, steam_id)


def maybe_reply_help(key: str, steam_id: str, name: str, worker: KeyWorker) -> None:
    if not steam_id:
        return
    if not _cmd_cooldown(_last_help, steam_id, 15.0):
        return
    try:
        reply = _announce(key, HELP_BROADCAST, worker)
        _admins_log(f"{key} help steam={steam_id} name={name!r} reply={str(reply)[:80]!r}")
    except Exception as exc:
        _admins_log(f"{key} HELP-FAIL steam={steam_id} err={exc}")
        _cmd_cooldown_clear(_last_help, steam_id)


def maybe_reply_roll(key: str, steam_id: str, name: str, worker: KeyWorker) -> None:
    if not steam_id:
        return
    if not _cmd_cooldown(_last_roll, steam_id, 8.0):
        return
    n = random.randint(1, 100)
    msg = f"{name} — {n} (1–100)"
    try:
        reply = _announce(key, msg, worker)
        _admins_log(f"{key} roll steam={steam_id} name={name!r} n={n} reply={str(reply)[:80]!r}")
    except Exception as exc:
        _admins_log(f"{key} ROLL-FAIL steam={steam_id} err={exc}")
        _cmd_cooldown_clear(_last_roll, steam_id)


def maybe_reply_dudka(key: str, steam_id: str, name: str, worker: KeyWorker) -> None:
    if not steam_id:
        return
    if not _cmd_cooldown(_last_dudka, steam_id, 10.0):
        return
    n = random.randint(1, 50)
    msg = f"У игрока {name} Дудонька {n} см"
    try:
        reply = _announce(key, msg, worker)
        _admins_log(f"{key} dudka steam={steam_id} name={name!r} n={n} reply={str(reply)[:80]!r}")
    except Exception as exc:
        _admins_log(f"{key} DUDKA-FAIL steam={steam_id} err={exc}")
        _cmd_cooldown_clear(_last_dudka, steam_id)


def _skip_clear(key: str) -> None:
    with _skip_lock:
        _skip_votes.pop(key, None)


def _skip_snapshot(key: str) -> dict[str, Any] | None:
    with _skip_lock:
        vote = _skip_votes.get(key)
        if not vote:
            return None
        return {
            "plus": set(vote["plus"]),
            "minus": set(vote["minus"]),
            "started": float(vote["started"]),
            "by": str(vote.get("by") or ""),
            "last_status": float(vote.get("last_status") or 0),
        }


def _skip_status_line(plus_n: int, minus_n: int) -> str:
    return (
        f"Голос за сдачу карты: ЗА {plus_n} / ПРОТИВ {minus_n} "
        f"(нужно {SKIP_NEED_YES} за). Пиши + или -"
    )


def maybe_start_skip(key: str, steam_id: str, name: str, worker: KeyWorker) -> None:
    if not steam_id:
        return
    if not _cmd_cooldown(_last_skip_start, steam_id, 20.0):
        return
    now = time.time()
    busy_plus = busy_minus = 0
    started_fresh = False
    with _skip_lock:
        cur = _skip_votes.get(key)
        if cur and now - float(cur["started"]) < SKIP_TTL_SEC:
            busy_plus = len(cur["plus"])
            busy_minus = len(cur["minus"])
        else:
            _skip_votes[key] = {
                "plus": {steam_id},
                "minus": set(),
                "started": now,
                "by": name,
                "last_status": 0.0,
            }
            started_fresh = True

    if not started_fresh:
        _cmd_cooldown_clear(_last_skip_start, steam_id)
        try:
            _announce(
                key,
                f"Голосование уже идёт. {_skip_status_line(busy_plus, busy_minus)}",
                worker,
            )
        except Exception as exc:
            _admins_log(f"{key} SKIP-BUSY-FAIL err={exc}")
        return

    try:
        _announce(
            key,
            f"{name} предложил сдаться. {_skip_status_line(1, 0)}",
            worker,
        )
        _admins_log(f"{key} skip-start by={steam_id}/{name!r}")
    except Exception as exc:
        _admins_log(f"{key} SKIP-START-FAIL err={exc}")
        _skip_clear(key)
        _cmd_cooldown_clear(_last_skip_start, steam_id)
        return

    _skip_maybe_finish(key, worker)


def _skip_maybe_finish(key: str, worker: KeyWorker) -> None:
    snap = _skip_snapshot(key)
    if not snap:
        return
    plus_n = len(snap["plus"])
    minus_n = len(snap["minus"])
    age = time.time() - snap["started"]
    if age >= SKIP_TTL_SEC:
        _skip_clear(key)
        try:
            _announce(
                key,
                f"Голосование за сдачу окончено: ЗА {plus_n} / ПРОТИВ {minus_n}. Карта продолжается.",
                worker,
            )
        except Exception as exc:
            _admins_log(f"{key} SKIP-EXPIRE-FAIL err={exc}")
        return
    if plus_n < SKIP_NEED_YES:
        return
    _skip_clear(key)
    try:
        _announce(
            key,
            f"Набрано {plus_n} за сдачу (порог {SKIP_NEED_YES}). Завершаю матч.",
            worker,
        )
        # Keech explicitly authorized EndMatch via !сдаться vote (2026-11-29).
        def _end() -> str:
            return source_rcon(key, "AdminEndMatch")

        reply = worker.submit(P0, _end, timeout=20)
        _admins_log(f"{key} SKIP-ENDMATCH plus={plus_n} minus={minus_n} reply={str(reply)[:120]!r}")
    except Exception as exc:
        _admins_log(f"{key} SKIP-ENDMATCH-FAIL err={exc}")


def maybe_skip_ballot(
    key: str,
    steam_id: str,
    name: str,
    yes: bool,
    worker: KeyWorker,
) -> None:
    if not steam_id:
        return
    now = time.time()
    with _skip_lock:
        vote = _skip_votes.get(key)
        if not vote:
            return
        if now - float(vote["started"]) >= SKIP_TTL_SEC:
            expired = True
        else:
            expired = False
            if yes:
                vote["minus"].discard(steam_id)
                vote["plus"].add(steam_id)
            else:
                vote["plus"].discard(steam_id)
                vote["minus"].add(steam_id)
            plus_n = len(vote["plus"])
            minus_n = len(vote["minus"])
            # status broadcast at most every 8s unless near/over threshold
            do_status = False
            if plus_n >= SKIP_NEED_YES or now - float(vote.get("last_status") or 0) >= 8.0:
                vote["last_status"] = now
                do_status = True

    if expired:
        _skip_maybe_finish(key, worker)
        return

    if do_status:
        try:
            _announce(key, _skip_status_line(plus_n, minus_n), worker)
        except Exception as exc:
            _admins_log(f"{key} SKIP-STATUS-FAIL err={exc}")

    _skip_maybe_finish(key, worker)


def maybe_handle_report(
    key: str,
    steam_id: str,
    name: str,
    target: str,
    reason: str,
    worker: KeyWorker,
) -> None:
    if not steam_id:
        return
    if not _cmd_cooldown(_last_report, steam_id, 12.0):
        return
    if not reason:
        def _hint() -> str:
            return source_rcon(
                key,
                f"AdminWarn {steam_id} {_safe_rcon_text('Формат: !r ник причина', 80)}",
            )

        try:
            worker.submit(P0, _hint, timeout=12)
        except Exception:
            pass
        _cmd_cooldown_clear(_last_report, steam_id)
        return

    target_steam = _resolve_nick_steam(key, target)
    now = datetime.now(MSK)
    append_action(
        {
            "kind": "report",
            "key": key,
            "date": now.strftime("%Y-%m-%d"),
            "clock": now.strftime("%H:%M:%S"),
            "steamId": target_steam,
            "name": target[:48],
            "reason": reason[:200],
            "duration": "",
            "byNick": name[:48],
            "bySteamId": steam_id,
            "source": "chat",
        }
    )

    confirm = _safe_rcon_text(f"Репорт принят: {target} — смотрим", 120)

    def _send() -> str:
        return source_rcon(key, f"AdminWarn {steam_id} {confirm}")

    try:
        reply = worker.submit(P0, _send, timeout=15)
        _admins_log(
            f"{key} report by={steam_id}/{name!r} target={target!r} "
            f"sid={target_steam or '-'} reply={str(reply)[:80]!r}"
        )
    except Exception as exc:
        _admins_log(f"{key} REPORT-FAIL steam={steam_id} err={exc}")


def handle_chat(key: str, body: str, worker: KeyWorker) -> None:
    match = CHAT_RE.search(body.strip())
    if not match:
        return
    ids_blob = match.group(2) or ""
    steam_m = STEAM_RE.search(ids_blob)
    steam_id = steam_m.group(1) if steam_m else ""
    name = match.group(3).strip()[:48]
    text = match.group(4).strip()[:240]
    dedupe_key = f"{key}|{steam_id or name}|{text.lower()}"
    now = time.time()
    with _chat_lock:
        prev = _seen_chat.get(dedupe_key, 0.0)
        if now - prev < 4.0:
            return
        _seen_chat[dedupe_key] = now
    append_chat(
        {
            "key": key,
            "date": datetime.now(MSK).strftime("%Y-%m-%d"),
            "clock": datetime.now(MSK).strftime("%H:%M:%S"),
            "channel": LABELS.get(match.group(1), "чат"),
            "name": name,
            "steamId": steam_id,
            "text": text,
        }
    )
    bang = _normalize_bang(text)
    low = bang.lower().strip()
    low_head = low.split(None, 1)[0] if low else ""
    plain = text.strip()

    # Голосование !сдаться: только «+» / «-» в чат
    if plain in ("+", "＋", "-", "−", "—", "–"):
        yes = plain in ("+", "＋")
        threading.Thread(
            target=maybe_skip_ballot,
            args=(key, steam_id, name, yes, worker),
            daemon=True,
        ).start()
        return

    if is_admins_command(text):
        threading.Thread(
            target=maybe_reply_admins,
            args=(key, steam_id, name, worker),
            daemon=True,
        ).start()
        return

    if low_head in ("!help", "help") or low in ("!help", "help"):
        threading.Thread(
            target=maybe_reply_help,
            args=(key, steam_id, name, worker),
            daemon=True,
        ).start()
        return

    if low_head in ("!roll", "roll") or low in ("!roll", "roll"):
        threading.Thread(
            target=maybe_reply_roll,
            args=(key, steam_id, name, worker),
            daemon=True,
        ).start()
        return

    if low_head in ("!дудонька", "дудонька") or low in ("!дудонька", "дудонька"):
        threading.Thread(
            target=maybe_reply_dudka,
            args=(key, steam_id, name, worker),
            daemon=True,
        ).start()
        return

    if low_head in ("!сдаться", "сдаться") or low in ("!сдаться", "сдаться"):
        threading.Thread(
            target=maybe_start_skip,
            args=(key, steam_id, name, worker),
            daemon=True,
        ).start()
        return

    parsed = parse_report_command(text)
    if parsed is not None:
        target, reason = parsed
        threading.Thread(
            target=maybe_handle_report,
            args=(key, steam_id, name, target, reason, worker),
            daemon=True,
        ).start()


def read_staff_map() -> dict[str, str]:
    path = "/home/squad/admins/Admins.cfg"
    out: dict[str, str] = {}
    rank = {"admin": 3, "moderator": 2, "camera": 1}
    try:
        text = open(path, encoding="utf-8", errors="replace").read()
    except Exception:
        return out
    for line in text.splitlines():
        line = line.strip()
        if line.startswith("//") or not line.startswith("Admin="):
            continue
        m = re.match(r"Admin=(7656\d+)\s*:\s*(\w+)", line, re.I)
        if not m:
            continue
        group = m.group(2)
        right = ""
        if group == "Cameraman":
            right = "camera"
        elif group == "Admin":
            right = "admin"
        elif group in ("Moderator", "Intern"):
            right = "moderator"
        if not right:
            continue
        sid = m.group(1)
        prev = out.get(sid)
        if not prev or rank.get(right, 0) > rank.get(prev, 0):
            out[sid] = right
    return out


def read_chat(key: str) -> list[dict[str, Any]]:
    spoken: list[dict[str, Any]] = []
    seen: set[tuple] = set()
    if CHAT_OUT.is_file():
        for line in CHAT_OUT.read_text(encoding="utf-8", errors="replace").splitlines()[-500:]:
            try:
                row = json.loads(line)
            except Exception:
                continue
            if row.get("key") != key:
                continue
            item = {
                "clock": row.get("clock") or "",
                "date": row.get("date") or "",
                "channel": row.get("channel") or "чат",
                "name": (row.get("name") or "")[:48],
                "steamId": (row.get("steamId") or "")[:32],
                "text": (row.get("text") or "")[:240],
            }
            dedupe = (item["date"], item["clock"], item["channel"], item["name"], item["text"].lower())
            if dedupe in seen:
                continue
            seen.add(dedupe)
            spoken.append(item)
    return spoken[-60:]


def do_roster(key: str, light: bool = True) -> dict[str, Any]:
    worker = WORKERS[key]
    cache_ttl = 4.0
    if worker._roster_cache and time.time() - worker._roster_cache[0] < cache_ttl:
        cached = dict(worker._roster_cache[1])
        cached["cached"] = True
        return cached

    t0 = time.time()

    def _fetch() -> dict[str, Any]:
        players_text = source_rcon(key, "ListPlayers")
        squads_text = source_rcon(key, "ListSquads")
        steams = re.findall(r"steam:\s*(7656\d{13})", players_text, re.I)
        return {
            "ok": True,
            "players": players_text,
            "squads": squads_text,
            "staff": read_staff_map(),
            "health": {},
            "squadCreates": [],
            "steams": steams,
            "light": light,
        }

    try:
        data = worker.submit(P1, _fetch, timeout=18)
        ms = int((time.time() - t0) * 1000)
        data["ms"] = ms
        data["cached"] = False
        worker._roster_cache = (time.time(), data)
        _metric("roster_ok", key=key, ms=ms)
        return data
    except Exception as exc:
        _metric("roster_fail", key=key)
        return {"ok": False, "error": str(exc)}


def do_cmd(key: str, command: str) -> dict[str, Any]:
    if BLOCKED_CMDS.search(command or ""):
        return {"ok": False, "error": "команда запрещена агентом (защита игрового сервера)"}
    worker = WORKERS[key]
    t0 = time.time()

    def _run() -> str:
        return source_rcon(key, command)

    try:
        text = worker.submit(P0, _run, timeout=20)
        ms = int((time.time() - t0) * 1000)
        # invalidate roster cache after mutating commands
        worker._roster_cache = None
        _metric("cmd_ok", key=key, ms=ms)
        return {"ok": True, "text": text, "ms": ms}
    except Exception as exc:
        _metric("cmd_fail", key=key)
        return {"ok": False, "error": str(exc)}


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: Any) -> None:
        return

    def _json(self, code: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self) -> dict[str, Any]:
        length = int(self.headers.get("Content-Length") or 0)
        if length <= 0 or length > 200_000:
            return {}
        raw = self.rfile.read(length)
        try:
            obj = json.loads(raw.decode("utf-8"))
        except Exception:
            return {}
        return obj if isinstance(obj, dict) else {}

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query)
        if parsed.path == "/health":
            self._json(
                200,
                {
                    "ok": True,
                    "version": AGENT_VERSION,
                    "keys": list(KEYS),
                    "pid": os.getpid(),
                },
            )
            return
        if parsed.path == "/metrics":
            with _metrics_lock:
                self._json(200, {"ok": True, **_metrics})
            return
        if parsed.path == "/chat":
            key = (qs.get("key") or [""])[0]
            if key not in KEYS:
                self._json(400, {"ok": False, "error": "bad key"})
                return
            self._json(200, {"ok": True, "messages": read_chat(key)})
            return
        if parsed.path == "/roster":
            key = (qs.get("key") or [""])[0]
            if key not in KEYS:
                self._json(400, {"ok": False, "error": "bad key"})
                return
            light = (qs.get("light") or ["1"])[0] != "0"
            self._json(200, do_roster(key, light=light))
            return
        self._json(404, {"ok": False, "error": "not found"})

    def do_POST(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        body = self._read_json()
        if parsed.path == "/cmd":
            key = str(body.get("key") or "")
            command = str(body.get("command") or "")
            if key not in KEYS or not command.strip():
                self._json(400, {"ok": False, "error": "bad cmd"})
                return
            self._json(200, do_cmd(key, command.strip()))
            return
        if parsed.path == "/sim":
            # Safe simulation only — List* / Show* — never mutates match
            key = str(body.get("key") or "PB1")
            if key not in KEYS:
                self._json(400, {"ok": False, "error": "bad key"})
                return
            rounds = max(1, min(5, int(body.get("rounds") or 3)))
            results = []
            for i in range(rounds):
                t0 = time.time()
                row = do_roster(key, light=True)
                results.append(
                    {
                        "i": i,
                        "ms": int((time.time() - t0) * 1000),
                        "ok": bool(row.get("ok")),
                        "cached": bool(row.get("cached")),
                        "players_len": len(row.get("players") or ""),
                        "error": row.get("error"),
                    }
                )
                time.sleep(0.3)
            # one harmless ShowCurrentMap via P0 path timing
            t1 = time.time()
            show = do_cmd(key, "ShowCurrentMap")
            results.append(
                {
                    "op": "ShowCurrentMap",
                    "ms": int((time.time() - t1) * 1000),
                    "ok": bool(show.get("ok")),
                    "error": show.get("error"),
                }
            )
            self._json(200, {"ok": True, "results": results, "version": AGENT_VERSION})
            return
        self._json(404, {"ok": False, "error": "not found"})


def stop_legacy_chat_bots() -> None:
    """Stop old bb_panelka_chat.py copies so they don't steal RCON."""
    for ent in os.listdir("/proc"):
        if not ent.isdigit():
            continue
        try:
            raw = open(f"/proc/{ent}/cmdline", "rb").read()
        except Exception:
            continue
        cmd = raw.replace(b"\x00", b" ").decode("utf-8", "replace")
        if "bb_panelka_chat.py" in cmd and "python" in cmd:
            try:
                os.kill(int(ent), 15)
            except Exception:
                pass
    time.sleep(0.4)
    for ent in os.listdir("/proc"):
        if not ent.isdigit():
            continue
        try:
            raw = open(f"/proc/{ent}/cmdline", "rb").read()
        except Exception:
            continue
        cmd = raw.replace(b"\x00", b" ").decode("utf-8", "replace")
        if "bb_panelka_chat.py" in cmd and "python" in cmd:
            try:
                os.kill(int(ent), 9)
            except Exception:
                pass


def main() -> None:
    # single instance
    if PID_PATH.is_file():
        old = PID_PATH.read_text(encoding="utf-8").strip()
        if old.isdigit() and old != str(os.getpid()) and Path(f"/proc/{old}").is_dir():
            try:
                cmdline = open(f"/proc/{old}/cmdline", "rb").read().decode("utf-8", "replace")
            except Exception:
                cmdline = ""
            if "bb_panelka_agent.py" in cmdline:
                # already running
                print(json.dumps({"ok": False, "error": "already running", "pid": old}))
                return

    stop_legacy_chat_bots()
    PID_PATH.write_text(str(os.getpid()), encoding="utf-8")
    _metrics["startedAt"] = datetime.now(MSK).isoformat()
    for worker in WORKERS.values():
        worker.start()
    _admins_log(f"agent-boot {AGENT_VERSION} pid={os.getpid()}")
    server = ThreadingHTTPServer((LISTEN_HOST, LISTEN_PORT), Handler)
    try:
        server.serve_forever(poll_interval=0.5)
    finally:
        try:
            PID_PATH.unlink()
        except Exception:
            pass


if __name__ == "__main__":
    main()
