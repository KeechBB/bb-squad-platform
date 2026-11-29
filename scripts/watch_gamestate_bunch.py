#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Watch Squad GameState bunch >64 KB (infinite map load for joiners).

Alerts → BB-Squad Alert. Status JSON → admin «Нагрузка» on the site.
No auto EndMatch — только мониторинг + Telegram.
"""
from __future__ import annotations

import json
import re
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import bb_alerts  # noqa: E402

LOG_ROOT = Path("/var/www/bb-squad-logs")
STATE_PATH = HERE / "_tmp_gamestate_bunch_state.json"
# Читает сайт: /api/admin/load → AdminLoadPanel
UI_PATH = HERE.parent / "data" / "ops" / "gamestate-bunch.json"
QUIET_SEC = 600
MAX_EVENTS = 80
DEFAULT_LOOP_SEC = 8
NEEDLE = "exceeding max allowed size"
LAYER_RE = re.compile(r"Gameplay_Layers/([A-Za-z0-9_]+)")
SIZE_RE = re.compile(r"BunchSize=(\d+)")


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
        return {"files": {}, "events": []}
    try:
        doc = json.loads(STATE_PATH.read_text(encoding="utf-8"))
    except Exception:
        return {"files": {}, "events": []}
    if not isinstance(doc, dict):
        return {"files": {}, "events": []}
    doc.setdefault("files", {})
    doc.setdefault("events", [])
    return doc


def save_state(doc: dict) -> None:
    STATE_PATH.write_text(
        json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def write_ui(doc: dict) -> None:
    now = time.time()
    servers = []
    for name, slot in sorted((doc.get("files") or {}).items()):
        if not isinstance(slot, dict):
            continue
        last_error = float(slot.get("last_error") or 0)
        incident = bool(slot.get("incident"))
        # «Активно», если ошибки были < QUIET_SEC назад
        active = incident and last_error and (now - last_error) <= QUIET_SEC
        servers.append(
            {
                "server": name,
                "active": bool(active),
                "incident": incident,
                "lastErrorAt": int(last_error) if last_error else None,
                "lastBunchSize": int(slot.get("last_bunch_size") or 0) or None,
                "lastLayer": slot.get("last_layer") or None,
                "errorsInWindow": int(slot.get("errors_in_window") or 0),
                "limitBytes": 65536,
            }
        )
    events = doc.get("events") or []
    if not isinstance(events, list):
        events = []
    payload = {
        "updatedAt": int(now),
        "limitBytes": 65536,
        "limitKb": 64,
        "quietSec": QUIET_SEC,
        "servers": servers,
        "events": events[-MAX_EVENTS:],
        "note": "GameState >64 КБ → у заходящих вечная загрузка. Смени карту / EndMatch вручную.",
    }
    UI_PATH.parent.mkdir(parents=True, exist_ok=True)
    UI_PATH.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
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


def alert(server: str, count: int, biggest: int, layer: str) -> None:
    kb = f"{biggest / 1024:.1f}" if biggest else "?"
    lines = [
        "GameState >64 КБ — у части игроков вечная загрузка (звуки есть, карта нет).",
        f"пакет: {kb} КБ / лимит 64 КБ · ошибок за минуту: {count}",
    ]
    if layer:
        lines.append(f"слой: {layer}")
    lines.append("Смени карту / EndMatch вручную (автосброса нет).")
    lines.append("Мониторинг: Админка → Нагрузка → блок GameState 64 КБ.")
    bb_alerts.send(
        kind="сервер",
        title="Зависание загрузки (GameState >64КБ)",
        level="crit",
        server=server,
        lines=lines,
        details={"действие": "смени карту вручную в панельке"},
        force=True,
    )


def push_event(doc: dict, server: str, count: int, biggest: int, layer: str) -> None:
    events = doc.setdefault("events", [])
    if not isinstance(events, list):
        events = []
        doc["events"] = events
    events.append(
        {
            "t": int(time.time()),
            "server": server,
            "count": count,
            "bunchSize": biggest,
            "layer": layer or None,
            "limitBytes": 65536,
        }
    )
    doc["events"] = events[-MAX_EVENTS:]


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
                "last_bunch_size": 0,
                "last_layer": "",
                "errors_in_window": 0,
            }
            print(f"seed {server} offset={size}", flush=True)
            continue
        offset = int(slot.get("offset") or 0)
        new_offset, text = read_new(path, offset)
        slot["offset"] = new_offset
        count, biggest, layer = scan_text(text)
        last_error = float(slot.get("last_error") or 0)
        incident = bool(slot.get("incident"))
        if count:
            fresh = (not incident) or (now - last_error) > QUIET_SEC
            slot["last_error"] = now
            slot["incident"] = True
            slot["last_bunch_size"] = biggest
            slot["last_layer"] = layer
            slot["errors_in_window"] = count
            push_event(doc, server, count, biggest, layer)
            if fresh:
                alert(server, count, biggest, layer)
                print(f"alert {server} n={count} size={biggest} {layer}", flush=True)
            else:
                print(f"quiet {server} n={count} still in incident", flush=True)
        elif incident and last_error and (now - last_error) > QUIET_SEC:
            slot["incident"] = False
            slot["errors_in_window"] = 0
            print(f"incident closed {server}", flush=True)
    save_state(doc)
    write_ui(doc)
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


def loop_forever(interval: float) -> int:
    sec = max(3.0, float(interval))
    print(f"gamestate watch loop every {sec:.0f}s → {UI_PATH}", flush=True)
    while True:
        try:
            watch()
        except Exception as exc:
            print(f"watch error: {exc}", flush=True)
        time.sleep(sec)


def main() -> int:
    if len(sys.argv) > 1 and sys.argv[1] == "--announce-restart":
        ok = sys.argv[2] == "ok" if len(sys.argv) > 2 else False
        detail = sys.argv[3] if len(sys.argv) > 3 else ""
        return announce_restart(ok, detail)
    if len(sys.argv) > 1 and sys.argv[1] == "--write-ui":
        write_ui(load_state())
        print(f"wrote {UI_PATH}")
        return 0
    if len(sys.argv) > 1 and sys.argv[1] == "--loop":
        interval = DEFAULT_LOOP_SEC
        if len(sys.argv) > 2:
            try:
                interval = float(sys.argv[2])
            except ValueError:
                interval = DEFAULT_LOOP_SEC
        return loop_forever(interval)
    return watch()


if __name__ == "__main__":
    raise SystemExit(main())
