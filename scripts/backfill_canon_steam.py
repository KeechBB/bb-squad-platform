#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Backfill CanonMatchPlayer.steamId + userId (Steam-first phase 2).

Sources (in order):
  1) rawJson.steamId / rawJson.steam
  2) nick key angel# / nick#steam
  3) User.nick / steamName exact (unique only)
  4) angel_tag_canon ANGELS by display nick

Usage:
  python3 scripts/backfill_canon_steam.py --dry-run
  python3 scripts/backfill_canon_steam.py --limit 5000
  python3 scripts/backfill_canon_steam.py --since 2026-11-01
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from angel_tag_canon import ANGELS  # noqa: E402

STEAM_RE = re.compile(r"^7656\d{13}$")
TAG_RE = re.compile(r"^[\[【〔][^\]】〕]*[\]】〕]\s*", re.U)


def _dsn() -> str:
    env = ROOT / ".env"
    if env.is_file():
        for line in env.read_text(encoding="utf-8", errors="replace").splitlines():
            if line.startswith("DATABASE_URL="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    return os.environ.get("DATABASE_URL") or ""


def _strip_tag(n: str) -> str:
    return TAG_RE.sub("", str(n or "").strip())


def _steam_from_nick(nick: str) -> str | None:
    s = str(nick or "")
    if "#" in s:
        tail = s.split("#", 1)[1].strip()
        if STEAM_RE.fullmatch(tail):
            return tail
    return None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--since", default="", help="YYYY-MM-DD on CanonMatch.day+")
    args = ap.parse_args()

    try:
        import psycopg2
        import psycopg2.extras
    except ImportError:
        print("need psycopg2", file=sys.stderr)
        return 2

    dsn = _dsn()
    if not dsn:
        print("no DATABASE_URL", file=sys.stderr)
        return 2

    conn = psycopg2.connect(dsn)
    conn.autocommit = False
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)

    # User maps
    cur.execute('SELECT id, "steamId", nick, "steamName" FROM "User"')
    by_steam: dict[str, str] = {}
    by_nick: dict[str, list[str]] = {}
    for u in cur.fetchall():
        sid = str(u["steamId"] or "").strip()
        uid = str(u["id"])
        if STEAM_RE.fullmatch(sid):
            by_steam[sid] = uid
        for label in (u.get("nick"), u.get("steamName")):
            k = _strip_tag(str(label or "")).lower()
            if k:
                by_nick.setdefault(k, []).append(uid)

    angel_nick_steam = {
        _strip_tag(m["display"]).lower(): steam for steam, m in ANGELS.items()
    }
    for steam, m in ANGELS.items():
        angel_nick_steam[_strip_tag(m["siteNick"]).lower()] = steam

    where = ['(p."steamId" IS NULL OR p."steamId" = \'\' OR p."userId" IS NULL)']
    params: list = []
    if args.since:
        where.append(
            """m.day IS NOT NULL AND (
              make_date(m.year, m.month, m.day) >= %s::date
            )"""
        )
        params.append(args.since)

    sql = f"""
      SELECT p.id, p.nick, p."steamId", p."userId", p."rawJson"
      FROM "CanonMatchPlayer" p
      JOIN "CanonMatch" m ON m.id = p."matchId"
      WHERE {' AND '.join(where)}
      ORDER BY p.id
    """
    if args.limit > 0:
        sql += f" LIMIT {int(args.limit)}"

    cur.execute(sql, params)
    rows = cur.fetchall()
    updated = 0
    filled_steam = 0
    filled_user = 0

    for r in rows:
        steam = str(r.get("steamId") or "").strip() or None
        uid = str(r.get("userId") or "").strip() or None
        nick = str(r.get("nick") or "")
        raw = r.get("rawJson")
        if isinstance(raw, str):
            try:
                raw = json.loads(raw)
            except Exception:
                raw = None
        if not steam and isinstance(raw, dict):
            steam = str(raw.get("steamId") or raw.get("steam") or "").strip() or None
        if not steam:
            steam = _steam_from_nick(nick)
        if not steam:
            plain = _strip_tag(nick).lower()
            steam = angel_nick_steam.get(plain)
        if steam and not STEAM_RE.fullmatch(steam):
            steam = None

        if not uid and steam and steam in by_steam:
            uid = by_steam[steam]
        if not uid:
            plain = _strip_tag(nick).lower()
            cands = by_nick.get(plain) or []
            if len(cands) == 1:
                uid = cands[0]

        if not steam and not uid:
            continue
        if steam and steam == (r.get("steamId") or None) and uid and uid == (
            r.get("userId") or None
        ):
            continue

        new_steam = steam or r.get("steamId")
        new_uid = uid or r.get("userId")
        if args.dry_run:
            print(
                f"WOULD {r['id'][:8]} nick={nick!r} "
                f"steam={new_steam} user={new_uid}"
            )
        else:
            cur.execute(
                """
                UPDATE "CanonMatchPlayer"
                SET "steamId" = COALESCE(%s, "steamId"),
                    "userId" = COALESCE(%s, "userId")
                WHERE id = %s
                """,
                (new_steam, new_uid, r["id"]),
            )
        updated += 1
        if steam and not r.get("steamId"):
            filled_steam += 1
        if uid and not r.get("userId"):
            filled_user += 1

    if args.dry_run:
        conn.rollback()
    else:
        conn.commit()
    print(
        f"rows_touched={updated} filled_steam={filled_steam} "
        f"filled_user={filled_user} dry={args.dry_run}"
    )
    cur.close()
    conn.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
