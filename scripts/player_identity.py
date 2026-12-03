#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Steam-first identity helpers. Canon: docs/STEAM-IDENTITY-MIGRATION.md"""
from __future__ import annotations

import re

STEAM_RE = re.compile(r"^7656\d{13}$")


def is_steam_id(v: object) -> bool:
    return bool(STEAM_RE.fullmatch(str(v or "").strip()))


def normalize_steam(v: object) -> str | None:
    s = str(v or "").strip()
    return s if is_steam_id(s) else None


def steam_history_key(steam_id: str) -> str:
    return f"s#{str(steam_id).strip()}"


def identity_history_key(
    *, nick: str | None = None, steam_id: str | None = None
) -> str:
    st = normalize_steam(steam_id) or normalize_steam(nick)
    if st:
        return steam_history_key(st)
    n = str(nick or "").strip().lower().replace(" ", "")
    return n


def steam_at_sighting(
    sightings: list,
    nick_key: str,
    at,
) -> str:
    """Nearest Online IDs / Possess steam for nick_key with time ≤ at."""
    if at is None or not nick_key:
        return ""
    want = str(nick_key).strip().lower()
    best = ""
    best_t = None
    for row in sightings or []:
        if len(row) < 2:
            continue
        sat, steam = row[0], str(row[1] or "")
        nk = str(row[2] if len(row) > 2 else "").strip().lower()
        if nk != want or not is_steam_id(steam):
            continue
        if sat <= at and (best_t is None or sat >= best_t):
            best_t = sat
            best = steam
    return best


def colliding_nick_keys(sightings: list) -> set[str]:
    """nick_key with ≥2 distinct Steam IDs in sightings."""
    by: dict[str, set[str]] = {}
    for row in sightings or []:
        if len(row) < 3:
            continue
        steam = str(row[1] or "")
        nk = str(row[2] or "").strip().lower()
        if not nk or not is_steam_id(steam):
            continue
        by.setdefault(nk, set()).add(steam)
    return {nk for nk, steams in by.items() if len(steams) >= 2}


def ledger_player_key(
    nick_key: str,
    steam: str | None,
    *,
    colliding: set[str] | None = None,
) -> str:
    """RP ledger identity: s#steam when known; else nick (or nick#steam on collision)."""
    st = normalize_steam(steam)
    if st:
        return steam_history_key(st)
    nk = str(nick_key or "").strip().lower()
    plain = nk.split("#", 1)[0] if "#" in nk else nk
    if plain and colliding and (plain in colliding or nk in colliding):
        # без steam не склеиваем коллизию в один ключ — оставляем plain,
        # скорер не должен писать RP без steam на colliding nick
        return f"{plain}#unresolved" if plain else nk
    return plain or nk
