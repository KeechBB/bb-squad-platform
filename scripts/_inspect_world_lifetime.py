#!/usr/bin/env python3
import json
from collections import Counter
from pathlib import Path

p = Path("/var/www/bb-squad-platform/data/replays/bb_20261213_232238_Narva_AAS_v1.json")
d = json.loads(p.read_text(encoding="utf-8"))
w = d["world"]
dur = d.get("duration_ms") or 0
print("duration_ms", dur)
by = Counter(o.get("kind") for o in w)
closed = Counter(o.get("kind") for o in w if o.get("t1") is not None)
open_end = Counter(o.get("kind") for o in w if o.get("t1") is None)
print("kinds", dict(by))
print("with t1", dict(closed))
print("t1=None", dict(open_end))
for kind in ("hab", "radio", "rally"):
    items = [o for o in w if o.get("kind") == kind]
    print("---", kind, "n", len(items))
    for o in items[:6]:
        print({k: o.get(k) for k in ("kind", "class_name", "t0", "t1", "team", "x", "y")})
    for label, t in (("mid", dur // 2), ("end", dur), ("late", max(0, dur - 60000))):
        act = sum(
            1
            for o in items
            if (o.get("t0") or 0) <= t and (o.get("t1") is None or o.get("t1") >= t)
        )
        print(f"  active@{label}", act)
    # lifespan stats for closed
    spans = [(o.get("t1") or 0) - (o.get("t0") or 0) for o in items if o.get("t1") is not None]
    if spans:
        spans.sort()
        print(
            "  closed spans ms",
            "min",
            spans[0],
            "med",
            spans[len(spans) // 2],
            "max",
            spans[-1],
            "n",
            len(spans),
        )
