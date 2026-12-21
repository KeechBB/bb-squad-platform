#!/usr/bin/env python3
"""Public RP shards. The scorer must not load the multi-GB rp-ledger.json.

Layout under data/public/rp-store/:
  index.json
  players/<hex-key>.json
  blocks/<hex-match-id>.json

Drilldown reads one player file. Battle Pass reads one match block.
"""
from __future__ import annotations

import json
import os
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
PUBLIC = ROOT / "data" / "public"
LEDGER = PUBLIC / "rp-ledger.json"
LADDER = PUBLIC / "rp-ladder.json"
STORE = PUBLIC / "rp-store"
INDEX = STORE / "index.json"
PLAYERS = STORE / "players"
BLOCKS = STORE / "blocks"


def shard_name(key: str) -> str:
    return str(key).encode("utf-8").hex() + ".json"


def player_path(key: str) -> Path:
    return PLAYERS / shard_name(key)


def block_path(match_id: str) -> Path:
    return BLOCKS / shard_name(match_id)


def _atomic_write(path: Path, payload: dict | list) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")) + "\n",
        encoding="utf-8",
    )
    os.replace(tmp, path)


def load_index() -> dict | None:
    if not INDEX.is_file():
        return None
    try:
        doc = json.loads(INDEX.read_text(encoding="utf-8"))
    except Exception:
        return None
    if not isinstance(doc, dict) or not doc.get("ready"):
        return None
    return doc


def ready() -> bool:
    return load_index() is not None and PLAYERS.is_dir() and BLOCKS.is_dir()


def load_player(key: str) -> dict | None:
    path = player_path(key)
    if not path.is_file():
        return None
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None
    return doc if isinstance(doc, dict) else None


def save_player(key: str, player: dict) -> None:
    _atomic_write(player_path(key), player)


def load_block(match_id: str) -> dict | None:
    path = block_path(match_id)
    if not path.is_file():
        return None
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return None
    return doc if isinstance(doc, dict) else None


def save_block(block: dict) -> None:
    mid = str(block.get("id") or "")
    if not mid:
        return
    _atomic_write(block_path(mid), block)


def load_slim() -> dict:
    if not LADDER.is_file():
        return {}
    try:
        doc = json.loads(LADDER.read_text(encoding="utf-8"))
    except Exception:
        return {}
    return doc if isinstance(doc, dict) else {}


def _json_default(value):
    try:
        return float(value)
    except Exception:
        return str(value)


def _split_with_ijson(ledger: Path) -> tuple[int, int]:
    import ijson

    n_players = 0
    n_blocks = 0
    with ledger.open("rb") as fh:
        for key, player in ijson.kvitems(fh, "players", use_float=True):
            if not isinstance(player, dict):
                continue
            save_player(str(key), player)
            n_players += 1
            if n_players % 2000 == 0:
                print(f"rp-store split players={n_players}", flush=True)
    with ledger.open("rb") as fh:
        for block in ijson.items(fh, "matches.item", use_float=True):
            if not isinstance(block, dict) or not block.get("id"):
                continue
            save_block(block)
            n_blocks += 1
            if n_blocks % 200 == 0:
                print(f"rp-store split blocks={n_blocks}", flush=True)
    return n_players, n_blocks


def ensure_split(ledger: Path | None = None, ladder: Path | None = None) -> dict:
    """Split the frozen ledger once. Later scores update shards only."""
    ledger = ledger or LEDGER
    ladder = ladder or LADDER
    current = load_index()
    if current:
        return current
    if not ledger.is_file():
        raise SystemExit(f"rp-store: missing ledger {ledger}")
    st = ledger.stat()
    PLAYERS.mkdir(parents=True, exist_ok=True)
    BLOCKS.mkdir(parents=True, exist_ok=True)
    print(
        f"rp-store: splitting {ledger} ({st.st_size} bytes) — ledger itself stays frozen",
        flush=True,
    )
    n_players, n_blocks = _split_with_ijson(ledger)
    slim_players = 0
    slim_matches = 0
    if ladder.is_file():
        slim = load_slim()
        slim_players = len(slim.get("players") or {})
        slim_matches = len(slim.get("matches") or [])
    if slim_players and n_players < int(slim_players * 0.9):
        raise SystemExit(
            f"rp-store: split players {n_players} < slim {slim_players}"
        )
    if slim_matches and n_blocks < int(slim_matches * 0.9):
        raise SystemExit(
            f"rp-store: split blocks {n_blocks} < slim matches {slim_matches}"
        )
    index = {
        "ready": True,
        "splitAt": datetime.now(timezone.utc).isoformat(),
        "ledgerBytes": st.st_size,
        "ledgerMtime": int(st.st_mtime),
        "players": n_players,
        "blocks": n_blocks,
    }
    _atomic_write(INDEX, index)
    print(
        f"rp-store: ready players={n_players} blocks={n_blocks}",
        flush=True,
    )
    return index


def bp_matches_after(cutover: str) -> list[dict]:
    """Match blocks after cutover, one file at a time for the caller to consume.

    Returns slim stubs with id only when the block file is missing, so audit
    can still see the hole. Callers that score must load_block().
    """
    slim = load_slim()
    out: list[dict] = []
    for row in slim.get("matches") or []:
        if not isinstance(row, dict):
            continue
        mid = str(row.get("id") or "")
        if not mid or (cutover and mid <= cutover):
            continue
        block = load_block(mid)
        if block:
            out.append(block)
        else:
            out.append({"id": mid, "date": row.get("date"), "map": row.get("map")})
    out.sort(key=lambda m: str(m.get("id") or ""))
    return out
