"""A part of the SRAM layout next to its schematic. This only holds the space, and sram.js draws them."""

from collections.abc import Callable
from pathlib import Path
from typing import Any

HERE = Path(__file__).parent

TYPES_KEY = (
    '<div class="controls types">'
    '<span class="legend"><span class="key nmos"></span>NMOS</span>'
    '<span class="legend"><span class="key pmos"></span>PMOS</span></div>\n'
)


def render(part: str, caption: str, inputs: dict[str, Path], load_plugin: Callable[[Path], dict[str, Any]]) -> str:
    """The caption can contain HTML."""
    assets = load_plugin(HERE / "assets.py")
    meta = assets["load_meta"]()
    final = part in meta["finalCircuits"]
    circuits = meta["finalCircuits" if final else "circuits"]
    if part not in circuits:
        raise ValueError(f"Unknown SRAM circuit: {part!r}")
    spec = circuits[part]
    boxes = assets["get_final_circuit_boxes"](inputs["sram"]) if final else assets["get_circuit_boxes"]()
    chip = " ".join(str(v) for v in boxes[part]["box"])
    return f"""<figure class="viz circuit" data-part="{part}"{' data-layout="final"' if final else ""}>
<div class="linked">
<svg class="chip" viewBox="{chip}"></svg>
<svg class="fig schematic" viewBox="0 0 500 {spec['height']}"></svg>
</div>
{TYPES_KEY if spec['types'] else ""}<output>{caption}</output>
</figure>"""
