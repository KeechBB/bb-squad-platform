# -*- coding: utf-8 -*-
"""Rebuild nick patches into /bp-assets/nick-flat with hard cutouts (no bloom fringe)."""
from __future__ import annotations

import re
import shutil
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[1]
SRC_DIR = ROOT / "public" / "bp-assets"
# Prefer glow-bak originals if present (cleaner source), else current
BAK_ROOT = SRC_DIR / "_glow-bak"
OUT_DIR = SRC_DIR / "nick-flat"
PATCHES_TS = ROOT / "src" / "lib" / "profilePatches.ts"


def list_files() -> list[str]:
    text = PATCHES_TS.read_text(encoding="utf-8")
    return list(dict.fromkeys(re.findall(r'file:\s*"([^"]+\.png)"', text)))


def latest_bak_dir() -> Path | None:
    if not BAK_ROOT.exists():
        return None
    dirs = sorted([p for p in BAK_ROOT.iterdir() if p.is_dir()], reverse=True)
    return dirs[0] if dirs else None


def hard_flat(rgba: np.ndarray) -> np.ndarray:
    """Hard body + 1px AA using body RGB only (kills colored bloom fringe)."""
    a = rgba[:, :, 3].astype(np.uint8)
    rgb = rgba[:, :, :3].astype(np.uint8)

    hard = a >= 210
    if not hard.any():
        thr = max(int(np.percentile(a[a > 0], 80)) if (a > 0).any() else 180, 180)
        hard = a >= thr

    struct = ndimage.generate_binary_structure(2, 1)
    # keep body + 1px ring for AA
    keep = ndimage.binary_dilation(hard, structure=struct, iterations=1)

    # nearest hard-body color for every pixel (for AA matte)
    # distance to hard, and indices of nearest hard pixel
    inv = ~hard
    dist, (iy, ix) = ndimage.distance_transform_edt(inv, return_indices=True)
    body_rgb = rgb[iy, ix]

    out = np.zeros_like(rgba)
    out[hard, :3] = rgb[hard]
    out[hard, 3] = 255

    ring = keep & (~hard)
    # AA coverage from original alpha, but RGB from body (no orange fog)
    ring_a = np.clip(a[ring].astype(np.int16), 0, 255)
    # boost weak AA so silhouette stays readable without soft glow
    ring_a = np.where(ring_a < 40, 0, np.clip(ring_a + 40, 0, 220)).astype(np.uint8)
    out[ring, :3] = body_rgb[ring]
    out[ring, 3] = ring_a

    # kill leftover
    out[out[:, :, 3] == 0, :] = 0
    return out


def main() -> None:
    bak = latest_bak_dir()
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    files = list_files()
    print("source bak:", bak)
    for name in files:
        src = None
        if bak and (bak / name).exists():
            src = bak / name
        elif (SRC_DIR / name).exists():
            src = SRC_DIR / name
        if src is None:
            print("MISSING", name)
            continue
        arr = np.array(Image.open(src).convert("RGBA"))
        flat = hard_flat(arr)
        Image.fromarray(flat, "RGBA").save(OUT_DIR / name, optimize=True)
        soft = int(((flat[:, :, 3] > 0) & (flat[:, :, 3] < 120)).sum())
        print(f"{name}: soft={soft} from={src.parent.name}")

    # rating-size smoke preview
    preview = SRC_DIR / "_glow-strip-preview"
    preview.mkdir(exist_ok=True)
    for name in files[:4]:
        p = OUT_DIR / name
        if not p.exists():
            continue
        im = Image.open(p).convert("RGBA")
        bg = Image.new("RGBA", (168, 42), (20, 12, 28, 255))
        scaled = im.resize((168, 42), Image.Resampling.BILINEAR)
        Image.alpha_composite(bg, scaled).convert("RGB").save(
            preview / f"flat-v2-{Path(name).stem}.jpg", quality=92
        )
    print("OUT", OUT_DIR)


if __name__ == "__main__":
    main()
