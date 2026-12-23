"""Files that the build makes for the CNN accelerator, so that only what they are made from is committed."""

import io
import json
import re
from pathlib import Path

import numpy as np
from PIL import Image, ImageColor, ImageDraw

HERE = Path(__file__).parent
KERNEL = [-1, 0, 1, 0]  # each row of the horizontal edge kernel, which has four equal columns


def load_meta() -> dict:
    return json.loads((HERE / "meta.json").read_text(encoding="utf-8"))


def webp(image: Image.Image, quality: int | None = None) -> bytes:
    file = io.BytesIO()
    image.save(file, "WEBP", quality=quality or 100, lossless=quality is None, method=4)
    return file.getvalue()


def convolve(photo: Image.Image) -> Image.Image:
    """What the accelerator returns for the photo, with twice the contrast as in cnn.js."""
    pixels = np.asarray(photo, dtype=np.int32) - 128
    rows = sum(pixels[:, x : x + 1021] for x in range(4))
    sums = sum(weight * rows[y : y + 1021] for y, weight in enumerate(KERNEL))
    active = np.pad(np.where(sums < 0, -(-sums // 4), sums), ((0, 1), (0, 3)))
    total = active[:-1:2, ::2] + active[1::2, ::2] + active[:-1:2, 1::2] + active[1::2, 1::2]
    average = np.clip(np.sign(total) * (abs(total) // 4), -128, 127)
    return Image.fromarray(np.clip(128 + 2 * average, 0, 255).astype(np.uint8))


def cnn_palette_css(meta: dict) -> str:
    """Palette rules generated from meta.json so CSS and layout rendering share one source of truth."""
    lines = ["/* Generated from _figures/meta.json */"]
    for name, color in meta["colors"].items():
        lines.append(f".gp-{name} {{ fill: {color}; background: {color}; }}")
    return "\n".join(lines) + "\n"


def layouts(meta: dict) -> Image.Image:
    """The cells of both layouts at the same scale, which layouts.py puts labels on."""
    gap = meta["layout"]["gap"]
    header = meta["layout"]["header"]
    zoom = meta["layout"]["zoom"]
    colors = meta["colors"]
    versions = [json.loads((HERE / f"{name}/layout.json").read_text(encoding="utf-8")) for name in ("rtl", "hls")]
    width, height = sum(layout["w"] for layout in versions) + gap, header + max(layout["h"] for layout in versions)
    image = Image.new("RGB", (round(width * zoom), round(height * zoom)))
    draw, left = ImageDraw.Draw(image), 0
    for layout in versions:
        top = height - layout["h"]
        # The gaps between cells are half as bright.
        for kind, light in (("region", 0.5), ("d", 1)):
            for part in layout["parts"]:
                color = tuple(round(light * value) for value in ImageColor.getrgb(colors[re.sub(r"\W+", "-", part["name"])]))
                x, y = left, top
                for box in re.findall(r"m(-?\d+) (-?\d+)h(\d+)v(\d+)", part[kind]):
                    dx, dy, across, down = map(int, box)
                    x, y = x + dx, y + dy
                    draw.rectangle([x * zoom, y * zoom, (x + across) * zoom - 1, (y + down) * zoom - 1], fill=color)
        left += layout["w"] + gap
    return image


def files(inputs: dict[str, Path]) -> dict[str, bytes]:
    if "sim" not in inputs:
        raise ValueError("CNN assets require the 'sim' input directory")
    meta = load_meta()
    photo = Image.open(HERE.parent / "cnn-input-full.webp").convert("L")
    return {
        "cnn-palette.css": cnn_palette_css(meta).encode(),
        "cnn-input.webp": webp(photo.resize((720, 720), Image.Resampling.LANCZOS), 80),
        "cnn-output.webp": webp(convolve(photo), 88),
        "cnn-layouts.webp": webp(layouts(meta)),
        "cnn-steps.json": (inputs["sim"] / "cnn-steps.json").read_bytes(),
    }
