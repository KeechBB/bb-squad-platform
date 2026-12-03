#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Remap public RP ladder/ledger player keys → s#<steamId> (Steam-first).

Does NOT rescore matches. Merges duplicate nick rows for the same Steam,
reconciles rp = START + Σnets, rewrites slim ladder + republishes DB.

  python3 scripts/migrate_public_rp_steam_keys.py --dry-run
  python3 scripts/migrate_public_rp_steam_keys.py --apply
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
PLATFORM = HERE.parent
sys.path.insert(0, str(HERE))

import rp_log_parse as R  # noqa: E402
from player_identity import is_steam_id, steam_history_key  # noqa: E402

PUB = PLATFORM / "data" / "public"
LEDGER = PUB / "rp-ledger.json"
LADDER = PUB / "rp-ladder.json"

ANGEL_FOLD = {
    "angel": "76561198941350361",
    "angelbb": "76561198941350361",
    "angel🪽": "76561198421145708",
    "angel 🪽": "76561198421145708",
    "✝︎angel✝︎🪽": "76561198421145708",
    "angel·8062": "76561198730638062",
    "angel ·8062": "76561198730638062",
}


def nick_key(n: str) -> str:
    return "".join(str(n or "").strip().lower().split())


def load_db_url() -> str | None:
    env = PLATFORM / ".env"
    if not env.is_file():
        return None
    for line in env.read_text(encoding="utf-8").splitlines():
        if line.startswith("DATABASE_URL="):
            return line.split("=", 1)[1].strip().strip('"').strip("'")
    return None


def load_user_nick_to_steam(url: str | None) -> dict[str, str]:
    """Unique nickKey → steam. Skip nicks claimed by ≥2 steams."""
    out: dict[str, str] = {}
    if not url:
        return out
    try:
        import psycopg2
    except ImportError:
        return out
    conn = psycopg2.connect(url, connect_timeout=10)
    try:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT coalesce(nick,''), coalesce("steamName",''), "steamId"
                FROM "User"
                WHERE "profileComplete" = true AND "steamId" LIKE '7656%'
                """
            )
            by_nick: dict[str, set[str]] = {}
            for nick, steam_name, steam in cur.fetchall():
                st = str(steam or "").strip()
                if not is_steam_id(st):
                    continue
                for raw in (nick, steam_name):
                    k = nick_key(raw)
                    if not k:
                        continue
                    by_nick.setdefault(k, set()).add(st)
            for k, steams in by_nick.items():
                if len(steams) == 1:
                    out[k] = next(iter(steams))
    finally:
        conn.close()
    # Hard angel map always wins.
    for k, st in ANGEL_FOLD.items():
        out[nick_key(k)] = st
    return out


def resolve_steam(pk: str, player: dict, nick_map: dict[str, str]) -> str | None:
    steam = str(player.get("steamId") or "").strip()
    if is_steam_id(steam):
        return steam
    if pk.startswith("s#") and is_steam_id(pk[2:]):
        return pk[2:]
    if pk.startswith("angel#") and is_steam_id(pk.split("#", 1)[-1]):
        return pk.split("#", 1)[-1]
    nick = str(player.get("nick") or pk)
    for cand in (nick_key(nick), nick_key(pk), nick_key(str(pk).replace("🪽", "🪽"))):
        if cand in nick_map:
            return nick_map[cand]
        if cand in ANGEL_FOLD:
            return ANGEL_FOLD[cand]
    # decorative alan
    if "angel" in nick_key(nick) and ("🪽" in nick or "✝" in nick):
        return "76561198421145708"
    if nick_key(nick) == "angel":
        return "76561198941350361"
    return None


def implied_rp(matches: list | None) -> float:
    nets = 0.0
    for m in matches or []:
        try:
            nets += float(m.get("net") or 0)
        except (TypeError, ValueError):
            pass
    return max(R.MIN_RP, round(R.START_RP + nets, 1))


def merge_players(a: dict, b: dict) -> dict:
    seen = {str(m.get("id")) for m in (a.get("matches") or []) if isinstance(m, dict) and m.get("id")}
    matches = list(a.get("matches") or [])
    for m in b.get("matches") or []:
        if not isinstance(m, dict):
            continue
        mid = str(m.get("id") or "")
        if mid and mid not in seen:
            matches.append(m)
            seen.add(mid)
    matches.sort(key=lambda m: str(m.get("id") or ""))
    nick = str(b.get("nick") or a.get("nick") or "")
    steam = str(b.get("steamId") or a.get("steamId") or "")
    rp = implied_rp(matches)
    info = R.rp_rank(rp)
    out = {
        **a,
        **b,
        "nick": nick,
        "matches": matches,
        "rp": rp,
        "rankLabel": info["label"],
        "rankKey": info["rankKey"],
        "roman": info.get("roman"),
        "predator": info.get("predator"),
    }
    if is_steam_id(steam):
        out["steamId"] = steam
    return out


def remap(players: dict, nick_map: dict[str, str]) -> tuple[dict, dict]:
    out: dict[str, dict] = {}
    stats = {"kept_nick": 0, "to_steam": 0, "merged": 0, "angel": 0}
    for pk, p in players.items():
        if not isinstance(p, dict):
            continue
        steam = resolve_steam(str(pk), p, nick_map)
        if not steam:
            out[str(pk)] = p
            stats["kept_nick"] += 1
            continue
        key = steam_history_key(steam)
        row = {**p, "steamId": steam}
        if key in out:
            out[key] = merge_players(out[key], row)
            stats["merged"] += 1
        else:
            out[key] = row
            stats["to_steam"] += 1
        if steam in (
            "76561198941350361",
            "76561198421145708",
            "76561198730638062",
        ):
            stats["angel"] += 1
    # reconcile ranks after merges
    ranked = sorted(out.items(), key=lambda x: -float(x[1].get("rp") or 0))
    place = 0
    for _k, p in ranked:
        info = R.rp_rank(float(p.get("rp") or R.START_RP))
        p["rankLabel"] = info["label"]
        p["rankKey"] = info["rankKey"]
        p["roman"] = info.get("roman")
        p["predator"] = info.get("predator")
        if info.get("predator"):
            place += 1
            p["predatorPlace"] = place
        else:
            p["predatorPlace"] = None
    return out, stats


def slim_from_full(players: dict) -> dict:
    slim: dict[str, dict] = {}
    for k, p in players.items():
        ms = []
        for m in p.get("matches") or []:
            if not isinstance(m, dict):
                continue
            ev = m.get("kills") or []
            if m.get("giveupKills"):
                kill_n = len(ev) if isinstance(ev, list) else int(ev or 0)
                veh_n = int(m.get("vehicleKills") or 0)
            elif ev and isinstance(ev, list) and ev and isinstance(ev[0], dict):
                kill_n = sum(1 for e in ev if e.get("kind") == "die")
                veh_n = sum(1 for e in ev if e.get("kind") == "vehicle_kill")
            else:
                kill_n = int(ev or 0) if not isinstance(ev, list) else len(ev)
                veh_n = int(m.get("vehicleKills") or 0)
            nok_ev = m.get("noks") or []
            if isinstance(nok_ev, list) and nok_ev and isinstance(nok_ev[0], dict):
                nok_n = sum(1 for e in nok_ev if e.get("kind") == "nok")
            else:
                nok_n = len(nok_ev) if isinstance(nok_ev, list) else int(nok_ev or 0)
            deaths = m.get("deaths") or []
            death_n = len(deaths) if isinstance(deaths, list) else int(deaths or 0)
            rev = m.get("revives") or []
            rev_n = len(rev) if isinstance(rev, list) else int(rev or 0)
            ms.append(
                {
                    "id": m.get("id"),
                    "kills": kill_n,
                    "giveupKills": True,
                    "deaths": death_n,
                    "noks": nok_n,
                    "revives": rev_n,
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
            "predatorPlace": p.get("predatorPlace"),
            "matches": ms,
        }
        if p.get("steamId"):
            row["steamId"] = p.get("steamId")
        slim[k] = row
    return slim


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()
    if not args.dry_run and not args.apply:
        ap.error("pass --dry-run or --apply")

    if not LEDGER.is_file() or not LADDER.is_file():
        raise SystemExit(f"missing {LEDGER} or {LADDER}")

    url = load_db_url()
    nick_map = load_user_nick_to_steam(url)
    print(f"nick→steam map: {len(nick_map)} (db={'yes' if url else 'no'})", flush=True)

    ledger = json.loads(LEDGER.read_text(encoding="utf-8"))
    ladder = json.loads(LADDER.read_text(encoding="utf-8"))
    players_in = ledger.get("players") or {}
    print(f"ledger players in: {len(players_in)}", flush=True)

    players_out, stats = remap(players_in, nick_map)
    print(f"stats: {stats}", flush=True)
    print(f"ledger players out: {len(players_out)}", flush=True)

    for steam, label in (
        ("76561198941350361", "BB angel"),
        ("76561198421145708", "Alan"),
        ("76561198730638062", "ALPHA ·8062"),
    ):
        row = players_out.get(steam_history_key(steam))
        if row:
            print(
                f"  {label}: rp={row.get('rp')} matches={len(row.get('matches') or [])} nick={row.get('nick')}",
                flush=True,
            )
        else:
            print(f"  {label}: MISSING after remap", flush=True)

    if args.dry_run:
        print("dry-run OK — no write", flush=True)
        return

    bak = PUB / f"_bak_steam_keys_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}"
    bak.mkdir(parents=True, exist_ok=True)
    shutil.copy2(LEDGER, bak / "rp-ledger.json")
    shutil.copy2(LADDER, bak / "rp-ladder.json")
    print(f"backup → {bak}", flush=True)

    ranked = sorted(
        players_out.items(),
        key=lambda x: -float(x[1].get("rp") or 0),
    )
    leaderboard = [
        {
            "nick": p["nick"],
            "rp": p["rp"],
            "rankLabel": p["rankLabel"],
            "rankKey": p["rankKey"],
            "predatorPlace": p.get("predatorPlace"),
        }
        for _k, p in ranked
    ]
    now = datetime.now(timezone.utc).isoformat()
    ledger["players"] = players_out
    ledger["leaderboard"] = leaderboard
    ledger["updatedAt"] = now
    LEDGER.write_text(
        json.dumps(ledger, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    slim_players = slim_from_full(players_out)
    ladder["players"] = slim_players
    ladder["leaderboard"] = leaderboard
    ladder["updatedAt"] = now
    LADDER.write_text(
        json.dumps(ladder, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    print(f"wrote {LEDGER.name} + {LADDER.name}", flush=True)

    try:
        import rp_ladder_db as DB  # noqa: WPS433

        DB.sync_required("PUBLIC", ladder)
        print("DB PUBLIC ladder replaced", flush=True)
    except Exception as e:
        print(f"warn: DB publish skipped: {type(e).__name__}: {e}", flush=True)

    try:
        import publish_public_surfaces as PUBLISH  # noqa: WPS433

        PUBLISH.drop_rating_cache()
    except Exception as e:
        print(f"warn: cache drop: {e}", flush=True)

    print("done", flush=True)


if __name__ == "__main__":
    main()
