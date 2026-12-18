#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Build training RP (Respect Points) ledger from TR1 logs.

Legacy (date < 2026-10-05): Die ±N, TK both −N, revive N*0.6, Wound=0; weight=PWR.
New (date >= cutover): unified N×coefs; weight=current train RP. See rp_log_parse.
"""
from __future__ import annotations

import json
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import rp_log_parse as R  # noqa: E402
import os


def _resolve_kv_public() -> Path:
    """Same roots as sync_train_from_tr1_logs (VPS kv-cache / blackberry-kv / monorepo)."""
    env = (os.environ.get("BB_KV_PUBLIC") or os.environ.get("KV_LOCAL_DIR") or "").strip()
    cands: list[Path] = []
    if env:
        p = Path(env)
        cands += [p, p / "public"]
    cands += [
        Path("/var/www/blackberry-kv"),
        Path("/var/www/bb-squad-platform/data/kv-cache"),
        HERE.parents[1] / "KV" / "public",
        HERE.parents[0] / "data" / "kv-cache",
    ]
    for c in cands:
        try:
            if (c / "data" / "training").is_dir():
                return c
        except OSError:
            continue
    fallback = HERE.parents[1] / "KV" / "public"
    (fallback / "data" / "training" / "players").mkdir(parents=True, exist_ok=True)
    return fallback


KV_PUBLIC = _resolve_kv_public()
CACHE = Path(os.environ.get("TR1_LOG_CACHE", str(HERE / "_tmp_tr1_logs_cache")))
TRAIN = KV_PUBLIC / "data" / "training"
PLAYERS = TRAIN / "players"
TIERS = KV_PUBLIC / "data" / "tiers.json"
if not TIERS.is_file():
    TIERS = HERE.parents[1] / "KV" / "public" / "data" / "tiers.json"
OUT = TRAIN / "rp-ledger.json"
OUT_LADDER = TRAIN / "rp-ladder.json"
print(f"build_train_rp KV_PUBLIC={KV_PUBLIC}", flush=True)

START_RP = 1000.0
MIN_RP = 1.0  # ниже 1 нельзя (канон 05.10.2026)
# Revive gives the same weight formula as Die, then scaled — medics shouldn't leapfrog tops
REVIVE_COEF = 0.6
LINE_TS = re.compile(r"^\[(?P<ts>\d{4}\.\d{2}\.\d{2}-\d{2}\.\d{2}\.\d{2}:\d{3})\]")
PC_STEAM = re.compile(
    r"PC=(?P<nick>[^\s(]+)\s*\(Online IDs:\s*EOS:\s*(?P<eos>[0-9a-fA-F]+)\s+steam:\s*(?P<steam>7656\d+)",
    re.I,
)
DIE_RE = re.compile(
    r"Die\(\):\s*Player:(?P<victim>.+?)\s+KillingDamage=(?P<dmg>[-\d.]+)\s+from\s+\S+\s+"
    r"\(Online IDs:\s*EOS:\s*(?P<eos>[0-9a-fA-F]+)\s+steam:\s*(?P<steam>7656\d+)",
    re.I,
)
REVIVE_RE = re.compile(
    r"LogSquad:\s*(?P<medic>.+?)\s*\(Online IDs:\s*EOS:\s*[0-9a-fA-F]+\s+steam:\s*(?P<msteam>7656\d+)\)\s+"
    r"has revived\s+(?P<patient>.+?)\s*\(Online IDs:\s*EOS:\s*[0-9a-fA-F]+\s+steam:\s*(?P<psteam>7656\d+)\)",
    re.I,
)
TAG_RE = re.compile(r"^\[(?:BB|BBCOP|BBC|BBr)\]\s*", re.I)
INACTIVE_RE = re.compile(
    r"ChangeState\(\):\s*PC=(?P<nick>.+?)\s+\(Online IDs:.*?steam:\s*(?P<steam>7656\d+)\).*?"
    r"OldState=Playing\s+NewState=Inactive",
    re.I,
)

def _load_auto_matches() -> list[dict]:
    """Matches discovered by sync_train_from_tr1_logs.py (start/end ISO)."""
    path = TRAIN / "_auto_matches.json"
    if not path.is_file():
        return []
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return []
    try:
        import train_rp_guard as TRG  # noqa: WPS433
    except Exception:
        TRG = None  # type: ignore
    out = []
    for m in raw or []:
        if m.get("skip") or str(m.get("id") or "").endswith("-skip"):
            continue
        try:
            mid = str(m["id"])
            date_ymd = str(m["date"])
            log_name = str(m.get("log") or "")
            server_key = str(m.get("serverKey") or "") or None
            # Prefer pinned stable log; rewrite rotating names if pin exists.
            if TRG is not None:
                resolved = TRG.resolve_match_log(
                    log_name, mid=mid, date_ymd=date_ymd, server=server_key
                )
                if resolved is not None:
                    log_name = resolved.name
            out.append(
                {
                    "id": mid,
                    "map": m.get("map") or "—",
                    "date": date_ymd,
                    "log": log_name,
                    "serverKey": server_key,
                    "start": datetime.fromisoformat(m["start"]),
                    "end": datetime.fromisoformat(m["end"]),
                }
            )
        except Exception:
            continue
    return out


# chronological (manual + auto)
MATCHES = [
    {
        "id": "29-albasrah",
        "map": "SEC 26 AlBasrah AAS v1",
        "date": "2026-09-29",
        "log": "SquadGame-backup-2026.09.30-03.00.27.log",
        "start": datetime(2026, 9, 29, 19, 56, 44, tzinfo=timezone.utc),
        "end": datetime(2026, 9, 29, 20, 35, 50, tzinfo=timezone.utc),
    },
    {
        "id": "29-albasrah-2",
        "map": "SEC 26 AlBasrah AAS v1",
        "date": "2026-09-29",
        "log": "SquadGame-backup-2026.09.30-03.00.27.log",
        "start": datetime(2026, 9, 29, 20, 35, 50, tzinfo=timezone.utc),
        "end": datetime(2026, 9, 29, 21, 20, 13, tzinfo=timezone.utc),
    },
    {
        "id": "30-mutaha",
        "map": "Mutaha AAS v1",
        "date": "2026-09-30",
        "log": "SquadGame-backup-2026.10.01-03.00.20.log",
        "start": datetime(2026, 9, 30, 19, 23, 28, tzinfo=timezone.utc),
        "end": datetime(2026, 9, 30, 20, 10, 31, tzinfo=timezone.utc),
    },
    {
        "id": "30-narva",
        "map": "Narva AAS v2",
        "date": "2026-09-30",
        "log": "SquadGame-backup-2026.10.01-03.00.20.log",
        "start": datetime(2026, 9, 30, 20, 10, 31, tzinfo=timezone.utc),
        "end": datetime(2026, 9, 30, 20, 53, 3, tzinfo=timezone.utc),
    },
    {
        "id": "02-gorodok",
        "map": "Gorodok AAS v1",
        "date": "2026-10-02",
        "log": "SquadGame-2026.10.02-gorodok.log",
        # InProgress → WaitingPostMatch (после 21:30 МСК, >10 мин, не Jensen)
        "start": datetime(2026, 10, 2, 18, 45, 39, tzinfo=timezone.utc),
        "end": datetime(2026, 10, 2, 19, 34, 25, tzinfo=timezone.utc),
    },
    {
        "id": "02-mutaha",
        "map": "Mutaha RAAS v1",
        "date": "2026-10-02",
        "log": "SquadGame-2026.10.02-mutaha.log",
        # InProgress 22:48:25 → WaitingPostMatch 23:27:00 МСК
        "start": datetime(2026, 10, 2, 19, 48, 25, tzinfo=timezone.utc),
        "end": datetime(2026, 10, 2, 20, 27, 0, tzinfo=timezone.utc),
    },
    {
        "id": "02-fallujah",
        "map": "Fallujah AAS v1",
        "date": "2026-10-02",
        "log": "SquadGame-2026.10.02-fallujah.log",
        # InProgress 23:29:49 → WaitingPostMatch 00:32:42 МСК (+1)
        "start": datetime(2026, 10, 2, 20, 29, 49, tzinfo=timezone.utc),
        "end": datetime(2026, 10, 2, 21, 32, 42, tzinfo=timezone.utc),
    },
    {
        "id": "03-kokan",
        "map": "Kokan AAS v2",
        "date": "2026-10-03",
        "log": "SquadGame-2026.10.03-kokan.log",
        # InProgress 21:40:55 → WaitingPostMatch 22:38:06 МСК · RGF 44–0
        "start": datetime(2026, 10, 3, 18, 40, 55, tzinfo=timezone.utc),
        "end": datetime(2026, 10, 3, 19, 38, 6, tzinfo=timezone.utc),
    },
    {
        "id": "03-chora",
        "map": "Chora AAS v3",
        "date": "2026-10-03",
        "log": "SquadGame-2026.10.03-chora.log",
        # InProgress 22:39:16 → WaitingPostMatch ~23:30:53 МСК · RGF 100–0 · 51:37
        "start": datetime(2026, 10, 3, 19, 39, 16, tzinfo=timezone.utc),
        "end": datetime(2026, 10, 3, 20, 30, 53, tzinfo=timezone.utc),
    },
    {
        "id": "03-foolsroad",
        "map": "Fool's Road RAAS v1",
        "date": "2026-10-03",
        "log": "SquadGame-2026.10.03-foolsroad.log",
        # InProgress 23:33:21 → WaitingPostMatch 00:40:11 МСК · PLA 3–0 · 66:50
        "start": datetime(2026, 10, 3, 20, 33, 21, tzinfo=timezone.utc),
        "end": datetime(2026, 10, 3, 21, 40, 11, tzinfo=timezone.utc),
    },
]
_seen_match_ids = {m["id"] for m in MATCHES}
for _am in _load_auto_matches():
    if _am["id"] not in _seen_match_ids:
        MATCHES.append(_am)
        _seen_match_ids.add(_am["id"])
# Optional cutover: BB_TRAIN_RP_SINCE=2026-10-20 drops legacy hardcoded + older auto
_RP_SINCE = (os.environ.get("BB_TRAIN_RP_SINCE") or "").strip()
if _RP_SINCE:
    MATCHES[:] = [m for m in MATCHES if str(m.get("date") or "") >= _RP_SINCE]
# RP weights depend on prior RP — always process in real time order
MATCHES.sort(key=lambda m: m["start"])

RANK_NAMES = [
    ("Iron", "iron"),
    ("Bronze", "bronze"),
    ("Silver", "silver"),
    ("Gold", "gold"),
    ("Platinum", "platinum"),
    ("Diamond", "diamond"),
    ("Legend", "legend"),
    ("Immortal", "immortal"),
    ("Master", "master"),
    ("Radiant", "radiant"),
    ("Eclipse", "eclipse"),
]
ROMAN = ("I", "II", "III")
STEP = 150
# Iron…Radiant (30) + Eclipse I–III (3) = 33×150 → 4950; Predator 4951+
RADIANT3_MAX = 1 + 33 * STEP - 1  # 4950
NAMED_RANK_LEVELS = 33


def strip_tag(n: str) -> str:
    n = (n or "").strip()
    if "?" in n:
        n = n.split("?", 1)[0]
    n = TAG_RE.sub("", n).strip()
    n = re.sub(r"^\[[^\]]+\]\s*", "", n).strip()
    return n


def nick_key(n: str) -> str:
    return re.sub(r"\s+", "", strip_tag(n).lower())


def load_alias_keys() -> dict[str, str]:
    """alias nick_key → canon nick_key (from tiers.json)."""
    out: dict[str, str] = {}
    if not TIERS.is_file():
        return out
    t = json.loads(TIERS.read_text(encoding="utf-8"))
    for raw, canon in (t.get("aliases") or {}).items():
        ak, ck = nick_key(str(raw)), nick_key(str(canon))
        if ak and ck:
            out[ak] = ck
            out.setdefault(ck, ck)
    return out


def canon_key(n: str, aliases: dict[str, str]) -> str:
    k = nick_key(n)
    return aliases.get(k, k)


def parse_ts(raw: str) -> datetime:
    raw = raw.rsplit(":", 1)[0] if re.search(r":\d{3}$", raw) else raw
    y, mo, d = raw[:10].split(".")
    h, mi, s = raw[11:].split(".")
    return datetime(int(y), int(mo), int(d), int(h), int(mi), int(s), tzinfo=timezone.utc)


def soft_sat(x: float, mid: float) -> float:
    v = max(0.0, x)
    return v / (v + (mid or 1.0))


def calc_pwr(g, w, r, n, k, d, c, tier: int) -> float:
    g = max(1, g)
    rr, nn, kk, dd, cc = r / g, n / g, k / g, d / g, c / g
    ww = w / g
    R, N, K, C = soft_sat(rr, 4), soft_sat(nn, 3), soft_sat(kk, 2.5), soft_sat(cc, 150)
    Surv = 1 - soft_sat(dd, 6)
    Support = 0.7 * R + 0.15 * N + 0.15 * C
    Fight = 0.35 * K + 0.25 * N + 0.3 * C + 0.1 * R
    Role = 0.65 * max(Support, Fight) + 0.35 * ((Support + Fight) / 2)
    Impact = 0.55 * Role + 0.2 * Surv + 0.25 * ww
    Conf = g / (g + 5)
    tm = {1: 1.4, 2: 1.3, 3: 1.2, 4: 1.1}.get(tier, 1.1)
    kd = (k / d) if d > 0 else (k if k > 0 else 1.0)
    return max(0.0, min(1000.0, 1000 * Impact * Conf * tm * (0.9 if kd < 1 else 1.0)))


def hunt_delta(pk: float, pv: float, pmax: float) -> float:
    """Pk = actor (killer/medic), Pv = other (victim/patient)."""
    pk = min(max(float(pk), 1.0), pmax)
    pv = min(max(float(pv), 1.0), pmax)
    if pmax <= 1:
        return 25.5
    return 1 + 49 * (pv - pk + pmax - 1) / (2 * (pmax - 1))


def rp_rank(rp: float) -> dict:
    rp_i = int(round(rp))
    if rp_i > RADIANT3_MAX:
        return {
            "label": "PREDATOR",
            "rankKey": "predator",
            "roman": "",
            "level": NAMED_RANK_LEVELS,
            "predator": True,
        }
    idx = 0 if rp_i < 1 else min(NAMED_RANK_LEVELS - 1, (rp_i - 1) // STEP)
    name, key = RANK_NAMES[idx // 3]
    roman = ROMAN[idx % 3]
    return {
        "label": f"{name.upper()} {roman}",
        "rankKey": key,
        "roman": roman,
        "level": idx,
        "predator": False,
    }


def load_pwr_map() -> tuple[dict[str, float], dict[str, str]]:
    tier_of: dict[str, int] = {}
    if TIERS.is_file():
        t = json.loads(TIERS.read_text(encoding="utf-8"))
        for i, field in enumerate(("tier1", "tier2", "tier3"), start=1):
            for n in t.get(field) or []:
                tier_of[nick_key(str(n))] = i
    agg: dict[str, dict] = {}
    disp: dict[str, str] = {}
    for fp in PLAYERS.glob("*.json"):
        dataj = json.loads(fp.read_text(encoding="utf-8"))
        rows = list(dataj.get("teamA") or []) + list(dataj.get("teamB") or [])
        for row in rows:
            if not isinstance(row, dict):
                continue
            nick = str(row.get("nick") or "").strip()
            if not nick:
                continue
            k = nick_key(nick)
            disp[k] = nick
            a = agg.setdefault(
                k, {"games": 0, "wins": 0, "res": 0, "nok": 0, "kills": 0, "deaths": 0, "dmg": 0}
            )
            a["games"] += 1
            if row.get("won") is True:
                a["wins"] += 1
            for f in ("res", "nok", "kills", "deaths", "dmg"):
                a[f] += float(row.get(f) or 0)
    pwr = {
        k: calc_pwr(
            a["games"], a["wins"], a["res"], a["nok"], a["kills"], a["deaths"], a["dmg"], tier_of.get(k, 4)
        )
        for k, a in agg.items()
    }
    # site freeze for known leaders
    pwr["diray"] = 737.0
    pwr["mukuru"] = 705.0
    return pwr, disp


def build_steam_map(log_paths: list[Path]) -> dict[str, str]:
    steam_to_nick: dict[str, str] = {}
    for path in log_paths:
        with path.open("r", encoding="utf-8", errors="replace") as f:
            for line in f:
                for m in PC_STEAM.finditer(line):
                    steam_to_nick[m.group("steam")] = strip_tag(m.group("nick"))
    return steam_to_nick


def parse_inactive_times(
    log_path: Path, t0: datetime, t1: datetime
) -> dict[str, list[datetime]]:
    """nick_key / steam → times of Playing→Inactive (final death / leave-to-respawn)."""
    by_nick: dict[str, list[datetime]] = {}
    by_steam: dict[str, list[datetime]] = {}
    with log_path.open("r", encoding="utf-8", errors="replace") as f:
        for line in f:
            if "NewState=Inactive" not in line or "ChangeState():" not in line:
                continue
            tm = LINE_TS.match(line)
            im = INACTIVE_RE.search(line)
            if not tm or not im:
                continue
            at = parse_ts(tm.group("ts"))
            if not (t0 <= at < t1):
                continue
            nick = strip_tag(im.group("nick"))
            steam = im.group("steam")
            by_nick.setdefault(nick_key(nick), []).append(at)
            by_steam.setdefault(steam, []).append(at)
    for d in (by_nick, by_steam):
        for k in d:
            d[k].sort()
    return by_nick


def _has_inactive_soon(
    times: list[datetime], at: datetime, pad_sec: float = 8.0
) -> bool:
    """True if Playing→Inactive within pad_sec after Die()."""
    lo = at
    hi = at + timedelta(seconds=pad_sec)
    for t in times:
        if t < lo:
            continue
        if t <= hi:
            return True
        return False
    return False


def parse_dies(
    log_path: Path,
    t0: datetime,
    t1: datetime,
    steam_to_nick: dict[str, str],
    aliases: dict[str, str],
) -> list[dict]:
    """Final deaths only: Die() confirmed by victim Playing→Inactive shortly after."""
    inactive_by_nick = parse_inactive_times(log_path, t0, t1)
    # also index inactive by scanning steam from same ChangeState lines
    inactive_by_steam: dict[str, list[datetime]] = {}
    with log_path.open("r", encoding="utf-8", errors="replace") as f:
        for line in f:
            if "NewState=Inactive" not in line or "ChangeState():" not in line:
                continue
            tm = LINE_TS.match(line)
            im = INACTIVE_RE.search(line)
            if not tm or not im:
                continue
            at = parse_ts(tm.group("ts"))
            if not (t0 <= at < t1):
                continue
            inactive_by_steam.setdefault(im.group("steam"), []).append(at)
    for k in inactive_by_steam:
        inactive_by_steam[k].sort()

    # victim nick → steam from possess/PC lines inside window
    victim_steam: dict[str, str] = {}
    with log_path.open("r", encoding="utf-8", errors="replace") as f:
        for line in f:
            if "PC=" not in line or "steam:" not in line:
                continue
            tm = LINE_TS.match(line)
            if not tm:
                continue
            at = parse_ts(tm.group("ts"))
            if at < t0 - timedelta(minutes=30) or at >= t1:
                continue
            for m in PC_STEAM.finditer(line):
                victim_steam[canon_key(m.group("nick"), aliases)] = m.group("steam")

    out = []
    skipped_nok = 0
    with log_path.open("r", encoding="utf-8", errors="replace") as f:
        for line in f:
            if "Die():" not in line:
                continue
            tm = LINE_TS.match(line)
            dm = DIE_RE.search(line)
            if not tm or not dm:
                continue
            at = parse_ts(tm.group("ts"))
            if not (t0 <= at < t1):
                continue
            victim = strip_tag(dm.group("victim"))
            vk = canon_key(victim, aliases)
            vsteam = victim_steam.get(vk, "")
            times = inactive_by_nick.get(vk) or []
            if vsteam and inactive_by_steam.get(vsteam):
                times = inactive_by_steam[vsteam]
            if not _has_inactive_soon(times, at):
                # Die without going Inactive ≈ not a ticket/final death (ignore)
                skipped_nok += 1
                continue
            steam = dm.group("steam")
            killer = steam_to_nick.get(steam, f"?{steam[-6:]}")
            kk = canon_key(killer, aliases)
            out.append(
                {
                    "kind": "die",
                    "at": at.isoformat(),
                    "at_msk": (at + timedelta(hours=3)).strftime("%H:%M:%S"),
                    "killer": strip_tag(killer),
                    "killerKey": kk,
                    "victim": victim,
                    "victimKey": vk,
                    "steam": steam,
                }
            )
    if skipped_nok:
        print(f"  skipped {skipped_nok} Die() without Inactive (not final)")
    return out


def load_match_teams(match_id: str, aliases: dict[str, str]) -> dict[str, str]:
    """nick_key → 'A' | 'B' from players JSON."""
    fp = PLAYERS / f"{match_id}.json"
    if not fp.is_file():
        return {}
    pj = json.loads(fp.read_text(encoding="utf-8"))
    out: dict[str, str] = {}
    for side, rows in (("A", pj.get("teamA") or []), ("B", pj.get("teamB") or [])):
        for row in rows:
            if not isinstance(row, dict):
                continue
            nick = str(row.get("nick") or "").strip()
            if not nick:
                continue
            out[canon_key(nick, aliases)] = side
    return out


def parse_revives(log_path: Path, t0: datetime, t1: datetime) -> list[dict]:
    out = []
    with log_path.open("r", encoding="utf-8", errors="replace") as f:
        for line in f:
            if " has revived " not in line:
                continue
            tm = LINE_TS.match(line)
            rm = REVIVE_RE.search(line)
            if not tm or not rm:
                continue
            at = parse_ts(tm.group("ts"))
            if not (t0 <= at < t1):
                continue
            medic = strip_tag(rm.group("medic"))
            patient = strip_tag(rm.group("patient"))
            out.append(
                {
                    "kind": "revive",
                    "at": at.isoformat(),
                    "at_msk": (at + timedelta(hours=3)).strftime("%H:%M:%S"),
                    # same fields as die: killer=medic, victim=patient
                    "killer": medic,
                    "killerKey": nick_key(medic),
                    "victim": patient,
                    "victimKey": nick_key(patient),
                    "steam": rm.group("msteam"),
                }
            )
    return out


def main() -> None:
    print("train RP counting is off (2026-10-26); ledger not rebuilt", flush=True)
    return
    force_full = (os.environ.get("TRAIN_RP_FULL") or "").strip() in ("1", "true", "yes")
    force_rescore = (os.environ.get("TRAIN_RP_RESCORE") or "").strip() in (
        "1",
        "true",
        "yes",
    )
    pwr, disp = load_pwr_map()
    aliases = load_alias_keys()
    # re-key pwr/disp through aliases
    pwr2: dict[str, float] = {}
    disp2: dict[str, str] = {}
    for k, v in pwr.items():
        ck = aliases.get(k, k)
        pwr2[ck] = max(pwr2.get(ck, 0.0), v)
    for k, n in disp.items():
        ck = aliases.get(k, k)
        disp2.setdefault(ck, n)
    pwr, disp = pwr2, disp2

    # Incremental by default: keep prior ledger, append only unscored matches.
    # Missing old logs must NOT abort (that blocked Mutaha RP all evening).
    existing = None
    if OUT.is_file() and not force_full:
        try:
            existing = json.loads(OUT.read_text(encoding="utf-8"))
        except Exception as e:
            print(f"warn: could not read existing ledger: {e}", flush=True)

    canon_ids = {m["id"] for m in MATCHES}
    # Calendar month rows count as live even if _auto_matches briefly lost a pin
    # (deploy/rsync). Otherwise prune unwinds real Mutaha RP as "orphans".
    for month_path in sorted(TRAIN.glob("????-??.json")):
        try:
            month_doc = json.loads(month_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        for row in month_doc.get("matches") or []:
            if not isinstance(row, dict):
                continue
            mid = str(row.get("id") or "")
            if mid and not mid.endswith("-skip"):
                canon_ids.add(mid)

    # Уже посчитанный матч не выкидывать, даже если в этом дереве календарь короче.
    # Иначе пересчёт по kv-cache стирает книгу склада (58 → 19) и сайт расходится.
    if existing:
        for m in existing.get("matches") or []:
            mid = str(m.get("id") or "")
            if mid and not mid.endswith("-skip"):
                canon_ids.add(mid)
    for extra_ladder in (
        Path("/var/www/blackberry-kv/data/training/rp-ladder.json"),
        Path("/var/www/bb-squad-platform/data/kv-cache/data/training/rp-ladder.json"),
        OUT_LADDER,
    ):
        try:
            if not extra_ladder.is_file():
                continue
            extra_doc = json.loads(extra_ladder.read_text(encoding="utf-8"))
        except Exception:
            continue
        for m in extra_doc.get("matches") or []:
            mid = str(m.get("id") or "")
            if mid and not mid.endswith("-skip"):
                canon_ids.add(mid)

    # Real start times beat date+id (16-cslmutaha sorts before 16-fallujah by id,
    # but was played after midnight — after Fallujah/Kamdesh).
    _start_by_id = {
        str(m.get("id") or ""): m["start"]
        for m in MATCHES
        if m.get("id") is not None and m.get("start") is not None
    }

    def _match_chrono_key(m: dict) -> tuple:
        mid = str(m.get("id") or "")
        start = _start_by_id.get(mid)
        if start is not None:
            return (0, start.isoformat(), mid)
        return (1, str(m.get("date") or ""), mid)

    def sort_histories_inplace(doc: dict | None) -> bool:
        """Ensure ledger match lists are chronological (backfills can append mid-chain)."""
        if not doc:
            return False
        changed = False
        ms = list(doc.get("matches") or [])
        ordered = sorted(ms, key=_match_chrono_key)
        if [m.get("id") for m in ms] != [m.get("id") for m in ordered]:
            doc["matches"] = ordered
            changed = True
        for _pk, pl in (doc.get("players") or {}).items():
            if not isinstance(pl, dict):
                continue
            hist = list(pl.get("matches") or [])
            oh = sorted(hist, key=_match_chrono_key)
            if [m.get("id") for m in hist] != [m.get("id") for m in oh]:
                pl["matches"] = oh
                changed = True
        return changed

    def prune_orphan_ledger(doc: dict | None) -> dict | None:
        """Drop ledger rows whose match id is gone from month/auto (renumber phantoms).

        Unwinds per-player net from rp so incremental rebuild stays consistent.
        """
        if not doc:
            return doc
        kept_matches = []
        orphan_ids: set[str] = set()
        for m in doc.get("matches") or []:
            mid = str(m.get("id") or "")
            if mid and mid not in canon_ids:
                orphan_ids.add(mid)
                continue
            kept_matches.append(m)
        if not orphan_ids:
            return doc
        print(
            f"prune orphan ledger matches ({len(orphan_ids)}): "
            f"{sorted(orphan_ids)[:12]}{'…' if len(orphan_ids) > 12 else ''}",
            flush=True,
        )
        players = dict(doc.get("players") or {})
        for _pk, pl in players.items():
            if not isinstance(pl, dict):
                continue
            hist = list(pl.get("matches") or [])
            kept_h = []
            unwind = 0.0
            for hm in hist:
                mid = str(hm.get("id") or "")
                if mid in orphan_ids:
                    try:
                        unwind += float(hm.get("net") or 0)
                    except (TypeError, ValueError):
                        pass
                    continue
                kept_h.append(hm)
            if unwind:
                try:
                    pl["rp"] = round(float(pl.get("rp") or START_RP) - unwind, 1)
                except (TypeError, ValueError):
                    pass
            pl["matches"] = kept_h
        doc["matches"] = kept_matches
        doc["players"] = players
        return doc

    if existing and not force_full:
        existing = prune_orphan_ledger(existing)
        if sort_histories_inplace(existing):
            print("sorted player/match histories (chrono)", flush=True)

    done_ids = {
        str(m.get("id"))
        for m in (existing or {}).get("matches") or []
        if m.get("id")
    }
    pending = [m for m in MATCHES if m["id"] not in done_ids]
    if force_full:
        pending = list(MATCHES)
        done_ids = set()
        existing = None

    try:
        import train_rp_guard as TRG  # noqa: WPS433
    except Exception:
        TRG = None  # type: ignore

    def _log_path_for(m: dict) -> Path:
        mid = str(m.get("id") or "")
        date_ymd = str(m.get("date") or "")
        log_name = str(m.get("log") or "")
        if TRG is not None:
            hit = TRG.resolve_match_log(
                log_name,
                mid=mid,
                date_ymd=date_ymd,
                server=str(m.get("serverKey") or "") or None,
            )
            if hit is not None and hit.is_file():
                m["log"] = hit.name
                return hit
            # Fuzzy: TR*-date-mid.log anywhere in train caches
            try:
                pin = TRG._pin_log_for_match(mid, date_ymd)  # noqa: SLF001
            except Exception:
                pin = None
            if pin is not None and pin.is_file():
                m["log"] = pin.name
                return pin
        # Legacy flat name + SquadGame-*-mid*.log in CACHE
        direct = CACHE / log_name
        if direct.is_file():
            return direct
        if mid and CACHE.is_dir():
            bare = re.sub(r"^\d{1,2}-", "", mid)
            for p in CACHE.glob("*.log"):
                n = p.name.lower()
                if mid.lower() in n or (bare and bare.lower() in n):
                    m["log"] = p.name
                    return p
        return direct

    if force_rescore and existing is not None and not force_full:
        # Drop resolvable matches from ledger so they re-enter pending (tracks refresh).
        resolvable_ids: set[str] = set()
        for m in MATCHES:
            lp = _log_path_for(dict(m))
            if lp.is_file():
                resolvable_ids.add(str(m["id"]))
        if resolvable_ids:
            print(
                f"TRAIN_RP_RESCORE: re-queue {len(resolvable_ids)} matches with logs",
                flush=True,
            )
            kept_matches = []
            for m in existing.get("matches") or []:
                mid = str(m.get("id") or "")
                if mid in resolvable_ids:
                    continue
                kept_matches.append(m)
            for _pk, pl in (existing.get("players") or {}).items():
                if not isinstance(pl, dict):
                    continue
                hist = list(pl.get("matches") or [])
                kept_h = []
                unwind = 0.0
                for hm in hist:
                    mid = str(hm.get("id") or "")
                    if mid in resolvable_ids:
                        try:
                            unwind += float(hm.get("net") or 0)
                        except (TypeError, ValueError):
                            pass
                        continue
                    kept_h.append(hm)
                if unwind:
                    try:
                        pl["rp"] = round(float(pl.get("rp") or START_RP) - unwind, 1)
                    except (TypeError, ValueError):
                        pass
                pl["matches"] = kept_h
            existing["matches"] = kept_matches
            done_ids = {
                str(m.get("id"))
                for m in kept_matches
                if m.get("id")
            }
            pending = [m for m in MATCHES if m["id"] not in done_ids]

    resolved_pending: list[dict] = []
    for m in pending:
        lp = _log_path_for(m)
        if not lp.is_file():
            print(f"missing log {lp} — skip {m.get('id')}", flush=True)
            continue
        # Keep a flat copy in legacy CACHE so older tooling still finds the pin.
        try:
            if lp.parent.resolve() != CACHE.resolve():
                dest = CACHE / lp.name
                if not dest.is_file() or dest.stat().st_size < lp.stat().st_size:
                    dest.write_bytes(lp.read_bytes())
                m["log"] = dest.name
        except Exception as e:
            print(f"warn: mirror pin to CACHE: {e}", flush=True)
        resolved_pending.append(m)
    pending = resolved_pending

    if not pending:
        # Persist orphan prune + refresh slim ladder so site stops counting ghosts.
        if existing is not None:
            sort_histories_inplace(existing)
            ranked0 = sorted(
                (
                    (
                        canon_key(str(p.get("nick") or k), aliases),
                        float(p.get("rp") or START_RP),
                    )
                    for k, p in (existing.get("players") or {}).items()
                    if isinstance(p, dict)
                ),
                key=lambda x: -x[1],
            )
            predator_place0: dict[str, int] = {}
            place0 = 0
            for k0, val0 in ranked0:
                info0 = rp_rank(val0)
                if info0["predator"]:
                    place0 += 1
                    predator_place0[k0] = place0
            for k0, val0 in ranked0:
                pl = None
                for _pk, p in (existing.get("players") or {}).items():
                    if canon_key(str(p.get("nick") or _pk), aliases) == k0:
                        pl = p
                        break
                if not pl:
                    continue
                info0 = rp_rank(val0)
                pl["rp"] = round(max(MIN_RP, float(val0)), 1)
                pl["rankLabel"] = info0["label"]
                pl["rankKey"] = info0["rankKey"]
                pl["roman"] = info0["roman"]
                pl["predator"] = info0["predator"]
                pl["predatorPlace"] = predator_place0.get(k0)
            existing["updatedAt"] = datetime.now(timezone.utc).isoformat()
            lb = []
            for k0, val0 in ranked0:
                pl = None
                for _pk, p in (existing.get("players") or {}).items():
                    if canon_key(str(p.get("nick") or _pk), aliases) == k0:
                        pl = p
                        break
                info0 = rp_rank(val0)
                lb.append(
                    {
                        "nick": (pl or {}).get("nick") or k0,
                        "rp": round(max(MIN_RP, float(val0)), 1),
                        "rankLabel": info0["label"],
                        "rankKey": info0["rankKey"],
                        "predatorPlace": predator_place0.get(k0),
                    }
                )
            existing["leaderboard"] = lb
            OUT.write_text(
                json.dumps(existing, ensure_ascii=False, separators=(",", ":"))
                + "\n",
                encoding="utf-8",
            )
            slim_matches = []
            for m in existing.get("matches") or []:
                slim_matches.append(
                    {
                        "id": m.get("id"),
                        "map": m.get("map"),
                        "date": m.get("date"),
                        "netByNick": m.get("netByNick") or {},
                        "giveUpKills": m.get("giveUpKills"),
                        "teamkills": m.get("teamkills"),
                        "revives": m.get("revives"),
                    }
                )
            slim_players = {}
            for k, p in (existing.get("players") or {}).items():
                if not isinstance(p, dict):
                    continue
                slim_players[k] = {
                    "nick": p.get("nick"),
                    "rp": p.get("rp"),
                    "rankLabel": p.get("rankLabel"),
                    "rankKey": p.get("rankKey"),
                    "roman": p.get("roman"),
                    "predator": p.get("predator"),
                    "predatorPlace": p.get("predatorPlace"),
                    "matches": [
                        {
                            "id": hm.get("id"),
                            "map": hm.get("map"),
                            "date": hm.get("date"),
                            "net": hm.get("net"),
                        }
                        for hm in (p.get("matches") or [])
                    ],
                }
            rp_vals = [
                float(p["rp"])
                for p in slim_players.values()
                if p.get("rp") is not None
            ]
            pmax_now = max(rp_vals) if rp_vals else float(START_RP)
            pmax_now = max(pmax_now, float(START_RP))
            # Heal stale PWR pMax on no-op refresh so Hunt / readers stay correct.
            if abs(float(existing.get("pMax") or 0) - pmax_now) > 0.05:
                existing["pMax"] = round(pmax_now, 1)
                OUT.write_text(
                    json.dumps(existing, ensure_ascii=False, separators=(",", ":"))
                    + "\n",
                    encoding="utf-8",
                )
                print(f"healed ledger pMax → {pmax_now:.1f} (was PWR stale)", flush=True)
            ladder = {
                "version": existing.get("version"),
                "updatedAt": existing.get("updatedAt"),
                "startRp": existing.get("startRp"),
                "step": existing.get("step"),
                "radiant3Max": existing.get("radiant3Max"),
                "pMax": round(pmax_now, 1),
                "matches": slim_matches,
                "players": slim_players,
                "leaderboard": existing.get("leaderboard") or [],
            }
            OUT_LADDER.write_text(
                json.dumps(ladder, ensure_ascii=False, indent=2) + "\n",
                encoding="utf-8",
            )
            print(f"refreshed pruned ledger/ladder ({len(done_ids)} matches)", flush=True)
            try:
                import rp_ladder_db as RPDB  # noqa: WPS433

                RPDB.sync_from_path("TRAIN", OUT_LADDER)
            except Exception as e:
                print(f"warn: RP DB sync skipped: {e}", flush=True)
        print(
            f"RP ledger up to date ({len(done_ids)} matches) — nothing to append",
            flush=True,
        )
        return

    log_paths = sorted({CACHE / m["log"] for m in pending})
    steam_to_nick = build_steam_map(log_paths)
    print(
        f"steam map {len(steam_to_nick)}, pwr nicks {len(pwr)}, aliases {len(aliases)}, "
        f"pending={len(pending)} existing={len(done_ids)} full={force_full}",
        flush=True,
    )

    # pMax = max train RP (same as score_match_rp / Hunt). Old field was PWR peak — stale.
    pmax_global = float(START_RP)
    print(f"P_max seed = {pmax_global:.1f} (recomputed from RP after matches)")

    rp: dict[str, float] = {}
    match_blocks: list[dict] = []
    prior_players = dict((existing or {}).get("players") or {})
    prior_matches = list((existing or {}).get("matches") or [])

    if existing and not force_full:
        for _pk, p in prior_players.items():
            nick = str(p.get("nick") or _pk)
            k = canon_key(nick, aliases)
            try:
                rp[k] = float(p.get("rp") or START_RP)
            except (TypeError, ValueError):
                rp[k] = START_RP
            disp.setdefault(k, nick)

    for m in pending:
        log_path = CACHE / m["log"]
        teams = load_match_teams(m["id"], aliases)
        idx = R.index_log_combat(log_path, aliases) if log_path.is_file() else None
        if idx is None:
            dies = parse_dies(log_path, m["start"], m["end"], steam_to_nick, aliases)
            wounds = []
            revives = parse_revives(log_path, m["start"], m["end"])
        else:
            steam_to_nick.update(idx.get("steam_to_nick") or {})
            dies, die_noks = R.dies_in_window(
                idx, m["start"], m["end"], steam_to_nick, aliases
            )
            wounds = R.noks_covering_kills(
                R.wounds_in_window(
                    idx, m["start"], m["end"], steam_to_nick, aliases
                ),
                dies,
                die_noks,
            )
            revives = R.revives_in_window(idx, m["start"], m["end"])
            R.annotate_angel_steam(dies, idx, aliases, killer_from_steam_field=True)
            R.annotate_angel_steam(wounds, idx, aliases, killer_from_steam_field=True)
            R.annotate_angel_steam(revives, idx, aliases, killer_from_steam_field=False)

        new_f = R.use_new_rp_formula(m["date"])
        match_date = str(m.get("date") or "")
        mid = str(m.get("id") or "")
        # Train ids are "17-cslmutaha" (no YYYYMMDD-HHMM). Pass match start so the
        # 17.10 01:00 MSK vehicle/soft-cap gate can open for evening sessions.
        start_at = m["start"]
        vehicle_ops = (
            R.vehicle_ops_in_window(
                idx, m["start"], m["end"], steam_to_nick, aliases
            )
            if idx is not None and R.use_rp_vehicle(match_date, mid, at=start_at)
            else []
        )
        # teams from players JSON may still have plain «angel» — дополним steam-стороны из лога.
        team_timeline = None
        if idx is not None:
            faction_to_team: dict[str, str] = {}
            team_timeline = R.team_timeline_in_window(
                idx, m["start"], m["end"], faction_to_team
            )
            log_teams = R.teams_in_window(
                idx, m["start"], m["end"], faction_to_team
            )
            for k, v in log_teams.items():
                if k.startswith("angel#"):
                    teams[k] = v
            if any(k.startswith("angel#") for k in teams):
                teams.pop("angel", None)
        events, net, die_n, tk_n, rev_n, _ = R.score_match_rp(
            dies=dies,
            wounds=wounds,
            revives=revives,
            teams=teams,
            rp=rp,
            disp=disp,
            aliases=aliases,
            new_formula=new_f,
            pwr_weights=None if new_f else pwr,
            match_date=match_date,
            match_id=mid,
            vehicle_ops=vehicle_ops,
            cutover_at=start_at,
            team_timeline=team_timeline,
            nick_steam_sightings=(idx or {}).get("nick_steam_sightings")
            or (idx or {}).get("angel_sightings"),
        )
        # angel#steam → отдельные ключи (BB / Алан / ALPHA), не общий angel.
        _angel_fold = {
            "76561198941350361": ("angel", "angel"),
            "76561198421145708": ("angel🪽", "Angel 🪽"),
            "76561198730638062": ("angel·8062", "angel ·8062"),
        }
        for ck in list(net.keys()):
            if not str(ck).startswith("angel#"):
                continue
            steam = str(ck).split("#", 1)[-1]
            fold_key, fold_nick = _angel_fold.get(steam, (ck, "angel"))
            val = float(net.pop(ck) or 0.0)
            net[fold_key] = round(float(net.get(fold_key) or 0.0) + val, 2)
            if ck in rp:
                rp[ck] = float(rp.get(ck, START_RP)) - val
            rp[fold_key] = float(rp.get(fold_key, START_RP)) + val
            disp.setdefault(fold_key, fold_nick)
        print(
            f"{m['id']}: Die={die_n} TK={tk_n} rev={rev_n} formula={'v2' if new_f else 'legacy'}",
            flush=True,
        )

        # Never lock a calendar id as "scored" with zero combat — usually a wrong
        # night pin / lost log. Leaving it out keeps the id pending for a real log.
        if die_n == 0 and tk_n == 0 and rev_n == 0:
            print(
                f"REFUSE empty combat {m['id']} — skip (log window has no Die/TK/revive)",
                flush=True,
            )
            continue

        players_file = PLAYERS / f"{m['id']}.json"
        if players_file.is_file():
            pj = json.loads(players_file.read_text(encoding="utf-8"))
            for row in list(pj.get("teamA") or []) + list(pj.get("teamB") or []):
                nick = str(row.get("nick") or "").strip()
                if not nick:
                    continue
                k = canon_key(nick, aliases)
                disp.setdefault(k, nick)
                rp.setdefault(k, START_RP)
                net.setdefault(k, 0.0)

        match_blocks.append(
            {
                "id": m["id"],
                "map": m["map"],
                "date": m["date"],
                "giveUpKills": die_n,
                "teamkills": tk_n,
                "revives": rev_n,
                "events": events,
                "netByNick": {
                    disp.get(k, k): v
                    for k, v in sorted(net.items(), key=lambda x: -abs(x[1]))
                },
                "netByKey": net,
            }
        )
        print(
            f"{m['id']}: {die_n} enemy Die, {tk_n} TK, {rev_n} revives, {len(net)} players"
        )

    def _infer_tracks(e: dict) -> tuple[str, str]:
        """(killerTrack, victimTrack) — parser stamp or heuristic for old rows."""
        tr = e.get("track")
        vtr = e.get("victimTrack")
        if tr in ("infantry", "vehicle") and vtr in ("infantry", "vehicle"):
            return str(tr), str(vtr)
        kind = e.get("kind")
        asset = str(e.get("vehicle") or "")
        tickets = e.get("tickets")
        armor = False
        if asset:
            armor = R.is_train_armor_vehicle(asset)
        elif tickets in (10, 15):
            armor = True
        if kind in ("vehicle_loss", "vehicle_loss_driver", "driver_share"):
            t = "vehicle" if armor else "infantry"
            return t, t
        # vehicle_kill without seat stamp: pech LAT vs F2 unknown → infantry
        if kind == "vehicle_kill":
            t = tr if tr in ("infantry", "vehicle") else "infantry"
            return t, "infantry"
        return (
            tr if tr in ("infantry", "vehicle") else "infantry",
            vtr if vtr in ("infantry", "vehicle") else "infantry",
        )

    def _apply_track_delta(
        store: dict[str, float], key: str, signed: float
    ) -> None:
        if not key:
            return
        cur = store.get(key, float(START_RP))
        nxt = cur + float(signed)
        if nxt < float(MIN_RP):
            nxt = float(MIN_RP)
        store[key] = nxt

    # Dual RP tracks (Пехота / Техника) from per-event stamps.
    rp_inf: dict[str, float] = {k: float(START_RP) for k in rp}
    rp_veh: dict[str, float] = {k: float(START_RP) for k in rp}
    for mb in match_blocks:
        for e in mb.get("events") or []:
            if not isinstance(e, dict):
                continue
            tr, vtr = _infer_tracks(e)
            e["track"] = tr
            e["victimTrack"] = vtr
            kind = e.get("kind")
            kk = canon_key(str(e.get("killer") or ""), aliases)
            vk = canon_key(str(e.get("victim") or ""), aliases)
            delta = float(e.get("delta") or 0)
            vdelta = e.get("victimDelta")
            vdelta_f = float(vdelta) if vdelta is not None else delta

            def _bucket(track: str) -> dict[str, float]:
                return rp_veh if track == "vehicle" else rp_inf

            if kind in ("die", "nok") and not e.get("teamkill"):
                # killer +delta, victim −victimDelta
                if kk and not str(kk).startswith("?"):
                    _apply_track_delta(_bucket(tr), kk, +abs(delta))
                if vk and kind == "die":
                    _apply_track_delta(_bucket(vtr), vk, -abs(vdelta_f))
                elif vk and kind == "nok" and vdelta is not None:
                    _apply_track_delta(_bucket(vtr), vk, -abs(vdelta_f))
            elif kind == "tk" or (kind == "nok" and e.get("teamkill")):
                if kk:
                    _apply_track_delta(_bucket(tr), kk, -abs(delta))
                if vk and vdelta is not None:
                    _apply_track_delta(_bucket(vtr), vk, -abs(vdelta_f))
            elif kind == "revive":
                if kk:
                    _apply_track_delta(_bucket(tr), kk, +abs(delta))
            elif kind == "vehicle_kill":
                if kk and not str(kk).startswith("?"):
                    _apply_track_delta(_bucket(tr), kk, +abs(delta))
            elif kind == "driver_share":
                if kk:
                    _apply_track_delta(_bucket(tr), kk, +abs(delta))
            elif kind in ("vehicle_loss", "vehicle_loss_driver"):
                if vk:
                    _apply_track_delta(_bucket(vtr), vk, -abs(delta))

    ranked = sorted(rp.items(), key=lambda x: -x[1])
    predator_place: dict[str, int] = {}
    place = 0
    for k, val in ranked:
        info = rp_rank(val)
        if info["predator"]:
            place += 1
            predator_place[k] = place

    def _track_predator(store: dict[str, float]) -> dict[str, int]:
        out: dict[str, int] = {}
        place_i = 0
        for key, val in sorted(store.items(), key=lambda x: -x[1]):
            if rp_rank(val)["predator"]:
                place_i += 1
                out[key] = place_i
        return out

    pred_inf = _track_predator(rp_inf)
    pred_veh = _track_predator(rp_veh)

    players_out = {}
    prior_by_key: dict[str, dict] = {}
    for _pk, p in prior_players.items():
        nick = str(p.get("nick") or _pk)
        prior_by_key[canon_key(nick, aliases)] = p

    for k, val in ranked:
        info = rp_rank(val)
        info_i = rp_rank(rp_inf.get(k, START_RP))
        info_v = rp_rank(rp_veh.get(k, START_RP))
        match_hist = list((prior_by_key.get(k) or {}).get("matches") or [])
        for mb in match_blocks:
            if k not in mb["netByKey"]:
                continue
            # driver_share: reason=nok → ноки; die/vehicle_kill → киллы
            kills_ev = [
                e
                for e in mb["events"]
                if (
                    e.get("kind") in ("die", "vehicle_kill")
                    or (
                        e.get("kind") == "driver_share"
                        and e.get("reason") != "nok"
                    )
                )
                and canon_key(e.get("killer") or "", aliases) == k
            ]
            deaths_ev = [
                e
                for e in mb["events"]
                if (
                    (
                        e.get("kind") in ("die", "tk")
                        and canon_key(e.get("victim") or "", aliases) == k
                    )
                    or (
                        e.get("kind")
                        in ("vehicle_loss", "vehicle_loss_driver")
                        and canon_key(e.get("victim") or "", aliases) == k
                    )
                )
            ]
            noks_ev = [
                e
                for e in mb["events"]
                if (
                    e.get("kind") == "nok"
                    or (
                        e.get("kind") == "driver_share"
                        and e.get("reason") == "nok"
                    )
                )
                and canon_key(e.get("killer") or "", aliases) == k
            ]
            rev_ev = [
                e
                for e in mb["events"]
                if e.get("kind") == "revive"
                and canon_key(e["killer"], aliases) == k
            ]

            def _net_track(track: str) -> float:
                s = 0.0
                for e in mb["events"]:
                    tr = e.get("track") or "infantry"
                    vtr = e.get("victimTrack") or "infantry"
                    kind = e.get("kind")
                    delta = abs(float(e.get("delta") or 0))
                    vdelta = e.get("victimDelta")
                    kk2 = canon_key(str(e.get("killer") or ""), aliases)
                    vk2 = canon_key(str(e.get("victim") or ""), aliases)
                    tk = bool(e.get("teamkill")) or kind == "tk"
                    if kk2 == k and tr == track:
                        if kind in ("vehicle_loss", "vehicle_loss_driver"):
                            pass
                        elif tk:
                            s -= delta
                        elif kind in (
                            "die",
                            "nok",
                            "revive",
                            "vehicle_kill",
                            "driver_share",
                        ):
                            s += delta
                    if vk2 == k and vtr == track:
                        if kind in ("vehicle_loss", "vehicle_loss_driver"):
                            s -= delta
                        elif kind in ("die", "tk") or (
                            kind == "nok" and vdelta is not None
                        ):
                            s -= abs(float(vdelta) if vdelta is not None else delta)
                return round(s, 2)

            match_hist.append(
                {
                    "id": mb["id"],
                    "map": mb["map"],
                    "date": mb["date"],
                    "net": mb["netByKey"][k],
                    "netInfantry": _net_track("infantry"),
                    "netVehicle": _net_track("vehicle"),
                    "vehicleKills": sum(
                        1
                        for e in kills_ev
                        if e.get("kind") == "vehicle_kill"
                        and (e.get("track") or "infantry") == "vehicle"
                    ),
                    "kills": kills_ev,
                    "deaths": deaths_ev,
                    "teamkills": [
                        e
                        for e in mb["events"]
                        if e.get("kind") == "tk"
                        and canon_key(e["killer"], aliases) == k
                    ],
                    "revives": rev_ev,
                    "noks": noks_ev,
                    "gotNoks": [
                        e
                        for e in mb["events"]
                        if e.get("kind") == "nok"
                        and canon_key(e["victim"], aliases) == k
                    ],
                }
            )
        # Keep player history chronological even after mid-chain backfills
        # (e.g. Mutaha 13–15 scored after 16 already existed).
        match_hist.sort(key=_match_chrono_key)
        players_out[k] = {
            "nick": disp.get(k, k),
            "rp": round(max(MIN_RP, float(val)), 1),
            "rankLabel": info["label"],
            "rankKey": info["rankKey"],
            "roman": info["roman"],
            "predator": info["predator"],
            "predatorPlace": predator_place.get(k),
            # Dual fields filled after full-history recompute below
            "rpInfantry": round(max(MIN_RP, float(rp_inf.get(k, START_RP))), 1),
            "rankLabelInfantry": info_i["label"],
            "rankKeyInfantry": info_i["rankKey"],
            "predatorPlaceInfantry": pred_inf.get(k),
            "rpVehicle": round(max(MIN_RP, float(rp_veh.get(k, START_RP))), 1),
            "rankLabelVehicle": info_v["label"],
            "rankKeyVehicle": info_v["rankKey"],
            "predatorPlaceVehicle": pred_veh.get(k),
            "matches": match_hist,
        }

    def _nets_from_hist(player_key: str, hm: dict) -> tuple[float, float]:
        """Infantry/vehicle net for one player in one match (events or stored nets)."""
        if hm.get("netInfantry") is not None and hm.get("netVehicle") is not None:
            return float(hm["netInfantry"] or 0), float(hm["netVehicle"] or 0)
        net_i = 0.0
        net_v = 0.0

        def _add(track: str, signed: float) -> None:
            nonlocal net_i, net_v
            if track == "vehicle":
                net_v += signed
            else:
                net_i += signed

        for arr_name, as_victim in (
            ("kills", False),
            ("noks", False),
            ("revives", False),
            ("teamkills", False),
            ("deaths", True),
            ("gotNoks", True),
        ):
            for e in hm.get(arr_name) or []:
                if not isinstance(e, dict):
                    continue
                tr, vtr = _infer_tracks(e)
                e["track"] = tr
                e["victimTrack"] = vtr
                kind = e.get("kind")
                delta = abs(float(e.get("delta") or 0))
                vdelta = e.get("victimDelta")
                kk = canon_key(str(e.get("killer") or ""), aliases)
                vk = canon_key(str(e.get("victim") or ""), aliases)
                tk = bool(e.get("teamkill")) or kind == "tk"
                if not as_victim and kk == player_key:
                    if kind in ("vehicle_loss", "vehicle_loss_driver"):
                        pass
                    elif tk:
                        _add(tr, -delta)
                    elif kind in (
                        "die",
                        "nok",
                        "revive",
                        "vehicle_kill",
                        "driver_share",
                    ):
                        _add(tr, +delta)
                if as_victim and vk == player_key:
                    if kind in ("vehicle_loss", "vehicle_loss_driver"):
                        _add(vtr, -delta)
                    elif kind in ("die", "tk") or (
                        kind == "nok" and vdelta is not None
                    ):
                        pen = abs(float(vdelta) if vdelta is not None else delta)
                        _add(vtr, -pen)
        hm["netInfantry"] = round(net_i, 2)
        hm["netVehicle"] = round(net_v, 2)
        return net_i, net_v

    # Full-history dual RP (prior rows + newly scored) so incremental stays correct.
    rp_inf = {k: float(START_RP) for k in players_out}
    rp_veh = {k: float(START_RP) for k in players_out}
    for k, pl in players_out.items():
        for hm in pl.get("matches") or []:
            if not isinstance(hm, dict):
                continue
            ni, nv = _nets_from_hist(k, hm)
            _apply_track_delta(rp_inf, k, ni)
            _apply_track_delta(rp_veh, k, nv)
    pred_inf = _track_predator(rp_inf)
    pred_veh = _track_predator(rp_veh)
    for k, pl in players_out.items():
        info_i = rp_rank(rp_inf.get(k, START_RP))
        info_v = rp_rank(rp_veh.get(k, START_RP))
        pl["rpInfantry"] = round(max(MIN_RP, float(rp_inf.get(k, START_RP))), 1)
        pl["rankLabelInfantry"] = info_i["label"]
        pl["rankKeyInfantry"] = info_i["rankKey"]
        pl["predatorPlaceInfantry"] = pred_inf.get(k)
        pl["rpVehicle"] = round(max(MIN_RP, float(rp_veh.get(k, START_RP))), 1)
        pl["rankLabelVehicle"] = info_v["label"]
        pl["rankKeyVehicle"] = info_v["rankKey"]
        pl["predatorPlaceVehicle"] = pred_veh.get(k)

    public_matches = list(prior_matches)
    for mb in match_blocks:
        # Pages/VPS: omit shared match.events (huge); per-player matches keep
        # kill/nok/revive arrays for profile drilldown.
        public_matches.append(
            {k: v for k, v in mb.items() if k not in ("netByKey", "events")}
        )
    public_matches.sort(key=_match_chrono_key)

    # Drop redundant "formula" on every event row — saves ~MBs, UI doesn't need it.
    for p in players_out.values():
        for hm in p.get("matches") or []:
            for key in ("kills", "deaths", "noks", "gotNoks", "revives", "teamkills"):
                arr = hm.get(key)
                if not isinstance(arr, list):
                    continue
                for e in arr:
                    if isinstance(e, dict):
                        e.pop("formula", None)

    pmax_global = max(rp.values()) if rp else float(START_RP)
    pmax_global = max(float(pmax_global), float(START_RP))
    print(f"P_max (max train RP) = {pmax_global:.1f}")

    ledger = {
        "version": 3,
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "startRp": START_RP,
        "step": STEP,
        "radiant3Max": RADIANT3_MAX,
        "formula": (
            f"N=hunt_delta; cutover>={R.RP_FORMULA_CUTOVER}: N×coefs "
            f"(nok {R.COEF_ENEMY_NOK}/kill {R.COEF_ENEMY_KILL}/revive {R.COEF_REVIVE}/"
            f"ownNokRev {R.COEF_REVIVE_OWN_NOK}/TKnok {R.COEF_TK_NOK}/TKkill {R.COEF_TK_KILL_EXTRA}/"
            f"death {R.COEF_OWN_DEATH}); weight=current train RP; "
            f"legacy: Die±N TK both -N revive N*{R.REVIVE_COEF} Wound=0 weight=PWR"
        ),
        "formulaCutover": R.RP_FORMULA_CUTOVER,
        "weight": "current_train_rp_after_cutover",
        "reviveCoef": R.COEF_REVIVE,
        "pMax": round(pmax_global, 1),
        "matches": public_matches,
        "players": players_out,
        "leaderboard": [
            {
                "nick": players_out[k]["nick"],
                "rp": players_out[k]["rp"],
                "rankLabel": players_out[k]["rankLabel"],
                "rankKey": players_out[k]["rankKey"],
                "predatorPlace": players_out[k]["predatorPlace"],
            }
            for k, _ in ranked
        ],
        "leaderboardInfantry": [
            {
                "nick": players_out[k]["nick"],
                "rp": players_out[k]["rpInfantry"],
                "rankLabel": players_out[k]["rankLabelInfantry"],
                "rankKey": players_out[k]["rankKeyInfantry"],
                "predatorPlace": players_out[k].get("predatorPlaceInfantry"),
            }
            for k, _ in sorted(
                ((k, players_out[k]["rpInfantry"]) for k in players_out),
                key=lambda x: -x[1],
            )
        ],
        "leaderboardVehicle": [
            {
                "nick": players_out[k]["nick"],
                "rp": players_out[k]["rpVehicle"],
                "rankLabel": players_out[k]["rankLabelVehicle"],
                "rankKey": players_out[k]["rankKeyVehicle"],
                "predatorPlace": players_out[k].get("predatorPlaceVehicle"),
            }
            for k, _ in sorted(
                ((k, players_out[k]["rpVehicle"]) for k in players_out),
                key=lambda x: -x[1],
            )
            # только кто реально имел vehicle-net ≠ 0 хотя бы раз
            if abs(float(players_out[k]["rpVehicle"]) - float(START_RP)) > 0.05
            or any(
                abs(float(hm.get("netVehicle") or 0)) > 0.05
                for hm in (players_out[k].get("matches") or [])
            )
        ],
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(
        json.dumps(ledger, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    print(f"Wrote {OUT} ({OUT.stat().st_size} bytes)")

    # Slim ladder for hot paths (home / TM rating / profile header) — no Die events.
    slim_matches = []
    for m in public_matches:
        slim_matches.append(
            {
                "id": m["id"],
                "map": m["map"],
                "date": m["date"],
                "netByNick": m.get("netByNick") or {},
                "giveUpKills": m.get("giveUpKills"),
                "teamkills": m.get("teamkills"),
                "revives": m.get("revives"),
            }
        )
    slim_players = {}
    for k, p in players_out.items():
        slim_players[k] = {
            "nick": p["nick"],
            "rp": p["rp"],
            "rankLabel": p["rankLabel"],
            "rankKey": p["rankKey"],
            "roman": p.get("roman"),
            "predator": p.get("predator"),
            "predatorPlace": p.get("predatorPlace"),
            "rpInfantry": p.get("rpInfantry"),
            "rankLabelInfantry": p.get("rankLabelInfantry"),
            "rankKeyInfantry": p.get("rankKeyInfantry"),
            "predatorPlaceInfantry": p.get("predatorPlaceInfantry"),
            "rpVehicle": p.get("rpVehicle"),
            "rankLabelVehicle": p.get("rankLabelVehicle"),
            "rankKeyVehicle": p.get("rankKeyVehicle"),
            "predatorPlaceVehicle": p.get("predatorPlaceVehicle"),
            "matches": [
                {
                    "id": hm["id"],
                    "map": hm["map"],
                    "date": hm["date"],
                    "net": hm["net"],
                    "netInfantry": hm.get("netInfantry"),
                    "netVehicle": hm.get("netVehicle"),
                    "vehicleKills": int(hm.get("vehicleKills") or 0),
                }
                for hm in (p.get("matches") or [])
            ],
        }
    ladder = {
        "version": ledger["version"],
        "updatedAt": ledger["updatedAt"],
        "startRp": ledger["startRp"],
        "step": ledger["step"],
        "radiant3Max": ledger["radiant3Max"],
        "pMax": ledger["pMax"],
        "matches": slim_matches,
        "players": slim_players,
        "leaderboard": ledger["leaderboard"],
        "leaderboardInfantry": ledger.get("leaderboardInfantry") or [],
        "leaderboardVehicle": ledger.get("leaderboardVehicle") or [],
    }
    OUT_LADDER.write_text(
        json.dumps(ladder, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"Wrote {OUT_LADDER} ({OUT_LADDER.stat().st_size} bytes)")
    try:
        import rp_ladder_db as RPDB  # noqa: WPS433

        RPDB.sync_from_path("TRAIN", OUT_LADDER)
    except Exception as e:
        print(f"warn: RP DB sync skipped: {e}", flush=True)

    print("TOP 10:")
    for i, row in enumerate(ledger["leaderboard"][:10], 1):
        print(f"  {i}. {row['nick']:20} RP {row['rp']:7.1f}  {row['rankLabel']}")

    # Integrity while events still in match_blocks (stripped from disk ledger).
    if match_blocks:
        try:
            import rp_post_ingest_audit as AUD  # noqa: WPS433

            fix = (os.environ.get("RP_AUDIT_FIX") or "1").strip().lower() not in (
                "0",
                "false",
                "no",
            )
            AUD.run_audit_on_blocks(
                "train",
                match_blocks,
                fix=fix,
                players=players_out,
            )
        except Exception as e:
            print(f"warn: RP audit skipped: {type(e).__name__}: {e}", flush=True)


if __name__ == "__main__":
    print("train RP retired — ledger rebuild skipped", flush=True)
    raise SystemExit(0)
