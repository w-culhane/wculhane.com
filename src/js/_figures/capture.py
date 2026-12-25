"""Take the pictures that pages show before their 3D views load. The projects' capture.py scripts use this.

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

SRC = Path(__file__).parents[2]
SIZE = (1200, 750)
DENSITY = 2  # so that the view is about as large as on the page, since how much detail it draws depends on that
TRIES = 20
TIMEOUT = 180_000  # in ms, since drawing without a GPU can take over 30 s when the computer is slow or busy
PAGE = """<!DOCTYPE html>
<style>
body { margin: 0; background: #000; }
.chip { position: relative; width: %dpx; height: %dpx; }
canvas { position: absolute; inset: 0; width: 100%%; height: 100%%; }
</style>
<figure %s style="margin: 0">%s</figure>
<script type="module" src="%s"></script>
"""


def load(name: str, path: Path) -> ModuleType:
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def capture(stack3d: Path, script: str, attributes: str, figure: str, generated: dict[str, bytes]) -> bytes:
    """The picture of a figure that has these attributes, and is drawn by a script at this path on the site.

    `generated` has the files that the script needs and the build makes, by their paths on the site.
    """
    shared = load("shared_assets", SRC / "js/_figures/assets.py").files({"stack3d": stack3d})
    view = [length // DENSITY for length in SIZE]
    files = {
        "/": (PAGE % (*view, attributes, figure, script)).encode(),
        **{f"/js/{name}": content for name, content in shared.items()},
        **generated,
    }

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
        page = browser.new_page(viewport={"width": view[0], "height": view[1] + 100}, device_scale_factor=DENSITY)
        page.set_default_timeout(TIMEOUT)
        page.on("console", lambda message: print(f"{message.type}: {message.text}", file=sys.stderr))
        page.on("pageerror", lambda error: errors.append(error))
        page.route("**/*", respond)
        page.goto("http://localhost/")
        canvas = page.locator("figure canvas")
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
