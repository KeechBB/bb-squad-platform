# -*- coding: utf-8 -*-
"""
Post-ingest RP integrity checks (public + train).

Verifies for each scored match:
  - netByNick == signed sum of events (v2 ledger rules)
  - vehicle_kill delta == tickets × 12.5 × gainCoef
  - driver_share(vehicle_kill) ≈ 70% of gunner kill (soft-cap tolerant)
  - hist.vehicleKills == count of vehicle_kill events (when hist present)

Does not invent RP — only detects drift / pairing bugs after score_match_rp.

Also checks vehicle *ticket class* from Asset Name (e.g. BP_2A6 must be 15,
not default 5) so unknown tanks/boats are caught right after each PB1/TR score.
"""
from __future__ import annotations

import json
import sys
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

try:
    import rp_log_parse as R  # noqa: E402
except Exception:  # pragma: no cover
    R = None  # type: ignore

VEHICLE_DRIVER_SHARE = 0.7
NET_EPS = 0.08
FORMULA_EPS = 0.15
SHARE_EPS = 0.08
TICKET_CLASS_KINDS = frozenset(
    {"vehicle_kill", "vehicle_loss", "vehicle_loss_driver", "driver_share"}
)


@dataclass
class NickDiff:
    nick: str
    claimed: float
    recomputed: float
    diff: float


@dataclass
class MatchAudit:
    id: str
    map: str = ""
    date: str = ""
    ok: bool = True
    events: int = 0
    players: int = 0
    net_ok: int = 0
    net_bad: int = 0
    net_diffs: list[NickDiff] = field(default_factory=list)
    vehicle_kill: int = 0
    formula_ok: int = 0
    formula_bad: int = 0
    formula_issues: list[dict] = field(default_factory=list)
    share_veh: int = 0
    share_ok: int = 0
    share_bad: int = 0
    share_issues: list[dict] = field(default_factory=list)
    veh_without_share: int = 0
    hist_veh_mismatches: list[dict] = field(default_factory=list)
    ticket_class_ok: int = 0
    ticket_class_bad: int = 0
    ticket_class_issues: list[dict] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        d = asdict(self)
        return d


def _event_vehicle_asset(e: dict) -> str:
    asset = str(e.get("vehicle") or "").strip()
    if asset.startswith("BP_"):
        return asset
    kind = str(e.get("kind") or "")
    if kind in ("vehicle_kill", "vehicle_loss", "vehicle_loss_driver"):
        killer = str(e.get("killer") or "").strip()
        if killer.startswith("BP_"):
            return killer
    return asset if asset.startswith("BP_") else ""


def _event_key_to_display(events: list[dict]) -> dict[str, str]:
    """Map killerKey/victimKey / nick_key → display nick used in netByNick.

    Events often store Steam-first keys (s#…, ajaragudju) while netByNick keeps
    the in-game display (Ajara gudju). Without folding, audit false-fires netΔ.
    """
    alias: dict[str, str] = {}

    def link(key: str, display: str) -> None:
        k = str(key or "").strip()
        d = str(display or "").strip()
        if not k or not d or k == d:
            return
        # Prefer a stable non-empty display; first seen wins (match order).
        alias.setdefault(k, d)

    for e in events:
        link(str(e.get("killerKey") or ""), str(e.get("killer") or ""))
        link(str(e.get("victimKey") or ""), str(e.get("victim") or ""))
        # vehicle victim is asset BP_* — ignore as display
    return alias


def _load_alias_keys() -> dict[str, str]:
    """tiers.json aliases: nick_key(raw) → nick_key(canon). Optional."""
    if R is None:
        return {}
    roots = [
        HERE.parent.parent / "KV" / "public" / "data" / "tiers.json",
        Path("/var/www/bb-squad-platform/../blackberry-kv/public/data/tiers.json"),
        Path("/var/www/blackberry-kv/public/data/tiers.json"),
        HERE.parent / "data" / "kv-cache" / "public" / "data" / "tiers.json",
        HERE.parent / "data" / "tiers.json",
    ]
    for path in roots:
        try:
            if not path.is_file():
                continue
            t = json.loads(path.read_text(encoding="utf-8"))
            out: dict[str, str] = {}
            for raw, canon in (t.get("aliases") or {}).items():
                ak, ck = R.nick_key(str(raw)), R.nick_key(str(canon))
                if ak and ck:
                    out[ak] = ck
                    out.setdefault(ck, ck)
            return out
        except Exception:
            continue
    return {}


def _fold_key(nick: str, aliases: dict[str, str] | None = None) -> str:
    """Identity fold for audit compare: strip spaces/case + tiers aliases.

    Pablo Escobar ≡ PabloEscobar; Ю'стум ≡ iustum (via tiers aliases).
    """
    raw = str(nick or "").strip()
    if not raw or raw.startswith("BP_") or raw.startswith("s#"):
        return raw
    if R is None:
        return raw.lower().replace(" ", "")
    k = R.nick_key(raw)
    if aliases:
        return aliases.get(k, k)
    return k


def _recompute_nets(events: list[dict]) -> dict[str, float]:
    """Signed RP folded into netByNick display space.

    Accrue on killerKey/victimKey when present (Steam-first inside the match),
    then remap keys → display nick so totals compare 1:1 with netByNick.
    """
    acc: dict[str, float] = {}

    def add(nick: str, val: float) -> None:
        if not nick:
            return
        acc[nick] = acc.get(nick, 0.0) + val

    def actor(e: dict, *, side: str) -> str:
        if side == "killer":
            return str(e.get("killerKey") or e.get("killer") or "")
        return str(e.get("victimKey") or e.get("victim") or "")

    for e in events:
        kind = str(e.get("kind") or "")
        k = actor(e, side="killer")
        v = actor(e, side="victim")
        dlt = float(e.get("delta") or 0)
        vd_raw = e.get("victimDelta")
        vd = float(vd_raw) if vd_raw is not None else None
        tk = bool(e.get("teamkill"))

        if kind == "driver_share":
            add(k, +abs(dlt))
        elif kind == "vehicle_kill":
            add(k, +abs(dlt))
        elif kind.startswith("vehicle_loss"):
            add(v or k, -abs(dlt))
        elif kind in ("die", "nok", "tk"):
            if k:
                if tk or kind == "tk":
                    add(k, -abs(dlt))
                else:
                    add(k, +abs(dlt))
            # Victim loss only when victimDelta present (TK-nok has none).
            if v and vd is not None:
                add(v, -abs(vd))
        elif kind == "revive":
            add(k, +abs(dlt))

    alias = _event_key_to_display(events)
    if not alias:
        return acc
    folded: dict[str, float] = {}
    for key, val in acc.items():
        display = alias.get(key, key)
        # Never fold vehicle asset ids into a player bucket.
        if str(display).startswith("BP_"):
            display = key
        folded[display] = folded.get(display, 0.0) + val
    return folded


def audit_match(
    m: dict,
    *,
    players: dict | None = None,
    max_diffs: int = 12,
    aliases: dict[str, str] | None = None,
) -> MatchAudit:
    mid = str(m.get("id") or "?")
    events = list(m.get("events") or [])
    net = dict(m.get("netByNick") or {})
    # Prefer netByKey→display if both present (rare collision safety).
    net_by_key = m.get("netByKey")
    if isinstance(net_by_key, dict) and net_by_key and not events:
        # cannot verify without events
        pass

    a = MatchAudit(
        id=mid,
        map=str(m.get("map") or ""),
        date=str(m.get("date") or ""),
        events=len(events),
        players=len(net),
    )

    if not events:
        a.notes.append("no events array — skip deep audit (train slim match row)")
        a.ok = True
        return a

    if aliases is None:
        aliases = _load_alias_keys()

    recomputed_raw = _recompute_nets(events)
    # Fold onto netByNick identity: case + spaces + tiers aliases
    # (Pablo Escobar ↔ PabloEscobar, Ю'стум ↔ iustum). Plain case-fold alone
    # false-fires netΔ every match where display form drifts.
    net_by_fold: dict[str, str] = {}
    claimed_by_fold: dict[str, float] = {}
    for nick, claimed in net.items():
        fk = _fold_key(nick, aliases)
        net_by_fold.setdefault(fk, str(nick))
        claimed_by_fold[fk] = claimed_by_fold.get(fk, 0.0) + float(claimed)

    recomputed_by_fold: dict[str, float] = {}
    for nick, val in recomputed_raw.items():
        fk = _fold_key(nick, aliases)
        recomputed_by_fold[fk] = recomputed_by_fold.get(fk, 0.0) + float(val)

    diffs: list[NickDiff] = []
    seen_folds: set[str] = set()
    for nick, claimed in net.items():
        fk = _fold_key(nick, aliases)
        if fk in seen_folds:
            continue
        seen_folds.add(fk)
        got = float(recomputed_by_fold.get(fk, 0.0))
        claim = float(claimed_by_fold.get(fk, 0.0))
        if abs(got - claim) > NET_EPS:
            diffs.append(
                NickDiff(
                    nick=net_by_fold.get(fk, nick),
                    claimed=round(claim, 2),
                    recomputed=round(got, 2),
                    diff=round(got - claim, 2),
                )
            )
    # Also flag event-only identities with non-trivial RP missing from net
    for fk, got in recomputed_by_fold.items():
        if fk in claimed_by_fold:
            continue
        if abs(got) > NET_EPS:
            label = next(
                (n for n, v in recomputed_raw.items() if _fold_key(n, aliases) == fk),
                fk,
            )
            diffs.append(
                NickDiff(
                    nick=str(label),
                    claimed=0.0,
                    recomputed=round(got, 2),
                    diff=round(got, 2),
                )
            )
            a.notes.append(f"event-only nick missing from netByNick: {label}")

    diffs.sort(key=lambda x: -abs(x.diff))
    a.net_bad = len(diffs)
    a.net_ok = max(0, len(net) - sum(1 for d in diffs if d.nick in net))
    a.net_diffs = diffs[:max_diffs]

    veh = [e for e in events if e.get("kind") == "vehicle_kill"]
    shares = [
        e
        for e in events
        if e.get("kind") == "driver_share" and e.get("reason") == "vehicle_kill"
    ]
    a.vehicle_kill = len(veh)
    a.share_veh = len(shares)

    for e in veh:
        tickets = e.get("tickets")
        if tickets is None:
            continue
        g = float(e.get("gainCoef") or 1.0)
        dlt = float(e.get("delta") or 0)
        exp = round(float(tickets) * 12.5 * g, 2)
        if abs(exp - dlt) <= FORMULA_EPS:
            a.formula_ok += 1
        else:
            a.formula_bad += 1
            if len(a.formula_issues) < 8:
                a.formula_issues.append(
                    {
                        "t": e.get("time"),
                        "killer": e.get("killer"),
                        "tickets": tickets,
                        "gainCoef": g,
                        "delta": dlt,
                        "expected": exp,
                        "label": e.get("label"),
                    }
                )

    veh_by_gt: dict[tuple, list] = {}
    for e in veh:
        veh_by_gt.setdefault((e.get("killer"), e.get("time")), []).append(e)

    shared_keys: set[tuple] = set()
    for s in shares:
        gun = s.get("victim")
        t = s.get("time")
        sd = float(s.get("delta") or 0)
        pool = veh_by_gt.get((gun, t)) or []
        ok = False
        for e in pool:
            exp = round(abs(float(e.get("delta") or 0)) * VEHICLE_DRIVER_SHARE, 2)
            if abs(exp - sd) <= SHARE_EPS:
                ok = True
                break
            # driver soft-cap may shrink share further
            if exp > 0 and exp * 0.45 <= sd <= exp + SHARE_EPS:
                ok = True
                break
        if ok:
            a.share_ok += 1
            shared_keys.add((gun, t))
        else:
            a.share_bad += 1
            if len(a.share_issues) < 8:
                a.share_issues.append(
                    {
                        "t": t,
                        "driver": s.get("killer"),
                        "gunner": gun,
                        "share": sd,
                        "label": s.get("label"),
                        "veh_same_t": len(pool),
                    }
                )

    a.veh_without_share = sum(
        1 for e in veh if (e.get("killer"), e.get("time")) not in shared_keys
    )

    # Optional: player hist vehicleKills vs events (nick_key / alias fold)
    if players:
        for _k, p in players.items():
            nick = str(p.get("nick") or "")
            nick_fold = _fold_key(nick, aliases)
            for hm in p.get("matches") or []:
                if str(hm.get("id") or "") != mid:
                    continue
                claimed_vk = int(hm.get("vehicleKills") or 0)
                got_vk = sum(
                    1
                    for e in veh
                    if _fold_key(str(e.get("killer") or ""), aliases) == nick_fold
                    or str(e.get("killerKey") or "") == str(_k)
                    or (
                        str(_k).startswith("s#")
                        and str(e.get("killerKey") or "") == str(_k)
                    )
                )
                if claimed_vk != got_vk:
                    a.hist_veh_mismatches.append(
                        {
                            "nick": nick,
                            "hist": claimed_vk,
                            "events": got_vk,
                        }
                    )

    # Ticket class from Asset Name (catch unknown tanks like BP_2A6 → was 5, must 15)
    if R is not None:
        seen_assets: set[tuple[str, int, int]] = set()
        for e in events:
            kind = str(e.get("kind") or "")
            if kind not in TICKET_CLASS_KINDS:
                continue
            asset = _event_vehicle_asset(e)
            if not asset:
                continue
            stored = e.get("tickets")
            if stored is None:
                continue
            try:
                stored_i = int(stored)
            except (TypeError, ValueError):
                continue
            exp_i = int(R.vehicle_tickets(asset))
            key = (asset, stored_i, exp_i)
            if stored_i == exp_i:
                if key not in seen_assets:
                    a.ticket_class_ok += 1
                    seen_assets.add(key)
                continue
            a.ticket_class_bad += 1
            if key not in seen_assets and len(a.ticket_class_issues) < 12:
                seen_assets.add(key)
                a.ticket_class_issues.append(
                    {
                        "t": e.get("time"),
                        "kind": kind,
                        "asset": asset,
                        "stored": stored_i,
                        "expected": exp_i,
                        "label": e.get("label"),
                        "who": e.get("victim") or e.get("killer"),
                    }
                )

    a.ok = (
        a.net_bad == 0
        and a.formula_bad == 0
        and a.share_bad == 0
        and a.ticket_class_bad == 0
        and not a.hist_veh_mismatches
    )
    return a


def audit_matches(
    matches: list[dict],
    *,
    players: dict | None = None,
    only_ids: set[str] | None = None,
) -> list[MatchAudit]:
    aliases = _load_alias_keys()
    out: list[MatchAudit] = []
    for m in matches:
        mid = str(m.get("id") or "")
        if only_ids is not None and mid not in only_ids:
            continue
        if not m.get("events"):
            continue
        out.append(audit_match(m, players=players, aliases=aliases))
    return out


def summarize(audits: list[MatchAudit]) -> dict[str, Any]:
    bad = [a for a in audits if not a.ok]
    return {
        "checked": len(audits),
        "ok": len(audits) - len(bad),
        "bad": len(bad),
        "badIds": [a.id for a in bad],
        "vehicle_kill": sum(a.vehicle_kill for a in audits),
        "formula_bad": sum(a.formula_bad for a in audits),
        "share_bad": sum(a.share_bad for a in audits),
        "ticket_class_bad": sum(a.ticket_class_bad for a in audits),
        "net_bad_players": sum(a.net_bad for a in audits),
    }


def write_report(path: Path, *, kind: str, audits: list[MatchAudit]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "version": 1,
        "kind": kind,
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "summary": summarize(audits),
        "matches": [a.to_dict() for a in audits],
    }
    path.write_text(
        json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def _audit_bits(a: MatchAudit) -> list[str]:
    bits = []
    if a.net_bad:
        bits.append(f"netΔ{a.net_bad}")
    if a.formula_bad:
        bits.append(f"vehForm{a.formula_bad}")
    if a.share_bad:
        bits.append(f"share{a.share_bad}")
    if a.ticket_class_bad:
        bits.append(f"ticketClass{a.ticket_class_bad}")
    if a.hist_veh_mismatches:
        bits.append(f"histVeh{len(a.hist_veh_mismatches)}")
    return bits


def format_telegram(kind: str, audits: list[MatchAudit]) -> str | None:
    """Always build a report (OK or FAIL) — caller sends every check to Telegram."""
    if not audits:
        return f"ℹ️ BB RP integrity ({kind})\nпроверено: 0 матчей (нечего аудитить)"
    bad = [a for a in audits if not a.ok]
    s = summarize(audits)
    if not bad:
        lines = [
            f"✅ BB RP integrity ({kind}) — ОКЕШНО",
            f"проверено: {s['checked']} · ok: {s['ok']}",
            f"vehicle_kill: {s['vehicle_kill']} · ticketClass bad: {s['ticket_class_bad']}",
            f"formula bad: {s['formula_bad']} · share bad: {s['share_bad']} · netΔ: {s['net_bad_players']}",
        ]
        for a in audits[:8]:
            lines.append(f"• {a.id}: ok")
        if len(audits) > 8:
            lines.append(f"… ещё {len(audits) - 8} ok")
        return "\n".join(lines)

    lines = [
        f"⚠️ BB RP integrity ({kind}) — ЕСТЬ РАССИНХРОНЫ",
        f"косяков: {len(bad)}/{s['checked']} · ticketClass: {s['ticket_class_bad']} · netΔ: {s['net_bad_players']}",
        f"formula: {s['formula_bad']} · share: {s['share_bad']}",
    ]
    for a in bad[:8]:
        bits = _audit_bits(a)
        lines.append(f"• {a.id}: {', '.join(bits) or 'fail'}")
        if a.ticket_class_issues:
            t0 = a.ticket_class_issues[0]
            lines.append(
                f"  ticket {t0.get('asset')}: {t0.get('stored')}→{t0.get('expected')}"
            )
        if a.net_diffs:
            for d0 in a.net_diffs[:2]:
                lines.append(
                    f"  net {d0.nick}: claimed {d0.claimed} ≠ {d0.recomputed}"
                )
        if a.share_issues:
            s0 = a.share_issues[0]
            lines.append(f"  share {s0}")
        if a.formula_issues:
            f0 = a.formula_issues[0]
            lines.append(f"  formula {f0}")
    if len(bad) > 8:
        lines.append(f"… ещё {len(bad) - 8}")
    ok_ids = [a.id for a in audits if a.ok]
    if ok_ids:
        lines.append(f"ok: {', '.join(ok_ids[:5])}" + ("…" if len(ok_ids) > 5 else ""))
    return "\n".join(lines)
