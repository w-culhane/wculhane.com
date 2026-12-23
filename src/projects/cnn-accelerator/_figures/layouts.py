"""Both layouts at the same scale, with a table of the area of each part. The cells are a
picture from assets.py. Each part has a cover that darkens it when a different part is lit,
which the page's script (cnn-layouts.js) controls."""

import json
import re
from pathlib import Path

HERE = Path(__file__).parent
NAMES = {"rtl": "RTL", "hls": "HLS"}
CLOCK = "clock"  # not in the table
LABEL = (
    "Layouts of both versions at the same scale. The RTL version is on the left and a little over half as "
    "wide as the HLS version. Convolvers take up more than half of each."
)

BAR = """<div class="viewer-bar">
  <button type="button" class="viewer-btn" data-action="expand" disabled>expand</button>
  <button type="button" class="viewer-btn" data-action="fit" disabled>fit</button>
</div>"""


def thousands(area: float) -> str:
    return f"{area / 1000:.0f}" if area >= 10_000 else f"{area / 1000:.1f}"


def render() -> str:
    meta = json.loads((HERE / "meta.json").read_text(encoding="utf-8"))
    gap = meta["layout"]["gap"]
    header = meta["layout"]["header"]
    zoom = meta["layout"]["zoom"]
    layouts = {version: json.loads((HERE / version / "layout.json").read_text(encoding="utf-8")) for version in NAMES}
    width = sum(layout["w"] for layout in layouts.values()) + gap
    height = header + max(layout["h"] for layout in layouts.values())
    out = [
        f'<svg class="chip" viewBox="0 0 {width} {height}" style="aspect-ratio:{width}/{height}" data-zoom="{zoom}" role="img" aria-label="{LABEL}">',
        f'<image href="/projects/cnn-accelerator/cnn-layouts.webp" width="{width}" height="{height}"/>',
    ]
    labels, left = [], 0
    for version, layout in layouts.items():
        top = height - layout["h"]
        out.append(
            f'<g transform="translate({left} {top})">'
            + "".join(
                f'<path d="{part["region"]}" class="cover" data-part="{part["name"]}"/>'
                for part in layout["parts"]
                if part["name"] != CLOCK
            )
            + f'<rect width="{layout["w"]}" height="{layout["h"]}" class="die"/></g>'
        )
        labels.append(f'<text x="{left + 40}" y="{top - 80}">{NAMES[version]}</text>')
        left += layout["w"] + gap
    out += [*labels, "</svg>", BAR, '<table class="modules">', "<tr><td>Area (thousands of µm²)</td><th>RTL</th><th>HLS</th><th></th></tr>"]
    for rtl, hls in zip(*(layout["parts"] for layout in layouts.values()), strict=True):
        name = rtl["name"]
        if name == CLOCK:
            continue
        ratio = hls["area"] / rtl["area"]
        out.append(
            f'<tr data-part="{name}"><td><button type="button" aria-pressed="false">'
            f'<span class="key gp-{re.sub(r"\W+", "-", name)}"></span>{name}</button></td>'
            f'<td>{thousands(rtl["area"])}</td><td>{thousands(hls["area"])}</td>'
            f'<td>{ratio:.{0 if ratio >= 3 else 1}f}×</td></tr>'
        )
    return "\n".join([*out, "</table>"])
