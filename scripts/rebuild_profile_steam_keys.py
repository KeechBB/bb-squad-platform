#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Invalidate ProfileMatchStamp so next profile visit rebuilds under s#<steam>.

Does not wipe ProfileMatchLine until rebuild (safe). Dual-read in
profileMatchLines.ts covers legacy keys meanwhile.

Usage:
  python3 scripts/rebuild_profile_steam_keys.py --dry-run
  python3 scripts/rebuild_profile_steam_keys.py --limit 100
  python3 scripts/rebuild_profile_steam_keys.py --steam 76561198941350361
"""
from __future__ import annotations

import argparse
import os
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STEAM_RE = re.compile(r"^7656\d{13}$")


def _dsn() -> str:
    env = ROOT / ".env"
    if env.is_file():
        for line in env.read_text(encoding="utf-8", errors="replace").splitlines():
            if line.startswith("DATABASE_URL="):
                return line.split("=", 1)[1].strip().strip('"').strip("'")
    return os.environ.get("DATABASE_URL") or ""


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--steam", default="")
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
    cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
    sql = """
      SELECT nick, "steamId" FROM "User"
      WHERE "profileComplete" = true AND "steamId" LIKE %s
    """
    params: list = ["7656%"]
    if args.steam:
        sql += ' AND "steamId" = %s'
        params.append(args.steam.strip())
    sql += ' ORDER BY "updatedAt" DESC'
    if args.limit > 0:
        sql += f" LIMIT {int(args.limit)}"
    cur.execute(sql, params)
    users = cur.fetchall()
    cleared = 0
    for u in users:
        nick = str(u.get("nick") or "").strip()
        steam = str(u.get("steamId") or "").strip()
        if not STEAM_RE.fullmatch(steam):
            continue
        keys = [
            f"s#{steam}",
            f"angel#{steam}",
            nick.lower().replace(" ", "") if nick else "",
        ]
        keys = [k for k in keys if k]
        if args.dry_run:
            print(f"WOULD clear stamps {nick!r} keys={keys}")
            cleared += 1
            continue
        cur.execute(
            'DELETE FROM "ProfileMatchStamp" WHERE "nickKey" = ANY(%s)',
            (keys,),
        )
        cleared += cur.rowcount
        print(f"cleared stamps {nick!r} steam={steam} rows={cur.rowcount}")
    if args.dry_run:
        conn.rollback()
    else:
        conn.commit()
    print(f"done users={len(users)} stamp_rows_deleted≈{cleared} dry={args.dry_run}")
    cur.close()
    conn.close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
