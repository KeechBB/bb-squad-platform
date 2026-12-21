#!/usr/bin/env python3
"""
Battle Pass Season 3 · New Year — прогресс по PB1/TPUB1 + PB2/TPUB2 + TR1–TR5.

Считает только матчи ПОСЛЕ cutoverAfterMatchId (со следующей карты после включения).
Участники: User с profileComplete=true.
«Сыграть матч»: ≥80% длительности в игре. SEED / Jensen — не в зачёт.
TR: data/kv-cache/data/training/_auto_matches.json → те же BP-блоки, что паблик.
S1 архив: data/public/battle-pass-s1.json
S2 архив: data/public/battle-pass-s2.json

Запуск:
  python build_battle_pass.py              # sync cutover + heal дыр BP↔ledger
  python build_battle_pass.py --from-blocks /tmp/bp_blocks.json
  python build_battle_pass.py --rebuild-from-ledger  # полный пересчёт после cutover
  python build_battle_pass.py --audit --last 40
  python build_battle_pass.py --heal [--dry-run] [--last 40]
  python check_bp_sync.py                  # то же heal, удобно для cron
Вызывается из build_public_rp_ledger после скоринга новых матчей.
"""
from __future__ import annotations

import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

# S1 ends 31.10.2026 23:59:59 Moscow — archive only.
# S2 Halloween: 04.11.2026 — 30.11.2026 (archived).
# S3 New Year: 14.12.2026 17:55 — 10.01.2027 (wipe+reopen 17:55 MSK).
MSK = timezone(timedelta(hours=3))
S1_END = datetime(2026, 10, 31, 23, 59, 59, tzinfo=MSK)
S2_START = datetime(2026, 11, 4, 0, 0, 0, tzinfo=MSK)
S2_END = datetime(2026, 11, 30, 23, 59, 59, tzinfo=MSK)
S3_START = datetime(2026, 12, 14, 17, 55, 0, tzinfo=MSK)
S3_END = datetime(2027, 1, 10, 23, 59, 59, tzinfo=MSK)

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import rp_log_parse as R  # noqa: E402

OUT = Path(
    os.environ.get("BP_OUT")
    or (ROOT / "data" / "public" / "battle-pass.json")
)
LEDGER = Path(
    os.environ.get("PUBLIC_RP_LEDGER")
    or (ROOT / "data" / "public" / "rp-ledger.json")
)
TRAIN_AUTO = Path(
    os.environ.get("BP_TRAIN_AUTO")
    or (ROOT / "data" / "kv-cache" / "data" / "training" / "_auto_matches.json")
)
TR_LOG_CACHE = Path(
    os.environ.get("TR1_LOG_CACHE") or (HERE / "_tmp_tr1_logs_cache")
)

TIERS = Path(
    os.environ.get("TIERS_JSON")
    or (ROOT / "data" / "kv-cache" / "data" / "tiers.json")
)
if not TIERS.is_file():
    TIERS = ROOT.parent / "KV" / "public" / "data" / "tiers.json"

SEASON_ID = "ny3-2026-12"
MAX_LEVEL = 25
# Targets match BP_S3_LEVELS in src/lib/battlePassSeason3.ts
LEVEL_TARGETS = {
    1: 1,
    2: 4,
    3: 4,
    4: 4,
    5: 1,
    6: 8,
    7: 8,
    8: 4,
    9: 10,
    10: 3,
    11: 25,
    12: 2,
    13: 1,
    14: 12,
    15: 2,
    16: 1,
    17: 80,
    18: 2,
    19: 1,
    20: 5,
    21: 1,
    22: 1,
    23: 1,
    24: 1,
    25: 1,
}
_DESERT_RE = re.compile(r"basrah|mutaha|tallil|fallujah|kokan|chora", re.I)
# S3 L12: winter / forest pool (product FAQ)
_WINTER_FOREST_RE = re.compile(
    r"narva|yehorivka|gorodok|mestia|black\s*coast|belaya|fool.?s?\s*road|"
    r"goose\s*bay|harju|skorpo",
    re.I,
)
_MRAP_RE = re.compile(
    r"CPV|MRAP|MATV|M-?ATV|TAPV|M1151|M1117|RG-?31|COUGAR|HUSKY|MAXXPRO|"
    r"BUSHMASTER|TIGR|CSK131|COBRA2?|KOZAK|LPPV|LUVW|PMV",
    re.I,
)

_HELI_RE = re.compile(
    r"(UH60|UH_60|MI8|MI_8|LOACH|CH146|RAVEN|MI17|MI24|KA52|AH.?64|AH.?1|"
    r"BLACKHAWK|HELI|HELICOPTER|MI28|Z10|Z19)",
    re.I,
)


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def load_alias_keys() -> dict[str, str]:
    out: dict[str, str] = {}
    if not TIERS.is_file():
        return out
    try:
        t = json.loads(TIERS.read_text(encoding="utf-8"))
    except Exception:
        return out
    for raw, canon in (t.get("aliases") or {}).items():
        ak, ck = R.nick_key(str(raw)), R.nick_key(str(canon))
        if ak and ck:
            out[ak] = ck
            out.setdefault(ck, ck)
    return out


def _psycopg_dsn(db: str) -> str:
    if not db or "://" not in db or "?" not in db:
        return db
    base, _, qs = db.partition("?")
    kept = [
        p
        for p in qs.split("&")
        if p and not p.lower().startswith("schema=")
    ]
    return f"{base}?{'&'.join(kept)}" if kept else base


def load_registered() -> dict[str, dict]:
    """nick_key (spaces stripped) -> {nick, steamId, avatarUrl, name}.

    Must use nick_key, not str.casefold(): ledger often has «One Attack»
    while the site account is «OneAttack» — both → oneattack.
    """
    out: dict[str, dict] = {}
    db = (os.environ.get("DATABASE_URL") or "").strip().strip("'").strip('"')
    if not db:
        env_path = ROOT / ".env"
        if env_path.is_file():
            for line in env_path.read_text(encoding="utf-8").splitlines():
                if line.startswith("DATABASE_URL="):
                    db = line.split("=", 1)[1].strip().strip("'").strip('"')
                    break
    if not db:
        print("BP: no DATABASE_URL — registered roster empty", flush=True)
        return out
    connect = None
    try:
        import psycopg2

        connect = psycopg2.connect
    except ImportError:
        try:
            import psycopg

            connect = psycopg.connect
        except ImportError:
            print("BP: no psycopg — registered roster empty", flush=True)
            return out
    try:
        conn = connect(_psycopg_dsn(db))
        cur = conn.cursor()
        cur.execute(
            """
            select nick, "steamId", "avatarUrl", name
            from "User"
            where "profileComplete" = true
              and nick is not null
              and length(trim(nick)) > 0
            """
        )
        for nick, steam, avatar, name in cur.fetchall():
            n = str(nick or "").strip()
            if not n:
                continue
            nk = R.nick_key(n)
            if not nk:
                continue
            out[nk] = {
                "nick": n,
                "steamId": str(steam or "") or None,
                "avatarUrl": str(avatar or "") or None,
                "name": str(name or "") or "",
            }
        cur.close()
        conn.close()
    except Exception as e:
        print(f"BP: registered load failed: {type(e).__name__}: {e}", flush=True)
    print(f"BP: registered players={len(out)}", flush=True)
    return out


def is_tank(vehicle: str, tickets: int | None, label: str = "") -> bool:
    if tickets is not None and int(tickets) >= 15:
        return True
    a = str(vehicle or "")
    if R._VEH_TANK_RE.search(a):
        return True
    return "танк" in str(label or "").lower()


def is_heli(vehicle: str) -> bool:
    return bool(_HELI_RE.search(str(vehicle or "")))


def is_mrap(vehicle: str) -> bool:
    return bool(_MRAP_RE.search(str(vehicle or "")))


def is_logi(vehicle: str, label: str = "") -> bool:
    """Сопля = logi-грузовик с припасами (не квад/лодка/техинка)."""
    a = str(vehicle or "")
    try:
        if R.vehicle_class(a) == "LOGI":
            # мини-logi / ATV не считаем «соплей»
            if re.search(r"MINSK|QUAD|RHIB|M-?GATOR|LYNX|TECHNICAL|LUVW", a, re.I):
                return False
            return True
    except Exception:
        pass
    if re.search(r"LOGI", a, re.I):
        if re.search(r"MINSK|QUAD|RHIB|M-?GATOR|LYNX|TECHNICAL|LUVW", a, re.I):
            return False
        return True
    low = str(label or "").lower()
    return "logi" in low or "сопл" in low


def classify_vehicle(vehicle: str, tickets: int | None, label: str = "") -> str:
    """light | mrap | ifv | tank | heli | other — для заданий S2."""
    a = str(vehicle or "")
    # Canon class from squad_vehicle_tickets.json (fixes Tigr→MRAP etc.)
    cls = None
    try:
        cls = R.vehicle_class(a)
    except Exception:
        cls = None
    if cls:
        if cls in ("MBT",):
            return "tank"
        if cls in ("AH", "UH"):
            return "heli"
        if cls in ("MRAP",):
            return "mrap"
        if cls in ("IFV", "APC", "MGS", "TD"):
            return "ifv"
        if cls in ("LOGI", "TRAN", "LTV", "ULTV"):
            return "light"
        # SPA / SPAA / RSV / MSV — не в заданиях S2
        return "other"
    if is_heli(a):
        return "heli"
    if is_tank(a, tickets, label):
        return "tank"
    t = None
    try:
        t = int(tickets) if tickets is not None else int(R.vehicle_tickets(a) or 0)
    except (TypeError, ValueError):
        t = int(R.vehicle_tickets(a) or 0)
    if t >= 10:
        return "ifv"
    if is_mrap(a):
        return "mrap"
    if t <= 5:
        return "light"
    return "other"


def is_desert_map(map_name: str) -> bool:
    return bool(_DESERT_RE.search(str(map_name or "")))


def is_winter_forest_map(map_name: str) -> bool:
    return bool(_WINTER_FOREST_RE.search(str(map_name or "")))


def empty_player(reg: dict) -> dict:
    """Registered site users start at L2 — L1 is registration itself."""
    return {
        "nick": reg["nick"],
        "steamId": reg.get("steamId"),
        "avatarUrl": reg.get("avatarUrl"),
        "name": reg.get("name") or "",
        "currentLevel": 2,
        "current": 0,
        "target": LEVEL_TARGETS[2],
        "streak": 0,
        "window": [],
        "finished": False,
        "updatedAt": _utc_now(),
        # L1 completed by being in the registered roster.
        "l1RegistrationDone": True,
    }


def load_state() -> dict:
    if OUT.is_file():
        try:
            data = json.loads(OUT.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception as e:
            print(f"BP: warn read {OUT}: {e}", flush=True)
    return {
        "seasonId": SEASON_ID,
        "enabled": True,
        "cutoverAfterMatchId": None,
        "scoredMatchIds": [],
        "players": {},
        "updatedAt": _utc_now(),
    }


BP_L5_PROFILE_BG = "bp-l5-gold"
BP_L10_NICK_STYLE = "bp-l10-aurum-clean"
BP_L15_PATCH = "bp-l15-keech"
BP_L15_CUSTOMIZE = "pb1-profile-customize"


def persist_l5_backgrounds(state: dict) -> None:
    """S1 «Фруктовый Сад» закрыт 31.10.2026. Награды больше не выдаются."""
    print("BP S1 frozen: skip level rewards", flush=True)


def persist_l10_nick_styles(state: dict) -> None:
    """S1 закрыт. Aurum Clean больше не выдаётся."""
    print("BP S1 frozen: skip nick style", flush=True)


def persist_l15_patches(state: dict) -> None:
    """S1 закрыт. Нашивка 15 уровня больше не выдаётся."""
    print("BP S1 frozen: skip patch", flush=True)


def _match_id_dt(mid: str) -> datetime | None:
    """Parse public match id `YYYYMMDD-HHMM-…` as MSK wall time."""
    s = str(mid or "")
    if len(s) >= 13 and s[:8].isdigit() and s[8] == "-":
        try:
            return datetime(
                int(s[0:4]),
                int(s[4:6]),
                int(s[6:8]),
                int(s[9:11]),
                int(s[11:13]),
                tzinfo=MSK,
            )
        except Exception:
            return None
    return None


def load_bp_public_view(*, with_blocks: bool) -> dict:
    """Public matches for Battle Pass. Never json.loads the multi-GB ledger."""
    try:
        import public_rp_store as STORE  # noqa: WPS433
    except Exception as e:
        print(f"BP: rp store import failed: {e}", flush=True)
        STORE = None  # type: ignore
    if STORE is not None and STORE.ready():
        slim = STORE.load_slim()
        if not with_blocks:
            return {"matches": list(slim.get("matches") or []), "players": {}}
        cut = ""
        state_cut = ""
        try:
            state_cut = str((load_state() or {}).get("cutoverAfterMatchId") or "")
        except Exception:
            state_cut = ""
        cut = state_cut
        matches = []
        for row in slim.get("matches") or []:
            if not isinstance(row, dict):
                continue
            mid = str(row.get("id") or "")
            if not mid:
                continue
            if cut and not match_after_cutover(mid, cut):
                matches.append(row)
                continue
            block = STORE.load_block(mid)
            matches.append(block or row)
        return {"matches": matches, "players": {}}
    if LEDGER.is_file() and LEDGER.stat().st_size < 80_000_000:
        try:
            data = json.loads(LEDGER.read_text(encoding="utf-8"))
            if isinstance(data, dict):
                return data
        except Exception:
            return {}
    if LEDGER.is_file():
        print(
            f"BP: refuse to load {LEDGER.stat().st_size} byte ledger; split rp-store first",
            flush=True,
        )
    return {"matches": [], "players": {}}


def cutover_before_s3(ledger: dict) -> str:
    """Last ledger match strictly before Season 3 start (14.12.2026 17:00 MSK).

    NEVER use ledger tip — that zeroes progress for already-played S3 matches.
    """
    before: list[str] = []
    for m in ledger.get("matches") or []:
        if not isinstance(m, dict):
            continue
        mid = str(m.get("id") or "")
        dt = _match_id_dt(mid)
        if dt is not None and dt < S3_START:
            before.append(mid)
    if before:
        return before[-1]
    return "0"


def archive_s2_if_needed(state: dict) -> None:
    """Freeze live hw2 JSON into battle-pass-s2.json once (never overwrite)."""
    sid = str(state.get("seasonId") or "")
    if not sid.startswith("hw2"):
        return
    dest = (ROOT / "data" / "public" / "battle-pass-s2.json").resolve()
    if dest.is_file() and dest.stat().st_size > 1000:
        print(f"BP: S2 archive already present ({dest})", flush=True)
        return
    try:
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(
            json.dumps(state, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        print(f"BP: archived S2 → {dest} ({dest.stat().st_size} bytes)", flush=True)
    except Exception as e:
        print(f"BP: S2 archive failed ({e})", flush=True)


def save_state(state: dict) -> None:
    """Atomic write. Refuse to shrink scored history unless BP_FORCE_WIPE=1.
    Archive S1/S2 are frozen: the scorer must never rewrite them.
    """
    archives = {
        (ROOT / "data" / "public" / "battle-pass-s1.json").resolve(),
        (ROOT / "data" / "public" / "battle-pass-s2.json").resolve(),
    }
    try:
        if OUT.resolve() in archives:
            print("BP: REFUSE write, season archive is frozen", flush=True)
            return
    except Exception:
        pass
    state["updatedAt"] = _utc_now()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    new_scored = len(state.get("scoredMatchIds") or [])
    force = (os.environ.get("BP_FORCE_WIPE") or "").strip() in ("1", "true", "yes")
    if OUT.is_file() and not force:
        try:
            prev = json.loads(OUT.read_text(encoding="utf-8"))
            old_scored = len((prev or {}).get("scoredMatchIds") or [])
            old_cut = str((prev or {}).get("cutoverAfterMatchId") or "")
            new_cut = str(state.get("cutoverAfterMatchId") or "")
            # Stub / wipe: progress gone, or cutover jumped forward orphaning S2.
            if old_scored > 0 and new_scored < old_scored:
                print(
                    f"BP: REFUSE wipe scored {old_scored}→{new_scored} "
                    f"(set BP_FORCE_WIPE=1 to override)",
                    flush=True,
                )
                return
            if (
                old_cut
                and new_cut
                and new_cut > old_cut
                and old_scored > 0
                and new_scored == 0
            ):
                print(
                    f"BP: REFUSE cutover advance {old_cut!r}→{new_cut!r} with empty score",
                    flush=True,
                )
                return
        except Exception as e:
            print(f"BP: save guard skip ({e})", flush=True)
    text = json.dumps(state, ensure_ascii=False, indent=2) + "\n"
    tmp = OUT.with_suffix(OUT.suffix + ".tmp")
    tmp.write_text(text, encoding="utf-8")
    tmp.replace(OUT)
    print(f"BP: wrote {OUT} ({OUT.stat().st_size} bytes)", flush=True)


def ensure_cutover(state: dict, ledger: dict) -> dict:
    """Ensure Season 3 cutover = last match before S3_START.

    Migrates hw2/pb1 → ny3 with empty players (S2 archive first).
    """
    sid = str(state.get("seasonId") or "")
    if sid.startswith("hw2") or sid.startswith("pb1") or (
        sid and sid != SEASON_ID and not sid.startswith("ny3")
    ):
        archive_s2_if_needed(state)
        print(f"BP: migrating season {sid!r} → {SEASON_ID}", flush=True)
        # save_state refuses scored shrink unless FORCE — season rollover needs it.
        os.environ["BP_FORCE_WIPE"] = "1"
        state = {
            "seasonId": SEASON_ID,
            "enabled": True,
            "cutoverAfterMatchId": None,
            "scoredMatchIds": [],
            "players": {},
            "leaderboard": [],
            "updatedAt": _utc_now(),
        }
    want = cutover_before_s3(ledger)
    cur = str(state.get("cutoverAfterMatchId") or "").strip()
    # Missing / stub → pin to S3 boundary. BP_FORCE_WIPE always re-pins cutover.
    force = (os.environ.get("BP_FORCE_WIPE") or "").strip() in ("1", "true", "yes")
    if force:
        state["cutoverAfterMatchId"] = want
        print(
            f"BP: FORCE cutoverAfterMatchId={want!r} (S3 starts {S3_START.isoformat()})",
            flush=True,
        )
    elif (
        not cur
        or cur == "0"
        or (want and cur > want and not (state.get("scoredMatchIds") or []))
    ):
        state["cutoverAfterMatchId"] = want
        print(
            f"BP: cutoverAfterMatchId={want!r} (S3 starts {S3_START.isoformat()})",
            flush=True,
        )
    state["seasonId"] = SEASON_ID
    now = datetime.now(MSK)
    state["enabled"] = S3_START <= now <= S3_END
    if now < S3_START:
        print(
            f"BP: Season 3 not started yet (now {now.isoformat()} < {S3_START.isoformat()})",
            flush=True,
        )
    elif now > S3_END:
        print(
            f"BP: Season 3 frozen (now {now.isoformat()} > {S3_END.isoformat()})",
            flush=True,
        )
    return state


def is_seed_block(block: dict) -> bool:
    """SEED / Jensen — подготовка, не матч."""
    blob = " ".join(
        str(block.get(k) or "")
        for k in ("map", "level", "layer", "id")
    )
    return bool(R.is_seed_layer(blob, ""))


def match_after_cutover(mid: str, cutover: str) -> bool:
    if not cutover:
        return False
    return str(mid) > str(cutover)


def match_in_s3_window(mid: str) -> bool:
    """True only for matches inside Season 3 scoring window (14.12.2026–10.01.2027 MSK)."""
    played_at = _match_id_dt(mid)
    if played_at is None:
        return False
    return S3_START <= played_at <= S3_END


def is_s3_scoring_frozen(now: datetime | None = None) -> bool:
    """S3 closed after 10.01.2027 23:59:59 MSK — no new credits."""
    return (now or datetime.now(MSK)) > S3_END


# Back-compat aliases used by heal/audit helpers.
match_in_s2_window = match_in_s3_window
is_s2_scoring_frozen = is_s3_scoring_frozen


def per_player_stats(block: dict, aliases: dict) -> dict[str, dict]:
    """nick -> stats for one match block (from process_match)."""
    events = block.get("events") or []
    teams = block.get("teamsByKey") or {}
    # Fallback: старые записи ledger без teamsByKey — победа из players.*.matches.won
    won_by_key = block.get("_wonByKey") or {}
    if not isinstance(won_by_key, dict):
        won_by_key = {}
    net_by_nick = block.get("netByNick") or {}
    map_name = str(block.get("map") or "")
    s1 = int(block.get("score1") or 0)
    s2 = int(block.get("score2") or 0)
    winner = block.get("winnerTeam")
    presence_by_key = block.get("presenceByKey") or {}
    # Old blocks without presence metadata: don't invent attendance.
    has_presence_meta = isinstance(block.get("presenceByKey"), dict)
    late_switch_keys = {
        str(k) for k in (block.get("teamSwitchLateKeys") or []) if k
    }
    try:
        winner_i = int(winner) if winner is not None else None
    except (TypeError, ValueError):
        winner_i = None

    nick_team: dict[str, int] = {}
    nick_key_of: dict[str, str] = {}
    for nick in net_by_nick:
        k = R.canon_key(str(nick), aliases)
        nick_key_of[str(nick)] = k
        if k in teams:
            try:
                nick_team[str(nick)] = int(teams[k])
            except (TypeError, ValueError):
                pass

    # seed all combatants
    stats: dict[str, dict] = {}

    def row(nick: str) -> dict:
        if nick not in stats:
            stats[nick] = {
                "kills": 0,
                "noks": 0,
                "revives": 0,
                "deaths": 0,
                "tk": 0,
                "vehicleKills": 0,
                "tankKills": 0,
                "heliKills": 0,
                "lightKills": 0,
                "mrapKills": 0,
                "logiKills": 0,
                "ifvKills": 0,
                "dmg": 0,
            }
        return stats[nick]

    for e in events:
        kind = e.get("kind")
        killer = str(e.get("killer") or "")
        victim = str(e.get("victim") or "")
        if kind == "die":
            if e.get("teamkill"):
                if killer:
                    row(killer)["tk"] += 1
                if victim:
                    row(victim)["deaths"] += 1
            else:
                if killer:
                    row(killer)["kills"] += 1
                if victim:
                    row(victim)["deaths"] += 1
        elif kind == "tk":
            if killer:
                row(killer)["tk"] += 1
            if victim:
                row(victim)["deaths"] += 1
        elif kind == "nok":
            if not e.get("teamkill") and killer:
                row(killer)["noks"] += 1
        elif kind == "revive":
            if killer:
                row(killer)["revives"] += 1
        elif kind == "vehicle_kill":
            if killer:
                r = row(killer)
                r["vehicleKills"] += 1
                veh = str(e.get("vehicle") or "")
                tickets = e.get("tickets")
                try:
                    tix = int(tickets) if tickets is not None else None
                except (TypeError, ValueError):
                    tix = None
                label = str(e.get("label") or "")
                cls = classify_vehicle(veh, tix, label)
                if cls == "tank":
                    r["tankKills"] += 1
                elif cls == "heli":
                    r["heliKills"] += 1
                elif cls == "mrap":
                    r["mrapKills"] += 1
                elif cls == "ifv":
                    r["ifvKills"] += 1
                elif cls == "light":
                    r["lightKills"] += 1
                if is_logi(veh, label):
                    r["logiKills"] += 1

    # MVP Killer / Medic (same rules as site pickMvps)
    pool = [
        {
            "nick": n,
            "kills": s["kills"],
            "noks": s["noks"],
            "res": s["revives"],
            "deaths": s["deaths"],
            "dmg": s["dmg"],
            "vehicleKills": s["vehicleKills"],
        }
        for n, s in stats.items()
        if s["kills"] + s["noks"] + s["revives"] + s["deaths"] + s["vehicleKills"] > 0
    ]
    mvp_killer = None
    mvp_medic = None
    if pool:
        top_k = max(p["kills"] for p in pool)
        if top_k > 0:
            tied = [p for p in pool if p["kills"] == top_k]
            tied.sort(
                key=lambda p: (
                    -p["noks"],
                    -(p["kills"] / p["deaths"] if p["deaths"] else p["kills"]),
                    p["nick"].casefold(),
                )
            )
            mvp_killer = tied[0]["nick"]
        top_r = max(p["res"] for p in pool)
        if top_r > 0:
            tied = [p for p in pool if p["res"] == top_r]
            tied.sort(key=lambda p: (-p["dmg"], p["nick"].casefold()))
            mvp_medic = tied[0]["nick"]

    def enrich(nick: str, s: dict) -> dict:
        kk = nick_key_of.get(nick) or R.canon_key(nick, aliases)
        nick_key_of[nick] = kk
        team = nick_team.get(nick)
        if team is None and kk in teams:
            try:
                team = int(teams[kk])
            except (TypeError, ValueError):
                team = None
        presence = float(presence_by_key.get(kk) or 0.0)
        if has_presence_meta:
            played_ok = presence >= float(getattr(R, "PRESENCE_MIN_RATIO", 0.80))
        else:
            # Legacy blocks (до правила 80%) — считаем как полное присутствие.
            played_ok = True
            presence = 1.0
        team_switch_late = kk in late_switch_keys
        won = None
        ticket_delta = None
        if (
            winner_i in (1, 2)
            and team in (1, 2)
            and played_ok
            and not team_switch_late
        ):
            won = team == winner_i
            if won:
                ticket_delta = (s1 - s2) if team == 1 else (s2 - s1)
            else:
                ticket_delta = (s2 - s1) if team == 1 else (s1 - s2)
        elif (
            won is None
            and played_ok
            and not team_switch_late
            and kk in won_by_key
            and won_by_key[kk] is not None
        ):
            # Ledger без teamsByKey: берём won из истории игрока.
            won = bool(won_by_key[kk])
            if winner_i in (1, 2) and s1 is not None and s2 is not None:
                # Без номера команды дельту тикетов не восстанавливаем точно.
                ticket_delta = abs(int(s1) - int(s2)) if won else -abs(int(s1) - int(s2))
        return {
            **s,
            "won": won,
            "ticketDelta": ticket_delta,
            "map": map_name,
            "mvpKiller": bool(mvp_killer and mvp_killer.casefold() == nick.casefold()),
            "mvpMedic": bool(mvp_medic and mvp_medic.casefold() == nick.casefold()),
            "playedOk": played_ok,
            "presenceRatio": round(presence, 4),
            "teamSwitchLate": team_switch_late,
        }

    out: dict[str, dict] = {}
    for nick, s in stats.items():
        out[nick] = enrich(nick, s)
    # Also include anyone in netByNick with zeros (played but no events?)
    for nick in net_by_nick:
        if nick not in out:
            out[nick] = enrich(
                nick,
                {
                    "kills": 0,
                    "noks": 0,
                    "revives": 0,
                    "deaths": 0,
                    "tk": 0,
                    "vehicleKills": 0,
                    "tankKills": 0,
                    "heliKills": 0,
                    "lightKills": 0,
                    "mrapKills": 0,
                    "logiKills": 0,
                    "ifvKills": 0,
                    "dmg": 0,
                },
            )
    return out


def advance_level(p: dict) -> None:
    lvl = int(p["currentLevel"])
    if lvl >= MAX_LEVEL:
        p["finished"] = True
        p["current"] = LEVEL_TARGETS[MAX_LEVEL]
        p["target"] = LEVEL_TARGETS[MAX_LEVEL]
        return
    nxt = lvl + 1
    p["currentLevel"] = nxt
    p["current"] = 0
    p["target"] = LEVEL_TARGETS[nxt]
    p["streak"] = 0
    p["window"] = []
    if nxt > MAX_LEVEL:
        p["currentLevel"] = MAX_LEVEL
        p["finished"] = True


def auto_complete_l1_registration(state: dict) -> int:
    """Anyone already on the registered roster closes L1 → L2.

    L1 = «пройти регистрацию на сайте». BP players are only registered users,
    so anyone still sitting on L1 advances immediately.
    """
    n = 0
    for p in (state.get("players") or {}).values():
        if not isinstance(p, dict) or p.get("finished"):
            continue
        lvl = int(p.get("currentLevel") or 1)
        if lvl != 1:
            # Already past L1 (e.g. via old «play 1 match») — still mark done.
            p["l1RegistrationDone"] = True
            continue
        p["current"] = LEVEL_TARGETS[1]
        p["target"] = LEVEL_TARGETS[1]
        p["l1RegistrationDone"] = True
        advance_level(p)
        p["updatedAt"] = _utc_now()
        n += 1
    return n


S3_L1_BD_AMOUNT = 5_000
S3_L1_REWARD_KIND = "bp_s3_l1"
S3_L1_REWARD_REF = "ny3-bd-l1"
S3_BBC_AMOUNT = 10_000
S3_BD_AMOUNT = 1_000
S3_BBC_KIND = "bp_s3_bbc"
S3_BD_KIND = "bp_s3_bd"
S3_ITEM_KIND = "bp_s3_item"
S3_LIME_STYLE = "bb-lime-mint"
S3_NY_BGS = (
    "ny2027-bg-side-trees",
    "ny2027-bg-velvet-fir",
    "ny2027-bg-frost-lanterns",
)
S3_PATCH_BY_LEVEL = {
    4: "bp-ny3-immortal-m9-midnight-toast",
    8: "bp-ny3-immortal-m4-mandarin-watch",
    12: "bp-ny3-immortal-ak74-orchard-lights",
    16: "bp-ny3-immortal-knife-north-fang",
    20: "creator-immortal-c7a2-maple-neon",
    24: "creator-immortal-qbz191-orange-volt",
}
S3_BG_LEVELS = {5, 9, 13, 17, 21}
S3_BBC_LEVELS = {2, 6, 14, 18, 22}
S3_BD_LEVELS = {3, 7, 11, 15, 19, 23}


def apply_level(p: dict, st: dict) -> bool:
    """Apply one match to current S3 level. Returns True if level completed."""
    lvl = int(p["currentLevel"])
    if p.get("finished") or lvl < 1 or lvl > MAX_LEVEL:
        return False

    kills = int(st.get("kills") or 0)
    noks = int(st.get("noks") or 0)
    revs = int(st.get("revives") or 0)
    deaths = int(st.get("deaths") or 0)
    tanks = int(st.get("tankKills") or 0)
    light = int(st.get("lightKills") or 0)
    logi = int(st.get("logiKills") or 0)
    ifv = int(st.get("ifvKills") or 0)
    won = st.get("won")
    ticket_delta = st.get("ticketDelta")
    map_name = str(st.get("map") or "")
    played_ok = bool(st.get("playedOk", True))
    winter = is_winter_forest_map(map_name)

    done = False

    if lvl == 1:
        # L1 = site registration — never from a match. Auto-complete in finalize.
        return False
    elif lvl == 2:
        tgt = LEVEL_TARGETS[2]
        p["current"] = max(int(p.get("current") or 0), min(tgt, noks))
        done = p["current"] >= tgt
    elif lvl == 3:
        tgt = LEVEL_TARGETS[3]
        p["current"] = max(int(p.get("current") or 0), min(tgt, kills))
        done = p["current"] >= tgt
    elif lvl == 4:
        tgt = LEVEL_TARGETS[4]
        p["current"] = max(int(p.get("current") or 0), min(tgt, revs))
        done = p["current"] >= tgt
    elif lvl == 5:
        # Win 1 match
        tgt = LEVEL_TARGETS[5]
        if won is True:
            p["current"] = tgt
            done = True
    elif lvl == 6:
        tgt = LEVEL_TARGETS[6]
        p["current"] = max(int(p.get("current") or 0), min(tgt, noks))
        done = p["current"] >= tgt
    elif lvl == 7:
        tgt = LEVEL_TARGETS[7]
        p["current"] = max(int(p.get("current") or 0), min(tgt, kills))
        done = p["current"] >= tgt
    elif lvl == 8:
        tgt = LEVEL_TARGETS[8]
        p["current"] = min(tgt, int(p.get("current") or 0) + light)
        done = p["current"] >= tgt
    elif lvl == 9:
        tgt = LEVEL_TARGETS[9]
        p["current"] = max(int(p.get("current") or 0), min(tgt, revs))
        done = p["current"] >= tgt
    elif lvl == 10:
        tgt = LEVEL_TARGETS[10]
        if played_ok:
            p["current"] = min(tgt, int(p.get("current") or 0) + 1)
            done = p["current"] >= tgt
    elif lvl == 11:
        tgt = LEVEL_TARGETS[11]
        p["current"] = min(tgt, int(p.get("current") or 0) + revs)
        done = p["current"] >= tgt
    elif lvl == 12:
        tgt = LEVEL_TARGETS[12]
        if winter and played_ok:
            p["current"] = min(tgt, int(p.get("current") or 0) + 1)
            done = p["current"] >= tgt
    elif lvl == 13:
        tgt = LEVEL_TARGETS[13]
        p["current"] = min(tgt, int(p.get("current") or 0) + logi)
        done = p["current"] >= tgt
    elif lvl == 14:
        tgt = LEVEL_TARGETS[14]
        p["current"] = max(int(p.get("current") or 0), min(tgt, kills))
        done = p["current"] >= tgt
    elif lvl == 15:
        # 2 logi cumulative
        tgt = LEVEL_TARGETS[15]
        p["current"] = min(tgt, int(p.get("current") or 0) + logi)
        done = p["current"] >= tgt
    elif lvl == 16:
        tgt = LEVEL_TARGETS[16]
        p["current"] = min(tgt, int(p.get("current") or 0) + ifv)
        done = p["current"] >= tgt
    elif lvl == 17:
        tgt = LEVEL_TARGETS[17]
        p["current"] = min(tgt, int(p.get("current") or 0) + kills)
        done = p["current"] >= tgt
    elif lvl == 18:
        tgt = LEVEL_TARGETS[18]
        if won is True:
            p["streak"] = int(p.get("streak") or 0) + 1
        elif won is False:
            p["streak"] = 0
        p["current"] = int(p.get("streak") or 0)
        done = p["current"] >= tgt
    elif lvl == 19:
        tgt = LEVEL_TARGETS[19]
        p["current"] = min(tgt, int(p.get("current") or 0) + tanks)
        done = p["current"] >= tgt
    elif lvl == 20:
        tgt = LEVEL_TARGETS[20]
        if played_ok:
            p["current"] = min(tgt, int(p.get("current") or 0) + 1)
            done = p["current"] >= tgt
    elif lvl == 21:
        ok = kills >= 8 and deaths <= 2
        p["current"] = 1 if ok else int(p.get("current") or 0)
        done = ok
    elif lvl == 22:
        tgt = LEVEL_TARGETS[22]
        if st.get("mvpKiller") or st.get("mvpMedic"):
            p["current"] = min(tgt, int(p.get("current") or 0) + 1)
        done = p["current"] >= tgt
    elif lvl == 23:
        # 10 kills + 5 revives + team win in same match
        ok = kills >= 10 and revs >= 5 and won is True
        p["current"] = 1 if ok else int(p.get("current") or 0)
        done = ok
    elif lvl == 24:
        ok = won is True and ticket_delta is not None and int(ticket_delta) > 120
        p["current"] = 1 if ok else int(p.get("current") or 0)
        done = ok
    elif lvl == 25:
        # 12 kills + team win in same match
        ok = kills >= 12 and won is True
        p["current"] = 1 if ok else int(p.get("current") or 0)
        done = ok

    p["target"] = LEVEL_TARGETS[lvl]
    p["updatedAt"] = _utc_now()
    return done


def apply_match_to_players(
    state: dict,
    block: dict,
    registered: dict[str, dict],
    aliases: dict,
) -> int:
    mid = str(block.get("id") or "")
    scored = set(state.get("scoredMatchIds") or [])
    if mid in scored:
        return 0
    cut = str(state.get("cutoverAfterMatchId") or "")
    if not match_after_cutover(mid, cut):
        return 0
    played_at = _match_id_dt(mid)
    if played_at is None:
        raw_pa = block.get("playedAt") or block.get("start")
        if raw_pa:
            try:
                played_at = datetime.fromisoformat(str(raw_pa).replace("Z", "+00:00"))
                if played_at.tzinfo is None:
                    played_at = played_at.replace(tzinfo=timezone.utc)
            except Exception:
                played_at = None
    if played_at is not None and played_at < S3_START:
        return 0
    if played_at is not None and played_at > S3_END:
        return 0
    if is_seed_block(block):
        print(f"BP: skip SEED {mid}", flush=True)
        return 0

    per = per_player_stats(block, aliases)
    # Index by nick_key / canon_key — NOT str.casefold().
    # «One Attack» (logs) and «OneAttack» (site) must hit the same bucket.
    per_by_key: dict[str, dict] = {}
    for n, st in per.items():
        ck = R.canon_key(str(n), aliases)
        if not ck:
            continue
        prev = per_by_key.get(ck)
        if prev is None:
            per_by_key[ck] = st
            continue
        # Keep the richer combat row if duplicates collapse.
        prev_score = sum(
            int(prev.get(k) or 0)
            for k in ("kills", "noks", "revives", "deaths", "vehicleKills")
        )
        cur_score = sum(
            int(st.get(k) or 0)
            for k in ("kills", "noks", "revives", "deaths", "vehicleKills")
        )
        if cur_score > prev_score or (
            cur_score == prev_score
            and float(st.get("presenceRatio") or 0) > float(prev.get("presenceRatio") or 0)
        ):
            per_by_key[ck] = st

    advanced = 0
    players = state.setdefault("players", {})
    # angelSteams есть только у новых блоков. Старые матчи уже в scored и сюда не попадают.
    angel_known = isinstance(block.get("angelSteams"), list)
    angel_steams = {
        str(s) for s in (block.get("angelSteams") or []) if str(s).startswith("7656")
    }
    angel_row = per_by_key.get("angel") or per_by_key.get(R.canon_key("angel", aliases))
    for nk, reg in registered.items():
        steam = str(reg.get("steamId") or "")
        plain_angel = R.nick_key(str(reg.get("nick") or "")) == "angel"
        st = per_by_key.get(nk) or per_by_key.get(
            R.canon_key(str(reg.get("nick") or ""), aliases)
        )
        sole = bool(steam) and angel_steams == {steam}
        if angel_known and sole:
            # Единственный Steam под ником angel забирает эту строку, даже если сайт-ник с хвостом.
            st = angel_row or st
        elif angel_known and (st is angel_row or (plain_angel and st is not None and angel_row is not None and st == angel_row)):
            # Чужой Steam или двое сразу — строку angel никому не пишем. Уже начисленные уровни не трогаем.
            st = None
        elif angel_known and plain_angel and st is not None:
            own_key = R.canon_key(str(reg.get("nick") or ""), aliases)
            if own_key == "angel" or nk == "angel":
                st = None
        if not st:
            continue
        key = reg.get("steamId") or reg["nick"]
        p = players.get(key) or players.get(nk)
        if not p:
            p = empty_player(reg)
        else:
            # refresh identity
            p["nick"] = reg["nick"]
            p["steamId"] = reg.get("steamId")
            p["avatarUrl"] = reg.get("avatarUrl")
            p["name"] = reg.get("name") or ""
        if p.get("finished"):
            players[key] = p
            continue
        # Canon: 1 match → at most 1 level (no cascade).
        if apply_level(p, st):
            advance_level(p)
            advanced += 1
        players[key] = p

    scored.add(mid)
    state["scoredMatchIds"] = sorted(scored)
    return advanced


def ensure_all_registered(state: dict, registered: dict[str, dict]) -> None:
    """Все зареганные на сайте есть в players (даже без прогресса)."""
    players = state.setdefault("players", {})
    by_steam = {
        str(p.get("steamId") or ""): key
        for key, p in players.items()
        if isinstance(p, dict) and p.get("steamId")
    }
    by_nick = {
        R.nick_key(str(p.get("nick") or "")): key
        for key, p in players.items()
        if isinstance(p, dict) and p.get("nick") and R.nick_key(str(p.get("nick") or ""))
    }
    for _nk, reg in registered.items():
        steam = str(reg.get("steamId") or "")
        nick = str(reg.get("nick") or "")
        key = by_steam.get(steam) or by_nick.get(R.nick_key(nick))
        if key and key in players:
            p = players[key]
            existing_steam = str(p.get("steamId") or "")
            if (
                existing_steam
                and steam
                and existing_steam != steam
                and R.nick_key(nick) == "angel"
            ):
                # Не переписывать прогресс BlackBerry Angel чужим Steam с тем же ником.
                continue
            p["nick"] = nick or p.get("nick")
            p["steamId"] = steam or p.get("steamId")
            p["avatarUrl"] = reg.get("avatarUrl") or p.get("avatarUrl")
            p["name"] = reg.get("name") or p.get("name") or ""
            continue
        new_key = steam or nick
        if not new_key:
            continue
        players[new_key] = empty_player(reg)


def reconcile_level_targets(state: dict) -> int:
    """Sync targets from LEVEL_TARGETS; advance if current already meets new threshold."""
    advanced = 0
    for p in (state.get("players") or {}).values():
        if not isinstance(p, dict) or not p.get("nick"):
            continue
        if p.get("finished"):
            p["currentLevel"] = MAX_LEVEL
            p["target"] = LEVEL_TARGETS[MAX_LEVEL]
            p["current"] = LEVEL_TARGETS[MAX_LEVEL]
            continue
        guard = 0
        while guard < 40:
            guard += 1
            lvl = int(p.get("currentLevel") or 1)
            if lvl < 1 or lvl > MAX_LEVEL:
                break
            tgt = int(LEVEL_TARGETS.get(lvl, 1))
            p["target"] = tgt
            cur = int(p.get("current") or 0)
            if cur >= tgt and lvl < MAX_LEVEL:
                advance_level(p)
                advanced += 1
                continue
            if cur > tgt:
                p["current"] = tgt
            break
    return advanced


def leaderboard_rows(state: dict) -> list[dict]:
    rows = []
    for p in (state.get("players") or {}).values():
        if not isinstance(p, dict):
            continue
        if not p.get("nick"):
            continue
        lvl = int(p.get("currentLevel") or 1)
        finished = bool(p.get("finished"))
        tgt = int(LEVEL_TARGETS.get(MAX_LEVEL if finished else lvl, 1))
        cur = int(p.get("current") or 0)
        if not finished:
            cur = min(cur, tgt)
        # sort key: finished first as MAX+1, else level + fraction
        score = (MAX_LEVEL + 1) if finished else lvl + (cur / max(1, tgt)) * 0.99
        rows.append(
            {
                "nick": p.get("nick"),
                "steamId": p.get("steamId"),
                "avatarUrl": p.get("avatarUrl"),
                "currentLevel": MAX_LEVEL if finished else lvl,
                "current": tgt if finished else cur,
                "target": tgt,
                "finished": finished,
                "_sort": score,
            }
        )
    rows.sort(key=lambda r: (-r["_sort"], str(r["nick"] or "").casefold()))
    for r in rows:
        r.pop("_sort", None)
    # Season 2 UI = Топ-50 (5 страниц × 10). Раньше [:10] → стр. 2–5 пустые.
    return rows[:50]


def _player_progress_score(p: dict) -> float:
    if p.get("finished"):
        return float(MAX_LEVEL + 1)
    lvl = int(p.get("currentLevel") or 1)
    tgt = max(1, int(p.get("target") or LEVEL_TARGETS.get(lvl, 1)))
    cur = min(int(p.get("current") or 0), tgt)
    return lvl + (cur / tgt) * 0.99


def closest_to_l20(state: dict) -> dict | None:
    best = None
    best_score = -1.0
    best_nick = ""
    for p in (state.get("players") or {}).values():
        if not isinstance(p, dict) or not p.get("nick"):
            continue
        score = _player_progress_score(p)
        nick = str(p.get("nick") or "")
        if score > best_score or (
            score == best_score and nick.casefold() < best_nick.casefold()
        ):
            best = p
            best_score = score
            best_nick = nick
    return best


def maybe_award_l20_closest(state: dict, now: datetime | None = None) -> bool:
    """
    After S1 end: if nobody finished L20, grant finale medal to closest player.
    Idempotent via state['l20Finale']. Only for archived S1 seasonId.
    Returns True if state changed.
    """
    sid = str(state.get("seasonId") or "")
    if not sid.startswith("pb1"):
        return False
    now = now or datetime.now(MSK)
    if now < S1_END:
        return False
    if isinstance(state.get("l20Finale"), dict) and state["l20Finale"].get("mode"):
        return False

    players = state.get("players") or {}
    finishers = [
        p
        for p in players.values()
        if isinstance(p, dict) and p.get("nick") and p.get("finished")
    ]
    awarded_at = _utc_now()

    if finishers:
        names = [str(p.get("nick")) for p in finishers]
        state["l20Finale"] = {
            "mode": "completed",
            "awardedAt": awarded_at,
            "nick": names[0],
            "note": f"20 уровень взят: {', '.join(names)}",
        }
        print(f"BP L20 finale: completed by {names}", flush=True)
        return True

    lead = closest_to_l20(state)
    if not lead:
        state["l20Finale"] = {
            "mode": "closest",
            "awardedAt": awarded_at,
            "note": "Сезон закрыт без участников у финиша",
        }
        print("BP L20 finale: no players", flush=True)
        return True

    at_lvl = int(lead.get("currentLevel") or 1)
    at_cur = int(lead.get("current") or 0)
    at_tgt = int(lead.get("target") or LEVEL_TARGETS.get(at_lvl, 1))
    lead["finished"] = True
    lead["finishedReason"] = "closest-at-season-end"
    lead["currentLevel"] = 20
    lead["current"] = LEVEL_TARGETS[20]
    lead["target"] = LEVEL_TARGETS[20]
    nick = str(lead.get("nick") or "")
    state["l20Finale"] = {
        "mode": "closest",
        "awardedAt": awarded_at,
        "nick": nick,
        "steamId": lead.get("steamId"),
        "atLevel": at_lvl,
        "current": at_cur,
        "target": at_tgt,
        "note": (
            f"Никто не достиг 20 ур. к 31.10 23:59 — «Клубничный Импульс» у {nick} "
            f"(ближайший к финишу, был ур. {at_lvl})"
        ),
    }
    print(
        f"BP L20 finale: closest award → {nick} (was L{at_lvl} {at_cur}/{at_tgt})",
        flush=True,
    )
    return True


def persist_s2_rewards(state: dict) -> None:
    """Halloween S2 unlocks: L5 knife · L10 bg · L15 nick · L20 gun · L25 medal (shelf via BP state).

    Не возвращаем награду, если игрок уже продал её в маркет (BbCoinTx *_sell).
    Иначе «Жнец сада» и др. появляются снова после каждого rebuild BP.
    """
    grants = [
        (5, "unlockedNickPatches", "hw2-knife-hook", "patch_sell"),
        (10, "unlockedProfileBgs", "hw2-night-harvest", "bg_sell"),
        (15, "unlockedNickStyles", "hw2-violet-gothic", "font_sell"),
        (20, "unlockedNickPatches", "hw2-ak-pumpkin", "patch_sell"),
    ]
    db = (os.environ.get("DATABASE_URL") or "").strip().strip("'").strip('"')
    if not db:
        env_path = ROOT / ".env"
        if env_path.is_file():
            for line in env_path.read_text(encoding="utf-8").splitlines():
                if line.startswith("DATABASE_URL="):
                    db = line.split("=", 1)[1].strip().strip("'").strip('"')
                    break
    if not db:
        print("BP S2: no DATABASE_URL — skip rewards", flush=True)
        return
    connect = None
    try:
        import psycopg2

        connect = psycopg2.connect
    except ImportError:
        try:
            import psycopg

            connect = psycopg.connect
        except ImportError:
            print("BP S2: no psycopg — skip rewards", flush=True)
            return
    try:
        conn = connect(_psycopg_dsn(db))
        cur = conn.cursor()
        for min_lvl, col, token, sell_kind in grants:
            nicks: list[str] = []
            steams: list[str] = []
            for p in (state.get("players") or {}).values():
                if not isinstance(p, dict):
                    continue
                lvl = MAX_LEVEL if p.get("finished") else int(p.get("currentLevel") or 1)
                if lvl < min_lvl:
                    continue
                nick = str(p.get("nick") or "").strip()
                steam = str(p.get("steamId") or "").strip()
                if nick:
                    nicks.append(nick.casefold())
                if steam:
                    steams.append(steam)
            if not nicks and not steams:
                continue
            cur.execute(
                f"""
                update "User"
                set "{col}" = array_append(
                  coalesce("{col}", '{{}}'),
                  %s
                )
                where not (%s = any(coalesce("{col}", '{{}}')))
                  and (
                    lower(nick) = any(%s)
                    or "steamId" = any(%s)
                  )
                  and not exists (
                    select 1 from "BbCoinTx" t
                    where t."userId" = "User".id
                      and t.kind = %s
                      and t.note ilike '%%' || %s || '%%'
                  )
                """,
                (token, token, nicks or [""], steams or [""], sell_kind, token),
            )
            print(
                f"BP S2: granted {token} (L{min_lvl}+) to {cur.rowcount} accounts",
                flush=True,
            )
        conn.commit()
        cur.close()
        conn.close()
    except Exception as exc:
        print(f"BP S2 rewards skip ({exc})", flush=True)


def persist_s3_l1_bd(state: dict) -> None:
    """Grant 5 000 B$ once for completing L1 (registration). Idempotent via kind+ref."""
    db = (os.environ.get("DATABASE_URL") or "").strip().strip("'").strip('"')
    if not db:
        env_path = ROOT / ".env"
        if env_path.is_file():
            for line in env_path.read_text(encoding="utf-8").splitlines():
                if line.startswith("DATABASE_URL="):
                    db = line.split("=", 1)[1].strip().strip("'").strip('"')
                    break
    if not db:
        print("BP S3 L1: no DATABASE_URL — skip BD grant", flush=True)
        return
    connect = None
    try:
        import psycopg2

        connect = psycopg2.connect
    except ImportError:
        try:
            import psycopg

            connect = psycopg.connect
        except ImportError:
            print("BP S3 L1: no psycopg — skip BD grant", flush=True)
            return

    steams: list[str] = []
    nicks: list[str] = []
    for p in (state.get("players") or {}).values():
        if not isinstance(p, dict):
            continue
        lvl = MAX_LEVEL if p.get("finished") else int(p.get("currentLevel") or 1)
        # L1 done ⇒ currentLevel ≥ 2 (or finished).
        if lvl < 2 and not p.get("l1RegistrationDone"):
            continue
        steam = str(p.get("steamId") or "").strip()
        nick = str(p.get("nick") or "").strip()
        if steam:
            steams.append(steam)
        elif nick:
            nicks.append(nick.casefold())
    if not steams and not nicks:
        print("BP S3 L1: nobody eligible for BD grant", flush=True)
        return

    try:
        conn = connect(_psycopg_dsn(db))
        cur = conn.cursor()
        conds = []
        params: list = []
        if steams:
            conds.append('"steamId" = ANY(%s)')
            params.append(steams)
        if nicks:
            conds.append("lower(nick) = ANY(%s)")
            params.append(nicks)
        if not conds:
            print("BP S3 L1: nobody eligible for BD grant", flush=True)
            cur.close()
            conn.close()
            return
        params.extend([S3_L1_REWARD_KIND, S3_L1_REWARD_REF])
        cur.execute(
            f"""
            SELECT id, coalesce("blueberryBalance", 0) AS bal
            FROM "User"
            WHERE "profileComplete" = true
              AND ({" OR ".join(conds)})
              AND NOT EXISTS (
                SELECT 1 FROM "PersonalBdTx" t
                WHERE t."userId" = "User".id
                  AND t.kind = %s
                  AND t.ref = %s
              )
            """,
            params,
        )
        rows = cur.fetchall()
        granted = 0
        for row in rows:
            if isinstance(row, dict):
                uid, bal = row["id"], int(row["bal"] or 0)
            else:
                uid, bal = row[0], int(row[1] or 0)
            next_bal = bal + S3_L1_BD_AMOUNT
            cur.execute(
                """
                UPDATE "User"
                SET "blueberryBalance" = %s
                WHERE id = %s
                """,
                (next_bal, uid),
            )
            cur.execute(
                """
                INSERT INTO "PersonalBdTx"(
                  id, "userId", delta, "balanceAfter", kind, ref, note, "createdAt"
                )
                VALUES (
                  md5(random()::text || clock_timestamp()::text),
                  %s, %s, %s, %s, %s, %s, NOW()
                )
                ON CONFLICT ("userId", kind, ref) DO NOTHING
                """,
                (
                    uid,
                    S3_L1_BD_AMOUNT,
                    next_bal,
                    S3_L1_REWARD_KIND,
                    S3_L1_REWARD_REF,
                    f"BP S3 · ур.1 · регистрация · +{S3_L1_BD_AMOUNT} B$",
                ),
            )
            if cur.rowcount:
                granted += 1
        conn.commit()
        cur.close()
        conn.close()
        print(
            f"BP S3 L1: granted {S3_L1_BD_AMOUNT} B$ to {granted} accounts "
            f"(eligible scanned {len(rows)})",
            flush=True,
        )
    except Exception as exc:
        print(f"BP S3 L1 rewards skip ({exc})", flush=True)


def _s3_completed_level(p: dict) -> int:
    """Уровень закрыт, когда игрок уже на следующем. Награда текущего уровня ещё не его."""
    if p.get("finished"):
        return MAX_LEVEL
    try:
        lvl = int(p.get("currentLevel") or 1)
    except (TypeError, ValueError):
        lvl = 1
    return max(0, lvl - 1)


def _s3_pick_bg(user_id: str, level: int, owned: set[str]) -> str:
    pool = [bg for bg in S3_NY_BGS if bg not in owned] or list(S3_NY_BGS)
    h = 2166136261
    for ch in f"{user_id}:{level}":
        h ^= ord(ch)
        h = (h * 16777619) & 0xFFFFFFFF
    return pool[h % len(pool)]


def _bp_db_connect():
    db = (os.environ.get("DATABASE_URL") or "").strip().strip("'").strip('"')
    if not db:
        env_path = ROOT / ".env"
        if env_path.is_file():
            for line in env_path.read_text(encoding="utf-8").splitlines():
                if line.startswith("DATABASE_URL="):
                    db = line.split("=", 1)[1].strip().strip("'").strip('"')
                    break
    if not db:
        return None
    connect = None
    try:
        import psycopg2

        connect = psycopg2.connect
    except ImportError:
        try:
            import psycopg

            connect = psycopg.connect
        except ImportError:
            return None
    return connect(_psycopg_dsn(db))


def _s3_credit_bbc(cur, uid: str, level: int) -> bool:
    cur.execute(
        'SELECT coalesce("bbCoins", 0) FROM "User" WHERE id = %s FOR UPDATE',
        (uid,),
    )
    row = cur.fetchone()
    if not row:
        return False
    bal = int(row[0] or 0)
    ref = f"ny3-bbc-l{level}"
    cur.execute(
        """
        INSERT INTO "BbCoinTx"(
          id, "userId", delta, "balanceAfter", kind, ref, note, "createdAt"
        )
        VALUES (
          md5(random()::text || clock_timestamp()::text),
          %s, %s, %s, %s, %s, %s, NOW()
        )
        ON CONFLICT ("userId", kind, ref) DO NOTHING
        """,
        (
            uid,
            S3_BBC_AMOUNT,
            bal + S3_BBC_AMOUNT,
            S3_BBC_KIND,
            ref,
            f"BP S3 · ур.{level} · +{S3_BBC_AMOUNT} BBC",
        ),
    )
    if not cur.rowcount:
        return False
    cur.execute(
        'UPDATE "User" SET "bbCoins" = coalesce("bbCoins", 0) + %s WHERE id = %s',
        (S3_BBC_AMOUNT, uid),
    )
    return True


def _s3_credit_bd(cur, uid: str, level: int) -> bool:
    cur.execute(
        'SELECT coalesce("blueberryBalance", 0) FROM "User" WHERE id = %s FOR UPDATE',
        (uid,),
    )
    row = cur.fetchone()
    if not row:
        return False
    bal = int(row[0] or 0)
    ref = f"ny3-bd-l{level}"
    cur.execute(
        """
        INSERT INTO "PersonalBdTx"(
          id, "userId", delta, "balanceAfter", kind, ref, note, "createdAt"
        )
        VALUES (
          md5(random()::text || clock_timestamp()::text),
          %s, %s, %s, %s, %s, %s, NOW()
        )
        ON CONFLICT ("userId", kind, ref) DO NOTHING
        """,
        (
            uid,
            S3_BD_AMOUNT,
            bal + S3_BD_AMOUNT,
            S3_BD_KIND,
            ref,
            f"BP S3 · ур.{level} · +{S3_BD_AMOUNT} B$",
        ),
    )
    if not cur.rowcount:
        return False
    cur.execute(
        '''
        UPDATE "User"
        SET "blueberryBalance" = coalesce("blueberryBalance", 0) + %s
        WHERE id = %s
        ''',
        (S3_BD_AMOUNT, uid),
    )
    return True


def _s3_mark_item(cur, uid: str, ref: str, note: str) -> bool:
    cur.execute(
        'SELECT coalesce("bbCoins", 0) FROM "User" WHERE id = %s FOR UPDATE',
        (uid,),
    )
    row = cur.fetchone()
    if not row:
        return False
    bal = int(row[0] or 0)
    cur.execute(
        """
        INSERT INTO "BbCoinTx"(
          id, "userId", delta, "balanceAfter", kind, ref, note, "createdAt"
        )
        VALUES (
          md5(random()::text || clock_timestamp()::text),
          %s, 0, %s, %s, %s, %s, NOW()
        )
        ON CONFLICT ("userId", kind, ref) DO NOTHING
        """,
        (uid, bal, S3_ITEM_KIND, ref, note),
    )
    return bool(cur.rowcount)


def _s3_add_patch(cur, uid: str, patch_id: str) -> None:
    cur.execute(
        """
        INSERT INTO "NickPatchStock"(
          id, "userId", "patchId", qty, "updatedAt", "createdAt"
        )
        VALUES (
          md5(random()::text || clock_timestamp()::text),
          %s, %s, 1, NOW(), NOW()
        )
        ON CONFLICT ("userId", "patchId")
        DO UPDATE SET qty = "NickPatchStock".qty + 1, "updatedAt" = NOW()
        """,
        (uid, patch_id),
    )
    cur.execute(
        """
        UPDATE "User"
        SET "unlockedNickPatches" = array_append(
          coalesce("unlockedNickPatches", '{}'),
          %s
        )
        WHERE id = %s
          AND NOT (%s = ANY(coalesce("unlockedNickPatches", '{}')))
        """,
        (patch_id, uid, patch_id),
    )


def _s3_add_bg(cur, uid: str, bg_id: str) -> None:
    cur.execute(
        """
        INSERT INTO "ProfileBgStock"(
          id, "userId", "bgId", qty, "updatedAt", "createdAt"
        )
        VALUES (
          md5(random()::text || clock_timestamp()::text),
          %s, %s, 1, NOW(), NOW()
        )
        ON CONFLICT ("userId", "bgId")
        DO UPDATE SET qty = "ProfileBgStock".qty + 1, "updatedAt" = NOW()
        """,
        (uid, bg_id),
    )
    cur.execute(
        """
        UPDATE "User"
        SET "unlockedProfileBgs" = array_append(
          coalesce("unlockedProfileBgs", '{}'),
          %s
        )
        WHERE id = %s
          AND NOT (%s = ANY(coalesce("unlockedProfileBgs", '{}')))
        """,
        (bg_id, uid, bg_id),
    )


def _s3_add_style(cur, uid: str, style_id: str) -> None:
    cur.execute(
        """
        INSERT INTO "NickStyleStock"(
          id, "userId", "styleId", qty, "updatedAt", "createdAt"
        )
        VALUES (
          md5(random()::text || clock_timestamp()::text),
          %s, %s, 1, NOW(), NOW()
        )
        ON CONFLICT ("userId", "styleId")
        DO UPDATE SET qty = "NickStyleStock".qty + 1, "updatedAt" = NOW()
        """,
        (uid, style_id),
    )
    cur.execute(
        """
        UPDATE "User"
        SET "unlockedNickStyles" = array_append(
          coalesce("unlockedNickStyles", '{}'),
          %s
        )
        WHERE id = %s
          AND NOT (%s = ANY(coalesce("unlockedNickStyles", '{}')))
        """,
        (style_id, uid, style_id),
    )


def persist_s3_rewards(state: dict) -> None:
    """Выдать награды S3 за каждый уже закрытый уровень. Повторный прогон не дублирует."""
    persist_s3_l1_bd(state)
    try:
        conn = _bp_db_connect()
    except Exception as exc:
        print(f"BP S3 rewards skip ({exc})", flush=True)
        return
    if conn is None:
        print("BP S3: no DATABASE_URL/psycopg — skip level rewards", flush=True)
        return

    granted = {"bbc": 0, "bd": 0, "patch": 0, "bg": 0, "nick": 0}
    skipped_account = 0
    try:
        cur = conn.cursor()
        cur.execute(
            '''
            SELECT id, "steamId", nick
            FROM "User"
            WHERE "profileComplete" = true
            '''
        )
        by_steam: dict[str, str] = {}
        by_nick: dict[str, str] = {}
        for uid, steam, nick in cur.fetchall():
            if steam:
                by_steam[str(steam)] = uid
            if nick:
                by_nick[str(nick).casefold()] = uid

        cur.execute(
            'SELECT "userId", "bgId" FROM "ProfileBgStock" WHERE qty > 0'
        )
        owned_bg: dict[str, set[str]] = {}
        for uid, bg_id in cur.fetchall():
            owned_bg.setdefault(uid, set()).add(str(bg_id))

        for p in (state.get("players") or {}).values():
            if not isinstance(p, dict):
                continue
            done = _s3_completed_level(p)
            if done < 2:
                continue
            steam = str(p.get("steamId") or "").strip()
            nick = str(p.get("nick") or "").strip()
            uid = by_steam.get(steam) if steam else None
            if not uid and nick:
                uid = by_nick.get(nick.casefold())
            if not uid:
                skipped_account += 1
                continue
            owned = owned_bg.setdefault(uid, set())
            try:
                for level in range(2, done + 1):
                    if level in S3_BBC_LEVELS:
                        if _s3_credit_bbc(cur, uid, level):
                            granted["bbc"] += 1
                    elif level in S3_BD_LEVELS:
                        if _s3_credit_bd(cur, uid, level):
                            granted["bd"] += 1
                    elif level in S3_PATCH_BY_LEVEL:
                        patch_id = S3_PATCH_BY_LEVEL[level]
                        if _s3_mark_item(
                            cur,
                            uid,
                            f"l{level}",
                            f"BP S3 · ур.{level} · нашивка {patch_id}",
                        ):
                            _s3_add_patch(cur, uid, patch_id)
                            granted["patch"] += 1
                    elif level in S3_BG_LEVELS:
                        if _s3_mark_item(
                            cur,
                            uid,
                            f"l{level}",
                            f"BP S3 · ур.{level} · фон",
                        ):
                            bg_id = _s3_pick_bg(uid, level, owned)
                            _s3_add_bg(cur, uid, bg_id)
                            owned.add(bg_id)
                            cur.execute(
                                '''
                                UPDATE "BbCoinTx"
                                SET note = %s
                                WHERE "userId" = %s AND kind = %s AND ref = %s
                                ''',
                                (
                                    f"BP S3 · ур.{level} · фон {bg_id}",
                                    uid,
                                    S3_ITEM_KIND,
                                    f"l{level}",
                                ),
                            )
                            granted["bg"] += 1
                    elif level == 10:
                        if _s3_mark_item(
                            cur,
                            uid,
                            "l10",
                            f"BP S3 · ур.10 · стиль {S3_LIME_STYLE}",
                        ):
                            _s3_add_style(cur, uid, S3_LIME_STYLE)
                            granted["nick"] += 1
                conn.commit()
            except Exception as exc:
                conn.rollback()
                print(
                    f"BP S3 rewards skip {nick or steam}: {exc}",
                    flush=True,
                )
        cur.close()
        conn.close()
        print(
            "BP S3: granted "
            f"bbc={granted['bbc']} bd={granted['bd']} "
            f"patch={granted['patch']} bg={granted['bg']} nick={granted['nick']} "
            f"no_account={skipped_account}",
            flush=True,
        )
    except Exception as exc:
        try:
            conn.rollback()
            conn.close()
        except Exception:
            pass
        print(f"BP S3 rewards skip ({exc})", flush=True)


def persist_season_rewards(state: dict) -> None:
    sid = str(state.get("seasonId") or SEASON_ID)
    if sid.startswith("hw2"):
        persist_s2_rewards(state)
        return
    if sid.startswith("ny3"):
        persist_s3_rewards(state)
        return
    print(f"BP: skip rewards for season {sid!r}", flush=True)


def finalize(state: dict, registered: dict[str, dict] | None = None) -> dict:
    if registered is not None:
        ensure_all_registered(state, registered)
    l1 = auto_complete_l1_registration(state)
    if l1:
        print(f"BP: auto-completed L1 registration for {l1} players", flush=True)
    n = reconcile_level_targets(state)
    if n:
        print(f"BP: reconciled targets, advanced={n}", flush=True)
    state["leaderboard"] = leaderboard_rows(state)
    now = datetime.now(MSK)
    state["enabled"] = S3_START <= now <= S3_END
    state["seasonId"] = SEASON_ID
    return state


def apply_blocks(blocks: list[dict], aliases: dict | None = None) -> dict:
    aliases = aliases if aliases is not None else load_alias_keys()
    ledger = load_bp_public_view(with_blocks=False)
    state = ensure_cutover(load_state(), ledger)
    registered = load_registered()
    total_adv = 0
    for b in blocks:
        if not isinstance(b, dict):
            continue
        total_adv += apply_match_to_players(state, b, registered, aliases)
    state = finalize(state, registered)
    save_state(state)
    persist_season_rewards(state)
    print(
        f"BP: blocks={len(blocks)} advanced_levels={total_adv} "
        f"players={len(state.get('players') or {})} "
        f"leaderboard={len(state.get('leaderboard') or [])}",
        flush=True,
    )
    return state


def sync_cutover_only() -> dict:
    ledger = load_bp_public_view(with_blocks=False)
    state = ensure_cutover(load_state(), ledger)
    registered = load_registered()
    aliases = load_alias_keys()
    try:
        apply_train_blocks(state, registered, aliases)
    except Exception as e:
        print(f"BP: train feed skipped: {type(e).__name__}: {e}", flush=True)
    state = finalize(state, registered)
    save_state(state)
    persist_season_rewards(state)
    return state


def _parse_iso_dt(raw: object) -> datetime | None:
    if raw is None:
        return None
    try:
        dt = datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
    except Exception:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def _train_bp_match_id(row: dict) -> str:
    """Stable BP id for a TR auto-match (sortable, unique vs public)."""
    start = _parse_iso_dt(row.get("start"))
    sk = str(row.get("serverKey") or "TR1").strip().upper() or "TR1"
    slug = re.sub(r"[^a-z0-9]+", "-", str(row.get("id") or "match").lower()).strip("-")
    if start is None:
        return f"tr-{sk.lower()}-{slug}"[:80]
    local = start.astimezone(MSK)
    return f"{local.strftime('%Y%m%d-%H%M')}-{slug}-{sk.lower()}"[:80]


def _train_result_from_log(log_path: Path, start: datetime) -> dict:
    """Winner and faction map live in the match result lines, not in auto-match rows."""
    try:
        found = R.discover_matches([log_path], min_sec=180)
    except Exception as e:
        print(f"BP: train discover failed {log_path.name}: {type(e).__name__}: {e}", flush=True)
        return {}
    best = None
    best_delta = None
    for item in found:
        st = item.get("start")
        if not isinstance(st, datetime):
            continue
        if st.tzinfo is None:
            st = st.replace(tzinfo=timezone.utc)
        delta = abs((st - start).total_seconds())
        if delta <= 180 and (best_delta is None or delta < best_delta):
            best = item
            best_delta = delta
    return best or {}


def _slice_train_log(log_path: Path, start: datetime, end: datetime, mid: str) -> Path:
    """Parse only the match window. A pinned night log can be several GB."""
    try:
        size = log_path.stat().st_size
    except OSError:
        return log_path
    if size <= 40_000_000:
        return log_path
    dest_dir = HERE / "_tmp_bp_train_slices"
    dest_dir.mkdir(parents=True, exist_ok=True)
    safe = re.sub(r"[^a-zA-Z0-9._-]+", "-", mid)[:80] or "match"
    dest = dest_dir / f"{safe}.log"
    if dest.is_file() and dest.stat().st_size > 0 and dest.stat().st_mtime >= log_path.stat().st_mtime:
        return dest
    t0 = start - timedelta(minutes=2)
    t1 = end + timedelta(minutes=2)
    if t0.tzinfo is None:
        t0 = t0.replace(tzinfo=timezone.utc)
    if t1.tzinfo is None:
        t1 = t1.replace(tzinfo=timezone.utc)
    n = 0
    tmp = dest.with_suffix(".log.tmp")
    try:
        with log_path.open("r", encoding="utf-8", errors="replace") as inf, tmp.open(
            "w", encoding="utf-8"
        ) as out:
            for line in inf:
                if len(line) < 22 or line[0] != "[":
                    continue
                stamp = line[1:20]
                try:
                    ts = R.parse_ts(stamp)
                except Exception:
                    continue
                if ts.tzinfo is None:
                    ts = ts.replace(tzinfo=timezone.utc)
                if ts < t0:
                    continue
                if ts > t1:
                    if n > 50:
                        break
                    continue
                out.write(line)
                n += 1
        if n:
            os.replace(tmp, dest)
            print(f"BP: sliced train log {log_path.name} → {dest.name} lines={n}", flush=True)
            return dest
        tmp.unlink(missing_ok=True)
    except Exception as e:
        print(f"BP: train slice failed {mid}: {type(e).__name__}: {e}", flush=True)
        tmp.unlink(missing_ok=True)
    return log_path


def _resolve_train_log(row: dict) -> Path | None:
    raw = str(row.get("logPath") or "").strip()
    if raw:
        p = Path(raw)
        if p.is_file():
            return p
    name = str(row.get("log") or "").strip()
    if not name:
        return None
    for base in (
        TR_LOG_CACHE,
        HERE / "_tmp_tr1_logs_cache",
        HERE / "_tmp_tr2_logs_cache",
        HERE / "_tmp_tr3_logs_cache",
        HERE / "_tmp_tr4_logs_cache",
        HERE / "_tmp_tr5_logs_cache",
        ROOT / "data" / "kv-cache" / "data" / "training" / "logs",
    ):
        cand = base / name
        if cand.is_file():
            return cand
    # fleet cache: TR*-dated files live together
    if TR_LOG_CACHE.is_dir():
        hits = list(TR_LOG_CACHE.glob(name))
        if hits:
            return hits[0]
    return None


def collect_train_bp_blocks(
    aliases: dict | None = None,
    *,
    scored: set[str] | None = None,
) -> list[dict]:
    """Build BP match blocks from TR1–TR5 auto-matches inside the S3 window."""
    aliases = aliases if aliases is not None else load_alias_keys()
    if not TRAIN_AUTO.is_file():
        print(f"BP: no train auto at {TRAIN_AUTO}", flush=True)
        return []
    try:
        rows = json.loads(TRAIN_AUTO.read_text(encoding="utf-8"))
    except Exception as e:
        print(f"BP: train auto read failed: {e}", flush=True)
        return []
    if not isinstance(rows, list):
        return []

    import build_public_rp_ledger as PUB  # noqa: WPS433

    steam_to_nick: dict[str, str] = {}
    rp: dict[str, float] = {}
    disp: dict[str, str] = {}
    log_index_cache: dict[str, dict] = {}
    out: list[dict] = []
    scored = scored or set()

    for row in rows:
        if not isinstance(row, dict) or row.get("skip"):
            continue
        start = _parse_iso_dt(row.get("start"))
        end = _parse_iso_dt(row.get("end"))
        if start is None or end is None:
            continue
        if start < S3_START or start > S3_END:
            continue
        layer = str(row.get("map") or row.get("layer") or "")
        if R.is_seed_layer(layer, ""):
            continue
        mid = _train_bp_match_id(row)
        if mid in scored:
            continue
        log_path = _resolve_train_log(row)
        if log_path is None:
            print(f"BP: train skip {mid} — log missing ({row.get('log')})", flush=True)
            continue
        sk = str(row.get("serverKey") or "TR1").strip().upper() or "TR1"
        sliced = _slice_train_log(log_path, start, end, mid)
        meta = _train_result_from_log(sliced, start)
        if not (meta.get("factionToTeam") or {}):
            meta = _train_result_from_log(log_path, start) or meta
        winner = meta.get("winnerTeam")
        if winner is None:
            winner = row.get("winnerTeam")
        m = {
            "id": mid,
            "map": layer,
            "date": (start.astimezone(MSK)).strftime("%Y-%m-%d"),
            # Keep tz-aware — process_match compares with aware log stamps.
            "start": start,
            "end": end,
            "log": sliced.name,
            "logPath": sliced,
            "serverKey": sk,
            "score1": meta.get("score1") if meta.get("score1") is not None else row.get("score1"),
            "score2": meta.get("score2") if meta.get("score2") is not None else row.get("score2"),
            "winnerTeam": winner,
            "factionToTeam": meta.get("factionToTeam") or row.get("factionToTeam") or {},
        }
        try:
            block = PUB.process_match(
                m, steam_to_nick, aliases, rp, disp, log_index_cache
            )
        except Exception as e:
            print(f"BP: train parse fail {mid}: {type(e).__name__}: {e}", flush=True)
            continue
        if not block:
            continue
        # Don't let process_match relabel TR as PB1/PB2.
        block["id"] = mid
        block["serverKey"] = sk
        block["server"] = sk
        block["playedAt"] = start.isoformat()
        block["start"] = start.isoformat()
        out.append(block)

    out.sort(key=lambda b: str(b.get("id") or ""))
    print(f"BP: train blocks ready={len(out)}", flush=True)
    return out


def apply_train_blocks(
    state: dict,
    registered: dict[str, dict],
    aliases: dict,
) -> int:
    """Append unscored TR matches into an existing BP state."""
    scored = set(str(x) for x in (state.get("scoredMatchIds") or []))
    blocks = collect_train_bp_blocks(aliases, scored=scored)
    advanced = 0
    for b in blocks:
        advanced += apply_match_to_players(state, b, registered, aliases)
    if blocks:
        print(
            f"BP: train applied blocks={len(blocks)} advanced={advanced}",
            flush=True,
        )
    return advanced


def rebuild_from_ledger() -> dict:
    """Full BP replay from public rp-ledger + TR auto-matches after cutover.

    Use after nick-key matching fixes so already-scored matches are re-applied
    without double-counting (progress is reset first).
    """
    ledger = load_bp_public_view(with_blocks=True)
    state = ensure_cutover(load_state(), ledger)
    cut = str(state.get("cutoverAfterMatchId") or "")
    registered = load_registered()
    aliases = load_alias_keys()

    players: dict[str, dict] = {}
    for _nk, reg in registered.items():
        key = reg.get("steamId") or reg["nick"]
        players[str(key)] = empty_player(reg)
    state["players"] = players
    state["scoredMatchIds"] = []

    won_idx = _won_by_key_index(ledger)
    blocks = [
        _attach_won_fallback(m, won_idx)
        for m in (ledger.get("matches") or [])
        if isinstance(m, dict)
        and match_after_cutover(str(m.get("id") or ""), cut)
    ]
    blocks.sort(key=lambda m: str(m.get("id") or ""))
    total_adv = 0
    for b in blocks:
        total_adv += apply_match_to_players(state, b, registered, aliases)
    total_adv += apply_train_blocks(state, registered, aliases)
    state = finalize(state, registered)
    save_state(state)
    persist_season_rewards(state)
    print(
        f"BP: rebuild_from_ledger matches={len(blocks)} advanced_levels={total_adv} "
        f"players={len(state.get('players') or {})} "
        f"scored={len(state.get('scoredMatchIds') or [])}",
        flush=True,
    )
    return state


def _won_by_key_index(ledger: dict) -> dict[str, dict[str, bool]]:
    """matchId → {nickKey: won} из players.*.matches (для ledger без teamsByKey)."""
    out: dict[str, dict[str, bool]] = {}
    for nk, p in (ledger.get("players") or {}).items():
        if not isinstance(p, dict):
            continue
        key = str(nk or "").strip()
        if not key:
            continue
        for hm in p.get("matches") or []:
            if not isinstance(hm, dict):
                continue
            mid = str(hm.get("id") or "").strip()
            if not mid or hm.get("won") is None:
                continue
            out.setdefault(mid, {})[key] = bool(hm.get("won"))
    return out


def _attach_won_fallback(block: dict, won_idx: dict[str, dict[str, bool]]) -> dict:
    """Добавить _wonByKey, если в блоке нет teamsByKey."""
    if not isinstance(block, dict):
        return block
    teams = block.get("teamsByKey") or {}
    if isinstance(teams, dict) and teams:
        return block
    mid = str(block.get("id") or "")
    by = won_idx.get(mid) or {}
    if not by:
        return block
    enriched = dict(block)
    enriched["_wonByKey"] = dict(by)
    return enriched


def _ledger_bp_pool(ledger: dict, cut: str) -> list[dict]:
    won_idx = _won_by_key_index(ledger)
    pool = [
        _attach_won_fallback(m, won_idx)
        for m in (ledger.get("matches") or [])
        if isinstance(m, dict)
        and str(m.get("id") or "")
        and match_after_cutover(str(m.get("id")), cut)
        and match_in_s2_window(str(m.get("id")))
        and (m.get("events") or m.get("netByNick"))
        and not is_seed_block(m)
    ]
    pool.sort(key=lambda m: str(m.get("id") or ""))
    return pool


def audit_bp_vs_ledger(*, last: int = 40) -> dict:
    """Check public ledger matches after cutover are in BP scoredMatchIds.

    ``last`` — сколько хвоста проверять (0 / отрицательное = все после cutover).
    Кейс Diray 22.10: матч уже в rp-ledger, но не в scoredMatchIds → 1/2 вместо 2/2.
    """
    ledger = load_bp_public_view(with_blocks=True)
    state = load_state()
    cut = str(state.get("cutoverAfterMatchId") or "")
    scored = {str(x) for x in (state.get("scoredMatchIds") or [])}
    pool = _ledger_bp_pool(ledger, cut)
    if int(last) > 0:
        recent = pool[-max(1, int(last)) :] if pool else []
    else:
        recent = pool
    missing = [str(m.get("id")) for m in recent if str(m.get("id")) not in scored]
    # Полный список дыр после cutover (для heal), даже если audit смотрит хвост.
    missing_all = [str(m.get("id")) for m in pool if str(m.get("id")) not in scored]
    # Nick-join smoke: last match must credit ≥1 registered player when presence≥80%.
    join_ok = True
    join_detail = "n/a"
    if recent:
        aliases = load_alias_keys()
        registered = load_registered()
        last_m = recent[-1]
        per = per_player_stats(last_m, aliases)
        present_reg = 0
        for n, st in per.items():
            ck = R.canon_key(str(n), aliases)
            if ck in registered and bool(st.get("playedOk", True)):
                present_reg += 1
        credited = 0
        per_by_key: dict[str, dict] = {}
        for n, st in per.items():
            ck = R.canon_key(str(n), aliases)
            if ck:
                per_by_key[ck] = st
        for nk, _reg in registered.items():
            st = per_by_key.get(nk)
            if st and bool(st.get("playedOk", True)):
                credited += 1
        join_detail = (
            f"match={last_m.get('id')} present_reg={present_reg} credited={credited}"
        )
        if present_reg > 0 and credited == 0:
            join_ok = False
    ok = not missing and join_ok
    return {
        "ok": ok,
        "cutoverAfterMatchId": cut,
        "checked": [str(m.get("id")) for m in recent],
        "missingIds": missing,
        "missingAllIds": missing_all,
        "joinOk": join_ok,
        "joinDetail": join_detail,
        "scoredCount": len(scored),
        "poolCount": len(pool),
        "enabled": bool(state.get("enabled")),
    }


def _msk_ymd_now() -> str:
    from datetime import timedelta

    # Europe/Moscow = UTC+3 (без DST)
    msk = timezone(timedelta(hours=3))
    return datetime.now(msk).strftime("%Y%m%d")


def audit_today_players(*, day: str | None = None, fix: bool = False) -> dict:
    """Все паблик-матчи за день (МСК) в BP + won доступен для зачёта.

    day: YYYYMMDD, по умолчанию сегодня МСК.
    После закрытия S2 дни вне окна сезона — noop (не missing).
    """
    day = str(day or _msk_ymd_now()).strip()
    # День целиком после конца S2 (YYYYMMDD > 20261130) — подсчёт не ведём.
    if day.isdigit() and int(day) > int(S3_END.strftime("%Y%m%d")):
        return {
            "ok": True,
            "day": day,
            "todayMatchIds": [],
            "todayMatchCount": 0,
            "missingIds": [],
            "registeredPlayersToday": 0,
            "wonNoneWhilePlayedOk": [],
            "wonNoneCount": 0,
            "players": [],
            "healed": False,
            "healAction": "season_frozen",
            "scoredCount": len(load_state().get("scoredMatchIds") or []),
        }
    ledger = load_bp_public_view(with_blocks=True)
    state = load_state()
    cut = str(state.get("cutoverAfterMatchId") or "")
    scored = {str(x) for x in (state.get("scoredMatchIds") or [])}
    registered = load_registered()
    aliases = load_alias_keys()
    won_idx = _won_by_key_index(ledger)

    today_blocks: list[dict] = []
    for m in ledger.get("matches") or []:
        if not isinstance(m, dict):
            continue
        mid = str(m.get("id") or "")
        if not mid.startswith(day):
            continue
        if not match_after_cutover(mid, cut):
            continue
        if not match_in_s2_window(mid):
            continue
        if is_seed_block(m):
            continue
        if not (m.get("events") or m.get("netByNick")):
            continue
        today_blocks.append(_attach_won_fallback(m, won_idx))
    today_blocks.sort(key=lambda m: str(m.get("id") or ""))

    missing = [str(m.get("id")) for m in today_blocks if str(m.get("id")) not in scored]

    # Игроки дня: зареганные с ≥80% и что у них с won
    players_today: dict[str, dict] = {}
    won_none_ok: list[dict] = []  # playedOk but won is None (не сменить стрик)
    for b in today_blocks:
        mid = str(b.get("id") or "")
        per = per_player_stats(b, aliases)
        per_by_key: dict[str, dict] = {}
        for n, st in per.items():
            ck = R.canon_key(str(n), aliases)
            if ck:
                per_by_key[ck] = st
        for nk, reg in registered.items():
            st = per_by_key.get(nk)
            if not st or not bool(st.get("playedOk", True)):
                continue
            steam = str(reg.get("steamId") or "") or str(reg.get("nick") or "")
            row = players_today.setdefault(
                steam,
                {
                    "nick": reg.get("nick"),
                    "steamId": reg.get("steamId"),
                    "matches": [],
                    "wins": 0,
                    "losses": 0,
                    "noResult": 0,
                },
            )
            won = st.get("won")
            bit = {
                "id": mid,
                "map": b.get("map"),
                "won": won,
                "lateSwitch": bool(st.get("teamSwitchLate")),
                "presence": st.get("presenceRatio"),
            }
            row["matches"].append(bit)
            if won is True:
                row["wins"] += 1
            elif won is False:
                row["losses"] += 1
            else:
                row["noResult"] += 1
                if not st.get("teamSwitchLate"):
                    won_none_ok.append(
                        {
                            "nick": reg.get("nick"),
                            "matchId": mid,
                            "presence": st.get("presenceRatio"),
                        }
                    )

    # BP карточки этих игроков
    bp_players = state.get("players") or {}
    by_steam = {
        str(p.get("steamId") or ""): p
        for p in bp_players.values()
        if isinstance(p, dict) and p.get("steamId")
    }
    progress_rows = []
    for steam, info in sorted(
        players_today.items(), key=lambda x: (-len(x[1]["matches"]), str(x[1].get("nick")))
    ):
        bp = by_steam.get(str(steam)) or bp_players.get(str(steam))
        progress_rows.append(
            {
                "nick": info.get("nick"),
                "matchesToday": len(info["matches"]),
                "wins": info["wins"],
                "losses": info["losses"],
                "noResult": info["noResult"],
                "bpLevel": (bp or {}).get("currentLevel"),
                "bpCurrent": (bp or {}).get("current"),
                "bpTarget": (bp or {}).get("target"),
            }
        )

    rep = {
        "ok": not missing and not won_none_ok,
        "day": day,
        "todayMatchIds": [str(m.get("id")) for m in today_blocks],
        "todayMatchCount": len(today_blocks),
        "missingIds": missing,
        "registeredPlayersToday": len(players_today),
        "wonNoneWhilePlayedOk": won_none_ok[:40],
        "wonNoneCount": len(won_none_ok),
        "players": progress_rows,
        "cutoverAfterMatchId": cut,
        "scoredCount": len(scored),
    }

    if fix and missing:
        # Полный хвост / день: heal с last=0 (все после cutover)
        heal = heal_bp_vs_ledger(last=0, fix=True)
        # повторный аудит дня
        again = audit_today_players(day=day, fix=False)
        again["healed"] = bool(heal.get("healed"))
        again["healAction"] = heal.get("action")
        again["beforeMissing"] = missing
        return again

    if fix and won_none_ok and not missing:
        # Матчи в scored, но won пустой — нужен rebuild с fallback won
        rebuild_from_ledger()
        again = audit_today_players(day=day, fix=False)
        again["healed"] = True
        again["healAction"] = "rebuild_won_fallback"
        again["beforeWonNone"] = len(won_none_ok)
        return again

    return rep


def heal_bp_vs_ledger(
    *,
    last: int = 40,
    fix: bool = True,
    rebuild_if_gap: bool = True,
) -> dict:
    """Найти дыры BP↔ledger и починить.

    - Только хвост (все missing > max(scored)) → apply_blocks по недостающим.
    - Дыра в середине / много пропусков → полный rebuild_from_ledger.
    - После S2_END: матчи 01.12+ не «дыры»; но дыры *внутри* окна S2
      (ledger есть, в BP нет) всё ещё чиним — иначе финальный топ залипает.
    """
    ledger = load_bp_public_view(with_blocks=True)
    rep = audit_bp_vs_ledger(last=last)
    missing = list(rep.get("missingAllIds") or rep.get("missingIds") or [])
    if rep.get("ok") and not missing:
        return {
            **rep,
            "healed": False,
            "action": "season_frozen" if is_s2_scoring_frozen() else "noop",
        }
    if not fix:
        return {**rep, "healed": False, "action": "report_only"}
    if is_s2_scoring_frozen() and not missing:
        return {**rep, "healed": False, "action": "season_frozen", "ok": True}

    cut = str(rep.get("cutoverAfterMatchId") or "")
    scored = sorted(
        str(x)
        for x in (load_state().get("scoredMatchIds") or [])
        if match_after_cutover(str(x), cut)
    )
    missing_sorted = sorted(missing)
    max_scored = scored[-1] if scored else ""
    trailing_only = bool(missing_sorted) and all(
        mid > max_scored for mid in missing_sorted
    ) if max_scored else bool(missing_sorted)

    action = "rebuild"
    if trailing_only and len(missing_sorted) <= 20:
        action = "apply_missing"
    elif not rebuild_if_gap and trailing_only:
        action = "apply_missing"

    print(
        f"BP heal: action={action} missing={len(missing_sorted)} "
        f"trailing_only={trailing_only} ids={missing_sorted[:8]}",
        flush=True,
    )

    if action == "apply_missing":
        by_id = {
            str(m.get("id")): m
            for m in _ledger_bp_pool(ledger, cut)
            if str(m.get("id") or "")
        }
        blocks = [by_id[i] for i in missing_sorted if i in by_id]
        if not blocks:
            action = "rebuild"
        else:
            apply_blocks(blocks)
            rep2 = audit_bp_vs_ledger(last=last)
            return {
                **rep2,
                "healed": bool(rep2.get("ok")),
                "action": "apply_missing",
                "appliedIds": [str(b.get("id")) for b in blocks],
                "beforeMissing": missing_sorted,
            }

    rebuild_from_ledger()
    rep2 = audit_bp_vs_ledger(last=last)
    return {
        **rep2,
        "healed": bool(rep2.get("ok")),
        "action": "rebuild",
        "beforeMissing": missing_sorted,
    }


def main() -> None:
    # Load DATABASE_URL from platform .env if needed
    if not (os.environ.get("DATABASE_URL") or "").strip():
        env_path = ROOT / ".env"
        if env_path.is_file():
            for line in env_path.read_text(encoding="utf-8").splitlines():
                if line.startswith("DATABASE_URL=") and "DATABASE_URL" not in os.environ:
                    os.environ["DATABASE_URL"] = (
                        line.split("=", 1)[1].strip().strip("'").strip('"')
                    )

    if "--grant-bgs-only" in sys.argv or "--finalize-s1" in sys.argv:
        print("BP S1 frozen: season ended 31.10.2026, rewards are not granted", flush=True)
        return

    if "--rebuild-from-ledger" in sys.argv:
        rebuild_from_ledger()
        return

    if "--audit" in sys.argv:
        if "--today" in sys.argv:
            day = None
            if "--day" in sys.argv:
                day = sys.argv[sys.argv.index("--day") + 1]
            rep = audit_today_players(day=day, fix=False)
        else:
            last = 40
            if "--last" in sys.argv:
                i = sys.argv.index("--last")
                last = int(sys.argv[i + 1])
            rep = audit_bp_vs_ledger(last=last)
        print(json.dumps(rep, ensure_ascii=False, indent=2), flush=True)
        raise SystemExit(0 if rep.get("ok") else 2)

    if "--heal" in sys.argv:
        fix = "--dry-run" not in sys.argv
        if "--today" in sys.argv:
            day = None
            if "--day" in sys.argv:
                day = sys.argv[sys.argv.index("--day") + 1]
            rep = audit_today_players(day=day, fix=fix)
        else:
            last = 40
            if "--last" in sys.argv:
                i = sys.argv.index("--last")
                last = int(sys.argv[i + 1])
            rep = heal_bp_vs_ledger(last=last, fix=fix)
        print(json.dumps(rep, ensure_ascii=False, indent=2), flush=True)
        raise SystemExit(0 if rep.get("ok") else 2)

    if "--from-blocks" in sys.argv:
        i = sys.argv.index("--from-blocks")
        path = Path(sys.argv[i + 1])
        blocks = json.loads(path.read_text(encoding="utf-8"))
        apply_blocks(blocks if isinstance(blocks, list) else [])
        return

    # Default: cutover + автопочинка дыр (хвост ledger без BP).
    sync_cutover_only()
    try:
        heal_bp_vs_ledger(last=40, fix=True)
    except Exception as e:
        print(f"BP heal skipped: {type(e).__name__}: {e}", flush=True)
    print("BP: cutover ensured + heal", flush=True)


if __name__ == "__main__":
    main()
