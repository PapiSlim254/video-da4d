#!/usr/bin/env python3
"""Generates the Video D4D app icon + splash mark (no external assets)."""
from PIL import Image, ImageDraw, ImageFilter
import os

SIZE = 1024
OUT = os.path.join(os.path.dirname(__file__), "..", "assets")


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def gradient(size, top, bottom):
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        t = y / (size - 1)
        color = lerp(top, bottom, t)
        for x in range(size):
            px[x, y] = color
    return img


def radial_glow(size, center, radius, color, strength=1.0):
    layer = Image.new("RGB", (size, size), (0, 0, 0))
    px = layer.load()
    cx, cy = center
    for y in range(size):
        for x in range(size):
            d = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
            if d < radius:
                t = (1 - d / radius) ** 2 * strength
                px[x, y] = tuple(int(c * t) for c in color)
    return layer


def main():
    # Deep neutral backdrop with a subtle warm/cool split.
    base = gradient(SIZE, (20, 24, 31), (5, 6, 8))
    warm = radial_glow(SIZE, (300, 230), 620, (255, 130, 40), 0.75)
    cool = radial_glow(SIZE, (760, 830), 660, (40, 190, 190), 0.5)
    base = Image.blend(base, Image.blend(base, warm, 0.55), 0.5)
    base = Image.blend(base, cool, 0.35)
    img = base.convert("RGBA")

    # Film cell frame.
    frame = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    fd = ImageDraw.Draw(frame)
    margin = 132
    fd.rounded_rectangle(
        [margin, margin, SIZE - margin, SIZE - margin],
        radius=104,
        outline=(235, 240, 246, 210),
        width=10,
    )

    # Sprocket holes down both sides.
    hole_w, hole_h = 46, 74
    gap = 34
    top = margin + 88
    for i in range(4):
        y0 = top + i * (hole_h + gap)
        for x0 in (margin + 30, SIZE - margin - 30 - hole_w):
            fd.rounded_rectangle(
                [x0, y0, x0 + hole_w, y0 + hole_h],
                radius=14,
                fill=(8, 10, 13, 220),
                outline=(235, 240, 246, 90),
                width=4,
            )

    # Three vertical colour bars = a grade/LUT strip.
    inner_l, inner_r = margin + 128, SIZE - margin - 128
    bar_gap = 18
    bar_w = (inner_r - inner_l - bar_gap * 2) // 3
    bars = [
        ((58, 214, 196), (24, 96, 108)),   # teal
        ((255, 168, 66), (214, 92, 24)),   # amber
        ((238, 242, 247), (150, 160, 175)),  # white
    ]
    bar_top, bar_bottom = margin + 214, SIZE - margin - 214
    for i, (c1, c2) in enumerate(bars):
        x0 = inner_l + i * (bar_w + bar_gap)
        bar = gradient(bar_bottom - bar_top, c1, c2).resize((bar_w, bar_bottom - bar_top))
        mask = Image.new("L", (bar_w, bar_bottom - bar_top), 0)
        md = ImageDraw.Draw(mask)
        md.rounded_rectangle([0, 0, bar_w - 1, bar_bottom - bar_top - 1], radius=26, fill=255)
        frame.paste(bar, (x0, bar_top), mask)

    # Play triangle on the middle bar.
    fd2 = ImageDraw.Draw(frame)
    cx, cy = SIZE // 2 + 10, SIZE // 2
    tri = [(cx - 46, cy - 96), (cx - 46, cy + 96), (cx + 104, cy)]
    fd2.polygon(tri, fill=(9, 11, 14, 235))
    fd2.polygon(tri, outline=(255, 255, 255, 90), width=5)

    img = Image.alpha_composite(img, frame)
    img = img.convert("RGB")
    os.makedirs(OUT, exist_ok=True)
    img.save(os.path.join(OUT, "icon.png"), "PNG")

    splash = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    mark = img.resize((560, 560), Image.LANCZOS).convert("RGBA")
    mask = Image.new("L", (560, 560), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, 559, 559], radius=120, fill=255)
    splash.paste(mark, (232, 232), mask)
    splash.save(os.path.join(OUT, "splash-icon.png"), "PNG")

    print("wrote", os.path.join(OUT, "icon.png"), img.size)
    print("wrote", os.path.join(OUT, "splash-icon.png"))


if __name__ == "__main__":
    main()
