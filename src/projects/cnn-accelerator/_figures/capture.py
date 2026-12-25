#!/usr/bin/env python3
"""Take the picture that the page shows before the 3D view loads: capture.py <stack3d> <layouts> <output directory>"""

import sys
from pathlib import Path
from runpy import run_path

HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parents[2] / "js/_figures"))
import capture as shared  # noqa: E402

if __name__ == "__main__":
    stack3d, layouts, output = map(Path, sys.argv[1:])
    cnn = shared.load("cnn_assets", HERE / "assets.py")
    data = {"cnn-cells.json": (layouts / "cells.json").read_bytes(), "cnn-rtl.bin": (layouts / "rtl/gates.bin").read_bytes()}
    files = {"cnn-colors.js": cnn.colors_js(cnn.load_meta(), layouts).encode(), **cnn.data_files(data)}
    folder = "/projects/cnn-accelerator"
    figure = shared.load("chip_3d", HERE / "chip-3d.py").render(run_path)
    picture = shared.capture(
        stack3d, f"{folder}/cnn-chip-3d.js", 'id="cnn-chip-3d"', figure, {f"{folder}/{name}": content for name, content in files.items()}
    )
    (output / "chip-3d.png").write_bytes(picture)
