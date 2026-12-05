# -*- coding: utf-8 -*-
"""Build steam/server-hours balance for a training players JSON. Run on VPS."""
from __future__ import annotations

import json
import os
import re
import time
import urllib.parse
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path

SQUAD_APP = 393380
MSK = timezone(timedelta(hours=3))
REVIVE_RE = re.compile(
    r"\]?\s*(?P<medic>.+?)\s+has revived\s+(?P<patient>.+?)\s*$",
    re.I,
)
TS_RE = re.compile(r"^\[(\d{4})\.(\d{2})\.(\d{2})-(\d{2})\.(\d{2})\.(\d{2}):")
CREATE_RE = re.compile(
    r"^(?P<nick>.+?)\s+\(Online IDs:.*?\)\s+has created Squad\s+(?P<num>\d+)\s+"
    r"\(Squad Name:\s*(?P<name>.*?)\)\s+on\s+(?P<faction>.+)$",
    re.I,
)


def load_steam_key() -> str:
    for p in (Path("/var/www/bb-squad-platform/.env"), Path(".env")):
        if not p.exists():
            continue
        for line in p.read_text(encoding="utf-8", errors="ignore").splitlines():
            if line.startswith(("STEAM_API_KEY=", "STEAM_WEB_API_KEY=", "STEAM_KEY=")):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    return (os.environ.get("STEAM_API_KEY") or "").strip()


def load_database_url() -> str:
    for p in (Path("/var/www/bb-squad-platform/.env"), Path(".env")):
        if not p.exists():
            continue
        for line in p.read_text(encoding="utf-8", errors="ignore").splitlines():
            if line.startswith("DATABASE_URL="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    return (os.environ.get("DATABASE_URL") or "").strip().strip('"').strip("'")


def _psycopg_dsn(db: str) -> str:
    if "?" not in db:
        return db
    base, _, q = db.partition("?")
    keep = []
    for part in q.split("&"):
        k = part.split("=", 1)[0].lower()
        if k in ("schema", "pgbouncer", "connection_limit", "pool_timeout"):
            continue
        keep.append(part)
    return base + (("?" + "&".join(keep)) if keep else "")


def server_hours_by_steam(steam_ids: list[str]) -> dict[str, float]:
    """Lifetime hours on ALL our Squad servers (SquadServerSession)."""
    ids = sorted({s for s in steam_ids if str(s).startswith("7656")})
    if not ids:
        return {}
    dsn = load_database_url()
    if not dsn:
        return {}
    try:
        import psycopg2
    except Exception:
        return {}
    try:
        with psycopg2.connect(_psycopg_dsn(dsn)) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT s."steamId",
                           SUM(EXTRACT(EPOCH FROM (COALESCE(s."leftAt", NOW()) - s."joinedAt"))) / 3600.0
                    FROM "SquadServerSession" s
                    WHERE s."steamId" = ANY(%s)
                    GROUP BY s."steamId"
                    """,
                    (ids,),
                )
                out: dict[str, float] = {}
                for sid, hrs in cur.fetchall():
                    if hrs is None:
                        continue
                    out[str(sid)] = round(max(0.0, float(hrs)), 1)
                return out
    except Exception as e:
        print(f"server_hours skip: {e}", flush=True)
        return {}


def steam_hours(steam_id: str, key: str) -> dict:
    q = urllib.parse.urlencode(
        {
            "key": key,
            "steamid": steam_id,
            "include_appinfo": 0,
            "include_played_free_games": 1,
            "appids_filter[0]": SQUAD_APP,
        }
    )
    url = f"https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?{q}"
    try:
        with urllib.request.urlopen(url, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8", "replace"))
        games = (data.get("response") or {}).get("games")
        if not isinstance(games, list):
            return {"hours": None, "status": "private"}
        hit = next((g for g in games if int(g.get("appid") or 0) == SQUAD_APP), None)
        if not hit:
            return {"hours": None, "status": "missing"}
        mins = max(0, int(hit.get("playtime_forever") or 0))
        return {"hours": round(mins / 60.0, 1), "minutes": mins, "status": "ok"}
    except Exception:
        return {"hours": None, "status": "error"}


def side_rows(doc: dict) -> tuple[list, list, str, str]:
    if isinstance(doc.get("teamA"), list) or isinstance(doc.get("teamB"), list):
        a = list(doc.get("teamA") or [])
        b = list(doc.get("teamB") or [])
        fa = (doc.get("sideA") or {}).get("name") or "A"
        fb = (doc.get("sideB") or {}).get("name") or "B"
        return a, b, fa, fb
    a = list(doc.get("r1") or doc.get("total") or [])
    b = list(doc.get("oppR1") or doc.get("oppTotal") or [])
    fa = doc.get("clan") or "BB"
    fb = doc.get("opp") or "OPP"
    return a, b, fa, fb


def _nick_key(nick: str) -> str:
    s = re.sub(r"\[[^\]]*\]", "", str(nick or ""))
    s = re.sub(r"\s+", " ", s).strip().casefold()
    return s


def _parse_ts(line: str) -> datetime | None:
    m = TS_RE.match(line)
    if not m:
        return None
    y, mo, d, h, mi, s = map(int, m.groups())
    return datetime(y, mo, d, h, mi, s, tzinfo=timezone.utc)


def find_layer_log(doc: dict, path: Path) -> Path | None:
    for key in ("layerLog", "logPath", "sourceLog"):
        p = Path(str(doc.get(key) or ""))
        if p.is_file():
            return p
    mid = str(doc.get("matchId") or path.stem).lower()
    server = str(doc.get("serverKey") or doc.get("server") or "").lower()
    layer = str(doc.get("map") or "").lower().replace(" ", "").replace("_", "")
    root = Path("/var/www/bb-squad-logs/matches")
    if not root.exists():
        return None

    # Prefer canon verify pointer / matchKey folder for this legacy id
    verify_dir = Path("/var/www/bb-squad-platform/data/cache/verify")
    if verify_dir.exists():
        for vf in verify_dir.glob("*.json"):
            try:
                v = json.loads(vf.read_text(encoding="utf-8"))
            except Exception:
                continue
            if str(v.get("legacyId") or "").lower() != mid:
                continue
            for slice_path in v.get("slices") or []:
                lp = Path(str(slice_path)) / "layer.log"
                if lp.is_file():
                    return lp

    hits: list[tuple[int, Path]] = []
    for p in root.rglob("layer.log"):
        name = p.parent.name.lower()
        score = 0
        if mid in name:
            score += 50
        if "tr1" in server and "tr1" in name:
            score += 30
        elif "tr1" in name:
            score += 5
        if "pb1" in name and "tr1" in server:
            score -= 40
        # map tokens
        if "narva" in layer and "narva" in name:
            score += 20
        if "aas" in layer and "aas" in name:
            score += 10
        if "v3" in layer and "v3" in name:
            score += 10
        if score > 0:
            hits.append((score, p))
    if hits:
        hits.sort(key=lambda x: (x[0], x[1].stat().st_mtime), reverse=True)
        return hits[0][1]
    return None


def load_match_window(doc: dict, path: Path) -> tuple[datetime | None, datetime | None]:
    mid = str(doc.get("matchId") or path.stem)
    roots = [
        Path("/var/www/bb-squad-platform/data/kv-cache/data/training"),
        path.parent.parent if path.parent.name == "players" else path.parent,
    ]
    for mp in roots:
        if not mp.exists():
            continue
        for f in mp.glob("20*.json"):
            try:
                month = json.loads(f.read_text(encoding="utf-8"))
            except Exception:
                continue
            hit = next((x for x in (month.get("matches") or []) if x.get("id") == mid), None)
            if not hit:
                continue
            try:
                t0 = datetime.fromisoformat(str(hit.get("startUtc")).replace("Z", "+00:00"))
                t1 = datetime.fromisoformat(str(hit.get("endUtc")).replace("Z", "+00:00"))
                return t0, t1
            except Exception:
                return None, None
    return None, None


def _revive_identity(raw: str) -> tuple[str, str | None]:
    """Return (nick_key, steamId|None) from 'Nick (Online IDs: … steam: …)'."""
    text = str(raw or "").strip().rstrip(".")
    steam_m = re.search(r"steam:\s*(7656\d{13})", text, re.I)
    steam = steam_m.group(1) if steam_m else None
    nick = re.sub(r"\(Online IDs:.*$", "", text, flags=re.I).strip()
    return _nick_key(nick), steam


def stamp_squads(
    rows_a: list, rows_b: list, fa: str, fb: str, log_path: Path, t0: datetime, t1: datetime
) -> dict:
    """Creators from log + members via revive affinity (same side)."""
    pad0 = t0 - timedelta(minutes=2)
    pad1 = t1 + timedelta(minutes=2)
    creates: list[dict] = []
    # edges as steam or nick-key pairs
    revives: list[tuple[str, str]] = []
    with log_path.open("r", encoding="utf-8", errors="ignore") as fh:
        for line in fh:
            ts = _parse_ts(line)
            if ts is None or ts < pad0 or ts > pad1:
                continue
            if "has created Squad" in line:
                body = line.split("LogSquad:", 1)[-1].strip()
                m2 = CREATE_RE.search(body)
                if not m2:
                    continue
                creates.append(
                    {
                        "nick": m2.group("nick").strip(),
                        "key": _nick_key(m2.group("nick")),
                        "num": int(m2.group("num")),
                        "name": (m2.group("name") or "").strip(),
                        "faction": (m2.group("faction") or "").strip(),
                    }
                )
            elif "has revived" in line:
                body = line.split("]", 1)[-1]
                if "LogSquad:" in body:
                    body = body.split("LogSquad:", 1)[-1]
                rm = REVIVE_RE.search(body.strip())
                if not rm:
                    continue
                mk, ms = _revive_identity(rm.group("medic"))
                pk, ps = _revive_identity(rm.group("patient"))
                a_id = ms or mk
                b_id = ps or pk
                if a_id and b_id and a_id != b_id:
                    revives.append((a_id, b_id))

    def _same_fac(a: str, b: str) -> bool:
        x, y = (a or "").casefold(), (b or "").casefold()
        if not x or not y:
            return False
        return x == y or x in y or y in x

    def apply(rows: list, faction: str) -> int:
        # Always rebuild squad marks from this match log (don't keep stale stamps).
        for r in rows:
            r.pop("squad", None)
            r.pop("squadName", None)
            r.pop("squadSl", None)
            r.pop("squadSlNick", None)

        by_key = {_nick_key(r.get("nick") or ""): r for r in rows}
        by_steam = {
            str(r.get("steamId") or ""): r
            for r in rows
            if str(r.get("steamId") or "").startswith("7656")
        }

        def resolve(ident: str):
            if ident.startswith("7656") and ident in by_steam:
                return by_steam[ident]
            return by_key.get(ident)

        assigned = 0
        sl_by_num: dict[int, str] = {}
        name_by_num: dict[int, str] = {}
        for c in creates:
            if not _same_fac(faction, c["faction"]):
                continue
            num = int(c["num"])
            sl_by_num[num] = c["nick"]
            name = c.get("name") or ""
            if name and not re.fullmatch(r"squad\s*\d+", name, re.I):
                name_by_num[num] = name
            row = by_key.get(c["key"])
            if not row:
                continue
            row["squad"] = num
            if num in name_by_num:
                row["squadName"] = name_by_num[num]
            else:
                row.pop("squadName", None)
            row["squadSl"] = True
            row["squadSlNick"] = c["nick"]
            assigned += 1

        weights: dict[str, Counter] = defaultdict(Counter)
        id_of = {}
        for r in rows:
            sid = str(r.get("steamId") or "")
            key = sid if sid.startswith("7656") else _nick_key(r.get("nick") or "")
            if key:
                id_of[id(r)] = key
        for a, b in revives:
            ra, rb = resolve(a), resolve(b)
            if not ra or not rb or ra is rb:
                continue
            ka, kb = id_of.get(id(ra)), id_of.get(id(rb))
            if not ka or not kb:
                continue
            weights[ka][kb] += 1
            weights[kb][ka] += 1

        by_id = {id_of[id(r)]: r for r in rows if id(r) in id_of}
        for _ in range(12):
            changed = False
            for k, row in by_id.items():
                if row.get("squad"):
                    continue
                best_w, best = 0, None
                for nb, w in weights[k].items():
                    other = by_id.get(nb)
                    if other and other.get("squad") and w > best_w:
                        best_w, best = w, other
                if best and best_w > 0:
                    num = int(best["squad"])
                    row["squad"] = num
                    if num in name_by_num:
                        row["squadName"] = name_by_num[num]
                    elif best.get("squadName"):
                        row["squadName"] = best["squadName"]
                    if num in sl_by_num:
                        row["squadSlNick"] = sl_by_num[num]
                    row.pop("squadSl", None)
                    assigned += 1
                    changed = True
            if not changed:
                break
        # Ensure every member knows SL nick from create map
        for r in rows:
            num = r.get("squad")
            if num in sl_by_num:
                r["squadSlNick"] = sl_by_num[int(num)]
        return assigned

    return {
        "creates": len(creates),
        "revives": len(revives),
        "a": apply(rows_a, fa),
        "b": apply(rows_b, fb),
    }


def _effective(row: dict) -> tuple[float | None, str]:
    if row.get("steamStatus") == "ok" and isinstance(row.get("steamHours"), (int, float)):
        return float(row["steamHours"]), "steam"
    if isinstance(row.get("serverHours"), (int, float)) and row["serverHours"] > 0:
        return float(row["serverHours"]), "server"
    return None, "none"


def build_side(rows: list, faction: str) -> dict:
    eff_rows = []
    for r in rows:
        hrs, src = _effective(r)
        r["balanceHours"] = hrs
        r["balanceSource"] = src
        if hrs is not None:
            eff_rows.append(r)
    total = round(sum(r["balanceHours"] for r in eff_rows), 1)
    steam_n = sum(1 for r in rows if r.get("balanceSource") == "steam")
    server_n = sum(1 for r in rows if r.get("balanceSource") == "server")
    by_sq: dict[str, list] = defaultdict(list)
    for r in rows:
        sid = r.get("squad")
        key = str(sid) if sid not in (None, "", 0, "0") else "0"
        by_sq[key].append(r)
    squads = []
    for sid, members in by_sq.items():
        kn = [m for m in members if isinstance(m.get("balanceHours"), (int, float))]
        name = next((m.get("squadName") for m in members if m.get("squadName")), None)
        if not name:
            name = f"Отряд {sid}" if sid != "0" else "Без отряда"
        sl = next((m.get("squadSlNick") for m in members if m.get("squadSlNick")), None)
        if not sl:
            sl = next((m.get("nick") for m in members if m.get("squadSl")), None)
        if not sl:
            sl = next((m.get("nick") for m in members if m.get("nick")), None)
        hours_sum = round(sum(m["balanceHours"] for m in kn), 1)
        steam_m = sum(1 for m in kn if m.get("balanceSource") == "steam")
        server_m = sum(1 for m in kn if m.get("balanceSource") == "server")
        members_sorted = sorted(
            members,
            key=lambda x: (-(x.get("balanceHours") or -1), str(x.get("nick") or "").lower()),
        )
        squads.append(
            {
                "id": sid,
                "name": name,
                "sl": sl,
                "players": len(members),
                "hoursKnown": len(kn),
                "hoursSteam": steam_m,
                "hoursServer": server_m,
                "hoursSum": hours_sum,
                "members": [
                    {
                        "nick": m.get("nick"),
                        "steamHours": m.get("steamHours"),
                        "serverHours": m.get("serverHours"),
                        "balanceHours": m.get("balanceHours"),
                        "balanceSource": m.get("balanceSource"),
                        "steamStatus": m.get("steamStatus"),
                    }
                    for m in members_sorted
                ],
            }
        )
    squads.sort(key=lambda s: (-s["hoursSum"], s["name"]))
    return {
        "faction": faction,
        "players": len(rows),
        "hoursKnown": len(eff_rows),
        "hoursSteam": steam_n,
        "hoursServer": server_n,
        "hoursSum": total,
        "avgHours": round(total / len(eff_rows), 1) if eff_rows else None,
        "squads": squads,
        "top": [
            {
                "nick": r.get("nick"),
                "steamHours": r.get("balanceHours"),
                "source": r.get("balanceSource"),
            }
            for r in sorted(eff_rows, key=lambda x: -x["balanceHours"])[:10]
        ],
    }


def enrich_doc(path: Path, key: str) -> dict:
    doc = json.loads(path.read_text(encoding="utf-8"))
    a, b, fa, fb = side_rows(doc)

    log_path = find_layer_log(doc, path)
    t0, t1 = load_match_window(doc, path)
    squad_meta: dict = {}
    if log_path and t0 and t1:
        squad_meta = stamp_squads(a, b, fa, fb, log_path, t0, t1)
        print(f"squads from {log_path}: {squad_meta}", flush=True)
    else:
        print(f"squads skip: log={log_path} window={t0}/{t1}", flush=True)

    steam_ids = [
        str(r.get("steamId") or "").strip()
        for rows in (a, b)
        for r in rows
        if str(r.get("steamId") or "").startswith("7656")
    ]
    server_map = server_hours_by_steam(steam_ids)

    cache: dict[str, dict] = {}
    for rows in (a, b):
        for r in rows:
            sid = str(r.get("steamId") or "").strip()
            if not sid.startswith("7656"):
                r["steamHours"] = None
                r["steamStatus"] = "no_steam"
                r["serverHours"] = None
                continue
            if sid not in cache:
                cache[sid] = (
                    steam_hours(sid, key) if key else {"hours": None, "status": "no_key"}
                )
                time.sleep(0.08)
            h = cache[sid]
            r["steamHours"] = h.get("hours")
            r["steamStatus"] = h.get("status")
            r["serverHours"] = server_map.get(sid)

    balance = {
        "source": "steam-or-server-hours",
        "generatedAt": datetime.now(MSK).strftime("%Y-%m-%d %H:%M МСК"),
        "note": "Steam lifetime Squad; закрытый профиль → часы на наших серверах. Сумма отряда = все бойцы с известными часами.",
        "squadMeta": squad_meta,
        "teamA": build_side(a, fa),
        "teamB": build_side(b, fb),
    }
    if "teamA" in doc:
        doc["teamA"] = a
        doc["teamB"] = b
    doc["balance"] = balance
    path.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return {
        "path": str(path),
        "a": balance["teamA"]["hoursSum"],
        "b": balance["teamB"]["hoursSum"],
        "aKnown": balance["teamA"]["hoursKnown"],
        "bKnown": balance["teamB"]["hoursKnown"],
        "aPlayers": balance["teamA"]["players"],
        "bPlayers": balance["teamB"]["players"],
        "aServer": balance["teamA"]["hoursServer"],
        "bServer": balance["teamB"]["hoursServer"],
        "squadMeta": squad_meta,
    }


def main():
    import sys

    key = load_steam_key()
    paths = [Path(p) for p in sys.argv[1:]]
    if not paths:
        paths = [
            Path("/var/www/bb-squad-platform/data/kv-cache/data/training/players/05-narva.json")
        ]
    out = []
    for p in paths:
        if not p.exists():
            out.append({"path": str(p), "error": "missing"})
            continue
        out.append(enrich_doc(p, key))
        print("done", out[-1], flush=True)
    print(json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()
