#!/usr/bin/env python3
from __future__ import annotations
import os

"""Rebuild killfeed: killer nick, weapon, victim nick, time; resolve via PawnInstigator + DamageCauser."""

import json
import re
from collections import defaultdict
from decimal import Decimal
from pathlib import Path

import ijson

STEM = os.environ.get("REPLAY_STEM", "bb_20261213_232238_Narva_AAS_v1")
SQRJ = Path(f"/opt/bb-replay/archive/{STEM}/match.sqrj.json")
PATHS = [
    Path(f"/var/www/bb-squad-platform/data/replays/{STEM}.json"),
    Path(f"/opt/bb-replay/archive/{STEM}/viewer.json"),
]


def num(v):
    if isinstance(v, Decimal):
        return float(v)
    if isinstance(v, (int, float)):
        return float(v)
    return None


def jint(v):
    n = num(v)
    return int(n) if n is not None else None


def short_weapon(cls: str | None) -> str | None:
    if not cls:
        return None
    c = cls.strip()
    if c.endswith("_C"):
        c = c[:-2]
    if c.startswith("BP_"):
        c = c[3:]
    # common optic / attachment tails
    c = re.sub(
        r"_(Optic|LDS|SUSAT|Grippod|1P78|1P63|1P86|M150|Razor|PSO1|OKP7|1P87).*$",
        "",
        c,
        flags=re.I,
    )
    c = c.replace("_", " ")
    # keep compact
    if len(c) > 18:
        c = c[:18]
    return c or None


def main() -> None:
    viewer = json.loads(PATHS[0].read_text(encoding="utf-8"))

    with SQRJ.open("rb") as fh:
        players_raw = list(ijson.items(fh, "players.item"))
    ps_name: dict[int, str] = {}
    for p in players_raw:
        name = (p.get("name") or "").strip()
        ps = jint(p.get("player_state_guid"))
        if name and ps is not None:
            ps_name[ps] = name

    pawn_name: dict[int, str] = {}
    actor_class: dict[int, str] = {}
    dressing_owner: dict[int, int] = {}  # field dressing actor → medic pawn
    revives_raw: list[dict] = []

    # chronological combat-ish stream
    stream: list[dict] = []

    print("scan...")
    n = 0
    with SQRJ.open("rb") as fh:
        for ev in ijson.items(fh, "events.properties.item"):
            n += 1
            pn = ev.get("property_name") or ""
            actor = jint(ev.get("actor_guid"))
            t = jint(ev.get("t_ms")) or 0
            dec = ev.get("decoded") or {}
            if not isinstance(dec, dict):
                continue
            gp = ev.get("group_path") or ""
            leaf = gp.rsplit(".", 1)[-1] if gp else ""
            low = leaf.lower()

            if actor is not None and leaf and not leaf.startswith("/"):
                # remember class for weapon actors etc.
                if leaf.startswith("BP_") or leaf.startswith("Brit") or "Projectile" in leaf:
                    actor_class[actor] = leaf

            if pn in ("Soldier", "CurrentPawn") and actor in ps_name:
                pawn = jint(dec.get("int_packed"))
                if pawn:
                    pawn_name[pawn] = ps_name[actor]

            if pn == "Owner" and actor is not None:
                owner = jint(dec.get("int_packed"))
                if owner in ps_name and "soldier" in low:
                    pawn_name[actor] = ps_name[owner]
                if owner and "fielddressing" in low:
                    dressing_owner[actor] = owner

            if pn == "Instigator" and actor is not None and "fielddressing" in low:
                inst = jint(dec.get("int_packed"))
                if inst:
                    dressing_owner[actor] = inst

            if pn == "HealedTarget" and actor is not None and "fielddressing" in low:
                tgt = jint(dec.get("int_packed"))
                if tgt:
                    revives_raw.append(
                        {
                            "t": t,
                            "owner": dressing_owner.get(actor),
                            "target": tgt,
                            "medic_kit": "medic" in low,
                        }
                    )

            if pn == "PawnInstigator" and actor is not None:
                stream.append(
                    {
                        "t": t,
                        "kind": "pi",
                        "actor": actor,
                        "pi": jint(dec.get("int_packed")),
                    }
                )
            elif pn == "DamageCauser" and actor is not None:
                stream.append(
                    {
                        "t": t,
                        "kind": "dc",
                        "actor": actor,
                        "dc": jint(dec.get("int_packed")),
                    }
                )
            elif pn == "ActualDamage" and actor is not None:
                dmg = num(dec.get("float32"))
                if dmg is None or dmg < 0.5 or dmg > 800:
                    continue
                stream.append(
                    {
                        "t": t,
                        "kind": "dmg",
                        "actor": actor,
                        "dmg": dmg,
                        "leaf": leaf,
                    }
                )
            elif pn in ("bIsWounded", "bWounded") and actor is not None:
                if dec.get("boolean") is True:
                    stream.append({"t": t, "kind": "wound", "actor": actor})
            elif pn == "bKilled" and actor is not None:
                if dec.get("boolean") is True:
                    stream.append({"t": t, "kind": "kill", "actor": actor})

    stream.sort(key=lambda x: (x["t"], 0 if x["kind"] in ("pi", "dc") else 1))
    print("stream", len(stream), "pawn_name", len(pawn_name), "classes", len(actor_class))

    last_pi: dict[int, int] = {}
    last_dc: dict[int, int] = {}
    last_hit: dict[int, dict] = {}  # actor -> last resolved hit
    hits: list[dict] = []

    i = 0
    while i < len(stream):
        e = stream[i]
        kind = e["kind"]
        actor = e["actor"]
        t = e["t"]

        if kind == "pi":
            pi = e.get("pi")
            if pi:
                last_pi[actor] = pi
            i += 1
            continue
        if kind == "dc":
            dc = e.get("dc")
            if dc:
                last_dc[actor] = dc
            i += 1
            continue

        if kind == "dmg":
            # look ahead same actor within 80ms for pi/dc that may arrive after damage
            j = i + 1
            while j < len(stream) and stream[j]["t"] - t <= 80:
                nxt = stream[j]
                if nxt["actor"] == actor:
                    if nxt["kind"] == "pi" and nxt.get("pi"):
                        last_pi[actor] = nxt["pi"]
                    elif nxt["kind"] == "dc" and nxt.get("dc"):
                        last_dc[actor] = nxt["dc"]
                j += 1

            victim = pawn_name.get(actor)
            if not victim:
                i += 1
                continue
            pi = last_pi.get(actor) or 0
            dc = last_dc.get(actor) or 0
            killer = pawn_name.get(pi) if pi else None
            wcls = actor_class.get(dc) if dc else None
            # if causer is itself a soldier pawn, treat as melee/collision
            if not killer and dc and dc in pawn_name:
                killer = pawn_name[dc]
            weapon = short_weapon(wcls)
            hit = {
                "t": t,
                "victim": victim,
                "victim_actor": actor,
                "killer": killer,
                "weapon": weapon,
                "damage": round(float(e["dmg"]), 1),
            }
            hits.append(hit)
            last_hit[actor] = hit
            i += 1
            continue

        # wound / kill markers — keep last_hit attribution
        i += 1

    # Official kills from viewer / sqrj events.kills
    with SQRJ.open("rb") as fh:
        raw_kills = list(ijson.items(fh, "events.kills.item"))

    feed: list[dict] = []
    # last attributed event per victim (so KILL after NOK reuses killer/weapon)
    last_attr: dict[str, dict] = {}

    def find_hit(victim: str, t: int) -> dict | None:
        best = None
        best_dt = 10_000
        for h in hits:
            if h["victim"] != victim:
                continue
            if not h.get("killer"):
                continue
            dt = t - h["t"]
            if dt < -200 or dt > 8000:
                continue
            if abs(dt) < best_dt:
                best_dt = abs(dt)
                best = h
        if best:
            return best
        for h in hits:
            if h["victim"] != victim:
                continue
            dt = t - h["t"]
            if -200 <= dt <= 8000:
                return h
        return None

    for k in raw_kills:
        t = jint(k.get("t_ms")) or 0
        if t < 5000:
            continue  # spawn/replication junk
        victim = (k.get("victim_name") or "").strip() or None
        if not victim:
            continue
        killer = (k.get("killer_name") or "").strip() or None
        incap = bool(k.get("was_incap"))
        hit = find_hit(victim, t)
        weapon = None
        damage = None
        if hit:
            if not killer:
                killer = hit.get("killer")
            weapon = hit.get("weapon")
            damage = hit.get("damage")
        # inherit from recent NOK/KILL on same victim (paired death)
        prev = last_attr.get(victim)
        if prev and t - prev["t"] <= 2500:
            if not killer:
                killer = prev.get("killer")
            if not weapon:
                weapon = prev.get("weapon")
            if damage is None:
                damage = prev.get("damage")
        row = {
            "t": t,
            "killer": killer,
            "victim": victim,
            "weapon": weapon,
            "damage": damage,
            "incap": incap,
        }
        feed.append(row)
        last_attr[victim] = row

    # Also add high-damage resolved hits that never got an official kill row
    # (optional) — skip to avoid spam; official kills cover NOK/KILL pairs.

    # Revives from medkit / field dressing HealedTarget
    revive_rows: list[dict] = []
    for r in revives_raw:
        owner = r.get("owner")
        tgt = r.get("target")
        if not owner or not tgt:
            continue
        medic = pawn_name.get(owner)
        patient = pawn_name.get(tgt)
        if not medic or not patient or medic == patient:
            continue
        revive_rows.append(
            {
                "t": r["t"],
                "killer": medic,
                "victim": patient,
                "weapon": "REVIVE",
                "damage": None,
                "incap": False,
                "revive": True,
            }
        )
    revive_rows.sort(key=lambda x: x["t"])
    revive_slim: list[dict] = []
    for row in revive_rows:
        prev = revive_slim[-1] if revive_slim else None
        if (
            prev
            and row["t"] - prev["t"] < 2500
            and row["killer"] == prev["killer"]
            and row["victim"] == prev["victim"]
        ):
            continue
        revive_slim.append(row)
    feed.extend(revive_slim)

    feed.sort(key=lambda x: x["t"])
    # dedupe identical rows within 50ms
    slim: list[dict] = []
    for row in feed:
        if (
            slim
            and row["t"] - slim[-1]["t"] < 50
            and row.get("victim") == slim[-1].get("victim")
            and row.get("incap") == slim[-1].get("incap")
            and row.get("revive") == slim[-1].get("revive")
            and row.get("killer") == slim[-1].get("killer")
        ):
            continue
        slim.append(row)

    viewer["events"] = viewer.get("events") or {}
    viewer["events"]["feed"] = slim

    # refresh fx.hits with better killer/weapon for tracers
    slim_hits = []
    for h in hits:
        if not h.get("killer"):
            continue
        slim_hits.append(
            {
                "t": h["t"],
                "victim": h["victim"],
                "killer": h["killer"],
                "damage": h["damage"],
                "weapon": h.get("weapon"),
            }
        )
    if len(slim_hits) > 4000:
        step = len(slim_hits) // 4000 + 1
        slim_hits = slim_hits[::step]
    viewer["fx"] = viewer.get("fx") or {}
    viewer["fx"]["hits"] = slim_hits

    with_killer = sum(1 for x in slim if x.get("killer"))
    with_weapon = sum(1 for x in slim if x.get("weapon"))
    with_revive = sum(1 for x in slim if x.get("revive"))
    print(
        "feed",
        len(slim),
        "killer",
        with_killer,
        "weapon",
        with_weapon,
        "revive",
        with_revive,
        "hits_traced",
        len(slim_hits),
    )
    for row in slim[20:28]:
        print(row)

    for path in PATHS:
        path.write_text(
            json.dumps(viewer, ensure_ascii=False, separators=(",", ":")),
            encoding="utf-8",
        )
        print("wrote", path, path.stat().st_size)


if __name__ == "__main__":
    main()
