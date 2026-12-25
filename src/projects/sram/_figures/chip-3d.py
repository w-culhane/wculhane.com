"""A layout in 3D, which sram-chip-3d.js draws. It is a picture until that loads."""

from collections.abc import Callable
from pathlib import Path

CONTROLS = Path(__file__).parents[3] / "js/_figures/controls-3d.py"
METALS = ["m0", "m1", "m2", "m3"]
GROUPS = [
    ("transistors", "transistors", "ly-gate"),
    ("contact", "contacts", "ly-contact"),
    *((metal, metal.upper(), f"ly-{metal}") for metal in METALS),
    ("power", "power", "ly-bpr"),
]
VERSIONS = {"original": "original", "final": "new"}


def render(load_plugin: Callable, layout: str = "") -> str:
    """The redesign has layout="final", and can switch to the original to compare them."""
    name = f"sram-3d-{layout}" if layout else "sram-3d"
    about = "The redesigned SRAM" if layout else "The SRAM"
    alt = f"{about}'s layout at an angle, with four layers of wires stacked above the transistors."
    return load_plugin(CONTROLS)["render"](f"/projects/sram/{name}.webp", alt, GROUPS, len(METALS), VERSIONS if layout else None, layout)
