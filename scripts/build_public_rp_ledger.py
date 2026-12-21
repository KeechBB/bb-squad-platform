#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Build public (PB1/TPUB1 + PB2/TPUB2) RP ledger from logs.

- Auto-discover non-SEED matches (InProgress → WaitingPostMatch)
- Weight = current public RP (not PWR)
- Die/TK/Revive rules same as training
- Writes ONLY platform/data/public/rp-ledger.json (+ slim rp-ladder.json)
  (no kv-cache / KV / github.io mirrors — single source of truth)

Usage:
  python build_public_rp_ledger.py              # incremental: append unscored matches
  python build_public_rp_ledger.py --full       # rescore all (or PUBLIC_RP_FULL=1)
  python build_public_rp_ledger.py --rescore-last 2
  python build_public_rp_ledger.py --rescore-from 20261017-0152-black-coast
  python build_public_rp_ledger.py --rescore-ids id1,id2
  python build_public_rp_ledger.py --local-only # only cache / PUBLIC_RP_LOG_DIR
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import rp_log_parse as R

HERE = Path(__file__).resolve().parent
PLATFORM = HERE.parent
CACHE = HERE / "_tmp_tpub1_logs_cache"
# Canonical public RP (single source of truth on VPS). Do not write mirrors.
OUT_PRIMARY = PLATFORM / "data" / "public" / "rp-ledger.json"
OUT_LADDER_PRIMARY = PLATFORM / "data" / "public" / "rp-ladder.json"
HISTORY_CACHE = PLATFORM / "data" / "public" / "match-history.json"
TIERS = PLATFORM.parent / "KV" / "public" / "data" / "tiers.json"
# Rating starts from this date (MSK calendar day). Older log matches are ignored.
PUBLIC_RP_EPOCH = (os.environ.get("PUBLIC_RP_EPOCH") or "2026-10-03").strip()
# Keep rebuilds tractable on large daily logs (rolling window).
MATCH_LOOKBACK_DAYS = int(os.environ.get("PUBLIC_RP_LOOKBACK_DAYS") or "21")


def load_dotenv(path: Path) -> None:
    if not path.is_file():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, _, v = line.partition("=")
        k, v = k.strip(), v.strip().strip("'").strip('"')
        if k and k not in os.environ:
            os.environ[k] = v


def load_alias_keys() -> dict[str, str]:
    out: dict[str, str] = {}
    if not TIERS.is_file():
        return out
    t = json.loads(TIERS.read_text(encoding="utf-8"))
    for raw, canon in (t.get("aliases") or {}).items():
        ak, ck = R.nick_key(str(raw)), R.nick_key(str(canon))
        if ak and ck:
            out[ak] = ck
            out.setdefault(ck, ck)
    return out


def _sync_one_remote_dir(
    sftp, remote_dir: str, cache: Path, *, prefix: str = ""
) -> None:
    """Pull SquadGame.log + recent backups. prefix='' for TPUB1, 'tpub2-' for TPUB2."""
    names = []
    try:
        names = sftp.listdir(remote_dir)
    except Exception as e:
        print(f"listdir fail {remote_dir}: {e}", flush=True)
        return
    backups = sorted(
        [n for n in names if n.startswith("SquadGame-backup-") and n.endswith(".log")],
        reverse=True,
    )[:5]
    to_get = ["SquadGame.log"] + backups
    for name in to_get:
        rpath = f"{remote_dir}/{name}"
        lname = f"{prefix}{name}" if prefix else name
        lpath = cache / lname
        try:
            st = sftp.stat(rpath)
            if lpath.is_file() and lpath.stat().st_size == st.st_size:
                continue
            print(f"sftp ← {remote_dir.split('/')[-3]}/{name} ({st.st_size})", flush=True)
            sftp.get(rpath, str(lpath))
        except Exception as e:
            print(f"skip {lname}: {e}", flush=True)


def sync_logs_via_ssh(cache: Path) -> list[Path]:
    """Download TPUB1 + TPUB2 current logs + recent backups into cache."""
    try:
        import paramiko
    except ImportError as e:
        local = sorted(cache.glob("*.log"))
        if local:
            print(
                f"paramiko missing ({e}) — using local cache ({len(local)} logs)",
                flush=True,
            )
            return local
        raise SystemExit(
            "paramiko required for SSH sync (or put TPUB1/TPUB2 logs in "
            f"{cache}). Prefer: .venv-collector/bin/python scripts/build_public_rp_ledger.py"
        ) from e

    host = os.environ.get("SQUAD_SSH_HOST")
    user = os.environ.get("SQUAD_SSH_USER")
    password = os.environ.get("SQUAD_SSH_PASSWORD")
    if not host or not user or not password:
        print("SSH env missing — using local cache only", flush=True)
        return sorted(cache.glob("*.log"))

    port = int(os.environ.get("SQUAD_SSH_PORT") or "2022")
    root = (os.environ.get("SQUAD_LOG_ROOT") or "/home/squad/servers").rstrip("/")
    remotes = (
        (f"{root}/TPUB1/SquadGame/Saved/Logs", ""),
        (f"{root}/TPUB2/SquadGame/Saved/Logs", "tpub2-"),
    )
    cache.mkdir(parents=True, exist_ok=True)

    last_err: Exception | None = None
    for attempt in range(4):
        transport = None
        try:
            transport = paramiko.Transport((host, port))
            transport.banner_timeout = 120
            transport.connect(username=user, password=password)
            sftp = paramiko.SFTPClient.from_transport(transport)
            assert sftp is not None
            for remote_dir, prefix in remotes:
                _sync_one_remote_dir(sftp, remote_dir, cache, prefix=prefix)
            sftp.close()
            transport.close()
            break
        except Exception as e:
            last_err = e
            print(f"ssh sync fail {attempt+1}: {type(e).__name__}: {e}", flush=True)
            try:
                if transport:
                    transport.close()
            except Exception:
                pass
            time.sleep(2 + attempt)
    else:
        print(f"ssh sync gave up: {last_err}", flush=True)

    return sorted(cache.glob("*.log"))


def _pick_server_logs(
    paths: list[Path], *, prefix: str = "", limit: int = 10
) -> list[Path]:
    """Pick live/backup logs for one public server.

    prefix='' → TPUB1 (SquadGame.log…); prefix='tpub2-' → TPUB2 copies.
    """
    pref = (prefix or "").lower()
    named: list[Path] = []
    for p in paths:
        n = p.name
        nl = n.lower()
        if pref:
            if not nl.startswith(pref):
                continue
            # tpub2-SquadGame.log / tpub2-SquadGame-backup-…
            rest = n[len(prefix) :]
            if not (
                rest == "SquadGame.log"
                or rest.startswith("SquadGame-backup-")
                or (
                    rest.startswith("SquadGame_")
                    and rest.endswith(".log")
                    and "CRC" not in rest
                )
            ):
                continue
        else:
            if nl.startswith("tpub2-"):
                continue
            if not (
                n == "SquadGame.log"
                or n.startswith("SquadGame-backup-")
                or (
                    n.startswith("SquadGame_")
                    and n.endswith(".log")
                    and "CRC" not in n
                )
                or n.startswith("_tmp_tpub1")
                or "tpub1" in nl
            ):
                continue
        named.append(p)
    if not named and not pref:
        named = [p for p in paths if "CRC" not in p.name and not p.name.lower().startswith("tpub2-")]
    named.sort(key=lambda p: p.stat().st_mtime if p.is_file() else 0, reverse=True)
    return named[:limit]


def _pick_tpub1_logs(paths: list[Path], limit: int = 10) -> list[Path]:
    """Back-compat alias — TPUB1 only."""
    return _pick_server_logs(paths, prefix="", limit=limit)


def _pick_public_logs(paths: list[Path], limit_each: int = 10) -> list[Path]:
    """TPUB1 + TPUB2 (tpub2-* prefix). Never drop PB2 again."""
    return _pick_server_logs(paths, prefix="", limit=limit_each) + _pick_server_logs(
        paths, prefix="tpub2-", limit=limit_each
    )


def resolve_log_paths(local_only: bool) -> list[Path]:
    env_dir = os.environ.get("PUBLIC_RP_LOG_DIR", "").strip()
    if env_dir:
        d = Path(env_dir)
        paths = _pick_public_logs(sorted(d.glob("*.log")), limit_each=12)
        if paths:
            return paths
    if local_only:
        live = HERE / "_tmp_tpub1_tail_live.log"
        # Prefer live snapshot for fast local/dev; fall back to cache backups.
        if live.is_file() and not os.environ.get("PUBLIC_RP_USE_CACHE"):
            return [live]
        paths = _pick_public_logs(sorted(CACHE.glob("*.log")), limit_each=10)
        if live.is_file():
            paths = [live] + [p for p in paths if p.resolve() != live.resolve()]
        return paths
    # Hot path after map end: skip multi‑hundred‑MB SFTP when BOTH pubs are fresh.
    local_first = (os.environ.get("PUBLIC_RP_LOCAL_FIRST") or "").strip().lower() in (
        "1",
        "true",
        "yes",
    )
    live_cache = CACHE / "SquadGame.log"
    tpub2_live = CACHE / "tpub2-SquadGame.log"
    max_age = int(os.environ.get("PUBLIC_RP_LOCAL_MAX_AGE_SEC") or "900")
    if local_first and live_cache.is_file():
        age = time.time() - live_cache.stat().st_mtime
        tpub2_age = (
            time.time() - tpub2_live.stat().st_mtime if tpub2_live.is_file() else 10**9
        )
        if age <= max_age and tpub2_age <= max_age:
            print(
                f"local-first: use cache PB1+PB2 "
                f"(pb1={int(age)}s pb2={int(tpub2_age)}s ≤ {max_age}s)",
                flush=True,
            )
            return _pick_public_logs(sorted(CACHE.glob("*.log")), limit_each=10)
        print(
            f"local-first: cache stale/missing "
            f"(pb1={int(age)}s pb2={int(tpub2_age) if tpub2_age < 10**9 else 'none'}) "
            f"— SSH sync",
            flush=True,
        )
    return _pick_public_logs(sync_logs_via_ssh(CACHE), limit_each=10)


def write_empty(note: str) -> None:
    # A missing log window must never replace the live multi-GB ledger.
    if OUT_PRIMARY.is_file() and OUT_PRIMARY.stat().st_size > 1_000_000:
        print(f"refuse empty overwrite of live ledger: {note}", flush=True)
        return
    payload = {
        "version": 1,
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "startRp": R.START_RP,
        "step": R.STEP,
        "radiant3Max": R.RADIANT3_MAX,
        "pMax": R.START_RP,
        "weight": "current_public_rp",
        "excludeSeed": True,
        "matches": [],
        "players": {},
        "leaderboard": [],
        "note": note,
    }
    OUT_PRIMARY.parent.mkdir(parents=True, exist_ok=True)
    OUT_PRIMARY.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"wrote empty → {OUT_PRIMARY}")


def get_log_index(
    log_path: Path,
    aliases: dict[str, str],
    cache: dict[str, dict],
) -> dict | None:
    key = str(log_path.resolve()) if log_path.is_file() else ""
    if not key:
        alt = CACHE / log_path.name
        if alt.is_file():
            log_path = alt
            key = str(alt.resolve())
        else:
            return None
    if key not in cache:
        print(f"index {log_path.name}…", flush=True)
        cache[key] = R.index_log_combat(log_path, aliases)
    return cache[key]


def _psycopg_dsn(db: str) -> str:
    """Strip Prisma-only query params (e.g. ?schema=public) for psycopg2/psycopg."""
    if not db:
        return db
    if "://" not in db:
        return db
    # Keep libpq-safe params; drop schema= which Prisma injects.
    if "?" not in db:
        return db
    base, _, qs = db.partition("?")
    kept: list[str] = []
    for part in qs.split("&"):
        if not part or part.lower().startswith("schema="):
            continue
        kept.append(part)
    return f"{base}?{'&'.join(kept)}" if kept else base


def load_history_matches() -> list[dict]:
    """PublicMatch history — Neon/VPS DATABASE_URL or data/public/match-history.json."""
    rows: list[dict] = []
    db = (os.environ.get("DATABASE_URL") or "").strip().strip("'").strip('"')
    if db:
        connect = None
        try:
            import psycopg2

            connect = psycopg2.connect
        except ImportError:
            try:
                import psycopg

                connect = psycopg.connect
            except ImportError:
                print(
                    "history DB skip: ModuleNotFoundError: no psycopg2/psycopg "
                    "(pip install psycopg2-binary into collector venv)",
                    flush=True,
                )
        if connect is not None:
            try:
                conn = connect(_psycopg_dsn(db))
                cur = conn.cursor()
                cur.execute(
                    """
                    select "endedAt", "mapName", "layerName", score1, score2,
                           "winnerTeam", "winnerName", "serverKey"
                    from "PublicMatch"
                    where "serverKey" in ('TPUB1','PB1','PUB','TPUB2','PB2')
                    order by "endedAt" asc
                    """
                )
                for ended, map_name, layer, s1, s2, wt, wn, sk in cur.fetchall():
                    rows.append(
                        {
                            "endedAt": ended
                            if isinstance(ended, datetime)
                            else datetime.fromisoformat(str(ended)),
                            "mapName": map_name or "",
                            "layerName": layer or "",
                            "score1": int(s1 or 0),
                            "score2": int(s2 or 0),
                            "winnerTeam": str(wt) if wt is not None else None,
                            "winnerName": wn or "",
                            "serverKey": sk or "TPUB1",
                        }
                    )
                conn.close()
                if rows:
                    print(f"history from DB: {len(rows)}", flush=True)
                    try:
                        HISTORY_CACHE.parent.mkdir(parents=True, exist_ok=True)
                        HISTORY_CACHE.write_text(
                            json.dumps(
                                {
                                    "updatedAt": datetime.now(
                                        timezone.utc
                                    ).isoformat(),
                                    "matches": [
                                        {
                                            "endedAt": (
                                                r["endedAt"].isoformat()
                                                if getattr(r["endedAt"], "tzinfo", None)
                                                else r["endedAt"].isoformat() + "Z"
                                            ),
                                            "mapName": r["mapName"],
                                            "layerName": r["layerName"],
                                            "score1": r["score1"],
                                            "score2": r["score2"],
                                            "winnerTeam": int(r["winnerTeam"])
                                            if r["winnerTeam"]
                                            else None,
                                            "winnerName": r["winnerName"],
                                            "serverKey": r["serverKey"],
                                        }
                                        for r in rows
                                    ],
                                },
                                ensure_ascii=False,
                                indent=2,
                                default=str,
                            )
                            + "\n",
                            encoding="utf-8",
                        )
                    except Exception as e:
                        print(f"history cache write skip: {e}", flush=True)
                    return rows
            except Exception as e:
                print(f"history DB skip: {type(e).__name__}: {e}", flush=True)

    if HISTORY_CACHE.is_file():
        try:
            raw = json.loads(HISTORY_CACHE.read_text(encoding="utf-8"))
            items = (
                raw.get("matches")
                if isinstance(raw, dict)
                else raw
                if isinstance(raw, list)
                else []
            ) or []
            for h in items:
                ended = h.get("endedAt") or h.get("ended_at")
                if not ended:
                    continue
                if isinstance(ended, str):
                    ended_dt = datetime.fromisoformat(ended.replace("Z", "+00:00"))
                else:
                    continue
                if ended_dt.tzinfo is None:
                    ended_dt = ended_dt.replace(tzinfo=timezone.utc)
                rows.append(
                    {
                        "endedAt": ended_dt.astimezone(timezone.utc).replace(tzinfo=None),
                        "mapName": h.get("mapName") or h.get("map") or "",
                        "layerName": h.get("layerName") or h.get("layer") or "",
                        "score1": int(h.get("score1") or 0),
                        "score2": int(h.get("score2") or 0),
                        "winnerTeam": str(h["winnerTeam"])
                        if h.get("winnerTeam") is not None
                        else None,
                        "winnerName": h.get("winnerName") or "",
                        "serverKey": h.get("serverKey") or "TPUB1",
                    }
                )
            if rows:
                print(f"history from {HISTORY_CACHE.name}: {len(rows)}", flush=True)
        except Exception as e:
            print(f"history JSON skip: {e}", flush=True)
    return rows


def _map_blob(m: dict) -> str:
    return " ".join(
        str(x or "").lower()
        for x in (m.get("map"), m.get("level"), m.get("layerName"), m.get("mapName"))
    )


def _norm_pub_server(key: str | None) -> str:
    k = str(key or "").strip().upper()
    if k in ("TPUB1", "PB1", "PUB"):
        return "TPUB1"
    if k in ("TPUB2", "PB2"):
        return "TPUB2"
    return k


def match_in_history(m: dict, history: list[dict]) -> dict | None:
    """Link a log-discovered match to a PublicMatch history row."""
    if not history:
        return None
    end = m["end"]
    if end.tzinfo is not None:
        end = end.astimezone(timezone.utc).replace(tzinfo=None)
    blob = _map_blob(m)
    m_srv = _norm_pub_server(m.get("serverKey"))
    best = None
    best_dt = 10**9
    for h in history:
        h_srv = _norm_pub_server(h.get("serverKey"))
        if m_srv and h_srv and m_srv != h_srv:
            continue
        hend = h["endedAt"]
        if hend.tzinfo is not None:
            hend = hend.astimezone(timezone.utc).replace(tzinfo=None)
        dt = abs((end - hend).total_seconds())
        if dt > 20 * 60:
            continue
        hmap = (h.get("mapName") or "").lower()
        hlayer = (h.get("layerName") or "").lower()
        if hmap and hmap not in blob and not any(
            tok and tok in blob for tok in hmap.replace("-", " ").split()
        ):
            # layer still ok
            if hlayer and hlayer.lower() not in blob and not any(
                t and t in blob for t in re.split(r"[\s_]+", hlayer) if len(t) > 3
            ):
                continue
        if h.get("score1") is not None and m.get("score1") is not None:
            if int(h["score1"]) != int(m["score1"]) or int(h["score2"]) != int(
                m.get("score2") or 0
            ):
                continue
        if dt < best_dt:
            best_dt = dt
            best = h
    return best


def filter_matches_to_history(matches: list[dict], history: list[dict]) -> list[dict]:
    """Only matches that exist in site history AND on/after PUBLIC_RP_EPOCH."""
    epoch = PUBLIC_RP_EPOCH
    if not history:
        print(
            "WARNING: no PublicMatch history — refusing to score log-only matches",
            flush=True,
        )
        return []
    out: list[dict] = []
    for m in matches:
        if m.get("date") and m["date"] < epoch:
            continue
        hit = match_in_history(m, history)
        if not hit:
            print(
                f"skip (not in history): {m['id']} {m.get('map')} "
                f"scores={m.get('score1')}:{m.get('score2')}",
                flush=True,
            )
            continue
        m = dict(m)
        m["historyEndedAt"] = hit["endedAt"].isoformat()
        m["historyWinner"] = hit.get("winnerName")
        out.append(m)
    return out


def process_match(
    m: dict,
    steam_to_nick: dict[str, str],
    aliases: dict[str, str],
    rp: dict[str, float],
    disp: dict[str, str],
    log_index_cache: dict[str, dict],
) -> dict | None:
    log_path: Path = m["logPath"]
    idx = get_log_index(log_path, aliases, log_index_cache)
    if idx is None:
        print(f"  missing log {m['log']}", flush=True)
        return None

    steam_to_nick.update(idx["steam_to_nick"])
    t0, t1 = m["start"], m["end"]
    # Кто именно сидел под ником angel в этом окне. Пустой список = смотрели и никого нет.
    angel_steams: set[str] = set()
    for at, steam, nk in idx.get("angel_sightings") or []:
        if nk != "angel" or not steam:
            continue
        if (t0 - timedelta(minutes=20)) <= at <= t1:
            angel_steams.add(str(steam))
    faction_to_team = m.get("factionToTeam") or {}
    team_timeline = R.team_timeline_in_window(idx, t0, t1, faction_to_team)
    teams = R.teams_in_window(idx, t0, t1, faction_to_team)
    presence_by_key = R.presence_ratio_by_key(idx, t0, t1, aliases)
    team_switch_late = R.team_switch_late_keys(idx, t0, t1, faction_to_team)
    dies, die_noks = R.dies_in_window(idx, t0, t1, steam_to_nick, aliases)
    wound_noks = R.wounds_in_window(idx, t0, t1, steam_to_nick, aliases)
    # Wound + Die-without-Inactive + orphan give-up/one-shot → knocks >= kills.
    noks: list[dict] = R.noks_covering_kills(wound_noks, dies, die_noks)
    revives = R.revives_in_window(idx, t0, t1)
    R.annotate_angel_steam(dies, idx, aliases, killer_from_steam_field=True)
    R.annotate_angel_steam(noks, idx, aliases, killer_from_steam_field=True)
    R.annotate_angel_steam(revives, idx, aliases, killer_from_steam_field=False)

    dmg_by: dict[str, float] = {}
    combatants: set[str] = set()

    def _id_key(kk: str, steam: str) -> str:
        st = str(steam or "").strip()
        if st and str(st).startswith("7656"):
            return f"s#{st}"
        if str(kk).startswith("angel#") and "#" in str(kk):
            maybe = str(kk).split("#", 1)[-1]
            if maybe.startswith("7656"):
                return f"s#{maybe}"
        return kk

    def _same_side(ka: str, kb: str, at_ev) -> bool:
        if ka in teams and kb in teams:
            return teams[ka] == teams[kb]
        ta = R.team_at(team_timeline, ka, at_ev)
        tb = R.team_at(team_timeline, kb, at_ev)
        return bool(ta is not None and tb is not None and ta == tb)

    def wound_covers_kill(kk: str, vk: str, kill_at) -> bool:
        if kill_at is None:
            return False
        for w in wound_noks:
            if w["killerKey"] != kk or w["victimKey"] != vk:
                continue
            wdt = w.get("at_dt")
            if wdt is None:
                continue
            dt = (kill_at - wdt).total_seconds()
            if 0 <= dt <= 90:
                return True
        return False

    # Combat score (dmg): enemy Wound / soft Die — TK never. Unchanged by RP formula.
    for d in noks:
        kk, vk = d["killerKey"], d["victimKey"]
        if not kk or not vk or kk == vk or kk.startswith("?"):
            continue
        ka = _id_key(kk, str(d.get("killerSteam") or d.get("steam") or ""))
        kb = _id_key(vk, str(d.get("victimSteam") or ""))
        combatants.add(aliases.get(ka, ka))
        combatants.add(aliases.get(kb, kb))
        if not _same_side(ka, kb, d.get("at_dt")):
            dmg_by[ka] = round(dmg_by.get(ka, 0.0) + float(d.get("dmg") or 0))
    for d in dies:
        kk, vk = d["killerKey"], d["victimKey"]
        if not kk or not vk or kk == vk or kk.startswith("?"):
            continue
        ka = _id_key(kk, str(d.get("killerSteam") or d.get("steam") or ""))
        kb = _id_key(vk, str(d.get("victimSteam") or ""))
        combatants.add(aliases.get(ka, ka))
        combatants.add(aliases.get(kb, kb))
        if not _same_side(ka, kb, d.get("at_dt")) and not wound_covers_kill(
            kk, vk, d.get("at_dt")
        ):
            dmg_by[ka] = round(dmg_by.get(ka, 0.0) + float(d.get("dmg") or 0))

    new_f = R.use_new_rp_formula(str(m.get("date") or ""))
    match_date = str(m.get("date") or "")
    mid = str(m.get("id") or "")
    vehicle_ops = (
        R.vehicle_ops_in_window(idx, t0, t1, steam_to_nick, aliases)
        if R.use_rp_vehicle(match_date, mid)
        else []
    )
    events, net, die_n, tk_n, rev_n, _nok_rp = R.score_match_rp(
        dies=dies,
        wounds=noks,
        revives=revives,
        teams=teams,
        rp=rp,
        disp=disp,
        aliases=aliases,
        new_formula=new_f,
        match_date=match_date,
        match_id=mid,
        vehicle_ops=vehicle_ops,
        team_timeline=team_timeline,
        nick_steam_sightings=idx.get("nick_steam_sightings")
        or idx.get("angel_sightings"),
    )
    winner = m.get("winnerTeam")

    # Integrity: signed sum by player key (killerKey) when present — Steam-first.
    # score_match_rp net can drift; never publish that drift. Adjust live rp too.
    scored_net = {k: float(v) for k, v in net.items()}
    try:
        import rp_integrity as RI  # noqa: WPS433

        net_by_actor = {
            str(n): round(float(v), 2)
            for n, v in RI._recompute_nets(events).items()
            if n
        }
    except Exception:
        net_by_actor = {
            k: round(float(v), 2) for k, v in net.items()
        }
    net = {}
    net_by_nick: dict[str, float] = {}
    for actor, val in net_by_actor.items():
        raw = str(actor or "")
        if raw.startswith("s#") and raw[2:].startswith("7656"):
            ck = raw
        elif raw.startswith("angel#") and raw.split("#", 1)[-1].startswith("7656"):
            ck = f"s#{raw.split('#', 1)[-1]}"
        else:
            ck = R.canon_key(raw, aliases)
            # display nick → уже замапленный s# через aliases/disp reverse
            for sk, dn in list(disp.items()):
                if str(sk).startswith("s#") and R.canon_key(dn, aliases) == ck:
                    ck = sk
                    break
        net[ck] = round(float(net.get(ck, 0.0)) + float(val), 2)
        if ck not in disp:
            disp[ck] = raw if not raw.startswith("s#") else (disp.get(ck) or raw)
        # human-facing net map (для legacy netByNick в матче)
        label = str(disp.get(ck) or raw)
        net_by_nick[label] = round(float(net_by_nick.get(label, 0.0)) + float(val), 2)
    for ck in set(scored_net) | set(net):
        adj = float(net.get(ck, 0.0)) - float(scored_net.get(ck, 0.0))
        if abs(adj) > 0.001:
            rp[ck] = float(rp.get(ck, R.START_RP)) + adj

    # netByKey is the source of truth (vehicle-only players may never appear in
    # infantry combatants). Keep combatants ⊇ net keys so hist rows are written.
    for nk in list(net.keys()):
        combatants.add(nk)

    for k in combatants:
        ck = aliases.get(k, k)
        rp.setdefault(ck, R.START_RP)
        net.setdefault(ck, 0.0)
        if ck not in disp:
            disp[ck] = k

    # angel#steam / plain → s#steam (display — канон сайта).
    _angel_disp = {
        "76561198941350361": "angel",
        "76561198421145708": "Angel 🪽",
        "76561198730638062": "angel ·8062",
    }
    for ck in list(net.keys()):
        steam = ""
        if str(ck).startswith("angel#"):
            steam = str(ck).split("#", 1)[-1]
        elif str(ck).startswith("s#"):
            steam = str(ck)[2:]
        if not (steam.startswith("7656") and len(steam) >= 17):
            continue
        fold_key = f"s#{steam}"
        fold_nick = _angel_disp.get(steam) or disp.get(ck) or "angel"
        if ck == fold_key:
            disp.setdefault(fold_key, fold_nick)
            continue
        val = float(net.pop(ck) or 0.0)
        net[fold_key] = round(float(net.get(fold_key) or 0.0) + val, 2)
        rp[fold_key] = float(rp.get(fold_key, R.START_RP)) + val
        if ck in rp:
            rp[ck] = float(rp.get(ck, R.START_RP)) - val
        disp.setdefault(fold_key, fold_nick)
        combatants.discard(ck)
        combatants.add(fold_key)
    # Plain angel без steam — не угадываем Сане (фаза PB1 steam-first).
    if "angel" in net:
        orphan = float(net.pop("angel") or 0.0)
        if "angel" in rp:
            rp["angel"] = float(rp.get("angel", R.START_RP)) - orphan
        combatants.discard("angel")

    # teams_in_window → nick keys; hist/players — s#steam. Без fold won=null
    # на всех катках после steam-first (Result «—» в профиле).
    nick_to_steam: dict[str, str] = {}
    for steam, nick in (steam_to_nick or {}).items():
        st = str(steam or "").strip()
        if not (st.startswith("7656") and len(st) >= 17):
            continue
        raw = str(nick or "").strip()
        if not raw:
            continue
        ck = R.canon_key(raw, aliases)
        nick_to_steam[ck] = st
        nick_to_steam[aliases.get(ck, ck)] = st
        nick_to_steam[raw.lower()] = st
    folded_teams: dict[str, str] = dict(teams)
    for kk, team in list(teams.items()):
        sk = str(kk)
        steam = ""
        if sk.startswith("s#"):
            continue
        if sk.startswith("angel#"):
            steam = sk.split("#", 1)[-1]
        else:
            ck = aliases.get(sk, sk)
            steam = (
                nick_to_steam.get(sk)
                or nick_to_steam.get(ck)
                or nick_to_steam.get(R.canon_key(sk, aliases))
                or ""
            )
        if steam.startswith("7656") and len(steam) >= 17:
            folded_teams.setdefault(f"s#{steam}", team)
    teams = folded_teams

    nok_n = sum(1 for e in events if e.get("kind") == "nok")
    print(
        f"{m['id']}: {die_n} Die, {tk_n} TK, {rev_n} rev, nok={nok_n}, "
        f"formula={'v2' if new_f else 'legacy'}, "
        f"teams={len(teams)}, players={len(combatants)}",
        flush=True,
    )

    server_key = _norm_pub_server(m.get("serverKey")) or "TPUB1"
    server_label = "PB2" if server_key == "TPUB2" else "PB1"
    return {
        "id": m["id"],
        "map": m["map"],
        "date": m["date"],
        "serverKey": server_key,
        "server": server_label,
        "giveUpKills": die_n,
        "teamkills": tk_n,
        "revives": rev_n,
        "nok": nok_n,
        "winnerTeam": winner,
        "score1": m.get("score1"),
        "score2": m.get("score2"),
        "events": events,
        "netByNick": dict(
            sorted(net_by_nick.items(), key=lambda x: -abs(float(x[1])))
        ),
        "netByKey": net,
        "dmgByKey": dmg_by,
        "teamsByKey": teams,
        "combatants": combatants,
        "presenceByKey": {k: round(v, 4) for k, v in presence_by_key.items()},
        "teamSwitchLateKeys": sorted(team_switch_late),
        "matchDurationSec": int((t1 - t0).total_seconds()),
        "angelSteams": sorted(angel_steams),
    }


def _ledger_match_ids() -> set[str]:
    """Match ids from the slim ladder. Avoids parsing the multi-GB ledger."""
    if not OUT_LADDER_PRIMARY.is_file():
        return set()
    try:
        data = json.loads(OUT_LADDER_PRIMARY.read_text(encoding="utf-8"))
    except Exception as e:
        print(f"warn: could not read {OUT_LADDER_PRIMARY}: {e}", flush=True)
        return set()
    ids: set[str] = set()
    for m in (data.get("matches") or []) if isinstance(data, dict) else []:
        mid = str((m or {}).get("id") or "")
        if mid:
            ids.add(mid)
    return ids


def _load_existing_ledger() -> dict | None:
    """Read only the canonical disk ledger — never kv-cache / KV mirrors."""
    if not OUT_PRIMARY.is_file():
        return None
    try:
        data = json.loads(OUT_PRIMARY.read_text(encoding="utf-8"))
        if isinstance(data, dict) and data.get("players") is not None:
            return data
    except Exception as e:
        print(f"warn: could not read {OUT_PRIMARY}: {e}", flush=True)
    return None


def _implied_rp_from_nets(matches: list | None) -> float:
    """Canonical RP: START + Σ match.net (soft-cap already baked into each net)."""
    nets = 0.0
    for m in matches or []:
        try:
            nets += float(m.get("net") or 0)
        except (TypeError, ValueError):
            pass
    return max(R.MIN_RP, round(R.START_RP + nets, 1))


def _reconcile_players_rp(players_out: dict) -> int:
    """Force players_out[*].rp = START + Σnets. Returns how many were corrected."""
    fixed = 0
    for _k, p in players_out.items():
        if not isinstance(p, dict):
            continue
        implied = _implied_rp_from_nets(p.get("matches"))
        try:
            old = float(p.get("rp") or R.START_RP)
        except (TypeError, ValueError):
            old = R.START_RP
        if abs(old - implied) > 0.05:
            fixed += 1
            p["rp"] = implied
            info = R.rp_rank(implied)
            p["rankLabel"] = info["label"]
            p["rankKey"] = info["rankKey"]
            p["roman"] = info["roman"]
            p["predator"] = info["predator"]
    return fixed


def _refuse_bad_publish(players_out: dict, match_blocks: list[dict]) -> None:
    """Do not write the ladder when a player in this match would lose RP or a match."""
    new_ids = {str(b.get("id")) for b in match_blocks if b.get("id")}
    touched: set[str] = set()
    for block in match_blocks:
        touched.update((block.get("netByKey") or {}).keys())
    problems: list[str] = []
    for key in touched:
        player = players_out.get(key)
        nick = str((player or {}).get("nick") or key)
        if not isinstance(player, dict):
            problems.append(f"{nick}: нет в лестнице")
            continue
        matches = [m for m in (player.get("matches") or []) if isinstance(m, dict)]
        ids = [str(m.get("id") or "") for m in matches if m.get("id")]
        if len(ids) != len(set(ids)):
            problems.append(f"{nick}: один матч записан дважды")
        if new_ids and not (set(ids) & new_ids):
            problems.append(f"{nick}: свежий матч не попал в историю")
        implied = _implied_rp_from_nets(matches)
        try:
            got = round(float(player.get("rp") or 0), 1)
        except (TypeError, ValueError):
            got = 0.0
        if abs(got - round(implied, 1)) > 0.2:
            problems.append(f"{nick}: RP {got} не равен сумме матчей {implied}")
    if not problems:
        return
    print(f"PUBLISH BLOCKED ({len(problems)}):", flush=True)
    for line in problems[:30]:
        print(f"  {line}", flush=True)
    raise SystemExit(1)


def _actor_matches(
    e: dict,
    k: str,
    aliases: dict[str, str],
    *,
    side: str,
    nick_hint: str | None = None,
) -> bool:
    """Steam-first: killerKey/victimKey, иначе display nick → canon.

    vehicle_kill historically stored nick_key as killerKey (no s#). When the
    player row is s#steam, fall back to nick_hint / display nick_key fold so
    hist.vehicleKills is not stuck at 0.
    """
    key_field = "killerKey" if side == "killer" else "victimKey"
    nick_field = "killer" if side == "killer" else "victim"
    raw_key = str(e.get(key_field) or "").strip()
    display = str(e.get(nick_field) or "").strip()
    if raw_key.startswith("angel#") and raw_key.split("#", 1)[-1].startswith("7656"):
        raw_key = f"s#{raw_key.split('#', 1)[-1]}"
    if raw_key:
        ck = aliases.get(raw_key, raw_key)
        if ck == k or raw_key == k:
            return True
        # Different steam keys → not the same person.
        if raw_key.startswith("s#") and str(k).startswith("s#"):
            return False
        # nick_key-style event key vs s# player: fold via nick_hint / display.
    hint = str(nick_hint or "").strip()
    if hint:
        hint_ck = R.canon_key(hint, aliases)
        if raw_key and (
            R.canon_key(raw_key, aliases) == hint_ck
            or R.nick_key(raw_key) == R.nick_key(hint)
        ):
            return True
        if display and (
            R.canon_key(display, aliases) == hint_ck
            or R.nick_key(display) == R.nick_key(hint)
        ):
            return True
    if not str(k).startswith("s#"):
        if raw_key and (aliases.get(raw_key, raw_key) == k or R.canon_key(raw_key, aliases) == k):
            return True
        if display and R.canon_key(display, aliases) == k:
            return True
    if display and not raw_key:
        return R.canon_key(display, aliases) == k
    return False


def _match_hist_row(
    mb: dict, k: str, aliases: dict[str, str], *, nick_hint: str | None = None
) -> dict:
    teams_map = mb.get("teamsByKey") or {}
    team = teams_map.get(k)
    if team is None and nick_hint:
        for cand in (
            nick_hint,
            R.canon_key(nick_hint, aliases),
            aliases.get(R.canon_key(nick_hint, aliases), ""),
        ):
            if cand and cand in teams_map:
                team = teams_map.get(cand)
                break
    won = None
    if team is not None and mb.get("winnerTeam") is not None:
        try:
            won = int(team) == int(mb["winnerTeam"])
        except (TypeError, ValueError):
            won = str(team) == str(mb["winnerTeam"])

    def _side(e: dict, side: str) -> bool:
        return _actor_matches(e, k, aliases, side=side, nick_hint=nick_hint)

    # Килы = только гивап игрока (kind die). Техника и доля мехвода — не килы.
    kills = [
        e for e in mb["events"] if e.get("kind") == "die" and _side(e, "killer")
    ]
    vehicles = [
        e
        for e in mb["events"]
        if e.get("kind") == "vehicle_kill" and _side(e, "killer")
    ]
    vehicle_losses = [
        e
        for e in mb["events"]
        if e.get("kind") in ("vehicle_loss", "vehicle_loss_driver")
        and _side(e, "victim")
    ]
    # Ноки = все Wound() (в т.ч. потом подняли) + orphan give-up без Wound.
    noks = [
        e for e in mb["events"] if e.get("kind") == "nok" and _side(e, "killer")
    ]
    # Инвариант как на TR: каждый килл был ноком. Добиваем синтетикой, если
    # Wound() не попал в лог / атрибуция Die≠Wound, чтобы UI не врал.
    if len(noks) < len(kills):
        covered_victims: set[tuple[str, str]] = set()
        for e in noks:
            covered_victims.add(
                (str(e.get("victim") or ""), str(e.get("time") or ""))
            )
        for e in kills:
            key = (str(e.get("victim") or ""), str(e.get("time") or ""))
            if key in covered_victims:
                continue
            syn = {
                "kind": "nok",
                "time": e.get("time"),
                "killer": e.get("killer"),
                "victim": e.get("victim"),
                "killerKey": e.get("killerKey"),
                "victimKey": e.get("victimKey"),
                "delta": 0,
                "teamkill": False,
                "formula": e.get("formula") or "v2",
                "source": "kill_floor",
                "weapon": e.get("weapon") or "",
            }
            noks.append(syn)
            covered_victims.add(key)
            if len(noks) >= len(kills):
                break
    server = str(mb.get("server") or "").strip().upper()
    if server not in ("PB1", "PB2"):
        sk = _norm_pub_server(mb.get("serverKey"))
        server = "PB2" if sk == "TPUB2" else "PB1"
    net_map = mb.get("netByKey") or {}
    # netByKey may be absent on older rows — fall back to netByNick via hint.
    net_val = net_map.get(k)
    if net_val is None and nick_hint:
        net_val = (mb.get("netByNick") or {}).get(nick_hint, 0.0)
    return {
        "id": mb["id"],
        "map": mb["map"],
        "date": mb["date"],
        "server": server,
        "net": float(net_val or 0.0),
        "won": won,
        "dmg": round((mb.get("dmgByKey") or {}).get(k, 0.0)),
        "vehicleKills": len(vehicles),
        "giveupKills": True,
        "kills": kills,
        "vehicles": vehicles + vehicle_losses,
        "deaths": [
            e
            for e in mb["events"]
            if e.get("kind") in ("die", "tk") and _side(e, "victim")
        ],
        "noks": noks,
        "gotNoks": [
            e for e in mb["events"] if e.get("kind") == "nok" and _side(e, "victim")
        ],
        "teamkills": [
            e for e in mb["events"] if e.get("kind") == "tk" and _side(e, "killer")
        ],
        "revives": [
            e
            for e in mb["events"]
            if e.get("kind") == "revive" and _side(e, "killer")
        ],
    }


def _slim_row_from_player(p: dict) -> dict:
    slim_ms = []
    for m in p.get("matches") or []:
        ev = m.get("kills") or []
        if m.get("giveupKills"):
            kill_n = len(ev)
            veh_n = int(m.get("vehicleKills") or 0)
        elif ev and isinstance(ev[0], dict):
            kill_n = sum(1 for e in ev if e.get("kind") == "die")
            veh_n = sum(1 for e in ev if e.get("kind") == "vehicle_kill")
        else:
            veh_n = int(m.get("vehicleKills") or 0)
            kill_n = max(0, len(ev) - veh_n)
        nok_ev = m.get("noks") or []
        if nok_ev and isinstance(nok_ev[0], dict):
            nok_n = sum(1 for e in nok_ev if e.get("kind") == "nok")
        else:
            nok_n = len(nok_ev)
        nok_n = max(int(nok_n), int(kill_n))
        slim_ms.append(
            {
                "id": m.get("id"),
                "kills": kill_n,
                "giveupKills": True,
                "deaths": len(m.get("deaths") or []),
                "noks": nok_n,
                "revives": len(m.get("revives") or []),
                "vehicleKills": veh_n,
                "dmg": int(round(float(m.get("dmg") or 0))),
                "net": round(float(m.get("net") or 0), 1),
                "won": m.get("won"),
            }
        )
    row = {
        "nick": p.get("nick"),
        "rp": p.get("rp"),
        "rankLabel": p.get("rankLabel"),
        "rankKey": p.get("rankKey"),
        "roman": p.get("roman"),
        "predator": p.get("predator"),
        "predatorPlace": p.get("predatorPlace"),
        "matches": slim_ms,
    }
    if p.get("steamId"):
        row["steamId"] = p.get("steamId")
    return row


def _publish_slim(slim: dict, new_ids: set[str]) -> None:
    slim_text = json.dumps(slim, ensure_ascii=False, separators=(",", ":")) + "\n"
    OUT_LADDER_PRIMARY.parent.mkdir(parents=True, exist_ok=True)
    tmp = OUT_LADDER_PRIMARY.with_suffix(".json.tmp")
    tmp.write_text(slim_text, encoding="utf-8")
    os.replace(tmp, OUT_LADDER_PRIMARY)
    print(f"Wrote slim {OUT_LADDER_PRIMARY} ({OUT_LADDER_PRIMARY.stat().st_size} bytes)")
    try:
        gen = PLATFORM / "data" / "cache" / "public-rating-generation"
        gen.parent.mkdir(parents=True, exist_ok=True)
        gen.write_text(
            datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ"),
            encoding="utf-8",
        )
    except Exception as e:
        print(f"clan-stats gen bump failed: {e}", flush=True)
    import publish_public_surfaces as PUBLISH  # noqa: WPS433
    import rp_ladder_db as RPDB  # noqa: WPS433

    RPDB.sync_required("PUBLIC", slim)
    PUBLISH.publish_match_rows(slim, new_ids)
    try:
        PUBLISH.fill_profile_holes(slim)
    except Exception as e:
        print(f"warn: profile hole fill skipped: {type(e).__name__}: {e}", flush=True)
    PUBLISH.drop_rating_cache()


def _bp_after_public(match_blocks: list[dict], aliases: dict) -> None:
    try:
        import build_battle_pass as BP  # noqa: WPS433

        if match_blocks:
            BP.apply_blocks(match_blocks, aliases=aliases)
        else:
            BP.sync_cutover_only()
        heal = BP.heal_bp_vs_ledger(last=40, fix=True)
        if heal.get("healed"):
            print(
                f"BP heal: action={heal.get('action')} before={heal.get('beforeMissing')}",
                flush=True,
            )
    except Exception as e:
        print(f"warn: Battle Pass sync skipped: {type(e).__name__}: {e}", flush=True)


def append_via_store(
    matches: list[dict],
    aliases: dict,
    *,
    rescore_ids: set[str] | None = None,
) -> None:
    """Append unscored public matches without loading rp-ledger.json."""
    import public_rp_store as STORE  # noqa: WPS433

    STORE.ensure_split(OUT_PRIMARY, OUT_LADDER_PRIMARY)
    slim = STORE.load_slim()
    if not slim.get("players"):
        raise SystemExit("rp-store: slim ladder missing, refuse append")

    rescore_ids = set(rescore_ids or [])
    if rescore_ids:
        print(f"rp-store rewind {sorted(rescore_ids)}", flush=True)
        touched_rewind: set[str] = set()
        for mid in sorted(rescore_ids):
            block = STORE.load_block(mid) or {}
            for key in (block.get("netByKey") or {}):
                touched_rewind.add(str(key))
        for key in touched_rewind:
            player = STORE.load_player(key)
            if not player:
                continue
            kept = [
                m
                for m in (player.get("matches") or [])
                if str(m.get("id") or "") not in rescore_ids
            ]
            player["matches"] = kept
            player["rp"] = _implied_rp_from_nets(kept)
            info = R.rp_rank(float(player["rp"]))
            player["rankLabel"] = info["label"]
            player["rankKey"] = info["rankKey"]
            player["roman"] = info["roman"]
            player["predator"] = info["predator"]
            STORE.save_player(key, player)
            slim_players = slim.setdefault("players", {})
            if key in slim_players:
                slim_players[key] = _slim_row_from_player(player)
        slim["matches"] = [
            m
            for m in (slim.get("matches") or [])
            if str((m or {}).get("id") or "") not in rescore_ids
        ]

    done_ids = {
        str(m.get("id"))
        for m in (slim.get("matches") or [])
        if isinstance(m, dict) and m.get("id")
    }
    pending = [m for m in matches if m["id"] not in done_ids or m["id"] in rescore_ids]
    pending.sort(key=lambda m: m["start"])
    if not pending:
        print(
            f"public RP up to date ({len(done_ids)} matches) — nothing to append",
            flush=True,
        )
        try:
            import publish_public_surfaces as PUBLISH  # noqa: WPS433

            PUBLISH.catch_up(OUT_LADDER_PRIMARY)
        except Exception as e:
            print(f"warn: public surface catch-up skipped: {e}", flush=True)
        _bp_after_public([], aliases)
        return

    print(f"rp-store pending={len(pending)} existing={len(done_ids)}", flush=True)
    steam_to_nick: dict[str, str] = {}
    rp: dict[str, float] = {}
    disp: dict[str, str] = {}
    for key, player in (slim.get("players") or {}).items():
        if not isinstance(player, dict):
            continue
        try:
            rp[str(key)] = float(player.get("rp") or R.START_RP)
        except (TypeError, ValueError):
            rp[str(key)] = float(R.START_RP)
        disp[str(key)] = str(player.get("nick") or key)

    log_index_cache: dict[str, dict] = {}
    match_blocks: list[dict] = []
    for m in pending:
        block = process_match(m, steam_to_nick, aliases, rp, disp, log_index_cache)
        if block:
            match_blocks.append(block)
    if not match_blocks:
        print("pending matches had no combat — leaving shards unchanged", flush=True)
        return

    touched: dict[str, dict] = {}
    for block in match_blocks:
        STORE.save_block(
            {
                kk: vv
                for kk, vv in block.items()
                if kk not in ("netByKey", "dmgByKey", "combatants")
            }
        )
        for key in block.get("netByKey") or {}:
            key = str(key)
            player = touched.get(key) or STORE.load_player(key) or {
                "nick": disp.get(key, key),
                "rp": R.START_RP,
                "matches": [],
            }
            seen = {
                str(row.get("id") or "")
                for row in (player.get("matches") or [])
                if isinstance(row, dict)
            }
            mid = str(block.get("id") or "")
            if mid and mid not in seen:
                player.setdefault("matches", []).append(
                    _match_hist_row(
                        block,
                        key,
                        aliases,
                        nick_hint=str(disp.get(key) or player.get("nick") or "") or None,
                    )
                )
            if key.startswith("s#") and key[2:].startswith("7656"):
                player["steamId"] = key[2:]
            player["nick"] = disp.get(key) or player.get("nick") or key
            touched[key] = player

    for key, player in touched.items():
        player["rp"] = _implied_rp_from_nets(player.get("matches"))
        info = R.rp_rank(float(player["rp"]))
        player["rankLabel"] = info["label"]
        player["rankKey"] = info["rankKey"]
        player["roman"] = info["roman"]
        player["predator"] = info["predator"]
        STORE.save_player(key, player)
        slim.setdefault("players", {})[key] = _slim_row_from_player(player)

    ranked = sorted(
        (slim.get("players") or {}).items(),
        key=lambda item: -float((item[1] or {}).get("rp") or R.START_RP),
    )
    place = 0
    leaderboard = []
    for key, player in ranked:
        if not isinstance(player, dict):
            continue
        info = R.rp_rank(float(player.get("rp") or R.START_RP))
        player["rankLabel"] = info["label"]
        player["rankKey"] = info["rankKey"]
        player["roman"] = info["roman"]
        player["predator"] = info["predator"]
        if info["predator"]:
            place += 1
            player["predatorPlace"] = place
        else:
            player["predatorPlace"] = None
        leaderboard.append(
            {
                "nick": player.get("nick"),
                "rp": player.get("rp"),
                "rankLabel": player.get("rankLabel"),
                "rankKey": player.get("rankKey"),
                "predatorPlace": player.get("predatorPlace"),
            }
        )
    known = {
        str(m.get("id"))
        for m in (slim.get("matches") or [])
        if isinstance(m, dict) and m.get("id")
    }
    for block in match_blocks:
        mid = str(block.get("id") or "")
        if mid and mid not in known:
            slim.setdefault("matches", []).append(
                {
                    "id": mid,
                    "date": block.get("date"),
                    "map": block.get("map"),
                    "score1": block.get("score1"),
                    "score2": block.get("score2"),
                    "winnerTeam": block.get("winnerTeam"),
                }
            )
            known.add(mid)
    slim["updatedAt"] = datetime.now(timezone.utc).isoformat()
    slim["leaderboard"] = leaderboard
    slim["pMax"] = max(
        (float(p.get("rp") or R.START_RP) for p in (slim.get("players") or {}).values()),
        default=R.START_RP,
    )
    new_ids = {str(b.get("id")) for b in match_blocks if b.get("id")}
    _publish_slim(slim, new_ids)
    print("TOP 10:")
    for i, row in enumerate(leaderboard[:10], 1):
        print(f"  {i}. {row['nick']:20} RP {float(row['rp']):7.1f}  {row['rankLabel']}")

    try:
        import rp_post_ingest_audit as AUD  # noqa: WPS433

        fix = (os.environ.get("RP_AUDIT_FIX") or "1").strip().lower() not in (
            "0",
            "false",
            "no",
        ) and (os.environ.get("RP_AUDIT_REPAIR_PASS") or "").strip() != "1"
        AUD.run_audit_on_blocks("public", match_blocks, fix=fix, players=touched)
    except Exception as e:
        print(f"warn: RP audit skipped: {type(e).__name__}: {e}", flush=True)
    _bp_after_public(match_blocks, aliases)


def main() -> None:
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass

    # Deploy-gate: refuse to score if VPS rp_log_parse lags behind build_public_rp_ledger
    # (missing noks_covering_kills crashed every tick on 10–11.12 → history froze).
    if not hasattr(R, "noks_covering_kills"):
        raise SystemExit(
            "FATAL: rp_log_parse.noks_covering_kills missing — "
            "deploy scripts/rp_log_parse.py before scoring"
        )

    ap = argparse.ArgumentParser()
    ap.add_argument("--local-only", action="store_true")
    ap.add_argument(
        "--full",
        action="store_true",
        help="Rescore all history-linked matches (ignore existing ledger)",
    )
    ap.add_argument(
        "--rescore-ids",
        type=str,
        default="",
        help="Comma-separated match ids to rewind + rescore (keeps other matches)",
    )
    ap.add_argument(
        "--rescore-last",
        type=int,
        default=0,
        help="Rescore N most recent ledger matches (by id order)",
    )
    ap.add_argument(
        "--rescore-from",
        type=str,
        default="",
        help="Rescore this match id and all later ones in ledger (by id order)",
    )
    args = ap.parse_args()

    load_dotenv(HERE / ".squad-collector.env")
    load_dotenv(PLATFORM / ".env")

    force_full = args.full or (os.environ.get("PUBLIC_RP_FULL") or "").strip().lower() in (
        "1",
        "true",
        "yes",
    )
    rescore_ids = {
        x.strip()
        for x in str(args.rescore_ids or "").split(",")
        if x.strip()
    }

    # Always snapshot the live ledger before a destructive full rebuild.
    # --full keeps only matches discoverable in the current log window and
    # would otherwise wipe older history (e.g. Moisha 9932 → 7092,
    # Bambozy 7933 wiped Dec 2026 when ledger shrank 1271→199).
    if force_full and OUT_PRIMARY.is_file():
        from datetime import datetime as _dt
        import shutil

        stamp = _dt.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        bak_dir = OUT_PRIMARY.parent / f"_bak_full_rescore_{stamp}"
        bak_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2(OUT_PRIMARY, bak_dir / "rp-ledger.json")
        slim = OUT_PRIMARY.parent / "rp-ladder.json"
        live_match_n = 0
        live_player_n = 0
        if slim.is_file():
            shutil.copy2(slim, bak_dir / "rp-ladder.json")
            try:
                slim_doc = json.loads(slim.read_text(encoding="utf-8"))
                live_match_n = len(slim_doc.get("matches") or [])
                live_player_n = len(slim_doc.get("players") or {})
            except Exception:
                pass
        print(f"backup before --full → {bak_dir}", flush=True)
        # Hard stop: refuse --full that would shrink history unless forced.
        allow_shrink = (os.environ.get("BB_PUBLIC_RP_FULL_FORCE") or "").strip().lower() in (
            "1",
            "true",
            "yes",
        )
        if not allow_shrink and live_match_n >= 400:
            # discover runs below; re-check after discover via guard flag
            os.environ["_BB_PUBLIC_RP_FULL_GUARD_MATCHES"] = str(live_match_n)
            os.environ["_BB_PUBLIC_RP_FULL_GUARD_PLAYERS"] = str(live_player_n)

    aliases = load_alias_keys()
    log_paths = resolve_log_paths(local_only=args.local_only)
    if not log_paths:
        write_empty("No TPUB1/TPUB2 logs found")
        return

    print(f"logs: {len(log_paths)} {[p.name for p in log_paths]}", flush=True)
    # Discover per-server — mixing TPUB1+TPUB2 timelines breaks layer windows.
    tpub1_logs = [
        p
        for p in log_paths
        if not p.name.lower().startswith("tpub2-")
    ]
    tpub2_logs = [
        p for p in log_paths if p.name.lower().startswith("tpub2-")
    ]
    matches: list[dict] = []
    for server_key, paths in (("TPUB1", tpub1_logs), ("TPUB2", tpub2_logs)):
        if not paths:
            continue
        found = R.discover_matches(paths)
        for m in found:
            m = dict(m)
            m["serverKey"] = server_key
            if server_key == "TPUB2":
                mid = str(m.get("id") or "")
                if mid and not mid.lower().endswith("-pb2"):
                    m["id"] = f"{mid}-pb2"[:80]
            matches.append(m)
    cutoff = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(
        days=MATCH_LOOKBACK_DAYS
    )
    matches = [m for m in matches if m["start"].replace(tzinfo=None) >= cutoff]
    matches.sort(key=lambda m: m["start"])
    print(
        f"discovered matches (last {MATCH_LOOKBACK_DAYS}d): {len(matches)} "
        f"(PB1={sum(1 for m in matches if _norm_pub_server(m.get('serverKey'))=='TPUB1')}, "
        f"PB2={sum(1 for m in matches if _norm_pub_server(m.get('serverKey'))=='TPUB2')})",
        flush=True,
    )

    history = load_history_matches()
    matches = filter_matches_to_history(matches, history)
    print(
        f"after history+epoch({PUBLIC_RP_EPOCH}): {len(matches)} "
        f"{[m['id'] for m in matches]}",
        flush=True,
    )
    if not matches:
        write_empty(
            "No history-linked public matches since "
            f"{PUBLIC_RP_EPOCH} in available logs"
        )
        return

    # Abort --full that would shrink the scored history (Bambozy wipe class).
    if force_full:
        allow_shrink = (os.environ.get("BB_PUBLIC_RP_FULL_FORCE") or "").strip().lower() in (
            "1",
            "true",
            "yes",
        )
        guard_m = int(os.environ.get("_BB_PUBLIC_RP_FULL_GUARD_MATCHES") or "0")
        if not allow_shrink and guard_m > 0 and len(matches) < int(guard_m * 0.85):
            print(
                f"ABORT --full: discovered {len(matches)} matches would shrink "
                f"live history ({guard_m}). Use BB_PUBLIC_RP_FULL_FORCE=1 only "
                f"if you really mean it.",
                flush=True,
            )
            return

    ledger_bytes = OUT_PRIMARY.stat().st_size if OUT_PRIMARY.is_file() else 0
    use_store = ledger_bytes > 80_000_000
    try:
        import public_rp_store as STORE  # noqa: WPS433

        use_store = use_store or STORE.ready()
    except Exception:
        pass
    if use_store:
        if force_full:
            print(
                "ABORT --full: public ledger is sharded. Incremental append only.",
                flush=True,
            )
            return
        if args.rescore_last:
            slim_ids = sorted(_ledger_match_ids())
            for mid in slim_ids[-max(0, int(args.rescore_last)) :]:
                rescore_ids.add(mid)
        rescore_from = str(args.rescore_from or "").strip()
        if rescore_from:
            universe = sorted(_ledger_match_ids() | {m["id"] for m in matches})
            if rescore_from not in universe:
                hit = next((x for x in universe if rescore_from in x), None)
                if hit:
                    rescore_from = hit
            for mid in universe:
                if mid >= rescore_from:
                    rescore_ids.add(mid)
        append_via_store(matches, aliases, rescore_ids=rescore_ids)
        return

    if not force_full and not rescore_ids and not args.rescore_last and not str(args.rescore_from or "").strip():
        done_fast = _ledger_match_ids()
        if done_fast and all(m["id"] in done_fast for m in matches):
            print(
                f"public RP up to date ({len(done_fast)} matches) — nothing to append",
                flush=True,
            )
            return

    existing = None if force_full else _load_existing_ledger()

    if args.rescore_last and existing and not force_full:
        prior_mids = [
            str(m.get("id"))
            for m in (existing.get("matches") or [])
            if m.get("id")
        ]
        prior_mids_sorted = sorted(prior_mids)
        for mid in prior_mids_sorted[-max(0, int(args.rescore_last)) :]:
            rescore_ids.add(mid)
        print(f"rescore-last={args.rescore_last} → {sorted(rescore_ids)}", flush=True)

    rescore_from = str(args.rescore_from or "").strip()
    if rescore_from and existing and not force_full:
        prior_mids_sorted = sorted(
            str(m.get("id"))
            for m in (existing.get("matches") or [])
            if m.get("id")
        )
        # Also include from discovered matches (newer than ledger)
        disc_ids = sorted({m["id"] for m in matches})
        universe = sorted(set(prior_mids_sorted) | set(disc_ids))
        if rescore_from not in universe:
            # prefix / slug fuzzy: take first id that contains the token
            hit = next((x for x in universe if rescore_from in x), None)
            if hit:
                rescore_from = hit
        for mid in universe:
            if mid >= rescore_from:
                rescore_ids.add(mid)
        print(
            f"rescore-from={rescore_from} → {len(rescore_ids)} matches "
            f"{sorted(rescore_ids)[:3]}…{sorted(rescore_ids)[-3:]}",
            flush=True,
        )

    if rescore_ids and existing and not force_full:
        # Rewind RP nets for those matches (newest first), drop from player hist + match list.
        drop = set(rescore_ids)
        prior_players = dict(existing.get("players") or {})
        for _pk, p in list(prior_players.items()):
            if not isinstance(p, dict):
                continue
            mh = list(p.get("matches") or [])
            # Sort matches to rewind by id desc so cumulative RP unwinds cleanly.
            to_drop = [m for m in mh if str(m.get("id")) in drop]
            to_drop.sort(key=lambda m: str(m.get("id") or ""), reverse=True)
            rp_now = float(p.get("rp") or R.START_RP)
            for m in to_drop:
                try:
                    rp_now -= float(m.get("net") or 0)
                except (TypeError, ValueError):
                    pass
            rp_now = max(R.MIN_RP, round(rp_now, 1))
            p["rp"] = rp_now
            p["matches"] = [m for m in mh if str(m.get("id")) not in drop]
            info = R.rp_rank(rp_now)
            p["rankLabel"] = info["label"]
            p["rankKey"] = info["rankKey"]
            p["roman"] = info["roman"]
            p["predator"] = info["predator"]
        existing["players"] = prior_players
        existing["matches"] = [
            m
            for m in (existing.get("matches") or [])
            if str(m.get("id")) not in drop
        ]
        print(
            f"rewound {len(drop)} match(es) from ledger for rescore: {sorted(drop)}",
            flush=True,
        )

    done_ids = {
        str(m.get("id"))
        for m in (existing or {}).get("matches") or []
        if m.get("id")
    }
    pending = [m for m in matches if m["id"] not in done_ids]
    if force_full:
        pending = list(matches)
        done_ids = set()
        existing = None
    elif rescore_ids:
        # Ensure rescored ids are pending even if somehow still marked done
        by_id = {m["id"]: m for m in matches}
        pending_ids = {m["id"] for m in pending}
        for mid in sorted(rescore_ids):
            if mid in by_id and mid not in pending_ids:
                pending.append(by_id[mid])
                pending_ids.add(mid)
        pending.sort(key=lambda m: m["id"])

    if not pending:
        print(
            f"public RP up to date ({len(done_ids)} matches) — nothing to append",
            flush=True,
        )
        try:
            import build_battle_pass as BP  # noqa: WPS433

            BP.sync_cutover_only()
            # Даже без новых матчей — догнать BP, если ledger ушёл вперёд
            # (кейс Diray: Harju в RP, но не в scoredMatchIds).
            heal = BP.heal_bp_vs_ledger(last=40, fix=True)
            if heal.get("healed"):
                print(
                    f"BP heal: action={heal.get('action')} "
                    f"before={heal.get('beforeMissing')}",
                    flush=True,
                )
        except Exception as e:
            print(f"warn: Battle Pass sync skipped: {type(e).__name__}: {e}", flush=True)
        import publish_public_surfaces as PUBLISH  # noqa: WPS433

        PUBLISH.catch_up(OUT_LADDER_PRIMARY)
        return

    print(
        f"pending={len(pending)} existing={len(done_ids)} full={force_full} "
        f"rescore={sorted(rescore_ids) if rescore_ids else []}",
        flush=True,
    )

    steam_to_nick: dict[str, str] = {}
    rp: dict[str, float] = {}
    disp: dict[str, str] = {}
    match_blocks: list[dict] = []
    log_index_cache: dict[str, dict] = {}
    prior_players = dict((existing or {}).get("players") or {})
    prior_matches = list((existing or {}).get("matches") or [])

    if existing and not force_full:
        desync_loaded = 0
        for _pk, p in prior_players.items():
            if not isinstance(p, dict):
                continue
            nick = str(p.get("nick") or _pk)
            pk = str(_pk or "")
            steam = str(p.get("steamId") or "").strip()
            if pk.startswith("s#") and pk[2:].startswith("7656"):
                k = pk
                steam = steam or pk[2:]
            elif steam.startswith("7656"):
                k = f"s#{steam}"
            else:
                k = R.canon_key(nick, aliases)
            implied = _implied_rp_from_nets(p.get("matches"))
            try:
                stored = float(p.get("rp") or R.START_RP)
            except (TypeError, ValueError):
                stored = R.START_RP
            # Trust match history over a drifting rp field (Farvort-class ghost RP).
            cur = implied if abs(stored - implied) > 0.5 else stored
            if abs(stored - implied) > 0.5:
                desync_loaded += 1
            # Merge duplicate legacy nick → same s# (не затирать большим меньшим).
            if k in rp:
                rp[k] = max(float(rp[k]), float(cur))
            else:
                rp[k] = cur
            disp.setdefault(k, nick)
        if desync_loaded:
            print(
                f"warn: repaired {desync_loaded} player(s) with rp≠START+Σnets on load",
                flush=True,
            )

    for m in pending:
        block = process_match(
            m, steam_to_nick, aliases, rp, disp, log_index_cache
        )
        if block:
            match_blocks.append(block)

    if not match_blocks and not prior_matches:
        write_empty("Matches found but no combat parsed")
        return
    if not match_blocks:
        print("pending matches had no combat — leaving ledger unchanged", flush=True)
        return

    ranked = sorted(rp.items(), key=lambda x: -x[1])
    predator_place: dict[str, int] = {}
    place = 0
    for k, val in ranked:
        info = R.rp_rank(val)
        if info["predator"]:
            place += 1
            predator_place[k] = place

    prior_by_key: dict[str, dict] = {}
    for _pk, p in prior_players.items():
        if not isinstance(p, dict):
            continue
        nick = str(p.get("nick") or _pk)
        pk = str(_pk or "")
        steam = str(p.get("steamId") or "").strip()
        if pk.startswith("s#") and pk[2:].startswith("7656"):
            k = pk
        elif steam.startswith("7656"):
            k = f"s#{steam}"
        else:
            k = R.canon_key(nick, aliases)
        prev = prior_by_key.get(k)
        if not prev:
            prior_by_key[k] = p
        else:
            # склеить историю матчей при дублях nick/s#
            seen = {str(m.get("id")) for m in (prev.get("matches") or []) if m.get("id")}
            merged = list(prev.get("matches") or [])
            for m in p.get("matches") or []:
                mid = str(m.get("id") or "")
                if mid and mid not in seen:
                    merged.append(m)
                    seen.add(mid)
            prior_by_key[k] = {**prev, **p, "matches": merged, "nick": p.get("nick") or prev.get("nick")}

    players_out: dict = {}
    for k, val in ranked:
        info = R.rp_rank(val)
        match_hist = list((prior_by_key.get(k) or {}).get("matches") or []) if not force_full else []
        for mb in match_blocks:
            # Must use netByKey (not combatants): vehicle-only RP must get a hist row
            # or rp drifts above Σnets on the next rescore/load.
            if k not in (mb.get("netByKey") or {}):
                continue
            nick_hint = str(
                disp.get(k)
                or (prior_by_key.get(k) or {}).get("nick")
                or ""
            )
            match_hist.append(
                _match_hist_row(mb, k, aliases, nick_hint=nick_hint or None)
            )
        steam_id = k[2:] if str(k).startswith("s#") else str((prior_by_key.get(k) or {}).get("steamId") or "")
        row = {
            "nick": disp.get(k, k),
            "rp": round(max(R.MIN_RP, float(val)), 1),
            "rankLabel": info["label"],
            "rankKey": info["rankKey"],
            "roman": info["roman"],
            "predator": info["predator"],
            "predatorPlace": predator_place.get(k),
            "matches": match_hist,
        }
        if steam_id.startswith("7656"):
            row["steamId"] = steam_id
        players_out[k] = row

    # Invariant: every player's rp == START + Σ match.net
    n_fixed = _reconcile_players_rp(players_out)
    if n_fixed:
        print(f"reconcile: corrected {n_fixed} player(s) rp → START+Σnets", flush=True)

    # Drop legacy nick stubs (rp=START, 0 games) when live s#steam exists for
    # the same display nick — otherwise profile shows SILVER I 1000 over Diamond
    # (.hate2wait / ticket #168 class).
    live_nicks = {
        R.canon_key(str((p or {}).get("nick") or ""), aliases)
        for k, p in players_out.items()
        if str(k).startswith("s#") or str(k).startswith("angel#")
    }
    ghost_drop = [
        k
        for k, p in list(players_out.items())
        if not str(k).startswith("s#")
        and not str(k).startswith("angel#")
        and not (p.get("matches") or [])
        and abs(float(p.get("rp") or R.START_RP) - float(R.START_RP)) < 0.05
        and not str(p.get("steamId") or "").startswith("7656")
        and R.canon_key(str(p.get("nick") or k), aliases) in live_nicks
    ]
    for k in ghost_drop:
        players_out.pop(k, None)
    if ghost_drop:
        print(f"drop ghost nick stubs: {len(ghost_drop)}", flush=True)

    ranked = sorted(
        players_out.items(),
        key=lambda x: -float(x[1].get("rp") or R.START_RP),
    )
    predator_place = {}
    place = 0
    for k, p in ranked:
        if p.get("predator"):
            place += 1
            predator_place[k] = place
            p["predatorPlace"] = place
        else:
            p["predatorPlace"] = None

    public_matches = list(prior_matches) if not force_full else []
    for mb in match_blocks:
        # Keep teamsByKey — Battle Pass (ур.14/19) и heal/rebuild без него
        # ставят won=None и «Победный стрик» не двигается.
        public_matches.append(
            {
                kk: vv
                for kk, vv in mb.items()
                if kk not in ("netByKey", "dmgByKey", "combatants")
            }
        )

    _refuse_bad_publish(players_out, match_blocks)

    pmax = max(
        (float(p.get("rp") or R.START_RP) for p in players_out.values()),
        default=R.START_RP,
    )
    ledger = {
        "version": 1,
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "startRp": R.START_RP,
        "step": R.STEP,
        "radiant3Max": R.RADIANT3_MAX,
        "weight": "current_public_rp",
        "excludeSeed": True,
        "historyOnly": True,
        "epoch": PUBLIC_RP_EPOCH,
        "formula": (
            f"N=1+49*(Pv-Pk+Pmax-1)/(2*(Pmax-1)); Pk/Pv=current public RP; "
            f"cutover>={R.RP_FORMULA_CUTOVER}: enemy nok +N*{R.COEF_ENEMY_NOK}/victim -N*{R.COEF_BEING_NOKKED}; "
            f"enemy kill +N*{R.COEF_ENEMY_KILL}/victim -N*{R.COEF_OWN_DEATH}; "
            f"revive +N*{R.COEF_REVIVE} (own-nok +N*{R.COEF_REVIVE_OWN_NOK}); "
            f"TK nok -N*{R.COEF_TK_NOK} + kill extra -N*{R.COEF_TK_KILL_EXTRA}; "
            f"legacy before cutover: Die±N, TK both -N, revive N*{R.REVIVE_COEF}, Wound=0 RP; "
            "combat dmg=KillingDamage enemy Wound(+Die if no prior Wound); TK dmg excluded"
        ),
        "formulaCutover": R.RP_FORMULA_CUTOVER,
        "reviveCoef": R.COEF_REVIVE,
        "pMax": round(pmax, 1),
        "matches": public_matches,
        "players": players_out,
        "leaderboard": [
            {
                "nick": p["nick"],
                "rp": p["rp"],
                "rankLabel": p["rankLabel"],
                "rankKey": p["rankKey"],
                "predatorPlace": p.get("predatorPlace"),
            }
            for _k, p in ranked
        ],
    }

    text = json.dumps(ledger, ensure_ascii=False, indent=2) + "\n"
    OUT_PRIMARY.parent.mkdir(parents=True, exist_ok=True)
    OUT_PRIMARY.write_text(text, encoding="utf-8")
    print(
        f"Wrote {OUT_PRIMARY} ({len(ledger['leaderboard'])} players, "
        f"{len(public_matches)} matches)",
        flush=True,
    )

    # Slim ladder for Next hot path (~1MB vs ~30MB full ledger).
    slim_players: dict[str, dict] = {}
    for k, p in players_out.items():
        slim_ms = []
        for m in p.get("matches") or []:
            ev = m.get("kills") or []
            # Старые строки мешали die + vehicle_kill + driver_share в одном списке.
            if m.get("giveupKills"):
                kill_n = len(ev)
                veh_n = int(m.get("vehicleKills") or 0)
            elif ev and isinstance(ev[0], dict):
                kill_n = sum(1 for e in ev if e.get("kind") == "die")
                veh_n = sum(1 for e in ev if e.get("kind") == "vehicle_kill")
            else:
                veh_n = int(m.get("vehicleKills") or 0)
                kill_n = max(0, len(ev) - veh_n)
            nok_ev = m.get("noks") or []
            if nok_ev and isinstance(nok_ev[0], dict):
                nok_n = sum(1 for e in nok_ev if e.get("kind") == "nok")
            else:
                nok_n = len(nok_ev)
            # Knocks >= kills (revived Wound + orphan give-up / missing Wound).
            nok_n = max(int(nok_n), int(kill_n))
            slim_ms.append(
                {
                    "id": m.get("id"),
                    "kills": kill_n,
                    "giveupKills": True,
                    "deaths": len(m.get("deaths") or []),
                    "noks": nok_n,
                    "revives": len(m.get("revives") or []),
                    "vehicleKills": veh_n,
                    "dmg": int(round(float(m.get("dmg") or 0))),
                    "net": round(float(m.get("net") or 0), 1),
                    "won": m.get("won"),
                }
            )
        slim_row = {
            "nick": p.get("nick"),
            "rp": p.get("rp"),
            "rankLabel": p.get("rankLabel"),
            "rankKey": p.get("rankKey"),
            "predatorPlace": p.get("predatorPlace"),
            "matches": slim_ms,
        }
        if p.get("steamId"):
            slim_row["steamId"] = p.get("steamId")
        slim_players[k] = slim_row
    slim = {
        "version": ledger["version"],
        "updatedAt": ledger["updatedAt"],
        "startRp": ledger["startRp"],
        "step": ledger["step"],
        "radiant3Max": ledger["radiant3Max"],
        "weight": ledger["weight"],
        "excludeSeed": True,
        "historyOnly": True,
        "epoch": ledger["epoch"],
        "formula": ledger["formula"],
        "pMax": ledger["pMax"],
        "slim": True,
        "matches": [
            {
                "id": m.get("id"),
                "date": m.get("date"),
                "map": m.get("map"),
                "score1": m.get("score1"),
                "score2": m.get("score2"),
                "winnerTeam": m.get("winnerTeam"),
            }
            for m in public_matches
        ],
        "players": slim_players,
        "leaderboard": ledger["leaderboard"],
    }
    slim_text = json.dumps(slim, ensure_ascii=False, separators=(",", ":")) + "\n"
    OUT_LADDER_PRIMARY.parent.mkdir(parents=True, exist_ok=True)
    OUT_LADDER_PRIMARY.write_text(slim_text, encoding="utf-8")
    print(f"Wrote slim {OUT_LADDER_PRIMARY} ({OUT_LADDER_PRIMARY.stat().st_size} bytes)")
    # Invalidate clan PB1 stats caches (Next reads this stamp on GET)
    try:
        gen = PLATFORM / "data" / "cache" / "public-rating-generation"
        gen.parent.mkdir(parents=True, exist_ok=True)
        gen.write_text(
            datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ"),
            encoding="utf-8",
        )
        print(f"bumped {gen}", flush=True)
    except Exception as e:
        print(f"clan-stats gen bump failed: {e}", flush=True)
    import publish_public_surfaces as PUBLISH  # noqa: WPS433
    import rp_ladder_db as RPDB  # noqa: WPS433

    try:
        RPDB.sync_required("PUBLIC", slim)
    except Exception as e:
        print(f"RP DB sync failed: {e}", flush=True)
        raise SystemExit(1)
    new_ids = {str(b.get("id")) for b in match_blocks if b.get("id")}
    PUBLISH.publish_match_rows(slim, new_ids)
    try:
        PUBLISH.fill_profile_holes(slim)
    except Exception as e:
        print(f"warn: profile hole fill skipped: {type(e).__name__}: {e}", flush=True)
    PUBLISH.drop_rating_cache()

    print("TOP 10:")
    for i, row in enumerate(ledger["leaderboard"][:10], 1):
        print(f"  {i}. {row['nick']:20} RP {row['rp']:7.1f}  {row['rankLabel']}")

    # Post-ingest integrity: net↔events, vehicle formula, driver_share 70%.
    if match_blocks:
        try:
            import rp_post_ingest_audit as AUD  # noqa: WPS433

            # Auto-fix once on failure (rescore bad ids) unless disabled /
            # already inside a repair pass.
            fix = (os.environ.get("RP_AUDIT_FIX") or "1").strip().lower() not in (
                "0",
                "false",
                "no",
            ) and (os.environ.get("RP_AUDIT_REPAIR_PASS") or "").strip() != "1"
            AUD.run_audit_on_blocks(
                "public",
                match_blocks,
                fix=fix,
                players=players_out,
            )
        except Exception as e:
            print(f"warn: RP audit skipped: {type(e).__name__}: {e}", flush=True)

    # Battle Pass — прогресс с матчей после cutover (следующая карта после включения).
    if match_blocks:
        try:
            import build_battle_pass as BP  # noqa: WPS433

            BP.apply_blocks(match_blocks, aliases=aliases)
            # Страховка: если apply_blocks частично не дотянул — догнать хвост.
            heal = BP.heal_bp_vs_ledger(last=40, fix=True)
            if heal.get("healed"):
                print(
                    f"BP heal after apply: action={heal.get('action')} "
                    f"before={heal.get('beforeMissing')}",
                    flush=True,
                )
        except Exception as e:
            print(f"warn: Battle Pass skipped: {type(e).__name__}: {e}", flush=True)


if __name__ == "__main__":
    main()
