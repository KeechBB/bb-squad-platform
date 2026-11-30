#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
КАНОН: одинаковые ники angel различаем по клан-тегу в игре + Steam.

Саня  [BB]      → steam 76561198941350361  сайт-ник «angel»       history angel#76561198941350361
ALPHA 〔 A 〕    → steam 76561198730638062  сайт-ник «angel ·8062» history angel#76561198730638062
Алан  (без BB)  → steam 76561198421145708  сайт-ник «✝︎Angel✝︎🪽»  history angel#76561198421145708

Правило (везде: фракции / КВ / тренировки / профиль / турниры / паблик / главная):
1. Источник правды в логе — Steam ID. Тег ([BB] / 〔 A 〕) — ярлык на табло и в UI.
2. На scoreboard/CanonMatchPlayer пишем display с тегом + steamId, не plain «angel».
3. ProfileMatchLine / combat / RP — ключ angel#<steam>, никогда общий «angel».
4. Во фракциях ник «angel» без ·8062 = Саня BB (resolveFactionAngel).
5. После записи training/players — heal_angel_scoreboard_sides / sync prepare_angel_split_roster.
6. canon_publish обязан прокидывать steamId из players JSON.

Usage:
  python3 scripts/angel_tag_canon.py --print
  python3 scripts/angel_tag_canon.py --heal-since 2026-11-25
  python3 scripts/angel_tag_canon.py --check-boards 26-albasrah,26-manicouagan,26-harju
  python3 scripts/angel_tag_canon.py --check-recent 2026-11-25
  python3 scripts/angel_tag_canon.py --sync-canon-steam --since 2026-11-25
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

ANGELS = {
    "76561198941350361": {
        "label": "BB-Sanya",
        "tag": "BB",
        "display": "[BB] angel",
        "siteNick": "angel",
        "historyKey": "angel#76561198941350361",
    },
    "76561198730638062": {
        "label": "ALPHA-8062",
        "tag": "A",
        "display": "〔 A 〕 angel",
        "siteNick": "angel ·8062",
        "historyKey": "angel#76561198730638062",
    },
    "76561198421145708": {
        "label": "Alan",
        "tag": "",
        "display": "✝︎Angel✝︎🪽",
        "siteNick": "✝︎Angel✝︎🪽",
        "historyKey": "angel#76561198421145708",
    },
}

BB_ANGEL_STEAM = "76561198941350361"


def print_canon() -> None:
    print("=== ANGEL TAG CANON ===")
    for steam, m in ANGELS.items():
        print(
            f"  [{m['tag'] or '—'}] {m['label']}: steam={steam} "
            f"site={m['siteNick']!r} display={m['display']!r} key={m['historyKey']}"
        )
    print("BB Angel steam =", BB_ANGEL_STEAM)


def check_boards(ids: list[str]) -> int:
    train = ROOT / "data" / "kv-cache" / "data" / "training" / "players"
    bad = 0
    for mid in ids:
        p = train / f"{mid}.json"
        if not p.is_file():
            print(f"MISSING {mid}")
            bad += 1
            continue
        doc = json.loads(p.read_text(encoding="utf-8"))
        rows = list(doc.get("teamA") or []) + list(doc.get("teamB") or [])
        angels = [
            r
            for r in rows
            if "angel" in str(r.get("nick") or "").lower()
            or str(r.get("steamId") or "") in ANGELS
        ]
        print(f"== {mid} angel_rows={len(angels)}")
        steams = set()
        for r in angels:
            sid = str(r.get("steamId") or "")
            steams.add(sid)
            print(
                f"  nick={r.get('nick')!r} steam={sid or '—'} "
                f"tag={r.get('clanTag')!r} k={r.get('kills')}"
            )
            if not sid:
                print("  FAIL: no steamId on angel row")
                bad += 1
        if BB_ANGEL_STEAM not in steams and any(
            str(r.get("nick") or "").lower().find("angel") >= 0 for r in angels
        ):
            # есть angel-строки, но нет BB — подозрительно, если лог говорил что Саня был
            print("  WARN: BB Angel steam missing on board")
    return bad


def heal_since(ymd: str) -> int:
    import heal_angel_scoreboard_sides as HAS  # noqa: WPS433

    ids = HAS.month_match_ids(ymd)
    print(f"heal candidates since {ymd}: {len(ids)}")
    changed = 0
    for mid in ids:
        team_map = HAS.angel_team_map(mid)
        paths = HAS.players_paths(mid)
        if not team_map or not paths:
            continue
        doc = json.loads(paths[0].read_text(encoding="utf-8"))
        new_doc, notes = HAS.heal_doc(mid, doc, team_map)
        if notes == ["no angel rows to insert"] or new_doc is doc:
            continue
        text = json.dumps(new_doc, ensure_ascii=False, indent=2) + "\n"
        for p in paths:
            p.write_text(text, encoding="utf-8")
        print(f"  healed {mid}: {'; '.join(notes)}")
        changed += 1
    print(f"done changed={changed}")
    return changed


def _month_ids_since(ymd: str) -> list[str]:
    import heal_angel_scoreboard_sides as HAS  # noqa: WPS433

    return HAS.month_match_ids(ymd)


def check_recent(ymd: str) -> int:
    """Fail if any board since ymd still has plain angel without steamId."""
    import heal_angel_scoreboard_sides as HAS  # noqa: WPS433

    ids = _month_ids_since(ymd)
    bad = 0
    for mid in ids:
        paths = HAS.players_paths(mid)
        if not paths:
            continue
        doc = json.loads(paths[0].read_text(encoding="utf-8"))
        rows = list(doc.get("teamA") or []) + list(doc.get("teamB") or [])
        for r in rows:
            nick = str(r.get("nick") or "")
            sid = str(r.get("steamId") or "").strip()
            if not HAS.is_plain_angel_nick(nick) and sid not in ANGELS:
                continue
            if not sid:
                print(f"FAIL {mid}: angel row without steamId nick={nick!r}")
                bad += 1
            elif sid == BB_ANGEL_STEAM and not str(r.get("nick") or "").startswith("[BB]"):
                print(f"WARN {mid}: BB steam but display not [BB] angel nick={nick!r}")
    if bad:
        print(f"check-recent FAIL boards_with_plain={bad}")
    else:
        print(f"check-recent OK since {ymd} ({len(ids)} candidates)")
    return bad


def sync_canon_steam(ymd: str) -> int:
    """Upsert steamId/userId on CanonMatchPlayer from healed boards. No deletes."""
    import heal_angel_scoreboard_sides as HAS  # noqa: WPS433

    try:
        import psycopg2
        from psycopg2.extras import Json  # noqa: F401
    except ImportError:
        print("sync-canon-steam: psycopg2 missing — skip")
        return 0

    dsn = (
        os.environ.get("DATABASE_URL")
        or os.environ.get("POSTGRES_URL")
        or ""
    ).strip()
    if not dsn:
        env_path = ROOT / ".env"
        if env_path.is_file():
            for line in env_path.read_text(encoding="utf-8").splitlines():
                if line.startswith("DATABASE_URL="):
                    dsn = line.split("=", 1)[1].strip().strip('"').strip("'")
                    break
    if not dsn:
        print("sync-canon-steam: no DATABASE_URL — skip")
        return 0

    # Prisma uses postgresql://; psycopg2 wants postgres:// sometimes OK both
    ids = _month_ids_since(ymd)
    if not ids:
        print("sync-canon-steam: no match ids")
        return 0

    conn = psycopg2.connect(dsn)
    updated = 0
    try:
        with conn.cursor() as cur:
            for mid in ids:
                paths = HAS.players_paths(mid)
                if not paths:
                    continue
                doc = json.loads(paths[0].read_text(encoding="utf-8"))
                rows = list(doc.get("teamA") or []) + list(doc.get("teamB") or [])
                angels = [
                    r
                    for r in rows
                    if str(r.get("steamId") or "") in ANGELS
                    or HAS.is_plain_angel_nick(str(r.get("nick") or ""))
                ]
                if not angels:
                    continue
                cur.execute(
                    'SELECT id FROM "CanonMatch" WHERE "legacyId"=%s LIMIT 1',
                    (mid,),
                )
                row = cur.fetchone()
                if not row:
                    continue
                match_id = row[0]
                for r in angels:
                    sid = str(r.get("steamId") or "").strip() or None
                    nick = str(r.get("nick") or "").strip()
                    if not nick:
                        continue
                    # Prefer tagged display from board
                    if sid in ANGELS:
                        nick = ANGELS[sid]["display"]
                    cur.execute(
                        """
                        UPDATE "CanonMatchPlayer"
                        SET "steamId" = COALESCE(%s, "steamId"),
                            nick = CASE
                              WHEN %s IS NOT NULL AND nick ILIKE '%%angel%%'
                                THEN %s
                              ELSE nick
                            END
                        WHERE "matchId" = %s
                          AND (
                            "steamId" = %s
                            OR nick = %s
                            OR (nick ILIKE 'angel' AND %s IS NOT NULL)
                            OR nick = %s
                          )
                        """,
                        (
                            sid,
                            sid,
                            nick if sid else None,
                            match_id,
                            sid,
                            nick,
                            sid,
                            ANGELS.get(sid or "", {}).get("display"),
                        ),
                    )
                    updated += cur.rowcount or 0
                    # Insert missing tagged row if board has steam but canon lacks it
                    if sid:
                        cur.execute(
                            """
                            SELECT 1 FROM "CanonMatchPlayer"
                            WHERE "matchId"=%s AND "steamId"=%s
                            LIMIT 1
                            """,
                            (match_id, sid),
                        )
                        if cur.fetchone():
                            continue
                        side = "A"
                        team = str(r.get("team") or "")
                        side_a = str((doc.get("sideA") or {}).get("name") or "")
                        side_b = str((doc.get("sideB") or {}).get("name") or "")
                        if team and side_b and team == side_b:
                            side = "B"
                        elif team and side_a and team == side_a:
                            side = "A"
                        import secrets

                        cur.execute(
                            """
                            INSERT INTO "CanonMatchPlayer" (
                              id, "matchId", side, round, nick, "steamId",
                              kills, deaths, nok, res, dmg, "vehicleKills", won, "rawJson"
                            ) VALUES (
                              %s, %s, %s, 0, %s, %s,
                              %s, %s, %s, %s, %s, %s, %s, %s::jsonb
                            )
                            ON CONFLICT ("matchId", nick, round, side) DO UPDATE
                            SET "steamId" = EXCLUDED."steamId",
                                kills = EXCLUDED.kills,
                                deaths = EXCLUDED.deaths,
                                nok = EXCLUDED.nok,
                                res = EXCLUDED.res,
                                won = EXCLUDED.won
                            """,
                            (
                                "c" + secrets.token_hex(12),
                                match_id,
                                side,
                                nick,
                                sid,
                                int(r.get("kills") or 0),
                                int(r.get("deaths") or 0),
                                int(r.get("nok") or 0),
                                int(r.get("res") or 0),
                                r.get("dmg"),
                                r.get("vehicleKills"),
                                r.get("won") if isinstance(r.get("won"), bool) else None,
                                json.dumps(r, ensure_ascii=False),
                            ),
                        )
                        updated += 1
        conn.commit()
    except Exception as e:
        conn.rollback()
        print(f"sync-canon-steam ERROR: {e}")
        return 0
    finally:
        conn.close()
    print(f"sync-canon-steam updated≈{updated} since {ymd}")
    return updated


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--print", action="store_true", dest="do_print")
    ap.add_argument("--heal-since", default=None, metavar="YYYY-MM-DD")
    ap.add_argument("--check-boards", default=None, help="comma ids")
    ap.add_argument("--check-recent", default=None, metavar="YYYY-MM-DD")
    ap.add_argument("--sync-canon-steam", action="store_true")
    ap.add_argument("--since", default=None, metavar="YYYY-MM-DD")
    args = ap.parse_args()
    acted = bool(
        args.heal_since
        or args.check_boards
        or args.check_recent
        or args.sync_canon_steam
    )
    if args.do_print or not acted:
        print_canon()
    rc = 0
    if args.heal_since:
        heal_since(args.heal_since)
    if args.sync_canon_steam:
        sync_canon_steam(args.since or args.heal_since or args.check_recent or "2026-11-01")
    if args.check_boards:
        ids = [x.strip() for x in args.check_boards.split(",") if x.strip()]
        rc = check_boards(ids)
    if args.check_recent:
        rc = max(rc, check_recent(args.check_recent))
    return 1 if rc else 0


if __name__ == "__main__":
    raise SystemExit(main())
