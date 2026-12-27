#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Значки Android из настольного `src-tauri/icons/icon.png` (нужен Pillow). Запуск из корня:
`python3 tools/android-icons-gen.py text pdf dialog slides`.

Фон (чертёжная сетка) общий с ENS-Table, рисунок вырезается из настольного значка по яркости и целиком
помещается в безопасный круг адаптивного значка (66 dp из 108). `tauri icon` для этого не годится:
старые `ic_launcher.png` он обрезает по краям.
"""
import math
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
DENSITIES = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}
SIZE = 1024  # рабочий холст 108 dp
SAFE = 0.30  # радиус рисунка в долях холста; безопасный круг 33/108 = 0.305
LOW, HIGH = 90, 190  # яркость (max R, G): темнее LOW — фон и сетка, светлее HIGH — рисунок


def art(icon: Image.Image) -> Image.Image:
    """Рисунок без фона."""
    r, g, _, a = icon.split()
    light = ImageChops.lighter(r, g).point(lambda v: max(0, min(255, (v - LOW) * 255 // (HIGH - LOW))))
    out = icon.copy()
    out.putalpha(ImageChops.multiply(light, a))
    return out.crop(out.getchannel("A").point(lambda v: 255 if v > 40 else 0).getbbox())


def foreground(icon: Image.Image) -> Image.Image:
    pic = art(icon)
    alpha = pic.getchannel("A").load()
    cx, cy = pic.width / 2, pic.height / 2
    radius = max(math.hypot(x - cx, y - cy) for y in range(pic.height) for x in range(pic.width) if alpha[x, y] > 40)
    k = SAFE * SIZE / radius
    pic = pic.resize((round(pic.width * k), round(pic.height * k)), Image.LANCZOS)
    canvas = Image.new("RGBA", (SIZE, SIZE))
    canvas.alpha_composite(pic, ((SIZE - pic.width) // 2, (SIZE - pic.height) // 2))
    return canvas


def masked(image: Image.Image, size: int, round_: bool) -> Image.Image:
    """Старый значок (до Android 8): видимые 72 dp из 108, круг или скруглённый квадрат."""
    edge = SIZE // 6
    view = image.crop((edge, edge, SIZE - edge, SIZE - edge))
    mask = Image.new("L", view.size, 0)
    draw = ImageDraw.Draw(mask)
    box = (0, 0, view.width - 1, view.height - 1)
    draw.ellipse(box, fill=255) if round_ else draw.rounded_rectangle(box, radius=view.width // 8, fill=255)
    view.putalpha(mask)
    return view.resize((size, size), Image.LANCZOS)


def main(apps: list[str]) -> None:
    background = Image.open(ROOT / "app/table/src-tauri/icons/android-src/bg.png").convert("RGBA").resize((SIZE, SIZE), Image.LANCZOS)
    for app in apps:
        icons = ROOT / "app" / app / "src-tauri/icons"
        fg = foreground(Image.open(icons / "icon.png").convert("RGBA").resize((SIZE, SIZE), Image.LANCZOS))
        full = Image.alpha_composite(background, fg)
        for density, k in DENSITIES.items():
            out = icons / "android" / f"mipmap-{density}"
            layer = (round(108 * k),) * 2
            fg.resize(layer, Image.LANCZOS).save(out / "ic_launcher_foreground.png", optimize=True)
            background.resize(layer, Image.LANCZOS).save(out / "ic_launcher_background.png", optimize=True)
            masked(full, round(48 * k), False).save(out / "ic_launcher.png", optimize=True)
            masked(full, round(48 * k), True).save(out / "ic_launcher_round.png", optimize=True)
        print(f"{app}: значки Android пересобраны")


if __name__ == "__main__":
    main(sys.argv[1:] or ["text", "pdf", "dialog", "slides"])
