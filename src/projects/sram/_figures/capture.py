#!/usr/bin/env python3
"""Take the pictures that the page shows before the 3D views load: capture.py <stack3d> <sram> <output directory>"""

import importlib.util
import sys
from pathlib import Path
from runpy import run_path
from types import ModuleType

HERE = Path(__file__).parent


def load(name: str, path: Path) -> ModuleType:
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


if __name__ == "__main__":
    stack3d, sram, output = map(Path, sys.argv[1:])
    shared = load("capture", HERE.parents[2] / "js/_figures/capture.py")
    folder = "/projects/sram"
    files = {f"{folder}/{name}": content for name, content in load("sram_assets", HERE / "assets.py").layout_files({"sram": sram}).items()}
    render = load("chip_3d", HERE / "chip-3d.py").render
    for name, layout in (("sram-3d", ""), ("sram-3d-final", "final")):
        attributes = f'class="sram-3d" data-layout="{layout}"' if layout else 'class="sram-3d"'
        picture = shared.capture(stack3d, f"{folder}/sram-chip-3d.js", attributes, render(run_path, layout), files)
        (output / f"{name}.png").write_bytes(picture)
