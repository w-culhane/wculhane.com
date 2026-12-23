"""The designs that led to the final HLS version, by cycles and critical path.

designs.csv has the cycles for 11 images from simulation, the critical path and area
from Catapult, and the kernels that the output buffer holds. The page's script (designs in
cnn-steps.js) shows the details of one design at a time.
"""

import csv
import math
from pathlib import Path

LEFT, RIGHT, TOP, BOTTOM = 40, 436, 34, 322
FEWEST, MOST = 55, 155  # thousands of cycles at the edges
SHORTEST = 0.8  # critical path at the bottom
OCTAVE = 118  # height of a factor of two
LIMIT = 62744  # cycles that the transfers for 11 images take
SELECTED = 6
BARS, TALLEST = 464, 46  # bottom of the bars for the area, and height of the tallest
# Where the registers after each step of the final pipeline are. The registers column has the
# steps that registers follow, from the source of each version.
CUTS = [62, 70, 81, 89, 97, 110, 130, 150, 166, 176, 186, 201, 221]
JOIN = 8  # steps before the convolvers join
# Where each label goes: offset from its point, and alignment
LABELS = [(5, -12, "end"), (9, 21, "end"), (0, -12, "start"), (4, -12, "start"), (12, 4, "start"), (12, 2, "start"), (12, 7, "start")]
LABEL = (
    "Plot of seven designs by cycles and critical path. The first steps mostly reduce the cycles, "
    "until they are close to the limit set by the DMA controller, and the rest shorten the critical path."
)


def text(x: float, y: float, label: str, style: str, anchor: str = "middle") -> str:
    return f'<text x="{x:.1f}" y="{y:.1f}" class="{style}" text-anchor="{anchor}">{label}</text>'


def x(cycles: float) -> float:
    return LEFT + (cycles / 1000 - FEWEST) * (RIGHT - LEFT) / (MOST - FEWEST)


def y(path: float) -> float:
    return BOTTOM - math.log2(path / SHORTEST) * OCTAVE


def diagram(design: dict, before: dict) -> str:
    """The datapath of a design with its pipeline registers. Everything new is gold."""

    def part(shapes: str, *columns: str) -> str:
        changed = any(design[c] != before[c] for c in columns)
        return f'<g class="new">{shapes}</g>' if changed else shapes

    multipliers, bits, kernels = (int(design[c]) for c in ("multipliers", "bits", "buffer"))
    cuts, old = ([int(cut) for cut in d["registers"].split()] for d in (design, before))
    lanes = [62] if multipliers == 16 else [29, 51, 73, 95]  # the middle of each convolver
    lanes_new = len(lanes) > 1 and before["multipliers"] == "16"
    stages = len(cuts) + 1

    wires = "".join(f"M58 {y}H74M106 {y}H114M146 {y}H153" for y in lanes) + f"M153 {lanes[0]}V{lanes[-1]}M153 62H160M196 62H204M238 62H252V132"
    end = 220 if kernels else 40
    wires += f"H{end}" + (f"M{216 - 14 * kernels} 132H40" if kernels else "")
    heads = "".join(f"M{x} 132l6 -3v6z" for x in ([38, end - 1] if kernels else [38]))
    shapes, labels = [], []
    width = 7 * bits / 8
    for y in lanes:
        cells = [(1 + column * width, y - 7 + 7 * row) for row in range(2) for column in range(round(56 / width))]
        grid = "".join(f"M{x:g} {top}h{width - 0.7:g}v6.3h-{width - 0.7:g}z" for x, top in cells)
        dx, dy = width / 2 - 1.2, 1.9
        times = "".join(
            f"M{x + width / 2 - 0.35 - dx:.2f} {top + 3.15 - dy:.2f}l{2 * dx:.2f} {2 * dy:.2f}m0 -{2 * dy:.2f}l-{2 * dx:.2f} {2 * dy:.2f}" for x, top in cells
        )
        shapes.append(part(f'<path d="{grid}" class="comp"/>', "multipliers", "bits") + f'<path d="{times}" class="times" style="stroke-width:{0.8 if bits == 8 else 0.6}"/>')
        logic = f'<path d="M74 {y - 9}L106 {y - 4}V{y + 4}L74 {y + 9}z" class="box"/><rect x="114" y="{y - 8}" width="32" height="16" rx="3" class="box"/>'
        names = text(85, y + 4, "+", "strong small") + text(130, y + 4, "ReLU", "strong small halo")
        shapes.append(f'<g class="new">{logic}</g>' if lanes_new else logic)
        labels.append(f'<g class="new">{names}</g>' if lanes_new else names)
    shapes.append('<rect x="160" y="48" width="36" height="28" rx="3" class="box"/><rect x="204" y="48" width="34" height="28" rx="3" class="box"/>')
    labels.append(text(178, 93, "pool", "strong small") + text(221, 93, "format", "strong small"))
    shapes.append('<rect x="1" y="121" width="36" height="22" rx="3" class="ext"/>')
    labels.append(text(19, 136, "DMA", "strong small"))
    if kernels:
        words = "".join(f'<rect x="{217 - 14 * (kernels - k)}" y="121" width="13" height="22" class="reg"/>' for k in range(kernels))
        shapes.append(part(words, "buffer", "storage"))
        labels.append(text(217, 157, f"{kernels} kernel{'s' if kernels > 1 else ''} in {design['storage']}", "muted", "end"))
    seams = []
    for cut in cuts:
        a, b = (lanes[0] - 13, lanes[-1] + 13) if cut <= JOIN else (43, 81)
        seam = f'<path d="M{CUTS[cut - 1]} {a}V{b}" class="seam"/>'
        seams.append(seam if cut in old else f'<g class="new">{seam}</g>')
    return "\n".join([
        '<svg class="fig" viewBox="0 -3 264 164" aria-hidden="true">',
        text(1, 8, f"{multipliers} multipliers, 8×{bits} bits", "muted", "start"),
        text(263, 8, f"{stages} stage{'s' if stages > 1 else ''}", "muted", "end"),
        f'<path d="{wires}" class="wire"/><path d="{heads}" class="arrow"/>',
        *shapes, *seams, *labels, "</svg>",
    ])


def change(now: float, before: float) -> str:
    percent = (now / before - 1) * 100
    if abs(percent) < 0.05:
        return "<span>0%</span>"
    shown = f"{percent:+.{1 if abs(percent) < 1 else 0}f}%".replace("-", "−")
    return f'<span class="{"better" if percent < 0 else "worse"}">{shown}</span>'


def details(designs: list[dict], i: int) -> str:
    """What a design changed, and how its numbers compare with the design before it."""
    rows = [
        ("Cycles", lambda d: int(d["cycles"]), "{:,}"),
        ("Critical path", lambda d: float(d["path_ns"]), "{:.3g} ns"),
        ("Score", lambda d: int(d["cycles"]) * float(d["path_ns"]) / 1000, "{:.1f} µs"),
        ("Area", lambda d: int(d["area"]), "{:,}"),
    ]
    design, before = designs[i], designs[max(i - 1, 0)]
    out = [f'<div class="state{" on" if i == SELECTED else ""}">']
    out.append(f'<p class="name">{i + 1}. {design["name"]}</p>\n{diagram(design, before)}\n<dl>')
    for name, value, shown in rows:
        relative = change(value(design), value(before)) if i else ""
        out.append(f"<dt>{name}</dt><dd>{shown.format(value(design))}{relative}</dd>")
    return "\n".join([*out, f"</dl>\n<p>{design['change']}</p>\n</div>"])


def render() -> str:
    with Path(__file__).with_suffix(".csv").open(encoding="utf-8") as file:
        designs = list(csv.DictReader(file))
    at = [(x(int(d["cycles"])), y(float(d["path_ns"]))) for d in designs]

    most = max(int(d["area"]) for d in designs)
    out = [text(4, 14, "Critical path (ns, log scale)", "muted", "start")]
    for path in (1, 2, 4):
        out.append(f'<path d="M{LEFT} {y(path):.1f}H{RIGHT}" class="grid"/>')
        out.append(text(LEFT - 8, y(path) + 4, str(path), "muted", "end"))
    out += [text(x(k * 1000), BOTTOM + 18, str(k), "muted") for k in range(60, 141, 20)]
    out.append(text((LEFT + RIGHT) / 2, BOTTOM + 38, "Cycles for 11 images (thousands)", "muted"))
    out.append(f'<path d="M{x(LIMIT):.1f} {TOP}V{BOTTOM}" class="wire dash"/>')
    out.append(text(x(LIMIT) + 6, TOP + 10, "DMA limit", "muted", "start"))
    out.append(f'<path d="M{"L".join(f"{px:.1f} {py:.1f}" for px, py in at)}" class="path"/>')
    for i, ((px, py), (dx, dy, anchor)) in enumerate(zip(at, LABELS, strict=True)):
        out.append(
            f'<g class="node design{" on" if i == SELECTED else ""}"><circle cx="{px:.1f}" cy="{py:.1f}" r="5.5" class="pt"/>'
            + text(px + dx, py + dy, f"{i + 1}. {designs[i]['name']}", "strong halo", anchor)
            + "</g>"
        )
    out.append(text(4, BARS - TALLEST - 24, "Area (thousands)", "muted", "start"))
    width = (RIGHT - LEFT) / len(designs)
    for i, design in enumerate(designs):
        area, left = int(design["area"]), LEFT + i * width
        height = area / most * TALLEST
        out.append(
            f'<g class="step{" on" if i == SELECTED else ""}"><rect x="{left:.1f}" y="{BARS - TALLEST - 18}" width="{width:.1f}" height="{TALLEST + 38}" class="area"/>'
            f'<rect x="{left + 3:.1f}" y="{BARS - height:.1f}" width="{width - 6:.1f}" height="{height:.1f}" class="amount"/>'
            + text(left + width / 2, BARS - height - 5, f"{area / 1000:.0f}", "muted") + text(left + width / 2, BARS + 15, str(i + 1), "strong") + "</g>"
        )
    svg = f'<svg class="fig" viewBox="0 0 440 {BARS + 20}" role="group" aria-label="{LABEL}">\n' + "\n".join(out) + "\n</svg>"
    states = "\n".join(details(designs, i) for i in range(len(designs)))
    return f'<div class="machine on">\n{svg}\n<div class="states">\n{states}\n</div>\n</div>'
