"""Take the pictures that pages show before their 3D views load. The projects' capture.py scripts use this.

This runs the actual viewer in a browser without a GPU, so the build also fails if the viewer
doesn't work. The page here only has the viewer, so that the build doesn't have to take the picture
again after changes to the rest of the site.
"""

import importlib.util
import io
import mimetypes
import sys
from collections.abc import Callable
from pathlib import Path
from types import ModuleType

from PIL import Image
from playwright.sync_api import Page, Route, sync_playwright

SRC = Path(__file__).parents[2]
# The width and height inside of the border on the page, and the pixels of the screen in each one of it. How much detail
# the view draws depends on both, so scaling one picture wouldn't look the same.
SIZES = {"1x": (606, 378, 1), "2x": (606, 378, 2), "phone": (341, 212, 2)}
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


def capture(output: Path, name: str, stack3d: Path, script: str, attributes: str, figure: str, generated: dict[str, bytes]) -> None:
    """Save pictures of a figure that has these attributes, and is drawn by a script at this path on the site.

    There is a {name}-{size}.png for each of SIZES. compass.svg is what is in the compass, which is the same for all
    of the figures.
    `generated` has the files that the script needs and the build makes, by their paths on the site.
    """
    shared = load("shared_assets", SRC / "js/_figures/assets.py").files({"stack3d": stack3d})
    files = {
        **{f"/js/{name}": content for name, content in shared.items()},
        **generated,
    }

    def respond(route: Route) -> None:
        path = route.request.url.removeprefix("http://localhost")
        source = SRC / path[1:]
        if path not in files and not source.is_file():
            route.fulfill(status=404)  # only the picture itself
            return
        kind = mimetypes.guess_type(path)[0]
        route.fulfill(body=files.get(path) or source.read_bytes(), content_type=kind or "application/octet-stream")

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        for size, (width, height, density) in SIZES.items():
            files["/index.html"] = (PAGE % (width, height, attributes, figure, script)).encode()
            page = browser.new_page(viewport={"width": width, "height": height + 100}, device_scale_factor=density)
            picture, compass = take(page, respond)
            check(picture, (width * density, height * density))
            (output / f"{name}-{size}.png").write_bytes(picture)
            (output / "compass.svg").write_text(compass, encoding="utf-8")
            page.close()
        browser.close()


def take(page: Page, respond: Callable[[Route], None]) -> tuple[bytes, str]:
    """The picture of the figure on a page, and what is in its compass"""
    errors = []
    page.set_default_timeout(TIMEOUT)
    page.on("console", lambda message: print(f"{message.type}: {message.text}", file=sys.stderr))
    page.on("pageerror", lambda error: errors.append(error))
    page.route("**/*", respond)
    page.goto("http://localhost/index.html")
    canvas = page.locator("figure canvas")
    canvas.wait_for()
    compass = page.locator("figure .compass-3d")
    # The page puts this over the picture.
    compass.evaluate("(button) => { button.style.visibility = 'hidden'; }")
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
    if errors:
        raise RuntimeError(f"The 3D view had errors: {errors}")
    return picture, compass.inner_html()


def check(picture: bytes, size: tuple[int, int]) -> None:
    with Image.open(io.BytesIO(picture)) as image:
        if image.size != size:
            raise RuntimeError(f"The picture is {image.size} instead of {size}")
        if image.getcolors(1000):
            raise RuntimeError("The 3D view is blank, or close to it")
