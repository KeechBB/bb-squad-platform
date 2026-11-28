#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Ops alert + auto-heal: Squad dropped the GameState bunch (over 64 KB).

That drop is why clients sit on an infinite map load. One Telegram message
per incident. On PB1 we also end the match so people can join again — the
64 KB Unreal limit cannot be raised; skipping the bloated round is the fix.
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import bb_alerts  # noqa: E402

LOG_ROOT = Path("/var/www/bb-squad-logs")
STATE_PATH = HERE / "_tmp_gamestate_bunch_state.json"
QUIET_SEC = 600
# Не долбить EndMatch каждые 30 сек, если следующая карта тоже сразу жирная.
HEAL_COOLDOWN_SEC = 900
# Автолечение только паблика (PB1). TR — только алерт.
AUTO_HEAL_SERVERS = frozenset({"PB1"})
NEEDLE = "exceeding max allowed size"
LAYER_RE = re.compile(r"Gameplay_Layers/([A-Za-z0-9_]+)")
SIZE_RE = re.compile(r"BunchSize=(\d+)")
RCON = HERE / "panelka_rcon.py"


def logs() -> list[tuple[str, Path]]:
    found: list[tuple[str, Path]] = []
    if not LOG_ROOT.is_dir():
        return found
    for folder in sorted(LOG_ROOT.iterdir()):
        if not folder.is_dir():
            continue
        path = folder / "_live" / "SquadGame.log"
        if path.is_file():
            found.append((folder.name, path))
    return found


def load_state() -> dict:
    if not STATE_PATH.is_file():
        return {"files": {}}
    try:
        doc = json.loads(STATE_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {"files": {}}
    if not isinstance(doc, dict):
        return {"files": {}}
    doc.setdefault("files", {})
    return doc


def save_state(doc: dict) -> None:
    STATE_PATH.write_text(
        json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def read_new(path: Path, offset: int) -> tuple[int, str]:
    size = path.stat().st_size
    if size < offset:
        offset = 0
    if size == offset:
        return size, ""
    with path.open("rb") as handle:
        handle.seek(offset)
        blob = handle.read(min(size - offset, 2_000_000))
    return offset + len(blob), blob.decode("utf-8", "replace")


def scan_text(text: str) -> tuple[int, int, str]:
    count = 0
    biggest = 0
    layer = ""
    for line in text.splitlines():
        if NEEDLE not in line or "BP_GameStateSquad" not in line:
            continue
        count += 1
        size_m = SIZE_RE.search(line)
        if size_m:
            biggest = max(biggest, int(size_m.group(1)))
        layer_m = LAYER_RE.search(line)
        if layer_m:
            layer = layer_m.group(1)
    return count, biggest, layer


def rcon_cmd(server: str, action: str, layer: str = "_") -> dict:
    if not RCON.is_file():
        return {"ok": False, "error": "panelka_rcon.py missing"}
    try:
        proc = subprocess.run(
            [sys.executable, str(RCON), "cmd", server, action, layer, "_"],
            cwd=str(HERE.parent),
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
    except Exception as exc:
        return {"ok": False, "error": str(exc)}
    raw = (proc.stdout or "").strip().splitlines()
    # agent sync noise may precede JSON
    for line in reversed(raw):
        line = line.strip()
        if line.startswith("{"):
            try:
                data = json.loads(line)
            except json.JSONDecodeError:
                continue
            if isinstance(data, dict):
                return data
    err = (proc.stderr or proc.stdout or "rcon failed").strip()
    return {"ok": False, "error": err[-500:]}


def heal_pb1(layer: str) -> dict:
    """Сбросить жирный матч → следующая карта из ротации (заход снова работает)."""
    msg = (
        "Авто: снимок матча >64КБ — заход зависает. "
        "Завершаем раунд, следующая карта."
    )
    if layer:
        msg = f"{msg} Было: {layer}."
    broadcast = rcon_cmd("PB1", "say", msg[:160] if len(msg) > 160 else msg)
    ended = rcon_cmd("PB1", "end", "_")
    return {
        "broadcast": broadcast,
        "end": ended,
        "ok": bool(ended.get("ok")),
    }


def alert(
    server: str,
    count: int,
    biggest: int,
    layer: str,
    healed: bool | None = None,
    heal_detail: str = "",
) -> None:
    kb = f"{biggest / 1024:.1f}" if biggest else "?"
    lines = [
        "GameState >64 КБ — у части игроков вечная загрузка (звуки есть, карта нет).",
        f"пакет: {kb} КБ / лимит 64 КБ · ошибок за минуту: {count}",
    ]
    if layer:
        lines.append(f"слой: {layer}")
    if server in AUTO_HEAL_SERVERS:
        lines.append("PB1: автолечение EndMatch (если не на кулдауне 15 мин).")
    else:
        lines.append("Только алерт — смени карту / EndMatch вручную.")
    if healed is True:
        lines.append("авто: EndMatch отправлен → жди следующую карту / seed.")
    elif healed is False:
        lines.append(f"авто EndMatch не вышел: {heal_detail or 'ошибка'}")
    details = {
        "действие": (
            "авто EndMatch на PB1"
            if server in AUTO_HEAL_SERVERS
            else "смени карту вручную в панельке"
        )
    }
    if heal_detail:
        details["heal"] = heal_detail[:300]
    bb_alerts.send(
        kind="сервер",
        title="Зависание загрузки (GameState >64КБ)",
        level="crit",
        server=server,
        lines=lines,
        details=details,
        force=True,
    )
    # Отдельное «ок» в тот же BB-Squad Alert — видно, что автофикс сработал.
    if healed is True:
        bb_alerts.send(
            kind="сервер",
            title="Авто: матч сброшен после GameState >64КБ",
            level="ok",
            server=server,
            lines=[
                "EndMatch ушёл на сервер — заход должен ожить на следующей карте.",
                f"было: {layer or '—'}",
                f"пакет до сброса: {kb} КБ",
            ],
            force=True,
        )


def watch() -> int:
    doc = load_state()
    files = doc["files"]
    now = time.time()
    for server, path in logs():
        slot = files.get(server)
        size = path.stat().st_size
        if not isinstance(slot, dict):
            files[server] = {
                "offset": size,
                "incident": False,
                "last_error": 0,
                "last_heal": 0,
            }
            print(f"seed {server} offset={size}", flush=True)
            continue
        offset = int(slot.get("offset") or 0)
        new_offset, text = read_new(path, offset)
        slot["offset"] = new_offset
        count, biggest, layer = scan_text(text)
        last_error = float(slot.get("last_error") or 0)
        last_heal = float(slot.get("last_heal") or 0)
        incident = bool(slot.get("incident"))
        if count:
            fresh = (not incident) or (now - last_error) > QUIET_SEC
            slot["last_error"] = now
            slot["incident"] = True
            if fresh:
                healed: bool | None = None
                heal_detail = ""
                if server in AUTO_HEAL_SERVERS:
                    if (now - last_heal) < HEAL_COOLDOWN_SEC:
                        heal_detail = (
                            f"cooldown {int(HEAL_COOLDOWN_SEC - (now - last_heal))}s"
                        )
                        healed = False
                        print(f"heal-skip {server} {heal_detail}", flush=True)
                    else:
                        result = heal_pb1(layer)
                        slot["last_heal"] = now
                        healed = bool(result.get("ok"))
                        heal_detail = json.dumps(result, ensure_ascii=False)[:400]
                        print(
                            f"heal {server} ok={healed} layer={layer}",
                            flush=True,
                        )
                alert(server, count, biggest, layer, healed, heal_detail)
                print(f"alert {server} n={count} size={biggest} {layer}", flush=True)
            else:
                print(f"quiet {server} n={count} still in incident", flush=True)
        elif incident and last_error and (now - last_error) > QUIET_SEC:
            slot["incident"] = False
            print(f"incident closed {server}", flush=True)
    save_state(doc)
    return 0


def announce_restart(ok: bool, detail: str) -> int:
    if ok:
        bb_alerts.send(
            kind="сервер",
            title="PB1 перезапущен",
            level="ok",
            server="PB1",
            lines=[
                "Причина: состояние матча не влезло в пакет, игроки зависли на загрузке.",
                detail or "Сервер снова поднимается, заход через минуту.",
            ],
            force=True,
        )
    else:
        bb_alerts.send(
            kind="сервер",
            title="PB1 не перезапустился",
            level="crit",
            server="PB1",
            lines=[detail or "процесс не поднялся"],
            force=True,
        )
    return 0


def main() -> int:
    if len(sys.argv) > 1 and sys.argv[1] == "--announce-restart":
        ok = sys.argv[2] == "ok" if len(sys.argv) > 2 else False
        detail = sys.argv[3] if len(sys.argv) > 3 else ""
        return announce_restart(ok, detail)
    if len(sys.argv) > 1 and sys.argv[1] == "--heal-now":
        layer = sys.argv[2] if len(sys.argv) > 2 else ""
        result = heal_pb1(layer)
        print(json.dumps(result, ensure_ascii=False))
        return 0 if result.get("ok") else 1
    return watch()


if __name__ == "__main__":
    raise SystemExit(main())
