#!/usr/bin/env python3
"""RCON TR1–TR5 through the game-host SSH the collector already uses.

Prints JSON to stdout. Passwords stay in Rcon.cfg on the game host.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path
from typing import Any

import paramiko

SQUAD_DS_APP_ID = "403240"
STEAM_BUILD_CACHE = Path("/tmp/bb-squad-steam-build.json")
STEAM_BUILD_TTL_SEC = 600

# TR5 offline — removed from panel/agent control surface
KEYS = ("TR1", "TR2", "TR3", "TR4", "PB1", "PB2")
AGENT_PORT = 18765
AGENT_REMOTE = "/home/squad/bb_panelka_agent.py"
AGENT_PID = "/tmp/bb_panelka_agent.pid"
# UI key → game-host folder
HOST_DIR = {"PB1": "TPUB1", "PB2": "TPUB2"}
MODS = {
    "FCL": "3569460354",
    "CSL": "3294562930",
    "LC": "3827744602",
    "SEC": "3661196801",
    # HotDrop Tournament Maps — HD_* / HotDrop_* layers
    # https://steamcommunity.com/sharedfiles/filedetails/?id=3686670558
    "HOTDROP": "3686670558",
    # Steam Workshop ModLoader — layer ModLoader_v1 for HitZone / stats init
    # https://steamcommunity.com/sharedfiles/filedetails/?id=3516838562
    "LOADER": "3516838562",
}
FACTIONS = {
    "WPMC": "ЧВК СТАРОЕ",
    "TLF": "Турция",
    "USMC": "Морская Пехота",
    "GFI": "Иран",
    "USA": "Америка",
    "RGF": "Россия",
    "CRF": "Новая канада",
    "VDV": "ВДВ",
    "CAF": "Канада",
    "MEI": "Талибы",
    "BAF": "Англия",
    "IMF": "Сербы",
    "ADF": "Австралия",
    "PLA": "Китай",
    "AFU": "Украина",
}
DECKS = (
    "AirAssault",
    "Armored",
    "LightInfantry",
    "Mechanized",
    "Motorized",
    "Support",
)
SKIP_VANILLA = (
    "JensensLobby",
    "Automation",
    "CoopTemplate",
    "Tutorial",
)
# Layer ids may include faction pairs: JensensRange_USA-PLA
LAYER_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]*$")
JENSEN_LAYER_RE = re.compile(r"^JensensRange_", re.I)
DEFAULT_LAYER_AFTER_RESTART = {
    "PB1": "SEED",  # any *_Seed_v* (prefer Sanxian_Seed_v1)
    "PB2": "OskilRiver_Seed_v1",  # Oskil-only rotation — don't fall back to Sanxian
    "TR1": "ModLoader_v1",
    "TR2": "ModLoader_v1",
    "TR3": "ModLoader_v1",
    "TR4": "ModLoader_v1",
}


def host_dir(key: str) -> str:
    return HOST_DIR.get(key, key)


REMOTE = r'''
import json, re, socket, struct, sys, base64, os, shutil, subprocess, time
from concurrent.futures import ThreadPoolExecutor
job = json.loads(base64.b64decode(sys.argv[1]).decode("utf-8"))
HOST={"PB1":"TPUB1","PB2":"TPUB2"}
UI_KEYS=("TR1","TR2","TR3","TR4","PB1","PB2")
_HEALTH_CACHE = {}
_CREATES_CACHE = {}
def host(key):
    return HOST.get(key, key)

def rcon(key, cmd, attempts=4):
    """Source RCON. Pauses chat listener via /tmp/bb_panelka_pause_<key> first."""
    import time as _time
    hk = host(key)
    cfg_path = f"/home/squad/servers/{hk}/SquadGame/ServerConfig/Rcon.cfg"
    text = open(cfg_path, encoding="utf-8", errors="replace").read()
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
    pause = f"/tmp/bb_panelka_pause_{key}"
    open(pause, "w").write(str(_time.time()))
    last_err = None
    try:
        _time.sleep(0.35)
        for attempt in range(max(1, attempts)):
            s = None
            try:
                s = socket.create_connection(("127.0.0.1", port), timeout=8)
                s.settimeout(8)

                def send(i, t, b):
                    p = struct.pack("<ii", i, t) + b.encode("utf-8") + b"\x00\x00"
                    s.sendall(struct.pack("<i", len(p)) + p)

                def recvall(n):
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
                parts = []
                s.settimeout(2.0)
                try:
                    while True:
                        i, t, b = recv()
                        if i == 2 and t == 0:
                            parts.append(b)
                            s.settimeout(0.15)
                            if len(parts) > 200:
                                break
                        elif i == -1:
                            raise RuntimeError("rcon rejected")
                except (socket.timeout, TimeoutError, RuntimeError):
                    if not parts:
                        raise
                return "".join(parts)
            except Exception as exc:
                last_err = exc
                _time.sleep(0.35 * (attempt + 1))
            finally:
                if s is not None:
                    try:
                        s.close()
                    except Exception:
                        pass
        raise RuntimeError(str(last_err) if last_err else "rcon failed")
    finally:
        try:
            os.remove(pause)
        except Exception:
            pass

def _chat_pids():
    """Real python chat-bot PIDs only (pgrep -f also matches the pgrep/bash line)."""
    real = []
    try:
        for ent in os.listdir("/proc"):
            if not ent.isdigit():
                continue
            try:
                raw = open(f"/proc/{ent}/cmdline", "rb").read()
            except Exception:
                continue
            if not raw:
                continue
            cmd = raw.replace(b"\x00", b" ").decode("utf-8", "replace")
            if "bb_panelka_chat.py" in cmd and "python" in cmd:
                real.append(int(ent))
    except Exception:
        return []
    return real

def ensure_chat_listener():
    """Exactly one chat listener. Never thrash-restart under parallel panel polls.
    If panelka agent is alive, do NOT start legacy chat bot (agent owns RCON+chat)."""
    import fcntl
    try:
        ap = open("/tmp/bb_panelka_agent.pid", encoding="utf-8").read().strip()
        if ap.isdigit() and os.path.isdir("/proc/%s" % ap):
            return
    except Exception:
        pass
    pid_path = "/tmp/bb_panelka_chat.pid"
    lock_path = "/tmp/bb_panelka_chat.lock"
    script = "/home/squad/bb_panelka_chat.py"
    if not os.path.isfile(script):
        return

    def _write_pid(pid):
        open(pid_path, "w", encoding="utf-8").write(str(pid))

    pids = _chat_pids()
    if len(pids) == 1:
        _write_pid(pids[0])
        return
    if len(pids) > 1:
        # Keep oldest, kill extras — do NOT restart (avoids spawn storms).
        keep = min(pids)
        for pid in pids:
            if pid == keep:
                continue
            try:
                os.kill(pid, 9)
            except Exception:
                pass
        _write_pid(keep)
        return

    # count == 0 — start under flock so parallel workers don't each spawn one
    try:
        lock_f = open(lock_path, "w")
    except Exception:
        return
    try:
        try:
            fcntl.flock(lock_f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            time.sleep(0.6)
            pids = _chat_pids()
            if pids:
                _write_pid(min(pids))
            return
        pids = _chat_pids()
        if pids:
            _write_pid(min(pids))
            return
        proc = subprocess.Popen(
            ["python3", script],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
        _write_pid(proc.pid)
        time.sleep(0.2)
    finally:
        try:
            fcntl.flock(lock_f, fcntl.LOCK_UN)
        except Exception:
            pass
        try:
            lock_f.close()
        except Exception:
            pass

def read_chat(key):
    import json, re
    # Do not ensure/restart chat bot on every 5s chat poll — that races with roster.
    spoken = []
    seen = set()
    path = "/home/squad/bb-panelka-chat.jsonl"
    if os.path.isfile(path):
        lines = open(path, encoding="utf-8", errors="replace").read().splitlines()[-500:]
        for line in lines:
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
            dedupe = (
                item["date"],
                item["clock"],
                item["channel"],
                item["name"],
                item["text"].lower(),
            )
            if dedupe in seen:
                continue
            seen.add(dedupe)
            spoken.append(item)
    log_path = f"/home/squad/servers/{host(key)}/SquadGame/Saved/Logs/SquadGame.log"
    casts = []
    try:
        with open(log_path, "rb") as handle:
            handle.seek(0, 2)
            handle.seek(max(0, handle.tell() - 1_000_000))
            blob = handle.read().decode("utf-8", "replace")
        cast_re = re.compile(r"Message broadcasted <(.*)> from RCON")
        clock_re = re.compile(r"\[(\d{4}\.\d{2}\.\d{2})-(\d{2})\.(\d{2})\.(\d{2})")
        for line in blob.splitlines():
            cast = cast_re.search(line)
            if not cast:
                continue
            clock_m = clock_re.search(line)
            clock = ""
            date = ""
            if clock_m:
                hour = (int(clock_m.group(2)) + 3) % 24
                clock = f"{hour:02d}:{clock_m.group(3)}:{clock_m.group(4)}"
                date = clock_m.group(1).replace(".", "-")
            casts.append({
                "clock": clock,
                "date": date,
                "channel": "всем",
                "name": "Админ",
                "text": cast.group(1).strip(),
            })
    except Exception:
        pass
    return (casts[-15:] + spoken[-60:])[-60:]

def _msk_stamp(line):
    import re
    clock_re = re.compile(r"\[(\d{4}\.\d{2}\.\d{2})-(\d{2})\.(\d{2})\.(\d{2})")
    clock_m = clock_re.search(line)
    if not clock_m:
        return "", ""
    hour = (int(clock_m.group(2)) + 3) % 24
    clock = f"{hour:02d}:{clock_m.group(3)}:{clock_m.group(4)}"
    date = clock_m.group(1).replace(".", "-")
    return date, clock

def read_squad_creates(key):
    """Latest squad create events from SquadGame.log for this round."""
    import os, re
    now = time.time()
    cached = _CREATES_CACHE.get(key)
    if cached and now - cached[0] < 10:
        return cached[1]
    rows = []
    log_path = f"/home/squad/servers/{host(key)}/SquadGame/Saved/Logs/SquadGame.log"
    if not os.path.isfile(log_path):
        return rows
    try:
        with open(log_path, "rb") as handle:
            handle.seek(0, 2)
            handle.seek(max(0, handle.tell() - 4_000_000))
            blob = handle.read().decode("utf-8", "replace")
    except Exception:
        return rows
    create_re = re.compile(
        r"LogSquad:\s*(?P<nick>.+?)\s*\(Online IDs:\s*EOS:\s*[0-9a-fA-F]+\s+steam:\s*(?P<steam>7656\d+)\)\s+"
        r"has created Squad\s+(?P<sid>\d+)\s+\(Squad Name:\s*(?P<sname>.*?)\)\s+on\s+(?P<faction>.+)$",
        re.I,
    )
    for line in blob.splitlines():
        m = create_re.search(line)
        if not m:
            continue
        date, clock = _msk_stamp(line)
        rows.append({
            "id": m.group("sid"),
            "name": (m.group("sname") or "").strip()[:64],
            "nick": (m.group("nick") or "").strip()[:48],
            "steamId": m.group("steam"),
            "faction": (m.group("faction") or "").strip()[:80],
            "clock": clock,
            "date": date,
        })
    rows = rows[-400:]
    _CREATES_CACHE[key] = (now, rows)
    return rows

def read_player_card(key, steam_id, name):
    import json, os, re
    want_name = (name or "").strip().lower()
    chat = []
    path = "/home/squad/bb-panelka-chat.jsonl"
    if os.path.isfile(path):
        lines = open(path, encoding="utf-8", errors="replace").read().splitlines()[-1200:]
        for line in lines:
            try:
                row = json.loads(line)
            except Exception:
                continue
            if row.get("key") != key:
                continue
            row_name = (row.get("name") or "").strip()
            if want_name and want_name not in row_name.lower() and row_name.lower() not in want_name:
                continue
            chat.append({
                "date": row.get("date") or "",
                "clock": row.get("clock") or "",
                "channel": row.get("channel") or "чат",
                "name": row_name[:48],
                "text": (row.get("text") or "")[:240],
            })
    chat = chat[-120:]

    teamkills = []
    blob = ""
    log_path = f"/home/squad/servers/{host(key)}/SquadGame/Saved/Logs/SquadGame.log"
    try:
        with open(log_path, "rb") as handle:
            handle.seek(0, 2)
            handle.seek(max(0, handle.tell() - 2_000_000))
            blob = handle.read().decode("utf-8", "replace")
        possess_re = re.compile(
            r"OnPossess\(\):\s*PC=(?P<nick>.+?)\s*\(Online IDs:.*?steam:\s*(?P<steam>7656\d+)\).*?"
            r"(?:Pawn=|Possessed\s+)(?P<pawn>BP_[A-Za-z0-9_]+)",
            re.I,
        )
        possess_alt = re.compile(
            r"steam:\s*(?P<steam>7656\d+)\).*?(?P<nick>[^\]]+?)\s+has possessed \((?P<pawn>BP_[^\)]+)\)",
            re.I,
        )
        die_re = re.compile(
            r"Die\(\):\s*Player:(?P<victim>.+?)\s+KillingDamage=[-\d.]+\s+from\s+(?P<causer>\S+)\s+"
            r"\(Online IDs:\s*EOS:\s*[0-9a-fA-F]+\s+steam:\s*(?P<vsteam>7656\d+)",
            re.I,
        )
        squad_re = re.compile(
            r"LogSquad:\s*(?P<nick>.+?)\s*\(Online IDs:\s*EOS:\s*[0-9a-fA-F]+\s+steam:\s*(?P<steam>7656\d+)\)\s+"
            r"has created Squad\s+\d+\s+\(Squad Name:.*?\)\s+on\s+(?P<faction>.+)$",
            re.I,
        )
        pawn_owner = {}
        steam_faction = {}
        steam_nick = {}
        for line in blob.splitlines():
            for rx in (possess_re, possess_alt):
                pm = rx.search(line)
                if pm:
                    pawn = pm.group("pawn").split()[0].rstrip(",;")
                    pawn_owner[pawn] = pm.group("steam")
                    steam_nick[pm.group("steam")] = (pm.group("nick") or "").strip()[:48]
            sm = squad_re.search(line)
            if sm:
                steam_faction[sm.group("steam")] = (sm.group("faction") or "").strip()
                steam_nick[sm.group("steam")] = (sm.group("nick") or "").strip()[:48]
            dm = die_re.search(line)
            if not dm:
                continue
            causer = dm.group("causer")
            killer_steam = pawn_owner.get(causer)
            if not killer_steam:
                base = causer.rsplit("_", 1)[0] if "_" in causer else causer
                for pawn, owner in pawn_owner.items():
                    if pawn.startswith(base) or causer.startswith(pawn.rsplit("_", 1)[0]):
                        killer_steam = owner
                        break
            if killer_steam != steam_id:
                continue
            victim_steam = dm.group("vsteam")
            if victim_steam == steam_id:
                continue
            kf = steam_faction.get(killer_steam)
            vf = steam_faction.get(victim_steam)
            if kf and vf and kf != vf:
                continue
            date, clock = _msk_stamp(line)
            victim_name = (dm.group("victim") or "").strip()[:48]
            teamkills.append({
                "date": date,
                "clock": clock,
                "victim": victim_name or steam_nick.get(victim_steam) or victim_steam,
                "victimSteamId": victim_steam,
            })
        teamkills = teamkills[-80:]
    except Exception:
        teamkills = []

    punishments = [
        row for row in read_punishments(key, steam_id, name, blob)
        if not _is_tk_auto_msg(row.get("reason") or "")
    ]
    # В чат карточки — системные строки «кто кого наказал», чтобы модеру было видно рядом с репликами
    kind_ru = {"kick": "кик", "ban": "бан", "warn": "админ-сообщение", "report": "репорт"}
    whom = (name or "").strip() or steam_id
    for row in punishments:
        kind = str(row.get("kind") or "")
        if kind not in ("kick", "ban", "warn"):
            continue
        label = kind_ru.get(kind, kind)
        reason = (row.get("reason") or "").strip()
        # убрать префикс [ник] из причины — ник уже в by
        reason = re.sub(r"^\[[^\]]{1,32}\]\s*", "", reason).strip() or reason
        dur = (row.get("duration") or "").strip()
        text = f"{label} → {whom}"
        if reason:
            text = f"{text}: {reason}"
        if dur:
            text = f"{text} · срок {dur}"
        chat.append({
            "date": row.get("date") or "",
            "clock": row.get("clock") or "",
            "channel": "наказание",
            "name": (row.get("by") or "панель")[:48],
            "text": text[:240],
        })
    chat = sorted(chat, key=lambda r: (r.get("date") or "", r.get("clock") or ""))[-120:]
    return {"ok": True, "chat": chat, "teamkills": teamkills, "punishments": punishments}

_PLAYER_IPS_PATH = "/home/squad/bb-player-ips.json"
# PostLogin: (IP: 1.2.3.4 | Online IDs: ... steam: 7656...)
_POSTLOGIN_IP_RE = re.compile(
    r"\(IP:\s*(?P<ip>\d{1,3}(?:\.\d{1,3}){3})\s*\|[^)]*steam:\s*(?P<steam>7656\d{13})\)",
    re.I,
)


def _load_player_ips_map():
    try:
        raw = open(_PLAYER_IPS_PATH, encoding="utf-8").read()
        data = json.loads(raw)
        ips = data.get("ips") if isinstance(data, dict) else data
        return ips if isinstance(ips, dict) else {}
    except Exception:
        return {}


def _save_player_ips_map(ips):
    try:
        payload = {
            "updatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "count": len(ips),
            "ips": ips,
        }
        tmp = _PLAYER_IPS_PATH + ".tmp"
        open(tmp, "w", encoding="utf-8").write(json.dumps(payload, ensure_ascii=False))
        os.replace(tmp, _PLAYER_IPS_PATH)
    except Exception:
        pass


def rebuild_player_ips_map(max_bytes=40_000_000):
    """Scan PB1/PB2 (TPUB1/TPUB2) PostLogin lines → steam→ip map (admin geo)."""
    ips = _load_player_ips_map()
    scanned = 0
    for hk in ("TPUB1", "TPUB2", "PB1", "PB2"):
        log_path = f"/home/squad/servers/{hk}/SquadGame/Saved/Logs/SquadGame.log"
        try:
            with open(log_path, "rb") as handle:
                handle.seek(0, 2)
                size = handle.tell()
                handle.seek(max(0, size - max_bytes))
                blob = handle.read().decode("utf-8", "replace")
                scanned += len(blob)
        except Exception:
            continue
        for hit in _POSTLOGIN_IP_RE.finditer(blob):
            ips[hit.group("steam")] = hit.group("ip")
    _save_player_ips_map(ips)
    return {"ok": True, "count": len(ips), "scannedBytes": scanned, "ips": ips}


def player_ip(steam_id):
    """Best-effort last IP for Steam from PB1/PB2 SquadGame.log (admin geo)."""
    if not re.fullmatch(r"7656\d{13}", steam_id or ""):
        return {"ok": False, "error": "bad steam"}
    ips = _load_player_ips_map()
    found = str(ips.get(steam_id) or "").strip()
    if found:
        return {"ok": True, "ip": found, "steamId": steam_id, "source": "map"}
    # Live scan last 32MB (4MB was too small — missed most players)
    ip_paren = re.compile(
        r"\(IP:\s*(?P<ip>\d{1,3}(?:\.\d{1,3}){3})\s*\|[^)]*steam:\s*"
        + re.escape(steam_id)
        + r"\)",
        re.I,
    )
    for hk in ("TPUB1", "TPUB2", "PB1", "PB2"):
        log_path = f"/home/squad/servers/{hk}/SquadGame/Saved/Logs/SquadGame.log"
        try:
            with open(log_path, "rb") as handle:
                handle.seek(0, 2)
                handle.seek(max(0, handle.tell() - 32_000_000))
                blob = handle.read().decode("utf-8", "replace")
        except Exception:
            continue
        # Prefer last occurrence
        hits = list(ip_paren.finditer(blob))
        if hits:
            found = hits[-1].group("ip")
            break
    if found:
        ips[steam_id] = found
        _save_player_ips_map(ips)
        return {"ok": True, "ip": found, "steamId": steam_id, "source": "log"}
    return {"ok": True, "ip": "", "steamId": steam_id, "source": "none"}

def _is_tk_auto_msg(reason):
    low = (reason or "").lower()
    return (
        "убил свой" in low
        or "teamkill" in low
        or "team kill" in low
        or "тимкил" in low
    )

def _nick_key(raw):
    text = (raw or "").strip().lower()
    text = re.sub(r"\[[^\]]*\]", " ", text)
    text = re.sub(r"[〔〕【】]", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text

def _name_hit(want, candidate):
    a = _nick_key(want)
    b = _nick_key(candidate)
    if not a or not b:
        return False
    return a in b or b in a

def append_action_log(row):
    path = "/home/squad/bb-panelka-actions.jsonl"
    try:
        with open(path, "a", encoding="utf-8") as handle:
            handle.write(json.dumps(row, ensure_ascii=False) + "\n")
        if os.path.getsize(path) > 2_000_000:
            kept = open(path, encoding="utf-8", errors="replace").read().splitlines()[-800:]
            open(path, "w", encoding="utf-8").write("\n".join(kept) + ("\n" if kept else ""))
    except Exception:
        pass

def read_staff_actions_log(limit=400):
    """Все действия админов/модов с панели серверов (кик/бан/варн/команда/отряд)."""
    path = "/home/squad/bb-panelka-actions.jsonl"
    rows = []
    if not os.path.isfile(path):
        return {"ok": True, "entries": []}
    for line in open(path, encoding="utf-8", errors="replace").read().splitlines()[-2500:]:
        try:
            row = json.loads(line)
        except Exception:
            continue
        kind = str(row.get("kind") or "")
        if kind not in ("kick", "ban", "warn", "team", "unsquad", "report", "disband", "rename", "camera"):
            continue
        reason = (row.get("reason") or "").strip()
        reason = re.sub(r"^\[[^\]]{1,32}\]\s*", "", reason).strip() or reason
        rows.append({
            "id": f"{row.get('date')}-{row.get('clock')}-{row.get('steamId')}-{kind}-{len(rows)}",
            "kind": kind,
            "date": row.get("date") or "",
            "clock": row.get("clock") or "",
            "key": row.get("key") or "",
            "steamId": str(row.get("steamId") or ""),
            "name": (row.get("name") or "")[:48],
            "reason": reason[:200],
            "duration": row.get("duration") or "",
            "byNick": (row.get("byNick") or row.get("by") or "панель")[:48],
            "bySteamId": str(row.get("bySteamId") or ""),
        })
    rows.reverse()
    return {"ok": True, "entries": rows[: max(20, min(800, int(limit) or 400))]}


def read_automod_log(limit=500):
    """Лог «Глаз бога»: kick/ban + улики + tk_hit из bb-automod.jsonl (+ actions source=automod)."""
    lim = max(20, min(1000, int(limit) or 500))
    rows = []
    seen = set()

    def _push(entry):
        key = (
            entry.get("date"),
            entry.get("clock"),
            entry.get("steamId"),
            entry.get("event"),
            entry.get("action"),
            entry.get("evidence"),
            entry.get("reason"),
        )
        if key in seen:
            return
        seen.add(key)
        entry["id"] = (
            f"{entry.get('date')}-{entry.get('clock')}-"
            f"{entry.get('steamId')}-{entry.get('event')}-{len(rows)}"
        )
        rows.append(entry)

    path = "/home/squad/bb-automod.jsonl"
    if os.path.isfile(path):
        for line in open(path, encoding="utf-8", errors="replace").read().splitlines()[-3000:]:
            try:
                row = json.loads(line)
            except Exception:
                continue
            event = str(row.get("event") or "")
            at = str(row.get("at") or "")
            date = str(row.get("date") or "")
            clock = str(row.get("clock") or "")
            if (not date or not clock) and at:
                # 2026-12-08T06:52:51.123+03:00 → date/clock MSK-ish
                m = re.match(
                    r"(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}:\d{2})", at
                )
                if m:
                    date = date or m.group(1)
                    clock = clock or m.group(2)
            if event == "punish":
                action = str(row.get("kind") or "kick")
                _push(
                    {
                        "event": "punish",
                        "action": action,
                        "date": date,
                        "clock": clock,
                        "key": row.get("key") or "PB1",
                        "steamId": str(row.get("steamId") or ""),
                        "name": (row.get("name") or "")[:48],
                        "reason": (row.get("reason") or "")[:240],
                        "rule": (row.get("rule") or "")[:80],
                        "evidence": (row.get("evidence") or "")[:400],
                        "duration": row.get("duration") or "",
                        "ladderStep": row.get("ladderStep"),
                        "byNick": (row.get("byNick") or "Глаз бога")[:48],
                    }
                )
            elif event == "tk_hit":
                summary = str(row.get("summary") or "").strip()
                count = row.get("count")
                need = row.get("need") or 3
                burst_c = row.get("burstCount")
                burst_n = row.get("burstNeed") or 2
                if count is not None:
                    reason = f"ТК-улика {int(count)}/{int(need)}"
                    if burst_c is not None:
                        reason += f" · быстрые {int(burst_c)}/{int(burst_n)}"
                else:
                    reason = "ТК-улика"
                if not summary:
                    victim = row.get("victim") or "—"
                    weapon = (
                        row.get("weaponHuman")
                        or row.get("weapon")
                        or "—"
                    )
                    team = row.get("team") or "—"
                    squad = row.get("squad") or ""
                    where = f"отряд «{squad}»" if squad else f"команда {team}"
                    when = clock or "—"
                    summary = (
                        f"Когда: {when} МСК\n"
                        f"Кто бил: {(row.get('name') or '—')}\n"
                        f"Кого нокнул: {victim}\n"
                        f"Где: {where}\n"
                        f"Оружие: {weapon}"
                    )
                _push(
                    {
                        "event": "tk_hit",
                        "action": "tk_hit",
                        "date": date,
                        "clock": clock,
                        "key": row.get("key") or "PB1",
                        "steamId": str(row.get("steamId") or ""),
                        "name": (row.get("name") or "")[:48],
                        "reason": reason[:120],
                        "rule": "§4 ТК",
                        "evidence": summary[:500],
                        "duration": "",
                        "ladderStep": None,
                        "byNick": "Глаз бога",
                    }
                )
            elif event == "punish_fail":
                _push(
                    {
                        "event": "punish_fail",
                        "action": "error",
                        "date": date,
                        "clock": clock,
                        "key": row.get("key") or "PB1",
                        "steamId": str(row.get("steamId") or ""),
                        "name": (row.get("name") or "")[:48],
                        "reason": (row.get("kind") or "punish")[:80],
                        "rule": "",
                        "evidence": (row.get("error") or "")[:400],
                        "duration": "",
                        "ladderStep": None,
                        "byNick": "Глаз бога",
                    }
                )

    # Fallback / merge: actions written by automod into staff actions file
    act = "/home/squad/bb-panelka-actions.jsonl"
    if os.path.isfile(act):
        for line in open(act, encoding="utf-8", errors="replace").read().splitlines()[-2000:]:
            try:
                row = json.loads(line)
            except Exception:
                continue
            if str(row.get("source") or "") != "automod":
                continue
            kind = str(row.get("kind") or "")
            if kind not in ("kick", "ban", "warn"):
                continue
            _push(
                {
                    "event": "punish",
                    "action": kind,
                    "date": row.get("date") or "",
                    "clock": row.get("clock") or "",
                    "key": row.get("key") or "PB1",
                    "steamId": str(row.get("steamId") or ""),
                    "name": (row.get("name") or "")[:48],
                    "reason": (row.get("reason") or "")[:240],
                    "rule": (row.get("rule") or "")[:80],
                    "evidence": (row.get("evidence") or "")[:400],
                    "duration": row.get("duration") or "",
                    "ladderStep": row.get("ladderStep"),
                    "byNick": (row.get("byNick") or "Глаз бога")[:48],
                }
            )

    rows.sort(
        key=lambda r: (r.get("date") or "", r.get("clock") or ""),
        reverse=True,
    )
    return {"ok": True, "entries": rows[:lim]}

def read_punishments(key, steam_id, name, log_blob=""):
    rows = []
    # 1) panelka own log — has who punished
    act_path = "/home/squad/bb-panelka-actions.jsonl"
    if os.path.isfile(act_path):
        for line in open(act_path, encoding="utf-8", errors="replace").read().splitlines()[-1500:]:
            try:
                row = json.loads(line)
            except Exception:
                continue
            if row.get("key") != key:
                continue
            if str(row.get("steamId") or "") != steam_id and not _name_hit(name, row.get("name") or ""):
                continue
            kind = str(row.get("kind") or "")
            if kind not in ("kick", "ban", "warn", "report", "team", "unsquad", "camera"):
                continue
            reason = (row.get("reason") or "").strip()
            if kind in ("kick", "ban") and not reason:
                reason = "причина не указана"
            if kind == "camera" and not reason:
                reason = "выдана камера"
            rows.append({
                "kind": kind,
                "date": row.get("date") or "",
                "clock": row.get("clock") or "",
                "reason": reason[:200],
                "duration": row.get("duration") or "",
                "by": (row.get("byNick") or row.get("by") or "панель")[:48],
                "source": "panelka",
            })

    # 2) player reports from chat (!r / !report) mentioning this nick
    chat_path = "/home/squad/bb-panelka-chat.jsonl"
    if os.path.isfile(chat_path):
        for line in open(chat_path, encoding="utf-8", errors="replace").read().splitlines()[-2000:]:
            try:
                row = json.loads(line)
            except Exception:
                continue
            if row.get("key") != key:
                continue
            text = (row.get("text") or "").strip()
            low = text.lower()
            if not (low.startswith("!r ") or low.startswith("!report ")):
                continue
            body = text.split(" ", 1)[1] if " " in text else ""
            if not _name_hit(name, body) and not _name_hit(name, text):
                continue
            rows.append({
                "kind": "report",
                "date": row.get("date") or "",
                "clock": row.get("clock") or "",
                "reason": body[:200] or text[:200],
                "duration": "",
                "by": (row.get("name") or "игрок")[:48],
                "source": "chat",
            })

    # 3) SquadGame.log kicks / warns / bans for this steam or nick
    if not log_blob:
        log_path = f"/home/squad/servers/{host(key)}/SquadGame/Saved/Logs/SquadGame.log"
        try:
            with open(log_path, "rb") as handle:
                handle.seek(0, 2)
                handle.seek(max(0, handle.tell() - 5_000_000))
                log_blob = handle.read().decode("utf-8", "replace")
        except Exception:
            log_blob = ""
    kick_re = re.compile(
        r"Kicking player:\s*(?P<nick>.+?)\s*;\s*Reason\s*=\s*Kicked from the server:\s*(?P<reason>.*)$",
        re.I,
    )
    kick_id_re = re.compile(
        r"Kicked player\s+\d+\.\s*\[Online IDs=.*?steam:\s*(?P<steam>7656\d+)\].*?(?P<nick>.+?)\s+from RCON",
        re.I,
    )
    warn_re = re.compile(
        r"Remote admin has warned player\s+(?P<nick>.+?)\.\s*Message was\s+\"(?P<reason>.*)\"\s+from RCON",
        re.I,
    )
    ban_re = re.compile(
        r"(?:has banned|Banned player|ADMIN COMMAND:.*[Bb]an).*?(?:steam:\s*(?P<steam>7656\d+))?.*?(?P<nick>.+?)(?:\s+from RCON|$)",
        re.I,
    )
    lines = log_blob.splitlines()
    for i, line in enumerate(lines):
        date, clock = _msk_stamp(line)
        km = kick_re.search(line)
        if km:
            nick = km.group("nick").strip()
            steam = ""
            if i + 1 < len(lines):
                im = kick_id_re.search(lines[i + 1])
                if im:
                    steam = im.group("steam")
                    nick = im.group("nick").strip() or nick
            if steam == steam_id or _name_hit(name, nick):
                reason = (km.group("reason") or "").strip()[:200]
                by = "бот/RCON"
                m_by = re.search(r"\[([^\]]{2,32})\]", reason)
                if m_by and m_by.group(1).upper() not in ("БАН", "АДМИН", "КИК", "BAN", "ADMIN", "KICK"):
                    by = m_by.group(1)[:48]
                elif "[АДМИН]" in reason or "[ADMIN]" in reason.upper():
                    by = "админ (сайт/бот)"
                rows.append({
                    "kind": "ban" if ("[БАН]" in reason or "[BAN]" in reason.upper() or "Banned" in reason) else "kick",
                    "date": date,
                    "clock": clock,
                    "reason": reason,
                    "duration": "",
                    "by": by,
                    "source": "log",
                })
            continue
        wm = warn_re.search(line)
        if wm and _name_hit(name, wm.group("nick")):
            reason = (wm.group("reason") or "").strip()[:200]
            # авто-варны про тимкил — не в историю наказаний (они во вкладке Тимкилы)
            if _is_tk_auto_msg(reason):
                continue
            by = "бот/RCON"
            m_by = re.search(r"^\[([^\]]{2,32})\]\s*", reason)
            if m_by:
                by = m_by.group(1)[:48]
                reason = reason[m_by.end():].strip() or reason
            rows.append({
                "kind": "warn",
                "date": date,
                "clock": clock,
                "reason": reason,
                "duration": "",
                "by": by,
                "source": "log",
            })
            continue
        if "Banned" in line or "has banned" in line.lower():
            bm = ban_re.search(line)
            if not bm:
                continue
            steam = bm.groupdict().get("steam") or ""
            nick = (bm.groupdict().get("nick") or "").strip()
            if steam == steam_id or _name_hit(name, nick):
                rows.append({
                    "kind": "ban",
                    "date": date,
                    "clock": clock,
                    "reason": line.strip()[-180:],
                    "duration": "",
                    "by": "бот/RCON",
                    "source": "log",
                })

    # de-dupe roughly by kind+clock+reason
    seen = set()
    out = []
    for row in sorted(rows, key=lambda r: (r.get("date") or "", r.get("clock") or "")):
        mark = (row.get("kind"), row.get("date"), row.get("clock"), (row.get("reason") or "")[:40])
        if mark in seen:
            continue
        seen.add(mark)
        out.append(row)
    return out[-120:]

def process_uptime_sec(pid):
    """Секунды с старта процесса (рестарт SquadGameServer)."""
    try:
        with open(f"/proc/{pid}/stat", encoding="utf-8", errors="replace") as f:
            st = f.read()
        rparen = st.rfind(")")
        fields = st[rparen + 2 :].split()
        startticks = int(fields[19])
        with open("/proc/uptime", encoding="utf-8") as f:
            uptime_sys = float(f.read().split()[0])
        clk = os.sysconf("SC_CLK_TCK")
        return max(0, int(uptime_sys - (startticks / float(clk))))
    except Exception:
        return None

def round_info_from_log(key):
    """Seconds since Match→InProgress + last match state (from SquadGame.log)."""
    import calendar
    log_path = f"/home/squad/servers/{host(key)}/SquadGame/Saved/Logs/SquadGame.log"
    try:
        size = os.path.getsize(log_path)
    except OSError:
        return None, None
    start = max(0, size - 8_000_000)
    re_line = re.compile(
        r"\[(\d{4})\.(\d{2})\.(\d{2})-(\d{2})\.(\d{2})\.(\d{2}):(\d+)\].*"
        r"Match State Changed from (\w+) to (\w+)"
    )
    last_inprog_ts = None
    last_state = None
    try:
        with open(log_path, "rb") as f:
            if start:
                f.seek(start)
                f.readline()
            for raw in f:
                if b"Match State Changed" not in raw:
                    continue
                try:
                    line = raw.decode("utf-8", "replace")
                except Exception:
                    continue
                m = re_line.search(line)
                if not m:
                    continue
                y, mo, d, h, mi, s = (int(m.group(i)) for i in range(1, 7))
                ts = calendar.timegm((y, mo, d, h, mi, s, 0, 0, 0))
                to_state = m.group(9)
                last_state = to_state
                if to_state == "InProgress":
                    last_inprog_ts = ts
    except Exception:
        return None, None
    round_sec = None
    if last_state == "InProgress" and last_inprog_ts is not None:
        round_sec = max(0, int(time.time() - last_inprog_ts))
    return round_sec, last_state

def local_buildid(key):
    hk = host(key)
    path = f"/home/squad/servers/{hk}/steamapps/appmanifest_403240.acf"
    try:
        text = open(path, encoding="utf-8", errors="replace").read()
    except Exception:
        return ""
    m = re.search(r'"buildid"\s+"(\d+)"', text)
    return m.group(1) if m else ""

def server_row(key):
    info = rcon(key, "ShowServerInfo")
    current = rcon(key, "ShowCurrentMap")
    nxt = rcon(key, "ShowNextMap")
    uptime = None
    try:
        for pid in game_pids(host(key)):
            u = process_uptime_sec(pid)
            if u is None:
                continue
            if uptime is None or u > uptime:
                uptime = u
    except Exception:
        uptime = None
    round_sec, match_state = round_info_from_log(key)
    return {
        "key": key,
        "info": info,
        "current": current,
        "next": nxt,
        "uptimeSec": uptime,
        "roundSec": round_sec,
        "matchState": match_state,
        "buildId": local_buildid(key),
    }

def read_staff_map():
    path = "/home/squad/admins/Admins.cfg"
    out = {}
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

ADMINS_CFG = "/home/squad/admins/Admins.cfg"  # legacy alias → PB1 after split
ADMINS_PB1_CFG = "/home/squad/admins/Admins.PB1.cfg"
ADMINS_PB2_CFG = "/home/squad/admins/Admins.PB2.cfg"
BANS_CFG = "/home/squad/admins/Bans.cfg"
VIP_GROUP = "QueuePriority"
VIP_STORE = "/home/squad/admins/bb-vips.json"
# PB1/PB2 have separate Admins.cfg (symlinks). Scope = which file gets QueuePriority.
VIP_SCOPES = ("pb1", "pb2", "both")
VIP_SCOPE_KEYS = {
    "pb1": ("PB1",),
    "pb2": ("PB2",),
    "both": ("PB1", "PB2"),
}
VIP_LIVE_KEY = "PB1"  # legacy alias
_PUBLIC_ADMINS_SPLIT_DONE = False


def _norm_vip_scope(raw):
    s = str(raw or "pb1").strip().lower()
    if s in ("pb1", "1", "tpub1", "pub1", ""):
        return "pb1"
    if s in ("pb2", "2", "tpub2", "pub2"):
        return "pb2"
    if s in ("both", "all", "pb1+pb2", "pb1pb2"):
        return "both"
    return "pb1"


def ensure_public_admins_split():
    """TPUB1→Admins.PB1.cfg, TPUB2→Admins.PB2.cfg (idempotent)."""
    global _PUBLIC_ADMINS_SPLIT_DONE
    if _PUBLIC_ADMINS_SPLIT_DONE:
        return {"ok": True, "already": True}
    import os
    src = ADMINS_CFG
    if not os.path.isfile(src) and os.path.isfile(ADMINS_PB1_CFG):
        src = ADMINS_PB1_CFG
    if not os.path.isfile(src):
        return {"ok": False, "error": "нет Admins.cfg для split"}
    created = []
    for dst in (ADMINS_PB1_CFG, ADMINS_PB2_CFG):
        if not os.path.isfile(dst):
            with open(src, encoding="utf-8", errors="replace") as fh:
                body = fh.read()
            _atomic_write(dst, body if body.endswith("\n") else body + "\n")
            created.append(dst)
    # Retarget live server symlinks
    links = {
        "/home/squad/servers/TPUB1/SquadGame/ServerConfig/Admins.cfg": ADMINS_PB1_CFG,
        "/home/squad/servers/TPUB2/SquadGame/ServerConfig/Admins.cfg": ADMINS_PB2_CFG,
    }
    linked = []
    for link, target in links.items():
        try:
            parent = os.path.dirname(link)
            os.makedirs(parent, exist_ok=True)
            if os.path.islink(link) or os.path.isfile(link):
                os.remove(link)
            os.symlink(target, link)
            linked.append(link)
        except Exception as e:
            return {"ok": False, "error": "symlink %s: %s" % (link, e), "created": created}
    # Keep legacy ADMINS_CFG as PB1 content mirror for old tools
    try:
        if os.path.islink(ADMINS_CFG):
            os.remove(ADMINS_CFG)
        if not os.path.isfile(ADMINS_CFG):
            os.symlink(ADMINS_PB1_CFG, ADMINS_CFG)
        elif os.path.realpath(ADMINS_CFG) != os.path.realpath(ADMINS_PB1_CFG):
            # leave file; vip writers use PB1/PB2 explicitly
            pass
    except Exception:
        pass
    _PUBLIC_ADMINS_SPLIT_DONE = True
    return {"ok": True, "created": created, "linked": linked}


def _public_admins_paths():
    ensure_public_admins_split()
    return [ADMINS_PB1_CFG, ADMINS_PB2_CFG]


def _admins_paths_for_vip_scope(scope):
    ensure_public_admins_split()
    s = _norm_vip_scope(scope)
    if s == "pb1":
        return [ADMINS_PB1_CFG]
    if s == "pb2":
        return [ADMINS_PB2_CFG]
    return [ADMINS_PB1_CFG, ADMINS_PB2_CFG]


def _vip_scope_label(scope):
    s = _norm_vip_scope(scope)
    if s == "pb1":
        return "PB1"
    if s == "pb2":
        return "PB2"
    return "PB1+PB2"


def _vip_reload(scope="both"):
    """Push Admins.cfg into selected live public servers (no reconnect)."""
    keys = VIP_SCOPE_KEYS.get(_norm_vip_scope(scope), ("PB1", "PB2"))
    results = []
    for key in keys:
        try:
            text = rcon(key, "AdminReloadServerConfig", attempts=2)
            results.append({"ok": True, "key": key, "text": (text or "").strip()[:240]})
        except Exception as e:
            results.append({"ok": False, "key": key, "error": str(e)})
    ok_any = any(r.get("ok") for r in results)
    return {
        "ok": ok_any,
        "scope": _norm_vip_scope(scope),
        "keys": list(keys),
        "results": results,
        # legacy single-key shape for old callers
        "key": keys[0] if len(keys) == 1 else "PB1+PB2",
        "text": "; ".join(
            ("%s ok" % r["key"]) if r.get("ok") else ("%s fail" % r["key"])
            for r in results
        ),
    }


def _vip_reload_pb1():
    """Legacy: reload both publics (Admins.cfg is shared)."""
    return _vip_reload("both")


VIP_META_RE = re.compile(
    r"bb-vip\s+until=(?P<until>\S+)\s+by=(?P<by>[^\s]+)\s+granted=(?P<granted>\S+)"
    r"(?:\s+scope=(?P<scope>\S+))?",
    re.I,
)
BB_BAN_META_RE = re.compile(
    r"bb-ban\s+until=(?P<until>\S+)\s+dur=(?P<dur>\S+)\s+by=(?P<by>[^\s]+)"
    r"(?:\s+at=(?P<at>\S+))?",
    re.I,
)
BAN_LINE_RE = re.compile(
    r"Banned:(?P<id>[0-9a-fA-F]+):(?P<ttl>\d+)\s*(?://\s*(?P<comment>.*))?$",
    re.I,
)

def _atomic_write(path, text):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as handle:
        handle.write(text)
    os.replace(tmp, path)

def _vip_store_load():
    try:
        data = json.loads(open(VIP_STORE, encoding="utf-8").read())
        if isinstance(data, list):
            return data
    except Exception:
        pass
    return []

def _vip_store_save(rows):
    tmp = VIP_STORE + ".tmp"
    with open(tmp, "w", encoding="utf-8") as handle:
        handle.write(json.dumps(rows, ensure_ascii=False, indent=2))
    os.replace(tmp, VIP_STORE)

def _vip_line(steam_id, by_nick="", until="", granted="", note="", scope="pb1"):
    by = re.sub(r"\s+", "_", (by_nick or "staff").strip())[:32] or "staff"
    until_s = (until or "forever").strip()[:32]
    granted_s = (granted or time.strftime("%Y-%m-%dT%H:%M:%S")).strip()[:32]
    note_s = re.sub(r"\s+", " ", (note or "").strip())[:120]
    scope_s = _norm_vip_scope(scope)
    meta = " // bb-vip until=%s by=%s granted=%s scope=%s" % (
        until_s,
        by,
        granted_s,
        scope_s,
    )
    if note_s:
        meta = "%s | %s" % (meta, note_s)
    return "Admin=%s:%s%s" % (steam_id, VIP_GROUP, meta)

def _vip_admin_re(steam_id):
    return re.compile(
        r"Admin=%s\s*:\s*%s\b" % (re.escape(steam_id), VIP_GROUP),
        re.I,
    )

def _vip_read_lines(path):
    try:
        return open(path, encoding="utf-8", errors="replace").read().splitlines()
    except Exception:
        return []

def _vip_write_lines(path, lines, trailing_nl=True):
    body = "\n".join(lines)
    if trailing_nl and (not body.endswith("\n")):
        body = body + "\n"
    _atomic_write(path, body if body.endswith("\n") else body + "\n")

def _vip_remove_from_lines(lines, steam_id):
    rx = _vip_admin_re(steam_id)
    kept = []
    removed = 0
    for line in lines:
        if rx.match(line.strip()):
            removed += 1
            continue
        kept.append(line)
    return kept, removed

def _vip_upsert_in_lines(lines, steam_id, new_line):
    rx = _vip_admin_re(steam_id)
    out = []
    found = False
    for line in lines:
        if rx.match(line.strip()):
            out.append(new_line)
            found = True
        else:
            out.append(line)
    if found:
        return out, True
    insert_at = None
    last_group = 0
    for i, line in enumerate(out):
        s = line.strip()
        if s.startswith("Group="):
            last_group = i
        if re.match(r"Admin=7656\d+\s*:\s*" + VIP_GROUP + r"\b", s, re.I):
            insert_at = i + 1
    if insert_at is None:
        insert_at = last_group + 1
    out.insert(insert_at, new_line)
    return out, False

def _vip_apply_to_scope_files(steam_id, new_line, scope):
    """Write VIP into scope files; strip from public files outside scope."""
    ensure_public_admins_split()
    scope_s = _norm_vip_scope(scope)
    want = set(_admins_paths_for_vip_scope(scope_s))
    all_paths = _public_admins_paths()
    updated = False
    removed_extra = 0
    for path in all_paths:
        lines = _vip_read_lines(path)
        if path in want:
            lines2, was_update = _vip_upsert_in_lines(lines, steam_id, new_line)
            if lines2 != lines:
                _vip_write_lines(path, lines2)
            updated = updated or was_update or (lines2 != lines)
        else:
            lines2, rem = _vip_remove_from_lines(lines, steam_id)
            if rem:
                _vip_write_lines(path, lines2)
                removed_extra += rem
    return {"updated": updated, "removedExtra": removed_extra, "scope": scope_s}

def _vip_strip_from_all_public(steam_id):
    ensure_public_admins_split()
    removed = 0
    for path in _public_admins_paths():
        lines = _vip_read_lines(path)
        lines2, rem = _vip_remove_from_lines(lines, steam_id)
        if rem:
            _vip_write_lines(path, lines2)
            removed += rem
    return removed

def _vip_upsert_store(steam_id, by_nick="", until="", granted="", note="", scope="pb1"):
    rows = _vip_store_load()
    out = []
    found = False
    row = {
        "steamId": steam_id,
        "byNick": (by_nick or "staff").strip()[:48] or "staff",
        "until": (until or "forever").strip()[:32] or "forever",
        "grantedAt": (granted or time.strftime("%Y-%m-%dT%H:%M:%S")).strip()[:32],
        "note": re.sub(r"\s+", " ", (note or "").strip())[:120],
        "scope": _norm_vip_scope(scope),
    }
    for old in rows:
        if str(old.get("steamId") or "") == steam_id:
            out.append(row)
            found = True
        else:
            out.append(old)
    if not found:
        out.append(row)
    _vip_store_save(out)
    return row

def _vip_remove_store(steam_id):
    rows = _vip_store_load()
    kept = [r for r in rows if str(r.get("steamId") or "") != steam_id]
    _vip_store_save(kept)
    return len(rows) - len(kept)

def heal_bb_vips():
    """Sqstat bot rewrites Admins — re-append panelka VIPs into PB1/PB2 by scope."""
    ensure_public_admins_split()
    store = _vip_store_load()
    if not store:
        return {"ok": True, "healed": 0}
    healed = 0
    for row in store:
        sid = str(row.get("steamId") or "")
        if not re.fullmatch(r"7656\d{13}", sid):
            continue
        scope_s = _norm_vip_scope(row.get("scope") or "pb1")
        new_line = _vip_line(
            sid,
            str(row.get("byNick") or ""),
            str(row.get("until") or "forever"),
            str(row.get("grantedAt") or ""),
            str(row.get("note") or ""),
            scope_s,
        )
        want = set(_admins_paths_for_vip_scope(scope_s))
        for path in _public_admins_paths():
            lines = _vip_read_lines(path)
            if path in want:
                present = any(_vip_admin_re(sid).match(l.strip()) for l in lines)
                if present:
                    continue
                lines2, _ = _vip_upsert_in_lines(lines, sid, new_line)
                _vip_write_lines(path, lines2)
                healed += 1
            else:
                lines2, rem = _vip_remove_from_lines(lines, sid)
                if rem:
                    _vip_write_lines(path, lines2)
                    healed += rem
    if healed:
        reload = _vip_reload("both")
        return {"ok": True, "healed": healed, "reloaded": reload}
    return {"ok": True, "healed": 0}

def list_vips():
    heal_bb_vips()
    ensure_public_admins_split()
    store_by = {
        str(r.get("steamId") or ""): r for r in _vip_store_load() if r.get("steamId")
    }
    rows_by = {}
    for path in _public_admins_paths():
        for line in _vip_read_lines(path):
            raw = line.strip()
            if not raw.startswith("Admin=") or VIP_GROUP not in raw:
                continue
            m = re.match(r"Admin=(7656\d+)\s*:\s*" + VIP_GROUP + r"\b(.*)$", raw, re.I)
            if not m:
                continue
            steam = m.group(1)
            tail = (m.group(2) or "").strip()
            comment = ""
            if "//" in tail:
                comment = tail.split("//", 1)[1].strip()
            meta = VIP_META_RE.search(comment) if comment else None
            note = ""
            if "|" in comment:
                note = comment.split("|", 1)[1].strip()[:160]
            scope = "pb1"
            if meta and meta.groupdict().get("scope"):
                scope = _norm_vip_scope(meta.group("scope"))
            elif steam in store_by:
                scope = _norm_vip_scope(store_by[steam].get("scope"))
            if steam in store_by:
                scope = _norm_vip_scope(store_by[steam].get("scope") or scope)
            prev = rows_by.get(steam)
            if prev:
                continue
            rows_by[steam] = {
                "steamId": steam,
                "group": VIP_GROUP,
                "until": meta.group("until") if meta else "",
                "byNick": meta.group("by") if meta else "",
                "grantedAt": meta.group("granted") if meta else "",
                "scope": scope,
                "scopeLabel": _vip_scope_label(scope),
                "note": note,
                "comment": comment[:160],
                "line": raw[:220],
            }
    # Store-only rows (cfg missing until heal next tick)
    for sid, row in store_by.items():
        if sid in rows_by:
            continue
        if not re.fullmatch(r"7656\d{13}", sid):
            continue
        scope = _norm_vip_scope(row.get("scope") or "pb1")
        rows_by[sid] = {
            "steamId": sid,
            "group": VIP_GROUP,
            "until": str(row.get("until") or ""),
            "byNick": str(row.get("byNick") or ""),
            "grantedAt": str(row.get("grantedAt") or ""),
            "scope": scope,
            "scopeLabel": _vip_scope_label(scope),
            "note": str(row.get("note") or "")[:160],
            "comment": "",
            "line": "",
        }
    rows = list(rows_by.values())
    rows.sort(key=lambda r: r.get("grantedAt") or r["steamId"], reverse=True)
    return {"ok": True, "vips": rows, "count": len(rows)}

def vip_add(steam_id, by_nick="", until="", granted="", note="", scope="pb1"):
    if not re.fullmatch(r"7656\d{13}", steam_id or ""):
        return {"ok": False, "error": "bad steam"}
    ensure_public_admins_split()
    by = re.sub(r"\s+", "_", (by_nick or "staff").strip())[:32] or "staff"
    until_s = (until or "forever").strip()[:32]
    granted_s = (granted or time.strftime("%Y-%m-%dT%H:%M:%S")).strip()[:32]
    note_s = re.sub(r"\s+", " ", (note or "").strip())[:120]
    scope_s = _norm_vip_scope(scope)
    _vip_upsert_store(steam_id, by, until_s, granted_s, note_s, scope_s)
    new_line = _vip_line(steam_id, by, until_s, granted_s, note_s, scope_s)
    applied = _vip_apply_to_scope_files(steam_id, new_line, scope_s)
    # Reload both if we stripped the other pub, else only target scope
    reload_scope = "both" if applied.get("removedExtra") else scope_s
    reload = _vip_reload(reload_scope)
    reply = "випка обновлена" if applied.get("updated") else "випка выдана"
    where = _vip_scope_label(scope_s)
    if reload.get("ok"):
        reply += " — %s · config reload" % where
    else:
        reply += " — cfg записан, reload %s не прошёл (%s)" % (
            where,
            reload.get("text") or reload.get("error") or "timeout",
        )
    return {
        "ok": True,
        "reply": reply,
        "steamId": steam_id,
        "scope": scope_s,
        "updated": bool(applied.get("updated")),
        "reloaded": reload,
    }

def vip_remove(steam_id, scope=""):
    if not re.fullmatch(r"7656\d{13}", steam_id or ""):
        return {"ok": False, "error": "bad steam"}
    ensure_public_admins_split()
    store_scope = "pb1"
    for row in _vip_store_load():
        if str(row.get("steamId") or "") == steam_id:
            store_scope = _norm_vip_scope(row.get("scope"))
            break
    scope_s = _norm_vip_scope(scope) if str(scope or "").strip() else store_scope
    store_removed = _vip_remove_store(steam_id)
    removed = _vip_strip_from_all_public(steam_id)
    if not removed and not store_removed:
        return {"ok": False, "error": "випки нет в Admins.cfg"}
    reload = _vip_reload("both")
    reply = "випка снята"
    where = _vip_scope_label(scope_s)
    if reload.get("ok"):
        reply += " — %s · config reload" % where
    else:
        reply += " — cfg обновлён, reload %s не прошёл (%s)" % (
            where,
            reload.get("text") or reload.get("error") or "timeout",
        )
    return {
        "ok": True,
        "reply": reply,
        "steamId": steam_id,
        "scope": scope_s,
        "removed": removed or store_removed,
        "reloaded": reload,
    }

def migrate_vip_scopes(scope_map=None, default_scope="pb1"):
    """Rewrite store scopes + rebuild PB1/PB2 VIP lines. scope_map: {steamId: scope}."""
    ensure_public_admins_split()
    scope_map = scope_map or {}
    default_s = _norm_vip_scope(default_scope)
    rows = _vip_store_load()
    changed = 0
    out_rows = []
    both_ids = set()
    all_store_ids = set()
    for row in rows:
        sid = str(row.get("steamId") or "")
        if not re.fullmatch(r"7656\d{13}", sid):
            out_rows.append(row)
            continue
        if sid in scope_map:
            new_scope = _norm_vip_scope(scope_map[sid])
        else:
            new_scope = default_s
        old_scope = _norm_vip_scope(row.get("scope") or "both")
        row = dict(row)
        row["scope"] = new_scope
        if old_scope != new_scope:
            changed += 1
        out_rows.append(row)
        all_store_ids.add(sid)
        if new_scope == "both":
            both_ids.add(sid)
        new_line = _vip_line(
            sid,
            str(row.get("byNick") or ""),
            str(row.get("until") or "forever"),
            str(row.get("grantedAt") or ""),
            str(row.get("note") or ""),
            new_scope,
        )
        _vip_apply_to_scope_files(sid, new_line, new_scope)
    # Also honour scope_map ids not yet in store (BB/HIVE members with cfg-only VIP)
    for sid, raw_scope in scope_map.items():
        sid = str(sid or "")
        if not re.fullmatch(r"7656\d{13}", sid):
            continue
        if _norm_vip_scope(raw_scope) == "both":
            both_ids.add(sid)
    _vip_store_save(out_rows)
    # Ensure both-scope lines exist on PB2 (incl. cfg-only BB/HIVE), strip the rest
    pb1_vip = {}
    for line in _vip_read_lines(ADMINS_PB1_CFG):
        m = re.match(r"Admin=(7656\d+)\s*:\s*" + VIP_GROUP + r"\b", line.strip(), re.I)
        if m:
            pb1_vip[m.group(1)] = line
    stripped_pb2 = 0
    pb2_lines = _vip_read_lines(ADMINS_PB2_CFG)
    kept_pb2 = []
    present_pb2 = set()
    for line in pb2_lines:
        m = re.match(r"Admin=(7656\d+)\s*:\s*" + VIP_GROUP + r"\b", line.strip(), re.I)
        if m:
            sid = m.group(1)
            if sid not in both_ids:
                stripped_pb2 += 1
                continue
            present_pb2.add(sid)
        kept_pb2.append(line)
    added_pb2 = 0
    insert_at = None
    last_group = 0
    for i, line in enumerate(kept_pb2):
        s = line.strip()
        if s.startswith("Group="):
            last_group = i
        if re.match(r"Admin=7656\d+\s*:\s*" + VIP_GROUP + r"\b", s, re.I):
            insert_at = i + 1
    if insert_at is None:
        insert_at = last_group + 1
    for sid in sorted(both_ids):
        if sid in present_pb2:
            continue
        src = pb1_vip.get(sid)
        if not src:
            continue
        if "scope=pb1" in src:
            src = src.replace("scope=pb1", "scope=both")
        kept_pb2.insert(insert_at, src)
        insert_at += 1
        added_pb2 += 1
    if stripped_pb2 or added_pb2:
        _vip_write_lines(ADMINS_PB2_CFG, kept_pb2)
    reload = _vip_reload("both")
    return {
        "ok": True,
        "count": len(out_rows),
        "changed": changed,
        "both": len(both_ids),
        "strippedPb2": stripped_pb2,
        "addedPb2": added_pb2,
        "defaultScope": default_s,
        "reloaded": reload,
        "split": True,
    }

CAMERA_GROUP = "Cameraman"
CAMERA_STORE = "/home/squad/admins/bb-cameras.json"
CAMERA_STORE_TRAIN = "/home/squad/admins/bb-cameras-train.json"
CAMERA_SCOPES = ("train", "public")  # storage / Admins.cfg targets
CAMERA_GRANT_SCOPES = ("train", "public", "full")  # UI grant choices
TRAIN_CAMERA_KEYS = ("TR1", "TR2", "TR3", "TR4")
PUBLIC_CAMERA_KEYS = ("PB1", "PB2")
CAMERA_META_RE = re.compile(
    r"bb-camera\s+by=(?P<by>[^\s]+)\s+granted=(?P<granted>\S+)",
    re.I,
)

def _norm_camera_scope(raw):
    s = str(raw or "").strip().lower()
    if s in ("train", "tr", "training", "tren", "tr1"):
        return "train"
    if s in ("public", "pub", "pb", "pb1", "pb2"):
        return "public"
    if s in ("full", "all", "both", "ful", "фул", "полный"):
        return "full"
    return ""

def _expand_camera_scopes(scope):
    """Grant/remove targets: full → train+public, else single storage scope."""
    if scope == "full":
        return list(CAMERA_SCOPES)
    if scope in CAMERA_SCOPES:
        return [scope]
    return []

def _camera_store_path(scope):
    return CAMERA_STORE_TRAIN if scope == "train" else CAMERA_STORE

def _camera_admins_paths(scope):
    if scope == "train":
        return [
            "/home/squad/servers/%s/SquadGame/ServerConfig/Admins.cfg" % k
            for k in TRAIN_CAMERA_KEYS
        ]
    return list(_public_admins_paths())

def _camera_scope_keys(scope):
    if scope == "full":
        return list(TRAIN_CAMERA_KEYS) + list(PUBLIC_CAMERA_KEYS)
    return list(TRAIN_CAMERA_KEYS) if scope == "train" else list(PUBLIC_CAMERA_KEYS)

def _camera_where_label(scope):
    if scope == "full":
        return "фул (TR1–TR4 + PB1/PB2)"
    if scope == "train":
        return "тренировочные (TR1–TR4)"
    return "паблик (PB1, PB2)"

def _camera_store_load(scope="public"):
    path = _camera_store_path(scope)
    try:
        data = json.loads(open(path, encoding="utf-8").read())
        if isinstance(data, list):
            return data
    except Exception:
        pass
    return []

def _camera_store_save(rows, scope="public"):
    path = _camera_store_path(scope)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as handle:
        handle.write(json.dumps(rows, ensure_ascii=False, indent=2))
    os.replace(tmp, path)

def _camera_line(steam_id, by_nick="", granted="", note="", name="", scope="public"):
    by = re.sub(r"\s+", "_", (by_nick or "staff").strip())[:32] or "staff"
    granted_s = (granted or time.strftime("%Y-%m-%dT%H:%M:%S")).strip()[:32]
    note_s = re.sub(r"\s+", " ", (note or "").strip())[:120]
    name_s = re.sub(r"\s+", "_", (name or "").strip())[:40]
    scope_s = scope if scope in CAMERA_GRANT_SCOPES else "public"
    meta = " // bb-camera by=%s granted=%s scope=%s" % (by, granted_s, scope_s)
    if name_s:
        meta = "%s name=%s" % (meta, name_s)
    if note_s:
        meta = "%s | %s" % (meta, note_s)
    return "Admin=%s:%s%s" % (steam_id, CAMERA_GROUP, meta)

def _camera_upsert_store(steam_id, by_nick="", granted="", note="", name="", scope="public"):
    rows = _camera_store_load(scope)
    out = []
    found = False
    row = {
        "steamId": steam_id,
        "scope": scope,
        "byNick": (by_nick or "staff").strip()[:48] or "staff",
        "grantedAt": (granted or time.strftime("%Y-%m-%dT%H:%M:%S")).strip()[:32],
        "note": re.sub(r"\s+", " ", (note or "").strip())[:120],
        "name": (name or "").strip()[:48],
    }
    for old in rows:
        if str(old.get("steamId") or "") == steam_id:
            out.append(row)
            found = True
        else:
            out.append(old)
    if not found:
        out.append(row)
    _camera_store_save(out, scope)
    return row

def _camera_remove_store(steam_id, scope="public"):
    rows = _camera_store_load(scope)
    kept = [r for r in rows if str(r.get("steamId") or "") != steam_id]
    _camera_store_save(kept, scope)
    return len(rows) - len(kept)

def _heal_cameras_on_paths(store, paths, scope):
    healed = 0
    for path in paths:
        try:
            text = open(path, encoding="utf-8", errors="replace").read()
        except Exception:
            continue
        lines = text.splitlines()
        changed = 0
        for row in store:
            sid = str(row.get("steamId") or "")
            if not re.fullmatch(r"7656\d{13}", sid):
                continue
            present = False
            staff = False
            for line in lines:
                m = re.match(r"Admin=%s\s*:\s*(\w+)" % sid, line.strip(), re.I)
                if not m:
                    continue
                if m.group(1) == CAMERA_GROUP:
                    present = True
                elif m.group(1) in ("Admin", "Moderator"):
                    staff = True
            if present or staff:
                continue
            lines.append(_camera_line(
                sid,
                str(row.get("byNick") or ""),
                str(row.get("grantedAt") or ""),
                str(row.get("note") or ""),
                str(row.get("name") or ""),
                scope,
            ))
            changed += 1
        if changed:
            _atomic_write(path, "\n".join(lines) + "\n")
            healed += changed
    return healed

def heal_bb_cameras():
    """Re-append panelka cameras: public → shared Admins.cfg; train → TR1–TR5."""
    vip_heal = heal_bb_vips()
    public_store = _camera_store_load("public")
    train_store = _camera_store_load("train")
    healed_public = _heal_cameras_on_paths(
        public_store, _camera_admins_paths("public"), "public"
    ) if public_store else 0
    healed_train = _heal_cameras_on_paths(
        train_store, _camera_admins_paths("train"), "train"
    ) if train_store else 0
    return {
        "ok": True,
        "healed": healed_public + healed_train,
        "healedPublic": healed_public,
        "healedTrain": healed_train,
        "vipsHealed": vip_heal.get("healed", 0),
    }

def _parse_camera_cfg_rows(path, scope, store):
    rows = []
    try:
        lines = open(path, encoding="utf-8", errors="replace").read().splitlines()
    except Exception:
        return rows, set()
    seen = set()
    for line in lines:
        raw = line.strip()
        if not raw.startswith("Admin=") or CAMERA_GROUP not in raw:
            continue
        m = re.match(r"Admin=(7656\d+)\s*:\s*" + CAMERA_GROUP + r"\b(.*)$", raw, re.I)
        if not m:
            continue
        steam = m.group(1)
        seen.add(steam)
        tail = (m.group(2) or "").strip()
        comment = ""
        if "//" in tail:
            comment = tail.split("//", 1)[1].strip()
        meta = CAMERA_META_RE.search(comment) if comment else None
        note = ""
        if "|" in comment:
            note = comment.split("|", 1)[1].strip()[:160]
        st = store.get(steam) or {}
        name_m = re.search(r"\bname=([^\s|]+)", comment or "")
        scope_m = re.search(r"\bscope=(train|public|full)\b", comment or "", re.I)
        row_scope = (scope_m.group(1).lower() if scope_m else "") or scope
        rows.append({
            "steamId": steam,
            "scope": row_scope,
            "group": CAMERA_GROUP,
            "byNick": (meta.group("by") if meta else "") or str(st.get("byNick") or ""),
            "grantedAt": (meta.group("granted") if meta else "") or str(st.get("grantedAt") or ""),
            "note": note or str(st.get("note") or ""),
            "name": (name_m.group(1).replace("_", " ") if name_m else "") or str(st.get("name") or ""),
            "comment": comment[:160],
            "line": raw[:220],
            "panelka": bool(meta) or steam in store,
        })
    return rows, seen

def list_cameras():
    heal_bb_cameras()
    rows = []
    for scope in CAMERA_SCOPES:
        store_list = _camera_store_load(scope)
        store = {str(r.get("steamId") or ""): r for r in store_list}
        # public: shared cfg; train: TR1 is enough (copies stay in sync via grant/heal)
        path = _camera_admins_paths(scope)[0]
        cfg_rows, seen = _parse_camera_cfg_rows(path, scope, store)
        rows.extend(cfg_rows)
        for sid, st in store.items():
            if sid in seen or not re.fullmatch(r"7656\d{13}", sid):
                continue
            rows.append({
                "steamId": sid,
                "scope": scope,
                "group": CAMERA_GROUP,
                "byNick": str(st.get("byNick") or ""),
                "grantedAt": str(st.get("grantedAt") or ""),
                "note": str(st.get("note") or ""),
                "name": str(st.get("name") or ""),
                "comment": "",
                "line": "",
                "panelka": True,
            })
    # Collapse train+public (or explicit full) into one «фул» row per Steam
    merged = {}
    for row in rows:
        sid = str(row.get("steamId") or "")
        if not sid:
            continue
        sc = str(row.get("scope") or "public")
        if sc == "full":
            parts = {"train", "public"}
        elif sc in CAMERA_SCOPES:
            parts = {sc}
        else:
            parts = {"public"}
        cur = merged.get(sid)
        if not cur:
            merged[sid] = {"row": dict(row), "parts": set(parts)}
            continue
        cur["parts"].update(parts)
        # keep newest grantedAt / richer nick fields
        old = cur["row"]
        if (row.get("grantedAt") or "") > (old.get("grantedAt") or ""):
            old["grantedAt"] = row.get("grantedAt")
            if row.get("byNick"):
                old["byNick"] = row.get("byNick")
        if row.get("name") and not old.get("name"):
            old["name"] = row.get("name")
        if row.get("note") and not old.get("note"):
            old["note"] = row.get("note")
        if row.get("panelka"):
            old["panelka"] = True
    out = []
    for sid, pack in merged.items():
        row = pack["row"]
        parts = pack["parts"]
        if parts >= {"train", "public"} or "full" in parts:
            row["scope"] = "full"
        elif "train" in parts:
            row["scope"] = "train"
        else:
            row["scope"] = "public"
        out.append(row)
    out.sort(key=lambda r: (r.get("grantedAt") or "", r.get("steamId") or ""), reverse=True)
    return {"ok": True, "cameras": out, "count": len(out)}

def camera_has(steam_id):
    if not re.fullmatch(r"7656\d{13}", steam_id or ""):
        return {"ok": False, "error": "неверный Steam ID", "has": False}
    heal_bb_cameras()
    scopes = []
    staff = ""
    for scope in CAMERA_SCOPES:
        path = _camera_admins_paths(scope)[0]
        try:
            text = open(path, encoding="utf-8", errors="replace").read()
        except Exception as e:
            return {"ok": False, "error": str(e), "has": False}
        for line in text.splitlines():
            m = re.match(r"Admin=%s\s*:\s*(\w+)" % steam_id, line.strip(), re.I)
            if not m:
                continue
            group = m.group(1)
            if group == CAMERA_GROUP and scope not in scopes:
                scopes.append(scope)
            elif group in ("Admin", "Moderator") and not staff:
                staff = group
        if any(str(r.get("steamId") or "") == steam_id for r in _camera_store_load(scope)):
            if scope not in scopes:
                scopes.append(scope)
    has = bool(scopes) or bool(staff)
    return {
        "ok": True,
        "has": has,
        "scopes": scopes,
        "staff": staff,
        "steamId": steam_id,
        "canFly": has,
        "inStore": bool(scopes),
    }

def _camera_live_targets(steam_id, key="", scope=""):
    """Servers to push live freecam within scope (or explicit key)."""
    if key in UI_KEYS:
        if scope:
            allowed = set(_camera_scope_keys(scope))
            return [key] if key in allowed else []
        return [key]
    if scope in CAMERA_GRANT_SCOPES:
        pool = _camera_scope_keys(scope)
    else:
        pool = list(UI_KEYS)
    hits = []
    for k in pool:
        try:
            text = rcon(k, "ListPlayers", attempts=1)
        except Exception:
            continue
        if steam_id and steam_id in (text or ""):
            hits.append(k)
    return hits

def _camera_live_grant(steam_id, key="", scope=""):
    live_on = []
    for k in _camera_live_targets(steam_id, key, scope):
        try:
            rcon(k, "AdminAddCameraman %s" % steam_id, attempts=2)
            live_on.append(k)
        except Exception:
            pass
    return live_on

def _camera_reload_scope(scope):
    reloaded = []
    for k in _camera_scope_keys(scope):
        try:
            rcon(k, "AdminReloadServerConfig", attempts=1)
            reloaded.append(k)
        except Exception:
            pass
    return reloaded

def _camera_has_on_scope(steam_id, scope):
    path0 = _camera_admins_paths(scope)[0]
    try:
        text = open(path0, encoding="utf-8", errors="replace").read()
    except Exception:
        return False, ""
    already = False
    staff = ""
    for line in text.splitlines():
        m = re.match(r"Admin=%s\s*:\s*(\w+)" % steam_id, line.strip(), re.I)
        if not m:
            continue
        group = m.group(1)
        if group == CAMERA_GROUP:
            already = True
        elif group in ("Admin", "Moderator") and not staff:
            staff = group
    if any(str(r.get("steamId") or "") == steam_id for r in _camera_store_load(scope)):
        already = True
    return already, staff

def _camera_write_admins(steam_id, new_line, scope, already):
    """Write/update Cameraman line on all Admins.cfg for scope. Returns paths touched."""
    touched = []
    for path in _camera_admins_paths(scope):
        try:
            text = open(path, encoding="utf-8", errors="replace").read()
        except Exception:
            continue
        lines = text.splitlines()
        if already:
            out = []
            found = False
            for line in lines:
                if re.match(r"Admin=%s\s*:\s*%s\b" % (steam_id, CAMERA_GROUP), line.strip(), re.I):
                    out.append(new_line)
                    found = True
                else:
                    out.append(line)
            if not found:
                out.append(new_line)
            _atomic_write(path, "\n".join(out) + ("\n" if text.endswith("\n") else ""))
        else:
            insert_at = None
            last_group = 0
            for i, line in enumerate(lines):
                s = line.strip()
                if s.startswith("Group="):
                    last_group = i
                if re.match(r"Admin=7656\d+\s*:\s*" + CAMERA_GROUP + r"\b", s, re.I):
                    insert_at = i + 1
            if insert_at is None:
                insert_at = last_group + 1
            lines.insert(insert_at, new_line)
            _atomic_write(path, "\n".join(lines) + "\n")
        touched.append(path)
    return touched

def camera_add(steam_id, by_nick="", granted="", note="", key="", name="", scope=""):
    if not re.fullmatch(r"7656\d{13}", steam_id or ""):
        return {"ok": False, "error": "неверный Steam ID"}
    scope = _norm_camera_scope(scope) or "public"
    if scope not in CAMERA_GRANT_SCOPES:
        return {"ok": False, "error": "выбери: фул / тренировочные / паблик"}
    targets = _expand_camera_scopes(scope)
    # Staff (Admin/Moderator) already has freecam on that Admins.cfg — skip that
    # target, but still grant Cameraman on the other side for «фул».
    staff_scopes = []
    for sc in targets:
        _, st = _camera_has_on_scope(steam_id, sc)
        if st:
            staff_scopes.append((sc, st))
    if staff_scopes and len(staff_scopes) == len(targets):
        staff = staff_scopes[0][1]
        return {
            "ok": True,
            "reply": "у игрока уже есть права камеры (%s)" % staff,
            "steamId": steam_id,
            "scope": scope,
            "alreadyStaff": True,
        }
    skip_staff = {sc for sc, _ in staff_scopes}
    by = re.sub(r"\s+", "_", (by_nick or "staff").strip())[:32] or "staff"
    granted_s = (granted or time.strftime("%Y-%m-%dT%H:%M:%S")).strip()[:32]
    already_any = False
    wrote = 0
    for sc in targets:
        if sc in skip_staff:
            continue
        already, _ = _camera_has_on_scope(steam_id, sc)
        already_any = already_any or already
        # line meta: for full grant mark scope=full on both cfgs
        line_scope = "full" if scope == "full" else sc
        _camera_upsert_store(steam_id, by_nick or by, granted_s, note, name, sc)
        new_line = _camera_line(steam_id, by_nick or by, granted_s, note, name, line_scope)
        _camera_write_admins(steam_id, new_line, sc, already)
        wrote += 1
        path0 = _camera_admins_paths(sc)[0]
        try:
            check = open(path0, encoding="utf-8", errors="replace").read()
            if not re.search(r"Admin=%s\s*:\s*%s\b" % (steam_id, CAMERA_GROUP), check, re.I):
                heal_bb_cameras()
        except Exception:
            pass
        _camera_reload_scope(sc)
    if wrote < 1 and staff_scopes:
        staff = staff_scopes[0][1]
        return {
            "ok": True,
            "reply": "у игрока уже есть права камеры (%s)" % staff,
            "steamId": steam_id,
            "scope": scope,
            "alreadyStaff": True,
        }
    where = _camera_where_label(scope)
    reason = ("камера обновлена (%s)" if already_any else "выдана камера (%s)") % where
    append_action_log({
        "kind": "camera",
        "key": (key or "")[:8],
        "steamId": steam_id,
        "name": (name or "")[:48],
        "reason": reason,
        "byNick": (by_nick or by)[:48],
        "bySteamId": "",
        "date": time.strftime("%Y-%m-%d"),
        "clock": time.strftime("%H:%M:%S"),
    })
    live_on = _camera_live_grant(steam_id, key, scope)
    reply = (
        "камера обновлена на %s" % where
        if already_any
        else "камера выдана на %s" % where
    )
    if live_on:
        reply += " — freecam запушен на %s" % ",".join(live_on)
    else:
        reply += " — пусть перезайдёт для freecam"
    return {
        "ok": True,
        "reply": reply,
        "steamId": steam_id,
        "scope": scope,
        "updated": already_any,
        "live": bool(live_on),
        "liveOn": live_on,
    }

def camera_remove(steam_id, scope=""):
    if not re.fullmatch(r"7656\d{13}", steam_id or ""):
        return {"ok": False, "error": "неверный Steam ID"}
    scope = _norm_camera_scope(scope)
    if scope in CAMERA_GRANT_SCOPES:
        scopes = _expand_camera_scopes(scope)
    else:
        scopes = list(CAMERA_SCOPES)
    store_removed = 0
    removed = 0
    for sc in scopes:
        store_removed += _camera_remove_store(steam_id, sc)
        for path in _camera_admins_paths(sc):
            try:
                text = open(path, encoding="utf-8", errors="replace").read()
            except Exception:
                continue
            lines = text.splitlines()
            kept = []
            local = 0
            for line in lines:
                if re.match(r"Admin=%s\s*:\s*%s\b" % (steam_id, CAMERA_GROUP), line.strip(), re.I):
                    local += 1
                    continue
                kept.append(line)
            if local:
                _atomic_write(path, "\n".join(kept) + ("\n" if text.endswith("\n") else ""))
                removed += local
        _camera_reload_scope(sc)
    if not removed and not store_removed:
        return {"ok": False, "error": "камеры нет в Admins.cfg"}
    where = ""
    if scope == "train":
        where = " с тренировочных"
    elif scope == "public":
        where = " с паблика"
    elif scope == "full":
        where = " (фул)"
    return {
        "ok": True,
        "reply": "камера снята" + where,
        "steamId": steam_id,
        "scope": scope or "all",
        "removed": removed or store_removed,
    }

def list_bans():
    rows = []
    try:
        lines = open(BANS_CFG, encoding="utf-8", errors="replace").read().splitlines()
    except Exception as e:
        return {"ok": False, "error": str(e)}
    for idx, line in enumerate(lines):
        raw = line.strip()
        if not raw or raw.startswith("//"):
            continue
        m = BAN_LINE_RE.search(raw)
        if not m:
            continue
        pid = m.group("id")
        ttl = int(m.group("ttl") or 0)
        comment = (m.group("comment") or "").strip()
        meta = BB_BAN_META_RE.search(comment) if comment else None
        until = (meta.group("until") if meta else "").strip()
        dur = (meta.group("dur") if meta else "").strip()
        by = (meta.group("by") if meta else "").replace("_", " ").strip()
        banned_at = (meta.group("at") if meta and meta.group("at") else "").strip()
        # Squad native comment: //[Keech] reason  (not bb-ban meta)
        if not by:
            bm = re.match(r"\[([^\]]{1,48})\]\s*(.*)$", comment)
            if bm:
                tag = bm.group(1).strip()
                if not re.match(
                    r"^(навсегда|forever|perm|permanent|0|\d+\s*[mhd])$",
                    tag,
                    re.I,
                ):
                    by = tag
                    comment = (bm.group(2) or "").strip() or comment
        ends_at = ""
        forever = False
        # Squad often writes :0 even for timed bans — never treat ttl=0 alone as forever.
        if until == "forever" or re.search(r"навсегда|\bforever\b", comment, re.I):
            forever = True
        elif until:
            ends_at = until
        elif ttl > 1_000_000_000:
            ends_at = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(ttl))
        elif ttl > 0:
            ends_at = time.strftime(
                "%Y-%m-%dT%H:%M:%S",
                time.gmtime(time.time() + ttl),
            )
        rows.append({
            "id": pid,
            "steamId": pid if pid.startswith("7656") and len(pid) == 17 else "",
            "eosId": pid if len(pid) == 32 else "",
            "ttl": ttl,
            "forever": forever,
            "endsAt": ends_at,
            "duration": dur,
            "byNick": by,
            "bannedAt": banned_at,
            "comment": comment[:200],
            "lineNo": idx + 1,
            "line": raw[:260],
        })
    # Newest lines first (Squad appends); UI can still re-sort by bannedAt.
    rows.sort(key=lambda r: int(r.get("lineNo") or 0), reverse=True)
    return {"ok": True, "bans": rows, "count": len(rows)}

def _ban_ttl(until="", duration=""):
    """Unix end ts for timed ban, or 0 forever. ISO until treated as UTC."""
    import calendar
    u = (until or "").strip()
    d = (duration or "").strip().lower()
    if u == "forever" or d == "0":
        return 0
    if u and re.match(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}", u):
        try:
            return int(calendar.timegm(time.strptime(u[:19], "%Y-%m-%dT%H:%M:%S")))
        except Exception:
            pass
    m = re.fullmatch(r"(\d+)([mhd])", d, re.I)
    if m:
        n = int(m.group(1))
        unit = m.group(2).lower()
        sec = 60 if unit == "m" else 3600 if unit == "h" else 86400
        return int(time.time()) + n * sec
    return 0

def _ban_meta_line(until="", duration="", by_nick="", reason="", at=""):
    by = re.sub(r"\s+", "_", (by_nick or "staff").strip())[:32] or "staff"
    until_s = (until or "forever").strip()[:32]
    dur_s = (duration or "0").strip()[:16] or "0"
    at_s = (at or time.strftime("%Y-%m-%dT%H:%M:%S")).strip()[:32]
    why = re.sub(r"\s+", " ", (reason or "").strip())[:120]
    meta = "bb-ban until=%s dur=%s by=%s at=%s" % (until_s, dur_s, by, at_s)
    if why:
        meta = "%s | %s" % (meta, why)
    return meta

def ban_annotate(target_id, until="", duration="", by_nick="", reason="", at=""):
    """Append bb-ban meta into Bans.cfg comment so timed bans survive :0 ttl."""
    target = (target_id or "").strip()
    if not target or len(target) < 10:
        return {"ok": False, "error": "bad id"}
    try:
        text = open(BANS_CFG, encoding="utf-8", errors="replace").read()
    except Exception as e:
        return {"ok": False, "error": str(e)}
    lines = text.splitlines()
    meta = _ban_meta_line(until, duration, by_nick, reason, at)
    updated = []
    changed = 0
    for line in lines:
        raw = line.strip()
        m = BAN_LINE_RE.search(raw) if raw and not raw.startswith("//") else None
        if m and m.group("id") == target:
            ttl = m.group("ttl")
            updated.append("Banned:%s:%s // %s" % (target, ttl, meta))
            changed += 1
        else:
            updated.append(line)
    if not changed:
        return {"ok": False, "error": "бан не найден для аннотации"}
    _atomic_write(BANS_CFG, "\n".join(updated) + ("\n" if text.endswith("\n") else ""))
    return {"ok": True, "reply": "бан аннотирован", "id": target, "updated": changed}

def ban_ensure(target_id, until="", duration="", by_nick="", reason="", at=""):
    """Guarantee Steam/EOS id is in Bans.cfg (AdminBan often writes EOS-only or nothing)."""
    target = (target_id or "").strip()
    if not target or len(target) < 10:
        return {"ok": False, "error": "bad id"}
    try:
        text = open(BANS_CFG, encoding="utf-8", errors="replace").read()
    except Exception as e:
        return {"ok": False, "error": str(e)}
    lines = text.splitlines()
    meta = _ban_meta_line(until, duration, by_nick, reason, at)
    ttl = str(_ban_ttl(until, duration))
    updated = []
    found = 0
    for line in lines:
        raw = line.strip()
        m = BAN_LINE_RE.search(raw) if raw and not raw.startswith("//") else None
        if m and m.group("id") == target:
            updated.append("Banned:%s:%s // %s" % (target, ttl, meta))
            found += 1
        else:
            updated.append(line)
    created = False
    if not found:
        updated.append("Banned:%s:%s // %s" % (target, ttl, meta))
        created = True
    body = "\n".join(updated)
    if text.endswith("\n") or created:
        body += "\n"
    _atomic_write(BANS_CFG, body)
    reload = _vip_reload_pb1()
    return {
        "ok": True,
        "reply": "бан записан в cfg" if created else "бан обновлён в cfg",
        "id": target,
        "created": created,
        "updated": found,
        "ttl": int(ttl),
        "reload": reload,
    }

def ban_remove(target_id):
    target = (target_id or "").strip()
    if not target or len(target) < 10:
        return {"ok": False, "error": "bad id"}
    try:
        text = open(BANS_CFG, encoding="utf-8", errors="replace").read()
    except Exception as e:
        return {"ok": False, "error": str(e)}
    lines = text.splitlines()
    kept = []
    removed = []
    for line in lines:
        raw = line.strip()
        m = BAN_LINE_RE.search(raw) if raw and not raw.startswith("//") else None
        if m and m.group("id") == target:
            removed.append(raw[:200])
            continue
        kept.append(line)
    if not removed:
        return {"ok": False, "error": "бан не найден"}
    _atomic_write(BANS_CFG, "\n".join(kept) + ("\n" if text.endswith("\n") else ""))
    return {"ok": True, "reply": "бан снят", "id": target, "removed": removed}

def live_health_map(key, steam_ids):
    want = set(steam_ids or [])
    states = {sid: "alive" for sid in want}
    if not want:
        return states
    now = time.time()
    cached = _HEALTH_CACHE.get(key)
    if cached and now - cached[0] < 8:
        base = cached[1]
        return {sid: base.get(sid, "alive") for sid in want}
    log_path = f"/home/squad/servers/{host(key)}/SquadGame/Saved/Logs/SquadGame.log"
    try:
        with open(log_path, "rb") as handle:
            handle.seek(0, 2)
            handle.seek(max(0, handle.tell() - 1_800_000))
            blob = handle.read().decode("utf-8", "replace")
    except Exception:
        return states
    wound_re = re.compile(
        r"Wound\(\):\s*Player:(?P<nick>.+?)\s+KillingDamage=.*?steam:\s*(?P<steam>7656\d+)",
        re.I,
    )
    die_re = re.compile(
        r"Die\(\):\s*Player:(?P<nick>.+?)\s+KillingDamage=.*?steam:\s*(?P<steam>7656\d+)",
        re.I,
    )
    revive_re = re.compile(
        r"has revived\s+(?P<patient>.+?)\.",
        re.I,
    )
    possess_re = re.compile(
        r"OnPossess\(\):\s*PC=(?P<nick>.+?)\s*\(Online IDs:.*?steam:\s*(?P<steam>7656\d+)\)",
        re.I,
    )
    # nick -> steam for revive matching
    nick_steam = {}
    for line in blob.splitlines():
        wm = wound_re.search(line)
        if wm:
            steam = wm.group("steam")
            nick_steam[_nick_key(wm.group("nick"))] = steam
            if steam in want:
                states[steam] = "nok"
            continue
        dm = die_re.search(line)
        if dm:
            steam = dm.group("steam")
            nick_steam[_nick_key(dm.group("nick"))] = steam
            if steam in want:
                states[steam] = "dead"
            continue
        if "has revived" in line:
            rm = revive_re.search(line)
            if rm:
                patient = _nick_key(rm.group("patient"))
                steam = nick_steam.get(patient)
                if steam and steam in want:
                    states[steam] = "alive"
            continue
        pm = possess_re.search(line)
        if pm:
            steam = pm.group("steam")
            nick_steam[_nick_key(pm.group("nick"))] = steam
            if steam in want:
                states[steam] = "alive"
    _HEALTH_CACHE[key] = (now, dict(states))
    return states

def mods_root(key):
    return f"/home/squad/servers/{host(key)}/SquadGame/Plugins/Mods"

def mods_config_path(key):
    return f"/home/squad/servers/{host(key)}/SquadGame/ServerConfig/ModsConfig.cfg"

def read_mod_order(key):
    path = mods_config_path(key)
    if not os.path.isfile(path):
        return []
    text = open(path, encoding="utf-8", errors="replace").read()
    for line in text.splitlines():
        if line.strip().startswith("ModLoadOrder="):
            raw = line.split("=", 1)[1].strip()
            return [x.strip() for x in raw.split(",") if x.strip().isdigit()]
    return []

def write_mod_order(key, ids):
    path = mods_config_path(key)
    text = open(path, encoding="utf-8", errors="replace").read() if os.path.isfile(path) else ""
    line = "ModLoadOrder=" + ",".join(ids)
    if re.search(r"^ModLoadOrder=.*$", text, re.M):
        text = re.sub(r"^ModLoadOrder=.*$", line, text, count=1, flags=re.M)
    else:
        if text and not text.endswith("\n"):
            text += "\n"
        text += line + "\n"
    open(path, "w", encoding="utf-8").write(text)

def list_mods(key):
    root = mods_root(key)
    rows = []
    if not os.path.isdir(root):
        return {"ok": True, "mods": rows, "order": []}
    order = read_mod_order(key)
    for name in sorted(os.listdir(root)):
        if name == "CanadianArmedForces" or not name.isdigit():
            continue
        path = os.path.join(root, name)
        if not os.path.isdir(path):
            continue
        local_ts = int(os.path.getmtime(path))
        title = name
        local_updated = local_ts
        try:
            info = json.loads(open(os.path.join(path, "info.json"), encoding="utf-8").read())
            if isinstance(info, dict):
                title = str(info.get("title") or info.get("name") or title)
                if info.get("time_updated"):
                    local_updated = int(info["time_updated"])
        except Exception:
            pass
        if local_updated == local_ts:
            acf_updated = workshop_acf_time(key, name)
            if acf_updated:
                local_updated = acf_updated
        for fname in os.listdir(path):
            if fname.endswith(".mi"):
                try:
                    mi = open(os.path.join(path, fname), encoding="utf-8", errors="replace").read()
                    m = re.search(r"^Name=(.+)$", mi, re.M)
                    if m:
                        title = m.group(1).strip() or title
                except Exception:
                    pass
                break
        rows.append({
            "id": name,
            "title": title[:80],
            "localUpdated": local_updated,
            "dirMtime": local_ts,
            "inLoadOrder": name in order,
        })
    return {"ok": True, "mods": rows, "order": order}

def fix_linux_paks(mod_path):
    plugin_paths = []
    if os.path.isdir(os.path.join(mod_path, "Content", "Paks")):
        plugin_paths = [mod_path]
    else:
        for name in os.listdir(mod_path):
            p = os.path.join(mod_path, name)
            if os.path.isdir(p):
                plugin_paths.append(p)
    for plugin in plugin_paths:
        linux = os.path.join(plugin, "Content", "Paks", "LinuxServer")
        win = os.path.join(plugin, "Content", "Paks", "WindowsNoEditor")
        need = True
        if os.path.isdir(linux):
            size = 0
            for fn in os.listdir(linux):
                fp = os.path.join(linux, fn)
                if os.path.isfile(fp):
                    size += os.path.getsize(fp)
            need = size == 0
        if need and os.path.isdir(win):
            if os.path.isdir(linux):
                shutil.rmtree(linux, ignore_errors=True)
            os.rename(win, linux)

def mod_has_payload(path):
    if not os.path.isdir(path):
        return False
    for dirpath, _dirs, files in os.walk(path):
        for fn in files:
            if fn.endswith((".pak", ".ucas", ".utoc")):
                return True
    return False

def chown_squad(path):
    try:
        import pwd
        import grp
        uid = pwd.getpwnam("squad").pw_uid
        gid = grp.getgrnam("squad").gr_gid
    except Exception:
        return
    for dirpath, _dirs, files in os.walk(path):
        try:
            os.chown(dirpath, uid, gid)
        except OSError:
            pass
        for fn in files:
            try:
                os.chown(os.path.join(dirpath, fn), uid, gid)
            except OSError:
                pass

def workshop_acf_path(key):
    return f"/home/squad/servers/{host(key)}/steamapps/workshop/appworkshop_393380.acf"

def workshop_acf_time(key, mod_id):
    path = workshop_acf_path(key)
    if not os.path.isfile(path):
        return 0
    text = open(path, encoding="utf-8", errors="replace").read()
    match = re.search(r"\"%s\"\s*\{([^}]*)\}" % re.escape(str(mod_id)), text)
    if not match:
        return 0
    stamp = re.search(r"\"timeupdated\"\s*\"(\d+)\"", match.group(1))
    return int(stamp.group(1)) if stamp else 0

def drop_workshop_installs(key, ids):
    path = workshop_acf_path(key)
    if not ids or not os.path.isfile(path):
        return
    text = open(path, encoding="utf-8", errors="replace").read()
    start = text.find('"WorkshopItemsInstalled"')
    end = text.find('"WorkshopItemDetails"')
    if start < 0 or end < 0 or end < start:
        return
    block = text[start:end]
    for mid in ids:
        block = re.sub(
            r'\n\t\t"' + re.escape(str(mid)) + r'"\s*\{.*?\n\t\t\}',
            "",
            block,
            count=1,
            flags=re.S,
        )
    open(path, "w", encoding="utf-8").write(text[:start] + block + text[end:])
    try:
        import pwd
        import grp
        os.chown(path, pwd.getpwnam("squad").pw_uid, grp.getgrnam("squad").gr_gid)
    except Exception:
        pass

def repair_workshop_cache(key, reset=False):
    """Steam patches every installed workshop item. A missing cache file cancels the next mod update."""
    hk = host(key)
    content_root = f"/home/squad/servers/{hk}/steamapps/workshop/content/393380"
    acf = workshop_acf_path(key)
    installed = []
    if os.path.isfile(acf):
        text = open(acf, encoding="utf-8", errors="replace").read()
        start = text.find('"WorkshopItemsInstalled"')
        end = text.find('"WorkshopItemDetails"')
        if start >= 0 and end > start:
            installed = re.findall(r'\n\t\t"(\d{5,12})"\s*\{', text[start:end])
    drop = []
    if reset and os.path.isdir(content_root):
        for name in list(os.listdir(content_root)):
            if name.isdigit():
                shutil.rmtree(os.path.join(content_root, name), ignore_errors=True)
        drop = installed
    else:
        for mid in installed:
            if not mod_has_payload(os.path.join(content_root, mid)):
                drop.append(mid)
        if os.path.isdir(content_root):
            for name in list(os.listdir(content_root)):
                dst = os.path.join(content_root, name)
                if name.isdigit() and not mod_has_payload(dst):
                    shutil.rmtree(dst, ignore_errors=True)
    drop_workshop_installs(key, drop)

def install_mod(key, mod_id, meta):
    hk = host(key)
    server_path = f"/home/squad/servers/{hk}"
    steamcmd = f"/home/squad/steamcmd/{hk}/steamcmd.sh"
    if not os.path.isfile(steamcmd):
        steamcmd = "/home/squad/servers/steamcmd.sh"
    workshop = f"{server_path}/steamapps/workshop/content/393380/{mod_id}"
    target = f"{server_path}/SquadGame/Plugins/Mods/{mod_id}"
    args = [
        steamcmd,
        "+@ShutdownOnFailedCommand", "1",
        "+@NoPromptForPassword", "1",
        "+force_install_dir", server_path,
        "+login", "anonymous",
        "+workshop_download_item", "393380", str(mod_id),
        "+quit",
    ]
    repair_workshop_cache(key)
    ok = False
    raw = []
    for _try in range(8):
        proc = subprocess.run(args, capture_output=True, text=True, timeout=300)
        msg = ((proc.stdout or "") + "\n" + (proc.stderr or ""))[-200000:]
        raw = msg.splitlines()[-40:]
        if re.search(r"Success\. Downloaded item", msg):
            ok = True
            break
        if not re.search(r"Timeout downloading|work complete queue not empty|Missing game files|File Not Found|Corrupt game files", msg, re.I):
            break
        repair_workshop_cache(key, reset=True)
        time.sleep(2)
    if not ok:
        return {"ok": False, "error": "SteamCMD не скачал мод", "raw": raw[-12:]}
    was = os.path.isdir(target)
    if not mod_has_payload(workshop):
        return {"ok": False, "error": "скачалось, но папки мода нет", "raw": raw[-8:]}
    if was:
        shutil.rmtree(target, ignore_errors=True)
    shutil.copytree(workshop, target)
    chown_squad(target)
    fix_linux_paks(target)
    info = meta if isinstance(meta, dict) else {}
    info.setdefault("publishedfileid", str(mod_id))
    open(os.path.join(target, "info.json"), "w", encoding="utf-8").write(json.dumps(info, ensure_ascii=False, indent=2))
    order = read_mod_order(key)
    if mod_id not in order:
        order.append(mod_id)
        write_mod_order(key, order)
    verb = "обновлён" if was else "установлен"
    return {"ok": True, "reply": f"мод {mod_id} {verb} — нужен рестарт сервера", "modId": mod_id}

def remove_mod(key, mod_id):
    target = f"{mods_root(key)}/{mod_id}"
    if os.path.isdir(target):
        shutil.rmtree(target, ignore_errors=True)
    workshop = f"/home/squad/servers/{host(key)}/steamapps/workshop/content/393380/{mod_id}"
    if os.path.isdir(workshop):
        shutil.rmtree(workshop, ignore_errors=True)
    order = [x for x in read_mod_order(key) if x != mod_id]
    write_mod_order(key, order)
    return {"ok": True, "reply": f"мод {mod_id} удалён — нужен рестарт сервера", "modId": mod_id}

# UI key → startserverN.sh (PB1 = TPUB1 = startserver6, PB2 = TPUB2 = startserver7)
START_NUM = {
    "TR1": "1",
    "TR2": "2",
    "TR3": "3",
    "TR4": "4",
    "PB1": "6",
    "PB2": "7",
}

def game_pids(hk):
    needle = f"/home/squad/servers/{hk}/SquadGame/Binaries/Linux/SquadGameServer"
    pids = []
    for name in os.listdir("/proc"):
        if not name.isdigit():
            continue
        try:
            exe = os.readlink(f"/proc/{name}/exe")
        except OSError:
            continue
        if exe == needle or exe.startswith(needle):
            pids.append(int(name))
    return pids

UPDATE_PROGRESS_RE = re.compile(
    r"progress:\s*([\d.]+)\s*\(\s*(\d+)\s*/\s*(\d+)\s*\)",
    re.I,
)
UPDATE_STATE_RE = re.compile(
    r"Update state\s*\((0x[0-9a-f]+)\)\s*([A-Za-z][A-Za-z ]*)",
    re.I,
)
UPDATE_SUCCESS_RE = re.compile(
    r"Success!\s*App\s*'?403240'?\s*fully installed",
    re.I,
)
UPDATE_PCT_LINE_RE = re.compile(r"\[\s*(\d{1,3})%\]")


def _update_paths(hk):
    return (
        f"/tmp/bb-panelka-update-{hk}.log",
        f"/tmp/bb-panelka-update-{hk}.status.json",
    )


def _write_update_status(hk, payload):
    _log, status_path = _update_paths(hk)
    data = dict(payload or {})
    data["hk"] = hk
    data["updatedAt"] = time.time()
    try:
        open(status_path, "w", encoding="utf-8").write(
            json.dumps(data, ensure_ascii=False)
        )
    except Exception:
        pass
    return data


def _read_update_status(hk):
    _log, status_path = _update_paths(hk)
    try:
        return json.loads(open(status_path, encoding="utf-8").read())
    except Exception:
        return {}


def _parse_update_log(log_path):
    """Extract latest steamcmd download/verify progress from screen log."""
    out = {
        "pct": None,
        "bytesDone": None,
        "bytesTotal": None,
        "state": None,
        "success": False,
        "rawLine": "",
    }
    try:
        # screen -L may write CR-heavy progress; read as text
        raw = open(log_path, "rb").read().decode("utf-8", "replace")
    except Exception:
        return out
    text = raw.replace("\r", "\n")
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    for ln in lines:
        m = UPDATE_PROGRESS_RE.search(ln)
        if m:
            try:
                out["pct"] = float(m.group(1))
            except ValueError:
                pass
            try:
                out["bytesDone"] = int(m.group(2))
                out["bytesTotal"] = int(m.group(3))
            except ValueError:
                pass
            out["rawLine"] = ln[:220]
        sm = UPDATE_STATE_RE.search(ln)
        if sm:
            out["state"] = sm.group(2).strip().lower()
        if UPDATE_SUCCESS_RE.search(ln):
            out["success"] = True
            out["pct"] = 100.0
            out["state"] = "installed"
            out["rawLine"] = ln[:220]
        pm = UPDATE_PCT_LINE_RE.search(ln)
        if pm and out["pct"] is None:
            try:
                out["pct"] = float(pm.group(1))
            except ValueError:
                pass
    return out


def update_progress(key):
    """Live steamcmd progress for one UI key (pct + ETA)."""
    if key not in UI_KEYS:
        return {"ok": False, "error": "нет такого сервера"}
    hk = host(key)
    log_path, status_path = _update_paths(hk)
    st = _read_update_status(hk)
    parsed = _parse_update_log(log_path) if os.path.isfile(log_path) else {}
    started = float(st.get("startedAt") or 0) or None
    now = time.time()
    elapsed = (now - started) if started else None
    pct = parsed.get("pct")
    if pct is None and st.get("pct") is not None:
        try:
            pct = float(st.get("pct"))
        except (TypeError, ValueError):
            pct = None
    state = parsed.get("state") or st.get("state") or "starting"
    build_now = local_buildid(key)
    target = str(st.get("targetBuildId") or "")
    pids = game_pids(hk)
    steamcmd_alive = False
    try:
        ps = subprocess.run(
            ["pgrep", "-af", f"steamcmd.*{hk}|steamcmd.sh.*update_squad"],
            capture_output=True,
            text=True,
            timeout=5,
        ).stdout or ""
        steamcmd_alive = "steamcmd" in ps.lower()
    except Exception:
        pass
    screens = ""
    try:
        screens = subprocess.run(
            ["screen", "-ls"], capture_output=True, text=True, timeout=5
        ).stdout or ""
    except Exception:
        pass
    screen_alive = f".{hk}\t" in screens or f".{hk} " in screens or f".{hk}(" in screens

    done = False
    if parsed.get("success") and pids:
        done = True
        pct = 100.0
        state = "running"
    if target and build_now and target == build_now and pids:
        done = True
        pct = 100.0
        state = "running"
    if not screen_alive and not steamcmd_alive and not pids and started and elapsed and elapsed > 30:
        state = "failed"
    if pct is None:
        # Early phase before steamcmd prints progress
        if steamcmd_alive or screen_alive:
            pct = float(st.get("pct") or 1)
            state = state if state not in ("", None) else "preparing"
        else:
            pct = 0.0

    eta_sec = None
    if (
        not done
        and pct is not None
        and elapsed
        and elapsed > 5
        and 0 < pct < 99.5
    ):
        rate = pct / elapsed
        if rate > 0.01:
            eta_sec = int(max(0, (100.0 - pct) / rate))

    samples = list(st.get("samples") or [])
    if pct is not None:
        samples.append({"t": now, "pct": pct})
        samples = samples[-12:]
        # Refine ETA from recent samples if possible
        if len(samples) >= 2 and not done and pct < 99.5:
            a, b = samples[0], samples[-1]
            dt = float(b["t"]) - float(a["t"])
            dp = float(b["pct"]) - float(a["pct"])
            if dt >= 3 and dp > 0.2:
                eta_sec = int(max(0, (100.0 - pct) * dt / dp))

    payload = {
        "ok": True,
        "key": key,
        "hk": hk,
        "pct": round(float(pct), 1) if pct is not None else None,
        "etaSec": eta_sec,
        "elapsedSec": int(elapsed) if elapsed is not None else None,
        "state": state,
        "done": done,
        "failed": state == "failed",
        "bytesDone": parsed.get("bytesDone"),
        "bytesTotal": parsed.get("bytesTotal"),
        "buildIdBefore": st.get("buildIdBefore"),
        "buildIdNow": build_now or None,
        "targetBuildId": target or None,
        "steamcmdAlive": steamcmd_alive,
        "serverAlive": bool(pids),
        "startedAt": started,
        "rawLine": parsed.get("rawLine") or "",
        "samples": samples,
    }
    _write_update_status(hk, {**st, **payload})
    return payload


def update_progress_multi(keys):
    rows = []
    for raw in keys:
        key = str(raw or "").strip().upper()
        if key not in UI_KEYS:
            continue
        try:
            rows.append(update_progress(key))
        except Exception as exc:
            rows.append({"ok": False, "key": key, "error": str(exc)})
    any_active = any(
        r.get("ok") and not r.get("done") and not r.get("failed") for r in rows
    )
    return {"ok": True, "rows": rows, "active": any_active}


def _unstick_steam_app(install_root):
    """Clear stuck SteamCMD 0x6 / downloading locks before app_update."""
    apps = os.path.join(install_root, "steamapps")
    for rel in ("downloading/403240",):
        path = os.path.join(apps, rel)
        try:
            if os.path.isdir(path):
                shutil.rmtree(path, ignore_errors=True)
        except Exception:
            pass
    temp = os.path.join(apps, "temp")
    try:
        if os.path.isdir(temp):
            for name in os.listdir(temp):
                shutil.rmtree(os.path.join(temp, name), ignore_errors=True)
                try:
                    os.remove(os.path.join(temp, name))
                except OSError:
                    pass
        else:
            os.makedirs(temp, exist_ok=True)
    except Exception:
        pass
    acf = os.path.join(apps, "appmanifest_403240.acf")
    if not os.path.isfile(acf):
        return
    try:
        text = open(acf, encoding="utf-8", errors="replace").read()
        text2 = re.sub(r'"StateFlags"\s+"\d+"', '"StateFlags"\t\t"4"', text, count=1)
        text2 = re.sub(r'"UpdateResult"\s+"\d+"', '"UpdateResult"\t\t"0"', text2, count=1)
        if text2 != text:
            bak = acf + f".bak-unstick-{int(time.time())}"
            try:
                shutil.copy2(acf, bak)
            except Exception:
                pass
            open(acf, "w", encoding="utf-8").write(text2)
    except Exception:
        pass


def update_server(key, target_build_id=""):
    """Kill server, steamcmd app_update validate, then launch SquadGameServer."""
    if key not in UI_KEYS:
        return {"ok": False, "error": "нет такого сервера"}
    num = START_NUM.get(key)
    if not num:
        return {"ok": False, "error": "нет скрипта старта"}
    hk = host(key)
    script = f"/home/squad/servers/startserver{num}.sh"
    if not os.path.isfile(script):
        return {"ok": False, "error": f"нет {script}"}
    install_root = f"/home/squad/servers/{hk}"
    steamcmd = f"/home/squad/steamcmd/{hk}/steamcmd.sh"
    if not os.path.isfile(steamcmd):
        steamcmd = "/home/squad/servers/steamcmd.sh"
    body = open(script, encoding="utf-8", errors="replace").read()
    launch = None
    for part in re.split(r"[;\n]", body):
        part = part.strip()
        if "SquadGameServer.sh" in part:
            launch = part
            break
    if not launch:
        return {"ok": False, "error": "не нашёл команду запуска в startserver"}
    before = game_pids(hk)
    for pid in before:
        try:
            os.kill(pid, 15)
        except OSError:
            pass
    time.sleep(2)
    for pid in game_pids(hk):
        try:
            os.kill(pid, 9)
        except OSError:
            pass
    try:
        subprocess.run(
            ["screen", "-S", hk, "-X", "quit"],
            capture_output=True,
            text=True,
            timeout=10,
        )
    except Exception:
        pass
    time.sleep(1)
    _unstick_steam_app(install_root)
    log_path, status_path = _update_paths(hk)
    for p in (log_path, status_path):
        try:
            os.remove(p)
        except OSError:
            pass
    build_before = local_buildid(key)
    _write_update_status(
        hk,
        {
            "key": key,
            "startedAt": time.time(),
            "buildIdBefore": build_before,
            "targetBuildId": str(target_build_id or "").strip(),
            "pct": 1,
            "state": "starting",
            "done": False,
            "samples": [],
        },
    )
    runscript = f"/tmp/bb-panelka-update-{hk}.txt"
    wrap = f"/tmp/bb-panelka-update-{hk}.sh"
    target = str(target_build_id or "").strip()
    # Prefer a sibling already on target build (SteamCMD 0x6 is common on this host).
    donor_hk = ""
    for other in UI_KEYS:
        if other == key:
            continue
        try:
            if target and local_buildid(other) == target:
                donor_hk = host(other)
                break
        except Exception:
            continue
    if not donor_hk:
        # hard defaults: public pair / first TR
        if key == "PB2":
            donor_hk = "TPUB1"
        elif key == "PB1":
            donor_hk = "TPUB2"
        elif key.startswith("TR"):
            donor_hk = "TR1" if key != "TR1" else "TR2"
    open(runscript, "w", encoding="utf-8").write(
        "\n".join(
            [
                "@ShutdownOnFailedCommand 0",
                "@NoPromptForPassword 1",
                f"force_install_dir {install_root}",
                "login anonymous",
                "app_update 403240 validate",
                "quit",
                "",
            ]
        )
    )
    # Bash wrap: steamcmd validate → if still stale/0x6, rsync from donor → launch
    open(wrap, "w", encoding="utf-8").write(
        f"""#!/bin/bash
set -o pipefail
log={log_path}
dst={install_root}
donor=/home/squad/servers/{donor_hk}
target_build={target or ""}
echo WRAP_START $(date -Is) | tee -a "$log"
{steamcmd} +runscript {runscript} 2>&1 | tee -a "$log"
ec=${{PIPESTATUS[0]}}
echo "STEAM_EXIT=$ec $(date -Is)" | tee -a "$log"
build_now=$(grep -m1 buildid "$dst/steamapps/appmanifest_403240.acf" 2>/dev/null | tr -dc '0-9' || true)
need_copy=0
if grep -q 'state is 0x6' "$log" 2>/dev/null; then need_copy=1; fi
if [ -n "$target_build" ] && [ "$build_now" != "$target_build" ]; then need_copy=1; fi
if [ "$ec" != 0 ]; then need_copy=1; fi
if [ "$need_copy" = 1 ] && [ -d "$donor/SquadGame" ]; then
  echo "FALLBACK_COPY from $donor → $dst" | tee -a "$log"
  bak=/tmp/bb-update-cfg-{hk}-$$
  mkdir -p "$bak"
  cp -a "$dst/SquadGame/ServerConfig" "$bak/ServerConfig" 2>/dev/null || true
  cp -a "$dst/SquadGame/Saved" "$bak/Saved" 2>/dev/null || true
  rsync -a --exclude 'SquadGame/ServerConfig/' --exclude 'SquadGame/Saved/' "$donor/" "$dst/" 2>&1 | tee -a "$log"
  if [ -d "$bak/ServerConfig" ]; then
    rm -rf "$dst/SquadGame/ServerConfig"
    cp -a "$bak/ServerConfig" "$dst/SquadGame/ServerConfig"
  fi
  if [ -d "$bak/Saved" ]; then
    rm -rf "$dst/SquadGame/Saved"
    cp -a "$bak/Saved" "$dst/SquadGame/Saved"
  fi
  build_now=$(grep -m1 buildid "$dst/steamapps/appmanifest_403240.acf" 2>/dev/null | tr -dc '0-9' || true)
  echo "AFTER_COPY build=$build_now" | tee -a "$log"
fi
if [ -n "$target_build" ] && [ -n "$build_now" ] && [ "$build_now" != "$target_build" ]; then
  echo UPDATE_FAILED_STILL_STALE | tee -a "$log"
  exit 1
fi
cd /home/squad/servers
echo "LAUNCH {key}" | tee -a "$log"
{launch}
"""
    )
    try:
        os.chmod(wrap, 0o755)
    except OSError:
        pass
    proc = subprocess.run(
        ["screen", "-L", "-Logfile", log_path, "-a", "-U", "-dmS", hk, "bash", wrap],
        cwd="/home/squad/servers",
        capture_output=True,
        text=True,
        timeout=30,
    )
    time.sleep(4)
    screens = subprocess.run(
        ["screen", "-ls"], capture_output=True, text=True, timeout=10
    ).stdout or ""
    screen_ok = f".{hk}" in screens or f"\t{hk}" in screens or f".{hk}\t" in screens
    if proc.returncode != 0 or not screen_ok:
        # Prefer steamcmd error from log if screen already died
        tip = ""
        try:
            raw = open(log_path, "rb").read().decode("utf-8", "replace")
            if "state is 0x6" in raw:
                tip = " Steam state 0x6 — застрявший апдейт, нужен unstick."
            elif "UPDATE_FAILED" in raw or "Error!" in raw:
                tip = " steamcmd ошибка, см. лог."
        except Exception:
            pass
        _write_update_status(
            hk,
            {
                **_read_update_status(hk),
                "state": "failed",
                "done": False,
                "failed": True,
            },
        )
        return {
            "ok": False,
            "error": f"update {key} не стартовал — лог {log_path}.{tip}",
            "before": before,
            "buildIdBefore": build_before,
            "raw": ((proc.stderr or "") + (proc.stdout or ""))[-240:],
        }
    return {
        "ok": True,
        "reply": (
            f"{key}: steamcmd update+validate запущен. Следи за % в панели "
            f"(лог {log_path})."
        ),
        "before": before,
        "buildIdBefore": build_before,
        "targetBuildId": str(target_build_id or "").strip() or None,
        "updating": True,
    }

def restart_server(key):
    """Kill SquadGameServer + screen, relaunch without steamcmd (mods apply)."""
    if key not in UI_KEYS:
        return {"ok": False, "error": "нет такого сервера"}
    num = START_NUM.get(key)
    if not num:
        return {"ok": False, "error": "нет скрипта старта"}
    hk = host(key)
    script = f"/home/squad/servers/startserver{num}.sh"
    if not os.path.isfile(script):
        return {"ok": False, "error": f"нет {script}"}
    body = open(script, encoding="utf-8", errors="replace").read()
    launch = None
    for part in re.split(r"[;\n]", body):
        part = part.strip()
        if "SquadGameServer.sh" in part:
            launch = part
    if not launch:
        return {"ok": False, "error": "не нашёл команду запуска в startserver"}
    before = game_pids(hk)
    for pid in before:
        try:
            os.kill(pid, 15)
        except OSError:
            pass
    deadline = time.time() + 25
    while game_pids(hk) and time.time() < deadline:
        time.sleep(0.3)
    for pid in game_pids(hk):
        try:
            os.kill(pid, 9)
        except OSError:
            pass
    ls = subprocess.run(["screen", "-ls"], capture_output=True, text=True)
    for session in re.findall(rf"^\s*(\d+\.{re.escape(hk)})\s", ls.stdout or "", re.M):
        subprocess.run(["screen", "-S", session, "-X", "quit"], capture_output=True)
    time.sleep(0.4)
    log = f"/tmp/bb-panelka-restart-{hk}.log"
    proc = subprocess.run(
        ["screen", "-L", "-Logfile", log, "-a", "-U", "-dmS", hk, "bash", "-lc", launch],
        cwd="/home/squad/servers",
        capture_output=True,
        text=True,
    )
    if proc.returncode != 0:
        return {
            "ok": False,
            "error": "screen не стартовал",
            "raw": ((proc.stderr or "") + (proc.stdout or ""))[-240:],
        }
    up = []
    deadline = time.time() + 50
    while time.time() < deadline:
        up = game_pids(hk)
        if up:
            break
        time.sleep(0.5)
    if not up:
        return {
            "ok": False,
            "error": f"процесс {key} не поднялся — лог {log}",
            "before": before,
        }
    return {
        "ok": True,
        "reply": f"{key} перезапущен (PID {up[0]}) — подожди ~1 мин до входа",
        "pid": up[0],
        "before": before,
    }

op = job.get("op")
try:
    if op == "status":
        keys = list(job["keys"])
        def one(key):
            try:
                return server_row(key)
            except Exception as e:
                return {"key": key, "error": str(e)}
        with ThreadPoolExecutor(max_workers=6) as pool:
            rows = list(pool.map(one, keys))
        print(json.dumps({"ok": True, "rows": rows}, ensure_ascii=False))
    elif op == "players":
        print(json.dumps({"ok": True, "text": rcon(job["key"], "ListPlayers")}, ensure_ascii=False))
    elif op == "roster":
        key = job["key"]
        # Chat owned by bb_panelka_agent — do not spawn legacy bb_panelka_chat.py
        players_text = rcon(key, "ListPlayers")
        squads_text = rcon(key, "ListSquads")
        steams = re.findall(r"steam:\s*(7656\d{13})", players_text, re.I)
        try:
            creates = read_squad_creates(key)
        except Exception:
            creates = []
        print(json.dumps({
            "ok": True,
            "players": players_text,
            "squads": squads_text,
            "staff": read_staff_map(),
            "health": live_health_map(key, steams),
            "squadCreates": creates,
        }, ensure_ascii=False))
    elif op == "layers":
        # Один сервер — его ListLayers. Без ключа оставляем сводку по всем.
        chunks: list[str] = []
        seen_line: set[str] = set()
        only = str(job.get("key") or "")
        scan = (only,) if only in UI_KEYS else UI_KEYS
        for sk in scan:
            try:
                text = rcon(sk, "ListLayers")
            except Exception as exc:
                chunks.append(f"# {sk} error: {exc}")
                continue
            chunks.append(f"# {sk}")
            for ln in (text or "").splitlines():
                raw = ln.strip()
                if not raw or raw.lower().startswith("list of"):
                    continue
                if raw in seen_line:
                    continue
                seen_line.add(raw)
                chunks.append(raw)
        print(json.dumps({"ok": True, "text": "\n".join(chunks)}, ensure_ascii=False))
    elif op == "cmd":
        text = rcon(job["key"], job["command"])
        if job.get("actionLog") and isinstance(job.get("actionLog"), dict):
            append_action_log(job["actionLog"])
        print(json.dumps({"ok": True, "text": text}, ensure_ascii=False))
    elif op == "chat":
        key = job["key"]
        if key not in UI_KEYS:
            print(json.dumps({"ok": False, "error": "нет такого сервера"}, ensure_ascii=False))
        else:
            print(json.dumps({"ok": True, "messages": read_chat(key)}, ensure_ascii=False))
    elif op == "player-card":
        key = job["key"]
        if key not in UI_KEYS:
            print(json.dumps({"ok": False, "error": "нет такого сервера"}, ensure_ascii=False))
        else:
            print(json.dumps(read_player_card(key, job.get("steamId") or "", job.get("name") or ""), ensure_ascii=False))
    elif op == "player-ip":
        print(json.dumps(player_ip(str(job.get("steamId") or "")), ensure_ascii=False))
    elif op == "player-ips-rebuild":
        print(json.dumps(rebuild_player_ips_map(), ensure_ascii=False))
    elif op == "staff-log":
        lim = job.get("limit") or 400
        print(json.dumps(read_staff_actions_log(lim), ensure_ascii=False))
    elif op == "automod-log":
        lim = job.get("limit") or 500
        print(json.dumps(read_automod_log(lim), ensure_ascii=False))
    elif op == "mods":
        key = job["key"]
        if key not in UI_KEYS:
            print(json.dumps({"ok": False, "error": "нет такого сервера"}, ensure_ascii=False))
        else:
            print(json.dumps(list_mods(key), ensure_ascii=False))
    elif op == "mod-install":
        key = job["key"]
        mid = str(job.get("modId") or "")
        if key not in UI_KEYS or not re.fullmatch(r"\d{5,12}", mid):
            print(json.dumps({"ok": False, "error": "плохой мод или сервер"}, ensure_ascii=False))
        else:
            print(json.dumps(install_mod(key, mid, job.get("meta") or {}), ensure_ascii=False))
    elif op == "mod-remove":
        key = job["key"]
        mid = str(job.get("modId") or "")
        if key not in UI_KEYS or not re.fullmatch(r"\d{5,12}", mid):
            print(json.dumps({"ok": False, "error": "плохой мод или сервер"}, ensure_ascii=False))
        else:
            print(json.dumps(remove_mod(key, mid), ensure_ascii=False))
    elif op == "server-restart":
        key = job["key"]
        if key not in UI_KEYS:
            print(json.dumps({"ok": False, "error": "нет такого сервера"}, ensure_ascii=False))
        else:
            print(json.dumps(restart_server(key), ensure_ascii=False))
    elif op == "server-update":
        key = job["key"]
        if key not in UI_KEYS:
            print(json.dumps({"ok": False, "error": "нет такого сервера"}, ensure_ascii=False))
        else:
            print(json.dumps(
                update_server(key, str(job.get("targetBuildId") or "")),
                ensure_ascii=False,
            ))
    elif op == "update-progress":
        key = job.get("key") or ""
        if key not in UI_KEYS:
            print(json.dumps({"ok": False, "error": "нет такого сервера"}, ensure_ascii=False))
        else:
            print(json.dumps(update_progress(key), ensure_ascii=False))
    elif op == "update-progress-multi":
        keys = list(job.get("keys") or [])
        print(json.dumps(update_progress_multi(keys), ensure_ascii=False))
    elif op == "buildids":
        out = {}
        for sk in UI_KEYS:
            out[sk] = local_buildid(sk)
        print(json.dumps({"ok": True, "buildids": out}, ensure_ascii=False))
    elif op == "vips-list":
        print(json.dumps(list_vips(), ensure_ascii=False))
    elif op == "vips-heal":
        print(json.dumps(heal_bb_vips(), ensure_ascii=False))
    elif op == "vip-add":
        print(json.dumps(vip_add(
            str(job.get("steamId") or ""),
            str(job.get("byNick") or ""),
            str(job.get("until") or ""),
            str(job.get("granted") or ""),
            str(job.get("note") or ""),
            str(job.get("scope") or "pb1"),
        ), ensure_ascii=False))
    elif op == "vip-remove":
        print(json.dumps(vip_remove(
            str(job.get("steamId") or ""),
            str(job.get("scope") or ""),
        ), ensure_ascii=False))
    elif op == "vip-migrate-scopes":
        print(json.dumps(migrate_vip_scopes(
            job.get("scopeMap") if isinstance(job.get("scopeMap"), dict) else {},
            str(job.get("defaultScope") or "pb1"),
        ), ensure_ascii=False))
    elif op == "vip-admins-split":
        print(json.dumps(ensure_public_admins_split(), ensure_ascii=False))
    elif op == "cameras-list":
        print(json.dumps(list_cameras(), ensure_ascii=False))
    elif op == "cameras-heal":
        print(json.dumps(heal_bb_cameras(), ensure_ascii=False))
    elif op == "camera-has":
        print(json.dumps(camera_has(str(job.get("steamId") or "")), ensure_ascii=False))
    elif op == "camera-add":
        print(json.dumps(camera_add(
            str(job.get("steamId") or ""),
            str(job.get("byNick") or ""),
            str(job.get("granted") or ""),
            str(job.get("note") or ""),
            str(job.get("key") or ""),
            str(job.get("name") or ""),
            str(job.get("scope") or ""),
        ), ensure_ascii=False))
    elif op == "camera-remove":
        print(json.dumps(camera_remove(
            str(job.get("steamId") or ""),
            str(job.get("scope") or ""),
        ), ensure_ascii=False))
    elif op == "bans-list":
        print(json.dumps(list_bans(), ensure_ascii=False))
    elif op == "ban-annotate":
        print(json.dumps(ban_annotate(
            str(job.get("id") or job.get("steamId") or ""),
            str(job.get("until") or ""),
            str(job.get("duration") or ""),
            str(job.get("byNick") or ""),
            str(job.get("reason") or ""),
            str(job.get("at") or ""),
        ), ensure_ascii=False))
    elif op == "ban-ensure":
        print(json.dumps(ban_ensure(
            str(job.get("id") or job.get("steamId") or ""),
            str(job.get("until") or ""),
            str(job.get("duration") or ""),
            str(job.get("byNick") or ""),
            str(job.get("reason") or ""),
            str(job.get("at") or ""),
        ), ensure_ascii=False))
    elif op == "ban-remove":
        print(json.dumps(ban_remove(str(job.get("id") or job.get("steamId") or "")), ensure_ascii=False))
    else:
        print(json.dumps({"ok": False, "error": "неизвестная команда"}, ensure_ascii=False))
except Exception:
    print(json.dumps({"ok": False, "error": "сервер оборвал ответ, нажми ещё раз"}, ensure_ascii=False))
'''


def load_env() -> None:
    if os.environ.get("SQUAD_SSH_PASSWORD") and os.environ.get("SQUAD_SSH_HOST"):
        return
    env_path = Path(__file__).resolve().parent / ".squad-collector.env"
    if not env_path.is_file():
        raise SystemExit("no collector env")
    for line in env_path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, _, v = line.partition("=")
        os.environ.setdefault(k.strip(), v.strip().strip("'").strip('"'))


_CHAT_SYNCED = False


def sync_chat_listener(force: bool = False) -> None:
    """Upload bb_panelka_chat.py to game host and restart if version changed."""
    global _CHAT_SYNCED
    if _CHAT_SYNCED and not force:
        return
    local = Path(__file__).resolve().parent / "bb_panelka_chat.py"
    if not local.is_file():
        return
    load_env()
    host = os.environ["SQUAD_SSH_HOST"]
    port = int(os.environ.get("SQUAD_SSH_PORT") or 2022)
    user = os.environ.get("SQUAD_SSH_USER") or "squad"
    password = os.environ["SQUAD_SSH_PASSWORD"]
    remote = "/home/squad/bb_panelka_chat.py"
    pid_path = "/tmp/bb_panelka_chat.pid"
    body = local.read_text(encoding="utf-8")
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    try:
        client.connect(
            host,
            port=port,
            username=user,
            password=password,
            timeout=20,
            allow_agent=False,
            look_for_keys=False,
        )
        sftp = client.open_sftp()
        try:
            with sftp.open(remote, "r") as handle:
                remote_body = handle.read().decode("utf-8", "replace")
        except OSError:
            remote_body = ""
        need_restart = remote_body != body
        if need_restart:
            with sftp.open(remote, "w") as handle:
                handle.write(body.encode("utf-8"))
            try:
                sftp.chmod(remote, 0o664)
            except OSError:
                pass
        # Unique start/reap via /proc cmdline (pgrep -f matches itself).
        restart_flag = "1" if (need_restart or force) else "0"
        cmd = f"""python3 - <<'PY'
import fcntl, os, time, subprocess
remote = {remote!r}
pid_path = {pid_path!r}
lock_path = "/tmp/bb_panelka_chat.lock"
restart = {restart_flag!r} == "1"

def chat_pids():
    out = []
    for ent in os.listdir("/proc"):
        if not ent.isdigit():
            continue
        try:
            raw = open(f"/proc/{{ent}}/cmdline", "rb").read()
        except Exception:
            continue
        if not raw:
            continue
        cmd = raw.replace(b"\\x00", b" ").decode("utf-8", "replace")
        if "bb_panelka_chat.py" in cmd and "python" in cmd:
            out.append(int(ent))
    return out

lock_f = open(lock_path, "w")
fcntl.flock(lock_f, fcntl.LOCK_EX)
try:
    pids = chat_pids()
    if restart or not pids:
        for pid in pids:
            try:
                os.kill(pid, 9)
            except Exception:
                pass
        time.sleep(0.5)
        for pid in chat_pids():
            try:
                os.kill(pid, 9)
            except Exception:
                pass
        time.sleep(0.3)
        proc = subprocess.Popen(
            ["python3", remote],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
        open(pid_path, "w", encoding="utf-8").write(str(proc.pid))
        time.sleep(0.25)
        # reap anything else that raced in
        for pid in chat_pids():
            if pid != proc.pid:
                try:
                    os.kill(pid, 9)
                except Exception:
                    pass
        print("started", proc.pid)
    else:
        keep = min(pids)
        for pid in pids:
            if pid != keep:
                try:
                    os.kill(pid, 9)
                except Exception:
                    pass
        open(pid_path, "w", encoding="utf-8").write(str(keep))
        print("keep", keep, "killed_extras", max(0, len(pids) - 1))
    print("final", chat_pids())
finally:
    fcntl.flock(lock_f, fcntl.LOCK_UN)
    lock_f.close()
PY"""
        _stdin, stdout, _stderr = client.exec_command(cmd, timeout=25)
        print("chat-sync", stdout.read().decode("utf-8", "replace").strip())
        err = _stderr.read().decode("utf-8", "replace").strip()
        if err:
            print("chat-sync-err", err[:400])
        sftp.close()
        _CHAT_SYNCED = True
    finally:
        try:
            client.close()
        except Exception:
            pass


_REMOTE_DIGEST = hashlib.sha1(REMOTE.encode("utf-8")).hexdigest()
_AGENT_DIGEST = ""
_ssh_lock = threading.Lock()
_ssh_client: paramiko.SSHClient | None = None
_ssh_last = 0.0
_roster_inflight: dict[str, threading.Event] = {}
_roster_inflight_lock = threading.Lock()
_roster_inflight_result: dict[str, dict] = {}
_AGENT_SYNCED = False
AGENT_SYNC_MARK = Path("/tmp/bb-panelka-agent-sync.mark")
ROSTER_CACHE_DIR = Path("/tmp/bb-panelka-roster-cache")
ROSTER_CACHE_TTL = 8.0
ROSTER_STALE_TTL = 300.0


def _ssh_connect() -> paramiko.SSHClient:
    """Stage C: reuse one SSH session (keepalive) instead of connect-per-call."""
    global _ssh_client, _ssh_last
    load_env()
    host = os.environ["SQUAD_SSH_HOST"]
    port = int(os.environ.get("SQUAD_SSH_PORT") or 2022)
    user = os.environ.get("SQUAD_SSH_USER") or "squad"
    password = os.environ["SQUAD_SSH_PASSWORD"]
    with _ssh_lock:
        transport = _ssh_client.get_transport() if _ssh_client else None
        if _ssh_client and transport and transport.is_active() and time.time() - _ssh_last < 90:
            _ssh_last = time.time()
            return _ssh_client
        if _ssh_client:
            try:
                _ssh_client.close()
            except Exception:
                pass
        client = paramiko.SSHClient()
        client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
        client.connect(
            host,
            port=port,
            username=user,
            password=password,
            timeout=20,
            banner_timeout=20,
            auth_timeout=20,
            allow_agent=False,
            look_for_keys=False,
        )
        transport = client.get_transport()
        if transport:
            transport.set_keepalive(20)
        _ssh_client = client
        _ssh_last = time.time()
        return client


def _ssh_exec(command: str, timeout: int = 40) -> tuple[str, str]:
    client = _ssh_connect()
    try:
        _, stdout, stderr = client.exec_command(command, timeout=timeout)
        out = stdout.read().decode("utf-8", "replace").strip()
        err = stderr.read().decode("utf-8", "replace").strip()
        with _ssh_lock:
            global _ssh_last
            _ssh_last = time.time()
        return out, err
    except Exception:
        with _ssh_lock:
            global _ssh_client
            try:
                if _ssh_client:
                    _ssh_client.close()
            except Exception:
                pass
            _ssh_client = None
        raise


def sync_panelka_agent(force: bool = False) -> None:
    """Upload/start game-host agent (owns RCON + chat). Safe: never touches Squad binary."""
    global _AGENT_SYNCED, _AGENT_DIGEST
    if _AGENT_SYNCED and not force:
        return
    local = Path(__file__).resolve().parent / "bb_panelka_agent.py"
    local_automod = Path(__file__).resolve().parent / "bb_pb1_automod.py"
    remote_automod = "/home/squad/bb_pb1_automod.py"
    if not local.is_file():
        return
    body = local.read_text(encoding="utf-8")
    automod_body = (
        local_automod.read_text(encoding="utf-8") if local_automod.is_file() else ""
    )
    digest = hashlib.sha1((body + "\n" + automod_body).encode("utf-8")).hexdigest()
    # Cross-process skip: each Next worker spawns a fresh Python — without this
    # every roster/chat/status pays a full SSH sync (~5–15s) and stampedes the host.
    if not force:
        try:
            raw = AGENT_SYNC_MARK.read_text(encoding="utf-8").strip().split()
            if len(raw) >= 2 and raw[0] == digest:
                age = time.time() - float(raw[1])
                if 0 <= age < 180:
                    _AGENT_DIGEST = digest
                    _AGENT_SYNCED = True
                    return
        except Exception:
            pass
    client = _ssh_connect()
    sftp = client.open_sftp()
    code_changed = False
    try:
        remote_body = ""
        try:
            with sftp.open(AGENT_REMOTE, "r") as handle:
                remote_body = handle.read().decode("utf-8", "replace")
        except OSError:
            remote_body = ""
        remote_automod_body = ""
        try:
            with sftp.open(remote_automod, "r") as handle:
                remote_automod_body = handle.read().decode("utf-8", "replace")
        except OSError:
            remote_automod_body = ""
        code_changed = remote_body != body or remote_automod_body != automod_body
        if code_changed or force:
            with sftp.open(AGENT_REMOTE, "w") as handle:
                handle.write(body.encode("utf-8"))
            try:
                sftp.chmod(AGENT_REMOTE, 0o755)
            except OSError:
                pass
            if automod_body:
                with sftp.open(remote_automod, "w") as handle:
                    handle.write(automod_body.encode("utf-8"))
                try:
                    sftp.chmod(remote_automod, 0o755)
                except OSError:
                    pass
    finally:
        sftp.close()
    # Start unique agent; stop legacy chat bots inside agent boot.
    # Restart when code changed so new agent binary is actually running.
    force_py = "True" if (force or code_changed) else "False"
    cmd = f"""python3 - <<'PY'
import fcntl, os, time, subprocess
remote = {AGENT_REMOTE!r}
pid_path = {AGENT_PID!r}
lock_path = "/tmp/bb_panelka_agent.lock"
force = {force_py}

def agent_pids():
    out = []
    for ent in os.listdir("/proc"):
        if not ent.isdigit():
            continue
        try:
            raw = open(f"/proc/{{ent}}/cmdline", "rb").read()
        except Exception:
            continue
        cmd = raw.replace(b"\\x00", b" ").decode("utf-8", "replace")
        if "bb_panelka_agent.py" in cmd and "python" in cmd:
            out.append(int(ent))
    return out

lock_f = open(lock_path, "w")
fcntl.flock(lock_f, fcntl.LOCK_EX)
try:
    pids = agent_pids()
    need = force or not pids
    if need:
        for pid in pids:
            try: os.kill(pid, 9)
            except Exception: pass
        time.sleep(0.45)
        for pid in agent_pids():
            try: os.kill(pid, 9)
            except Exception: pass
        time.sleep(0.25)
        proc = subprocess.Popen(
            ["python3", remote],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
        open(pid_path, "w").write(str(proc.pid))
        time.sleep(0.8)
        # wipe legacy chat again after boot (agent also does this, belt+suspenders)
        for ent in os.listdir("/proc"):
            if not ent.isdigit():
                continue
            try:
                raw = open(f"/proc/{{ent}}/cmdline", "rb").read()
            except Exception:
                continue
            cmdl = raw.replace(b"\\x00", b" ").decode("utf-8", "replace")
            if "bb_panelka_chat.py" in cmdl and "python" in cmdl:
                try: os.kill(int(ent), 9)
                except Exception: pass
        print("started", proc.pid, "final", agent_pids())
    else:
        keep = min(pids)
        for pid in pids:
            if pid != keep:
                try: os.kill(pid, 9)
                except Exception: pass
        open(pid_path, "w").write(str(keep))
        # never revive chat while agent alive
        for ent in os.listdir("/proc"):
            if not ent.isdigit():
                continue
            try:
                raw = open(f"/proc/{{ent}}/cmdline", "rb").read()
            except Exception:
                continue
            cmdl = raw.replace(b"\\x00", b" ").decode("utf-8", "replace")
            if "bb_panelka_chat.py" in cmdl and "python" in cmdl:
                try: os.kill(int(ent), 9)
                except Exception: pass
        print("keep", keep, "final", agent_pids())
finally:
    fcntl.flock(lock_f, fcntl.LOCK_UN)
    lock_f.close()
# health
import urllib.request
try:
    print("health", urllib.request.urlopen("http://127.0.0.1:{AGENT_PORT}/health", timeout=3).read().decode())
except Exception as e:
    print("health-fail", e)
PY"""
    out, err = _ssh_exec(cmd, timeout=30)
    # stderr only — stdout must stay pure JSON for Next.js runPanelka
    print("agent-sync", out, file=sys.stderr)
    if err:
        print("agent-sync-err", err[:300], file=sys.stderr)
    _AGENT_DIGEST = digest
    _AGENT_SYNCED = True
    try:
        AGENT_SYNC_MARK.write_text(f"{digest} {time.time():.0f}\n", encoding="utf-8")
    except Exception:
        pass


def agent_request(
    method: str,
    path: str,
    payload: dict | None = None,
    timeout: int = 25,
) -> dict:
    """Call local agent over SSH (curl to 127.0.0.1). Falls back raises."""
    sync_panelka_agent(force=False)
    if method.upper() == "GET":
        cmd = (
            f"curl -sS --max-time {max(3, timeout - 2)} "
            f"'http://127.0.0.1:{AGENT_PORT}{path}'"
        )
    else:
        body = json.dumps(payload or {}, ensure_ascii=False)
        # base64 to avoid shell quoting issues
        b64 = base64.b64encode(body.encode("utf-8")).decode("ascii")
        cmd = (
            f"echo {b64} | base64 -d | curl -sS --max-time {max(3, timeout - 2)} "
            f"-H 'Content-Type: application/json' "
            f"--data-binary @- 'http://127.0.0.1:{AGENT_PORT}{path}'"
        )
    out, err = _ssh_exec(cmd, timeout=timeout)
    if not out:
        raise RuntimeError(err or "agent empty")
    return json.loads(out)


def ssh_job(job: dict, timeout: int = 40) -> dict:
    payload = base64.b64encode(json.dumps(job).encode("utf-8")).decode("ascii")
    client = _ssh_connect()
    sftp = client.open_sftp()
    try:
        marker = "/tmp/bb_panelka_rcon.sha1"
        need_write = True
        try:
            with sftp.open(marker, "r") as handle:
                need_write = handle.read().decode("ascii", "replace").strip() != _REMOTE_DIGEST
        except OSError:
            need_write = True
        if need_write:
            with sftp.file("/tmp/bb_panelka_rcon.py", "w") as handle:
                handle.write(REMOTE)
            with sftp.file(marker, "w") as handle:
                handle.write(_REMOTE_DIGEST)
    finally:
        sftp.close()
    out, err = _ssh_exec(f"python3 /tmp/bb_panelka_rcon.py {payload}", timeout=timeout)
    if not out:
        raise RuntimeError(err or "empty rcon reply")
    return json.loads(out)


def pretty_map(current: str, info: dict) -> tuple[str, str]:
    match = re.search(r"Current level is (.+?), layer is (\S+)", current or "")
    if match:
        return match.group(1).strip(), match.group(2).strip().rstrip(",")
    layer = str(info.get("MapName_s") or "—")
    return layer.replace("_", " "), layer


def pretty_next(raw: str) -> str:
    text = (raw or "").strip()
    if not text or "not defined" in text.lower():
        return ""
    match = re.search(r"layer is (\S+)", text, re.I)
    if match:
        return match.group(1).strip().rstrip(",")
    match = re.search(r"Next (?:map|level) is (.+)", text, re.I)
    return (match.group(1).strip() if match else text)[:80]


def parse_info(raw: str) -> dict:
    start = raw.find("{")
    if start < 0:
        return {}
    try:
        obj, _ = json.JSONDecoder().raw_decode(raw[start:])
    except json.JSONDecodeError:
        return {}
    return obj if isinstance(obj, dict) else {}


STATUS_CACHE = Path("/tmp/bb-panelka-status-v4.json")


def _info_int(info: dict, *keys: str) -> int:
    for key in keys:
        raw = info.get(key)
        if raw is None or raw == "":
            continue
        try:
            return max(0, int(raw))
        except (TypeError, ValueError):
            continue
    return 0


def _status_row(row: dict) -> dict:
    key = row.get("key")
    if row.get("error"):
        return {
            "key": key,
            "name": key,
            "map": "нет ответа",
            "layer": "",
            "players": 0,
            "maxPlayers": 100,
            "queue": 0,
            "uptimeSec": None,
            "roundSec": None,
            "matchState": None,
            "nextLayer": "",
            "error": row["error"],
        }
    info = parse_info(row.get("info") or "")
    map_name, layer = pretty_map(row.get("current") or "", info)
    players = _info_int(info, "PlayerCount_I", "PlayerCount")
    max_players = _info_int(info, "MaxPlayers") or 100
    queue = _info_int(info, "PublicQueue_I", "PublicQueue") + _info_int(
        info, "ReservedQueue_I", "ReservedQueue"
    )
    uptime_raw = row.get("uptimeSec")
    try:
        uptime_sec = int(uptime_raw) if uptime_raw is not None else None
        if uptime_sec is not None and uptime_sec < 0:
            uptime_sec = None
    except (TypeError, ValueError):
        uptime_sec = None
    round_raw = row.get("roundSec")
    try:
        round_sec = int(round_raw) if round_raw is not None else None
        if round_sec is not None and round_sec < 0:
            round_sec = None
    except (TypeError, ValueError):
        round_sec = None
    match_state = row.get("matchState")
    if match_state is not None:
        match_state = str(match_state).strip() or None
    label = str(info.get("ServerName_s") or key).strip() or key
    if key == "PB1" and label in ("PB1", "TPUB1", ""):
        label = "PB1 · BlackBerry Public"
    if key == "PB2" and label in ("PB2", "TPUB2", ""):
        label = "PB2 · Фруктовый сад #2"
    build_id = str(row.get("buildId") or "").strip()
    return {
        "key": key,
        "name": label,
        "map": map_name,
        "layer": layer,
        "players": players,
        "maxPlayers": max_players,
        "queue": queue,
        "uptimeSec": uptime_sec,
        "roundSec": round_sec,
        "matchState": match_state,
        "buildId": build_id or None,
        "nextLayer": pretty_next(str(row.get("next") or "")),
        "error": None,
    }


def steam_remote_build() -> dict[str, Any]:
    """Steam public branch buildid for Squad Dedicated Server (403240)."""
    now = time.time()
    if STEAM_BUILD_CACHE.is_file():
        try:
            cached = json.loads(STEAM_BUILD_CACHE.read_text(encoding="utf-8"))
            if (
                isinstance(cached, dict)
                and cached.get("buildId")
                and now - float(cached.get("fetchedAt") or 0) < STEAM_BUILD_TTL_SEC
            ):
                return cached
        except (OSError, ValueError, json.JSONDecodeError, TypeError):
            pass
    url = f"https://api.steamcmd.net/v1/info/{SQUAD_DS_APP_ID}"
    out: dict[str, Any] = {
        "buildId": "",
        "timeUpdated": None,
        "fetchedAt": now,
        "error": None,
    }
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "BB-Panelka/1.0"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read().decode("utf-8", "replace"))
        node: Any = data.get("data") or data
        if isinstance(node, dict) and SQUAD_DS_APP_ID in node:
            node = node[SQUAD_DS_APP_ID]
        if isinstance(node, dict) and "data" in node:
            node = node["data"]
        branches = {}
        if isinstance(node, dict):
            depots = node.get("depots") or {}
            if isinstance(depots, dict):
                branches = depots.get("branches") or {}
            if not branches:
                branches = node.get("branches") or {}
        pub = branches.get("public") if isinstance(branches, dict) else {}
        if isinstance(pub, dict):
            bid = str(pub.get("buildid") or pub.get("buildId") or "").strip()
            out["buildId"] = bid
            tu = pub.get("timeupdated") or pub.get("timeUpdated")
            try:
                out["timeUpdated"] = int(tu) if tu is not None else None
            except (TypeError, ValueError):
                out["timeUpdated"] = None
    except Exception as exc:
        out["error"] = str(exc)
    try:
        STEAM_BUILD_CACHE.write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    except OSError:
        pass
    return out


def game_versions() -> dict[str, Any]:
    """Local buildids per UI key vs Steam public."""
    remote = steam_remote_build()
    steam_bid = str(remote.get("buildId") or "").strip()
    local: dict[str, str] = {}
    try:
        data = ssh_job({"op": "buildids"}, timeout=40)
        raw = data.get("buildids") if isinstance(data, dict) else {}
        if isinstance(raw, dict):
            for k in KEYS:
                local[k] = str(raw.get(k) or "").strip()
    except Exception as exc:
        return {
            "ok": False,
            "error": f"не прочитал локальные buildid: {exc}",
            "appId": SQUAD_DS_APP_ID,
            "appName": "Squad Dedicated Server",
            "steamBuildId": steam_bid,
            "servers": [],
            "anyStale": False,
        }
    # api.steamcmd.net often lags behind a real steamcmd pull. If every local
    # build is already ahead of the API number, treat API as lag — not "outdated".
    local_nums: list[int] = []
    for bid in local.values():
        try:
            local_nums.append(int(str(bid)))
        except ValueError:
            pass
    max_local = max(local_nums) if local_nums else 0
    steam_num = 0
    try:
        steam_num = int(steam_bid) if steam_bid else 0
    except ValueError:
        steam_num = 0
    api_lag = bool(steam_num and max_local and max_local > steam_num)
    effective_steam = str(max_local) if api_lag else (steam_bid or None)

    servers = []
    for k in KEYS:
        bid = local.get(k) or ""
        stale = False
        if effective_steam and bid:
            try:
                stale = int(bid) < int(effective_steam)
            except ValueError:
                stale = bid != effective_steam
        unknown = not bid
        servers.append(
            {
                "key": k,
                "buildId": bid or None,
                "stale": stale,
                "unknown": unknown,
            }
        )
    return {
        "ok": True,
        "appId": SQUAD_DS_APP_ID,
        "appName": "Squad Dedicated Server",
        "steamBuildId": effective_steam,
        "steamApiBuildId": steam_bid or None,
        "steamApiLag": api_lag,
        "steamTimeUpdated": remote.get("timeUpdated"),
        "steamError": remote.get("error"),
        "servers": servers,
        "anyStale": any(bool(s.get("stale")) for s in servers),
        "fetchedAt": remote.get("fetchedAt"),
    }


def server_update(key: str, target_build_id: str = "") -> dict:
    """SteamCMD update via startserverN.sh. Public → Seed later; no ModLoader on PB."""
    if not target_build_id:
        try:
            target_build_id = str(steam_remote_build().get("buildId") or "")
        except Exception:
            target_build_id = ""
    result = ssh_job(
        {
            "op": "server-update",
            "key": key,
            "targetBuildId": target_build_id,
        },
        timeout=90,
    )
    if isinstance(result, dict) and result.get("ok"):
        result = dict(result)
        if key in ("PB1", "PB2"):
            tip = "После старта: любая Seed-карта (ModLoader на паблике не нужен)."
        elif key in ("TR1", "TR2", "TR3", "TR4"):
            tip = "После старта: ModLoader_v1."
        else:
            tip = "После старта проверь карту в панели."
        prev = str(result.get("reply") or "").strip()
        result["reply"] = f"{prev} {tip}".strip() if prev else tip
        result["targetBuildId"] = target_build_id or result.get("targetBuildId")
    return result


def server_update_multi(keys: list[str]) -> dict:
    """Update selected servers (steamcmd app_update + start)."""
    ordered: list[str] = []
    seen: set[str] = set()
    for raw in keys:
        key = str(raw or "").strip().upper()
        if key not in KEYS or key in seen:
            continue
        seen.add(key)
        ordered.append(key)
    if not ordered:
        return {"ok": False, "error": "не выбраны сервера"}

    target = ""
    try:
        target = str(steam_remote_build().get("buildId") or "")
    except Exception:
        target = ""

    results: dict[str, dict] = {}
    for key in ordered:
        try:
            results[key] = server_update(key, target_build_id=target)
        except Exception as exc:
            results[key] = {"ok": False, "error": str(exc)}

    ok_keys = [k for k, v in results.items() if v.get("ok")]
    fail_keys = [k for k, v in results.items() if not v.get("ok")]
    bits = []
    if ok_keys:
        bits.append("update ок: " + ", ".join(ok_keys))
    if fail_keys:
        bits.append("ошибка: " + ", ".join(fail_keys))
    bits.append("прогресс % в панели")
    return {
        "ok": len(fail_keys) == 0 and len(ok_keys) > 0,
        "reply": "; ".join(bits) or "готово",
        "results": results,
        "targetBuildId": target or None,
        "updatingKeys": ok_keys,
    }


def _maybe_apply_default_after_update(key: str, result: dict) -> dict:
    """Once steamcmd finishes and process is up — Seed on PB, ModLoader on TR1–TR5."""
    if not result.get("ok") or not result.get("done"):
        return result
    if key not in DEFAULT_LAYER_AFTER_RESTART:
        return result
    started = result.get("startedAt")
    mark = Path(f"/tmp/bb-panelka-update-default-{key}")
    try:
        if mark.is_file() and mark.read_text(encoding="utf-8").strip() == str(started or ""):
            result = dict(result)
            result["defaultApplied"] = True
            return result
    except OSError:
        pass
    try:
        default = ensure_default_layer_after_restart(key)
    except Exception as exc:
        default = {"ok": False, "error": str(exc)}
    result = dict(result)
    result["defaultLayer"] = default
    result["defaultApplied"] = bool(isinstance(default, dict) and default.get("ok"))
    try:
        mark.write_text(str(started or ""), encoding="utf-8")
    except OSError:
        pass
    return result


def update_progress(key: str) -> dict:
    key = str(key or "").strip().upper()
    if key not in KEYS:
        return {"ok": False, "error": "нет такого сервера", "key": key}
    result = ssh_job({"op": "update-progress", "key": key}, timeout=25)
    if isinstance(result, dict):
        return _maybe_apply_default_after_update(key, result)
    return {"ok": False, "error": "плохой ответ progress", "key": key}


def update_progress_multi(keys: list[str]) -> dict:
    ordered: list[str] = []
    seen: set[str] = set()
    for raw in keys:
        key = str(raw or "").strip().upper()
        if key not in KEYS or key in seen:
            continue
        seen.add(key)
        ordered.append(key)
    if not ordered:
        return {"ok": True, "rows": [], "active": False}
    # Prefer one SSH round-trip when possible
    bundled = ssh_job(
        {"op": "update-progress-multi", "keys": ordered},
        timeout=40,
    )
    rows: list[dict] = []
    if isinstance(bundled, dict) and isinstance(bundled.get("rows"), list):
        for row in bundled["rows"]:
            if not isinstance(row, dict):
                continue
            k = str(row.get("key") or "").upper()
            rows.append(_maybe_apply_default_after_update(k, row) if k else row)
    else:
        for key in ordered:
            try:
                rows.append(update_progress(key))
            except Exception as exc:
                rows.append({"ok": False, "key": key, "error": str(exc)})
    any_active = any(
        r.get("ok") and not r.get("done") and not r.get("failed") for r in rows
    )
    return {"ok": True, "rows": rows, "active": any_active}


def status(only_key: str | None = None) -> dict:
    """Full grid or one server. UI loads per-key on click — avoid RCON storm."""
    want = [only_key] if only_key else list(KEYS)
    if only_key and only_key not in KEYS:
        return {"ok": False, "error": "bad server"}
    # Cache only for full grid; short TTL so panelka cards feel live (~5s poll).
    if not only_key and STATUS_CACHE.is_file():
        age = time.time() - STATUS_CACHE.stat().st_mtime
        if age < 4:
            try:
                cached = json.loads(STATUS_CACHE.read_text(encoding="utf-8"))
            except json.JSONDecodeError:
                cached = None
            if (
                isinstance(cached, dict)
                and cached.get("ok")
                and cached.get("servers")
                and len(cached.get("servers") or []) == len(KEYS)
            ):
                return cached
    data = ssh_job({"op": "status", "keys": want}, timeout=50 if not only_key else 25)
    servers = [_status_row(row) for row in (data.get("rows") or [])]
    by_key = {row["key"]: row for row in servers if row.get("key")}
    if only_key:
        row = by_key.get(only_key) or {
            "key": only_key,
            "name": only_key,
            "map": "нет ответа",
            "layer": "",
            "players": 0,
            "maxPlayers": 100,
            "queue": 0,
            "uptimeSec": None,
            "roundSec": None,
            "matchState": None,
            "nextLayer": "",
            "error": "нет ответа",
        }
        return {"ok": True, "servers": [row], "key": only_key}
    ordered = [by_key[k] for k in KEYS if k in by_key]
    for k in KEYS:
        if k not in by_key:
            ordered.append(
                {
                    "key": k,
                    "name": k,
                    "map": "нет ответа",
                    "layer": "",
                    "players": 0,
                    "maxPlayers": 100,
                    "queue": 0,
                    "uptimeSec": None,
                    "roundSec": None,
                    "matchState": None,
                    "error": "нет ответа",
                }
            )
    result = {"ok": True, "servers": ordered}
    if any(not row.get("error") for row in ordered):
        try:
            STATUS_CACHE.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
        except OSError:
            pass
    return result


PLAYER_RE = re.compile(
    r"ID:\s*(?P<id>\d+)\s*\|\s*Online IDs:\s*(?P<ids>.*?)\s*\|\s*Name:\s*(?P<name>.*?)\s*\|\s*Team ID:\s*(?P<team>[^|]+)\|\s*Party ID:\s*[^|]*\|\s*Squad ID:\s*(?P<squad>[^|]+)\|\s*Is Leader:\s*(?P<leader>[^|]+)\|\s*Role:\s*(?P<role>[^|]+?)(?:\s*\|\s*Vehicle:\s*(?P<vehicle>.*?))?\s*$",
    re.I | re.M,
)
SQUAD_TEAM_RE = re.compile(r"Team ID:\s*(\d+)\s*\((.+?)\)\s*-\s*Tickets:\s*(\d+)")
SQUAD_ROW_RE = re.compile(
    r"ID:\s*(\d+)\s*\|\s*Name:\s*(.*?)\s*\|\s*Size:\s*(\d+)\s*\|\s*Locked:\s*(True|False)",
    re.I,
)
ROLE_LABELS = {
    "SL": "СЛ",
    "Medic": "мед",
    "LAT": "ЛАТ",
    "HAT": "ХАТ",
    "Rifleman": "стрелок",
    "AR": "пул",
    "Grenadier": "грена",
    "Marksman": "маркс",
    "Sapper": "сапёр",
    "Raider": "рейд",
    "Crewman": "экипаж",
    "Pilot": "пилот",
    "Recruit": "рекрут",
    "MachineGunner": "пул",
    "Engineer": "инж",
    "Sniper": "снайп",
    "Scout": "скаут",
    "SLCrewman": "эк.сл",
    "SLPilot": "пил.сл",
    "CrewmanSL": "эк.сл",
    "PilotSL": "пил.сл",
}


def role_label(role: str) -> str:
    parts = [part for part in role.split("_") if part and not part.isdigit()]
    kind = parts[1] if len(parts) > 1 else (parts[0] if parts else "")
    return ROLE_LABELS.get(kind, "")


def short_vehicle(raw: str) -> str:
    text = (raw or "").strip()
    if not text or text.upper() in ("N/A", "NA", "NONE", "-"):
        return ""
    # "ZBD04A (Driver)" → "ZBD04A · вод"
    seat_map = {
        "driver": "вод",
        "passenger": "пас",
        "turret operator": "баш",
        "gunner": "стрел",
        "commander": "кмд",
    }
    seat = ""
    m = re.search(r"\(([^)]+)\)\s*$", text)
    if m:
        seat = seat_map.get(m.group(1).strip().lower(), m.group(1).strip()[:8])
        text = text[: m.start()].strip()
    text = text.replace("BP_", "").replace("_C", "")
    if len(text) > 18:
        text = text[:18]
    return f"{text} · {seat}" if seat else text


def parse_player_rows(text: str) -> list[dict]:
    rows = []
    for match in PLAYER_RE.finditer(text):
        name = match.group("name").strip()
        ids = match.group("ids") or ""
        steam_m = re.search(r"steam:\s*(7656\d{13})", ids, re.I)
        if not name or not steam_m:
            continue
        eos_m = re.search(r"eos:\s*([0-9a-f]{32})", ids, re.I)
        team = match.group("team").strip()
        squad = match.group("squad").strip()
        role = match.group("role").strip()
        vehicle_raw = (match.groupdict().get("vehicle") or "").strip()
        rows.append(
            {
                "id": int(match.group("id")),
                "name": name,
                "steamId": steam_m.group(1),
                "eosId": (eos_m.group(1) if eos_m else ""),
                "team": team if team in ("1", "2") else "",
                "squad": squad if squad.isdigit() else "",
                "leader": match.group("leader").strip().lower() == "true",
                "role": role_label(role),
                "vehicle": short_vehicle(vehicle_raw),
            }
        )
    rows.sort(key=lambda row: (row["team"] or "9", row["name"].lower()))
    return rows


def players(key: str) -> dict:
    data = ssh_job({"op": "players", "key": key})
    if data.get("ok") is False:
        return data
    return {"ok": True, "players": parse_player_rows(data.get("text") or "")}


def _norm_token(text: str) -> str:
    return re.sub(r"[^a-z0-9а-яё]+", "", (text or "").lower())


def _faction_matches_team(faction: str, team_name: str) -> bool:
    """Log faction is full English; ListSquads may be full or short."""
    fac = _norm_token(faction)
    team = _norm_token(team_name)
    if not fac or not team:
        return False
    if team == fac or team in fac or fac in team:
        return True
    aliases = {
        "westernprivatemilitarycontractors": ("wpmc", "чвк", "чвкстарое"),
        "armedforcesofukraine": ("afu", "ukraine", "украина", "всy", "всу"),
        "unitedstatesmarinecorps": ("usmc", "морскаяпехота"),
        "unitedstatesarmy": ("usa", "америка", "usarmy"),
        "russianairborneforces": ("vdv", "вдв"),
        "russiangroundforces": ("rgf", "россия", "rfa"),
        "britisharmedforces": ("baf", "england", "англия"),
        "canadianarmedforces": ("caf", "канада"),
        "australiandefenceforce": ("adf", "австралия"),
        "peoplesliberationarmy": ("pla", "китай"),
        "middleeasternalliance": ("mei", "талибы", "mea"),
        "irregularmilitiaforces": ("imf", "сербы"),
        "turkishlandforces": ("tlf", "турция"),
        "groundforcesofiran": ("gfi", "иран"),
        "canadianrebelforces": ("crf", "новаяканада"),
    }
    for full, shorts in aliases.items():
        if fac == full or full in fac or fac in full:
            if team in shorts or any(s in team for s in shorts):
                return True
        if team == full or any(team == s or s in team for s in shorts):
            if fac == full or full in fac or fac in full or any(s in fac for s in shorts):
                return True
    return False


def _attach_squad_creates(teams: dict[str, dict], creates: list) -> None:
    """Attach create clock/nick. Name in log stays 'Squad N' after rename — match by team+id."""
    if not creates:
        for team in teams.values():
            for squad in team["squads"]:
                lead = next((p for p in squad["players"] if p.get("leader")), None)
                if lead:
                    squad["creatorName"] = lead["name"]
                    squad["createdClock"] = ""
        return

    # Latest create per (teamId, squadId), preferring stronger signals.
    best_map: dict[tuple[str, str], tuple[int, dict]] = {}
    for row in creates:
        sid = str(row.get("id") or "")
        if not sid:
            continue
        for team in teams.values():
            team_id = str(team.get("id") or "")
            squad = next((s for s in team["squads"] if str(s.get("id")) == sid), None)
            if not squad:
                continue
            steams = {p.get("steamId") for p in squad["players"] if p.get("steamId")}
            nicks = {(p.get("name") or "").strip().lower() for p in squad["players"]}
            steam_ok = str(row.get("steamId") or "") in steams
            nick_ok = (str(row.get("nick") or "").strip().lower() in nicks) if row.get("nick") else False
            faction_ok = _faction_matches_team(str(row.get("faction") or ""), str(team.get("name") or ""))
            if not (faction_ok or steam_ok or nick_ok):
                continue
            score = 1
            if faction_ok:
                score += 2
            if steam_ok:
                score += 3
            if nick_ok:
                score += 2
            name_tok = _norm_token(str(row.get("name") or ""))
            squad_tok = _norm_token(str(squad.get("name") or ""))
            if name_tok and squad_tok and name_tok == squad_tok:
                score += 1
            key = (team_id, sid)
            prev = best_map.get(key)
            # Later log rows win on equal/higher score (creates are chronological).
            if not prev or score >= prev[0]:
                best_map[key] = (score, row)

    for team in teams.values():
        for squad in team["squads"]:
            hit = best_map.get((str(team.get("id") or ""), str(squad.get("id") or "")))
            if hit:
                row = hit[1]
                clock = str(row.get("clock") or "")
                # Prefer HH:MM for the roster header.
                squad["createdClock"] = clock[:5] if len(clock) >= 5 else clock
                squad["creatorName"] = str(row.get("nick") or "")[:48]
                squad["creatorSteamId"] = str(row.get("steamId") or "")[:32]
            else:
                lead = next((p for p in squad["players"] if p.get("leader")), None)
                if lead:
                    squad["creatorName"] = lead["name"]
                    squad["createdClock"] = ""


def _parse_roster_payload(data: dict) -> dict:
    if data.get("ok") is False:
        return data
    teams: dict[str, dict] = {}
    current = ""
    for line in (data.get("squads") or "").splitlines():
        team_m = SQUAD_TEAM_RE.search(line)
        if team_m:
            current = team_m.group(1)
            teams[current] = {
                "id": current,
                "name": team_m.group(2).strip(),
                "tickets": int(team_m.group(3)),
                "squads": [],
                "loose": [],
            }
            continue
        squad_m = SQUAD_ROW_RE.search(line)
        if squad_m and current:
            teams[current]["squads"].append(
                {
                    "id": squad_m.group(1),
                    "name": squad_m.group(2).strip() or f"Squad {squad_m.group(1)}",
                    "size": int(squad_m.group(3)),
                    "locked": squad_m.group(4).lower() == "true",
                    "players": [],
                    "createdClock": "",
                    "creatorName": "",
                }
            )
    staff = data.get("staff") if isinstance(data.get("staff"), dict) else {}
    health = data.get("health") if isinstance(data.get("health"), dict) else {}
    people = parse_player_rows(data.get("players") or "")
    # Если ListSquads пустой/упал — всё равно покажем людей по Team ID из ListPlayers.
    if not teams and people:
        for person in people:
            tid = str(person.get("team") or "")
            if tid not in ("1", "2") or tid in teams:
                continue
            teams[tid] = {
                "id": tid,
                "name": f"Команда {tid}",
                "tickets": 0,
                "squads": [],
                "loose": [],
            }
    by_squad = {(team["id"], squad["id"]): squad for team in teams.values() for squad in team["squads"]}
    for person in people:
        team = teams.get(person["team"])
        if not team:
            continue
        squad = by_squad.get((person["team"], person["squad"]))
        bucket = squad["players"] if squad else team["loose"]
        sid = person["steamId"]
        hp = str(health.get(sid) or "alive")
        if hp not in ("alive", "nok", "dead"):
            hp = "alive"
        rights = str(staff.get(sid) or "")
        if rights not in ("admin", "moderator", "camera"):
            rights = ""
        bucket.append(
            {
                "id": person["id"],
                "name": person["name"],
                "steamId": sid,
                "leader": person["leader"],
                "role": person["role"],
                "vehicle": person.get("vehicle") or "",
                "health": hp,
                "rights": rights,
            }
        )
    creates = data.get("squadCreates") if isinstance(data.get("squadCreates"), list) else []
    _attach_squad_creates(teams, creates)
    for team in teams.values():
        team["squads"].sort(key=lambda squad: int(squad["id"]))
        for squad in team["squads"]:
            squad["players"].sort(key=lambda person: (not person["leader"], person["name"].lower()))
        team["loose"].sort(key=lambda person: person["name"].lower())
        team["count"] = sum(len(squad["players"]) for squad in team["squads"]) + len(team["loose"])
    ordered = [teams[key_id] for key_id in ("1", "2") if key_id in teams]
    return {
        "ok": True,
        "teams": ordered,
        "ms": data.get("ms"),
        "cached": bool(data.get("cached")),
        "via": data.get("via") or "legacy",
    }


ONLINE_SNAP = Path("/tmp/bb-panelka-online")
LEAVES_LOG = Path("/tmp/bb-panelka-leaves")
# Жизнь записи в логе вышедших — 30 минут, потом строка вычищается.
LEAVES_TTL_SEC = 30 * 60
_leaves_lock = threading.Lock()


def _people_from_roster(result: dict) -> dict[str, str]:
    """steamId → nick from parsed roster teams."""
    out: dict[str, str] = {}
    for team in result.get("teams") or []:
        if not isinstance(team, dict):
            continue
        for squad in team.get("squads") or []:
            for person in (squad or {}).get("players") or []:
                sid = str((person or {}).get("steamId") or "").strip()
                nick = str((person or {}).get("name") or "").strip()
                if re.fullmatch(r"7656\d{13}", sid) and nick:
                    out[sid] = nick
        for person in team.get("loose") or []:
            sid = str((person or {}).get("steamId") or "").strip()
            nick = str((person or {}).get("name") or "").strip()
            if re.fullmatch(r"7656\d{13}", sid) and nick:
                out[sid] = nick
    return out


def _leave_row_ts(row: dict) -> float:
    """Epoch seconds from ts field or MSK `at` stamp."""
    from datetime import datetime, timedelta, timezone

    raw_ts = row.get("ts")
    try:
        ts = float(raw_ts)
        if ts > 1_000_000_000:
            return ts
    except (TypeError, ValueError):
        pass
    at = str(row.get("at") or "").strip()
    if not at:
        return 0.0
    msk = timezone(timedelta(hours=3))
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            return datetime.strptime(at, fmt).replace(tzinfo=msk).timestamp()
        except ValueError:
            continue
    return 0.0


def _read_leave_rows(log_path: Path) -> list[dict]:
    if not log_path.is_file():
        return []
    try:
        lines = log_path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    rows: list[dict] = []
    for line in lines:
        line = line.strip()
        if not line:
            continue
        try:
            row = json.loads(line)
        except Exception:
            continue
        if not isinstance(row, dict):
            continue
        sid = str(row.get("steamId") or "").strip()
        if not re.fullmatch(r"7656\d{13}", sid):
            continue
        rows.append(row)
    return rows


def _purge_leave_rows(rows: list[dict], now_ts: float | None = None) -> list[dict]:
    """Keep only entries younger than LEAVES_TTL_SEC."""
    cutoff = (now_ts if now_ts is not None else time.time()) - LEAVES_TTL_SEC
    kept: list[dict] = []
    for row in rows:
        ts = _leave_row_ts(row)
        if ts <= 0 or ts < cutoff:
            continue
        kept.append(row)
    return kept


def _write_leave_rows(log_path: Path, rows: list[dict]) -> None:
    try:
        if not rows:
            if log_path.is_file():
                log_path.write_text("", encoding="utf-8")
            return
        log_path.write_text(
            "\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n",
            encoding="utf-8",
        )
    except OSError:
        pass


def _track_roster_leaves(key: str, result: dict) -> None:
    """Diff online set → append leave rows. First snapshot = baseline, no leaves."""
    if not result.get("ok"):
        return
    now_map = _people_from_roster(result)
    # Empty roster while rcon died — don't mark the whole server as left.
    if not now_map and result.get("via", "").startswith("legacy"):
        err = str(result.get("error") or "")
        if "rcon" in err.lower() or "closed" in err.lower():
            return
    ONLINE_SNAP.mkdir(parents=True, exist_ok=True)
    LEAVES_LOG.mkdir(parents=True, exist_ok=True)
    snap_path = ONLINE_SNAP / f"{key}.json"
    log_path = LEAVES_LOG / f"{key}.jsonl"
    with _leaves_lock:
        prev: dict[str, str] = {}
        if snap_path.is_file():
            try:
                raw = json.loads(snap_path.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    prev = {
                        str(k): str(v)
                        for k, v in raw.items()
                        if re.fullmatch(r"7656\d{13}", str(k))
                    }
            except Exception:
                prev = {}
        # First successful sighting — seed only.
        if not prev:
            try:
                snap_path.write_text(json.dumps(now_map, ensure_ascii=False), encoding="utf-8")
            except OSError:
                pass
            # всё равно подчистим протухший лог
            _write_leave_rows(log_path, _purge_leave_rows(_read_leave_rows(log_path)))
            return
        left_ids = [sid for sid in prev if sid not in now_map]
        from datetime import datetime, timedelta, timezone

        now = time.time()
        msk = timezone(timedelta(hours=3))
        stamp = datetime.now(msk).strftime("%Y-%m-%d %H:%M:%S")
        rows = _purge_leave_rows(_read_leave_rows(log_path), now)
        if left_ids:
            for sid in left_ids:
                rows.append(
                    {
                        "at": stamp,
                        "ts": now,
                        "steamId": sid,
                        "nick": prev.get(sid) or sid,
                        "source": "roster",
                    }
                )
        _write_leave_rows(log_path, rows)
        try:
            snap_path.write_text(json.dumps(now_map, ensure_ascii=False), encoding="utf-8")
        except OSError:
            pass


def leaves(key: str, limit: int = 80) -> dict:
    """Запись вышедших за последние 30 мин (newest first). Не пересобирается из БД."""
    LEAVES_LOG.mkdir(parents=True, exist_ok=True)
    log_path = LEAVES_LOG / f"{key}.jsonl"
    with _leaves_lock:
        raw_rows = _read_leave_rows(log_path)
        kept = _purge_leave_rows(raw_rows)
        if len(kept) != len(raw_rows):
            _write_leave_rows(log_path, kept)
    # newest first
    kept_sorted = sorted(kept, key=_leave_row_ts, reverse=True)
    out: list[dict] = []
    last = ""
    for row in kept_sorted:
        sid = str(row.get("steamId") or "").strip()
        at = str(row.get("at") or "")
        key_d = f"{sid}|{at[:16]}"
        if key_d == last:
            continue
        last = key_d
        out.append(
            {
                "at": at,
                "steamId": sid,
                "nick": str(row.get("nick") or sid)[:64],
                "steamUrl": f"https://steamcommunity.com/profiles/{sid}",
                "source": str(row.get("source") or "roster"),
            }
        )
        if len(out) >= limit:
            break
    return {"ok": True, "leaves": out, "key": key, "ttlMin": 30}


def _roster_cache_path(key: str) -> Path:
    return ROSTER_CACHE_DIR / f"{key}.json"


def _read_roster_disk_cache(key: str, max_age: float) -> dict | None:
    path = _roster_cache_path(key)
    try:
        age = time.time() - path.stat().st_mtime
        if age < 0 or age > max_age:
            return None
        data = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(data, dict) or not data.get("ok"):
            return None
        out = dict(data)
        out["cached"] = True
        out["cacheAge"] = round(age, 2)
        return out
    except Exception:
        return None


def _write_roster_disk_cache(key: str, result: dict) -> None:
    if not result.get("ok"):
        return
    people = _people_from_roster(result)
    if not people:
        # Не затираем живой кэш пустым ответом (ложный ListPlayers).
        prev = _read_roster_disk_cache(key, ROSTER_STALE_TTL)
        if prev and _people_from_roster(prev):
            return
        # Даже без свежего prev — не пишем пустоту поверх файла, если в нём ещё люди.
        try:
            path = _roster_cache_path(key)
            if path.is_file():
                raw = json.loads(path.read_text(encoding="utf-8"))
                if isinstance(raw, dict) and _people_from_roster(raw):
                    return
        except Exception:
            pass
    try:
        ROSTER_CACHE_DIR.mkdir(parents=True, exist_ok=True)
        path = _roster_cache_path(key)
        tmp = path.with_suffix(".tmp")
        payload = {
            "ok": True,
            "teams": result.get("teams") or [],
            "ms": result.get("ms"),
            "via": result.get("via") or "agent",
        }
        tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
        tmp.replace(path)
    except Exception:
        pass


def roster(key: str) -> dict:
    """Fast path: plaza disk cache → game-host agent. Dedup parallel polls."""
    hit = _read_roster_disk_cache(key, ROSTER_CACHE_TTL)
    if hit is not None:
        return hit

    with _roster_inflight_lock:
        ev = _roster_inflight.get(key)
        if ev is not None:
            waiter = ev
        else:
            waiter = None
            _roster_inflight[key] = threading.Event()
    if waiter is not None:
        waiter.wait(timeout=25)
        cached = _roster_inflight_result.get(key)
        if cached:
            return cached
        stale = _read_roster_disk_cache(key, ROSTER_STALE_TTL)
        if stale is not None:
            return stale
    try:
        try:
            raw = agent_request("GET", f"/roster?key={key}&light=1", timeout=22)
            raw["via"] = "agent"
            result = _parse_roster_payload(raw)
        except Exception as agent_err:
            # Prefer last good plaza cache over empty/error while SSH flaps.
            stale = _read_roster_disk_cache(key, ROSTER_STALE_TTL)
            if stale is not None:
                stale["stale"] = True
                stale["via"] = f"stale:{type(agent_err).__name__}"
                return stale
            # fallback legacy REMOTE (still safe)
            data = ssh_job({"op": "roster", "key": key})
            data["via"] = f"legacy:{type(agent_err).__name__}"
            result = _parse_roster_payload(data)
        if result.get("ok"):
            try:
                _track_roster_leaves(key, result)
            except Exception:
                pass
            _write_roster_disk_cache(key, result)
        else:
            stale = _read_roster_disk_cache(key, ROSTER_STALE_TTL)
            if stale is not None:
                stale["stale"] = True
                return stale
        _roster_inflight_result[key] = result
        return result
    finally:
        with _roster_inflight_lock:
            done = _roster_inflight.pop(key, None)
            if done:
                done.set()


def layers(key: str = "") -> dict:
    job = {"op": "layers"}
    if key:
        job["key"] = key
    data = ssh_job(job, timeout=55)
    if data.get("ok") is False:
        return data
    text = data.get("text") or ""
    grouped: dict[str, list[str]] = {
        "SQ": [],
        "JENSEN": [],
        **{name: [] for name in MODS},
    }
    by_id = {mod_id: name for name, mod_id in MODS.items()}
    seen: set[tuple[str, str]] = set()
    for line in text.splitlines():
        raw = line.strip()
        if not raw or raw.lower().startswith("list of"):
            continue
        match = re.match(r"^(\S+)\s+\((\d+)\)\s*$", raw)
        if match:
            layer, mod_id = match.group(1), match.group(2)
            mode = by_id.get(mod_id)
            if not mode or (mode, layer) in seen:
                continue
            seen.add((mode, layer))
            grouped[mode].append(layer)
            continue
        if not LAYER_ID_RE.fullmatch(raw):
            continue
        if any(skip in raw for skip in SKIP_VANILLA):
            continue
        bucket = "JENSEN" if JENSEN_LAYER_RE.match(raw) else "SQ"
        if (bucket, raw) in seen:
            continue
        seen.add((bucket, raw))
        grouped[bucket].append(raw)
    for name in grouped:
        grouped[name].sort()
    if "LOADER" in grouped and "ModLoader_v1" in grouped["LOADER"]:
        rest = [x for x in grouped["LOADER"] if x != "ModLoader_v1"]
        grouped["LOADER"] = ["ModLoader_v1", *rest]
    return {
        "ok": True,
        "modes": grouped,
        "factions": [{"id": k, "label": v} for k, v in FACTIONS.items()],
        "decks": list(DECKS),
    }


def _clean_reason(raw: str, limit: int = 120) -> str:
    text = re.sub(r"[\r\n\t]+", " ", raw or "")
    text = re.sub(r"\s+", " ", text).strip()
    return text[:limit]


def _extra_payload() -> dict:
    raw = os.environ.get("PANELKA_JSON") or ""
    if not raw:
        return {}
    try:
        data = json.loads(raw)
    except json.JSONDecodeError:
        return {}
    return data if isinstance(data, dict) else {}


def _unit_token(faction: str, deck: str) -> str:
    faction = faction.strip().upper()
    deck = deck.strip()
    if not faction:
        return ""
    if faction not in FACTIONS:
        raise SystemExit("неизвестная фракция")
    if deck:
        if deck not in DECKS:
            raise SystemExit("неизвестная дека")
        return f"{faction}+{deck}"
    return faction


def command(key: str, action: str, layer: str, steam_id: str) -> dict:
    extra = _extra_payload()
    # Кик/бан: длинные причины (правило про ник) — до 240; warn отдельно короче.
    reason = _clean_reason(str(extra.get("reason") or ""), 240)
    duration = str(extra.get("duration") or "").strip()
    by_nick = _clean_reason(str(extra.get("byNick") or "панель"), 32)
    by_steam = str(extra.get("bySteamId") or "")
    target_name = _clean_reason(str(extra.get("targetName") or ""), 48)
    action_log = None
    if action == "restart":
        cmd = "AdminRestartMatch"
    elif action == "end":
        cmd = "AdminEndMatch"
    elif action in ("change-now", "change-next"):
        unit1 = _unit_token(str(extra.get("faction1") or ""), str(extra.get("deck1") or ""))
        unit2 = _unit_token(str(extra.get("faction2") or ""), str(extra.get("deck2") or ""))
        parts = [layer]
        if unit1 and unit2:
            if unit1.split("+", 1)[0] == unit2.split("+", 1)[0]:
                raise SystemExit("фракции команд должны отличаться")
            parts.extend([unit1, unit2])
        elif unit1 or unit2:
            raise SystemExit("укажи фракции для обеих команд")
        verb = "AdminChangeLayer" if action == "change-now" else "AdminSetNextLayer"
        cmd = " ".join([verb, *parts])
    elif action == "kick":
        why = reason or "panelka"
        why = f"[{by_nick}] {why}"
        cmd = f"AdminKick {steam_id} {why}"
        action_log = {"kind": "kick", "reason": why}
    elif action == "ban":
        if not reason:
            raise SystemExit("нужна причина")
        if not re.fullmatch(r"0|\d+[mhd]", duration, re.I):
            raise SystemExit("срок: 30m / 1h / 1d / 0")
        why = f"[{by_nick}] {reason}"
        # Squad AdminBan BanLength = days (int) or 0 forever.
        # Panel uses 30m/1h/1d — convert; short bans floor to 1d for the RCON
        # command, exact ttl lives in Bans.cfg via ban-ensure meta.
        ban_days = "0"
        if duration != "0":
            dm = re.fullmatch(r"(\d+)([mhd])", duration, re.I)
            if dm:
                n = int(dm.group(1))
                unit = dm.group(2).lower()
                ban_days = str(max(1, n if unit == "d" else 1))
        cmd = f"AdminBan {steam_id} {ban_days} {why}"
        action_log = {"kind": "ban", "reason": why, "duration": duration}
    elif action == "team":
        cmd = f"AdminForceTeamChange {steam_id}"
        action_log = {"kind": "team", "reason": "перекинул команду"}
    elif action == "unsquad":
        cmd = f"AdminRemovePlayerFromSquad {steam_id}"
        action_log = {"kind": "unsquad", "reason": "выгнал с отряда"}
    elif action in ("disband-squad", "rename-squad"):
        team_id = str(extra.get("teamId") or "").strip()
        squad_id = str(extra.get("squadId") or "").strip()
        squad_name = _clean_reason(str(extra.get("squadName") or ""), 48)
        if team_id not in ("1", "2") or not re.fullmatch(r"\d{1,3}", squad_id):
            raise SystemExit("укажи команду и номер отряда")
        if action == "disband-squad":
            cmd = f"AdminDisbandSquad {team_id} {squad_id}"
            action_log = {
                "kind": "disband",
                "reason": f"распустил отряд {squad_id}"
                + (f" «{squad_name}»" if squad_name else ""),
            }
        else:
            cmd = f"AdminRenameSquad {team_id} {squad_id}"
            action_log = {
                "kind": "rename",
                "reason": f"сбросил имя отряда {squad_id}"
                + (f" «{squad_name}»" if squad_name else ""),
            }
        if not target_name:
            target_name = squad_name or f"Squad {squad_id}"
    elif action == "warn":
        msg = reason or _clean_reason(layer, 160)
        if not msg:
            raise SystemExit("напиши сообщение игроку")
        msg = f"[{by_nick}] {msg}"
        # Squad AdminWarn ломается на слишком длинных UTF-8 строках
        if len(msg.encode("utf-8")) > 140:
            msg = msg.encode("utf-8")[:140].decode("utf-8", "ignore").rstrip()
        cmd = f"AdminWarn {steam_id} {msg}"
        action_log = {"kind": "warn", "reason": msg}
    elif action == "say":
        text = _clean_reason(layer, 160)
        if not text:
            raise SystemExit("напиши короткое сообщение")
        cmd = f"AdminBroadcast {text}"
    else:
        raise SystemExit("bad action")
    from datetime import datetime, timedelta, timezone

    msk = timezone(timedelta(hours=3))
    now = datetime.now(msk)
    # Prefer agent P0 queue for instant moderation commands.
    try:
        data = agent_request(
            "POST",
            "/cmd",
            {"key": key, "command": cmd},
            timeout=22,
        )
        if data.get("ok") is False:
            raise RuntimeError(data.get("error") or "agent cmd fail")
        reply = (data.get("text") or "").strip()
        via = "agent"
    except Exception:
        job: dict = {"op": "cmd", "key": key, "command": cmd}
        if action_log:
            job["actionLog"] = {
                **action_log,
                "key": key,
                "steamId": steam_id,
                "name": target_name,
                "byNick": by_nick,
                "bySteamId": by_steam,
                "date": now.strftime("%Y-%m-%d"),
                "clock": now.strftime("%H:%M:%S"),
            }
        data = ssh_job(job)
        if data.get("ok") is False:
            return data
        reply = (data.get("text") or "").strip()
        via = "legacy"
        action_log = None  # already logged by REMOTE
    # AdminBan often writes cfg / returns ok but does NOT drop the live
    # session: Squad matches the connected player by EOS, while the panel
    # bans Steam. Kick Steam first, then EOS + slot. Do this before the
    # staff log: the log SSH used to sit between ban and kick for 10–15s.
    if action == "ban" and steam_id:
        kick_why = f"[{by_nick}] {reason}" if reason else f"[{by_nick}] ban"
        kick_ids = [steam_id]

        def _kick_one(kid: str) -> str:
            kick_cmd = f"AdminKick {kid} {kick_why}"
            try:
                kick_data = agent_request(
                    "POST",
                    "/cmd",
                    {"key": key, "command": kick_cmd},
                    timeout=12,
                )
                if kick_data.get("ok") is False:
                    raise RuntimeError(kick_data.get("error") or "kick fail")
                return (kick_data.get("text") or "").strip()
            except Exception:
                try:
                    kick_data = ssh_job(
                        {"op": "cmd", "key": key, "command": kick_cmd}, timeout=12
                    )
                    return (kick_data.get("text") or "").strip()
                except Exception:
                    return ""

        kick_bits = []
        first_kick = _kick_one(steam_id)
        if first_kick:
            kick_bits.append(first_kick)
        try:
            lp = agent_request(
                "POST",
                "/cmd",
                {"key": key, "command": "ListPlayers"},
                timeout=8,
            )
            live_text = (lp.get("text") or "") if isinstance(lp, dict) else ""
            if not live_text:
                raise RuntimeError("empty ListPlayers")
        except Exception:
            live_text = ""
        for row in parse_player_rows(live_text):
            if str(row.get("steamId") or "") != steam_id:
                continue
            eos = str(row.get("eosId") or "").strip()
            slot = str(row.get("id") or "").strip()
            if eos and eos not in kick_ids:
                kick_ids.append(eos)
            if slot and slot not in kick_ids:
                kick_ids.append(slot)
            break
        for kid in kick_ids:
            if kid == steam_id:
                continue
            kick_reply = _kick_one(kid)
            if kick_reply:
                kick_bits.append(kick_reply)
        if kick_bits:
            reply = ((reply or "") + " | kick: " + " ; ".join(kick_bits)).strip(" |")
        elif reply:
            reply = reply + " | kick sent"
        else:
            reply = "бан + кик ушли на сервер"
    if action_log and via == "agent":
        # Пишем журнал после кика, чтобы бан не ждал SSH до снятия игрока.
        try:
            ssh_job(
                {
                    "op": "cmd",
                    "key": key,
                    "command": "ShowCurrentMap",
                    "actionLog": {
                        **action_log,
                        "key": key,
                        "steamId": steam_id,
                        "name": target_name,
                        "byNick": by_nick,
                        "bySteamId": by_steam,
                        "date": now.strftime("%Y-%m-%d"),
                        "clock": now.strftime("%H:%M:%S"),
                    },
                },
                timeout=8,
            )
        except Exception:
            pass
    # Смена карты: пустой RCON-reply ≠ «уже сменилось». Дожидаемся ShowCurrentMap.
    if action == "change-now" and layer:
        shown = ""
        verified = False
        for wait in (8, 10, 12, 12):
            time.sleep(wait)
            shown = _show_current_map(key)
            if _map_matches_wanted(shown, layer):
                verified = True
                break
        if verified:
            reply = f"карта сменена → {layer}"
            if shown:
                reply += f" · {shown}"
        else:
            # RCON часто принимает ChangeLayer, а слой ещё грузится 20–40с.
            hint = (reply or "").strip() or "ChangeLayer принят"
            reply = (
                f"{hint}. Карта ещё грузится (обычно 20–40 сек). "
                f"Сейчас: {shown or 'сервер молчит — обнови статус через минуту'}."
            )
        try:
            if STATUS_CACHE.is_file():
                STATUS_CACHE.unlink()
        except OSError:
            pass
        return {
            "ok": True,
            "reply": reply,
            "via": via,
            "ms": data.get("ms"),
            "verified": verified,
            "shown": shown or None,
            "layer": layer,
        }
    if action == "change-next" and layer:
        reply = (
            (reply or "").strip()
            or f"AdminSetNextLayer {layer}"
        )
        reply = (
            f"{reply}. Текущая карта НЕ сменится сейчас — слой встанет "
            f"после конца раунда ({layer})."
        )
        return {"ok": True, "reply": reply, "via": via, "ms": data.get("ms"), "layer": layer}
    return {"ok": True, "reply": reply or "команда ушла на сервер", "via": via, "ms": data.get("ms")}


def player_card(key: str, steam_id: str, name: str) -> dict:
    data = ssh_job(
        {
            "op": "player-card",
            "key": key,
            "steamId": steam_id,
            "name": name,
        }
    )
    if data.get("ok") is False:
        return data
    return {
        "ok": True,
        "chat": data.get("chat") or [],
        "teamkills": data.get("teamkills") or [],
        "punishments": data.get("punishments") or [],
    }


def player_ip_lookup(steam_id: str) -> dict:
    return ssh_job({"op": "player-ip", "steamId": steam_id}, timeout=25)


def player_ips_rebuild() -> dict:
    """Rebuild steam→IP map from PostLogin on game host (admin geo)."""
    return ssh_job({"op": "player-ips-rebuild"}, timeout=90)


def parse_mod_id(raw: str) -> str:
    text = (raw or "").strip()
    match = re.search(r"(?:[?&]id=|/filedetails/\?id=)(\d{5,12})", text, re.I)
    if match:
        return match.group(1)
    if re.fullmatch(r"\d{5,12}", text):
        return text
    raise SystemExit("нужен ID мода или ссылка Steam Workshop")


def _workshop_page_details(mid: str) -> dict:
    """Hidden Workshop items answer the API with result 9. The public page still has the date."""
    cache_path = Path("/tmp/bb-workshop-page.json")
    cached: dict = {}
    try:
        cached = json.loads(cache_path.read_text(encoding="utf-8"))
    except Exception:
        cached = {}
    hit = cached.get(mid) if isinstance(cached, dict) else None
    cached_row = None
    if isinstance(hit, dict) and hit.get("timeUpdated"):
        cached_row = {
            "title": str(hit.get("title") or mid),
            "timeUpdated": int(hit.get("timeUpdated") or 0),
            "timeCreated": int(hit.get("timeCreated") or 0),
            "banned": 0,
        }
        if time.time() - float(hit.get("at") or 0) < 1800:
            return cached_row
    try:
        from urllib.request import Request, urlopen
    except ImportError:
        return {}
    req = Request(
        f"https://steamcommunity.com/sharedfiles/filedetails/?id={mid}",
        headers={"User-Agent": "Mozilla/5.0"},
    )
    html = ""
    for attempt in range(2):
        try:
            with urlopen(req, timeout=20) as resp:
                html = resp.read().decode("utf-8", "replace")
            break
        except Exception:
            if attempt == 0:
                time.sleep(2)
                continue
            return cached_row or {}
    if not html:
        return cached_row or {}
    title = ""
    title_match = re.search(r'class="workshopItemTitle"[^>]*>([^<]+)', html)
    if title_match:
        title = title_match.group(1).strip()[:80]
    stamps = re.findall(r'class="detailsStatRight">([^<]+)', html)
    updated = _parse_workshop_stamp(stamps[-1]) if stamps else 0
    created = _parse_workshop_stamp(stamps[-2]) if len(stamps) >= 2 else 0
    if not title and not updated:
        return {}
    row = {
        "title": title or mid,
        "timeUpdated": updated,
        "timeCreated": created,
        "banned": 0,
    }
    if updated:
        cached[mid] = {**row, "at": time.time()}
        try:
            cache_path.write_text(json.dumps(cached), encoding="utf-8")
        except Exception:
            pass
    return row


def _parse_workshop_stamp(raw: str) -> int:
    text = re.sub(r"\s+", " ", (raw or "").strip())
    match = re.match(
        r"(\d{1,2}) ([A-Za-z]{3})(?:,? (\d{4}))? @ (\d{1,2}):(\d{2})(am|pm)",
        text,
        re.I,
    )
    if not match:
        return 0
    months = {
        "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
        "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
    }
    month = months.get(match.group(2).lower())
    if not month:
        return 0
    day = int(match.group(1))
    year = int(match.group(3) or 0)
    hour = int(match.group(4)) % 12
    if match.group(6).lower() == "pm":
        hour += 12
    minute = int(match.group(5))
    now = time.gmtime()
    if not year:
        year = now.tm_year
        if (month, day) > (now.tm_mon, now.tm_mday + 1):
            year -= 1
    try:
        return int(time.mktime((year, month, day, hour, minute, 0, 0, 0, -1)))
    except Exception:
        return 0


def workshop_details(ids: list[str]) -> dict[str, dict]:
    if not ids:
        return {}
    try:
        from urllib.parse import urlencode
        from urllib.request import Request, urlopen
    except ImportError:
        return {}
    payload = [("itemcount", str(len(ids)))]
    for index, mid in enumerate(ids):
        payload.append((f"publishedfileids[{index}]", mid))
    req = Request(
        "https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/",
        data=urlencode(payload).encode("utf-8"),
        method="POST",
    )
    out: dict[str, dict] = {}
    try:
        with urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read().decode("utf-8", "replace"))
    except Exception:
        data = {}
    for row in ((data.get("response") or {}).get("publishedfiledetails") or []):
        mid = str(row.get("publishedfileid") or "")
        if not mid or int(row.get("result") or 0) != 1:
            continue
        out[mid] = {
            "title": str(row.get("title") or "")[:80],
            "timeUpdated": int(row.get("time_updated") or 0),
            "timeCreated": int(row.get("time_created") or 0),
            "banned": int(row.get("banned") or 0),
        }
    for mid in ids:
        row = out.get(mid) or {}
        if row.get("timeUpdated"):
            continue
        page = _workshop_page_details(mid)
        if page:
            out[mid] = page
    return out


def mods_list(key: str) -> dict:
    data = ssh_job({"op": "mods", "key": key}, timeout=40)
    if data.get("ok") is False:
        return data
    rows = list(data.get("mods") or [])
    details = workshop_details([str(row.get("id")) for row in rows if row.get("id")])
    enriched = []
    for row in rows:
        mid = str(row.get("id"))
        steam = details.get(mid) or {}
        local_updated = int(row.get("localUpdated") or 0)
        steam_updated = int(steam.get("timeUpdated") or 0)
        enriched.append(
            {
                "id": mid,
                "title": steam.get("title") or row.get("title") or mid,
                "localUpdated": local_updated,
                "steamUpdated": steam_updated,
                "needsUpdate": bool(steam_updated and local_updated and steam_updated > local_updated + 26 * 3600),
                "versionKnown": bool(steam_updated and local_updated),
                "inLoadOrder": bool(row.get("inLoadOrder")),
            }
        )
    return {"ok": True, "mods": enriched, "order": data.get("order") or []}


def mod_install(key: str, raw: str) -> dict:
    mid = parse_mod_id(raw)
    meta = workshop_details([mid]).get(mid) or {"publishedfileid": mid}
    # remap steam fields for info.json like the bot expects
    info = {
        "publishedfileid": mid,
        "title": meta.get("title") or mid,
        "time_updated": int(meta.get("timeUpdated") or int(time.time())),
        "time_created": int(meta.get("timeCreated") or 0),
    }
    data = ssh_job(
        {"op": "mod-install", "key": key, "modId": mid, "meta": info},
        timeout=420,
    )
    return data


def mod_remove(key: str, raw: str) -> dict:
    mid = parse_mod_id(raw)
    return ssh_job({"op": "mod-remove", "key": key, "modId": mid}, timeout=40)


def _wait_rcon_ready(key: str, wait_sec: float = 240.0) -> dict:
    deadline = time.time() + max(45.0, float(wait_sec))
    last_err = ""
    while time.time() < deadline:
        try:
            out = ssh_job(
                {"op": "cmd", "key": key, "command": "ShowCurrentMap"},
                timeout=25,
            )
            if out.get("ok") and str(out.get("text") or "").strip():
                return {"ok": True, "text": str(out.get("text") or "").strip()}
            last_err = str(out.get("error") or out.get("text") or "empty")
        except Exception as exc:
            last_err = str(exc)
        time.sleep(5)
    return {"ok": False, "error": f"RCON not ready: {last_err}"}


def _show_current_map(key: str) -> str:
    try:
        out = agent_request(
            "POST", "/cmd", {"key": key, "command": "ShowCurrentMap"}, timeout=22
        )
        text = str((out or {}).get("text") or "").strip()
        if text:
            return text
    except Exception:
        pass
    try:
        out = ssh_job({"op": "cmd", "key": key, "command": "ShowCurrentMap"}, timeout=25)
        return str((out or {}).get("text") or "").strip()
    except Exception:
        return ""


def _map_matches_wanted(text: str, wanted: str) -> bool:
    t = (text or "").lower()
    w = (wanted or "").lower()
    if not t or not w:
        return False
    if w in t:
        return True
    if w == "seed" or w.endswith("_seed_v1"):
        return bool(re.search(r"_seed_v\d+", t, re.I))
    if "modloader" in w:
        return "modloader" in t
    return False


def _write_default_layer_result(key: str, payload: dict) -> None:
    try:
        Path(f"/tmp/bb-panelka-default-layer-{key}.json").write_text(
            json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
    except OSError:
        pass
    try:
        if STATUS_CACHE.is_file():
            STATUS_CACHE.unlink()
    except OSError:
        pass


def _change_layer_with_verify(
    key: str,
    chosen: str,
    *,
    attempts: int = 6,
    settle_sec: float = 20.0,
    retry_sleep: float = 12.0,
) -> dict:
    """AdminChangeLayer with settle + retries + ShowCurrentMap verify."""
    attempts = max(1, int(attempts))
    last: dict = {"ok": False, "error": "no attempts", "layer": chosen, "key": key}
    if settle_sec > 0:
        time.sleep(settle_sec)
    for i in range(attempts):
        try:
            ch = command(key, "change-now", chosen, "")
        except Exception as exc:
            ch = {"ok": False, "error": str(exc)}
        if not isinstance(ch, dict):
            ch = {"ok": False, "error": "bad change reply"}
        ch = dict(ch)
        ch["layer"] = chosen
        ch["key"] = key
        ch["attempt"] = i + 1
        time.sleep(8 if i == 0 else 6)
        shown = _show_current_map(key)
        ch["shown"] = shown
        if _map_matches_wanted(shown, chosen):
            ch["ok"] = True
            ch["verified"] = True
            return ch
        ch["ok"] = False
        ch["verified"] = False
        ch["error"] = ch.get("error") or f"map still not {chosen}"
        last = ch
        if i + 1 < attempts:
            time.sleep(retry_sleep)
    return last


def ensure_pb1_seed_after_restart(
    layer: str = "",
    wait_sec: float = 240.0,
    key: str = "PB1",
) -> dict:
    """Canon: after PB1/PB2 restart put a Seed-mode map (see pb1-restart-seed.mdc)."""
    pub = key if key in ("PB1", "PB2") else "PB1"
    ready = _wait_rcon_ready(pub, wait_sec=wait_sec)
    if not ready.get("ok"):
        out = dict(ready)
        out["key"] = pub
        _write_default_layer_result(pub, out)
        return out

    chosen = (layer or "").strip()
    if not chosen or not LAYER_ID_RE.fullmatch(chosen):
        chosen = "Sanxian_Seed_v1"
        try:
            layers_raw = ssh_job({"op": "layers", "key": pub}, timeout=60)
            text = str(layers_raw.get("text") or "")
            seeds = sorted(
                {
                    m.group(0)
                    for m in re.finditer(
                        r"\b[A-Za-z0-9]+(?:_[A-Za-z0-9]+)*_Seed_v\d+\b", text
                    )
                }
            )
            if seeds:
                chosen = (
                    "Sanxian_Seed_v1"
                    if "Sanxian_Seed_v1" in seeds
                    else seeds[0]
                )
        except Exception:
            pass

    result = _change_layer_with_verify(pub, chosen)
    _write_default_layer_result(pub, result)
    return result


def ensure_tr_loader_after_restart(
    key: str = "TR1",
    layer: str = "ModLoader_v1",
    wait_sec: float = 240.0,
) -> dict:
    """Canon: after any TR1–TR4 restart put ModLoader_v1 (HitZone / stats init)."""
    key = str(key or "").strip().upper()
    if key not in ("TR1", "TR2", "TR3", "TR4"):
        return {"ok": False, "error": f"not a TR server: {key}"}
    ready = _wait_rcon_ready(key, wait_sec=wait_sec)
    if not ready.get("ok"):
        out = dict(ready)
        out["key"] = key
        out["layer"] = "ModLoader_v1"
        _write_default_layer_result(key, out)
        return out

    chosen = (layer or "").strip() or "ModLoader_v1"
    if not LAYER_ID_RE.fullmatch(chosen):
        chosen = "ModLoader_v1"
    result = _change_layer_with_verify(key, chosen)
    _write_default_layer_result(key, result)
    return result


def ensure_tr1_loader_after_restart(
    layer: str = "ModLoader_v1",
    wait_sec: float = 240.0,
) -> dict:
    """Legacy alias — TR1 only."""
    return ensure_tr_loader_after_restart(key="TR1", layer=layer, wait_sec=wait_sec)


def ensure_default_layer_after_restart(key: str) -> dict | None:
    """Apply post-restart default map for servers that have one."""
    key = str(key or "").strip().upper()
    if key in ("PB1", "PB2"):
        return ensure_pb1_seed_after_restart(key=key)
    if key in ("TR1", "TR2", "TR3", "TR4"):
        return ensure_tr_loader_after_restart(key=key)
    return None


def _queue_ensure_default_layer(key: str) -> dict:
    """Detached ensure so Next.js timeout cannot SIGKILL mid-wait."""
    key = str(key or "").strip().upper()
    wanted = DEFAULT_LAYER_AFTER_RESTART.get(key)
    if not wanted:
        return {"ok": False, "error": "no default layer", "key": key}
    script = Path(__file__).resolve()
    log_path = f"/tmp/bb-panelka-default-layer-{key}.log"
    try:
        log_f = open(log_path, "ab", buffering=0)
    except OSError:
        log_f = subprocess.DEVNULL
    try:
        subprocess.Popen(
            [sys.executable, str(script), "ensure-default-layer", key],
            stdout=log_f,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            start_new_session=True,
            cwd=str(script.parent),
            env={**os.environ},
        )
    except Exception as exc:
        return {"ok": False, "error": str(exc), "key": key, "layer": wanted}
    pending = {
        "ok": True,
        "queued": True,
        "key": key,
        "layer": wanted if wanted != "SEED" else "SEED",
        "log": log_path,
    }
    _write_default_layer_result(key, {**pending, "status": "queued"})
    return pending


def server_restart(key: str, ensure_default: bool = True) -> dict:
    result = ssh_job({"op": "server-restart", "key": key}, timeout=90)
    if (
        ensure_default
        and key in DEFAULT_LAYER_AFTER_RESTART
        and isinstance(result, dict)
        and result.get("ok")
    ):
        default = _queue_ensure_default_layer(key)
        result = dict(result)
        result["defaultLayer"] = default
        if key in ("PB1", "PB2"):
            result["seed"] = default
    return result


def server_restart_multi(keys: list[str]) -> dict:
    """Restart selected servers; PB→SEED / TR→ModLoader queued in background."""
    ordered: list[str] = []
    seen: set[str] = set()
    for raw in keys:
        key = str(raw or "").strip().upper()
        if key not in KEYS or key in seen:
            continue
        seen.add(key)
        ordered.append(key)
    if not ordered:
        return {"ok": False, "error": "не выбраны сервера"}

    results: dict[str, dict] = {}
    for key in ordered:
        try:
            results[key] = server_restart(key, ensure_default=False)
        except Exception as exc:
            results[key] = {"ok": False, "error": str(exc)}

    for key in ordered:
        row = results.get(key) or {}
        if not row.get("ok") or key not in DEFAULT_LAYER_AFTER_RESTART:
            continue
        default = _queue_ensure_default_layer(key)
        row = dict(row)
        row["defaultLayer"] = default
        if key in ("PB1", "PB2"):
            row["seed"] = default
        results[key] = row

    ok_keys = [k for k, v in results.items() if v.get("ok")]
    fail_keys = [k for k, v in results.items() if not v.get("ok")]
    bits = []
    if ok_keys:
        bits.append("ок: " + ", ".join(ok_keys))
    if fail_keys:
        bits.append("ошибка: " + ", ".join(fail_keys))
    queued = [
        k
        for k in ordered
        if isinstance((results.get(k) or {}).get("defaultLayer"), dict)
        and (results[k]["defaultLayer"] or {}).get("queued")
    ]
    if queued:
        bits.append("карта в фоне: " + ", ".join(queued))
    return {
        "ok": len(fail_keys) == 0 and len(ok_keys) > 0,
        "reply": "; ".join(bits) or "готово",
        "results": results,
        "keys": ordered,
    }



def vips_list() -> dict:
    return ssh_job({"op": "vips-list"}, timeout=25)


def vips_heal() -> dict:
    return ssh_job({"op": "vips-heal"}, timeout=25)


def vip_add(
    steam_id: str,
    by_nick: str = "",
    until: str = "",
    granted: str = "",
    note: str = "",
    scope: str = "pb1",
) -> dict:
    return ssh_job(
        {
            "op": "vip-add",
            "steamId": steam_id,
            "byNick": by_nick,
            "until": until,
            "granted": granted,
            "note": note,
            "scope": scope or "pb1",
        },
        timeout=45,
    )


def vip_remove(steam_id: str, scope: str = "") -> dict:
    return ssh_job(
        {"op": "vip-remove", "steamId": steam_id, "scope": scope or ""},
        timeout=45,
    )


def vip_admins_split() -> dict:
    return ssh_job({"op": "vip-admins-split"}, timeout=30)


def vip_migrate_scopes(scope_map: dict | None = None, default_scope: str = "pb1") -> dict:
    return ssh_job(
        {
            "op": "vip-migrate-scopes",
            "scopeMap": scope_map or {},
            "defaultScope": default_scope or "pb1",
        },
        timeout=120,
    )


def cameras_list() -> dict:
    return ssh_job({"op": "cameras-list"}, timeout=25)


def cameras_heal() -> dict:
    return ssh_job({"op": "cameras-heal"}, timeout=25)


def camera_has(steam_id: str) -> dict:
    return ssh_job({"op": "camera-has", "steamId": steam_id}, timeout=25)


def camera_add(
    steam_id: str,
    by_nick: str = "",
    granted: str = "",
    note: str = "",
    key: str = "",
    name: str = "",
    scope: str = "",
) -> dict:
    return ssh_job(
        {
            "op": "camera-add",
            "steamId": steam_id,
            "byNick": by_nick,
            "granted": granted,
            "note": note,
            "key": key,
            "name": name,
            "scope": scope,
        },
        timeout=40,
    )


def camera_remove(steam_id: str, scope: str = "") -> dict:
    return ssh_job(
        {"op": "camera-remove", "steamId": steam_id, "scope": scope},
        timeout=40,
    )


def bans_list() -> dict:
    return ssh_job({"op": "bans-list"}, timeout=40)


def ban_remove(target_id: str) -> dict:
    return ssh_job({"op": "ban-remove", "id": target_id}, timeout=25)


def ban_annotate(
    target_id: str,
    until: str = "",
    duration: str = "",
    by_nick: str = "",
    reason: str = "",
    at: str = "",
) -> dict:
    return ssh_job(
        {
            "op": "ban-annotate",
            "id": target_id,
            "until": until,
            "duration": duration,
            "byNick": by_nick,
            "reason": reason,
            "at": at,
        },
        timeout=25,
    )


def ban_ensure(
    target_id: str,
    until: str = "",
    duration: str = "",
    by_nick: str = "",
    reason: str = "",
    at: str = "",
) -> dict:
    return ssh_job(
        {
            "op": "ban-ensure",
            "id": target_id,
            "until": until,
            "duration": duration,
            "byNick": by_nick,
            "reason": reason,
            "at": at,
        },
        timeout=30,
    )


def main() -> int:
    if len(sys.argv) < 2:
        print(json.dumps({"ok": False, "error": "нет команды"}))
        return 1
    op = sys.argv[1]
    try:
        try:
            sync_panelka_agent(force=False)
        except Exception as sync_err:
            # Do not revive legacy chat bots while migrating to agent — that steals RCON.
            print(f"agent-sync-softfail:{type(sync_err).__name__}", file=sys.stderr)
        if op == "sync-agent":
            sync_panelka_agent(force=True)
            result = {"ok": True, "reply": "agent synced"}
        elif op == "sim":
            key = sys.argv[2] if len(sys.argv) > 2 else "PB1"
            if key not in KEYS:
                raise SystemExit("bad server")
            # Safe: only List*/ShowCurrentMap via agent /sim — never mutates match
            result = agent_request(
                "POST",
                "/sim",
                {"key": key, "rounds": 3},
                timeout=45,
            )
        elif op == "agent-metrics":
            result = agent_request("GET", "/metrics", timeout=10)
        elif op == "status":
            only = sys.argv[2] if len(sys.argv) > 2 else ""
            if only and only not in KEYS:
                raise SystemExit("bad server")
            result = status(only or None)
        elif op == "players":
            key = sys.argv[2]
            if key not in KEYS:
                raise SystemExit("bad server")
            result = players(key)
        elif op == "roster":
            key = sys.argv[2]
            if key not in KEYS:
                raise SystemExit("bad server")
            result = roster(key)
        elif op == "leaves":
            key = sys.argv[2]
            if key not in KEYS:
                raise SystemExit("bad server")
            result = leaves(key)
        elif op == "layers":
            key = sys.argv[2] if len(sys.argv) > 2 else ""
            if key and key not in KEYS:
                raise SystemExit("bad server")
            result = layers(key)
        elif op == "chat":
            key = sys.argv[2]
            if key not in KEYS:
                raise SystemExit("bad server")
            try:
                result = agent_request("GET", f"/chat?key={key}", timeout=12)
            except Exception:
                result = ssh_job({"op": "chat", "key": key})
        elif op == "player-card":
            key = sys.argv[2]
            steam_id = sys.argv[3] if len(sys.argv) > 3 else ""
            extra = _extra_payload()
            name = str(extra.get("name") or "")
            if key not in KEYS:
                raise SystemExit("bad server")
            if not re.fullmatch(r"7656\d{13}", steam_id):
                raise SystemExit("bad steam")
            result = player_card(key, steam_id, name)
        elif op == "player-ip":
            steam_id = sys.argv[2] if len(sys.argv) > 2 else ""
            if not re.fullmatch(r"7656\d{13}", steam_id):
                raise SystemExit("bad steam")
            result = player_ip_lookup(steam_id)
        elif op == "player-ips-rebuild":
            result = player_ips_rebuild()
        elif op == "staff-log":
            extra = _extra_payload()
            lim = int(extra.get("limit") or 400)
            result = ssh_job({"op": "staff-log", "limit": lim}, timeout=25)
        elif op == "automod-log":
            extra = _extra_payload()
            lim = int(extra.get("limit") or 500)
            result = ssh_job({"op": "automod-log", "limit": lim}, timeout=25)
        elif op == "vips-list":
            result = vips_list()
        elif op == "vips-heal":
            result = vips_heal()
        elif op == "vip-add":
            extra = _extra_payload()
            steam_id = sys.argv[2] if len(sys.argv) > 2 else str(extra.get("steamId") or "")
            if not re.fullmatch(r"7656\d{13}", steam_id):
                raise SystemExit("bad steam")
            result = vip_add(
                steam_id,
                str(extra.get("byNick") or ""),
                str(extra.get("until") or ""),
                str(extra.get("granted") or ""),
                str(extra.get("note") or ""),
                str(extra.get("scope") or extra.get("serversScope") or "pb1"),
            )
        elif op == "vip-remove":
            extra = _extra_payload()
            steam_id = sys.argv[2] if len(sys.argv) > 2 else str(extra.get("steamId") or "")
            if not re.fullmatch(r"7656\d{13}", steam_id):
                raise SystemExit("bad steam")
            result = vip_remove(steam_id, str(extra.get("scope") or ""))
        elif op == "vip-admins-split":
            result = vip_admins_split()
        elif op == "vip-migrate-scopes":
            extra = _extra_payload()
            result = vip_migrate_scopes(
                extra.get("scopeMap") if isinstance(extra.get("scopeMap"), dict) else {},
                str(extra.get("defaultScope") or "pb1"),
            )
        elif op == "cameras-list":
            result = cameras_list()
        elif op == "cameras-heal":
            result = cameras_heal()
        elif op == "camera-has":
            steam_id = sys.argv[2] if len(sys.argv) > 2 else ""
            if not re.fullmatch(r"7656\d{13}", steam_id):
                raise SystemExit("bad steam")
            result = camera_has(steam_id)
        elif op == "camera-add":
            extra = _extra_payload()
            steam_id = sys.argv[2] if len(sys.argv) > 2 else str(extra.get("steamId") or "")
            if not re.fullmatch(r"7656\d{13}", steam_id):
                raise SystemExit("bad steam")
            result = camera_add(
                steam_id,
                str(extra.get("byNick") or ""),
                str(extra.get("granted") or ""),
                str(extra.get("note") or ""),
                str(extra.get("key") or ""),
                str(extra.get("name") or extra.get("targetName") or ""),
                str(extra.get("scope") or ""),
            )
        elif op == "camera-remove":
            extra = _extra_payload()
            steam_id = sys.argv[2] if len(sys.argv) > 2 else str(extra.get("steamId") or "")
            if not re.fullmatch(r"7656\d{13}", steam_id):
                raise SystemExit("bad steam")
            result = camera_remove(steam_id, str(extra.get("scope") or ""))
        elif op == "bans-list":
            result = bans_list()
        elif op == "ban-annotate":
            target = sys.argv[2] if len(sys.argv) > 2 else ""
            if len(target) < 10:
                raise SystemExit("bad id")
            extra = _extra_payload()
            result = ban_annotate(
                target,
                str(extra.get("until") or ""),
                str(extra.get("duration") or ""),
                str(extra.get("byNick") or ""),
                str(extra.get("reason") or ""),
                str(extra.get("at") or ""),
            )
        elif op == "ban-ensure":
            target = sys.argv[2] if len(sys.argv) > 2 else ""
            if len(target) < 10:
                raise SystemExit("bad id")
            extra = _extra_payload()
            result = ban_ensure(
                target,
                str(extra.get("until") or ""),
                str(extra.get("duration") or ""),
                str(extra.get("byNick") or ""),
                str(extra.get("reason") or ""),
                str(extra.get("at") or ""),
            )
        elif op == "ban-remove":
            target = sys.argv[2] if len(sys.argv) > 2 else ""
            if len(target) < 10:
                raise SystemExit("bad id")
            result = ban_remove(target)
        elif op == "mods":
            key = sys.argv[2]
            if key not in KEYS:
                raise SystemExit("bad server")
            result = mods_list(key)
        elif op == "mod-install":
            key = sys.argv[2]
            raw = sys.argv[3] if len(sys.argv) > 3 else ""
            extra = _extra_payload()
            if not raw:
                raw = str(extra.get("mod") or extra.get("modId") or "")
            if key not in KEYS:
                raise SystemExit("bad server")
            result = mod_install(key, raw)
        elif op == "mod-remove":
            key = sys.argv[2]
            raw = sys.argv[3] if len(sys.argv) > 3 else ""
            extra = _extra_payload()
            if not raw:
                raw = str(extra.get("mod") or extra.get("modId") or "")
            if key not in KEYS:
                raise SystemExit("bad server")
            result = mod_remove(key, raw)
        elif op == "server-restart":
            key = sys.argv[2]
            if key not in KEYS:
                raise SystemExit("bad server")
            result = server_restart(key)
        elif op == "ensure-default-layer":
            key = sys.argv[2] if len(sys.argv) > 2 else ""
            if key not in KEYS:
                raise SystemExit("bad server")
            if key not in DEFAULT_LAYER_AFTER_RESTART:
                raise SystemExit("no default layer")
            result = ensure_default_layer_after_restart(key) or {
                "ok": False,
                "error": "no default",
                "key": key,
            }
        elif op == "server-restart-multi":
            extra = _extra_payload()
            raw_keys = extra.get("keys") if isinstance(extra.get("keys"), list) else []
            if not raw_keys and len(sys.argv) > 2:
                raw_keys = [x for x in sys.argv[2:] if x]
            result = server_restart_multi([str(x) for x in raw_keys])
        elif op == "versions":
            result = game_versions()
        elif op == "server-update":
            key = sys.argv[2] if len(sys.argv) > 2 else ""
            if key not in KEYS:
                raise SystemExit("bad server")
            result = server_update(key)
        elif op == "server-update-multi":
            extra = _extra_payload()
            raw_keys = extra.get("keys") if isinstance(extra.get("keys"), list) else []
            if not raw_keys and len(sys.argv) > 2:
                raw_keys = [x for x in sys.argv[2:] if x]
            result = server_update_multi([str(x) for x in raw_keys])
        elif op == "update-progress":
            key = sys.argv[2] if len(sys.argv) > 2 else ""
            if key not in KEYS:
                raise SystemExit("bad server")
            result = update_progress(key)
        elif op == "update-progress-multi":
            extra = _extra_payload()
            raw_keys = extra.get("keys") if isinstance(extra.get("keys"), list) else []
            if not raw_keys and len(sys.argv) > 2:
                raw_keys = [x for x in sys.argv[2:] if x]
            result = update_progress_multi([str(x) for x in raw_keys])
        elif op == "cmd":
            key, action = sys.argv[2], sys.argv[3]
            layer = sys.argv[4] if len(sys.argv) > 4 else ""
            steam_id = sys.argv[5] if len(sys.argv) > 5 else ""
            if key not in KEYS:
                raise SystemExit("bad server")
            if action in ("change-now", "change-next") and not LAYER_ID_RE.fullmatch(layer):
                raise SystemExit("bad layer")
            if action in ("kick", "ban", "team", "unsquad", "warn") and not re.fullmatch(
                r"7656\d{13}", steam_id
            ):
                raise SystemExit("bad steam")
            if action in ("disband-squad", "rename-squad"):
                extra = _extra_payload()
                team_id = str(extra.get("teamId") or "").strip()
                squad_id = str(extra.get("squadId") or "").strip()
                if team_id not in ("1", "2") or not re.fullmatch(r"\d{1,3}", squad_id):
                    raise SystemExit("bad squad")
            result = command(key, action, layer, steam_id)
        else:
            raise SystemExit("bad op")
    except SystemExit as exc:
        print(json.dumps({"ok": False, "error": str(exc) or "ошибка"}, ensure_ascii=False))
        return 1
    except Exception as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        return 1
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
