#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Auto-digitize TR1 training matches from logs → KV training JSON + auto MATCHES for RP.

Canon: .cursor/rules/tr1-pb1-auto-canon.mdc
- CW only if a calendar slot already exists (time + map). No slot → training, any hour.
- not Jensen*, only after map end, winner present. Under 3 min is a layer
  flicker. A finished 3–10 min round with a winner is kept (8×8 FCL).
"""
from __future__ import annotations

import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import rp_log_parse as R  # noqa: E402


def _resolve_kv_public() -> Path:
    """
    Where training JSON lives.
    Local monorepo: <project>/KV/public
    VPS: /var/www/blackberry-kv or platform data/kv-cache
    """
    env = (os.environ.get("BB_KV_PUBLIC") or os.environ.get("KV_LOCAL_DIR") or "").strip()
    cands: list[Path] = []
    if env:
        p = Path(env)
        cands += [p, p / "public"]
    cands += [
        Path("/var/www/blackberry-kv"),
        Path("/var/www/bb-squad-platform/data/kv-cache"),
        HERE.parents[1] / "KV" / "public",  # monorepo: .../Новый Проект Кича/KV/public
        HERE.parents[0] / "data" / "kv-cache",  # platform/data/kv-cache
    ]
    for c in cands:
        try:
            if (c / "data" / "training").is_dir() or (c / "data" / "tiers.json").is_file():
                return c
        except OSError:
            continue
    # last resort: create monorepo-style path
    fallback = HERE.parents[1] / "KV" / "public"
    (fallback / "data" / "training" / "players").mkdir(parents=True, exist_ok=True)
    return fallback


KV_PUBLIC = _resolve_kv_public()
TRAIN = KV_PUBLIC / "data" / "training"
PLAYERS = TRAIN / "players"
INDEX = KV_PUBLIC / "data" / "training-index.json"
AUTO_MATCHES = TRAIN / "_auto_matches.json"
CACHE = Path(os.environ.get("TR1_LOG_CACHE", str(HERE / "_tmp_tr1_logs_cache")))
LOOKBACK_DAYS = int(os.environ.get("TR1_LOOKBACK_DAYS", "3"))
print(f"KV_PUBLIC={KV_PUBLIC}", flush=True)


def _load_collector_env() -> dict[str, str]:
    out: dict[str, str] = {}
    for p in (
        HERE / ".squad-collector.env.run",
        HERE / ".squad-collector.env",
        HERE.parent / ".env",
    ):
        if not p.is_file():
            continue
        for line in p.read_text(encoding="utf-8", errors="replace").splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, _, v = line.partition("=")
            k, v = k.strip(), v.strip().strip('"').strip("'")
            if k and k not in out:
                out[k] = v
                os.environ.setdefault(k, v)
    return out


def sync_tr_server_logs_via_ssh(server_key: str = "TR1") -> list[Path]:
    """Download logs for one server (TR1…TRn / TPUB1) into fleet cache."""
    import bb_log_fleet as FLEET  # noqa: WPS433

    _load_collector_env()
    return FLEET.sync_servers_parallel([server_key], kind="train")


def sync_tr1_logs_via_ssh() -> list[Path]:
    """All training servers in parallel (TR1, TR2, TR3… from SQUAD_SERVERS)."""
    import bb_log_fleet as FLEET  # noqa: WPS433

    _load_collector_env()
    return FLEET.sync_servers_parallel(kind="train")

def post_midnight_msk(start_utc: datetime) -> bool:
    """00:00–05:59 MSK. The training night does not stop at midnight.

    A round in this window is written when it was actually played: the map
    ended, there is a winner and a ticket score, at least 12 players and
    25 deaths. Length alone must not drop it. Under 3 minutes is still a
    layer change, not a match.
    """
    msk = start_utc if start_utc.tzinfo else start_utc.replace(tzinfo=timezone.utc)
    msk = msk + timedelta(hours=3)
    return msk.hour < 6


def msk_hour_ok(start_utc: datetime) -> bool:
    """Legacy evening window (21:30–00:30 МСК). Not the CW/train split.

    Клановая война — только слой, который попал в уже записанный слот календаря КВ.
    Нет записи — тренировка, в том числе днём. Этот хелпер оставлен для ручных проб.
    """
    msk = start_utc + timedelta(hours=3)
    minutes = msk.hour * 60 + msk.minute
    return (21 * 60 + 30 <= minutes < 24 * 60) or (minutes < 30)


def load_cw_slot_windows() -> list[dict]:
    """CW calendar windows — training ingest must never eat these layers."""
    try:
        from sync_kv_cw_from_tr_logs import (  # noqa: WPS433
            map_fuzzy_match,
            slot_start_utc,
        )
    except Exception:
        return []

    out: list[dict] = []
    for path in sorted((KV_PUBLIC / "data").glob("20??-??.json")):
        if "training" in str(path):
            continue
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        month = str(data.get("month") or path.stem)
        try:
            y, mo = map(int, month.split("-")[:2])
        except Exception:
            continue
        for m in data.get("matches") or []:
            st = str(m.get("status") or "")
            if st not in ("upcoming", "win", "lose"):
                continue
            slot = {**m, "_year": y, "_month": mo, "_monthKey": month}
            t0 = slot_start_utc(slot)
            if not t0:
                continue
            out.append(
                {
                    "id": m.get("id"),
                    "opp": m.get("opp"),
                    "clan": m.get("clan"),
                    "map": str(m.get("map") or ""),
                    "t0": t0,
                    "t1": t0 + timedelta(hours=4),
                    "match": map_fuzzy_match,
                }
            )
    return out


def layer_is_cw_slot(
    start: datetime,
    layer: str,
    server_key: str,
    windows: list[dict] | None = None,
) -> dict | None:
    """If layer belongs to a CW slot, return that slot info (skip training write)."""
    wins = windows if windows is not None else load_cw_slot_windows()
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    for w in wins:
        if start < w["t0"] - timedelta(minutes=45) or start > w["t1"]:
            continue
        # Calendar server is not a filter: same time + map on any TR is a CW.
        try:
            if not w["match"](w["map"], layer):
                continue
        except Exception:
            continue
        return w
    return None


def training_evening_msk(start_utc: datetime) -> datetime:
    """Real MSK clock of the layer start.

    Do not roll 00:00–00:29 back onto the previous date. day+timeMsk is the
    window for accuracy and profile hits. A rolled day points that window
    24 hours early, so the match's shots never enter «Точн.».
    """
    return start_utc + timedelta(hours=3)


def _train_evening_minutes(time_msk: str | None) -> int:
    """Sort key minutes on the real MSK clock. 00:24 is before 22:03."""
    t = str(time_msk or "").strip()
    m = re.match(r"^(\d{1,2}):(\d{2})", t)
    if not m:
        return -1
    h, mi = int(m.group(1)), int(m.group(2))
    return h * 60 + mi


def _train_chrono_key(m: dict) -> tuple:
    return (int(m.get("day") or 0), _train_evening_minutes(m.get("timeMsk")))


def match_id_for(m: dict, *, used_ids: set[str] | None = None) -> str:
    """Stable id; if same map already used that day, append -2, -3, …"""
    msk = training_evening_msk(m["start"] if m["start"].tzinfo else m["start"].replace(tzinfo=timezone.utc))
    day = msk.day
    layer = str(m.get("layer") or m.get("map") or "map")
    # Stable short id: "Al Basrah RAAS v3" → albasrah, "Sumari Bala AAS v1" → sumari
    base = re.sub(r"\b(raas|aas|invasion|tc|skirmish)\b.*$", "", layer, flags=re.I)
    base = re.sub(r"\s*v\d+\s*$", "", base, flags=re.I)
    slug = re.sub(r"[^a-z0-9]+", "", base.lower())[:14] or "map"
    primary = f"{day:02d}-{slug}"
    used = used_ids or set()
    if primary not in used:
        return primary
    n = 2
    while f"{primary}-{n}" in used:
        n += 1
    return f"{primary}-{n}"


def _map_stem(layer: str) -> str:
    base = re.sub(r"\b(raas|aas|invasion|tc|skirmish)\b.*$", "", layer or "", flags=re.I)
    base = re.sub(r"\s*v\d+\s*$", "", base, flags=re.I)
    return re.sub(r"[^a-z0-9]+", "", base.lower())


def layer_mode(layer: str) -> str:
    """Canon: CSL* → Skirmish; FCL* → FCL; else AAS/RAAS from layer name."""
    u = (layer or "").upper()
    if "CSL" in u:
        return "Skirmish"
    if "FCL" in u:
        return "FCL"
    if "RAAS" in u:
        return "RAAS"
    if "AAS" in u:
        return "AAS"
    if "SKIRMISH" in u:
        return "Skirmish"
    return "—"


def existing_month_ids() -> set[str]:
    ids: set[str] = set()
    for path in TRAIN.glob("????-??.json"):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        for row in data.get("matches") or []:
            mid = str(row.get("id") or "").strip()
            if mid:
                ids.add(mid)
    return ids


def existing_start_anchors() -> list[tuple[str, str, datetime, str, dict]]:
    """Calendar rows indexed by server, map and time for near-duplicate detection."""
    import bb_log_fleet as FLEET

    anchors = []
    for path in TRAIN.glob("????-??.json"):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        month = str(data.get("month") or path.stem)  # YYYY-MM
        try:
            y, mo = map(int, month.split("-")[:2])
        except Exception:
            continue
        for row in data.get("matches") or []:
            day = int(row.get("day") or 0)
            stem = _map_stem(str(row.get("map") or ""))
            tm = str(row.get("timeMsk") or "").strip()
            if not (day and stem and row.get("id")):
                continue
            try:
                iso = row.get("startUtc")
                if iso:
                    start_utc = datetime.fromisoformat(iso.replace("Z", "+00:00"))
                else:
                    hh, mm = map(int, tm.split(":")[:2])
                    wall = datetime(y, mo, day, hh, mm, tzinfo=timezone.utc)
                    start_utc = wall - timedelta(hours=3)
                if not start_utc.tzinfo:
                    start_utc = start_utc.replace(tzinfo=timezone.utc)
            except (TypeError, ValueError):
                continue
            label = str(row.get("serverKey") or row.get("server") or "")
            named_server = re.search(r"\bTR[1-5]\b", label, re.I)
            numbered = re.search(r"BlackBerry\s+([1-5])\b", label, re.I)
            server = (
                named_server.group().upper() if named_server else f"TR{numbered.group(1)}"
                if numbered else FLEET.infer_server_from_path(Path(label))
            )
            anchors.append((server, stem, start_utc, month, row))
    return anchors


def nearby_training_row(
    server: str,
    stem: str,
    start: datetime,
    anchors: list[tuple[str, str, datetime, str, dict]],
) -> tuple[str, dict] | None:
    candidates = [
        (abs((start - t0).total_seconds()), month, row)
        for srv, st, t0, month, row in anchors
        if srv == server and st == stem and abs((start - t0).total_seconds()) <= 180
    ]
    if candidates:
        _, month, row = min(candidates, key=lambda a: a[0])
        return month, row
    return None


# Distinct people — never fold via tiers.json (historical bug: trix→Trixx).
_SPLIT_NICKS = frozenset({"trix", "trixx"})


def load_aliases() -> dict[str, str]:
    tiers = KV_PUBLIC / "data" / "tiers.json"
    if not tiers.is_file():
        # monorepo fallback
        tiers = HERE.parents[1] / "KV" / "public" / "data" / "tiers.json"
    out: dict[str, str] = {}
    if tiers.is_file():
        t = json.loads(tiers.read_text(encoding="utf-8"))
        for a, c in (t.get("aliases") or {}).items():
            ak = R.nick_key(str(a))
            ck = R.nick_key(str(c))
            if not ak or not ck:
                continue
            # Keep Trix and Trixx as separate players forever.
            if ak in _SPLIT_NICKS or ck in _SPLIT_NICKS:
                if ak != ck:
                    continue
            out[ak] = ck
    return out


_GENERIC_SQUAD_NAME = re.compile(r"^squad\s*\d+$", re.I)


def _faction_same(a: str, b: str) -> bool:
    x = (a or "").strip().casefold()
    y = (b or "").strip().casefold()
    if not x or not y:
        return False
    return x == y or x in y or y in x


def stamp_squad_creators(
    rows: list[dict],
    opens: list[dict],
    start: datetime,
    end: datetime,
    aliases: dict[str, str],
) -> None:
    """Mark who opened a squad. The log has no join lines, so members stay blank."""
    if not rows or not opens:
        return
    lo = start - timedelta(seconds=90)
    for row in rows:
        key = R.canon_key(str(row.get("nick") or ""), aliases)
        team = str(row.get("team") or "")
        best = None
        for ev in opens:
            if ev.get("key") != key:
                continue
            at = ev.get("at")
            if at is None or not (lo <= at < end):
                continue
            if team and not _faction_same(str(ev.get("faction") or ""), team):
                continue
            if best is None or at >= best["at"]:
                best = ev
        if not best:
            continue
        row["squad"] = int(best["num"])
        row["squadSide"] = team
        name = str(best.get("name") or "").strip()
        if name and not _GENERIC_SQUAD_NAME.match(name):
            row["squadName"] = name
        else:
            row.pop("squadName", None)


# Известные коллизии «один ник — разные люди»: Steam → тег на табло.
# Тег берём из лога (никт с префиксом), fallback — канон BB/ALPHA/Alan.
_ANGEL_STEAM_META = {
    "76561198941350361": {"display": "[BB] angel", "clanTag": "BB", "siteNick": "angel"},
    "76561198730638062": {
        "display": "〔 A 〕 angel",
        "clanTag": "A",
        "siteNick": "angel ·8062",
    },
    "76561198421145708": {
        "display": "✝︎Angel✝︎🪽",
        "clanTag": "",
        "siteNick": "✝︎Angel✝︎🪽",
    },
}


def _clan_tag_from_nick(raw: str) -> str:
    s = str(raw or "").strip()
    m = re.match(
        r"^[\[\(\{〔【「『]([^\]\)\}〕】」』]{1,16})[\]\)\}〕】」』]\s*",
        s,
    )
    if not m:
        return ""
    return re.sub(r"\s+", " ", m.group(1)).strip()


def _angel_display(steam: str, raw_nick: str | None = None) -> tuple[str, str]:
    """(displayNick, clanTag) — тег из лога важнее хардкода."""
    meta = _ANGEL_STEAM_META.get(steam) or {}
    raw = str(raw_nick or "").strip()
    tag = _clan_tag_from_nick(raw)
    if not tag:
        tag = str(meta.get("clanTag") or "").strip()
    if raw and (tag or R.nick_key(raw) == "angel"):
        # Сохраняем игровой вид с тегом, если лог его отдал.
        if tag or raw.lower() != "angel":
            return raw, tag
    disp = str(meta.get("display") or "angel")
    return disp, tag or str(meta.get("clanTag") or "")


def prepare_angel_split_roster(
    *,
    idx: dict,
    dies: list[dict],
    wounds: list[dict],
    revives: list[dict],
    teams: dict[str, str],
    disp: dict[str, str],
    aliases: dict[str, str],
    steam_to_nick: dict[str, str] | None = None,
) -> None:
    """Развести одинаковые ники angel по Steam + клан-тегу до agg_players.

    Без этого два angel склеиваются в одну строку (или оба выпадают без team).
    Мутирует dies/wounds/revives/teams/disp на месте.
    """
    aliases = aliases or {}
    steam_to_nick = steam_to_nick or {}
    R.annotate_angel_steam(dies, idx, aliases, killer_from_steam_field=True)
    R.annotate_angel_steam(wounds, idx, aliases, killer_from_steam_field=True)
    R.annotate_angel_steam(revives, idx, aliases, killer_from_steam_field=False)

    def remap_row(e: dict, role: str, steam_field: str) -> None:
        k = str(e.get(role) or "")
        st = str(e.get(steam_field) or "").strip()
        if k == "angel" and st:
            e[role] = f"angel#{st}"

    for e in dies + wounds + revives:
        remap_row(e, "killerKey", "killerSteam")
        remap_row(e, "victimKey", "victimSteam")

    # teams уже содержит angel#steam из expand_angel_steam_sides; plain angel убрать.
    if any(str(k).startswith("angel#") for k in teams):
        teams.pop("angel", None)

    active_keys = set()
    for e in dies + wounds + revives:
        for role in ("killerKey", "victimKey"):
            kk = str(e.get(role) or "")
            if kk.startswith("angel#"):
                active_keys.add(kk)
    for kk in list(teams):
        if str(kk).startswith("angel#"):
            active_keys.add(str(kk))

    for key in active_keys:
        steam = key.split("#", 1)[1]
        raw = steam_to_nick.get(steam) or ""
        if not _clan_tag_from_nick(raw):
            for sid, nick in steam_to_nick.items():
                if sid == steam and _clan_tag_from_nick(str(nick or "")):
                    raw = str(nick)
                    break
        display, _tag = _angel_display(
            steam, raw or (_ANGEL_STEAM_META.get(steam) or {}).get("display")
        )
        disp[key] = display


def agg_players(
    dies: list[dict],
    wounds: list[dict],
    revives: list[dict],
    teams: dict[str, str],
    disp: dict[str, str],
    aliases: dict[str, str] | None = None,
) -> tuple[list[dict], list[dict]]:
    """Build teamA/teamB rows from combat logs."""
    aliases = aliases or {}
    stats: dict[str, dict] = {}

    def _steam_from_key(k: str) -> str:
        s = str(k or "")
        if "#" in s:
            tail = s.split("#", 1)[1].strip()
            if tail.startswith("7656") and len(tail) >= 17:
                return tail
        return ""

    def row(k: str, nick: str, steam_hint: str = "") -> dict:
        if k not in stats:
            display = nick
            steam_id = _steam_from_key(k) or str(steam_hint or "").strip()
            clan_tag = ""
            site_nick = ""
            if steam_id and (
                str(k).startswith("angel#") or steam_id in _ANGEL_STEAM_META
            ):
                display, clan_tag = _angel_display(steam_id, disp.get(k) or nick)
                site_nick = str(
                    (_ANGEL_STEAM_META.get(steam_id) or {}).get("siteNick") or "angel"
                )
            stats[k] = {
                "nick": display,
                "res": 0,
                "nok": 0,
                "kills": 0,
                "deaths": 0,
                "dmg": 0,
                "team": teams.get(k),
            }
            if steam_id:
                stats[k]["steamId"] = steam_id
                if clan_tag or site_nick:
                    stats[k]["clanTag"] = clan_tag
                    stats[k]["siteNick"] = site_nick
                    stats[k]["angelSteamSplit"] = True
        elif steam_hint and not stats[k].get("steamId"):
            sid = str(steam_hint).strip()
            if sid.startswith("7656"):
                stats[k]["steamId"] = sid
        return stats[k]

    for w in wounds:
        kk, vk = w.get("killerKey"), w.get("victimKey")
        if not kk or not vk or kk == vk:
            continue
        ks = str(w.get("killerSteam") or w.get("steam") or "")
        vs = str(w.get("victimSteam") or "")
        row(kk, w.get("killer") or disp.get(kk, kk), ks)["nok"] += 1
        row(kk, w.get("killer") or kk, ks)["dmg"] += float(w.get("dmg") or 0)
        row(vk, w.get("victim") or disp.get(vk, vk), vs)
        if kk in teams and vk in teams and teams[kk] == teams[vk]:
            pass  # TK nok still counts as nok for killer

    for d in dies:
        kk, vk = d.get("killerKey"), d.get("victimKey")
        if not kk or not vk or kk == vk:
            continue
        ks = str(d.get("killerSteam") or d.get("steam") or "")
        vs = str(d.get("victimSteam") or "")
        r_k = row(kk, d.get("killer") or disp.get(kk, kk), ks)
        r_v = row(vk, d.get("victim") or disp.get(vk, vk), vs)
        same = kk in teams and vk in teams and teams[kk] == teams[vk]
        if not same:
            r_k["kills"] += 1
            r_k["dmg"] += float(d.get("dmg") or 0)
        r_v["deaths"] += 1

    for r in revives:
        # Must use same aliases as dies/wounds/teams — empty {} dropped res for
        # aliased medics (Inrikus→Innikus typo left revive key outside teams).
        # angel#steam / nick#steam — после split по коллизиям.
        kk = str(r.get("killerKey") or "").strip() or R.canon_key(
            r.get("killer") or "", aliases
        )
        st = str(r.get("killerSteam") or "").strip()
        if kk == "angel" and st:
            kk = f"angel#{st}"
        if not kk:
            continue
        row(kk, disp.get(kk) or r.get("killer") or kk, st)["res"] += 1

    a, b = [], []
    unknown = 0
    for k, s in stats.items():
        # Invariant: every kill was a knock (give-up / one-shot / missing Wound).
        s["nok"] = max(int(s.get("nok") or 0), int(s.get("kills") or 0))
        s["dmg"] = int(round(s["dmg"]))
        team = s.pop("team", None)
        # Only known sides — never dump unknowns into A (that made Iran GFI
        # players look like USMC teammates → false TK RP, e.g. bambozy Fallujah).
        if team == "2":
            b.append(s)
        elif team == "1":
            a.append(s)
        else:
            unknown += 1
    if unknown:
        print(f"  agg_players: skipped {unknown} combatants without team", flush=True)
    a.sort(key=lambda x: (-x["kills"], -x["nok"], x["nick"].lower()))
    b.sort(key=lambda x: (-x["kills"], -x["nok"], x["nick"].lower()))
    return a, b


def stamp_vehicle_kills(
    rows_a: list[dict],
    rows_b: list[dict],
    *,
    idx: dict,
    start: datetime,
    end: datetime,
    steam: dict[str, str],
    aliases: dict[str, str],
    teams: dict[str, str],
    disp: dict[str, str],
    dies: list[dict],
    wounds: list[dict],
    revives: list[dict],
) -> None:
    """Finisher vehicle destroys onto the row. Infantry LAT counts, not only crew."""
    for row in rows_a + rows_b:
        row["vehicleKills"] = 0
    vops = R.vehicle_ops_in_window(idx, start, end, steam, aliases)
    if not vops or not R.use_rp_vehicle(at=start):
        return
    rp = {k: float(R.START_RP) for k in set(list(teams) + list(disp))}
    events, *_ = R.score_match_rp(
        dies=dies,
        wounds=wounds,
        revives=revives,
        teams=teams,
        rp=rp,
        disp=dict(disp),
        aliases=aliases,
        new_formula=True,
        vehicle_ops=vops,
        cutover_at=start,
        nick_steam_sightings=idx.get("nick_steam_sightings")
        or idx.get("angel_sightings"),
    )
    counts: dict[str, int] = {}
    for e in events:
        if e.get("kind") != "vehicle_kill":
            continue
        kk = R.canon_key(str(e.get("killer") or ""), aliases)
        if not kk:
            continue
        counts[kk] = counts.get(kk, 0) + 1
    for row in rows_a + rows_b:
        ck = R.canon_key(row.get("nick") or "", aliases)
        row["vehicleKills"] = int(counts.get(ck) or 0)


def publish_live_mirrors() -> None:
    """Copy training outputs into VPS kv-cache so /tm sees them without waiting for Pages."""
    mirrors: list[Path] = []
    for raw in (
        os.environ.get("KV_LOCAL_DIR", "").strip(),
        "/var/www/bb-squad-platform/data/kv-cache",
        str(HERE.parents[0] / "data" / "kv-cache"),
    ):
        if not raw:
            continue
        p = Path(raw)
        if p.resolve() == KV_PUBLIC.resolve():
            continue
        if (p / "data").is_dir() or p.is_dir():
            mirrors.append(p)
    if not mirrors:
        return
    import shutil

    rels = [
        "data/cache-bust.json",
        "data/training/2026-10.json",
        "data/training/_auto_matches.json",
        "data/training/rp-ledger.json",
        "data/training/rp-ladder.json",
        "data/training/accuracy-stats.json",
        "data/training-index.json",
        "app.js",
    ]
    # all month JSON + every playersUrl they reference (not only 2026-10)
    for path in TRAIN.glob("????-??.json"):
        rels.append(f"data/training/{path.name}")
        try:
            month = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        for m in month.get("matches") or []:
            pu = str(m.get("playersUrl") or "")
            if pu.startswith("data/"):
                rels.append(pu)
    # combat dumps if present
    combat_dir = TRAIN / "combat"
    if combat_dir.is_dir():
        for p in combat_dir.glob("*.json"):
            rels.append(f"data/training/combat/{p.name}")
    def _ladder_ids(path: Path) -> set[str] | None:
        if not path.is_file():
            return None
        try:
            doc = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return None
        return {str(m.get("id")) for m in (doc.get("matches") or []) if m.get("id")}

    for dest_root in mirrors:
        for rel in rels:
            src = KV_PUBLIC / rel
            if not src.is_file():
                continue
            dst = dest_root / rel
            try:
                if dst.exists() and src.resolve() == dst.resolve():
                    continue
            except OSError:
                pass
            # Never overwrite a fuller month / ledger / accuracy file with a shorter copy.
            # (Без этого /tm показывал 10 каток вместо полного октября.)
            month_name = Path(rel).name
            is_month_json = bool(re.fullmatch(r"\d{4}-\d{2}\.json", month_name))
            if rel.endswith("accuracy-stats.json") and dst.is_file():
                def _nick_n(path: Path) -> int | None:
                    try:
                        doc = json.loads(path.read_text(encoding="utf-8"))
                    except Exception:
                        return None
                    by = doc.get("byNick")
                    return len(by) if isinstance(by, dict) else None

                src_n = _nick_n(src)
                dst_n = _nick_n(dst)
                if src_n is not None and dst_n is not None and dst_n > src_n:
                    print(
                        f"refuse mirror shrink {rel}: у приёмника {dst_n} ников, в источнике {src_n}",
                        flush=True,
                    )
                    continue
            if (
                rel.endswith("rp-ladder.json")
                or rel.endswith("rp-ledger.json")
                or (
                    rel.startswith("data/training/")
                    and is_month_json
                    and "/players/" not in rel
                )
            ):
                src_ids = _ladder_ids(src)
                dst_ids = _ladder_ids(dst)
                if src_ids is not None and dst_ids and not dst_ids <= src_ids:
                    lost = sorted(dst_ids - src_ids)
                    print(
                        f"refuse mirror shrink {rel}: у приёмника {len(lost)} матчей, которых нет в источнике",
                        flush=True,
                    )
                    continue
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)
        print(f"mirrored train data → {dest_root}", flush=True)


def heal_month_files_from_siblings() -> None:
    """Merge missing match rows from sibling KV trees into KV_PUBLIC months.

    Collector may resolve BB_KV_PUBLIC to kv-cache while blackberry-kv still has
    the full month (or vice versa). Without this, a lookback-only rewrite of one
    tree leaves /tm with ~last-3-days matches forever.
    """
    siblings: list[Path] = []
    for raw in (
        "/var/www/blackberry-kv",
        "/var/www/bb-squad-platform/data/kv-cache",
        str(HERE.parents[0] / "data" / "kv-cache"),
        str(HERE.parents[1] / "KV" / "public"),
    ):
        p = Path(raw)
        try:
            if p.resolve() == KV_PUBLIC.resolve():
                continue
        except OSError:
            continue
        if (p / "data" / "training").is_dir():
            siblings.append(p)
    if not siblings:
        return
    train_dir = TRAIN
    for month_path in sorted(train_dir.glob("????-??.json")):
        try:
            dest_doc = json.loads(month_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        by_id: dict[str, dict] = {
            str(m.get("id")): m
            for m in (dest_doc.get("matches") or [])
            if isinstance(m, dict) and m.get("id")
        }
        before = len(by_id)
        for sib in siblings:
            cand = sib / "data" / "training" / month_path.name
            if not cand.is_file():
                continue
            try:
                src_doc = json.loads(cand.read_text(encoding="utf-8"))
            except Exception:
                continue
            for m in src_doc.get("matches") or []:
                if not isinstance(m, dict) or not m.get("id"):
                    continue
                mid = str(m["id"])
                if mid in by_id:
                    continue
                by_id[mid] = m
                pu = str(m.get("playersUrl") or "")
                if pu.startswith("data/training/players/"):
                    rel = pu.split("data/training/", 1)[-1]
                    sp = sib / "data" / "training" / rel
                    dp = train_dir / rel
                    if sp.is_file() and not dp.is_file():
                        dp.parent.mkdir(parents=True, exist_ok=True)
                        import shutil

                        shutil.copy2(sp, dp)
        if len(by_id) <= before:
            continue
        dest_doc["matches"] = sorted(
            by_id.values(),
            key=lambda m: (m.get("day") or 0, m.get("timeMsk") or "", m.get("id") or ""),
        )
        _atomic_json_write(month_path, dest_doc)
        print(
            f"heal {month_path.name}: {before} → {len(by_id)} (+{len(by_id) - before} from siblings)",
            flush=True,
        )


def bump_cache_bust() -> None:
    """Bump training-index bust + app.js DATA_VER + cache-bust.json for /tm /cw."""
    from datetime import datetime as _dt

    tag = _dt.now().strftime("%Y%m%d-%H%M")
    bust_doc = {
        "bust": tag,
        "updatedAt": _dt.now(timezone.utc).isoformat(),
        "note": "Пишет sync_train / collector — Next /tm /cw читают live без redeploy",
    }
    try:
        (KV_PUBLIC / "data" / "cache-bust.json").write_text(
            json.dumps(bust_doc, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        print(f"cache-bust.json → {tag}", flush=True)
    except Exception as e:
        print(f"cache-bust fail: {e}", flush=True)

    if INDEX.is_file():
        try:
            idx = json.loads(INDEX.read_text(encoding="utf-8"))
            idx["bust"] = tag
            INDEX.write_text(
                json.dumps(idx, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
            )
        except Exception as e:
            print(f"index bust fail: {e}", flush=True)
    app = KV_PUBLIC / "app.js"
    if app.is_file():
        try:
            text = app.read_text(encoding="utf-8")
            import re as _re

            text2, n = _re.subn(
                r'(DATA_VER\s*=\s*new URLSearchParams\(location\.search\)\.get\("v"\)\s*\|\|\s*")([^"]+)(")',
                rf"\g<1>{tag}\3",
                text,
                count=1,
            )
            if n:
                app.write_text(text2, encoding="utf-8")
                print(f"app.js DATA_VER → {tag}", flush=True)
        except Exception as e:
            print(f"app.js bust fail: {e}", flush=True)


def _atomic_json_write(path: Path, obj: object) -> None:
    """Write JSON via temp+replace so readers never see a half-written month file."""
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(
        json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    os.replace(tmp, path)


def upsert_month(match_meta: dict) -> None:
    month = match_meta["month"]  # YYYY-MM
    path = TRAIN / f"{month}.json"
    if path.is_file():
        data = json.loads(path.read_text(encoding="utf-8"))
    else:
        data = {
            "month": month,
            "title": f"BlackBerry — тренировочные матчи · {month}",
            "note": "Авто из логов TR1 (21:30–00:00 МСК, не Jensen*).",
            "matches": [],
        }
    matches = data.setdefault("matches", [])
    mid = match_meta["id"]
    matches = [m for m in matches if m.get("id") != mid]
    matches.append(match_meta["row"])
    matches.sort(key=_train_chrono_key)
    data["matches"] = matches
    _atomic_json_write(path, data)

    # Plaza is the match record. This JSON is the outward copy. Soft-fail keeps the copy.
    try:
        import canon_match_write as CANON  # noqa: WPS433

        src = str(match_meta["row"].get("source") or "")
        canon_src = "LOG" if "logs-auto" in src or "log" in src.lower() else "LOG"
        cid = CANON.upsert_train_row(
            month,
            match_meta["row"],
            players_path=PLAYERS / f"{mid}.json",
            source=canon_src,
        )
        if cid:
            print(f"canon TRAIN {mid} → {cid[:10]}…", flush=True)
    except Exception as e:
        print(f"canon TRAIN skip {mid}: {e}", flush=True)

    if INDEX.is_file():
        idx = json.loads(INDEX.read_text(encoding="utf-8"))
    else:
        idx = {"months": []}
    months = idx.setdefault("months", [])
    url = f"data/training/{month}.json"
    if not any(m.get("url") == url or m.get("id") == month for m in months):
        y, mo = month.split("-")
        months.insert(
            0,
            {
                "id": month,
                "year": int(y),
                "month": int(mo),
                "label": month,
                "url": url,
            },
        )
        _atomic_json_write(INDEX, idx)


def _players_doc_is_real(doc: dict) -> bool:
    """Reject empty/phantom auto rows (A/B 0-0, no roster) so orphans don't spam /tm."""
    team_a = doc.get("teamA") or []
    team_b = doc.get("teamB") or []
    players = doc.get("players") or doc.get("total") or []
    n = len(team_a) + len(team_b) + len(players)
    if n >= 12:
        return True
    side_a = doc.get("sideA") or {}
    side_b = doc.get("sideB") or {}
    ta = int(side_a.get("tickets") or doc.get("ticketsA") or 0)
    tb = int(side_b.get("tickets") or doc.get("ticketsB") or 0)
    winner = str(doc.get("winner") or "—").strip()
    if winner not in ("", "—", "-") and (ta > 0 or tb > 0):
        return True
    return False


def _month_row_is_phantom(m: dict) -> bool:
    """0-0 A/B without winner, or mutaha row whose players JSON is empty."""
    mid = str(m.get("id") or "")
    winner = str(m.get("winner") or "—").strip()
    ta = int(m.get("ticketsA") or 0)
    tb = int(m.get("ticketsB") or 0)
    if winner in ("", "—", "-") and ta == 0 and tb == 0:
        return True
    if mid.startswith("07-cslmutaha") or mid.startswith("07-mutahaskirmish"):
        p = PLAYERS / f"{mid}.json"
        if p.is_file():
            try:
                doc = json.loads(p.read_text(encoding="utf-8"))
            except Exception:
                return True
            if not _players_doc_is_real(doc):
                return True
        elif winner in ("", "—", "-") or (ta == 0 and tb == 0):
            return True
    return False


def purge_phantom_train_matches() -> int:
    """Drop empty/duplicate Mutaha phantoms (0-0, no roster) without touching real 4."""
    removed = 0
    drop_ids: set[str] = set()
    month_path = TRAIN / "2026-10.json"
    if month_path.is_file():
        data = json.loads(month_path.read_text(encoding="utf-8"))
        keep = []
        for m in data.get("matches") or []:
            mid = str(m.get("id") or "")
            if _month_row_is_phantom(m):
                if mid:
                    drop_ids.add(mid)
                removed += 1
                continue
            keep.append(m)
        data["matches"] = keep
        month_path.write_text(
            json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    # Also drop day-7 Mutaha player files that are empty even if not in month
    for path in list(PLAYERS.glob("07-cslmutaha*.json")) + list(
        PLAYERS.glob("07-mutahaskirmish*.json")
    ):
        mid = path.stem
        try:
            doc = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            doc = {}
        if mid in drop_ids or not _players_doc_is_real(doc):
            drop_ids.add(mid)
            path.unlink(missing_ok=True)
            removed += 1
            print(f"purge rm {path.name}", flush=True)
    if AUTO_MATCHES.is_file() and drop_ids:
        auto = json.loads(AUTO_MATCHES.read_text(encoding="utf-8"))
        auto2 = [
            am
            for am in (auto if isinstance(auto, list) else [])
            if str(am.get("id") or "") not in drop_ids
        ]
        AUTO_MATCHES.write_text(
            json.dumps(auto2, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    # Dedupe same-day same-score layers (Mutaha phantoms on 07/08/09…) —
    # keep the row that is in RP ledger / has timeMsk; drop the rest.
    if month_path.is_file():
        data = json.loads(month_path.read_text(encoding="utf-8"))
        ledger_ids: set[str] = set()
        for name in ("rp-ledger.json", "rp-ladder.json"):
            lp = TRAIN / name
            if not lp.is_file():
                continue
            try:
                for lm in json.loads(lp.read_text(encoding="utf-8")).get("matches") or []:
                    mid0 = str(lm.get("id") or "")
                    if mid0:
                        ledger_ids.add(mid0)
            except Exception:
                pass

        def _dup_sig(m: dict) -> tuple | None:
            mid = str(m.get("id") or "")
            ml = mid.lower()
            map_l = str(m.get("map") or "").lower()
            if not (
                "mutaha" in ml
                or "mutaha" in map_l
                or "mutahaskirmish" in ml
            ):
                return None
            day = m.get("day")
            if day is None:
                return None
            return (
                int(day),
                str(m.get("timeMsk") or m.get("time") or "").strip(),
                str(m.get("winner") or ""),
                int(m.get("ticketsA") or 0),
                int(m.get("ticketsB") or 0),
                str(m.get("map") or "").strip().lower(),
            )

        def _keep_score(m: dict) -> tuple:
            mid = str(m.get("id") or "")
            time = str(m.get("timeMsk") or m.get("time") or "").strip()
            has_time = 1 if time and time not in ("—", "-", "") else 0
            in_led = 1 if mid in ledger_ids else 0
            # higher suffix usually = later real ingest (09-cslmutaha-3 > -2)
            suf = 0
            if "-" in mid:
                tail = mid.rsplit("-", 1)[-1]
                if tail.isdigit():
                    suf = int(tail)
            return (in_led, has_time, suf)

        by_sig: dict[tuple, list[dict]] = {}
        for m in data.get("matches") or []:
            sig = _dup_sig(m)
            if sig is None:
                continue
            by_sig.setdefault(sig, []).append(m)

        for sig, group in by_sig.items():
            if len(group) < 2:
                continue
            group_sorted = sorted(group, key=_keep_score, reverse=True)
            keep_mid = str(group_sorted[0].get("id") or "")
            for m in group_sorted[1:]:
                mid = str(m.get("id") or "")
                if not mid or mid == keep_mid:
                    continue
                drop_ids.add(mid)
                p = PLAYERS / f"{mid}.json"
                if p.is_file():
                    p.unlink(missing_ok=True)
                removed += 1
                print(f"purge dup {mid} keep={keep_mid} {sig}", flush=True)

        keep = [
            m
            for m in (data.get("matches") or [])
            if str(m.get("id") or "") not in drop_ids
        ]
        data["matches"] = keep
        month_path.write_text(
            json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
        if AUTO_MATCHES.is_file() and drop_ids:
            auto = json.loads(AUTO_MATCHES.read_text(encoding="utf-8"))
            auto2 = [
                am
                for am in (auto if isinstance(auto, list) else [])
                if str(am.get("id") or "") not in drop_ids
            ]
            AUTO_MATCHES.write_text(
                json.dumps(auto2, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
            )
    if drop_ids:
        strip_ids_from_rp_files(drop_ids)
    return removed


def strip_ids_from_rp_files(drop_ids: set[str]) -> None:
    """Remove purged match ids from rp-ledger/rp-ladder and unwind ΔRP.

    Without this, incremental RP keeps phantom -5/-6 forever after month dedupe.
    """
    if not drop_ids:
        return
    for name in ("rp-ledger.json", "rp-ladder.json"):
        path = TRAIN / name
        if not path.is_file():
            continue
        try:
            doc = json.loads(path.read_text(encoding="utf-8"))
        except Exception as e:
            print(f"warn: strip rp {name}: {e}", flush=True)
            continue
        before = len(doc.get("matches") or [])
        doc["matches"] = [
            m
            for m in (doc.get("matches") or [])
            if str(m.get("id") or "") not in drop_ids
        ]
        for _pk, pl in list((doc.get("players") or {}).items()):
            if not isinstance(pl, dict):
                continue
            kept = []
            unwind = 0.0
            for hm in pl.get("matches") or []:
                mid = str(hm.get("id") or "")
                if mid in drop_ids:
                    try:
                        unwind += float(hm.get("net") or 0)
                    except (TypeError, ValueError):
                        pass
                    continue
                kept.append(hm)
            pl["matches"] = kept
            if unwind:
                try:
                    pl["rp"] = round(float(pl.get("rp") or 1000) - unwind, 1)
                except (TypeError, ValueError):
                    pass
        path.write_text(
            json.dumps(doc, ensure_ascii=False) + "\n", encoding="utf-8"
        )
        print(
            f"strip rp {name}: matches {before}→{len(doc.get('matches') or [])} "
            f"drop={sorted(drop_ids)[:8]}",
            flush=True,
        )


def _players_path(mid: str) -> Path:
    return PLAYERS / f"{mid}.json"


def _players_file_ok(mid: str) -> bool:
    """True when roster JSON exists and has a real team list."""
    path = _players_path(mid)
    if not path.is_file():
        return False
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return False
    return _players_doc_is_real(doc)


def _nick_key(n: str) -> str:
    return "".join(str(n or "").lower().split())


def _invalidate_train_profile_lines(nicks: list[str]) -> int:
    """Drop cached train history rows so profiles rebuild from players JSON."""
    keys = sorted({_nick_key(n) for n in nicks if str(n or "").strip()})
    if not keys:
        return 0
    try:
        import psycopg2  # noqa: WPS433
    except Exception as e:
        print(f"profile invalidate skip (no psycopg2): {e}", flush=True)
        return 0
    dsn = (os.environ.get("DATABASE_URL") or "").strip()
    if not dsn:
        _load_collector_env()
        dsn = (os.environ.get("DATABASE_URL") or "").strip()
    if not dsn:
        return 0
    cleared = 0
    try:
        conn = psycopg2.connect(dsn)
        cur = conn.cursor()
        for key in keys:
            cur.execute(
                'DELETE FROM "ProfileMatchLine" WHERE kind=%s AND "nickKey"=%s',
                ("train", key),
            )
            cleared += cur.rowcount or 0
            cur.execute(
                'DELETE FROM "ProfileMatchStamp" WHERE kind=%s AND "nickKey"=%s',
                ("train", key),
            )
        conn.commit()
        conn.close()
    except Exception as e:
        print(f"profile invalidate fail: {e}", flush=True)
        return 0
    # Готовый файл профиля не удаляем: страница должна открыть прошлый снимок,
    # пока фон перепишет файл после матча.
    stale = Path("/var/www/bb-squad-platform/data/cache/profiles/.stale")
    try:
        stale.parent.mkdir(parents=True, exist_ok=True)
        existing = set()
        if stale.is_file():
            existing = {
                line.strip().lower()
                for line in stale.read_text(encoding="utf-8", errors="replace").splitlines()
                if line.strip()
            }
        with stale.open("a", encoding="utf-8") as fh:
            for nick in nicks:
                name = str(nick or "").strip()
                if not name or name.lower() in existing:
                    continue
                fh.write(name + "\n")
                existing.add(name.lower())
    except OSError as e:
        print(f"profile stale queue fail: {e}", flush=True)
    return cleared


def _heal_angel_scoreboard(mid: str) -> None:
    """Дописать [BB]/〔 A 〕 на табло по Steam+тегу (если combat/лог их видит)."""
    try:
        import heal_angel_scoreboard_sides as HAS  # noqa: WPS433

        team_map = HAS.angel_team_map(mid)
        if not team_map:
            return
        paths = HAS.players_paths(mid)
        if not paths:
            return
        primary = paths[0]
        doc = json.loads(primary.read_text(encoding="utf-8"))
        new_doc, notes = HAS.heal_doc(mid, doc, team_map)
        if notes == ["no angel rows to insert"] or new_doc is doc:
            return
        text = json.dumps(new_doc, ensure_ascii=False, indent=2) + "\n"
        for p in paths:
            p.write_text(text, encoding="utf-8")
        print(f"angel-tag heal {mid}: {'; '.join(notes)}", flush=True)
    except Exception as e:
        print(f"angel-tag heal skip {mid}: {e}", flush=True)


def _write_players_doc(mid: str, players_doc: dict) -> Path:
    """Atomic roster write — must succeed before calendar upsert.

    Refuse clobbering a live roster with a different map on the same short id
    (e.g. Oct Mutaha RAAS vs Nov Mutaha Skirmish both as 02-mutaha).
    """
    PLAYERS.mkdir(parents=True, exist_ok=True)
    path = _players_path(mid)
    if path.is_file() and _players_file_ok(mid):
        try:
            old = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            old = None
        if isinstance(old, dict):
            old_map = str(old.get("map") or "").strip().lower()
            new_map = str(players_doc.get("map") or "").strip().lower()
            if old_map and new_map and old_map != new_map:
                # Prefer Skirmish/calendar live over stale RAAS (or any other layer).
                print(
                    f"players write skip {mid}: keep existing map={old.get('map')!r}, "
                    f"refuse {players_doc.get('map')!r}",
                    flush=True,
                )
                return path
    _atomic_json_write(path, players_doc)
    if not _players_file_ok(mid):
        raise RuntimeError(f"players write invalid: {path}")
    # Одинаковые ники (angel) → Steam + клан-тег на табло, не одна склеенная строка.
    _heal_angel_scoreboard(mid)
    # Тренировки: всегда блок balance (Steam Squad hours) в players JSON.
    _enrich_train_steam_balance(path, mid)
    return path


def _enrich_train_steam_balance(path: Path, mid: str) -> None:
    """Пишет balance + steamHours. Ошибка Steam не ломает sync катки."""
    try:
        import match_steam_balance as MSB  # noqa: WPS433

        key = MSB.load_steam_key()
        if not key:
            print(f"balance skip {mid}: no STEAM_API_KEY", flush=True)
            return
        info = MSB.enrich_doc(path, key)
        print(
            f"balance OK {mid}: A={info.get('a')} B={info.get('b')} "
            f"known={info.get('aKnown')}/{info.get('bKnown')}",
            flush=True,
        )
    except Exception as e:
        print(f"balance skip {mid}: {e}", flush=True)


def rebuild_players_doc_from_log(
    mid: str,
    *,
    log_path: Path,
    start: datetime,
    end: datetime,
    layer: str,
    row: dict | None,
    aliases: dict[str, str],
    server_key: str = "TR1",
) -> dict | None:
    """Rebuild teamA/teamB roster from a pinned (or live) log window."""
    if start.tzinfo is None:
        start = start.replace(tzinfo=timezone.utc)
    if end.tzinfo is None:
        end = end.replace(tzinfo=timezone.utc)
    row = row or {}
    try:
        idx = R.index_log_combat(log_path, aliases)
    except Exception as e:
        print(f"heal index fail {mid}: {e}", flush=True)
        return None
    steam = dict(idx.get("steam_to_nick") or {})
    discovered = R.discover_matches([log_path], min_sec=3 * 60)
    hit = None
    for m in discovered:
        ms = m["start"]
        if ms.tzinfo is None:
            ms = ms.replace(tzinfo=timezone.utc)
        if abs((ms - start).total_seconds()) <= 180:
            hit = m
            break
    faction_to_team = (hit or {}).get("factionToTeam") or {}
    if not faction_to_team:
        faction_to_team = {
            str(row.get("factionA") or "A"): "1",
            str(row.get("factionB") or "B"): "2",
        }
    teams = R.teams_in_window(idx, start, end, faction_to_team)
    dies, die_noks = R.dies_in_window(idx, start, end, steam, aliases)
    wounds = R.noks_covering_kills(
        R.wounds_in_window(idx, start, end, steam, aliases),
        dies,
        die_noks,
    )
    revives = R.revives_in_window(idx, start, end)
    disp = {R.canon_key(n, aliases): n for n in steam.values()}
    prepare_angel_split_roster(
        idx=idx,
        dies=dies,
        wounds=wounds,
        revives=revives,
        teams=teams,
        disp=disp,
        aliases=aliases,
        steam_to_nick=steam,
    )
    team_a, team_b = agg_players(dies, wounds, revives, teams, disp, aliases=aliases)
    stamp_vehicle_kills(
        team_a,
        team_b,
        idx=idx,
        start=start,
        end=end,
        steam=steam,
        aliases=aliases,
        teams=teams,
        disp=disp,
        dies=dies,
        wounds=wounds,
        revives=revives,
    )
    if len(team_a) + len(team_b) < 12:
        print(
            f"heal thin roster {mid}: players={len(team_a)+len(team_b)} dies={len(dies)}",
            flush=True,
        )
        return None
    t1 = int(row.get("ticketsA") or (hit or {}).get("score1") or 0)
    t2 = int(row.get("ticketsB") or (hit or {}).get("score2") or 0)
    winner_team = str((hit or {}).get("winnerTeam") or "")
    if not winner_team:
        if t1 > t2:
            winner_team = "1"
        elif t2 > t1:
            winner_team = "2"
    f1 = next(
        (f for f, t in faction_to_team.items() if str(t) == "1"),
        str(row.get("factionA") or "A"),
    )
    f2 = next(
        (f for f, t in faction_to_team.items() if str(t) == "2"),
        str(row.get("factionB") or "B"),
    )
    winner = (
        f1
        if winner_team == "1"
        else f2
        if winner_team == "2"
        else str(row.get("winner") or "—")
    )
    for p in team_a:
        p["team"] = f1
        p["won"] = winner_team == "1"
    for p in team_b:
        p["team"] = f2
        p["won"] = winner_team == "2"
    stamp_squad_creators(team_a, idx.get("squad_opens") or [], start, end, aliases)
    stamp_squad_creators(team_b, idx.get("squad_opens") or [], start, end, aliases)
    dur_sec = max(0, int((end - start).total_seconds()))
    h, rem = divmod(dur_sec, 3600)
    mi, s = divmod(rem, 60)
    duration = f"{h:02d}:{mi:02d}:{s:02d}" if h else f"{mi:02d}:{s:02d}"
    import bb_alerts as AL  # noqa: WPS433

    server_label = AL.train_server_label(server_key) or f"BlackBerry ({server_key})"
    return {
        "matchId": mid,
        "map": layer,
        "mode": layer_mode(f"{layer} {mid}"),
        "server": server_label,
        "serverKey": server_key,
        "duration": duration or str(row.get("duration") or "—"),
        "winner": winner,
        "sideA": {"name": f1, "tickets": t1},
        "sideB": {"name": f2, "tickets": t2},
        "note": f"Авто из логов {server_key} (heal roster)",
        "source": f"{server_key.lower()}-logs-auto",
        "teamA": team_a,
        "teamB": team_b,
    }


def heal_missing_player_rosters(aliases: dict[str, str] | None = None) -> int:
    """
    Reverse orphan: month/auto says the match exists, but players/{id}.json is gone.
    Rebuild roster from pinned log so profiles stop looking empty.
    """
    aliases = aliases or load_aliases()
    auto_by_id: dict[str, dict] = {}
    if AUTO_MATCHES.is_file():
        try:
            for am in json.loads(AUTO_MATCHES.read_text(encoding="utf-8")) or []:
                mid0 = str(am.get("id") or "")
                if mid0 and not am.get("skip"):
                    auto_by_id[mid0] = am
        except Exception:
            pass

    healed = 0
    gaps = 0
    for month_path in sorted(TRAIN.glob("????-??.json")):
        try:
            data = json.loads(month_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        changed = False
        for row in data.get("matches") or []:
            if not isinstance(row, dict):
                continue
            mid = str(row.get("id") or "").strip()
            if not mid or mid.endswith("-skip"):
                continue
            status = str(row.get("status") or "done").lower()
            # no-stats = already tried, no pinned log — stop retry spam
            if status in ("cancel", "move", "upcoming", "no-stats"):
                continue
            if _players_file_ok(mid):
                if status in ("pending-stats", "pending"):
                    row["status"] = "done"
                    changed = True
                continue

            gaps += 1
            am = auto_by_id.get(mid) or {}
            log_name = str(am.get("log") or "")
            log_path = CACHE / log_name if log_name else None
            if log_path is None or not log_path.is_file():
                cand = CACHE / f"TR1-{month_path.stem}-{mid}.log"
                # also try serverKey prefix from row
                sk = str(row.get("serverKey") or am.get("serverKey") or "TR1")
                date_ymd = str(am.get("date") or "")
                if not date_ymd and row.get("day"):
                    date_ymd = f"{month_path.stem[:4]}-{month_path.stem[5:7]}-{int(row['day']):02d}"
                alt = CACHE / f"{sk}-{date_ymd}-{mid}.log" if date_ymd else None
                for c in (cand, alt):
                    if c is not None and c.is_file():
                        log_path = c
                        break
            start = end = None
            try:
                if am.get("start"):
                    start = datetime.fromisoformat(str(am["start"]).replace("Z", "+00:00"))
                elif row.get("startUtc"):
                    start = datetime.fromisoformat(str(row["startUtc"]).replace("Z", "+00:00"))
                if am.get("end"):
                    end = datetime.fromisoformat(str(am["end"]).replace("Z", "+00:00"))
                elif row.get("endUtc"):
                    end = datetime.fromisoformat(str(row["endUtc"]).replace("Z", "+00:00"))
            except Exception:
                start = end = None
            layer = str(am.get("map") or row.get("map") or "")
            server_key = str(am.get("serverKey") or row.get("serverKey") or "TR1")
            doc = None
            if log_path and log_path.is_file() and start and end:
                doc = rebuild_players_doc_from_log(
                    mid,
                    log_path=log_path,
                    start=start,
                    end=end,
                    layer=layer,
                    row=row,
                    aliases=aliases,
                    server_key=server_key,
                )
            if doc is None:
                # No pinned log / window → permanently unhealable until log appears.
                # Silent: alerting here spammed Telegram for dozens of old October holes.
                row["status"] = "no-stats"
                row["note"] = "нет players JSON и pinned-лога — стата недоступна"
                changed = True
                print(f"heal FAIL {mid}: no roster → no-stats (log={log_path})", flush=True)
                continue

            try:
                _write_players_doc(mid, doc)
            except Exception as e:
                print(f"heal write fail {mid}: {e}", flush=True)
                continue
            nicks = [
                str(p.get("nick") or "")
                for p in (doc.get("teamA") or []) + (doc.get("teamB") or [])
            ]
            _invalidate_train_profile_lines(nicks)
            row["status"] = "done"
            row["playersUrl"] = f"data/training/players/{mid}.json"
            row["source"] = doc.get("source") or row.get("source") or "tr1-logs-auto"
            changed = True
            healed += 1
            # re-publish canon for this row
            try:
                upsert_month(
                    {"id": mid, "month": month_path.stem, "row": dict(row)}
                )
            except Exception as e:
                print(f"heal upsert skip {mid}: {e}", flush=True)
            try:
                import bb_alerts as AL  # noqa: WPS433

                AL.train_roster_gap(
                    match_id=mid,
                    map_name=layer,
                    reason="восстановили players JSON из pinned-лога",
                    healed=True,
                )
            except Exception:
                pass
            print(
                f"heal OK {mid}: teamA={len(doc.get('teamA') or [])} "
                f"teamB={len(doc.get('teamB') or [])}",
                flush=True,
            )
        if changed:
            # upsert_month already rewrote the month for healed ids; still dump
            # pending-stats flags for failures in one pass.
            data["matches"] = data.get("matches") or []
            _atomic_json_write(month_path, data)

    if gaps:
        print(f"heal_missing_player_rosters: gaps={gaps} healed={healed}", flush=True)
    return healed


def reconcile_orphan_player_files() -> int:
    """
    If players/{id}.json exists but month JSON lost the row (rsync/github wipe),
    restore the calendar row from the players doc. Prevents silent gaps like 06-cslmutaha.
    Never restore empty/phantom docs (no roster + 0-0 tickets).
    """
    auto_by_id: dict[str, dict] = {}
    if AUTO_MATCHES.is_file():
        try:
            for am in json.loads(AUTO_MATCHES.read_text(encoding="utf-8")) or []:
                mid0 = str(am.get("id") or "")
                if mid0 and not am.get("skip"):
                    auto_by_id[mid0] = am
        except Exception:
            pass

    present: set[str] = set()
    for month_path in TRAIN.glob("????-??.json"):
        try:
            data = json.loads(month_path.read_text(encoding="utf-8"))
        except Exception:
            continue
        for x in data.get("matches") or []:
            mid0 = str(x.get("id") or "")
            if mid0:
                present.add(mid0)

    restored = 0
    for path in sorted(PLAYERS.glob("*.json")):
        mid = path.stem
        if mid.endswith("-skip") or mid.startswith("_") or mid in present:
            continue
        m = re.match(r"^(\d{1,2})-", mid)
        if not m:
            continue
        day = int(m.group(1))
        try:
            doc = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            continue
        if not _players_doc_is_real(doc):
            print(f"reconcile skip empty {mid}", flush=True)
            continue

        time_msk = "—"
        month_key = None
        start_utc: datetime | None = None
        am = auto_by_id.get(mid)
        if am and am.get("start"):
            try:
                start = datetime.fromisoformat(str(am["start"]).replace("Z", "+00:00"))
                if start.tzinfo is None:
                    start = start.replace(tzinfo=timezone.utc)
                start_utc = start
                msk = start + timedelta(hours=3)
                time_msk = msk.strftime("%H:%M")
                month_key = f"{msk.year:04d}-{msk.month:02d}"
            except Exception:
                pass
        if not month_key:
            # fallback: newest month file. A day still in the future
            # (29-… restored on 2 Nov) belongs to the previous month,
            # not to the open one — otherwise the board shows 29.11.
            months = sorted(TRAIN.glob("????-??.json"), reverse=True)
            month_key = months[0].stem if months else None
            if month_key:
                today = datetime.now(timezone.utc) + timedelta(hours=3)
                y, mo = map(int, month_key.split("-")[:2])
                if (y, mo, day) > (today.year, today.month, today.day):
                    month_key = f"{y - 1:04d}-12" if mo == 1 else f"{y:04d}-{mo - 1:02d}"
        if not month_key:
            continue

        # Never resurrect CW layers into training (AVG AlBasras leak 10.10).
        sk = str(doc.get("serverKey") or "")
        layer = str(doc.get("map") or "")
        if start_utc is None and month_key and time_msk != "—":
            try:
                y, mo = map(int, month_key.split("-")[:2])
                hh, mm = map(int, time_msk.split(":")[:2])
                start_utc = datetime(y, mo, day, hh, mm, tzinfo=timezone.utc) - timedelta(
                    hours=3
                )
            except Exception:
                start_utc = None
        if start_utc is not None:
            cw_hit = layer_is_cw_slot(start_utc, layer, sk)
            if cw_hit:
                try:
                    path.unlink()
                except OSError:
                    pass
                print(
                    f"reconcile drop CW orphan {mid} → {cw_hit.get('id')} vs {cw_hit.get('opp')}",
                    flush=True,
                )
                continue

        side_a = doc.get("sideA") or {}
        side_b = doc.get("sideB") or {}
        # Same round already filed under another id (29-hotdropyehoriv and -3/-5).
        target_path = TRAIN / f"{month_key}.json"
        if target_path.is_file():
            try:
                already = json.loads(target_path.read_text(encoding="utf-8")).get("matches") or []
            except Exception:
                already = []
            ta = int(side_a.get("tickets") or 0)
            tb = int(side_b.get("tickets") or 0)
            dur = str(doc.get("duration") or "")
            layer_name = str(doc.get("map") or "")
            if any(
                str(row.get("id") or "") != mid
                and int(row.get("day") or 0) == day
                and str(row.get("map") or "") == layer_name
                and int(row.get("ticketsA") or -1) == ta
                and int(row.get("ticketsB") or -1) == tb
                and str(row.get("duration") or "") == dur
                for row in already
            ):
                print(f"reconcile skip duplicate {mid}", flush=True)
                continue
        row = {
            "id": mid,
            "day": day,
            "timeMsk": time_msk,
            "map": doc.get("map") or "—",
            "mode": (
                layer_mode(str(doc.get("map") or "") + " " + mid)
                if ("FCL" in (str(doc.get("map") or "") + mid).upper() or "CSL" in str(doc.get("map") or "").upper())
                else (doc.get("mode") or layer_mode(str(doc.get("map") or "")))
            ),
            "size": "—",
            "server": doc.get("server") or "BlackBerry 1 (TR1)",
            "duration": doc.get("duration") or "—",
            "factionA": side_a.get("name") or "A",
            "ticketsA": int(side_a.get("tickets") or 0),
            "factionB": side_b.get("name") or "B",
            "ticketsB": int(side_b.get("tickets") or 0),
            "winner": doc.get("winner") or "—",
            "status": "done",
            "playersUrl": f"data/training/players/{mid}.json",
            "source": doc.get("source") or "tr1-logs-auto",
            "note": "reconcile orphan players JSON → month",
        }
        upsert_month({"id": mid, "month": month_key, "row": row})
        restored += 1
        print(f"reconcile +{mid} → {month_key}", flush=True)
    return restored


def main() -> int:
    # Fruit Strike 31.10: nothing goes into training — tournament only.
    if os.environ.get("BB_SKIP_TRAIN_SYNC", "").strip().lower() in ("1", "true", "yes"):
        print("BB_SKIP_TRAIN_SYNC=1 — skip training digitize", flush=True)
        return 0
    msk_today = (datetime.now(timezone.utc) + timedelta(hours=3)).date().isoformat()
    if msk_today == "2026-10-31":
        print("tournament day 2026-10-31 — skip training digitize", flush=True)
        return 0
    aliases = load_aliases()
    print("=== sync TR1 logs ===", flush=True)
    heal_month_files_from_siblings()
    n_purge = purge_phantom_train_matches()
    if n_purge:
        print(f"purged phantom train rows/files: {n_purge}", flush=True)
        bump_cache_bust()
    n_rec = reconcile_orphan_player_files()
    if n_rec:
        print(f"reconciled orphan player files: {n_rec}", flush=True)
        bump_cache_bust()
    n_heal = heal_missing_player_rosters(aliases)
    if n_heal:
        print(f"healed missing player rosters: {n_heal}", flush=True)
        bump_cache_bust()
        publish_live_mirrors()
    import bb_log_fleet as FLEET
    import train_archive_input as ARCH
    from siphon_slice_matches import archive_root

    _load_collector_env()
    log_archive = archive_root(os.environ)
    discovery, archived = ARCH.load_training_archive(log_archive)
    logs = sync_tr1_logs_via_ssh()
    if not logs:
        logs = sorted(CACHE.glob("*.log"))
    if not logs and not discovery:
        print("no training logs or archive discovery", flush=True)
        return 0
    # Discover only recent / live-ish logs. Старые 100–270MB «слайсы» (копии
    # всего SquadGame.log под чужим именем) убивают cron на десятки минут и
    # копят параллельные синки — карта уже сыграна, а в истории ещё пусто.
    cutoff = datetime.now(timezone.utc) - timedelta(days=LOOKBACK_DAYS)
    recent_logs: list[Path] = []
    for p in logs:
        name = p.name
        try:
            mtime = datetime.fromtimestamp(p.stat().st_mtime, tz=timezone.utc)
        except OSError:
            continue
        if name == "SquadGame.log" or name.startswith("SquadGame.log"):
            # Live log stays eligible a bit longer; bloated backups and an
            # unrotated live file of several hundred MB stall the site.
            limit = 180_000_000 if name == "SquadGame.log" else 80_000_000
            if p.stat().st_size <= limit:
                recent_logs.append(p)
            continue
        # TR1-2026.11.04-04-albasrah.log → date in name
        m = re.search(r"(20\d{2})[.\-](\d{2})[.\-](\d{2})", name)
        if m:
            try:
                d0 = datetime(
                    int(m.group(1)), int(m.group(2)), int(m.group(3)), tzinfo=timezone.utc
                )
            except ValueError:
                d0 = None
            if d0 and d0 >= cutoff - timedelta(days=1):
                # skip bloated full-log copies pretending to be match pins
                if p.stat().st_size > 80_000_000:
                    continue
                recent_logs.append(p)
                continue
        if mtime >= cutoff and p.stat().st_size <= 80_000_000:
            recent_logs.append(p)
    logs = sorted(set(recent_logs), key=lambda x: x.name)
    print(f"TR1 logs: {len(logs)} {[p.name for p in logs[:8]]}", flush=True)

    # 3 min, not the public 8 min floor: a full 8×8 after midnight can end
    # in 6–9 minutes. Smoke breaks still die on the roster check below.
    by_server: dict[str, list[Path]] = {}
    for log in logs:
        by_server.setdefault(FLEET.infer_server_from_path(log), []).append(log)
    discovered = ARCH.merge_training_matches(
        [m for server_logs in by_server.values()
         for m in R.discover_matches(server_logs, min_sec=3 * 60, prefer_scored=True)],
        archived,
        FLEET.infer_server_from_path,
    )
    auto: list[dict] = []
    if AUTO_MATCHES.is_file():
        try:
            auto = json.loads(AUTO_MATCHES.read_text(encoding="utf-8"))
            if not isinstance(auto, list):
                auto = []
        except Exception:
            auto = []
    known_ids = {m.get("id") for m in auto} | existing_month_ids()
    anchors = existing_start_anchors()

    cw_windows = load_cw_slot_windows()
    added = 0
    cw_new = 0
    excluded_from_grind = set()
    canon_ready = {}

    def confirm_archived(event_key, match, month, row):
        if not match.get("serverKey"):
            return
        mid = str(row["id"])
        try:
            same_score = sorted((int(row["ticketsA"]), int(row["ticketsB"]))) == sorted(
                (match["score1"], match["score2"])
            )
        except (KeyError, TypeError, ValueError):
            same_score = False
        if not same_score:
            print(f"archive score conflicts with calendar {mid}", flush=True)
            return
        try:
            import canon_match_write as CANON

            if CANON.confirm_archived_training(
                month, row, _players_path(mid),
                server=event_key[0], start=match["start"], end=match["end"],
            ):
                canon_ready[event_key] = mid
        except Exception as e:
            print(f"archive canon pending {mid}: {e}", flush=True)

    for m in discovered:
        start: datetime = m["start"]
        end: datetime = m["end"]
        if start.tzinfo is None:
            start = start.replace(tzinfo=timezone.utc)
            end = end.replace(tzinfo=timezone.utc)
        if start < cutoff:
            continue
        # Час не решает. Нет слота в календаре КВ — это тренировка (проверка ниже).
        layer = str(m.get("layer") or m.get("map") or "")
        if R.is_seed_layer(layer, str(m.get("level") or "")):
            continue
        dur_s = (end - start).total_seconds()
        # Короче 3 минут — смена слоя в любой час.
        # После 00:00 длина не решает: катка доиграна, если ниже есть
        # победитель, тикеты, ≥12 игроков и ≥25 смертей.
        # До полуночи короткий раунд без победителя — не катка.
        if dur_s < 3 * 60:
            continue
        if (
            dur_s <= 10 * 60
            and not post_midnight_msk(start)
            and not str(m.get("winnerTeam") or "")
        ):
            continue

        start_iso = start.isoformat()
        log_path = Path(m["logPath"]) if m.get("logPath") else CACHE / m.get("log", "")
        if not log_path.is_file():
            continue
        server_key = m.get("serverKey") or FLEET.infer_server_from_path(log_path)
        if not re.fullmatch(r"TR[1-5]", server_key):
            continue
        event_key = (server_key, start_iso)
        # CW check before training duplicates — иначе уже залитый КВ-слой навсегда
        # останется «тренировкой» и не попадёт под skip.
        cw_hit = layer_is_cw_slot(start, layer, server_key, cw_windows)
        if cw_hit:
            excluded_from_grind.add(event_key)
            # Drop any prior non-skip auto row for this start (CW leak cleanup).
            auto[:] = [
                a
                for a in auto
                if not (
                    str(a.get("start") or "") == start_iso and not a.get("skip")
                    and str(a.get("serverKey") or "TR1").upper() == server_key
                )
            ]
            skip_id = f"cw-skip-{cw_hit.get('id') or 'slot'}-{start.strftime('%H%M%S')}"
            if not any(a.get("id") == skip_id for a in auto):
                cw_new += 1
                auto.append(
                    {
                        "id": skip_id,
                        "map": layer,
                        "date": (start + timedelta(hours=3)).strftime("%Y-%m-%d"),
                        "log": log_path.name,
                        "serverKey": server_key,
                        "start": start_iso,
                        "end": end.isoformat(),
                        "skip": True,
                        "note": (
                            f"КВ-слот {cw_hit.get('id')} vs {cw_hit.get('opp')} "
                            f"— не тренировка (source=tr-train-skip-cw)"
                        ),
                    }
                )
            print(
                f"skip CW layer {layer} → {cw_hit.get('id')} vs {cw_hit.get('opp')} {start_iso}",
                flush=True,
            )
            continue

        # Старый skip «это КВ» не должен навсегда прятать тренировку,
        # если карта потом не совпала со слотом (Mutaha RAAS ≠ Mutaha PAAS).
        stale_cw = [
            a
            for a in auto
            if a.get("skip")
            and str(a.get("start") or "") == start_iso
            and str(a.get("serverKey") or "TR1").upper() == server_key
            and "tr-train-skip-cw" in str(a.get("note") or "")
        ]
        if stale_cw:
            drop = {id(a) for a in stale_cw}
            auto[:] = [a for a in auto if id(a) not in drop]

        msk = training_evening_msk(start)
        stem = _map_stem(layer)
        existing = nearby_training_row(server_key, stem, start, anchors)
        if existing:
            month, existing_row = existing
            mid = str(existing_row["id"])
            if _players_file_ok(mid):
                confirm_archived(event_key, m, month, existing_row)
                continue
            print(f"re-open {mid}: id known but missing players JSON", flush=True)
        else:
            month = f"{msk.year:04d}-{msk.month:02d}"
            mid = match_id_for({**m, "start": start}, used_ids=known_ids)

        t1 = m.get("score1")
        t2 = m.get("score2")
        winner_team = str(m.get("winnerTeam") or "")
        if winner_team not in ("1", "2") or t1 is None or t2 is None or not (t1 or t2):
            print(f"skip no-result {layer} tickets={t1}/{t2} {start_iso}", flush=True)
            continue

        idx = R.index_log_combat(log_path, aliases)
        steam = dict(idx.get("steam_to_nick") or {})
        faction_to_team = m.get("factionToTeam") or {}
        teams = R.teams_in_window(idx, start, end, faction_to_team)
        dies, die_noks = R.dies_in_window(idx, start, end, steam, aliases)
        wounds = R.noks_covering_kills(
            R.wounds_in_window(idx, start, end, steam, aliases),
            dies,
            die_noks,
        )
        revives = R.revives_in_window(idx, start, end)
        disp = {R.canon_key(n, aliases): n for n in steam.values()}
        prepare_angel_split_roster(
            idx=idx,
            dies=dies,
            wounds=wounds,
            revives=revives,
            teams=teams,
            disp=disp,
            aliases=aliases,
            steam_to_nick=steam,
        )
        team_a, team_b = agg_players(
            dies, wounds, revives, teams, disp, aliases=aliases
        )
        stamp_vehicle_kills(
            team_a,
            team_b,
            idx=idx,
            start=start,
            end=end,
            steam=steam,
            aliases=aliases,
            teams=teams,
            disp=disp,
            dies=dies,
            wounds=wounds,
            revives=revives,
        )

        # Перекур / пустая катка: мало игроков или почти нет give-up (Yehorivka 06.10).
        n_players = len(team_a) + len(team_b)
        n_dies = len(dies) if isinstance(dies, list) else 0
        if n_players < 12 or n_dies < 25:
            # Не пишем в known_starts: при players=0 часто виноват неполный
            # кэш лога / параллельный синк. Следующий прогон должен переоткрыть.
            print(
                f"skip thin {layer} players={n_players} dies={n_dies} {start_iso}",
                flush=True,
            )
            if m.get("serverKey"):
                excluded_from_grind.add(event_key)
            continue

        dur_sec = int((end - start).total_seconds())
        h, rem = divmod(dur_sec, 3600)
        mi, s = divmod(rem, 60)
        duration = f"{h:02d}:{mi:02d}:{s:02d}" if h else f"{mi:02d}:{s:02d}"

        ftt = m.get("factionToTeam") or {}
        f1 = next((f for f, t in ftt.items() if str(t) == "1"), "A")
        f2 = next((f for f, t in ftt.items() if str(t) == "2"), "B")
        winner = f1 if winner_team == "1" else f2 if winner_team == "2" else "—"
        # team/won на каждом игроке — как в ручных JSON (история «Победа/Поражение»)
        for p in team_a:
            p["team"] = f1
            p["won"] = winner_team == "1"
        for p in team_b:
            p["team"] = f2
            p["won"] = winner_team == "2"
        stamp_squad_creators(
            team_a, idx.get("squad_opens") or [], start, end, aliases
        )
        stamp_squad_creators(
            team_b, idx.get("squad_opens") or [], start, end, aliases
        )

        import bb_alerts as AL  # noqa: WPS433

        server_label = AL.train_server_label(server_key) or "BlackBerry 1 (TR1)"
        players_doc = {
            "matchId": mid,
            "map": layer,
            "mode": layer_mode(f"{layer} {mid}"),
            "server": server_label,
            "serverKey": server_key,
            "duration": duration,
            "winner": winner,
            "sideA": {"name": f1, "tickets": int(t1 or 0)},
            "sideB": {"name": f2, "tickets": int(t2 or 0)},
            "note": f"Авто из логов {server_key}",
            "source": f"{server_key.lower()}-logs-auto",
            "teamA": team_a,
            "teamB": team_b,
        }
        # Atomic: roster file FIRST, calendar/auto only after it is valid.
        try:
            _write_players_doc(mid, players_doc)
        except Exception as e:
            print(f"skip calendar {mid}: players write failed: {e}", flush=True)
            try:
                import bb_alerts as AL  # noqa: WPS433

                AL.train_roster_gap(
                    match_id=mid,
                    map_name=layer,
                    reason=f"не записали players JSON: {e}",
                    healed=False,
                )
            except Exception:
                pass
            continue

        row = {
            "id": mid,
            "day": msk.day,
            "timeMsk": msk.strftime("%H:%M"),
            "map": layer,
            "mode": players_doc["mode"],
            "size": "—",
            "server": players_doc["server"],
            "duration": duration,
            "factionA": f1,
            "ticketsA": int(t1 or 0),
            "factionB": f2,
            "ticketsB": int(t2 or 0),
            "winner": winner,
            "status": "done",
            "playersUrl": f"data/training/players/{mid}.json",
            "source": f"{server_key.lower()}-logs-auto",
            "serverKey": server_key,
            "startUtc": start.isoformat(),
            "endUtc": end.isoformat(),
        }
        upsert_month({"id": mid, "month": month, "row": row})
        confirm_archived(event_key, m, month, row)
        _invalidate_train_profile_lines(
            [str(p.get("nick") or "") for p in team_a + team_b]
        )

        # Always pin away from rotating live log → stable name for RP rebuild.
        import train_rp_guard as TRG  # noqa: WPS433

        date_ymd = msk.strftime("%Y-%m-%d")
        log_name = TRG.pin_match_log(
            log_path, mid, date_ymd, dest_cache=CACHE, server=server_key
        )

        auto[:] = [a for a in auto if a.get("id") != mid]
        auto.append(
            {
                "id": mid,
                "map": layer,
                "date": date_ymd,
                "log": log_name,
                "start": start_iso,
                "end": end.isoformat(),
                "logPinned": True,
                "serverKey": server_key,
            }
        )
        known_ids.add(mid)
        anchors.append((server_key, stem, start, month, row))
        added += 1
        print(f"+ train {mid} {layer} {duration}", flush=True)
        try:
            import bb_alerts as AL  # noqa: WPS433

            AL.map_ingested(
                server=server_key,
                match_id=mid,
                map_name=layer,
                score=f"{int(t1 or 0)}–{int(t2 or 0)}",
                kind="тренировка",
                players=len(team_a) + len(team_b),
            )
        except Exception as e:
            print(f"alert map_ingested skip: {e}", flush=True)

    _atomic_json_write(AUTO_MATCHES, auto)
    print(f"done added={added} auto_matches={len(auto)}", flush=True)

    import train_rp_guard as TRG  # noqa: WPS433

    # Re-pin any auto rows still pointing at rotating logs (old entries).
    for am in auto:
        if not isinstance(am, dict) or am.get("skip"):
            continue
        mid = str(am.get("id") or "")
        log_n = str(am.get("log") or "")
        date_ymd = str(am.get("date") or "")
        if not mid or not date_ymd:
            continue
        srv = str(am.get("serverKey") or "") or None
        if TRG.is_rotating_log_name(log_n) or not am.get("logPinned"):
            src = TRG.resolve_match_log(log_n, mid=mid, date_ymd=date_ymd, server=srv)
            if src is None:
                import bb_log_fleet as FLEET  # noqa: WPS433

                for s in FLEET.train_servers() or ["TR1", "TR2", "TR3"]:
                    live = FLEET.server_cache(s) / "SquadGame.log"
                    if live.is_file():
                        src = live
                        srv = s
                        break
            if src is not None:
                am["log"] = TRG.pin_match_log(
                    src, mid, date_ymd, dest_cache=CACHE, server=srv
                )
                am["logPinned"] = True
                if srv:
                    am["serverKey"] = srv
    _atomic_json_write(AUTO_MATCHES, auto)

    # Always re-bind calendar pins before RP drain (closes id gaps).
    try:
        pinned = TRG.ensure_auto_from_calendar_pins(TRAIN)
        if pinned:
            print(f"ensure_auto pins +{len(pinned)}: {pinned[:12]}", flush=True)
    except Exception as e:
        print(f"ensure_auto pins skip: {e}", flush=True)

    # Post-ingest heal: catch anything written mid-run without a roster.
    n_heal_end = heal_missing_player_rosters(aliases)
    if n_heal_end:
        print(f"post-ingest healed player rosters: {n_heal_end}", flush=True)
        added = max(added, 1)

    # Проход по тегам: OCR/старые JSON без Steam — дописать [BB]/〔 A 〕 angel.
    try:
        since = (
            datetime.now(timezone.utc) + timedelta(hours=3) - timedelta(days=LOOKBACK_DAYS)
        ).date().isoformat()
        import heal_angel_scoreboard_sides as HAS  # noqa: WPS433

        ids = HAS.month_match_ids(since)
        for mid in ids:
            _heal_angel_scoreboard(mid)
        if ids:
            print(f"angel-tag sweep since {since}: {len(ids)} matches", flush=True)
    except Exception as e:
        print(f"angel-tag sweep skip: {e}", flush=True)

    # Тренировочный RP выключен с 26.10. Катку публикуем, очередь RP не трогаем.
    if added or n_heal or n_heal_end:
        bump_cache_bust()
        publish_live_mirrors()

    # Only certify archive rounds after the public mirror and canonical roster.
    if discovery:
        night_rows = []
        for r in archived:
            k = (r["server"], r["start"])
            row = {field: r[field] for field in ("key", "server", "start", "end")}
            if k in excluded_from_grind:
                row["excluded"] = True
            elif mid := canon_ready.get(k):
                row["legacyId"] = mid
            night_rows.append(row)
        _atomic_json_write(log_archive / "training-import.json", {
            "through": discovery["through"], "since": discovery["since"], "matches": night_rows,
        })

    if added or cw_new:
        _kick_growth_ladders()
    # Battle Pass S3: TR1–TR5 в тот же зачёт, что PB1/PB2.
    # Full cutover reads multi-GB training logs and stalls the site.
    if (HERE / "_tmp_bp_sync_pause").is_file():
        print("BP train feed paused", flush=True)
    else:
        try:
            import build_battle_pass as BP  # noqa: WPS433

            BP.sync_cutover_only()
        except Exception as e:
            print(f"BP train feed skip: {e}", flush=True)
    return 0


def _kick_growth_ladders() -> None:
    """Точность, попадания и лестницы — сразу после заливки, не раз в час."""
    try:
        from growth_queue import kick_growth_and_accuracy

        kick_growth_and_accuracy("train ingest")
    except Exception as e:
        print(f"growth queue skip: {e}", flush=True)


if __name__ == "__main__":
    raise SystemExit(main())
