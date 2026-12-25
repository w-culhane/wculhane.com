#!/usr/bin/env python3
"""Take the pictures that the page shows before the 3D views load: capture.py <stack3d> <sram> <output directory>"""

import sys
from pathlib import Path
from runpy import run_path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parents[2] / "js/_figures"))
import capture as shared  # noqa: E402

if __name__ == "__main__":
    stack3d, sram, output = map(Path, sys.argv[1:])
    folder = "/projects/sram"
    files = {f"{folder}/{name}": content for name, content in shared.load("sram_assets", HERE / "assets.py").layout_files({"sram": sram}).items()}
    render = shared.load("chip_3d", HERE / "chip-3d.py").render
    for name, layout in (("sram-3d", ""), ("sram-3d-final", "final")):
        attributes = f'class="sram-3d" data-layout="{layout}"' if layout else 'class="sram-3d"'
        picture = shared.capture(stack3d, f"{folder}/sram-chip-3d.js", attributes, render(run_path, layout), files)
        (output / f"{name}.png").write_bytes(picture)
