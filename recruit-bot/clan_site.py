# -*- coding: utf-8 -*-
"""Сверка и кик по клану BlackBerry. Игрок на сайте ищется по SteamID64."""
from __future__ import annotations

import os
import time
import secrets
from typing import Any

_clan: dict[str, Any] | None = None
_clan_at = 0.0


def _psycopg_dsn(url: str) -> str:
    if "://" not in url or "?" not in url:
        return url
    base, _, qs = url.partition("?")
    kept = [p for p in qs.split("&") if p and not p.lower().startswith("schema=")]
    return f"{base}?{'&'.join(kept)}" if kept else base


def _connect():
    url = _psycopg_dsn((os.environ.get("DATABASE_URL") or "").strip())
    if not url:
        raise RuntimeError("DATABASE_URL пуст")
    import psycopg2
    import psycopg2.extras

    conn = psycopg2.connect(url)
    conn.autocommit = False
    return conn, psycopg2.extras


def clan() -> dict[str, Any] | None:
    """id, tag, name. Кэш на минуту."""
    global _clan, _clan_at
    if _clan and time.time() - _clan_at < 60:
        return _clan
    name = (os.environ.get("CLAN_NAME") or "BlackBerry").strip()
    tag = (os.environ.get("CLAN_TAG") or "").strip()
    conn, extras = _connect()
    try:
        cur = conn.cursor(cursor_factory=extras.RealDictCursor)
        cur.execute(
            """
            SELECT id, tag, name
            FROM "Clan"
            WHERE "isExternal" = false
              AND (
                lower(name) = lower(%s)
                OR (%s <> '' AND lower(tag) = lower(%s))
              )
            ORDER BY CASE WHEN lower(name) = lower(%s) THEN 0 ELSE 1 END
            LIMIT 1
            """,
            (name, tag, tag, name),
        )
        row = cur.fetchone()
        _clan = dict(row) if row else None
        _clan_at = time.time()
        return _clan
    finally:
        conn.close()


def lookup_steam(steam_id: str, claimed_nick: str = "") -> dict[str, Any]:
    """
    Аккаунт сайта по SteamID64.
    user_id, nick, nick_match, in_clan, role, other_clan, join_pending.
    in_clan только для BlackBerry.
    """
    steam_id = (steam_id or "").strip()
    if not steam_id:
        return {"found": False, "in_clan": False, "join_pending": False, "nick_match": False}
    conn, extras = _connect()
    try:
        cur = conn.cursor(cursor_factory=extras.RealDictCursor)
        cur.execute(
            """
            SELECT u.id AS user_id, u.nick
            FROM "User" u
            WHERE u."steamId" = %s
            LIMIT 1
            """,
            (steam_id,),
        )
        user = cur.fetchone()
        if not user:
            return {"found": False, "in_clan": False, "join_pending": False, "nick_match": False}
        target = clan()
        cur.execute(
            """
            SELECT c.id AS clan_id, c.tag, c.name, c."isExternal" AS external,
                   cm.id AS member_id, cm.role
            FROM "ClanMember" cm
            JOIN "Clan" c ON c.id = cm."clanId"
            WHERE cm."userId" = %s
            LIMIT 1
            """,
            (user["user_id"],),
        )
        mem = cur.fetchone()
        pending = False
        if target:
            cur.execute(
                """
                SELECT 1
                FROM "ClanJoinRequest"
                WHERE "userId" = %s AND "clanId" = %s AND status = 'PENDING'
                LIMIT 1
                """,
                (user["user_id"], target["id"]),
            )
            pending = cur.fetchone() is not None
        in_clan = bool(
            mem and target and mem["clan_id"] == target["id"] and not mem["external"]
        )
        other = None
        if mem and not in_clan:
            other = f"[{mem['tag']}] {mem['name']}"
        site_nick = (user["nick"] or "").strip()
        claimed = (claimed_nick or "").strip()
        return {
            "found": True,
            "user_id": user["user_id"],
            "nick": site_nick,
            "nick_match": bool(claimed) and site_nick.lower() == claimed.lower(),
            "in_clan": in_clan,
            "role": mem["role"] if in_clan else None,
            "member_id": mem["member_id"] if in_clan else None,
            "other_clan": other,
            "join_pending": pending,
        }
    finally:
        conn.close()


def _cuid() -> str:
    return f"c{int(time.time() * 1000):x}{secrets.token_hex(6)}"


def kick(steam_id: str, by: str) -> str:
    """Снять с клана аккаунт с этим SteamID64.

    Чистый срез под повторный набор с нуля: клан, отряды, фракция,
    резерв, висящие заявки на вступление. Аккаунт сайта не трогаем.
    """
    info = lookup_steam(steam_id)
    if not (steam_id or "").strip():
        return "SteamID64 не записан"
    if not info.get("found"):
        return "на сайте нет аккаунта с этим SteamID64"
    if not info.get("in_clan"):
        if info.get("other_clan"):
            return f"не в BlackBerry, состоит в {info['other_clan']}"
        return "в клане на сайте нет"
    if info.get("role") == "LEADER":
        return "это глава клана, бот его не снимает"
    target = clan()
    if not target:
        return "клан BlackBerry на сайте не найден"
    user_id = info["user_id"]
    conn, extras = _connect()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            DELETE FROM "ClanSquadMember"
            WHERE "userId" = %s
              AND "squadId" IN (SELECT id FROM "ClanSquad" WHERE "clanId" = %s)
            """,
            (user_id, target["id"]),
        )
        cur.execute(
            'DELETE FROM "ClanMember" WHERE id = %s AND "clanId" = %s',
            (info["member_id"], target["id"]),
        )
        if cur.rowcount != 1:
            conn.rollback()
            return "строка участника уже исчезла"

        # Фракция BB — иначе в составе фракции «призрак» без клана.
        cur.execute(
            """
            DELETE FROM "FactionMember"
            WHERE "userId" = %s
              AND "factionId" IN (SELECT id FROM "Faction" WHERE "clanId" = %s)
            """,
            (user_id, target["id"]),
        )

        # Резерв закрыть, чтобы не блокировал повторный вход.
        cur.execute(
            """
            UPDATE "ReserveStint"
            SET "exitedAt" = NOW()
            WHERE "userId" = %s AND "exitedAt" IS NULL
            """,
            (user_id,),
        )
        cur.execute(
            """
            UPDATE "User"
            SET "reserveUntil" = NULL, "reserveReason" = NULL
            WHERE id = %s
            """,
            (user_id,),
        )

        # Старые PENDING-заявки — чтобы снова можно было подать с нуля.
        cur.execute(
            """
            UPDATE "ClanJoinRequest"
            SET status = 'CANCELLED', "updatedAt" = NOW()
            WHERE "userId" = %s AND "clanId" = %s AND status = 'PENDING'
            """,
            (user_id, target["id"]),
        )
        cur.execute(
            """
            UPDATE "ClanInvite"
            SET status = 'DECLINED', "updatedAt" = NOW()
            WHERE "userId" = %s AND "clanId" = %s AND status = 'PENDING'
            """,
            (user_id, target["id"]),
        )

        cur.execute(
            """
            UPDATE "Clan"
            SET "soloSince" = CASE
              WHEN (SELECT COUNT(*) FROM "ClanMember" WHERE "clanId" = %s) >= 2 THEN NULL
              WHEN (SELECT COUNT(*) FROM "ClanMember" WHERE "clanId" = %s) = 1
                   AND "soloSince" IS NULL THEN NOW()
              ELSE "soloSince"
            END,
            "updatedAt" = NOW()
            WHERE id = %s
            """,
            (target["id"], target["id"], target["id"]),
        )
        msg = (
            f"{by} кикнул {info['nick']} из [{target['tag']}] {target['name']} "
            f"(бот регистрации, сброс под набор с 0)"
        )
        cur.execute(
            """
            INSERT INTO "ActionLog"(
              id, "createdAt", category, action, message, "searchText",
              "actorNick", "targetId", "targetNick", "clanId", "clanTag"
            ) VALUES (%s, NOW(), 'clan', 'kick', %s, %s, %s, %s, %s, %s, %s)
            """,
            (
                _cuid(),
                msg,
                msg.lower(),
                by[:80],
                user_id,
                info["nick"],
                target["id"],
                target["tag"],
            ),
        )
        conn.commit()
        return "снят с клана на сайте (можно набор с 0)"
    except Exception as e:
        conn.rollback()
        return f"сайт не снял: {type(e).__name__}"
    finally:
        conn.close()


def still_in_clan(steam_id: str) -> bool | None:
    try:
        if not (steam_id or "").strip():
            return False
        return bool(lookup_steam(steam_id).get("in_clan"))
    except Exception:
        return None


_SRI_SKIP_RU = {
    "in_reserve": "в резерве",
    "already_in_faction": "уже во фракции",
    "not_in_bb": "не состоит в клане BB",
    "slag": "шлак (нет нормального TG) — во фракцию не сажаем",
    "user_not_found": "нет аккаунта на сайте",
    "keech_or_admin": "Keech/админ — СРИ не распределяет",
    "keech_missing": "в базе нет Keech (СРИ некому писать)",
    "no_factions": "нет фракций для баланса (Орда/Улей/Сброд/Стая/Табор)",
    "no_target": "не удалось выбрать фракцию",
    "no_steam": "нет SteamID64",
    "no_sri_secret": "на боте нет SRI_SECRET",
}


def sri_result_payload(data: dict[str, Any] | None) -> dict[str, Any]:
    """API отдаёт {ok, result:{...}}; локальные ошибки — плоско."""
    if not isinstance(data, dict):
        return {}
    inner = data.get("result")
    if isinstance(inner, dict):
        return inner
    return data


def format_sri_skip(data: dict[str, Any] | None) -> str:
    """Человекочитаемая причина, почему СРИ не распределила."""
    payload = sri_result_payload(data)
    skipped = str(payload.get("skipped") or "").strip()
    if skipped:
        base = _SRI_SKIP_RU.get(skipped, f"код «{skipped}»")
        if skipped == "already_in_faction" and payload.get("faction"):
            return f"{base} «{payload['faction']}»"
        return base
    err = str((data or {}).get("error") or payload.get("error") or "").strip()
    if err.startswith("http_"):
        return f"ошибка HTTP {err[5:]}"
    if err:
        detail = str((data or {}).get("detail") or (data or {}).get("body") or "").strip()
        return f"{err}" + (f": {detail[:120]}" if detail else "")
    if (data or {}).get("ok") is False:
        return "неизвестная причина"
    return "ок"


def upsert_pc_survey(
    steam_id: str,
    *,
    cpu: str,
    gpu: str,
    fps_approx: str,
    ram_amount: str,
    ram_type: str,
    joined_clan_ym: str,
    squad_hours: str,
) -> dict[str, Any]:
    """Пишет анкету ПК в Plaza Postgres (таблица PcSurvey)."""
    steam_id = (steam_id or "").strip()
    if not steam_id:
        return {"ok": False, "error": "no_steam"}
    info = lookup_steam(steam_id)
    if not info.get("found"):
        return {"ok": False, "error": "user_not_found"}
    if not info.get("in_clan"):
        return {"ok": False, "error": "not_in_bb"}
    user_id = info["user_id"]
    conn, extras = _connect()
    try:
        cur = conn.cursor(cursor_factory=extras.RealDictCursor)
        cur.execute('SELECT id FROM "PcSurvey" WHERE "userId" = %s LIMIT 1', (user_id,))
        existing = cur.fetchone()
        fields = (
            (cpu or "")[:120],
            (gpu or "")[:120],
            (fps_approx or "")[:40],
            (ram_amount or "")[:40],
            (ram_type or "")[:40],
            (joined_clan_ym or "")[:20],
            (squad_hours or "")[:40],
        )
        if existing:
            cur.execute(
                """
                UPDATE "PcSurvey"
                SET cpu=%s, gpu=%s, "fpsApprox"=%s, "ramAmount"=%s, "ramType"=%s,
                    "joinedClanYm"=%s, "squadHours"=%s, "updatedAt"=NOW()
                WHERE "userId"=%s
                """,
                (*fields, user_id),
            )
        else:
            cur.execute(
                """
                INSERT INTO "PcSurvey"(
                  id, "userId", cpu, gpu, "fpsApprox", "ramAmount", "ramType",
                  "joinedClanYm", "squadHours", "createdAt", "updatedAt"
                ) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,NOW(),NOW())
                """,
                (_cuid(), user_id, *fields),
            )
        conn.commit()
        return {"ok": True, "nick": info.get("nick") or "", "user_id": user_id}
    except Exception as e:
        conn.rollback()
        return {"ok": False, "error": type(e).__name__, "detail": str(e)[:200]}
    finally:
        conn.close()


def joined_ym_hint(steam_id: str) -> str:
    """Подсказка месяц.год вступления из ClanMember.joinedAt."""
    steam_id = (steam_id or "").strip()
    if not steam_id:
        return ""
    conn, extras = _connect()
    try:
        cur = conn.cursor(cursor_factory=extras.RealDictCursor)
        cur.execute(
            """
            SELECT cm."joinedAt" AS joined_at
            FROM "User" u
            JOIN "ClanMember" cm ON cm."userId" = u.id
            JOIN "Clan" c ON c.id = cm."clanId"
            WHERE u."steamId" = %s AND c.tag = 'BB' AND c."isExternal" = false
            LIMIT 1
            """,
            (steam_id,),
        )
        row = cur.fetchone()
        if not row or not row.get("joined_at"):
            return ""
        d = row["joined_at"]
        return f"{int(d.month):02d}.{d.year}"
    except Exception:
        return ""
    finally:
        conn.close()


def list_pc_survey_roster() -> list[dict[str, Any]]:
    """Весь состав BB + ответы PcSurvey (filled=True/False)."""
    target = clan()
    if not target:
        return []
    conn, extras = _connect()
    try:
        cur = conn.cursor(cursor_factory=extras.RealDictCursor)
        cur.execute(
            """
            SELECT
              COALESCE(u.nick, u."steamName", '—') AS nick,
              COALESCE(u.name, '') AS name,
              COALESCE(u."steamId", '') AS steam_id,
              cm.role AS clan_role,
              s.cpu, s.gpu, s."fpsApprox" AS fps, s."ramAmount" AS ram_amount,
              s."ramType" AS ram_type, s."joinedClanYm" AS joined_ym,
              s."squadHours" AS squad_hours, s."updatedAt" AS updated_at,
              cm."joinedAt" AS joined_at
            FROM "ClanMember" cm
            JOIN "User" u ON u.id = cm."userId"
            LEFT JOIN "PcSurvey" s ON s."userId" = u.id
            WHERE cm."clanId" = %s
            ORDER BY
              CASE WHEN s.cpu IS NULL OR s.cpu = '' THEN 1 ELSE 0 END,
              lower(COALESCE(u.nick, u."steamName", '')),
              cm."joinedAt"
            """,
            (target["id"],),
        )
        raw = cur.fetchall() or []
    finally:
        conn.close()

    out: list[dict[str, Any]] = []
    for r in raw:
        joined = (r.get("joined_ym") or "").strip()
        if not joined and r.get("joined_at"):
            d = r["joined_at"]
            try:
                joined = f"{int(d.month):02d}.{d.year}"
            except Exception:
                joined = ""
        updated = ""
        if r.get("updated_at"):
            try:
                updated = r["updated_at"].isoformat()
            except Exception:
                updated = str(r["updated_at"])
        cpu = (r.get("cpu") or "").strip()
        out.append(
            {
                "nick": (r.get("nick") or "").strip() or "—",
                "name": (r.get("name") or "").strip(),
                "steam_id": (r.get("steam_id") or "").strip(),
                "clan_role": (r.get("clan_role") or "").strip(),
                "filled": bool(cpu),
                "cpu": cpu,
                "gpu": (r.get("gpu") or "").strip(),
                "fps": (r.get("fps") or "").strip(),
                "ram_amount": (r.get("ram_amount") or "").strip(),
                "ram_type": (r.get("ram_type") or "").strip(),
                "joined_ym": joined,
                "squad_hours": (r.get("squad_hours") or "").strip(),
                "updated_at": updated,
            }
        )
    return out


def export_pc_survey_csv() -> bytes:
    """CSV всех членов BB + ответы PcSurvey (BOM для Excel)."""
    import csv
    import io

    rows = list_pc_survey_roster()
    if not rows and not clan():
        return "\ufeffКлан BB не найден\r\n".encode("utf-8-sig")

    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(
        [
            "Ник",
            "Имя",
            "SteamID",
            "Роль",
            "Заполнил",
            "Процессор",
            "Видеокарта",
            "FPS",
            "ОЗУ",
            "Тип памяти",
            "Вступление",
            "Часы SQ",
            "Обновлено",
        ]
    )
    for r in rows:
        w.writerow(
            [
                r["nick"],
                r["name"],
                r["steam_id"],
                r["clan_role"],
                "да" if r["filled"] else "нет",
                r["cpu"],
                r["gpu"],
                r["fps"],
                r["ram_amount"],
                r["ram_type"],
                r["joined_ym"],
                r["squad_hours"],
                r["updated_at"],
            ]
        )
    return ("\ufeff" + buf.getvalue()).encode("utf-8-sig")


def format_pc_status_chunks(max_len: int = 3500) -> list[str]:
    """Тексты для HR: сводка, не сдали, сдали с железом. Режет под лимит TG."""
    rows = list_pc_survey_roster()
    filled = [r for r in rows if r["filled"]]
    missing = [r for r in rows if not r["filled"]]
    chunks: list[str] = []

    head = (
        f"📋 Статус опроса ПК\n"
        f"Состав BB: {len(rows)}\n"
        f"✅ Сдали: {len(filled)}\n"
        f"❌ Не сдали: {len(missing)}"
    )
    chunks.append(head)

    if missing:
        lines = ["❌ Не сдали:"]
        for r in missing:
            lines.append(f"· {r['nick']}")
        chunks.extend(_chunk_lines(lines, max_len))
    else:
        chunks.append("❌ Не сдали: никого — все сдали.")

    if filled:
        lines = ["✅ Сдали (железо):"]
        for r in filled:
            ram = " ".join(x for x in (r["ram_amount"], r["ram_type"]) if x).strip() or "—"
            lines.append(
                f"· {r['nick']}\n"
                f"  CPU {r['cpu'] or '—'} · GPU {r['gpu'] or '—'} · "
                f"FPS {r['fps'] or '—'} · ОЗУ {ram}\n"
                f"  Вступление {r['joined_ym'] or '—'} · SQ {r['squad_hours'] or '—'} ч"
            )
        chunks.extend(_chunk_lines(lines, max_len))
    else:
        chunks.append("✅ Сдали: пока никого.")

    return chunks


def _chunk_lines(lines: list[str], max_len: int) -> list[str]:
    out: list[str] = []
    buf = ""
    for line in lines:
        add = line if not buf else buf + "\n" + line
        if len(add) > max_len and buf:
            out.append(buf)
            buf = line
        else:
            buf = add
    if buf:
        out.append(buf)
    return out


def sri_assign(steam_id: str, reason: str = "recruit") -> dict[str, Any]:
    """СРИ: свободный агент → фракция (баланс). POST на plaza."""
    steam_id = (steam_id or "").strip()
    if not steam_id:
        return {"ok": False, "skipped": "no_steam"}
    import json
    import urllib.error
    import urllib.request

    base = (os.environ.get("PLAZA_URL") or os.environ.get("NEXTAUTH_URL") or "https://bb-squad.ru").strip()
    base = base.rstrip("/")
    if base.endswith("/clans"):
        base = base[: -len("/clans")]
    secret = (os.environ.get("SRI_SECRET") or os.environ.get("CRON_SECRET") or "").strip()
    if not secret:
        return {"ok": False, "skipped": "no_sri_secret"}
    url = f"{base}/api/internal/sri/assign"
    payload = json.dumps({"steamId": steam_id, "reason": reason}).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=payload,
        headers={
            "Content-Type": "application/json",
            "x-sri-secret": secret,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            data = json.loads(raw) if raw else {}
            return data if isinstance(data, dict) else {"ok": False, "raw": raw}
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", errors="replace")[:300]
        return {"ok": False, "error": f"http_{e.code}", "body": body}
    except Exception as e:
        return {"ok": False, "error": type(e).__name__, "detail": str(e)[:200]}
