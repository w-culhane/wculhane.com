"""The chips in 3D, which cnn-chip-3d.js draws. It is a picture until that loads."""

from collections.abc import Callable
from pathlib import Path

CONTROLS = Path(__file__).parents[3] / "js/_figures/controls-3d.py"
ALT = "The RTL version's chip at an angle, with its layers of wires stacked above the cells and wide power wires on top."
METALS = 10
GROUPS = [
    ("transistors", "transistors", "cl-poly"),
    ("contact", "contacts", "cl-contact"),
    ("metal1", "M1", "cl-metal1"),
    ("metal2", "M2", "cl-metal2"),
    ("metal3", "M3", "cl-metal3"),
    ("metal4", "M4+", "cl-metal4"),
    ("power", "power", "cl-power"),
]
VERSIONS = {"rtl": "RTL", "hls": "HLS"}


def render(load_plugin: Callable, inputs: dict[str, Path]) -> str:
    """Taking the picture has no inputs, since the compass is also from that."""
    picture = "/projects/cnn-accelerator/cnn-chip-3d"
    compass = (inputs["chip3d"] / "compass.svg").read_text(encoding="utf-8") if inputs else ""
    return load_plugin(CONTROLS)["render"](picture, ALT, GROUPS, METALS, VERSIONS, "rtl", compass)
