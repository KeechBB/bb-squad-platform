#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
PB1 (TPUB1 / Фруктовый сад) watchdog.

1) Если процесс/RCON мёртв → алерт + авто-рестарт (panelka server-restart).
2) Новый Fatal/SIGSEGV в SquadGame.log → алерт в BB-Squad Alert.
3) Проверка обновления Squad DS (403240); ночью 06:00–06:25 МСК при 0 игроках
   — steamcmd update + старт (startserver6.sh).

Cron (каждую минуту):
  * * * * * root flock -n /tmp/bb-pb1-watchdog.lock \\
    cd /var/www/bb-squad-platform/scripts && .venv-collector/bin/python bb_pb1_watchdog.py \\
    >>/var/log/bb-pb1-watchdog.log 2>&1
"""
from __future__ import annotations

import json
import os
import re
import sys
import time
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import bb_alerts as A  # noqa: E402
from panelka_rcon import _ssh_connect, server_restart, status  # noqa: E402

MSK = timezone(timedelta(hours=3), name="MSK")
STATE = HERE / "_tmp_pb1_watchdog_state.json"
APP_ID = "403240"
HOST_KEY = "TPUB1"
UI_KEY = "PB1"
LOG_PATH = f"/home/squad/servers/{HOST_KEY}/SquadGame/Saved/Logs/SquadGame.log"
MANIFEST = f"/home/squad/servers/{HOST_KEY}/steamapps/appmanifest_{APP_ID}.acf"
START_SH = "/home/squad/servers/startserver6.sh"
UPDATE_SCRIPT = "/home/squad/servers/update_squad6.txt"

# RCON может молчать при старте карты — копим провалы
FAIL_THRESHOLD = int(os.environ.get("BB_PB1_FAIL_THRESHOLD", "2"))
# Не рестартить чаще чем раз в N сек
RESTART_COOLDOWN_SEC = int(os.environ.get("BB_PB1_RESTART_COOLDOWN", "180"))
# После рестарта дать подняться
GRACE_AFTER_RESTART_SEC = int(os.environ.get("BB_PB1_GRACE_SEC", "120"))


def _load() -> dict:
    if not STATE.is_file():
        return {}
    try:
        return json.loads(STATE.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _save(st: dict) -> None:
    STATE.write_text(json.dumps(st, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def _sh(cmd: str, timeout: int = 60) -> str:
    client = _ssh_connect()
    _i, o, e = client.exec_command(cmd, timeout=timeout)
    return (o.read() + e.read()).decode("utf-8", "replace").strip()


def _pb1_row() -> dict:
    try:
        data = status(UI_KEY)
        rows = data.get("servers") or []
        return rows[0] if rows else {"error": "empty status", "key": UI_KEY}
    except Exception as exc:
        return {"error": str(exc), "key": UI_KEY}


def _process_alive() -> bool:
    out = _sh(
        f"pgrep -f '/home/squad/servers/{HOST_KEY}/SquadGame/Binaries/Linux/SquadGameServer' >/dev/null "
        f"&& echo ALIVE || echo DEAD",
        timeout=30,
    )
    return "ALIVE" in out


def _is_down(row: dict) -> bool:
    if row.get("error"):
        return True
    # «нет ответа» без аптайма
    if str(row.get("map") or "") == "нет ответа":
        return True
    if not _process_alive():
        return True
    return False


def check_down_and_restart(st: dict) -> None:
    now = time.time()
    last_restart = float(st.get("last_restart_at") or 0)
    if last_restart and (now - last_restart) < GRACE_AFTER_RESTART_SEC:
        print(f"grace after restart {int(GRACE_AFTER_RESTART_SEC - (now - last_restart))}s", flush=True)
        return

    row = _pb1_row()
    down = _is_down(row)
    fails = int(st.get("fail_count") or 0)
    was_down = bool(st.get("down"))

    if not down:
        if was_down:
            A.send(
                kind="pb1",
                title="PB1 снова онлайн",
                level="ok",
                server="PB1 · Фруктовый сад",
                lines=[
                    f"карта: {row.get('map') or '—'} / {row.get('layer') or '—'}",
                    f"игроков: {row.get('players')}",
                    f"uptime: {row.get('uptimeSec')}с",
                ],
                force=True,
                cooldown=0,
            )
        st["down"] = False
        st["fail_count"] = 0
        st["last_ok_at"] = now
        st["last_ok"] = {
            "map": row.get("map"),
            "layer": row.get("layer"),
            "players": row.get("players"),
            "uptimeSec": row.get("uptimeSec"),
        }
        print(
            f"pb1 ok players={row.get('players')} up={row.get('uptimeSec')} "
            f"{row.get('layer')}",
            flush=True,
        )
        return

    fails += 1
    st["fail_count"] = fails
    st["down"] = True
    st["last_down_at"] = now
    detail = row.get("error") or f"map={row.get('map')} layer={row.get('layer')}"
    print(f"pb1 DOWN fail={fails}/{FAIL_THRESHOLD} {detail}", flush=True)

    if fails < FAIL_THRESHOLD:
        return
    if last_restart and (now - last_restart) < RESTART_COOLDOWN_SEC:
        print("restart cooldown", flush=True)
        return

    A.send(
        kind="pb1",
        title="PB1 упал — поднимаю",
        level="crit",
        server="PB1 · Фруктовый сад",
        lines=[
            f"деталь: {detail}",
            f"провалов подряд: {fails}",
            "действие: panelka server-restart PB1",
        ],
        force=True,
        cooldown=0,
    )
    try:
        result = server_restart(UI_KEY)
    except Exception as exc:
        result = {"ok": False, "error": str(exc)}
    st["last_restart_at"] = time.time()
    st["fail_count"] = 0
    st["last_restart_result"] = result
    if result.get("ok"):
        A.send(
            kind="pb1",
            title="PB1 рестарт запущен",
            level="ok",
            server="PB1 · Фруктовый сад",
            lines=[str(result.get("reply") or result)],
            force=True,
            cooldown=0,
        )
        print("restart ok", result, flush=True)
    else:
        A.send(
            kind="pb1",
            title="PB1 рестарт НЕ удался",
            level="crit",
            server="PB1 · Фруктовый сад",
            lines=[str(result.get("error") or result)],
            force=True,
            cooldown=0,
        )
        print("restart FAIL", result, flush=True)


_FATAL_RE = re.compile(
    r"\[(?P<ts>\d{4}\.\d{2}\.\d{2}-\d{2}\.\d{2}\.\d{2}:\d+)\]"
    r".*?(?:LogCore: Fatal error|Critical error|SIGSEGV)",
    re.I,
)


def check_fatal(st: dict) -> None:
    # последние ~200 строк достаточно — Fatal был в хвосте
    raw = _sh(f"tail -n 250 {LOG_PATH} 2>/dev/null", timeout=40)
    if not raw:
        return
    hits = list(_FATAL_RE.finditer(raw))
    if not hits:
        return
    last = hits[-1]
    stamp = last.group("ts")
    if stamp == st.get("last_fatal_ts"):
        return
    # контекст вокруг
    lines = raw.splitlines()
    idx = next((i for i, ln in enumerate(lines) if stamp in ln and ("Fatal" in ln or "Critical" in ln or "SIGSEGV" in ln)), -1)
    snippet = "\n".join(lines[max(0, idx - 3) : idx + 8]) if idx >= 0 else last.group(0)
    st["last_fatal_ts"] = stamp
    st["last_fatal_at"] = time.time()
    A.send(
        kind="pb1-fatal",
        title="PB1 Fatal / SIGSEGV в логе",
        level="crit",
        server="PB1 · Фруктовый сад",
        lines=[
            f"метка лога: {stamp} (UTC в файле)",
            "часто рядом: обрыв Epic EOS / AntiCheat",
            "———",
            snippet[:900],
        ],
        force=True,
        cooldown=0,
    )
    print(f"fatal alert {stamp}", flush=True)


def _local_buildid() -> str:
    raw = _sh(f"grep -m1 buildid {MANIFEST} 2>/dev/null || true", timeout=30)
    m = re.search(r'"buildid"\s+"(\d+)"', raw)
    return m.group(1) if m else ""


def _remote_buildid() -> str:
    """SteamCMD.info API — без нагрузки на game host."""
    url = f"https://api.steamcmd.net/v1/info/{APP_ID}"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "BB-PB1-Watchdog/1.0"})
        with urllib.request.urlopen(req, timeout=20) as resp:
            data = json.loads(resp.read().decode("utf-8", "replace"))
        # shapes vary: data.data.403240.data.buildid OR depots
        node = data.get("data") or data
        if isinstance(node, dict) and APP_ID in node:
            node = node[APP_ID]
        if isinstance(node, dict) and "data" in node:
            node = node["data"]
        if isinstance(node, dict):
            bid = str(node.get("buildid") or node.get("buildId") or "")
            if bid.isdigit():
                return bid
            public = (node.get("depots") or {}).get("branches") or {}
            pub = public.get("public") or {}
            bid = str(pub.get("buildid") or pub.get("buildid") or "")
            if bid.isdigit():
                return bid
    except Exception as exc:
        print(f"remote buildid fail: {exc}", flush=True)
    return ""


def check_update(st: dict, *, apply_if_safe: bool) -> None:
    now = time.time()
    last_check = float(st.get("update_check_at") or 0)
    # не чаще раза в час, кроме ночного окна apply
    if not apply_if_safe and last_check and (now - last_check) < 3600:
        return

    local = _local_buildid()
    remote = _remote_buildid()
    st["update_check_at"] = now
    st["local_buildid"] = local
    st["remote_buildid"] = remote
    print(f"build local={local} remote={remote}", flush=True)

    if not local or not remote:
        return
    if local == remote:
        st["update_pending"] = False
        return

    st["update_pending"] = True
    if st.get("update_alerted_build") != remote:
        A.send(
            kind="pb1-update",
            title="Доступно обновление Squad DS (PB1)",
            level="warn",
            server="PB1 · Фруктовый сад",
            lines=[
                f"сейчас: build {local}",
                f"Steam: build {remote}",
                "ночью 06:00–06:25 МСК при 0 игроках накачу сам",
            ],
            force=True,
            cooldown=0,
        )
        st["update_alerted_build"] = remote

    if not apply_if_safe:
        return

    row = _pb1_row()
    players = int(row.get("players") or 0)
    if players > 0:
        A.send(
            kind="pb1-update",
            title="Обновление PB1 отложено — есть игроки",
            level="warn",
            server="PB1 · Фруктовый сад",
            lines=[f"игроков: {players}", f"build {local} → {remote}"],
            force=True,
            cooldown=3600,
        )
        return

    # полный цикл: kill + steamcmd (внутри startserver6) + start
    A.send(
        kind="pb1-update",
        title="Накатываю обновление Squad DS на PB1",
        level="info",
        server="PB1 · Фруктовый сад",
        lines=[f"build {local} → {remote}", f"скрипт: {START_SH}"],
        force=True,
        cooldown=0,
    )
    ok = _apply_update_restart()
    st["last_update_apply_at"] = time.time()
    st["last_restart_at"] = time.time()
    if ok:
        st["update_pending"] = False
        A.send(
            kind="pb1-update",
            title="Обновление PB1 запущено",
            level="ok",
            server="PB1 · Фруктовый сад",
            lines=["steamcmd + старт через startserver6.sh", "подожди ~2–5 мин"],
            force=True,
            cooldown=0,
        )
    else:
        A.send(
            kind="pb1-update",
            title="Обновление PB1 НЕ удалось",
            level="crit",
            server="PB1 · Фруктовый сад",
            lines=["смотри /tmp/bb-panelka-restart-TPUB1.log"],
            force=True,
            cooldown=0,
        )


def _apply_update_restart() -> bool:
    """Stop PB1, run startserver6.sh (steamcmd app_update + launch) in screen."""
    script = r"""
set -e
HK=TPUB1
needle=/home/squad/servers/$HK/SquadGame/Binaries/Linux/SquadGameServer
for pid in $(pgrep -f "$needle" || true); do kill -15 "$pid" 2>/dev/null || true; done
sleep 2
for pid in $(pgrep -f "$needle" || true); do kill -9 "$pid" 2>/dev/null || true; done
screen -ls | awk '/\.'"$HK"'/ {print $1}' | while read -r s; do screen -S "$s" -X quit 2>/dev/null || true; done
sleep 1
rm -f /tmp/bb-panelka-restart-TPUB1.log
screen -L -Logfile /tmp/bb-panelka-restart-TPUB1.log -a -U -dmS "$HK" bash -lc '/home/squad/servers/startserver6.sh'
sleep 5
pgrep -f "$needle" >/dev/null && echo UPDATE_START_OK || echo UPDATE_START_FAIL
"""
    out = _sh(script, timeout=120)
    print("update apply:", out[-500:], flush=True)
    # steamcmd may still be running — OK if screen lives
    if "UPDATE_START_OK" in out:
        return True
    # steamcmd long: screen exists even if binary not yet
    alive = _sh("screen -ls | grep -F .TPUB1 || true", timeout=20)
    return "TPUB1" in alive


def _in_night_update_window(now: datetime | None = None) -> bool:
    dt = now or datetime.now(MSK)
    return dt.hour == 6 and dt.minute <= 25


def ensure_pb1_fog_off(st: dict) -> None:
    """PB1 canon: RAAS без тумана войны — все точки видны.
    Squad сбрасывает FogOfWar при смене карты → ставим 0 при смене слоя
    (и раз в 10 мин запасным пульсом).
    """
    try:
        from panelka_rcon import agent_request  # noqa: WPS433
    except Exception as exc:
        print(f"fog import fail: {exc}", flush=True)
        return
    row = _pb1_row()
    if _is_down(row):
        return
    layer = str(row.get("layer") or row.get("map") or "").strip()
    now = time.time()
    last_layer = str(st.get("fogLayer") or "")
    last_at = float(st.get("fogSetAt") or 0)
    need = (layer and layer != last_layer) or (now - last_at > 600)
    if not need:
        return
    try:
        out = agent_request(
            "POST",
            "/cmd",
            {"key": UI_KEY, "command": "AdminSetFogOfWar 0"},
            timeout=20,
        )
        ok = bool(out.get("ok"))
        print(
            f"fog-off layer={layer!r} ok={ok} ms={out.get('ms')}",
            flush=True,
        )
        if ok:
            st["fogLayer"] = layer or last_layer
            st["fogSetAt"] = now
    except Exception as exc:
        print(f"fog-off fail: {exc}", flush=True)


def main() -> int:
    st = _load()
    try:
        check_down_and_restart(st)
    except Exception as exc:
        print(f"down check fail: {exc}", flush=True)
        A.send(
            kind="pb1",
            title="PB1 watchdog ошибка проверки",
            level="warn",
            lines=[str(exc)[:400]],
            cooldown=900,
        )
    try:
        check_fatal(st)
    except Exception as exc:
        print(f"fatal check fail: {exc}", flush=True)

    try:
        apply = _in_night_update_window()
        # в ночном окне — каждый прогон; днём — раз в час внутри функции
        check_update(st, apply_if_safe=apply)
    except Exception as exc:
        print(f"update check fail: {exc}", flush=True)

    try:
        ensure_pb1_fog_off(st)
    except Exception as exc:
        print(f"fog ensure fail: {exc}", flush=True)

    _save(st)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
