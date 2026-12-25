"""The 3D viewer from stack3d/, which goes next to the other shared scripts."""

import hashlib
from pathlib import Path


def files(inputs: dict[str, Path]) -> dict[str, bytes]:
    if "stack3d" not in inputs:
        raise ValueError("The 3D viewer requires the 'stack3d' input directory")
    wasm = (inputs["stack3d"] / "stack3d_bg.wasm").read_bytes()
    script = (inputs["stack3d"] / "stack3d.js").read_text(encoding="utf-8")
    # Browsers keep files for a while, so the script names the exact one that it goes with.
    name = f"stack3d-{hashlib.sha256(wasm).hexdigest()[:10]}.wasm"
    if script.count("stack3d_bg.wasm") != 1:
        raise ValueError("Expected 'stack3d_bg.wasm' once in stack3d.js")
    script = script.replace("stack3d_bg.wasm", name)
    return {"stack3d.js": script.encode(), name: wasm}
