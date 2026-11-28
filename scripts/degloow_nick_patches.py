# -*- coding: utf-8 -*-
"""Strip baked outer glow from nick-patch PNGs. Keep hard cutout + 1px AA."""
from __future__ import annotations

import json
import re
import shutil
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "public" / "bp-assets"
PATCHES_TS = ROOT / "src" / "lib" / "profilePatches.ts"
BACKUP = (
    ASSETS
    / "_glow-bak"
    / datetime.now(timezone.utc).strftime("%Y%m%d_%H%M%S")
)
PREVIEW = ASSETS / "_glow-strip-preview"


def list_patch_files() -> list[str]:
    text = PATCHES_TS.read_text(encoding="utf-8")
    files = re.findall(r'file:\s*"([^"]+\.png)"', text)
    # unique preserve order
    out: list[str] = []
    seen: set[str] = set()
    for f in files:
        if f not in seen:
            seen.add(f)
            out.append(f)
    return out


def strip_glow(rgba: np.ndarray, hard: int = 185, dilate_px: int = 2) -> np.ndarray:
    """Keep solid body + short AA rim; zero soft bloom outside."""
    a = rgba[:, :, 3].astype(np.uint8)
    hard_mask = a >= hard
    if not hard_mask.any():
        # fallback: keep top alpha percentile as core
        thr = max(int(np.percentile(a[a > 0], 70)) if (a > 0).any() else 128, 128)
        hard_mask = a >= thr

    struct = ndimage.generate_binary_structure(2, 1)
    keep = ndimage.binary_dilation(hard_mask, structure=struct, iterations=dilate_px)

    out = rgba.copy()
    # Kill everything outside keep mask
    out[~keep, 3] = 0

    # Inside keep but soft: if far from hard core and low alpha, kill (extra glow)
    dist = ndimage.distance_transform_edt(~hard_mask)
    soft_glow = keep & (~hard_mask) & (a < 120) & (dist > 1.25)
    out[soft_glow, 3] = 0

    # Tighten remaining AA: clamp faint fringe
    fringe = keep & (~hard_mask) & (out[:, :, 3] > 0) & (out[:, :, 3] < 90)
    out[fringe, 3] = 0

    # Clean fully transparent RGB noise
    out[out[:, :, 3] == 0, 0:3] = 0
    return out


def process_one(path: Path) -> dict:
    im = Image.open(path).convert("RGBA")
    arr = np.array(im)
    before = int((arr[:, :, 3] > 0).sum())
    soft_before = int(((arr[:, :, 3] > 0) & (arr[:, :, 3] < 120)).sum())
    cleaned = strip_glow(arr)
    after = int((cleaned[:, :, 3] > 0).sum())
    soft_after = int(((cleaned[:, :, 3] > 0) & (cleaned[:, :, 3] < 120)).sum())
    Image.fromarray(cleaned, "RGBA").save(path, optimize=True)
    return {
        "file": path.name,
        "size": list(im.size),
        "opaque_before": before,
        "opaque_after": after,
        "soft_before": soft_before,
        "soft_after": soft_after,
        "removed": before - after,
    }


def main() -> None:
    files = list_patch_files()
    BACKUP.mkdir(parents=True, exist_ok=True)
    PREVIEW.mkdir(parents=True, exist_ok=True)
    stats = []
    missing = []
    for name in files:
        src = ASSETS / name
        if not src.exists():
            missing.append(name)
            continue
        bak = BACKUP / name
        bak.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, bak)
        # also keep before preview for a few
        st = process_one(src)
        stats.append(st)
        print(
            f"{name}: soft {st['soft_before']}->{st['soft_after']} "
            f"removed={st['removed']}"
        )

    # before/after contact sheet for first few
    for name in files[:6]:
        bak = BACKUP / name
        now = ASSETS / name
        if bak.exists() and now.exists():
            a = Image.open(bak).convert("RGBA")
            b = Image.open(now).convert("RGBA")
            # dark bg so glow would show
            bg = Image.new("RGBA", a.size, (18, 14, 28, 255))
            left = Image.alpha_composite(bg, a)
            right = Image.alpha_composite(bg.copy(), b)
            sheet = Image.new("RGBA", (a.width * 2 + 20, a.height), (10, 8, 16, 255))
            sheet.paste(left, (0, 0))
            sheet.paste(right, (a.width + 20, 0))
            sheet.convert("RGB").save(PREVIEW / f"compare-{Path(name).stem}.jpg", quality=92)

    report = {
        "backup": str(BACKUP),
        "count": len(stats),
        "missing": missing,
        "stats": stats,
    }
    (BACKUP / "report.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print("DONE", len(stats), "missing", missing)
    print("backup", BACKUP)


if __name__ == "__main__":
    main()
