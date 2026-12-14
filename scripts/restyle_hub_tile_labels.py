"""
Перерисовка подписей home-hub в едином золотом стиле.
Читает оригинал из _label-bak/, стирает старый текст inpaint'ом по маске букв,
рисует новый caps без тёмного «пятна» под текстом.
"""
from __future__ import annotations

from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[1]
HUB = ROOT / "public" / "home-hub"
BACKUP = HUB / "_label-bak"

LABELS: dict[str, str] = {
    "tournaments.png": "ТУРНИРЫ",
    "public-rating.png": "РЕЙТИНГ\nПАБЛИКА",
    "clan-wars.png": "КЛАНОВЫЕ\nВОЙНЫ",
    "training.png": "ТРЕНИРОВКА",
    "battle-pass.png": "BATTLE PASS",
    "marketplace.png": "ТОРГОВАЯ\nПЛОЩАДКА",
    "my-clan.png": "МОЙ КЛАН",
    "my-team.png": "МОЯ\nКОМАНДА",
    "my-faction.png": "МОЯ\nФРАКЦИЯ",
}

FONT_CANDIDATES = [
    Path(r"C:\Windows\Fonts\arialbd.ttf"),
    Path(r"C:\Windows\Fonts\ARIALNB.TTF"),
    Path(r"C:\Windows\Fonts\bahnschrift.ttf"),
]


def pick_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for p in FONT_CANDIDATES:
        if p.exists():
            try:
                return ImageFont.truetype(str(p), size=size)
            except OSError:
                continue
    return ImageFont.load_default()


def is_text_pixel(r: np.ndarray, g: np.ndarray, b: np.ndarray, a: np.ndarray) -> np.ndarray:
    """Золотой/жёлтый текст (не иконки целиком — только нижняя полоса)."""
    return (
        (a > 140)
        & (r > 155)
        & (g > 110)
        & (b < 140)
        & ((r.astype(np.int16) + g.astype(np.int16)) > (b.astype(np.int16) * 2.15))
        & (r.astype(np.int16) > b.astype(np.int16) + 40)
        & (g.astype(np.int16) > b.astype(np.int16) + 20)
    )


def erase_text(im: Image.Image) -> Image.Image:
    arr = np.array(im.convert("RGBA"), dtype=np.uint8)
    h, w = arr.shape[:2]
    y0 = int(h * 0.55)
    band = arr[y0:].copy()
    mask = is_text_pixel(
        band[:, :, 0], band[:, :, 1], band[:, :, 2], band[:, :, 3]
    )
    if not mask.any():
        return im

    # Шире маска — полностью убрать старые буквы и антиалиас (без «призрака»).
    mimg = Image.fromarray((mask.astype(np.uint8) * 255), mode="L")
    mimg = mimg.filter(ImageFilter.MaxFilter(9))
    mimg = mimg.filter(ImageFilter.GaussianBlur(1.0))
    mask_u8 = (np.array(mimg) > 20).astype(np.uint8) * 255

    bgr = cv2.cvtColor(band[:, :, :3], cv2.COLOR_RGB2BGR)
    repaired = cv2.inpaint(bgr, mask_u8, inpaintRadius=5, flags=cv2.INPAINT_TELEA)
    mask2 = cv2.dilate(mask_u8, np.ones((3, 3), np.uint8), iterations=2)
    repaired = cv2.inpaint(repaired, mask2, inpaintRadius=4, flags=cv2.INPAINT_NS)

    rgb = cv2.cvtColor(repaired, cv2.COLOR_BGR2RGB)
    out = band.copy()
    # Только inpaint-пиксели — без заливки медианой (она давала тёмное пятно).
    sel = mask2 > 0
    out[sel, :3] = rgb[sel]
    arr[y0:] = out
    return Image.fromarray(arr, mode="RGBA")


def fit_font(
    draw: ImageDraw.ImageDraw,
    lines: list[str],
    max_w: int,
    max_h: int,
    gap_ratio: float,
) -> ImageFont.ImageFont:
    size = 40 if len(lines) > 1 else 48
    while size >= 16:
        font = pick_font(size)
        widths, heights = [], []
        for line in lines:
            box = draw.textbbox((0, 0), line, font=font)
            widths.append(box[2] - box[0])
            heights.append(box[3] - box[1])
        gap = max(8, int(size * gap_ratio))
        total_h = sum(heights) + max(0, len(lines) - 1) * gap
        if max(widths) <= max_w and total_h <= max_h:
            return font
        size -= 1
    return pick_font(16)


def draw_gold_label(im: Image.Image, text: str) -> Image.Image:
    w, h = im.size
    lines = [ln.strip() for ln in text.split("\n") if ln.strip()]
    probe = ImageDraw.Draw(im)
    multiline = len(lines) > 1
    gap_ratio = 0.42 if multiline else 0.12
    max_w = int(w * 0.66)
    max_h = int(h * (0.22 if multiline else 0.15))
    font = fit_font(probe, lines, max_w, max_h, gap_ratio)

    metrics = []
    for line in lines:
        box = probe.textbbox((0, 0), line, font=font)
        metrics.append((line, box[2] - box[0], box[3] - box[1], -box[1]))
    gap = max(8, int(getattr(font, "size", 28) * gap_ratio))
    block_h = sum(m[2] for m in metrics) + gap * (len(metrics) - 1)
    top = int(h * (0.76 if multiline else 0.74)) - block_h // 2
    top = max(int(h * 0.66), min(top, int(h * 0.85) - block_h))

    fill = (255, 220, 100, 255)
    # Тонкая золотистая обводка — не тёмный прямоугольник.
    stroke = (180, 120, 30, 220)

    y = top
    draw = ImageDraw.Draw(im)
    for line, tw, th, ascent in metrics:
        x = (w - tw) // 2
        draw.text(
            (x, y + ascent),
            line,
            font=font,
            fill=fill,
            stroke_width=1,
            stroke_fill=stroke,
            anchor="lt",
        )
        y += th + gap
    return im


def main() -> None:
    BACKUP.mkdir(parents=True, exist_ok=True)
    for name, label in LABELS.items():
        src = HUB / name
        if not src.exists():
            print("skip missing", name)
            continue
        bak = BACKUP / name
        if not bak.exists():
            # Если бэкапа нет — уже поздно; берём текущий.
            bak.write_bytes(src.read_bytes())
        im = Image.open(bak).convert("RGBA")
        im = erase_text(im)
        im = draw_gold_label(im, label)
        im.save(src, optimize=True)
        print("ok", name, "→", label.replace("\n", " / "))


if __name__ == "__main__":
    main()
