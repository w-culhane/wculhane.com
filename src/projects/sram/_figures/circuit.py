"""A part of the SRAM layout next to its schematic. This only holds the space, and sram.js draws them."""

from typing import NamedTuple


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


def render(part: str, caption: str) -> str:
    """The caption can contain HTML."""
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
