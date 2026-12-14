#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Хвост SquadGame.log → POST join/leave + BBHitZone hits на bb-squad.ru.

Env (не коммитить секреты):
  SQUAD_SSH_HOST=194.93.2.107
  SQUAD_SSH_PORT=2022
  SQUAD_SSH_USER=squad
  SQUAD_SSH_PASSWORD=...
  # Один лог (legacy):
  SQUAD_LOG_PATH=/home/squad/servers/TPUB1/SquadGame/Saved/Logs/SquadGame.log
  SQUAD_SERVER_KEY=TPUB1
  # Или несколько серверов (тренировка TR1+TR2+TR3 + паб):
  SQUAD_SERVERS=TR1,TR2,TR3,TR4,TR5,TPUB1,TPUB2
  SQUAD_LOG_ROOT=/home/squad/servers
  SQUAD_INGEST_URL=https://bb-squad.ru/api/ingest/squad-sessions
  SQUAD_HITS_INGEST_URL=https://bb-squad.ru/api/ingest/squad-hits
  SQUAD_MATCHES_INGEST_URL=https://bb-squad.ru/api/ingest/public-matches
  SQUAD_INGEST_SECRET=...
  SQUAD_STATE_PATH=./squad_collector_state.json
  SQUAD_POLL_SEC=5

Зависимости: pip install -r requirements-squad-collector.txt
  (paramiko, requests, psycopg2-binary — нужен для авто-RP с PublicMatch)
"""
from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import paramiko
import requests

# Join/leave со всех SQUAD_SERVERS; hits — все TR* (BBHitZone).
# DeployRole / киты — TR* + паблик PB1. Список TR растёт через SQUAD_SERVERS.
def _train_hit_servers() -> frozenset[str]:
    raw = os.environ.get("SQUAD_SERVERS", "TR1,TR2,TR3,TR4,TR5,TPUB1,TPUB2")
    out = set()
    for part in raw.replace(";", ",").split(","):
        k = part.strip().upper()
        if k.startswith("TR") and k[2:].isdigit():
            out.add(k)
    return frozenset(out or {"TR1", "TR2", "TR3", "TR4", "TR5"})


# История матчей паблика — PB1/TPUB1 + PB2/TPUB2 (SEED отфильтровываем).
PUBLIC_MATCH_SERVERS = frozenset({"TPUB1", "PB1", "PUB", "TPUB2", "PB2"})


def _role_servers() -> frozenset[str]:
    return _train_hit_servers() | PUBLIC_MATCH_SERVERS


# Back-compat names — always derived from SQUAD_SERVERS (TR1…TRn), not a hardcode.
TRAINING_HIT_ROLE_SERVERS = _train_hit_servers()
ROLE_SERVERS = _role_servers()

# Name may contain spaces; passworded servers append ?PASSWORD=… before userId.
LOGIN_RE = re.compile(
    r"^\[(?P<ts>\d{4}\.\d{2}\.\d{2}-\d{2}\.\d{2}\.\d{2}):\d+\]"
    r".*LogNet: Login request: \?Name=(?P<name>[^?]+)"
    r"(?:\?[^\s]*)?"
    r"\s+userId: RedpointEOS:(?P<eos>[0-9a-fA-F]{32})",
)
REMOVE_RE = re.compile(
    r"^\[(?P<ts>\d{4}\.\d{2}\.\d{2}-\d{2}\.\d{2}\.\d{2}):\d+\]"
    r".*RemovePlayer\(UserId:\s*(?P<eos>[0-9a-fA-F]{32})\)",
)
# Steam64 = 17 digits (7656 + 13). Shorter capture truncated IDs and broke ingest.
STEAM_EOS_RE = re.compile(
    r"EOS:\s*(?P<eos>[0-9a-fA-F]{32}).*?steam:\s*(?P<steam>7656\d{13})"
    r"|steam:\s*(?P<steam2>7656\d{13}).*?EOS:\s*(?P<eos2>[0-9a-fA-F]{32})",
    re.IGNORECASE,
)
# Line timestamp for BBHitZone (and anything else).
LINE_TS_RE = re.compile(
    r"^\[(?P<ts>\d{4}\.\d{2}\.\d{2}-\d{2}\.\d{2}\.\d{2}):\d+\]"
)
# Live mod uses Key=<val>; spec also allows Key=val without brackets.
HIT_RE = re.compile(
    r"BBHitZone:\s*"
    r"AttackerEOS=<?(?P<aeos>[0-9a-fA-F]{32}|none)>?\s+"
    r"(?:AttackerSteam=<?(?P<asteam>7656\d{13}|none)>?\s+)?"
    r"VictimEOS=<?(?P<veos>[0-9a-fA-F]{32}|none|)?>?\s+"
    r"Zone=<?(?P<zone>[^>\s]+)>?\s+"
    r"Damage=<?(?P<damage>[^>\s]+)>?\s+"
    r"Bone=<?(?P<bone>[^>\s]+)>?"
    r"(?:\s+Weapon=<?(?P<weapon>[^>\s]+)>?)?"
    r"(?:\s+Server=<?(?P<server>[^>\s]+)>?)?",
    re.IGNORECASE,
)
# DeployRole spawn (standard kits only — CQB filtered in kit_from_role)
DEPLOY_RE = re.compile(
    r"PC=(?P<nick>.+?)(?:\s+\(Online IDs:[^)]*\))?\s+"
    r"(?:Spawn=\S+\s+)?"
    r".*?DeployRole=(?P<role>\S+)",
    re.IGNORECASE,
)
# End of match (won/lost pair) — LogSquadGameEvents
MATCH_RESULT_RE = re.compile(
    r"^\[(?P<ts>\d{4}\.\d{2}\.\d{2}-\d{2}\.\d{2}\.\d{2}):\d+\].*"
    r"LogSquadGameEvents:\s*Display:\s*Team\s+(?P<team>[12]),\s+"
    r"(?P<faction>.+?)\s+\(\s*(?P<side>.+?)\s*\)\s+has\s+"
    r"(?P<outcome>won|lost)\s+the\s+match\s+with\s+(?P<tickets>\d+)\s+Tickets\s+"
    r"on\s+layer\s+(?P<layer>.+?)\s+\(level\s+(?P<level>.+?)\)!",
    re.IGNORECASE,
)

# Mirror of platform/src/lib/squadKits.ts — keep in sync.
_KIT_RULES: list[tuple[re.Pattern[str], str | None]] = [
    (re.compile(r"^CQB(_|$)", re.I), None),
    (re.compile(r"Pilot", re.I), "Пилот"),
    (
        re.compile(
            r"Crewman.*(^|_)SL(_|$)|Crewman.*Lead|Vehicle.*(Lead|Commander)|LeadCrewman|CrewLead",
            re.I,
        ),
        "Командир Мехводов",
    ),
    (re.compile(r"Crewman|CrewMan", re.I), "Мехвод"),
    (re.compile(r"Medic|Corpsman", re.I), "Медик"),
    (re.compile(r"HeavyMachine|HMG", re.I), "Тяжелый Пулемет"),
    (
        re.compile(r"Autorifleman|LightMachine|LMG|MachineGun|Machinegunner", re.I),
        "Легкий Пулемет",
    ),
    (re.compile(r"Sapper|CombatEngineer|Engineer|Pioneer", re.I), "Сапер/Инженер"),
    (re.compile(r"Grenadier", re.I), "Гранатомет подствольный"),
    (re.compile(r"HAT|HeavyAntiTank|Tandem", re.I), "Тандем"),
    (re.compile(r"LAT|LightAntiTank", re.I), "Легкая Труба"),
    (re.compile(r"Sniper", re.I), "Снайпер"),
    (re.compile(r"Marksman|Sharpshooter", re.I), "Марксман"),
    (re.compile(r"Scout|Recon", re.I), "Разведчик"),
    (re.compile(r"Raider", re.I), "Рейдер"),
    (
        re.compile(r"(^|_)SL(_|$)|SquadLead|SquadLeader|Officer|Commander", re.I),
        "Командир отряда",
    ),
    (re.compile(r"Rifleman|Recruit", re.I), "Стрелок"),
]


def kit_from_role(role: str) -> str | None:
    role = (role or "").strip()
    if not role:
        return None
    for rx, name in _KIT_RULES:
        if rx.search(role):
            return name
    return None


def _safe_print(*args, **kwargs):
    try:
        print(*args, **kwargs)
    except UnicodeEncodeError:
        text = " ".join(str(a) for a in args)
        print(text.encode("ascii", "backslashreplace").decode("ascii"), **kwargs)


def load_dotenv_file(path: Path, *, override: bool = False) -> None:
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        key = key.strip()
        val = val.strip().strip("'").strip('"')
        if not key:
            continue
        if override or key not in os.environ:
            os.environ[key] = val


def env(name: str, default: str | None = None) -> str:
    v = os.environ.get(name, default)
    if v is None or v == "":
        raise SystemExit(f"missing env {name}")
    return v


def parse_ts(ts: str) -> str:
    # 2026.09.20-13.51.23 → assume UTC (Squad dedicated logs)
    dt = datetime.strptime(ts, "%Y.%m.%d-%H.%M.%S").replace(tzinfo=timezone.utc)
    return dt.isoformat().replace("+00:00", "Z")


def clean_nick(raw: str) -> str:
    nick = (raw or "").strip()
    if "?" in nick:
        nick = nick.split("?", 1)[0]
    return nick.strip()


def nick_compact(raw: str) -> str:
    """«Nestor Mahno» ↔ «NestorMahno» — ключ для nick→steam."""
    return re.sub(r"\s+", "", (raw or "").strip().lower())


def resolve_log_targets() -> list[tuple[str, str]]:
    """Return list of (serverKey, logPath)."""
    servers = os.environ.get("SQUAD_SERVERS", "").strip()
    root = os.environ.get("SQUAD_LOG_ROOT", "/home/squad/servers").rstrip("/")
    if servers:
        out: list[tuple[str, str]] = []
        for key in servers.split(","):
            key = key.strip()
            if not key:
                continue
            # PB1/PB2 → remote folders TPUB1/TPUB2 (game host naming)
            remote = key
            ku = key.upper()
            if ku in ("PB1", "PUB", "PUBLIC"):
                remote = "TPUB1"
                key = "TPUB1"
            elif ku in ("PB2",):
                remote = "TPUB2"
                key = "TPUB2"
            path = f"{root}/{remote}/SquadGame/Saved/Logs/SquadGame.log"
            out.append((key, path))
        if out:
            return out
    path = os.environ.get(
        "SQUAD_LOG_PATH",
        f"{root}/TPUB1/SquadGame/Saved/Logs/SquadGame.log",
    )
    key = os.environ.get("SQUAD_SERVER_KEY", "TPUB1")
    return [(key, path)]


class Collector:
    def __init__(self) -> None:
        self.host = env("SQUAD_SSH_HOST")
        self.port = int(os.environ.get("SQUAD_SSH_PORT", "2022"))
        self.user = env("SQUAD_SSH_USER")
        self.password = env("SQUAD_SSH_PASSWORD")
        self.targets = resolve_log_targets()
        self.ingest_url = env("SQUAD_INGEST_URL")
        hits_default = self.ingest_url.replace(
            "/api/ingest/squad-sessions", "/api/ingest/squad-hits"
        )
        if hits_default == self.ingest_url:
            hits_default = "https://bb-squad.ru/api/ingest/squad-hits"
        self.hits_ingest_url = os.environ.get(
            "SQUAD_HITS_INGEST_URL", hits_default
        ).strip() or hits_default
        roles_default = self.ingest_url.replace(
            "/api/ingest/squad-sessions", "/api/ingest/squad-roles"
        )
        if roles_default == self.ingest_url:
            roles_default = "https://bb-squad.ru/api/ingest/squad-roles"
        self.roles_ingest_url = os.environ.get(
            "SQUAD_ROLES_INGEST_URL", roles_default
        ).strip() or roles_default
        matches_default = self.ingest_url.replace(
            "/api/ingest/squad-sessions", "/api/ingest/public-matches"
        )
        if matches_default == self.ingest_url:
            matches_default = "https://bb-squad.ru/api/ingest/public-matches"
        self.matches_ingest_url = os.environ.get(
            "SQUAD_MATCHES_INGEST_URL", matches_default
        ).strip() or matches_default
        backfill_default = self.ingest_url.replace(
            "/api/ingest/squad-sessions", "/api/ingest/backfill-sessions"
        )
        if backfill_default == self.ingest_url:
            backfill_default = "https://bb-squad.ru/api/ingest/backfill-sessions"
        self.backfill_jobs_url = os.environ.get(
            "SQUAD_BACKFILL_JOBS_URL", backfill_default
        ).strip() or backfill_default
        self.ingest_secret = env("SQUAD_INGEST_SECRET")
        self._public_rp_pending = False
        self._public_rp_last = 0.0
        self._public_match_recover_last = 0.0
        self._public_match_recover_every = int(
            os.environ.get("PUBLIC_MATCH_RECOVER_SEC") or "120"
        )
        # Coalesce only rapid double-ends; RP itself is incremental append.
        self._public_rp_debounce = int(
            os.environ.get("PUBLIC_RP_DEBOUNCE_SEC") or "5"
        )
        scripts_dir = Path(__file__).resolve().parent
        # Train/CW share one lock; public RP has its own so a long full rescore
        # (or train sync) cannot block scoring the map that just ended.
        self._heavy_lock = scripts_dir / "_tmp_heavy_job.lock"
        self._public_rp_lock = scripts_dir / "_tmp_public_rp.lock"
        self._heavy_lock_ttl = int(os.environ.get("HEAVY_JOB_LOCK_TTL_SEC") or "900")
        self._public_rp_lock_ttl = int(
            os.environ.get("PUBLIC_RP_LOCK_TTL_SEC") or "600"
        )
        self.state_path = Path(
            os.environ.get("SQUAD_STATE_PATH", "squad_collector_state.json")
        )
        self.poll_sec = float(os.environ.get("SQUAD_POLL_SEC", "3"))
        self.eos_steam: dict[str, str] = {}
        # nickCompact -> steam (DeployRole lines rarely carry steam)
        self.nick_steam: dict[str, str] = {}
        # eos -> {nick, at, serverKey}
        self.pending_joins: dict[str, dict[str, Any]] = {}
        # leave до появления steam-карты
        self.pending_leaves: dict[str, dict[str, Any]] = {}
        # serverKey|ts|layer -> partial match (won/lost pair)
        self._match_buf: dict[str, dict[str, Any]] = {}
        # serverKey -> {offset, inode}
        self.log_state: dict[str, dict[str, Any]] = {
            key: {"offset": 0, "inode": None} for key, _ in self.targets
        }
        # Какие backup уже дочитали (имя файла)
        self.processed_backups: set[str] = set()
        self._pending_backup_catchup: set[str] = set()
        self._load_state()
        # При старте один раз проверим свежие backup (после простоя / отпуска)
        for key, _ in self.targets:
            self._pending_backup_catchup.add(key)

    def _load_state(self) -> None:
        if not self.state_path.exists():
            return
        try:
            data = json.loads(self.state_path.read_text(encoding="utf-8"))
            raw_map = {
                str(k).lower(): str(v) for k, v in (data.get("eos_steam") or {}).items()
            }
            self.eos_steam = {
                k: v for k, v in raw_map.items() if re.fullmatch(r"7656\d{13}", v)
            }
            raw_nick = {
                nick_compact(str(k)): str(v)
                for k, v in (data.get("nick_steam") or {}).items()
            }
            self.nick_steam = {
                k: v for k, v in raw_nick.items() if k and re.fullmatch(r"7656\d{13}", v)
            }
            self.pending_joins = data.get("pending_joins") or {}
            self.pending_leaves = data.get("pending_leaves") or {}
            raw_backs = data.get("processed_backups") or []
            if isinstance(raw_backs, list):
                self.processed_backups = {str(x) for x in raw_backs}
            logs = data.get("logs")
            if isinstance(logs, dict):
                for key, meta in logs.items():
                    if key in self.log_state and isinstance(meta, dict):
                        self.log_state[key] = {
                            "offset": int(meta.get("offset", 0)),
                            "inode": meta.get("inode"),
                        }
            elif len(self.targets) == 1:
                # legacy single-log state
                key = self.targets[0][0]
                self.log_state[key] = {
                    "offset": int(data.get("offset", 0)),
                    "inode": data.get("inode"),
                }
            if len(self.eos_steam) != len(raw_map):
                _safe_print(
                    f"state: dropped {len(raw_map) - len(self.eos_steam)} truncated steam ids",
                    file=sys.stderr,
                )
            if data.get("public_rp_pending"):
                self._public_rp_pending = True
        except Exception as e:
            _safe_print("state load fail", e, file=sys.stderr)

    def _valid_steam(self, steam: str) -> str | None:
        steam = (steam or "").strip()
        return steam if re.fullmatch(r"7656\d{13}", steam) else None

    def _save_state(self) -> None:
        payload = {
            "logs": self.log_state,
            "eos_steam": self.eos_steam,
            "nick_steam": self.nick_steam,
            "pending_joins": self.pending_joins,
            "pending_leaves": self.pending_leaves,
            "processed_backups": sorted(self.processed_backups)[-80:],
            "public_rp_pending": bool(self._public_rp_pending),
        }
        # keep legacy fields for the first target (compat)
        if self.targets:
            key = self.targets[0][0]
            payload["offset"] = self.log_state[key]["offset"]
            payload["inode"] = self.log_state[key]["inode"]
        self.state_path.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8"
        )

    def _ssh(self) -> paramiko.SSHClient:
        c = paramiko.SSHClient()
        c.set_missing_host_key_policy(paramiko.AutoAddPolicy())
        c.connect(
            self.host,
            port=self.port,
            username=self.user,
            password=self.password,
            timeout=45,
            banner_timeout=90,
            allow_agent=False,
            look_for_keys=False,
        )
        return c

    def _stat(self, client: paramiko.SSHClient, log_path: str) -> tuple[int, str]:
        cmd = f'stat -c "%s %i" {log_path}'
        _, out, _ = client.exec_command(cmd, timeout=30)
        text = out.read().decode("utf-8", "replace").strip()
        size_s, ino_s = text.split()
        return int(size_s), ino_s

    def _read_chunk(
        self, client: paramiko.SSHClient, log_path: str, start: int, size: int
    ) -> bytes:
        length = max(0, size - start)
        if length == 0:
            return b""
        length = min(length, 8 * 1024 * 1024)
        cmd = (
            f"dd if={log_path} bs=1 skip={start} count={length} "
            f"2>/dev/null"
        )
        _, out, _ = client.exec_command(cmd, timeout=120)
        return out.read()

    def _post(self, events: list[dict[str, Any]]) -> None:
        if not events:
            return
        sessions = [e for e in events if e.get("type") in ("join", "leave")]
        hits = [e for e in events if e.get("type") == "hit"]
        roles = [e for e in events if e.get("type") == "role"]
        matches = [e for e in events if e.get("type") == "match"]
        headers = {
            "Authorization": f"Bearer {self.ingest_secret}",
            "Content-Type": "application/json",
        }
        if sessions:
            r = requests.post(
                self.ingest_url,
                headers=headers,
                json={"events": sessions},
                timeout=30,
            )
            if r.status_code >= 300:
                _safe_print(
                    "ingest sessions fail",
                    r.status_code,
                    r.text[:300],
                    file=sys.stderr,
                )
            else:
                _safe_print("ingest sessions", r.json())
        if hits:
            # Chunk large hit bursts (training can spam)
            chunk = 500
            for i in range(0, len(hits), chunk):
                part = hits[i : i + chunk]
                r = requests.post(
                    self.hits_ingest_url,
                    headers=headers,
                    json={"events": part},
                    timeout=60,
                )
                if r.status_code >= 300:
                    _safe_print(
                        "ingest hits fail",
                        r.status_code,
                        r.text[:300],
                        file=sys.stderr,
                    )
                else:
                    _safe_print("ingest hits", r.json())
        if roles:
            chunk = 500
            for i in range(0, len(roles), chunk):
                part = roles[i : i + chunk]
                r = requests.post(
                    self.roles_ingest_url,
                    headers=headers,
                    json={"events": part},
                    timeout=60,
                )
                if r.status_code >= 300:
                    _safe_print(
                        "ingest roles fail",
                        r.status_code,
                        r.text[:300],
                        file=sys.stderr,
                    )
                else:
                    _safe_print("ingest roles", r.json())
        if matches:
            chunk = 100
            ok_any = False
            for i in range(0, len(matches), chunk):
                part = matches[i : i + chunk]
                r = requests.post(
                    self.matches_ingest_url,
                    headers=headers,
                    json={"events": part},
                    timeout=60,
                )
                if r.status_code >= 300:
                    _safe_print(
                        "ingest matches fail",
                        r.status_code,
                        r.text[:300],
                        file=sys.stderr,
                    )
                else:
                    ok_any = True
                    _safe_print("ingest matches", r.json())
            if ok_any:
                self._public_rp_pending = True
                # Keep local history cache in sync even if ledger rebuild
                # cannot read Postgres (missing psycopg2 in collector venv).
                try:
                    self._merge_match_history_cache(matches)
                except Exception as e:
                    _safe_print(
                        "match-history cache merge fail",
                        type(e).__name__,
                        e,
                        file=sys.stderr,
                    )
                # Score RP immediately after the map hits history — do not wait
                # for the next poll tick / 15‑min safety pass.
                try:
                    self.maybe_rebuild_public_rp(force=True)
                except Exception as e:
                    _safe_print(
                        "public RP immediate rebuild fail",
                        type(e).__name__,
                        e,
                        file=sys.stderr,
                    )

    def _merge_match_history_cache(self, matches: list[dict[str, Any]]) -> None:
        """Append accepted PB1 match events into data/public/match-history.json."""
        cache_path = Path(__file__).resolve().parent.parent / "data" / "public" / "match-history.json"
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        existing: list[dict[str, Any]] = []
        if cache_path.is_file():
            try:
                raw = json.loads(cache_path.read_text(encoding="utf-8"))
                existing = list(
                    (raw.get("matches") if isinstance(raw, dict) else raw) or []
                )
            except Exception:
                existing = []

        def key_of(m: dict[str, Any]) -> str:
            return "|".join(
                [
                    str(m.get("endedAt") or m.get("at") or ""),
                    str(m.get("mapName") or ""),
                    str(m.get("score1") or 0),
                    str(m.get("score2") or 0),
                    str(m.get("serverKey") or "TPUB1"),
                ]
            )

        by_key = {key_of(m): m for m in existing if isinstance(m, dict)}
        added = 0
        for ev in matches:
            if ev.get("type") and ev.get("type") != "match":
                continue
            row = {
                "endedAt": ev.get("at"),
                "mapName": ev.get("mapName") or "",
                "layerName": ev.get("layerName") or "",
                "score1": int(ev.get("score1") or 0),
                "score2": int(ev.get("score2") or 0),
                "winnerTeam": ev.get("winnerTeam"),
                "winnerName": ev.get("winnerName") or "",
                "serverKey": ev.get("serverKey") or "TPUB1",
                "faction1": ev.get("faction1"),
                "faction2": ev.get("faction2"),
            }
            if not row["endedAt"] or not row["mapName"]:
                continue
            k = key_of(row)
            if k not in by_key:
                added += 1
            by_key[k] = row
        merged = sorted(by_key.values(), key=lambda m: str(m.get("endedAt") or ""))
        cache_path.write_text(
            json.dumps(
                {
                    "updatedAt": datetime.now(timezone.utc).isoformat(),
                    "matches": merged,
                },
                ensure_ascii=False,
                indent=2,
            )
            + "\n",
            encoding="utf-8",
        )
        if added:
            _safe_print(f"match-history cache +{added} → {len(merged)}", flush=True)

    def _parse_hit(
        self, line: str, server_key: str
    ) -> dict[str, Any] | None:
        if "BBHitZone:" not in line:
            return None
        # Hits only from training servers with BBHitZone mod
        if server_key not in _train_hit_servers():
            return None
        hm = HIT_RE.search(line)
        if not hm:
            return None
        tm = LINE_TS_RE.match(line)
        if not tm:
            return None
        aeos_raw = (hm.group("aeos") or "").strip()
        asteam_raw = (hm.group("asteam") or "").strip()
        veos_raw = (hm.group("veos") or "").strip()
        zone = (hm.group("zone") or "").strip()
        damage = (hm.group("damage") or "").strip()
        bone = (hm.group("bone") or "").strip()
        weapon = (hm.group("weapon") or "").strip() or None

        if not bone or bone.lower() == "none":
            return None

        aeos = ""
        if aeos_raw and aeos_raw.lower() != "none":
            aeos = aeos_raw.lower()
        asteam = self._valid_steam(asteam_raw) or ""
        if not asteam and aeos:
            asteam = self.eos_steam.get(aeos, "")
        # Learn map from hit line when both present
        if aeos and asteam:
            self.eos_steam[aeos] = asteam

        veos = ""
        if veos_raw and veos_raw.lower() != "none":
            veos = veos_raw.lower()

        if not aeos and not asteam:
            return None

        return {
            "type": "hit",
            "steamId": asteam or "",
            "eosId": aeos or None,
            "victimEos": veos or None,
            "zone": zone or "Limb",
            "bone": bone,
            "damage": damage or None,
            "weapon": weapon,
            "at": parse_ts(tm.group("ts")),
            "serverKey": server_key,
        }

    def _remember_nick_steam(self, nick: str | None, steam: str | None) -> None:
        steam_ok = self._valid_steam(steam or "")
        nc = nick_compact(nick or "")
        if steam_ok and nc:
            self.nick_steam[nc] = steam_ok

    def _parse_role(
        self, line: str, server_key: str
    ) -> dict[str, Any] | None:
        if "DeployRole=" not in line:
            return None
        # Реальный спавн — RestartPlayer / SpawnDefaultPawn (не FindPlayerStart×N)
        if (
            "RestartPlayer" not in line
            and "SpawnDefaultPawnFor" not in line
        ):
            return None
        if server_key not in _role_servers():
            return None
        dm = DEPLOY_RE.search(line)
        if not dm:
            return None
        tm = LINE_TS_RE.match(line)
        if not tm:
            return None
        role = (dm.group("role") or "").strip().rstrip(",;")
        if not kit_from_role(role):
            return None
        nick = clean_nick(dm.group("nick") or "")
        # Steam с join (Login) надёжнее Online IDs на DeployRole:
        # у части игроков (family share / рассинхрон) в Possess другой steam —
        # роли тогда отвязываются от профиля (как freak/Varyag/COBRA).
        join_steam = (
            self.nick_steam.get(nick_compact(nick), "") if nick else ""
        )
        sm = STEAM_EOS_RE.search(line)
        eos = ""
        line_steam = ""
        if sm:
            eos = (sm.group("eos") or sm.group("eos2") or "").lower()
            line_steam = (
                self._valid_steam(sm.group("steam") or sm.group("steam2") or "")
                or ""
            )
            # EOS→steam from Possess — ок для карты EOS.
            # Ник→steam с Possess НЕ пишем: family share / чужой Online ID
            # отвязывают роли от профиля (Angel BB → чужой steam, а сессия своя).
            if eos and line_steam:
                self.eos_steam[eos] = line_steam
        # Приоритет: EOS с логина → ник с Login → Possess steam
        steam = ""
        if eos:
            steam = self.eos_steam.get(eos, "") or ""
        if not steam:
            steam = join_steam or line_steam
        if not steam and nick:
            steam = self.nick_steam.get(nick_compact(nick), "")
        if not steam and not eos and not nick:
            return None
        return {
            "type": "role",
            "steamId": steam or "",
            "eosId": eos or None,
            "nick": nick or None,
            "role": role,
            "at": parse_ts(tm.group("ts")),
            "serverKey": server_key,
        }

    def _remember_map(self, eos: str, steam: str) -> list[dict[str, Any]]:
        eos = eos.lower()
        steam_ok = self._valid_steam(steam)
        if not steam_ok:
            return []
        steam = steam_ok
        events: list[dict[str, Any]] = []
        self.eos_steam[eos] = steam
        if eos in self.pending_joins:
            pj = self.pending_joins.pop(eos)
            nick = pj.get("nick")
            self._remember_nick_steam(str(nick) if nick else None, steam)
            events.append(
                {
                    "type": "join",
                    "steamId": steam,
                    "eosId": eos,
                    "nick": nick,
                    "at": pj["at"],
                    "serverKey": pj.get("serverKey") or self.targets[0][0],
                }
            )
        if eos in self.pending_leaves:
            pl = self.pending_leaves.pop(eos)
            events.append(
                {
                    "type": "leave",
                    "steamId": steam,
                    "eosId": eos,
                    "at": pl["at"],
                    "serverKey": pl.get("serverKey") or self.targets[0][0],
                }
            )
        return events

    def _emit_leave(
        self, eos: str, at: str, server_key: str
    ) -> list[dict[str, Any]]:
        self.pending_joins.pop(eos, None)
        # дедуп UnregisterPlayer + RemovePlayer в одну секунду
        prev = self.pending_leaves.get(eos)
        if prev and prev.get("at") == at and prev.get("serverKey") == server_key:
            return []
        steam = self.eos_steam.get(eos)
        if steam:
            self.pending_leaves.pop(eos, None)
            return [
                {
                    "type": "leave",
                    "steamId": steam,
                    "eosId": eos,
                    "at": at,
                    "serverKey": server_key,
                }
            ]
        self.pending_leaves[eos] = {"at": at, "serverKey": server_key}
        _safe_print(
            f"leave without steam map → eos-only {eos[:8]}… @ {server_key}",
            flush=True,
        )
        return [
            {
                "type": "leave",
                "steamId": "",
                "eosId": eos,
                "at": at,
                "serverKey": server_key,
            }
        ]

    def _parse_match(
        self, line: str, server_key: str
    ) -> dict[str, Any] | None:
        if "has won the match" not in line and "has lost the match" not in line:
            return None
        if server_key not in PUBLIC_MATCH_SERVERS:
            return None
        mm = MATCH_RESULT_RE.search(line)
        if not mm:
            return None
        layer = (mm.group("layer") or "").strip()
        level = (mm.group("level") or "").strip()
        if re.search(r"\bseed\b", layer, re.I) or re.search(r"\bseed\b", level, re.I):
            return None
        team = int(mm.group("team"))
        faction = (mm.group("faction") or "").strip()
        side = (mm.group("side") or "").strip()
        outcome = (mm.group("outcome") or "").lower()
        tickets = int(mm.group("tickets"))
        ts = mm.group("ts")
        at = parse_ts(ts)
        buf_key = f"{server_key}|{ts}|{layer}"
        buf = self._match_buf.get(buf_key)
        if not buf:
            buf = {
                "at": at,
                "serverKey": server_key,
                "mapName": level,
                "layerName": layer,
                "teams": {},
                "winnerTeam": None,
                "winnerName": None,
            }
            self._match_buf[buf_key] = buf
        buf["teams"][team] = {
            "faction": faction,
            "side": side,
            "score": tickets,
        }
        if outcome == "won":
            buf["winnerTeam"] = team
            buf["winnerName"] = faction
        if 1 in buf["teams"] and 2 in buf["teams"] and buf.get("winnerTeam"):
            self._match_buf.pop(buf_key, None)
            t1 = buf["teams"][1]
            t2 = buf["teams"][2]
            return {
                "type": "match",
                "at": buf["at"],
                "serverKey": server_key,
                "mapName": buf["mapName"],
                "layerName": buf["layerName"],
                "faction1": t1["faction"],
                "faction1Side": t1["side"],
                "score1": t1["score"],
                "faction2": t2["faction"],
                "faction2Side": t2["side"],
                "score2": t2["score"],
                "winnerTeam": buf["winnerTeam"],
                "winnerName": buf["winnerName"],
            }
        # Drop stale incomplete buffers (keep last ~40)
        if len(self._match_buf) > 40:
            for old_key in list(self._match_buf.keys())[:10]:
                self._match_buf.pop(old_key, None)
        return None

    def _handle_line(
        self,
        line: str,
        server_key: str,
    ) -> list[dict[str, Any]]:
        events: list[dict[str, Any]] = []
        hit = self._parse_hit(line, server_key)
        if hit:
            events.append(hit)
        role = self._parse_role(line, server_key)
        if role:
            events.append(role)
        match_ev = self._parse_match(line, server_key)
        if match_ev:
            events.append(match_ev)
            _safe_print(
                "public match end",
                server_key,
                match_ev.get("mapName"),
                f"{match_ev.get('score1')}:{match_ev.get('score2')}",
                flush=True,
            )

        m = STEAM_EOS_RE.search(line)
        if m:
            eos = (m.group("eos") or m.group("eos2") or "").lower()
            steam = m.group("steam") or m.group("steam2") or ""
            if eos and steam:
                events.extend(self._remember_map(eos, steam))

        lm = LOGIN_RE.search(line)
        if lm:
            eos = lm.group("eos").lower()
            nick = clean_nick(lm.group("name"))
            at = parse_ts(lm.group("ts"))
            steam = self.eos_steam.get(eos)
            if steam:
                # Login — канон для nick→steam (иначе DeployRole цепляет чужой Possess).
                self._remember_nick_steam(nick, steam)
                events.append(
                    {
                        "type": "join",
                        "steamId": steam,
                        "eosId": eos,
                        "nick": nick,
                        "at": at,
                        "serverKey": server_key,
                    }
                )
            else:
                self.pending_joins[eos] = {
                    "nick": nick,
                    "at": at,
                    "serverKey": server_key,
                }
            return events

        rm = REMOVE_RE.search(line)
        if rm:
            eos = rm.group("eos").lower()
            at = parse_ts(rm.group("ts"))
            events.extend(self._emit_leave(eos, at, server_key))
        return events

    def _poll_one(
        self, client: paramiko.SSHClient, server_key: str, log_path: str
    ) -> list[dict[str, Any]]:
        st = self.log_state[server_key]
        size, inode = self._stat(client, log_path)
        if st.get("inode") and inode != st["inode"]:
            _safe_print(f"log rotated {server_key}, queue offset + catchup backup")
            # Дочитать свежий backup, иначе leave за вечер теряются
            self._pending_backup_catchup.add(server_key)
            st["offset"] = 0
        st["inode"] = inode
        if size < int(st["offset"]):
            st["offset"] = 0
            self._pending_backup_catchup.add(server_key)

        offset = int(st["offset"])
        if (
            offset == 0
            and size > 256 * 1024
            and os.environ.get("SQUAD_BACKFILL") != "1"
            and not self.eos_steam
            and not self.pending_joins
        ):
            _safe_print(f"bootstrap {server_key}: seek end size={size}")
            st["offset"] = size
            return []

        raw = self._read_chunk(client, log_path, offset, size)
        if not raw:
            return []
        text = raw.decode("utf-8", "replace")
        if not text.endswith("\n"):
            cut = text.rfind("\n")
            if cut < 0:
                return []
            consumed = len(raw[: cut + 1])
            text = text[: cut + 1]
        else:
            consumed = len(raw)

        batch: list[dict[str, Any]] = []
        for line in text.splitlines():
            batch.extend(self._handle_line(line, server_key))
        st["offset"] = offset + consumed
        return batch

    def _catchup_backups(
        self, client: paramiko.SSHClient, server_key: str, log_path: str
    ) -> list[dict[str, Any]]:
        """Дочитать свежие SquadGame-backup-*.log (после ротации / простоя)."""
        if server_key not in self._pending_backup_catchup:
            return []
        self._pending_backup_catchup.discard(server_key)
        log_dir = log_path.rsplit("/", 1)[0]
        # последние ~4 backup + не помеченные processed
        cmd = (
            f"ls -1t {log_dir}/SquadGame-backup-*.log 2>/dev/null | head -6 || true"
        )
        try:
            _, out, _ = client.exec_command(cmd, timeout=30)
            files = [
                f.strip()
                for f in out.read().decode("utf-8", "replace").splitlines()
                if f.strip()
            ]
        except Exception as e:
            _safe_print(f"backup list {server_key}", type(e).__name__, e, file=sys.stderr)
            return []

        batch: list[dict[str, Any]] = []
        for path in files:
            name = path.rsplit("/", 1)[-1]
            if name in self.processed_backups:
                continue
            # Login / Remove / steam↔EOS / match end.
            # Public backups: skip BBHitZone + DeployRole (huge) — live tail covers
            # hunt/kits; catchup freeze was firing «сборщик замолчал» (state >20m).
            is_pub = server_key.upper().startswith("TPUB") or server_key.upper() in {
                "PB1",
                "PUB",
            }
            if is_pub:
                grep_cmd = (
                    f"grep -E 'Login request:|RemovePlayer\\(UserId:|"
                    f"EOS:.*steam:|steam:.*EOS:|"
                    f"has won the match|has lost the match' "
                    f"{path} 2>/dev/null || true"
                )
            else:
                grep_cmd = (
                    f"grep -E 'Login request:|RemovePlayer\\(UserId:|"
                    f"EOS:.*steam:|steam:.*EOS:|BBHitZone:|DeployRole=|"
                    f"has won the match|has lost the match' "
                    f"{path} 2>/dev/null || true"
                )
            try:
                _, gout, _ = client.exec_command(grep_cmd, timeout=180)
                text = gout.read().decode("utf-8", "replace")
            except Exception as e:
                _safe_print(
                    f"backup read {name}", type(e).__name__, e, file=sys.stderr
                )
                continue
            n = 0
            for line in text.splitlines():
                ev = self._handle_line(line, server_key)
                if ev:
                    batch.extend(ev)
                    n += 1
            self.processed_backups.add(name)
            _safe_print(f"backup catchup {server_key} {name} events≈{n}", flush=True)
            # Heartbeat so health watch does not think we died mid-catchup.
            try:
                self._save_state()
            except Exception:
                pass
        return batch

    def _history_match_keys(self) -> set[str]:
        cache_path = (
            Path(__file__).resolve().parent.parent
            / "data"
            / "public"
            / "match-history.json"
        )
        keys: set[str] = set()
        if not cache_path.is_file():
            return keys
        try:
            raw = json.loads(cache_path.read_text(encoding="utf-8"))
            rows = list(
                (raw.get("matches") if isinstance(raw, dict) else raw) or []
            )
        except Exception:
            return keys
        for m in rows:
            if not isinstance(m, dict):
                continue
            ended = str(m.get("endedAt") or "")
            # normalize Z / +00:00
            ended = ended.replace("+00:00", "Z")
            if ended.endswith(".000Z"):
                ended = ended[:-5] + "Z"
            server = str(m.get("serverKey") or "TPUB1")
            base = [
                ended[:19],  # YYYY-MM-DDTHH:MM:SS
                str(m.get("mapName") or ""),
                str(int(m.get("score1") or 0)),
                str(int(m.get("score2") or 0)),
            ]
            # Always key by server — PB1/PB2 can share map/score/time.
            keys.add("|".join([*base, server]))
            # Legacy keys (no server) kept only for pre-TPUB2 history rows.
            keys.add("|".join(base))
        return keys

    def _match_events_from_wonlost_text(
        self, text: str, server_key: str
    ) -> list[dict[str, Any]]:
        """Pair won/lost lines offline (same ts+layer) → match events."""
        buf: dict[str, dict[str, Any]] = {}
        out: list[dict[str, Any]] = []
        for line in text.splitlines():
            if "has won the match" not in line and "has lost the match" not in line:
                continue
            mm = MATCH_RESULT_RE.search(line)
            if not mm:
                continue
            layer = (mm.group("layer") or "").strip()
            level = (mm.group("level") or "").strip()
            if re.search(r"\bseed\b", layer, re.I) or re.search(r"\bseed\b", level, re.I):
                continue
            team = int(mm.group("team"))
            faction = (mm.group("faction") or "").strip()
            side = (mm.group("side") or "").strip()
            outcome = (mm.group("outcome") or "").lower()
            tickets = int(mm.group("tickets"))
            ts = mm.group("ts")
            at = parse_ts(ts)
            key = f"{ts}|{layer}"
            slot = buf.get(key)
            if not slot:
                slot = {
                    "at": at,
                    "mapName": level,
                    "layerName": layer,
                    "teams": {},
                    "winnerTeam": None,
                    "winnerName": None,
                }
                buf[key] = slot
            slot["teams"][team] = {
                "faction": faction,
                "side": side,
                "score": tickets,
            }
            if outcome == "won":
                slot["winnerTeam"] = team
                slot["winnerName"] = faction
            if 1 in slot["teams"] and 2 in slot["teams"] and slot.get("winnerTeam"):
                t1, t2 = slot["teams"][1], slot["teams"][2]
                out.append(
                    {
                        "type": "match",
                        "at": slot["at"],
                        "serverKey": server_key,
                        "mapName": slot["mapName"],
                        "layerName": slot["layerName"],
                        "faction1": t1["faction"],
                        "faction1Side": t1["side"],
                        "score1": t1["score"],
                        "faction2": t2["faction"],
                        "faction2Side": t2["side"],
                        "score2": t2["score"],
                        "winnerTeam": slot["winnerTeam"],
                        "winnerName": slot["winnerName"],
                    }
                )
                buf.pop(key, None)
        return out

    def recover_missed_public_matches(
        self, client: paramiko.SSHClient | None = None
    ) -> int:
        """Re-scan recent TPUB1+TPUB2 won/lost lines and ingest any gap vs history.

        Live tail can skip a map end during restart/deploy; log still has the pair.
        """
        pub_targets = [
            (key, path)
            for key, path in self.targets
            if key in PUBLIC_MATCH_SERVERS
        ]
        if not pub_targets:
            return 0

        own_client = client is None
        total_missing = 0
        try:
            if own_client:
                client = self._ssh()
            assert client is not None
            day = datetime.now(timezone.utc).strftime("%Y.%m.%d")
            known = self._history_match_keys()
            missing: list[dict[str, Any]] = []
            for server_key, log_path in pub_targets:
                text = ""
                cache_name = (
                    "_tmp_tpub1_logs_cache"
                    if server_key in ("TPUB1", "PB1", "PUB")
                    else "_tmp_tpub2_logs_cache"
                )
                cache_log = (
                    Path(__file__).resolve().parent / cache_name / "SquadGame.log"
                )
                if (
                    cache_log.is_file()
                    and (time.time() - cache_log.stat().st_mtime) < 3600
                ):
                    try:
                        size = cache_log.stat().st_size
                        with cache_log.open("rb") as f:
                            f.seek(max(0, size - 40_000_000))
                            text = f.read().decode("utf-8", "replace")
                    except Exception as e:
                        _safe_print(
                            "recover read cache",
                            server_key,
                            type(e).__name__,
                            e,
                            file=sys.stderr,
                        )
                if not text:
                    try:
                        cmd = (
                            f"grep -E 'has (won|lost) the match' {log_path} "
                            f"2>/dev/null | grep '{day}' | tail -n 120 || true"
                        )
                        _, out, _ = client.exec_command(cmd, timeout=120)
                        text = out.read().decode("utf-8", "replace")
                    except Exception as e:
                        _safe_print(
                            "recover ssh grep",
                            server_key,
                            type(e).__name__,
                            e,
                            file=sys.stderr,
                        )
                        continue
                events = self._match_events_from_wonlost_text(text, server_key)
                for ev in events:
                    ended = str(ev.get("at") or "").replace("+00:00", "Z")[:19]
                    sk = str(ev.get("serverKey") or server_key)
                    k = "|".join(
                        [
                            ended,
                            str(ev.get("mapName") or ""),
                            str(int(ev.get("score1") or 0)),
                            str(int(ev.get("score2") or 0)),
                            sk,
                        ]
                    )
                    # Dedup only by server-aware key. Legacy no-server keys must
                    # NOT hide TPUB2 matches that collide with TPUB1 on map/score.
                    if k in known:
                        continue
                    missing.append(ev)
                    known.add(k)
            if not missing:
                return 0
            _safe_print(
                f"public match recover: {len(missing)} missing → ingest",
                flush=True,
            )
            try:
                self._post(missing)
            except Exception as e:
                _safe_print(
                    "recover post fail", type(e).__name__, e, file=sys.stderr
                )
                return 0
            total_missing = len(missing)
        finally:
            if own_client and client is not None:
                try:
                    client.close()
                except Exception:
                    pass
        return total_missing

    def poll_once(self) -> None:
        last_err: Exception | None = None
        client = None
        for attempt in range(1, 4):
            try:
                client = self._ssh()
                last_err = None
                break
            except Exception as e:
                last_err = e
                _safe_print(f"ssh connect retry {attempt}/3", type(e).__name__, e, file=sys.stderr)
                time.sleep(min(5 * attempt, 15))
        if client is None:
            _safe_print("poll error", type(last_err).__name__, last_err, file=sys.stderr)
            # всё равно трогаем state mtime, чтобы watchdog не бесился
            try:
                self._save_state()
            except Exception:
                pass
            return
        try:
            batch: list[dict[str, Any]] = []
            for server_key, log_path in self.targets:
                try:
                    batch.extend(self._catchup_backups(client, server_key, log_path))
                    batch.extend(self._poll_one(client, server_key, log_path))
                except Exception as e:
                    _safe_print(
                        f"poll {server_key} error",
                        type(e).__name__,
                        e,
                        file=sys.stderr,
                    )
            self._post(batch)
            now = time.time()
            if now - self._public_match_recover_last >= self._public_match_recover_every:
                self._public_match_recover_last = now
                try:
                    # Fill maps missed by live tail (restart/deploy gap).
                    self.recover_missed_public_matches(client)
                except Exception as e:
                    _safe_print(
                        "public match recover fail",
                        type(e).__name__,
                        e,
                        file=sys.stderr,
                    )
            self.maybe_rebuild_public_rp()
            self.maybe_sync_train_tr1()
            self.maybe_sync_cw_tr()
            self.maybe_sync_tournament()
            self.maybe_rp_lag_alerts()
            self._save_state()
        finally:
            try:
                client.close()
            except Exception:
                pass

    def _lock_pid_alive(self, lock: Path) -> bool | None:
        """True/False if lock embeds pid=N; None if format has no pid."""
        try:
            text = lock.read_text(encoding="utf-8", errors="replace")
        except OSError:
            return None
        m = re.search(r"\bpid=(\d+)\b", text)
        if not m:
            return None
        try:
            pid = int(m.group(1))
        except ValueError:
            return None
        try:
            os.kill(pid, 0)
            return True
        except ProcessLookupError:
            return False
        except PermissionError:
            return True

    def _lock_busy(self, lock: Path, ttl: int) -> bool:
        try:
            if not lock.is_file():
                return False
            alive = self._lock_pid_alive(lock)
            if alive is False:
                # Holder died — don't wait out TTL (cw-tr orphan class).
                lock.unlink(missing_ok=True)
                return False
            age = time.time() - lock.stat().st_mtime
            if age > ttl:
                # TTL expired but holder PID still alive → keep busy.
                # Previously we unlinked and spawned a second heavy job
                # (tournament-sync CPU-bound 15–20 min → parallel cw/train).
                if alive is True:
                    return True
                lock.unlink(missing_ok=True)
                return False
            return True
        except Exception:
            return False

    def _heavy_job_busy(self) -> bool:
        return self._lock_busy(self._heavy_lock, self._heavy_lock_ttl)

    def _public_rp_busy(self) -> bool:
        return self._lock_busy(self._public_rp_lock, self._public_rp_lock_ttl)

    def _write_lock(self, lock: Path, label: str, pid: int | None = None) -> None:
        pid_bit = f" pid={pid}" if pid and pid > 0 else ""
        lock.write_text(
            f"{label}{pid_bit} {datetime.now(timezone.utc).isoformat()}\n",
            encoding="utf-8",
        )

    def _try_acquire_lock(self, lock: Path, ttl: int, label: str) -> bool:
        if self._lock_busy(lock, ttl):
            return False
        try:
            # PID filled in by _spawn_low_priority after Popen (child bash/python).
            self._write_lock(lock, label, pid=None)
            return True
        except Exception:
            return False

    def _try_acquire_heavy_lock(self, label: str) -> bool:
        return self._try_acquire_lock(self._heavy_lock, self._heavy_lock_ttl, label)

    def _load_too_high(self, limit: float | None = None) -> bool:
        """Skip heavy jobs only when the box is actually hot.

        1.35 was the 2-vCPU cap. On plaza (20 cores) that skipped every
        digitize, so TR maps never landed until someone ran sync by hand.
        """
        if limit is None:
            raw = os.environ.get("BB_HEAVY_LOAD_LIMIT", "").strip()
            if raw:
                try:
                    limit = float(raw)
                except ValueError:
                    limit = None
            if limit is None:
                cpus = os.cpu_count() or 2
                limit = 1.35 if cpus <= 2 else cpus * 0.7
        try:
            load1 = os.getloadavg()[0]
        except (AttributeError, OSError):
            return False
        if load1 >= limit:
            _safe_print(
                f"heavy job skip — loadavg {load1:.2f} >= {limit}",
                flush=True,
            )
            return True
        return False

    def _spawn_low_priority(
        self,
        script: Path,
        log_path: Path,
        *,
        env: dict[str, str] | None = None,
        lock_label: str,
        lock_path: Path | None = None,
        lock_ttl: int | None = None,
        extra_args: list[str] | None = None,
    ) -> bool:
        """Start heavy Python job with nice/ionice; single-flight via lock file."""
        if self._load_too_high():
            return False
        lock = lock_path or self._heavy_lock
        ttl = self._heavy_lock_ttl if lock_ttl is None else lock_ttl
        if not self._try_acquire_lock(lock, ttl, lock_label):
            _safe_print(f"{lock_label} skip — already running", flush=True)
            return False
        import shutil

        cmd = [sys.executable, str(script), *(extra_args or [])]
        if shutil.which("nice"):
            cmd = ["nice", "-n", "15", *cmd]
        if shutil.which("ionice"):
            cmd = ["ionice", "-c3", *cmd]
        # Child clears lock when done (wrapper via bash if available).
        bash = shutil.which("bash")
        try:
            log_f = open(log_path, "a", encoding="utf-8")
            run_env = env or {**os.environ}
            if bash:
                import shlex

                # Release lock after job exits so the next rebuild can start.
                inner = " ".join(shlex.quote(c) for c in cmd)
                lock_q = shlex.quote(str(lock))
                wrapper = f"{inner}; ec=$?; rm -f {lock_q}; exit $ec"
                proc = subprocess.Popen(
                    [bash, "-c", wrapper],
                    cwd=str(script.parent),
                    stdout=log_f,
                    stderr=subprocess.STDOUT,
                    start_new_session=True,
                    env=run_env,
                )
            else:
                proc = subprocess.Popen(
                    cmd,
                    cwd=str(script.parent),
                    stdout=log_f,
                    stderr=subprocess.STDOUT,
                    start_new_session=True,
                    env=run_env,
                )
            try:
                self._write_lock(lock, lock_label, pid=proc.pid)
            except Exception:
                pass
            return True
        except Exception:
            try:
                lock.unlink(missing_ok=True)
            except Exception:
                pass
            raise

    def _history_ahead_of_ladder(self) -> bool:
        """True when newest PB1 history row is not yet on the RP ladder."""
        try:
            hist_p = (
                Path(__file__).resolve().parent.parent
                / "data"
                / "public"
                / "match-history.json"
            )
            ladder_p = (
                Path(__file__).resolve().parent.parent
                / "data"
                / "public"
                / "rp-ladder.json"
            )
            if not hist_p.is_file() or not ladder_p.is_file():
                return False
            hist = json.loads(hist_p.read_text(encoding="utf-8"))
            rows = list(
                (hist.get("matches") if isinstance(hist, dict) else hist) or []
            )
            if not rows:
                return False
            newest = max(rows, key=lambda m: str(m.get("endedAt") or ""))
            ended = str(newest.get("endedAt") or "")
            if not ended:
                return False
            # endedAt Z → ladder id uses MSK wall clock of match start; match by
            # map token + calendar day from endedAt (UTC ok for same evening).
            ladder = json.loads(ladder_p.read_text(encoding="utf-8"))
            ids = {str(m.get("id") or "") for m in (ladder.get("matches") or [])}
            map_name = str(newest.get("mapName") or newest.get("layerName") or "")
            token = re.sub(r"[^a-z0-9]+", "-", map_name.lower()).strip("-")
            day = ended[:10].replace("-", "")  # YYYYMMDD UTC
            # Accept either UTC day or MSK day (UTC+3) in id prefix.
            day_msk = ""
            try:
                dt = datetime.fromisoformat(ended.replace("Z", "+00:00"))
                day_msk = dt.astimezone(timezone(timedelta(hours=3))).strftime("%Y%m%d")
            except Exception:
                pass
            for mid in ids:
                if token and token.split("-")[0] and token in mid:
                    if mid.startswith(day) or (day_msk and mid.startswith(day_msk)):
                        return False
            # Fallback: if ladder updatedAt older than match end → behind
            upd = str(ladder.get("updatedAt") or "")
            if upd and ended:
                try:
                    u = datetime.fromisoformat(upd.replace("Z", "+00:00"))
                    e = datetime.fromisoformat(ended.replace("Z", "+00:00"))
                    if u < e:
                        return True
                except Exception:
                    pass
            return True
        except Exception as e:
            _safe_print("history/ladder gap check", type(e).__name__, e, file=sys.stderr)
            return False

    def maybe_rebuild_public_rp(
        self, *, force: bool = False, full: bool = False
    ) -> None:
        """Append new PB1 matches into RP ladder (incremental unless full=True).

        force= skip debounce and start now. full= rare complete rescore.
        """
        if not force and not full and not self._public_rp_pending:
            if self._history_ahead_of_ladder():
                self._public_rp_pending = True
            else:
                return
        now = time.time()
        if not force and not full and (now - self._public_rp_last) < self._public_rp_debounce:
            return
        script = Path(__file__).resolve().parent / "build_public_rp_ledger.py"
        if not script.is_file():
            return
        if self._public_rp_busy():
            # Keep pending so we retry next poll after current score finishes.
            self._public_rp_pending = True
            _safe_print("public RP deferred — score already running", flush=True)
            return
        mode = "full" if full else "incremental"
        log_path = Path(__file__).resolve().parent / "_tmp_public_rp_rebuild.log"
        run_env = {**os.environ}
        if full:
            run_env["PUBLIC_RP_FULL"] = "1"
        else:
            run_env.pop("PUBLIC_RP_FULL", None)
        started = self._spawn_low_priority(
            script,
            log_path,
            env=run_env,
            lock_label="public-rp",
            lock_path=self._public_rp_lock,
            lock_ttl=self._public_rp_lock_ttl,
            extra_args=["--full"] if full else None,
        )
        if not started:
            self._public_rp_pending = True
            return
        self._public_rp_pending = False
        self._public_rp_last = now
        _safe_print(f"public RP rebuild start ({mode}, background, nice)", flush=True)

    def _kv_public_env(self, env: dict[str, str]) -> dict[str, str]:
        """VPS: write into live KV tree (warehouse or kv-cache)."""
        if env.get("BB_KV_PUBLIC") or env.get("KV_LOCAL_DIR"):
            return env
        for cand in (
            Path("/var/www/blackberry-kv"),
            Path("/var/www/bb-squad-platform/data/kv-cache"),
            Path(__file__).resolve().parents[1] / "data" / "kv-cache",
        ):
            if (cand / "data" / "training").is_dir() or (
                cand / "public" / "data" / "training"
            ).is_dir():
                if (cand / "public" / "data" / "training").is_dir():
                    env["BB_KV_PUBLIC"] = str(cand / "public")
                else:
                    env["BB_KV_PUBLIC"] = str(cand)
                break
        return env

    def maybe_sync_train_tr1(self) -> None:
        """All TR* servers: digitize closed maps, including after 00:00 MSK."""
        now = time.time()
        last = getattr(self, "_train_sync_last", 0.0)
        # Fruit Strike day: do not write anything into training matches.
        msk_now = datetime.now(timezone.utc) + timedelta(hours=3)
        if os.environ.get("BB_SKIP_TRAIN_SYNC", "").strip() in ("1", "true", "yes"):
            return
        if msk_now.date().isoformat() == "2026-10-31":
            # Tournament night — only sync_tournament_from_tr_logs.
            return
        # Evening through the night tail (MSK≈UTC+3). 00:00–03:59 stays on the
        # fast poll so a full round after midnight is written before the 03:00
        # log rotate. Daytime: rare (saves RAM/CPU).
        msk_hour = msk_now.hour
        in_train_window = msk_hour >= 21 or msk_hour < 4
        interval = 90 if in_train_window else 1800
        if (now - last) < interval:
            return
        if self._heavy_job_busy():
            # Do NOT advance _train_sync_last — retry next poll as soon as lock frees.
            # Throttle log spam (was ~every 3s → deferred≈2000+ false heavy-lock alerts).
            last_def = getattr(self, "_train_deferred_log_at", 0.0)
            if (now - last_def) >= 60:
                self._train_deferred_log_at = now
                _safe_print("train sync deferred — heavy job running", flush=True)
            return
        self._train_sync_last = now
        script = Path(__file__).resolve().parent / "sync_train_from_tr1_logs.py"
        if not script.is_file():
            return
        _safe_print("train fleet sync start (background, nice)", flush=True)
        try:
            log_path = Path(__file__).resolve().parent / "_tmp_train_tr1_sync.log"
            scripts_dir = Path(__file__).resolve().parent
            env = {
                **os.environ,
                "TR1_LOG_CACHE": str(scripts_dir / "_tmp_tr1_logs_cache"),
                "TR2_LOG_CACHE": str(scripts_dir / "_tmp_tr2_logs_cache"),
                "BB_LOG_CACHE_ROOT": str(scripts_dir / "_tmp_squad_logs"),
            }
            env = self._kv_public_env(env)
            self._spawn_low_priority(
                script, log_path, env=env, lock_label="train-sync"
            )
        except Exception as e:
            _safe_print(
                "train fleet sync error",
                type(e).__name__,
                e,
                file=sys.stderr,
            )

    def maybe_rp_lag_alerts(self) -> None:
        """Telegram if public RP lags. Тренировочный RP выключен с 26.10."""
        now = time.time()
        last = getattr(self, "_rp_lag_alert_last", 0.0)
        if (now - last) < 300:
            return
        self._rp_lag_alert_last = now
        try:
            import train_rp_guard as TRG  # noqa: WPS433
        except Exception as e:
            _safe_print("rp lag alert import fail", type(e).__name__, e, flush=True)
            return
        env = self._kv_public_env({**os.environ})
        root = Path(env.get("BB_KV_PUBLIC") or env.get("KV_LOCAL_DIR") or "")
        if not root.is_dir():
            return
        try:
            pub_dir = root / "data" / "public"
            if pub_dir.is_dir():
                TRG.clear_pending_done(pub_dir, kind="public")
                missing_p = TRG.public_ids_needing_rp(pub_dir)
                if missing_p:
                    TRG.enqueue_pending(
                        pub_dir, missing_p, reason="collector-scan", kind="public"
                    )
                alerted_p = TRG.alert_stale_pending(pub_dir, kind="public")
                if alerted_p:
                    _safe_print(f"telegram public RP lag: {alerted_p}", flush=True)
        except Exception as e:
            _safe_print("rp lag alert error", type(e).__name__, e, flush=True)

    def maybe_sync_cw_tr(self) -> None:
        """CW on any TR: both sides, calendar server ignored."""
        now = time.time()
        last = getattr(self, "_cw_tr_sync_last", 0.0)
        # CW slots often 17–21 UTC; poll every 3 min near then, else 20 min.
        utc_hour = datetime.now(timezone.utc).hour
        in_cw_window = 14 <= utc_hour <= 22
        interval = 180 if in_cw_window else 1200
        if (now - last) < interval:
            return
        if self._heavy_job_busy():
            last_def = getattr(self, "_cw_deferred_log_at", 0.0)
            if (now - last_def) >= 60:
                self._cw_deferred_log_at = now
                _safe_print("CW TR sync deferred — heavy job running", flush=True)
            return
        self._cw_tr_sync_last = now
        script = Path(__file__).resolve().parent / "sync_kv_cw_from_tr_logs.py"
        if not script.is_file():
            return
        _safe_print("CW TR sync start (background, nice)", flush=True)
        try:
            log_path = Path(__file__).resolve().parent / "_tmp_cw_tr_sync.log"
            env = {
                **os.environ,
                "TR1_LOG_CACHE": str(
                    Path(__file__).resolve().parent / "_tmp_tr1_logs_cache"
                ),
                "TR2_LOG_CACHE": str(
                    Path(__file__).resolve().parent / "_tmp_tr2_logs_cache"
                ),
            }
            env = self._kv_public_env(env)
            self._spawn_low_priority(
                script, log_path, env=env, lock_label="cw-tr-sync"
            )
        except Exception as e:
            _safe_print(
                "CW TR sync error",
                type(e).__name__,
                e,
                file=sys.stderr,
            )

    def maybe_sync_tournament(self) -> None:
        """Fruit Strike: TR1…TR5 → bracket live JSON (natural end only)."""
        now = time.time()
        last = getattr(self, "_tournament_sync_last", 0.0)
        # Tournament day / evening: poll often; otherwise rare.
        msk_hour = (datetime.now(timezone.utc).hour + 3) % 24
        in_window = msk_hour >= 17 or msk_hour < 3
        # Live bracket night: every ~45s so R1 appears before R2 ends.
        interval = 45 if in_window else 1800
        if (now - last) < interval:
            return
        if self._heavy_job_busy():
            last_def = getattr(self, "_tournament_deferred_log_at", 0.0)
            if (now - last_def) >= 60:
                self._tournament_deferred_log_at = now
                _safe_print("tournament sync deferred — heavy job running", flush=True)
            return
        self._tournament_sync_last = now
        script = Path(__file__).resolve().parent / "sync_tournament_from_tr_logs.py"
        if not script.is_file():
            return
        _safe_print("tournament sync start (background, nice)", flush=True)
        try:
            log_path = Path(__file__).resolve().parent / "_tmp_tournament_sync.log"
            env = {**os.environ}
            self._spawn_low_priority(
                script, log_path, env=env, lock_label="tournament-sync"
            )
        except Exception as e:
            _safe_print(
                "tournament sync error",
                type(e).__name__,
                e,
                file=sys.stderr,
            )

    def process_backfill_jobs(self) -> None:
        """После регистрации: дозалить join/leave из логов за прошлые дни."""
        headers = {
            "Authorization": f"Bearer {self.ingest_secret}",
            "Content-Type": "application/json",
        }
        try:
            r = requests.get(
                self.backfill_jobs_url,
                headers=headers,
                params={"limit": "2"},
                timeout=30,
            )
        except Exception as e:
            _safe_print("backfill jobs fetch fail", type(e).__name__, e, file=sys.stderr)
            return
        if r.status_code >= 300:
            # endpoint ещё не задеплоен — тихо
            if r.status_code != 404:
                _safe_print("backfill jobs HTTP", r.status_code, r.text[:200], file=sys.stderr)
            return
        jobs = (r.json() or {}).get("jobs") or []
        if not jobs:
            return
        script = Path(__file__).resolve().parent / "backfill_player_sessions.py"
        for job in jobs:
            jid = job.get("id")
            steam = str(job.get("steamId") or "").strip()
            nick = str(job.get("nick") or "").strip()
            _safe_print("backfill job start", jid, steam, nick)
            ok = False
            err = None
            try:
                cmd = [sys.executable, str(script), "--steam", steam]
                if nick:
                    cmd += ["--nick", nick]
                proc = subprocess.run(
                    cmd,
                    cwd=str(script.parent),
                    timeout=900,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                )
                if proc.stdout:
                    _safe_print(proc.stdout[-1500:])
                if proc.returncode != 0:
                    err = (proc.stderr or proc.stdout or f"exit {proc.returncode}")[-500:]
                    raise RuntimeError(err)
                ok = True
            except Exception as e:
                err = str(e)[:500]
                _safe_print("backfill job fail", jid, err, file=sys.stderr)
            try:
                requests.post(
                    self.backfill_jobs_url,
                    headers=headers,
                    json={"complete": {"id": jid, "ok": ok, "error": err}},
                    timeout=30,
                )
            except Exception as e:
                _safe_print("backfill complete fail", type(e).__name__, e, file=sys.stderr)

    def run(self) -> None:
        _safe_print(
            "collector start",
            self.host,
            ", ".join(f"{k}={p}" for k, p in self.targets),
        )
        # Clear only the public-RP lock on boot (never kick a full 14d rescore —
        # that blocked Gorodok while scoring Oct 4). Incremental gap fill only.
        try:
            if self._public_rp_lock.is_file():
                age = time.time() - self._public_rp_lock.stat().st_mtime
                if age > 60:
                    self._public_rp_lock.unlink(missing_ok=True)
                    _safe_print(
                        f"cleared stale public-rp lock on boot (age={int(age)}s)",
                        flush=True,
                    )
        except Exception as e:
            _safe_print("public-rp lock boot clear", type(e).__name__, e, file=sys.stderr)
        self._public_rp_pending = True
        try:
            self.maybe_rebuild_public_rp(force=True, full=False)
        except Exception as e:
            _safe_print("public RP boot rebuild", type(e).__name__, e, file=sys.stderr)
        ticks = 0
        # Раз в час снова дочитать свежие backup (пропуск leave в live / рестарт).
        rebackup_every = max(1, int(3600 / max(self.poll_sec, 1)))
        stale_tick_every = max(1, int(60 / max(self.poll_sec, 1)))
        # Очередь дозаливки после регистрации — раз в ~2 мин
        backfill_every = max(1, int(120 / max(self.poll_sec, 1)))
        # Gap check every ~60s; never full-rescore on this tick (full = nightly/manual).
        public_rp_every = max(1, int(60 / max(self.poll_sec, 1)))
        while True:
            try:
                ticks += 1
                if ticks % rebackup_every == 0:
                    for key, _ in self.targets:
                        self._pending_backup_catchup.add(key)
                    # разрешить перечитать 2 самых свежих backup
                    for name in sorted(self.processed_backups, reverse=True)[:2]:
                        self.processed_backups.discard(name)
                    _safe_print("hourly backup re-catchup armed", flush=True)
                self.poll_once()
                if ticks % public_rp_every == 0:
                    try:
                        if self._history_ahead_of_ladder():
                            self._public_rp_pending = True
                            self.maybe_rebuild_public_rp(force=True, full=False)
                        elif self._public_rp_pending:
                            self.maybe_rebuild_public_rp(force=True, full=False)
                    except Exception as e:
                        _safe_print(
                            "public RP tick fail",
                            type(e).__name__,
                            e,
                            file=sys.stderr,
                        )
                if ticks % backfill_every == 0:
                    try:
                        self.process_backfill_jobs()
                    except Exception as e:
                        _safe_print(
                            "backfill tick fail",
                            type(e).__name__,
                            e,
                            file=sys.stderr,
                        )
                # Пустой POST → на сайте stale-close висяков >18ч
                if ticks % stale_tick_every == 0:
                    try:
                        requests.post(
                            self.ingest_url,
                            headers={
                                "Authorization": f"Bearer {self.ingest_secret}",
                                "Content-Type": "application/json",
                            },
                            json={"events": []},
                            timeout=20,
                        )
                    except Exception as e:
                        _safe_print(
                            "stale-tick fail",
                            type(e).__name__,
                            e,
                            file=sys.stderr,
                        )
            except Exception as e:
                _safe_print("poll error", type(e).__name__, e, file=sys.stderr)
            time.sleep(self.poll_sec)


if __name__ == "__main__":
    here = Path(__file__).resolve().parent
    load_dotenv_file(here / ".squad-collector.env", override=True)
    # Refresh TR* sets after dotenv (SQUAD_SERVERS may add TR4/TR5).
    globals()["TRAINING_HIT_ROLE_SERVERS"] = _train_hit_servers()
    globals()["ROLE_SERVERS"] = _role_servers()
    Collector().run()
