#!/usr/bin/env python3
"""Take the picture that the page shows before the 3D view loads: capture.py <stack3d> <layouts> <picture.png>

This runs the actual viewer in a browser without a GPU, so the build also fails if the viewer
doesn't work. The page here only has the viewer, so that the build doesn't have to take the picture
again after changes to the rest of the site.
"""

import importlib.util
import io
import mimetypes
import sys
from pathlib import Path
from types import ModuleType

from PIL import Image
from playwright.sync_api import Route, sync_playwright

HERE = Path(__file__).parent
SRC = HERE.parents[2]
SIZE = (1200, 750)
TRIES = 20
PAGE = """<!DOCTYPE html>
<style>
body { margin: 0; background: #000; }
.chip { position: relative; width: %dpx; height: %dpx; }
canvas { position: absolute; inset: 0; width: 100%%; height: 100%%; }
</style>
<figure id="cnn-chip-3d" style="margin: 0">%s</figure>
<script type="module" src="/projects/cnn-accelerator/cnn-chip-3d.js"></script>
"""


def load(name: str, path: Path) -> ModuleType:
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def generated(stack3d: Path, layouts: Path) -> dict[str, bytes]:
    """The files that the viewer needs and the build makes, by their paths on the site."""
    shared = load("shared_assets", SRC / "js/_figures/assets.py")
    cnn = load("cnn_assets", HERE / "assets.py")
    data = {"cnn-cells.json": (layouts / "cells.json").read_bytes(), "cnn-rtl.bin": (layouts / "rtl/gates.bin").read_bytes()}
    own = {"cnn-colors.js": cnn.colors_js(cnn.load_meta(), layouts).encode(), **cnn.data_files(data)}
    return {
        "/": (PAGE % (*SIZE, (HERE / "chip-3d.html").read_text(encoding="utf-8"))).encode(),
        **{f"/js/{name}": content for name, content in shared.files({"stack3d": stack3d}).items()},
        **{f"/projects/cnn-accelerator/{name}": content for name, content in own.items()},
    }


def capture(files: dict[str, bytes]) -> bytes:
    def respond(route: Route) -> None:
        path = route.request.url.removeprefix("http://localhost")
        source = SRC / path[1:]
        if path not in files and not source.is_file():
            route.fulfill(status=404)  # only the picture itself
            return
        kind = "text/html" if path == "/" else mimetypes.guess_type(path)[0]
        route.fulfill(body=files.get(path) or source.read_bytes(), content_type=kind or "application/octet-stream")

    errors = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        page = browser.new_page(viewport={"width": SIZE[0], "height": SIZE[1] + 100})
        page.on("console", lambda message: print(f"{message.type}: {message.text}", file=sys.stderr))
        page.on("pageerror", lambda error: errors.append(error))
        page.route("**/*", respond)
        page.goto("http://localhost/")
        canvas = page.locator("#cnn-chip-3d canvas")
        canvas.wait_for()
        # It can take a few frames to draw everything.
        last = None
        for _ in range(TRIES):
            picture = canvas.screenshot()
            if picture == last:
                break
            last = picture
            page.wait_for_timeout(250)
        else:
            raise RuntimeError("The 3D view keeps changing")
        browser.close()
    if errors:
        raise RuntimeError(f"The 3D view had errors: {errors}")
    with Image.open(io.BytesIO(picture)) as image:
        if image.size != SIZE:
            raise RuntimeError(f"The picture is {image.size} instead of {SIZE}")
        if image.getcolors(1000):
            raise RuntimeError("The 3D view is blank, or close to it")
    return picture


if __name__ == "__main__":
    stack3d, layouts, picture = map(Path, sys.argv[1:])
    picture.write_bytes(capture(generated(stack3d, layouts)))
