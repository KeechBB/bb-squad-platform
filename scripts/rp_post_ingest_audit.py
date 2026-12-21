#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
After public / train RP ingest: verify integrity and optionally auto-rescore.

Also checks Battle Pass (public): recent ledger matches must be in
battle-pass.json scoredMatchIds, and nick_key join must credit players
(«One Attack» ↔ «OneAttack»).

Usage:
  python rp_post_ingest_audit.py --kind public --last 3
  python rp_post_ingest_audit.py --kind public --ids id1,id2 --fix
  python rp_post_ingest_audit.py --kind train --from-blocks /tmp/train_blocks.json

Env:
  RP_AUDIT_FIX=1          — same as --fix
  RP_AUDIT_TELEGRAM=1     — Telegram on EVERY check (OK and FAIL; default on)
  RP_AUDIT_REPORT         — report path override
  BP_AUDIT=0              — skip Battle Pass check on public audits
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import rp_integrity as RI  # noqa: E402


def _public_ledger_paths() -> list[Path]:
    roots = [
        Path(os.environ["PUBLIC_RP_OUT"]).parent
        if os.environ.get("PUBLIC_RP_OUT")
        else None,
        Path("/var/www/bb-squad-platform/data/public"),
        HERE.parent / "data" / "public",
    ]
    out = []
    for r in roots:
        if r is None:
            continue
        p = r / "rp-ledger.json"
        if p.is_file():
            out.append(p)
    return out


def _train_ledger_paths() -> list[Path]:
    env = (os.environ.get("BB_KV_PUBLIC") or os.environ.get("KV_LOCAL_DIR") or "").strip()
    cands = []
    if env:
        cands += [
            Path(env) / "data" / "training" / "rp-ledger.json",
            Path(env) / "public" / "data" / "training" / "rp-ledger.json",
        ]
    cands += [
        Path("/var/www/bb-squad-platform/data/kv-cache/data/training/rp-ledger.json"),
        Path("/var/www/blackberry-kv/data/training/rp-ledger.json"),
        HERE.parent / "data" / "kv-cache" / "data" / "training" / "rp-ledger.json",
    ]
    return [p for p in cands if p.is_file()]


def _load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def _report_path(kind: str) -> Path:
    override = (os.environ.get("RP_AUDIT_REPORT") or "").strip()
    if override:
        return Path(override)
    return HERE.parent / "data" / "cache" / f"rp-audit-{kind}-last.json"


def audit_ledger(
    kind: str,
    *,
    last: int | None,
    ids: set[str] | None,
    blocks: list[dict] | None = None,
) -> list[RI.MatchAudit]:
    if blocks is not None:
        only = ids
        return RI.audit_matches(blocks, only_ids=only)

    if kind == "public":
        paths = _public_ledger_paths()
        if not paths:
            print("no public rp-ledger.json", flush=True)
            return []
        doc = _load_json(paths[0])
        print(f"audit public ledger {paths[0]}", flush=True)
    else:
        paths = _train_ledger_paths()
        if not paths:
            print("no train rp-ledger.json", flush=True)
            return []
        doc = _load_json(paths[0])
        print(f"audit train ledger {paths[0]}", flush=True)

    matches = list(doc.get("matches") or [])
    players = doc.get("players") if isinstance(doc.get("players"), dict) else None

    if ids:
        only = ids
    elif last and last > 0:
        with_ev = [m for m in matches if m.get("events")]
        # public keeps events; train slim — fall back to last N anyway
        pool = with_ev or matches
        only = {str(m.get("id")) for m in pool[-last:]}
    else:
        with_ev = [m for m in matches if m.get("events")]
        only = {str(m.get("id")) for m in with_ev[-5:]} if with_ev else set()

    return RI.audit_matches(matches, players=players, only_ids=only or None)


def _telegram(kind: str, audits: list[RI.MatchAudit]) -> None:
    """Notify Alex on every audit — success and failure, with full result."""
    if (os.environ.get("RP_AUDIT_TELEGRAM") or "1").strip() in ("0", "false", "no"):
        return
    text = RI.format_telegram(kind, audits)
    if not text:
        return
    bad = [a for a in audits if not a.ok]
    level = "warn" if bad else "ok"
    title = (
        f"RP audit ({kind}) — рассинхрон"
        if bad
        else f"RP audit ({kind}) — успешно"
    )
    try:
        import bb_alerts as AL  # noqa: WPS433

        AL.send(
            kind="rp-audit",
            title=title,
            level=level,
            lines=text.splitlines()[1:],  # drop duplicate header emoji line
            force=True,
            cooldown=0,
        )
        return
    except Exception as e:
        print(f"bb_alerts skip: {type(e).__name__}: {e}", flush=True)
    try:
        import train_rp_guard as TRG  # noqa: WPS433

        TRG.telegram_send(text)
    except Exception as e:
        print(f"telegram skip: {type(e).__name__}: {e}", flush=True)


def _fix_public(ids: list[str]) -> int:
    if not ids:
        return 0
    # Avoid infinite audit→rescore→audit loop.
    if (os.environ.get("RP_AUDIT_REPAIR_PASS") or "").strip() == "1":
        print("FIX skip: already in repair pass", flush=True)
        return 0
    script = HERE / "build_public_rp_ledger.py"
    cmd = [
        sys.executable,
        str(script),
        "--rescore-ids",
        ",".join(ids),
    ]
    env = {
        **os.environ,
        "RP_AUDIT_REPAIR_PASS": "1",
        "RP_AUDIT_FIX": "0",
    }
    print(f"FIX public rescore: {ids}", flush=True)
    return int(
        subprocess.run(cmd, cwd=str(HERE), env=env, check=False).returncode or 0
    )


def _audit_battle_pass(*, last: int = 40, fix: bool = False) -> dict:
    """Public-only: BP scoredMatchIds must cover recent ledger matches."""
    if (os.environ.get("BP_AUDIT") or "1").strip().lower() in ("0", "false", "no"):
        return {"ok": True, "skipped": True}
    try:
        import build_battle_pass as BP  # noqa: WPS433
    except Exception as e:
        print(f"BP audit skip import: {type(e).__name__}: {e}", flush=True)
        return {"ok": True, "skipped": True, "error": str(e)}
    try:
        if BP.is_s2_scoring_frozen():
            print("BP audit: Season 2 frozen — skip", flush=True)
            return {"ok": True, "skipped": True, "action": "season_frozen"}
    except Exception as e:
        print(f"BP audit freeze-check skip: {type(e).__name__}: {e}", flush=True)
    do_fix = bool(fix) or (os.environ.get("RP_AUDIT_FIX") or "1").strip().lower() in (
        "1",
        "true",
        "yes",
    )
    if (os.environ.get("RP_AUDIT_REPAIR_PASS") or "").strip() == "1":
        do_fix = False
    rep = BP.heal_bp_vs_ledger(last=last, fix=do_fix) if do_fix else BP.audit_bp_vs_ledger(last=last)
    print(
        f"BP audit: ok={rep.get('ok')} missing={rep.get('missingIds')} "
        f"action={rep.get('action')} join={rep.get('joinDetail')}",
        flush=True,
    )
    if rep.get("ok"):
        if rep.get("healed"):
            try:
                import bb_alerts as AL  # noqa: WPS433

                AL.send(
                    kind="autofix",
                    title="Autofix OK (battle_pass)",
                    level="ok",
                    lines=[
                        f"действие: {rep.get('action')}",
                        f"было missing: {rep.get('beforeMissing') or []}",
                    ],
                    force=True,
                    cooldown=0,
                )
            except Exception:
                pass
        return rep
    try:
        import bb_alerts as AL  # noqa: WPS433

        lines = [
            f"missing: {', '.join(rep.get('missingIds') or []) or '—'}",
            f"action: {rep.get('action') or '—'}",
            f"join: {rep.get('joinDetail')}",
            f"cutover: {rep.get('cutoverAfterMatchId')}",
        ]
        AL.send(
            kind="bp-audit",
            title="Battle Pass audit — рассинхрон",
            level="warn",
            lines=lines,
            force=True,
            cooldown=0,
        )
    except Exception as e:
        print(f"BP audit telegram skip: {type(e).__name__}: {e}", flush=True)
    return rep


def _fix_train_note(ids: list[str]) -> None:
    """Train builder has no --rescore-ids; queue note for next full/pending pass."""
    if not ids:
        return
    note = HERE.parent / "data" / "cache" / "rp-audit-train-fix-queue.json"
    note.parent.mkdir(parents=True, exist_ok=True)
    prev = []
    if note.is_file():
        try:
            prev = list((_load_json(note).get("ids") or []))
        except Exception:
            prev = []
    merged = list(dict.fromkeys([*prev, *ids]))
    note.write_text(
        json.dumps(
            {"ids": merged, "hint": "re-run build_train_rp_ledger / sync train"},
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"FIX train queued → {note}: {merged}", flush=True)


def _profile_nick_key(n: str) -> str:
    return "".join(str(n or "").strip().lower().split())


def _drop_profile_stamps(kind: str, keys: list[str]) -> int:
    """Drop saved profile rows' freshness so the next open rebuilds them."""
    if not keys:
        return 0
    url = (os.environ.get("DATABASE_URL") or "").strip()
    if not url:
        print("PROFILE stamp skip: no database url", flush=True)
        return 0
    try:
        import psycopg2
    except ImportError:
        print("PROFILE stamp skip: psycopg2", flush=True)
        return 0
    conn = psycopg2.connect(url)
    try:
        with conn.cursor() as cur:
            cur.execute(
                'DELETE FROM "ProfileMatchStamp" WHERE kind = %s AND "nickKey" = ANY(%s)',
                (kind, keys),
            )
            n = cur.rowcount or 0
        conn.commit()
        return int(n)
    finally:
        conn.close()


def _sync_profile_after_ingest(
    kind: str, blocks: list, players: dict | None
) -> None:
    """After a scored match: sum, chronology, and drop stale profile snapshots."""
    touched: list[str] = []
    new_ids: set[str] = set()
    for block in blocks or []:
        if not isinstance(block, dict):
            continue
        mid = str(block.get("id") or "")
        if mid:
            new_ids.add(mid)
        for nick in block.get("netByNick") or {}:
            if nick:
                touched.append(str(nick))
    want = {_profile_nick_key(n) for n in touched}
    want.discard("")
    problems: list[str] = []
    for p in (players or {}).values():
        if not isinstance(p, dict):
            continue
        nick = str(p.get("nick") or "")
        if _profile_nick_key(nick) not in want:
            continue
        matches = [m for m in (p.get("matches") or []) if isinstance(m, dict)]
        ids = [str(m.get("id") or "") for m in matches]
        clean = [i for i in ids if i]
        if len(clean) != len(set(clean)):
            problems.append(f"{nick}: один матч записан дважды")
        if clean and clean != sorted(clean) and clean != sorted(clean, reverse=True):
            problems.append(f"{nick}: хронология матчей сломана")
        if new_ids and not (set(clean) & new_ids):
            problems.append(f"{nick}: свежий матч не попал в историю")
        nets = 0.0
        broken = False
        for m in matches:
            try:
                nets += float(m.get("net") or 0)
            except (TypeError, ValueError):
                problems.append(f"{nick}: битая дельта RP")
                broken = True
                break
        if not broken:
            implied = round(1000 + nets, 1)
            try:
                got = round(float(p.get("rp") or 0), 1)
            except (TypeError, ValueError):
                got = 0.0
            if abs(got - implied) > 1.5:
                problems.append(f"{nick}: RP {got} не равен сумме матчей {implied}")
    dropped = 0
    if kind != "public":
        dropped = _drop_profile_stamps("train", sorted(want))
    if problems:
        print(f"PROFILE [{kind}] расхождения ({len(problems)}):", flush=True)
        for line in problems[:30]:
            print(f"  {line}", flush=True)
    else:
        note = (
            "строки профиля пишет подсчёт"
            if kind == "public"
            else f"снимки профиля сброшены ({dropped})"
        )
        print(
            f"PROFILE [{kind}]: {len(want)} игроков, сумма и хронология сходятся, {note}",
            flush=True,
        )


def run_audit_on_blocks(
    kind: str,
    blocks: list[dict],
    *,
    fix: bool = False,
    players: dict | None = None,
) -> dict:
    """Called in-process from build_*_rp_ledger after scoring."""
    audits = RI.audit_matches(blocks, players=players)
    report = _report_path(kind)
    RI.write_report(report, kind=kind, audits=audits)
    summary = RI.summarize(audits)
    tcb = summary.get("ticket_class_bad") or 0
    print(
        f"RP audit [{kind}]: checked={summary['checked']} ok={summary['ok']} "
        f"bad={summary['bad']} ticketClass={tcb} ids={summary['badIds']}",
        flush=True,
    )
    _telegram(kind, audits)
    if summary["bad"]:
        if fix or (os.environ.get("RP_AUDIT_FIX") or "").strip() in ("1", "true", "yes"):
            if kind == "public":
                _fix_public(summary["badIds"])
            else:
                _fix_train_note(summary["badIds"])
                _fix_train_run(summary["badIds"])
    if kind == "public":
        summary["battlePass"] = _audit_battle_pass(last=5, fix=fix)
    try:
        _sync_profile_after_ingest(kind, blocks, players)
    except Exception as e:
        print(f"warn: profile sync skipped: {type(e).__name__}: {e}", flush=True)
    return summary


def _fix_train_run(ids: list[str]) -> int:
    """Train RP is permanently off. Training matches stay; the ladder does not."""
    if ids:
        print("train RP removed — rebuild skipped", flush=True)
    return 0
    if not ids:
        return 0
    if (os.environ.get("RP_AUDIT_REPAIR_PASS") or "").strip() == "1":
        print("FIX train skip: already in repair pass", flush=True)
        return 0
    script = HERE / "build_train_rp_ledger.py"
    if not script.is_file():
        return 1
    env = {
        **os.environ,
        "RP_AUDIT_REPAIR_PASS": "1",
        "RP_AUDIT_FIX": "0",
    }
    print(f"FIX train rebuild (queued ids={ids})", flush=True)
    return int(
        subprocess.run(
            [sys.executable, str(script)],
            cwd=str(HERE),
            env=env,
            check=False,
        ).returncode
        or 0
    )


def main() -> int:
    ap = argparse.ArgumentParser(description="RP post-ingest integrity audit")
    ap.add_argument("--kind", choices=("public", "train"), required=True)
    ap.add_argument("--last", type=int, default=5, help="audit last N matches with events")
    ap.add_argument("--ids", default="", help="comma-separated match ids")
    ap.add_argument(
        "--from-blocks",
        default="",
        help="JSON file with list of match blocks (events+netByNick)",
    )
    ap.add_argument(
        "--fix",
        action="store_true",
        help="auto-rescore public bad ids / queue train fixes",
    )
    args = ap.parse_args()

    ids = {x.strip() for x in args.ids.split(",") if x.strip()} or None
    blocks = None
    if args.from_blocks:
        raw = _load_json(Path(args.from_blocks))
        blocks = raw if isinstance(raw, list) else raw.get("matches") or []

    audits = audit_ledger(
        args.kind, last=args.last, ids=ids, blocks=blocks
    )
    report = _report_path(args.kind)
    RI.write_report(report, kind=args.kind, audits=audits)
    summary = RI.summarize(audits)
    print(json.dumps(summary, ensure_ascii=False, indent=2), flush=True)
    print(f"report → {report}", flush=True)

    _telegram(args.kind, audits)
    bp_rep = None
    if args.kind == "public":
        bp_rep = _audit_battle_pass(last=args.last or 5, fix=bool(args.fix))
        summary["battlePass"] = bp_rep
        print(json.dumps({"battlePass": bp_rep}, ensure_ascii=False, indent=2), flush=True)

    if summary["bad"]:
        if args.fix or (os.environ.get("RP_AUDIT_FIX") or "").strip() in (
            "1",
            "true",
            "yes",
        ):
            if args.kind == "public":
                rc = _fix_public(summary["badIds"])
                return rc if rc else 2
            _fix_train_note(summary["badIds"])
            _fix_train_run(summary["badIds"])
            return 2
        return 2
    if bp_rep is not None and not bp_rep.get("ok") and not bp_rep.get("skipped"):
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
