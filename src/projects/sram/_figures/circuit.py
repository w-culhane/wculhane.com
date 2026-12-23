"""A part of the SRAM layout next to its schematic. This only holds the space, and sram.js draws them."""

import json
import runpy
from pathlib import Path

HERE = Path(__file__).parent
_ASSETS = runpy.run_path(str(HERE / "assets.py"))
_META = _ASSETS["load_meta"]()
_LAYOUT = json.loads((HERE / "layout.json").read_text(encoding="utf-8"))
_CIRCUITS = _META["circuits"]
_BOXES = _ASSETS["circuit_boxes"](_LAYOUT, _META)

TYPES_KEY = (
    '<div class="controls types">'
    '<span class="legend"><span class="key nmos"></span>NMOS</span>'
    '<span class="legend"><span class="key pmos"></span>PMOS</span></div>\n'
)


def render(part: str, caption: str) -> str:
    """The caption can contain HTML."""
    if part not in _CIRCUITS:
        raise ValueError(f"Unknown SRAM circuit: {part!r}")
    spec = _CIRCUITS[part]
    chip = " ".join(str(v) for v in _BOXES[part]["box"])
    return f"""<figure class="viz circuit" data-part="{part}">
<div class="linked">
<svg class="chip" viewBox="{chip}"></svg>
<svg class="fig schematic" viewBox="0 0 500 {spec['height']}"></svg>
</div>
{TYPES_KEY if spec['types'] else ""}<output>{caption}</output>
</figure>"""
