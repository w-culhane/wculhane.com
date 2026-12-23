"""The SRAM page's maps and circuits, from <!-- sram-map: ... --> and <!-- sram-circuit: ... -->.

These only hold the space for each figure. js/sram.js draws them.
"""

from __future__ import annotations

import re
from typing import NamedTuple

MAP_PLACEHOLDER_RE = re.compile(r"<!--\s*sram-map(?::\s*([\w ]*?))?\s*-->")
CIRCUIT_PLACEHOLDER_RE = re.compile(r'<!--\s*sram-circuit:\s*(\w+)\s+"([^"]*)"\s*-->')


class Circuit(NamedTuple):
    chip: str  # viewBox of the part in the layout
    height: int  # of the schematic, which is 500 wide
    types: bool  # whether to show the key for NMOS and PMOS


CIRCUITS = {
    "cell": Circuit("7647 1245 997 554", 266, True),
    "matrix": Circuit("1932 1245 6695 1814", 276, False),
    "row_decoder_write": Circuit("7547 517 1199 666", 250, True),
    "full_write_col_decoder_power": Circuit("970 1264 1081 601", 276, True),
    "full_read_col_decoder": Circuit("8325 1273 896 498", 226, True),
    "dflipflop": Circuit("8178 937 2257 1254", 190, False),
    "latch": Circuit("8783 1609 1048 582", 382, True),
    "inverter": Circuit("8928 1441 443 246", 150, True),
}

TYPES_KEY = (
    '<div class="controls types">'
    '<span class="legend"><span class="key nmos"></span>NMOS</span>'
    '<span class="legend"><span class="key pmos"></span>PMOS</span></div>\n'
)


def render_map(lit: str) -> str:
    """The map of the SRAM's blocks, with the ones named in lit highlighted."""
    return (
        f'<figure class="sram-map" data-lit="{lit}">'
        '<svg class="fig map" viewBox="0 0 324 196"></svg></figure>'
    )


def render_circuit(part: str, caption: str) -> str:
    """A part of the layout next to its schematic. The caption can contain HTML."""
    if part not in CIRCUITS:
        raise ValueError(f"Unknown SRAM circuit: {part!r}")
    chip, height, types = CIRCUITS[part]
    return f"""<figure class="viz circuit" data-part="{part}">
<div class="linked">
<svg class="chip" viewBox="{chip}"></svg>
<svg class="fig schematic" viewBox="0 0 500 {height}"></svg>
</div>
{TYPES_KEY if types else ""}<output>{caption}</output>
</figure>"""


def expand_sram_placeholders(rendered_html: str) -> str:
    rendered_html = MAP_PLACEHOLDER_RE.sub(lambda m: render_map(m[1] or ""), rendered_html)
    rendered_html = CIRCUIT_PLACEHOLDER_RE.sub(lambda m: render_circuit(m[1], m[2]), rendered_html)
    if "<!-- sram-" in rendered_html:
        raise ValueError("Malformed <!-- sram-map --> or <!-- sram-circuit --> placeholder")
    return rendered_html
