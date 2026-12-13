#!/usr/bin/env python3
"""Render docs/preview.png, the Pi package gallery preview image.

Deterministic: same input, same output. Requires Pillow.

    python3 docs/make-preview.py
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

WIDTH, HEIGHT = 1280, 640
OUT = Path(__file__).resolve().parent / "preview.png"

FONT_DIR = Path("/usr/share/fonts/TTF")
BOLD = FONT_DIR / "JetBrainsMonoNLNerdFontPropo-Bold.ttf"
REGULAR = FONT_DIR / "JetBrainsMonoNLNerdFontPropo-Regular.ttf"
MONO = FONT_DIR / "JetBrainsMonoNLNerdFontMono-Regular.ttf"

BG_TOP = (11, 16, 15)
BG_BOTTOM = (18, 32, 27)
INK = (232, 245, 236)
MUTED = (127, 178, 155)
ACCENT = (63, 174, 122)
ACCENT_DARK = (36, 90, 68)
CHIP_BG = (20, 40, 34)
CHIP_BORDER = (44, 104, 79)


def font(path: Path, size: int) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(str(path), size)


def gradient() -> Image.Image:
    image = Image.new("RGB", (WIDTH, HEIGHT), BG_TOP)
    draw = ImageDraw.Draw(image)
    for y in range(HEIGHT):
        ratio = y / (HEIGHT - 1)
        color = tuple(
            round(BG_TOP[channel] + (BG_BOTTOM[channel] - BG_TOP[channel]) * ratio)
            for channel in range(3)
        )
        draw.line([(0, y), (WIDTH, y)], fill=color)
    return image


def cypress(draw: ImageDraw.ImageDraw, cx: int, base_y: int, scale: float) -> None:
    """Separated stepped tiers, brightest at the top, like a hinoki cypress."""
    tiers = [
        (base_y, 168.0, 0.40),
        (base_y - 90.0, 130.0, 0.50),
        (base_y - 180.0, 92.0, 0.62),
    ]
    for tier_base, half_width, mix in tiers:
        tier_base = base_y - (base_y - tier_base)
        tier_top = tier_base - 150 * scale
        half = half_width * scale
        color = tuple(
            round(BG_BOTTOM[channel] * (1 - mix) + ACCENT[channel] * mix)
            for channel in range(3)
        )
        draw.polygon(
            [(cx, tier_top), (cx + half, tier_base), (cx - half, tier_base)],
            fill=color,
        )
    trunk_width = max(6, round(16 * scale))
    draw.rectangle(
        [cx - trunk_width // 2, base_y, cx + trunk_width // 2, base_y + round(38 * scale)],
        fill=ACCENT_DARK,
    )


def chip(draw: ImageDraw.ImageDraw, x: int, y: int, label: str, text_font) -> int:
    padding_x, padding_y = 22, 12
    left, top, right, bottom = draw.textbbox((0, 0), label, font=text_font)
    width = (right - left) + padding_x * 2
    height = (bottom - top) + padding_y * 2
    draw.rounded_rectangle(
        [x, y, x + width, y + height],
        radius=height // 2,
        fill=CHIP_BG,
        outline=CHIP_BORDER,
        width=2,
    )
    draw.text((x + padding_x, y + padding_y - top), label, font=text_font, fill=MUTED)
    return width


def main() -> None:
    image = gradient()
    draw = ImageDraw.Draw(image)

    # Accent bar down the left edge.
    draw.rectangle([0, 0, 10, HEIGHT], fill=ACCENT)

    cypress(draw, cx=1100, base_y=470, scale=1.0)

    draw.text((84, 150), "hinoki", font=font(BOLD, 132), fill=INK)
    draw.text(
        (90, 306),
        "offensive security inference for pi and Oh My Pi",
        font=font(REGULAR, 30),
        fill=MUTED,
    )

    x = 90
    for label in ("hinoki-offensive", "1M context", "text + image"):
        x += chip(draw, x, 380, label, font(REGULAR, 24)) + 16

    draw.text(
        (90, 500),
        "inference.hinoki.security/v1  ·  openai-completions",
        font=font(MONO, 24),
        fill=(111, 143, 128),
    )
    draw.text(
        (90, 546),
        "pi install npm:pi-hinoki-offensive-provider",
        font=font(MONO, 24),
        fill=ACCENT,
    )

    image.save(OUT, optimize=True)
    print(f"wrote {OUT} ({OUT.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
