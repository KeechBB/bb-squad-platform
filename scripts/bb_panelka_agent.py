#!/usr/bin/env python3
"""BlackBerry panelka agent on the game host.

Owns Squad RCON (one client per port) with a priority queue:
  P0 = moderation commands (kick/ban/warn/…)
  P1 = roster ListPlayers/ListSquads
  P2 = background (unused)

Also listens for chat: !admins / !roll / !r (reports).
PB1/PB2: auto-mod «Глаз бога» (bb_pb1_automod).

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
import sys
import threading
import time
import traceback
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any, Callable
from urllib.parse import parse_qs, urlparse

AGENT_VERSION = "2026-12-11-automod-glaz-v3.79-pb2-parity"

# Automod module lives next to this file on the game host (/home/squad/).
_AGENT_DIR = Path(__file__).resolve().parent
if str(_AGENT_DIR) not in sys.path:
    sys.path.insert(0, str(_AGENT_DIR))
try:
    import bb_pb1_automod as _pb1_automod
except Exception:
    _pb1_automod = None  # type: ignore
LISTEN_HOST = "127.0.0.1"
LISTEN_PORT = 18765
# TR5 offline — no RCON worker / chat load
KEYS = ("TR1", "TR2", "TR3", "TR4", "PB1", "PB2")
TRAIN_KEYS = frozenset(("TR1", "TR2", "TR3", "TR4"))
HOST = {"PB1": "TPUB1", "PB2": "TPUB2"}
PUBLIC_AUTOMOD_KEYS = frozenset(("PB1", "PB2"))
CHAT_OUT = Path("/home/squad/bb-panelka-chat.jsonl")
ACTIONS_OUT = Path("/home/squad/bb-panelka-actions.jsonl")
ADMINS_LOG = Path("/tmp/bb_panelka_admins.log")
METRICS_PATH = Path("/tmp/bb_panelka_agent_metrics.json")
PID_PATH = Path("/tmp/bb_panelka_agent.pid")

CHAT_RE = re.compile(
    r"\[(ChatAll|ChatTeam|ChatSquad|ChatAdmin)\] \[Online IDs:([^\]]*)\] (.+?) : (.*)"
)
# Серверное сообщение ТК (не ChatAll): «Beil_715 [TeamKill] Bflm1»
TEAMKILL_RE = re.compile(
    r"^\s*(?P<killer>.+?)\s*\[TeamKill\]\s*(?P<victim>.+?)\s*$",
    re.I,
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
HELP_BROADCAST_PB1 = (
    "Команды: !roll · !дудонька · !пиво · !пить · !сдаться · !admins · !r ник причина · !help"
)
HELP_BROADCAST_TR = (
    "Команды: !roll · !дудонька · !пиво · !пить · !GG · !admins · !r ник причина · !help"
)
PIT_DRINKS = (
    "что-то белое",
    "coca-cola",
    "кружку пива",
    "кофе",
    "чай с лимоном",
    "слюни",
    "шампанское",
    "какао",
)
# Голосование: «+» за конец матча, «-» против (порог только по «+»).
SKIP_NEED_YES = 25  # PB1/PB2 !сдаться
GG_NEED_YES = 5  # TR1–TR5 !GG
SKIP_TTL_SEC = 120.0
# Паблик surrender — только с «!»
SKIP_COMMAND_HEADS = frozenset(
    {
        "!сдаться",
        "!сдатся",
        "!skip",
        "!surrender",
    }
)
# TR1–TR5 end-match vote — только с «!»
GG_COMMAND_HEADS = frozenset({"!gg"})

P0 = 0
P1 = 1
P2 = 2

_chat_lock = threading.Lock()
_seen_chat: dict[str, float] = {}
_last_admins: dict[str, float] = {}
_last_roll: dict[str, float] = {}
_last_dudka: dict[str, float] = {}
_last_pivo: dict[str, float] = {}
_last_pit: dict[str, float] = {}
_last_report: dict[str, float] = {}
_last_help: dict[str, float] = {}
_last_skip_start: dict[str, float] = {}
_cmd_cd_lock = threading.Lock()
_skip_lock = threading.Lock()
# key -> {plus, minus, started, by, last_status, need, kind, label}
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


def _source_rcon_exclusive(
    key: str,
    cmd: str,
    timeout: float = 6.0,
    *,
    allow_endmatch: bool = False,
) -> str:
    """One-shot Source RCON (opens a new login). Avoid — kills same-IP listen sessions."""
    blocked = BLOCKED_CMDS.search(cmd or "")
    if blocked and not (
        allow_endmatch and re.match(r"^\s*AdminEndMatch\b", cmd or "", re.I)
    ):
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


def source_rcon(
    key: str,
    cmd: str,
    timeout: float = 6.0,
    *,
    allow_endmatch: bool = False,
) -> str:
    """Prefer in-band exec on the chat listen socket (no second localhost login)."""
    blocked = BLOCKED_CMDS.search(cmd or "")
    if blocked:
        if not (
            allow_endmatch
            and re.match(r"^\s*AdminEndMatch\b", cmd or "", re.I)
        ):
            raise RuntimeError("команда запрещена агентом")
    worker = WORKERS.get(key) if "WORKERS" in globals() else None
    is_broadcast = bool(re.match(r"^\s*AdminBroadcast\b", cmd or "", re.I))
    if worker is not None:
        last_exc: Exception | None = None
        # Broadcasts: never open a second RCON login — that kills chat listen and
        # the next players' !дудонька / !roll vanish until reconnect.
        attempts = 4 if is_broadcast else 2
        exec_timeout = min(timeout, 3.5) if is_broadcast else timeout
        for _attempt in range(attempts):
            try:
                return worker.exec_on_listen(
                    cmd,
                    timeout=exec_timeout,
                    urgent=is_broadcast,
                )
            except Exception as exc:
                last_exc = exc
                time.sleep(0.25 if is_broadcast else 0.35)
        if is_broadcast:
            _admins_log(
                f"{key} broadcast-listen-fail (no exclusive): "
                f"{type(last_exc).__name__}:{last_exc}"
            )
            raise RuntimeError(
                f"broadcast listen failed: {type(last_exc).__name__}:{last_exc}"
            )
        _admins_log(
            f"{key} listen-exec-fail → exclusive: {type(last_exc).__name__}:{last_exc}"
        )
        # Exclusive login kills same-IP listen — pause listener first for a clean handoff.
        try:
            worker.pause.set()
            worker._break_sock()
            time.sleep(0.15)
            return _source_rcon_exclusive(
                key, cmd, timeout=timeout, allow_endmatch=allow_endmatch
            )
        finally:
            worker.pause.clear()
    return _source_rcon_exclusive(key, cmd, timeout=timeout, allow_endmatch=allow_endmatch)


class KeyWorker:
    """Per-server RCON owner: chat listen + priority command queue.

    Commands run on the same listen socket (Squad kills older same-IP RCON
    sessions on a new login — breaking listen used to drop chat, e.g. !сдаться).
    """

    def __init__(self, key: str) -> None:
        self.key = key
        self.q: queue.PriorityQueue[tuple[int, int, dict[str, Any]]] = queue.PriorityQueue()
        self._seq = 0
        self._seq_lock = threading.Lock()
        self.pause = threading.Event()
        self.paused_ack = threading.Event()
        self._sock: socket.socket | None = None
        self._sock_lock = threading.Lock()
        self._rcon_count = 1
        self._exec_gate = threading.Lock()
        self._pending_exec: dict[str, Any] | None = None
        self._pending_lock = threading.Lock()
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

    def _finish_pending(self, reason: str = "") -> None:
        with self._pending_lock:
            pending = self._pending_exec
            if not pending:
                return
            pending["done"].set()

    def exec_on_listen(
        self,
        cmd: str,
        timeout: float = 6.0,
        *,
        urgent: bool = False,
    ) -> str:
        """Send command on the persistent Source-RCON chat socket (matched by req id).

        urgent=True (chat AdminBroadcast): don't wait forever behind ListPlayers —
        preempt by breaking the listen socket so chat cmds stay alive.
        """
        gate_wait = 0.85 if urgent else 25.0
        got = self._exec_gate.acquire(timeout=gate_wait)
        if not got and urgent:
            # Roster/ListPlayers hogging the gate — drop socket so it aborts.
            _admins_log(f"{self.key} preempt-listen for chat broadcast")
            self._finish_pending("preempt")
            self._break_sock()
            got = self._exec_gate.acquire(timeout=3.0)
        if not got:
            raise TimeoutError("exec gate busy")
        try:
            with self._sock_lock:
                sock = self._sock
            if sock is None:
                # Brief wait for reconnect after preempt / flap
                if urgent:
                    for _ in range(12):
                        time.sleep(0.15)
                        with self._sock_lock:
                            sock = self._sock
                        if sock is not None:
                            break
                if sock is None:
                    raise RuntimeError("listen socket down")
            with self._seq_lock:
                self._rcon_count = (self._rcon_count + 1) & 0x7FFFFFFF
                if self._rcon_count < 2:
                    self._rcon_count = 2
                req_id = self._rcon_count
            done = threading.Event()
            box: dict[str, Any] = {"parts": [], "done": done, "req_id": req_id}
            with self._pending_lock:
                self._pending_exec = box
            payload = struct.pack("<ii", req_id, 2) + cmd.encode("utf-8") + b"\x00\x00"
            try:
                sock.sendall(struct.pack("<i", len(payload)) + payload)
            except Exception:
                with self._pending_lock:
                    self._pending_exec = None
                raise
            try:
                sock.settimeout(0.25)
            except Exception:
                pass
            ok = done.wait(timeout=timeout)
            with self._pending_lock:
                self._pending_exec = None
                parts = list(box.get("parts") or [])
            if not ok and not parts:
                raise TimeoutError("listen rcon timeout")
            return "".join(parts)
        finally:
            self._exec_gate.release()

    def _run(self) -> None:
        while True:
            try:
                _prio, _seq, box = self.q.get(timeout=0.5)
            except queue.Empty:
                continue
            wait_ms = int((time.time() - float(box["t0"])) * 1000)
            try:
                box["result"] = box["fn"]()
                _metric("rcon_ok", key=self.key, wait_ms=wait_ms)
            except Exception as exc:
                box["error"] = f"{type(exc).__name__}:{exc}"
                _metric("rcon_fail", key=self.key, wait_ms=wait_ms)
            finally:
                box["done"].set()

    def _listen_chat(self) -> None:
        """Source RCON listen: chat = type 1, command replies = type 0 with matching id."""
        while True:
            while self.pause.is_set():
                self.paused_ack.set()
                time.sleep(0.1)
            sock = None
            try:
                port, password = load_cfg(self.key)
                sock = socket.create_connection(("127.0.0.1", port), timeout=8)
                sock.settimeout(8)
                buf = bytearray()

                def recvall(n: int) -> bytes:
                    while len(buf) < n:
                        if self.pause.is_set():
                            raise RuntimeError("pause")
                        chunk = sock.recv(max(4096, n - len(buf)))
                        if not chunk:
                            raise RuntimeError("closed")
                        buf.extend(chunk)
                    data = bytes(buf[:n])
                    del buf[:n]
                    return data

                def pull() -> tuple[int, int, str]:
                    size = struct.unpack("<i", recvall(4))[0]
                    if size < 10 or size > 4_000_000:
                        raise RuntimeError("bad packet")
                    data = recvall(size)
                    req_id, req_type = struct.unpack("<ii", data[:8])
                    body = data[8:-2].decode("utf-8", "replace")
                    return req_id, req_type, body

                def send(req_id: int, req_type: int, body: str) -> None:
                    payload = struct.pack("<ii", req_id, req_type) + body.encode("utf-8") + b"\x00\x00"
                    sock.sendall(struct.pack("<i", len(payload)) + payload)

                send(1, 3, password)
                while True:
                    _rid, rtype, _body = pull()
                    if rtype == 2:
                        break
                with self._sock_lock:
                    self._sock = sock
                while True:
                    try:
                        with self._pending_lock:
                            pending_now = self._pending_exec is not None
                        sock.settimeout(0.25 if pending_now else 8.0)
                        req_id, req_type, body = pull()
                    except socket.timeout:
                        with self._pending_lock:
                            pending = self._pending_exec
                            if pending is not None and pending["parts"]:
                                pending["done"].set()
                        if self.pause.is_set():
                            raise RuntimeError("pause")
                        continue
                    if req_type == 1:
                        handle_chat(self.key, body, self)
                    elif req_type == 0:
                        with self._pending_lock:
                            pending = self._pending_exec
                            if pending is not None and req_id == int(pending.get("req_id") or -1):
                                pending["parts"].append(body)
                                if body == "":
                                    pending["done"].set()
            except Exception as exc:
                self._finish_pending("listen-exc")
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


def _automod_for(key: str):
    """PB1/PB2 automod instance or None."""
    if _pb1_automod is None:
        return None
    k = (key or "").strip().upper()
    if k not in PUBLIC_AUTOMOD_KEYS:
        return None
    getter = getattr(_pb1_automod, "get_automod", None)
    if callable(getter):
        return getter(k)
    # fallback: only PB1 singleton
    return _pb1_automod.AUTOMOD if k == "PB1" else None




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
    # !roll и частый опечаточный .roll / ．roll
    raw = re.sub(r"^[!！．.]+", "!", raw)
    return raw


def is_admins_command(text: str) -> bool:
    """!admin / !admins / !админ / !админы — только с «!»."""
    bang = _normalize_bang(text)
    return bool(
        re.match(
            r"^!(admins|admin|админы|админ)\b",
            bang,
            re.I | re.UNICODE,
        )
    )


def is_roll_command(text: str) -> bool:
    low = _normalize_bang(text).lower().strip()
    head = low.split(None, 1)[0] if low else ""
    return head == "!roll"


def parse_report_command(text: str) -> tuple[str, str] | None:
    """Return (target_nick, reason) or None if not a report command."""
    raw = _normalize_bang(text)
    m = re.match(r"^!(?:r|rep|report)\s+(\S+)(?:\s+(.+))?$", raw, re.I | re.S)
    if not m:
        return None
    target = (m.group(1) or "").strip()[:48]
    reason = (m.group(2) or "").strip()[:200]
    if not target:
        return None
    return target, reason


def _is_known_bot_command(text: str) -> bool:
    """Известные !команды бота — токсик-скан для них не нужен (!r сам режет мат)."""
    bang = _normalize_bang(text)
    low = bang.lower().strip()
    if not low.startswith("!"):
        return False
    head = low.split(None, 1)[0]
    if head in (
        "!help",
        "!roll",
        "!дудонька",
        "!пиво",
        "!пить",
        "!r",
        "!rep",
        "!report",
    ):
        return True
    if head in GG_COMMAND_HEADS or low in GG_COMMAND_HEADS:
        return True
    if head in SKIP_COMMAND_HEADS or low in SKIP_COMMAND_HEADS:
        return True
    if is_admins_command(text):
        return True
    return False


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
    """Best-effort Steam ID from recent ListPlayers cache / live query.

    Tolerates typos, QWERTY↔ЙЦУКЕН, фонетику: СКИЛЛЕКС≈SkiLLeX.
    """
    needle = (nick or "").strip().lower()
    if not needle:
        return ""
    needle_plain = re.sub(r"^\[[^\]]+\]\s*", "", needle).strip()
    needle_plain = re.sub(r"\s+", "", needle_plain)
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

    def _ed(a: str, b: str, cap: int = 2) -> int:
        if abs(len(a) - len(b)) > cap:
            return cap + 1
        if a == b:
            return 0
        prev = list(range(len(b) + 1))
        for i, ca in enumerate(a, 1):
            cur = [i]
            for j, cb in enumerate(b, 1):
                cur.append(
                    min(
                        cur[j - 1] + 1,
                        prev[j] + 1,
                        prev[j - 1] + (0 if ca == cb else 1),
                    )
                )
            prev = cur
        return prev[-1]

    nick_eq = None
    if _pb1_automod is not None:
        nick_eq = getattr(_pb1_automod, "nicks_equivalent", None)

    exact = ""
    fuzzy = ""
    layout = ""
    # !r 5 / !r 12 — часто номер отряда; «5» ⊆ «[35hp] Block» ломает автомод ролла.
    numeric_short = bool(re.fullmatch(r"\d{1,2}", needle_plain))
    # ID: 12 | Online IDs: EOS: … steam: 7656… | Name: Foo | Team ID: 1 | ...
    for block in re.split(r"(?=-----|\nID:\s*\d+)", blob):
        if not block.strip():
            continue
        name_m = re.search(r"Name:\s*(.+?)(?:\s*\|\s*Team|\s*$)", block, re.I | re.M)
        steam_m = STEAM_RE.search(block)
        if not name_m or not steam_m:
            continue
        nm = name_m.group(1).strip().lower()
        plain = re.sub(r"^\[[^\]]+\]\s*", "", nm).strip()
        plain = re.sub(r"\s+", "", plain)
        sid = steam_m.group(1)
        if nm == needle or plain == needle_plain:
            exact = sid
            break
        # Подстрока только для нормальных ников (≥3), никогда для «5»/«12»
        if (
            not numeric_short
            and len(needle_plain) >= 3
            and (needle in nm or nm in needle or needle_plain in plain or plain in needle_plain)
        ):
            exact = sid
            break
        if numeric_short:
            continue
        if nick_eq and not layout and nick_eq(needle_plain, plain):
            layout = sid
            continue
        if (
            not fuzzy
            and len(needle_plain) >= 4
            and len(plain) >= 4
            and abs(len(needle_plain) - len(plain)) <= 2
            and _ed(needle_plain, plain, 2) <= 2
        ):
            fuzzy = sid
    return exact or layout or fuzzy


# Исходящие жёлтые ответы: очередь на игрока — никто не теряется при пачке !пиво/!roll.
_bcast_q: queue.Queue[tuple[str, str, str]] = queue.Queue(maxsize=500)
_bcast_worker_started = threading.Event()
# Пауза между AdminBroadcast — иначе Squad глотает часть сообщений.
_BCAST_GAP_SEC = 0.65


def _bcast_worker_loop() -> None:
    while True:
        key, text, tag = _bcast_q.get()
        worker = WORKERS.get(key)
        if worker is None:
            _admins_log(f"{key} bcast-drop no-worker tag={tag!r}")
            _bcast_q.task_done()
            continue
        reply = ""
        last_exc: Exception | None = None
        delivered = False
        for attempt in range(8):
            try:
                reply = worker.exec_on_listen(
                    f"AdminBroadcast {text}",
                    timeout=3.5,
                    urgent=True,
                )
                # Пустой ack иногда ок; пустой + exception path — ретрай.
                if reply or attempt >= 3:
                    delivered = True
                    break
                time.sleep(0.2)
            except Exception as exc:
                last_exc = exc
                time.sleep(0.35 + 0.1 * attempt)
        if delivered:
            _admins_log(
                f"{key} bcast-ok q={_bcast_q.qsize()} tag={tag!r} "
                f"reply={str(reply)[:80]!r}"
            )
        else:
            _admins_log(
                f"{key} bcast-FAIL q={_bcast_q.qsize()} tag={tag!r} "
                f"err={type(last_exc).__name__ if last_exc else 'empty'}:{last_exc}"
            )
        _bcast_q.task_done()
        time.sleep(_BCAST_GAP_SEC)


def _ensure_bcast_worker() -> None:
    if _bcast_worker_started.is_set():
        return
    _bcast_worker_started.set()
    threading.Thread(
        target=_bcast_worker_loop,
        name="chat-bcast",
        daemon=True,
    ).start()


def enqueue_broadcast(key: str, msg: str, tag: str = "") -> bool:
    """Поставить жёлтый ответ в очередь. True = принято (будет отправлено)."""
    _ensure_bcast_worker()
    text = _safe_rcon_text(msg, 200)
    try:
        _bcast_q.put_nowait((key, text, tag))
        _admins_log(f"{key} bcast-q q={_bcast_q.qsize()} tag={tag!r}")
        return True
    except queue.Full:
        _admins_log(f"{key} bcast-q-FULL tag={tag!r} msg={text[:60]!r}")
        return False


def _announce(key: str, msg: str, worker: KeyWorker, timeout: float = 15) -> str:
    """Совместимость: голосования и т.п. тоже через очередь (ждём слот кратко)."""
    tag = f"sync:{msg[:40]}"
    if not enqueue_broadcast(key, msg, tag):
        raise RuntimeError("broadcast queue full")
    # Не блокируем chat-listen на полный drain — только зафиксировали в очереди.
    return "queued"


def maybe_reply_admins(key: str, steam_id: str, name: str, worker: KeyWorker) -> None:
    # steamId optional — still answer (ChatAdmin sometimes thin on IDs)
    sid = steam_id or f"name:{name}"
    if not _cmd_cooldown(_last_admins, sid, 8.0):
        _admins_log(f"{key} admins-cd steam={steam_id} name={name!r}")
        return
    if not enqueue_broadcast(
        key, ADMINS_BROADCAST, f"admins steam={steam_id} name={name!r}"
    ):
        _cmd_cooldown_clear(_last_admins, sid)


def maybe_reply_help(key: str, steam_id: str, name: str, worker: KeyWorker) -> None:
    # steamId optional — ChatAll/ChatAdmin sometimes omit Online IDs
    sid = steam_id or f"name:{name}"
    if not _cmd_cooldown(_last_help, sid, 15.0):
        return
    help_text = HELP_BROADCAST_TR if key in TRAIN_KEYS else HELP_BROADCAST_PB1
    if not enqueue_broadcast(
        key, help_text, f"help steam={steam_id} name={name!r}"
    ):
        _cmd_cooldown_clear(_last_help, sid)


def maybe_reply_roll(key: str, steam_id: str, name: str, worker: KeyWorker) -> None:
    sid = steam_id or f"name:{name}"
    if not _cmd_cooldown(_last_roll, sid, 5.0):
        return
    n = random.randint(1, 100)
    msg = f"{name} — {n} (1–100)"
    if not enqueue_broadcast(
        key, msg, f"roll steam={steam_id} name={name!r} n={n}"
    ):
        _cmd_cooldown_clear(_last_roll, sid)
        return
    am = _automod_for(key)
    if am is not None and steam_id:
        try:
            am.on_roll(steam_id, name, n)
        except Exception as exc:
            _admins_log(f"{key} automod-roll-fail err={exc}")


def maybe_reply_dudka(key: str, steam_id: str, name: str, worker: KeyWorker) -> None:
    sid = steam_id or f"name:{name}"
    if not _cmd_cooldown(_last_dudka, sid, 5.0):
        return
    n = random.randint(1, 50)
    msg = f"У игрока {name} Дудонька {n} см"
    if not enqueue_broadcast(
        key, msg, f"dudka steam={steam_id} name={name!r} n={n}"
    ):
        _cmd_cooldown_clear(_last_dudka, sid)


def maybe_reply_pivo(key: str, steam_id: str, name: str, worker: KeyWorker) -> None:
    sid = steam_id or f"name:{name}"
    if not _cmd_cooldown(_last_pivo, sid, 5.0):
        return
    n = random.randint(1, 100)
    msg = f"Игрок {name} выпил {n} кружек пива"
    if not enqueue_broadcast(
        key, msg, f"pivo steam={steam_id} name={name!r} n={n}"
    ):
        _cmd_cooldown_clear(_last_pivo, sid)


def maybe_reply_pit(key: str, steam_id: str, name: str, worker: KeyWorker) -> None:
    sid = steam_id or f"name:{name}"
    if not _cmd_cooldown(_last_pit, sid, 5.0):
        return
    drink = random.choice(PIT_DRINKS)
    msg = f"Игрок {name} выпил {drink}"
    if not enqueue_broadcast(
        key, msg, f"pit steam={steam_id} name={name!r} drink={drink!r}"
    ):
        _cmd_cooldown_clear(_last_pit, sid)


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
            "need": int(vote.get("need") or SKIP_NEED_YES),
            "kind": str(vote.get("kind") or "skip"),
            "label": str(vote.get("label") or "сдачу"),
        }


def _skip_status_line(plus_n: int, minus_n: int, need: int, label: str) -> str:
    return (
        f"Голос за {label}: ЗА {plus_n} / ПРОТИВ {minus_n} "
        f"(нужно {need} за). Пиши + или -"
    )


def maybe_start_endvote(
    key: str,
    steam_id: str,
    name: str,
    worker: KeyWorker,
    *,
    kind: str,
    need: int,
    label: str,
    start_msg: str,
) -> None:
    if not steam_id:
        return
    if not _cmd_cooldown(_last_skip_start, steam_id, 20.0):
        return
    now = time.time()
    busy_plus = busy_minus = 0
    busy_need = need
    busy_label = label
    started_fresh = False
    with _skip_lock:
        cur = _skip_votes.get(key)
        if cur and now - float(cur["started"]) < SKIP_TTL_SEC:
            busy_plus = len(cur["plus"])
            busy_minus = len(cur["minus"])
            busy_need = int(cur.get("need") or need)
            busy_label = str(cur.get("label") or label)
        else:
            _skip_votes[key] = {
                "plus": {steam_id},
                "minus": set(),
                "started": now,
                "by": name,
                "last_status": 0.0,
                "need": need,
                "kind": kind,
                "label": label,
            }
            started_fresh = True

    if not started_fresh:
        _cmd_cooldown_clear(_last_skip_start, steam_id)
        try:
            _announce(
                key,
                f"Голосование уже идёт. {_skip_status_line(busy_plus, busy_minus, busy_need, busy_label)}",
                worker,
            )
        except Exception as exc:
            _admins_log(f"{key} SKIP-BUSY-FAIL err={exc}")
        return

    try:
        _announce(
            key,
            f"{start_msg} {_skip_status_line(1, 0, need, label)}",
            worker,
        )
        _admins_log(f"{key} {kind}-start by={steam_id}/{name!r} need={need}")
    except Exception as exc:
        _admins_log(f"{key} {kind}-START-FAIL err={exc}")
        _skip_clear(key)
        _cmd_cooldown_clear(_last_skip_start, steam_id)
        return

    _skip_maybe_finish(key, worker)


def maybe_start_skip(key: str, steam_id: str, name: str, worker: KeyWorker) -> None:
    if key not in PUBLIC_AUTOMOD_KEYS:
        try:
            _announce(key, "На тренировке пиши !GG (нужно 5 за).", worker)
        except Exception:
            pass
        return
    maybe_start_endvote(
        key,
        steam_id,
        name,
        worker,
        kind="skip",
        need=SKIP_NEED_YES,
        label="сдачу карты",
        start_msg=f"{name} предложил сдаться.",
    )


def maybe_start_gg(key: str, steam_id: str, name: str, worker: KeyWorker) -> None:
    if key not in TRAIN_KEYS:
        try:
            _announce(key, "!GG только на TR1–TR5. На паблике (PB1/PB2) — !сдаться.", worker)
        except Exception:
            pass
        return
    maybe_start_endvote(
        key,
        steam_id,
        name,
        worker,
        kind="gg",
        need=GG_NEED_YES,
        label="GG / конец матча",
        start_msg=f"{name} предложил GG.",
    )


def _skip_maybe_finish(key: str, worker: KeyWorker) -> None:
    snap = _skip_snapshot(key)
    if not snap:
        return
    plus_n = len(snap["plus"])
    minus_n = len(snap["minus"])
    need = int(snap["need"])
    label = str(snap["label"])
    kind = str(snap["kind"])
    age = time.time() - snap["started"]
    if age >= SKIP_TTL_SEC:
        _skip_clear(key)
        try:
            _announce(
                key,
                f"Голосование за {label} окончено: ЗА {plus_n} / ПРОТИВ {minus_n}. Карта продолжается.",
                worker,
            )
        except Exception as exc:
            _admins_log(f"{key} SKIP-EXPIRE-FAIL err={exc}")
        return
    if plus_n < need:
        return
    _skip_clear(key)
    try:
        _announce(
            key,
            f"Набрано {plus_n} за {label} (порог {need}). Завершаю матч.",
            worker,
        )
        # Keech: EndMatch via !сдаться (PB1) / !GG (TR) vote.
        def _end() -> str:
            return source_rcon(key, "AdminEndMatch", allow_endmatch=True)

        reply = worker.submit(P0, _end, timeout=20)
        _admins_log(
            f"{key} {kind}-ENDMATCH plus={plus_n} minus={minus_n} need={need} "
            f"reply={str(reply)[:120]!r}"
        )
    except Exception as exc:
        _admins_log(f"{key} {kind}-ENDMATCH-FAIL err={exc}")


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
        need = int(vote.get("need") or SKIP_NEED_YES)
        label = str(vote.get("label") or "сдачу")
        if now - float(vote["started"]) >= SKIP_TTL_SEC:
            expired = True
            plus_n = minus_n = 0
            do_status = False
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
            do_status = False
            if plus_n >= need or now - float(vote.get("last_status") or 0) >= 8.0:
                vote["last_status"] = now
                do_status = True

    if expired:
        _skip_maybe_finish(key, worker)
        return

    if do_status:
        try:
            _announce(key, _skip_status_line(plus_n, minus_n, need, label), worker)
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
    # Кулдаун на пару репортер+цель — иначе !r на другого игрока сразу после
    # первого тихо глотается (bambozy 07:41: vasserman после SKILLEX).
    cd_key = f"{steam_id}:{(target or '').strip().lower()}"
    if not _cmd_cooldown(_last_report, cd_key, 3.0):
        _admins_log(
            f"{key} report-cd by={steam_id}/{name!r} target={target!r} reason={reason[:40]!r}"
        )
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
        _cmd_cooldown_clear(_last_report, cd_key)
        return

    target_steam = _resolve_nick_steam(key, target)
    # Жалоба на себя — не принимаем
    self_report = bool(target_steam and target_steam == steam_id)
    if not self_report and _pb1_automod is not None:
        try:
            self_report = bool(
                _pb1_automod.nicks_equivalent(target, name)
            )
        except Exception:
            self_report = False
    if not self_report:
        t_plain = re.sub(r"^\[[^\]]+\]\s*", "", (target or "").strip()).lower()
        n_plain = re.sub(r"^\[[^\]]+\]\s*", "", (name or "").strip()).lower()
        self_report = bool(t_plain and t_plain == n_plain)
    if self_report:
        def _self_hint() -> str:
            return source_rcon(
                key,
                f"AdminWarn {steam_id} {_safe_rcon_text('Нельзя !r на себя', 80)}",
            )

        try:
            worker.submit(P0, _self_hint, timeout=12)
        except Exception:
            pass
        _admins_log(
            f"{key} report-self-ignored by={steam_id}/{name!r} target={target!r}"
        )
        _cmd_cooldown_clear(_last_report, cd_key)
        return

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

    am = _automod_for(key)
    if am is not None:
        try:
            am.on_report(
                by_steam=steam_id,
                by_name=name,
                target_nick=target,
                target_steam=target_steam or "",
                reason=reason,
            )
        except Exception as exc:
            _admins_log(f"{key} automod-report-fail err={exc}")


def _automod_online_nicks(key: str) -> list[str]:
    worker = WORKERS.get(key)
    if not worker or not worker._roster_cache:
        return []
    try:
        blob = str((worker._roster_cache[1] or {}).get("players") or "")
        players = _pb1_automod.parse_roster_blob(blob) if _pb1_automod else {}
        return [p.get("name") or "" for p in players.values() if p.get("name")]
    except Exception:
        return []


def handle_chat(key: str, body: str, worker: KeyWorker) -> None:
    raw = re.sub(r"\^[0-9]", "", (body or "").strip())
    # Официальный ТК от Squad — Глаз бога засчитывает даже если Wound/roster мимо
    tk_m = TEAMKILL_RE.match(raw)
    am_tk = _automod_for(key)
    if tk_m and am_tk is not None:
        killer_nick = (tk_m.group("killer") or "").strip()[:48]
        victim_nick = (tk_m.group("victim") or "").strip()[:48]
        if killer_nick and victim_nick:
            dedupe_key = f"tk|{key}|{killer_nick.lower()}|{victim_nick.lower()}"
            now = time.time()
            with _chat_lock:
                prev = _seen_chat.get(dedupe_key, 0.0)
                if now - prev < 3.0:
                    return
                _seen_chat[dedupe_key] = now
            killer_steam = _resolve_nick_steam(key, killer_nick)
            threading.Thread(
                target=am_tk.on_teamkill_message,
                kwargs={
                    "killer_nick": killer_nick,
                    "victim_nick": victim_nick,
                    "killer_steam": killer_steam,
                },
                daemon=True,
            ).start()
        return

    match = CHAT_RE.search(raw)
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
    channel_raw = match.group(1)

    # PB1 «Глаз бога»: токсик All/Team.
    # Раньше любой «!» выключал скан → «!vasserman xyecoc» проскакивал
    # (это не !r, а ор в чат). Сканим всё, кроме известных команд бота.
    am_chat = _automod_for(key)
    if (
        am_chat is not None
        and channel_raw in ("ChatAll", "ChatTeam")
        and not _is_known_bot_command(text)
        and plain not in ("+", "＋", "-", "−", "—", "–")
    ):
        sid = steam_id
        # Иногда в Chat-логе нет steam: — резолвим по нику, иначе токсик молча skip
        if not sid:
            sid = _resolve_nick_steam(key, name)
        nicks = _automod_online_nicks(key)
        threading.Thread(
            target=am_chat.on_chat,
            kwargs={
                "channel": channel_raw,
                "steam_id": sid,
                "name": name,
                "text": text,
                "online_nicks": nicks,
            },
            daemon=True,
        ).start()

    # Голосование !сдаться / !GG: только «+» / «-» в чат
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

    # Все команды — только с ведущим «!» (голоса +/− без «!» остаются).
    if not low.startswith("!"):
        return

    if low_head in ("!help",) or low == "!help":
        threading.Thread(
            target=maybe_reply_help,
            args=(key, steam_id, name, worker),
            daemon=True,
        ).start()
        return

    if low_head == "!roll" or low == "!roll":
        threading.Thread(
            target=maybe_reply_roll,
            args=(key, steam_id, name, worker),
            daemon=True,
        ).start()
        return

    if low_head == "!дудонька" or low == "!дудонька":
        threading.Thread(
            target=maybe_reply_dudka,
            args=(key, steam_id, name, worker),
            daemon=True,
        ).start()
        return

    if low_head == "!пиво" or low == "!пиво":
        threading.Thread(
            target=maybe_reply_pivo,
            args=(key, steam_id, name, worker),
            daemon=True,
        ).start()
        return

    if low_head == "!пить" or low == "!пить":
        threading.Thread(
            target=maybe_reply_pit,
            args=(key, steam_id, name, worker),
            daemon=True,
        ).start()
        return

    if low_head in GG_COMMAND_HEADS or low in GG_COMMAND_HEADS:
        _admins_log(f"{key} gg-cmd steam={steam_id} name={name!r} text={text!r}")
        threading.Thread(
            target=maybe_start_gg,
            args=(key, steam_id, name, worker),
            daemon=True,
        ).start()
        return

    if low_head in SKIP_COMMAND_HEADS or low in SKIP_COMMAND_HEADS:
        _admins_log(f"{key} skip-cmd steam={steam_id} name={name!r} text={text!r}")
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
    # Longer cache — ListPlayers on full PB1 blocks chat listen for many seconds.
    cache_ttl = 12.0
    if worker._roster_cache and time.time() - worker._roster_cache[0] < cache_ttl:
        cached = dict(worker._roster_cache[1])
        cached["cached"] = True
        return cached

    t0 = time.time()

    def _fetch() -> dict[str, Any]:
        # ListSquads обязателен: без него панелька рисует «пустые команды».
        # Короткие таймауты — очередь chat-bcast не должна голодать.
        players_text = source_rcon(key, "ListPlayers", timeout=5.0)
        squads_text = source_rcon(key, "ListSquads", timeout=5.0)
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
        data = worker.submit(P1, _fetch, timeout=10)
        ms = int((time.time() - t0) * 1000)
        data["ms"] = ms
        data["cached"] = False
        steams = data.get("steams") or []
        prev = worker._roster_cache
        # RCON иногда отдаёт пустой ListPlayers при живом сервере — не травим кэш.
        # Держим прошлый живой ростер до 5 мин (раньше было 60с — UI мигал пустотой).
        if (not steams) and prev and (time.time() - prev[0] < 300):
            prev_blob = str((prev[1] or {}).get("players") or "")
            prev_steams = re.findall(r"steam:\s*(7656\d{13})", prev_blob, re.I)
            if prev_steams:
                stale = dict(prev[1])
                stale["cached"] = True
                stale["stale"] = True
                stale["emptySkip"] = True
                stale["ms"] = ms
                _metric("roster_empty_skip", key=key, ms=ms)
                return stale
        worker._roster_cache = (time.time(), data)
        _metric("roster_ok", key=key, ms=ms)
        am_roster = _automod_for(key)
        if am_roster is not None and _pb1_automod is not None:
            try:
                blob = str(data.get("players") or "")
                squads_blob = str(data.get("squads") or "")
                players = _pb1_automod.parse_roster_blob(blob)
                threading.Thread(
                    target=am_roster.scan_roster,
                    args=(players, squads_blob),
                    name=f"{key.lower()}-roster-scan",
                    daemon=True,
                ).start()
            except Exception as exc:
                _admins_log(f"{key} nick-scan-fail err={exc}")
        return data
    except Exception as exc:
        _metric("roster_fail", key=key)
        # Prefer stale roster over empty — avoids stampede retries killing chat.
        if worker._roster_cache:
            stale = dict(worker._roster_cache[1])
            stale["cached"] = True
            stale["stale"] = True
            stale["error"] = str(exc)
            return stale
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


def _make_roster_lookup(server_key: str):
    """Roster lookup closed over a public server key (PB1/PB2)."""

    def roster_lookup(needle: str) -> dict[str, Any]:
        worker = WORKERS.get(server_key)
        blob = ""
        if worker and worker._roster_cache and isinstance(worker._roster_cache[1], dict):
            blob = str(worker._roster_cache[1].get("players") or "")
        if not blob and worker:
            try:
                blob = worker.submit(
                    P1, lambda: source_rcon(server_key, "ListPlayers"), timeout=8
                )
            except Exception:
                blob = ""
        players = _pb1_automod.parse_roster_blob(blob) if _pb1_automod else {}
        n = (needle or "").strip()
        if n in players:
            return players[n]
        am = _automod_for(server_key)
        nick_key = getattr(am, "_nick_key", None) if am else None
        want = nick_key(n) if callable(nick_key) else re.sub(
            r"[^a-zа-я0-9]+", "", re.sub(r"^\[[^\]]*\]\s*", "", n.lower())
        )
        low = n.lower()
        nick_eq = getattr(_pb1_automod, "nicks_equivalent", None) if _pb1_automod else None
        fuzzy: dict[str, Any] = {}
        for p in players.values():
            nm = (p.get("name") or "").lower()
            plain = re.sub(r"^\[[^\]]+\]\s*", "", nm).strip()
            plain_key = re.sub(r"[^a-zа-я0-9]+", "", plain)
            if (
                nm == low
                or plain_key == want
                or (want and want == plain_key)
                or (low and (low in nm or nm in low))
            ):
                return p
            if not fuzzy and nick_eq and nick_eq(low, plain or nm):
                fuzzy = p
        return fuzzy

    return roster_lookup


def _bind_pb1_automod() -> None:
    if _pb1_automod is None:
        _admins_log("automod: module missing — skip")
        return

    def rcon_run(key: str, cmd: str) -> str:
        worker = WORKERS.get(key)
        if not worker:
            return ""
        return worker.submit(P0, lambda: source_rcon(key, cmd), timeout=15)

    def announce(key: str, msg: str) -> None:
        enqueue_broadcast(key, msg, "automod")

    bound: list[str] = []
    for server_key in sorted(PUBLIC_AUTOMOD_KEYS):
        am = _automod_for(server_key)
        if am is None:
            _admins_log(f"automod: no instance for {server_key}")
            continue
        am.bind(
            roster=_make_roster_lookup(server_key),
            rcon=rcon_run,
            announce=announce,
            action_log=append_action,
        )
        am.start_log_tail()
        bound.append(server_key)
    _start_public_roster_scan_loop()
    _admins_log(
        "automod: Глаз бога bound+tail+roster-scan " +("+".join(bound) if bound else "none")
    )


_PUBLIC_ROSTER_SCAN_STARTED = False


def _start_public_roster_scan_loop() -> None:
    """Фон: ListPlayers+ListSquads каждые ~10с на PB1/PB2 — ТЕХ/ДРГ и ники."""
    global _PUBLIC_ROSTER_SCAN_STARTED
    if _PUBLIC_ROSTER_SCAN_STARTED or _pb1_automod is None:
        return
    _PUBLIC_ROSTER_SCAN_STARTED = True

    def _loop_for(server_key: str) -> None:
        while True:
            try:
                time.sleep(10)
                worker = WORKERS.get(server_key)
                am = _automod_for(server_key)
                if not worker or am is None:
                    continue

                def _fetch() -> tuple[str, str]:
                    return (
                        source_rcon(server_key, "ListPlayers", timeout=5.0),
                        source_rcon(server_key, "ListSquads", timeout=5.0),
                    )

                players_text, squads_text = worker.submit(P1, _fetch, timeout=14)
                players = _pb1_automod.parse_roster_blob(players_text or "")
                if players:
                    am.scan_roster(players, squads_text or "")
            except Exception as exc:
                _admins_log(f"{server_key.lower()}-roster-scan-loop err={exc}")

    for server_key in sorted(PUBLIC_AUTOMOD_KEYS):
        threading.Thread(
            target=_loop_for,
            args=(server_key,),
            name=f"{server_key.lower()}-roster-scan-loop",
            daemon=True,
        ).start()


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
    _ensure_bcast_worker()
    _bind_pb1_automod()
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
