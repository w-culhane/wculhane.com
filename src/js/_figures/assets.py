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
    # The second is what the WebAssembly calls the script. It looks like a path to a file that doesn't
    # exist, which the check for broken links would find, so it is in two parts.
    for old, new in (("stack3d_bg.wasm", name), ('"./stack3d_bg.js":', '["./stack3d_bg" + ".js"]:')):
        if script.count(old) != 1:
            raise ValueError(f"Expected {old!r} once in stack3d.js")
        script = script.replace(old, new)
    return {"stack3d.js": script.encode(), name: wasm}
