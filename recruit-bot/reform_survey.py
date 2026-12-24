# -*- coding: utf-8 -*-
"""Скрытые карточки опроса реформы. Не для сайта и не для KV."""
from __future__ import annotations

import json
import os
from pathlib import Path

HERE = Path(__file__).resolve().parent
CARD_DIR = Path(
    os.environ.get("REFORM_CARD_DIR")
    or "/var/www/bb-squad-platform/data/private/reform-survey-2026-12"
)


def card_path(steam_id: str) -> Path:
    safe = "".join(ch for ch in str(steam_id) if ch.isdigit()) or "unknown"
    return CARD_DIR / "cards" / f"{safe}.json"


def write_card(card: dict) -> None:
    steam = str(card.get("steamId") or "").strip()
    if not steam:
        return
    CARD_DIR.mkdir(parents=True, exist_ok=True)
    (CARD_DIR / "cards").mkdir(parents=True, exist_ok=True)
    os.chmod(CARD_DIR, 0o700)
    path = card_path(steam)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(card, ensure_ascii=False, indent=2), encoding="utf-8")
    os.chmod(tmp, 0o600)
    tmp.replace(path)
    os.chmod(path, 0o600)


def patch_card_answer(steam_id: str, answer: str, answered_at: str, status: str = "answered") -> None:
    path = card_path(steam_id)
    if not path.is_file():
        return
    card = json.loads(path.read_text(encoding="utf-8"))
    survey = card.setdefault("survey", {})
    survey["status"] = status or "answered"
    if status == "answered":
        survey["answeredAt"] = answered_at
    survey["answer"] = answer
    write_card(card)
