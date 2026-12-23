"""A part of the SRAM layout next to its schematic. This only holds the space, and sram.js draws them."""

import json
import math
from pathlib import Path

HERE = Path(__file__).parent

TYPES_KEY = (
    '<div class="controls types">'
    '<span class="legend"><span class="key nmos"></span>NMOS</span>'
    '<span class="legend"><span class="key pmos"></span>PMOS</span></div>\n'
)


def _bounds(boxes: list[list[int]]) -> tuple[int, int, int, int]:
    x, y, w, h = zip(*boxes)
    left, top = min(x), min(y)
    return left, top, max(a + c for a, c in zip(x, w)) - left, max(b + d for b, d in zip(y, h)) - top


def _grow(box: tuple[int, int, int, int], margin: int) -> tuple[int, int, int, int]:
    x, y, w, h = box
    return x - margin, y - margin, w + 2 * margin, h + 2 * margin


def _js_round(value: float) -> int:
    return int(math.floor(value + 0.5))


def _chip_viewbox(part: str, spec: dict, layout: dict) -> str:
    """Compute the same crop viewBox that sram.js builds dynamically, to avoid layout shift."""
    if part == "cell":
        circuit = tuple(layout["cells"][0][0])
    elif part == "matrix":
        circuit = _bounds([cell for row in layout["cells"] for cell in row])
    else:
        min_x = layout["parts"][part][1][0] if part == "full_write_col_decoder_power" else 0
        focus = spec.get("focus")
        near = [
            rect
            for key, rects in layout["devs"].get(part, {}).items()
            if not focus or key in focus
            for rect in rects
            if rect[0] >= min_x
        ]
        circuit = _grow(_bounds(near), 45)

    x, y, w, h = _grow(circuit, 40)
    ratio = w / h if part == "matrix" else 1.8
    width = max(w, h * ratio)
    height = width / ratio
    box = (
        _js_round(x + (w - width) / 2),
        _js_round(y + (h - height) / 2),
        _js_round(width),
        _js_round(height),
    )
    return " ".join(str(v) for v in box)


def render(part: str, caption: str) -> str:
    """The caption can contain HTML."""
    meta = json.loads((HERE / "meta.json").read_text(encoding="utf-8"))
    circuits = meta["circuits"]
    if part not in circuits:
        raise ValueError(f"Unknown SRAM circuit: {part!r}")
    layout = json.loads((HERE / "layout.json").read_text(encoding="utf-8"))
    spec = circuits[part]
    chip = _chip_viewbox(part, spec, layout)
    return f"""<figure class="viz circuit" data-part="{part}">
<div class="linked">
<svg class="chip" viewBox="{chip}"></svg>
<svg class="fig schematic" viewBox="0 0 500 {spec['height']}"></svg>
</div>
{TYPES_KEY if spec['types'] else ""}<output>{caption}</output>
</figure>"""
