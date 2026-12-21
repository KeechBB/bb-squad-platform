"""Use scored, atomic siphon slices even when the rotating live log is huge."""
from __future__ import annotations

import json
import re
from datetime import datetime
from pathlib import Path


def load_training_archive(root: Path) -> tuple[dict, list[dict]]:
    try:
        catalog = json.loads((root / "training-discovery.json").read_text(encoding="utf-8"))
        since, through = (datetime.fromisoformat(catalog[k]) for k in ("since", "through"))
        if not since.tzinfo or not through.tzinfo or since >= through or not isinstance(catalog["matches"], list):
            return {}, []
    except (OSError, ValueError, TypeError, KeyError):
        return {}, []
    records = []
    for row in catalog["matches"]:
        try:
            key, server = row["key"], row["server"]
            start, end = (datetime.fromisoformat(row[k]) for k in ("start", "end"))
            if (not re.fullmatch(r"\d{4}-\d{2}-\d{2}_tr\d+_[a-z0-9]+_\d{4}", key)
                or not re.fullmatch(r"TR\d+", server) or not start.tzinfo or not end.tzinfo
                or start >= end):
                return {}, []
        except (ValueError, KeyError, TypeError):
            return {}, []
        year, month, day = key[:10].split("-")
        dest = root / "matches" / year / month / day / key
        log = dest / "layer.log"
        row = dict(row)
        try:
            meta = json.loads((dest / "meta.json").read_text(encoding="utf-8"))
            if (not log.is_file() or log.stat().st_size <= 0 or meta["server"] != server
                or meta["start"] != row["start"] or meta["end"] != row["end"]):
                raise ValueError("archive slice does not match catalog")
            result = meta["result"]
            if (result["winnerTeam"] not in ("1", "2")
                or not all(isinstance(result[k], int) and result[k] >= 0 for k in ("score1", "score2"))
                or not (result["score1"] or result["score2"])):
                raise ValueError("archive score is not complete")
            row["match"] = {
                **result, "id": key, "map": meta["map"], "log": log.name,
                "start": start, "end": end,
                "logPath": log, "serverKey": server,
            }
        except (OSError, ValueError, KeyError, TypeError):
            # Keep the catalog row pending; never certify an incomplete slice.
            pass
        records.append(row)
    return catalog, records


def merge_training_matches(live: list[dict], archived: list[dict], infer_server) -> list[dict]:
    def key(m):
        return (m.get("serverKey") or infer_server(m["logPath"]), m["start"])

    merged = {key(m): m for m in live}
    for record in archived:
        if m := record.get("match"):
            merged[key(m)] = m
    return sorted(merged.values(), key=lambda m: m["start"])
