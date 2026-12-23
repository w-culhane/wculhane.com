"""Videos, from <!-- video:name caption="..." label="..." --> in a page.

The video is src/media/name.mp4, and src/media/name.webp is shown until it plays. The label describes
the video for screen readers.
"""

from __future__ import annotations

import html
import re
from pathlib import Path

from PIL import Image

from .page import parse_kv_attrs

VIDEO_PLACEHOLDER_RE = re.compile(r"<!--\s*video:([a-z0-9-]+)\s+(.*?)\s*-->", re.DOTALL)


def render_video(name: str, media_dir: Path, caption: str, label: str) -> str:
    # The poster has to be the same size as the video, so the page doesn't move when it loads.
    with Image.open(media_dir / f"{name}.webp") as poster:
        width, height = poster.size
    esc_name = html.escape(name, quote=True)
    esc_label = html.escape(label, quote=True)
    esc_caption = html.escape(caption, quote=False)
    return f"""<figure>
  <video src="/media/{esc_name}.mp4" poster="/media/{esc_name}.webp" width="{width}" height="{height}" controls muted loop playsinline preload="none" aria-label="{esc_label}"></video>
  <figcaption>{esc_caption}</figcaption>
</figure>"""


def expand_video_placeholders(rendered_html: str, media_dir: Path) -> str:
    return VIDEO_PLACEHOLDER_RE.sub(
        lambda m: render_video(m[1], media_dir, **parse_kv_attrs(m[2])), rendered_html
    )
