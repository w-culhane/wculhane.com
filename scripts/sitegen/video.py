"""Videos, from <!-- video:name caption="..." label="..." --> in a page.

The video is src/img/name.mp4, and src/img/name.webp is shown until it plays. The label describes
the video for screen readers.
"""

from __future__ import annotations

import html
import re
from pathlib import Path

from PIL import Image

from .page import parse_kv_attrs

VIDEO_PLACEHOLDER_RE = re.compile(r"<!--\s*video:([a-z0-9-]+)\s+(.*?)\s*-->", re.DOTALL)


def render_video(name: str, img_dir: Path, caption: str, label: str) -> str:
    # The poster has to be the same size as the video, so the page doesn't move when it loads.
    with Image.open(img_dir / f"{name}.webp") as poster:
        width, height = poster.size
    return f"""<figure>
  <video src="/img/{name}.mp4" poster="/img/{name}.webp" width="{width}" height="{height}" controls muted loop playsinline preload="none" aria-label="{html.escape(label, quote=True)}"></video>
  <figcaption>{caption}</figcaption>
</figure>"""


def expand_video_placeholders(rendered_html: str, img_dir: Path) -> str:
    return VIDEO_PLACEHOLDER_RE.sub(
        lambda m: render_video(m[1], img_dir, **parse_kv_attrs(m[2])), rendered_html
    )
