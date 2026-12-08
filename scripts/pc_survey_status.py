#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Статус опроса ПК: кто сдал / кто нет / железо. Для агента и HR.

  python scripts/pc_survey_status.py
  python scripts/pc_survey_status.py --missing
  python scripts/pc_survey_status.py --filled
  python scripts/pc_survey_status.py --csv /tmp/pc.csv
"""
from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "recruit-bot"))

# Подтянуть .env / recruit-bot.env
for env_path in (ROOT / "recruit-bot" / "recruit-bot.env", ROOT / ".env"):
    if not env_path.is_file():
        continue
    for line in env_path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, _, v = line.partition("=")
        k, v = k.strip(), v.strip().strip('"').strip("'")
        if k and k not in os.environ:
            os.environ[k] = v

import clan_site as site  # noqa: E402


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--missing", action="store_true", help="только не сдавшие")
    ap.add_argument("--filled", action="store_true", help="только сдавшие + железо")
    ap.add_argument("--csv", type=str, default="", help="путь для CSV")
    args = ap.parse_args()

    if args.csv:
        Path(args.csv).write_bytes(site.export_pc_survey_csv())
        print(f"wrote {args.csv}")
        return 0

    rows = site.list_pc_survey_roster()
    filled = [r for r in rows if r["filled"]]
    missing = [r for r in rows if not r["filled"]]

    if not args.missing and not args.filled:
        print(f"BB: {len(rows)} · сдали {len(filled)} · не сдали {len(missing)}")
        print()

    if args.missing or not args.filled:
        print(f"НЕ СДАЛИ ({len(missing)}):")
        for r in missing:
            print(f"  {r['nick']}")
        print()

    if args.filled or not args.missing:
        print(f"СДАЛИ ({len(filled)}):")
        for r in filled:
            ram = " ".join(x for x in (r["ram_amount"], r["ram_type"]) if x)
            print(
                f"  {r['nick']}: CPU {r['cpu']} | GPU {r['gpu']} | "
                f"FPS {r['fps']} | ОЗУ {ram} | "
                f"вступ {r['joined_ym']} | SQ {r['squad_hours']}ч"
            )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
