"""The designs that led to the final HLS version, by cycles and critical path.

designs.csv has the cycles for 11 images from simulation, the critical path and area
from Catapult, and the kernels that the output buffer holds. The page's script (designs in
cnn-steps.js) shows the details of one design at a time.

The CSV is written by hand. Its cycles, critical path, and area are from the table of designs in the
project's report, in work-sem-3-fall at physical_sys/proj2/report/tex/30-design-evolution.tex.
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

# The diagram of each design. The convolvers and the blocks after them go left to right, then the
# wire turns back along the bottom to the output buffer and the DMA controller.
# Left and right edges of the blocks:
MULTIPLIERS, ADDER, RELU, POOL, FORMAT, DMA = (1, 58), (74, 106), (114, 146), (160, 196), (204, 238), (1, 37)
JOINED = 153  # where the wires from the convolvers meet
TURN = 252  # where the wire turns back
BUFFER_END, KERNEL = 216, 14  # right edge of the output buffer, and the space for each kernel in it
MIDDLE, RETURN = 62, 132  # heights of the wires through the blocks and back
CELL, GAP = 7, 0.7  # height of an 8-bit multiplier, which is as wide, and the gap after it
# Where the registers after each step of the final pipeline are. The registers column has the steps
# that registers follow, from the source of each version.
REGISTERS = [
    MULTIPLIERS[1] + 4, ADDER[0] - 4,
    ADDER[0] + 7, ADDER[0] + 15, ADDER[0] + 23,
    RELU[0] - 4,
    RELU[0] + 16,
    RELU[1] + 4,
    POOL[0] + 6, POOL[0] + 16, POOL[0] + 26,
    FORMAT[0] - 3,
    FORMAT[0] + 17,
]

# Where each label goes: offset from its point, and alignment
LABELS = [(5, -12, "end"), (9, 21, "end"), (0, -12, "start"), (4, -12, "start"), (12, 4, "start"), (12, 2, "start"), (12, 7, "start")]
LABEL = (
    "Plot of seven designs by cycles and critical path. The first steps mostly reduce the cycles, "
    "until they are close to the limit set by the DMA controller, and the rest shorten the critical path."
)


def text(x: float, y: float, label: str, style: str, anchor: str = "middle") -> str:
    return f'<text x="{x:.1f}" y="{y:.1f}" class="{style}" text-anchor="{anchor}">{label}</text>'


def plot_x(cycles: float) -> float:
    return LEFT + (cycles / 1000 - FEWEST) * (RIGHT - LEFT) / (MOST - FEWEST)


def plot_y(path: float) -> float:
    return BOTTOM - math.log2(path / SHORTEST) * OCTAVE


def new(shapes: str, changed: bool) -> str:
    """Make shapes gold if they changed from the design before."""
    return f'<g class="new">{shapes}</g>' if changed else shapes


def block(edges: tuple[int, int], middle: int, height: int, style: str = "box") -> str:
    left, right = edges
    return f'<rect x="{left}" y="{middle - height // 2}" width="{right - left}" height="{height}" rx="3" class="{style}"/>'


def block_name(edges: tuple[int, int], y: int, name: str, style: str = "strong small") -> str:
    return text(sum(edges) / 2, y, name, style)


def multipliers(middle: int, bits: int, changed: bool) -> str:
    """The multipliers of a convolver, in two rows. Ones with fewer bits are narrower."""
    left, right = MULTIPLIERS
    pitch = CELL * bits / 8
    width, height = pitch - GAP, CELL - GAP
    columns = round((right - left) / pitch)
    cells = [(left + column * pitch, middle + top) for top in (-CELL, 0) for column in range(columns)]
    grid = "".join(f"M{x:g} {y}h{width:g}v{height:g}h-{width:g}z" for x, y in cells)

    # An × in the middle of each
    across, down = width - 1.7, 3.8
    times = "".join(
        f"M{x + (width - across) / 2:.2f} {y + (height - down) / 2:.2f}"
        f"l{across:.2f} {down:.2f}m0 -{down:.2f}l-{across:.2f} {down:.2f}"
        for x, y in cells
    )
    stroke = 0.8 if bits == 8 else 0.6
    return (
        new(f'<path d="{grid}" class="comp"/>', changed)
        + f'<path d="{times}" class="times" style="stroke-width:{stroke}"/>'
    )


def adder_and_relu(middle: int) -> tuple[str, str]:
    """The rest of a convolver, as its shapes and labels."""
    left, right = ADDER
    adder = f'<path d="M{left} {middle - 9}L{right} {middle - 4}V{middle + 4}L{left} {middle + 9}z" class="box"/>'
    # The adder is taller on the left, so its label is left of the middle.
    labels = text(left + 11, middle + 4, "+", "strong small") + block_name(RELU, middle + 4, "ReLU", "strong small halo")
    return adder + block(RELU, middle, 16), labels


def wires(lanes: list[int], kernels: int) -> str:
    """The wires between the blocks, with arrows into the output buffer and DMA controller."""
    path = "".join(
        f"M{MULTIPLIERS[1]} {y}H{ADDER[0]}M{ADDER[1]} {y}H{RELU[0]}M{RELU[1]} {y}H{JOINED}" for y in lanes
    )
    path += f"M{JOINED} {lanes[0]}V{lanes[-1]}M{JOINED} {MIDDLE}H{POOL[0]}M{POOL[1]} {MIDDLE}H{FORMAT[0]}"
    path += f"M{FORMAT[1]} {MIDDLE}H{TURN}V{RETURN}"
    tips = [DMA[1] + 1]
    if kernels:
        tips.append(BUFFER_END + 3)
        path += f"H{BUFFER_END + 4}M{BUFFER_END - KERNEL * kernels} {RETURN}"
    path += f"H{DMA[1] + 3}"
    heads = "".join(f"M{x} {RETURN}l6 -3v6z" for x in tips)
    return f'<path d="{path}" class="wire"/><path d="{heads}" class="arrow"/>'


def output_buffer(kernels: int) -> str:
    left = BUFFER_END + 1 - KERNEL * kernels
    return "".join(
        f'<rect x="{left + KERNEL * k}" y="{RETURN - 11}" width="{KERNEL - 1}" height="22" class="reg"/>'
        for k in range(kernels)
    )


def register(step: int, lanes: list[int]) -> str:
    """The line for the registers after a step, across all of the convolvers or the blocks after them."""
    x = REGISTERS[step - 1]
    top, bottom = (lanes[0] - 13, lanes[-1] + 13) if x < JOINED else (MIDDLE - 19, MIDDLE + 19)
    return f'<path d="M{x} {top}V{bottom}" class="seam"/>'


def diagram(design: dict, before: dict) -> str:
    """The datapath of a design with its pipeline registers. Everything new is gold."""

    def changed(*columns: str) -> bool:
        return any(design[c] != before[c] for c in columns)

    count, bits, kernels = (int(design[c]) for c in ("multipliers", "bits", "buffer"))
    steps, steps_before = ([int(step) for step in d["registers"].split()] for d in (design, before))
    lanes = [MIDDLE] if count == 16 else [29, 51, 73, 95]  # the middle of each convolver
    lanes_new = len(lanes) > 1 and before["multipliers"] == "16"
    stages = len(steps) + 1

    shapes, labels = [], []
    for middle in lanes:
        logic, names = adder_and_relu(middle)
        shapes += [multipliers(middle, bits, changed("multipliers", "bits")), new(logic, lanes_new)]
        labels.append(new(names, lanes_new))
    shapes.append(block(POOL, MIDDLE, 28) + block(FORMAT, MIDDLE, 28))
    labels.append(block_name(POOL, MIDDLE + 31, "pool") + block_name(FORMAT, MIDDLE + 31, "format"))
    shapes.append(block(DMA, RETURN, 22, "ext"))
    labels.append(block_name(DMA, RETURN + 4, "DMA"))
    if kernels:
        shapes.append(new(output_buffer(kernels), changed("buffer", "storage")))
        held = f"{kernels} kernel{'s' if kernels > 1 else ''} in {design['storage']}"
        labels.append(text(BUFFER_END + 1, RETURN + 25, held, "muted", "end"))
    registers = [new(register(step, lanes), step not in steps_before) for step in steps]

    return "\n".join([
        '<svg class="fig" viewBox="0 -3 264 164" aria-hidden="true">',
        text(1, 8, f"{count} multipliers, 8×{bits} bits", "muted", "start"),
        text(263, 8, f"{stages} stage{'s' if stages > 1 else ''}", "muted", "end"),
        wires(lanes, kernels),
        *shapes, *registers, *labels, "</svg>",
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
    at = [(plot_x(int(d["cycles"])), plot_y(float(d["path_ns"]))) for d in designs]

    most = max(int(d["area"]) for d in designs)
    out = [text(4, 14, "Critical path (ns, log scale)", "muted", "start")]
    for path in (1, 2, 4):
        out.append(f'<path d="M{LEFT} {plot_y(path):.1f}H{RIGHT}" class="grid"/>')
        out.append(text(LEFT - 8, plot_y(path) + 4, str(path), "muted", "end"))
    out += [text(plot_x(k * 1000), BOTTOM + 18, str(k), "muted") for k in range(60, 141, 20)]
    out.append(text((LEFT + RIGHT) / 2, BOTTOM + 38, "Cycles for 11 images (thousands)", "muted"))
    out.append(f'<path d="M{plot_x(LIMIT):.1f} {TOP}V{BOTTOM}" class="wire dash"/>')
    out.append(text(plot_x(LIMIT) + 6, TOP + 10, "DMA limit", "muted", "start"))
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
