"""Timeline of the RTL accelerator over four repetitions of its 16-cycle schedule.

timing.csv says whether each block was busy in every cycle of a simulation. It does not
say which columns a block was working on, so the schedule below adds that and is checked
against it.
"""

import csv
from pathlib import Path

LEFT, CYCLE, LENGTH = 80, 5.06, 64
GROUPS = range(-3, 4)  # groups of eight columns; group 0 starts at cycle 0

# (start, length, groups, label) of every bar in each row
LANES = {
    "DRAM read": ("in", [(16 * g + 8 * h, 8, [g], 4 + h) for g in GROUPS for h in (0, 1)]),
    "SRAM read": ("outp", [(16 * g, 8, [g], "1–3") for g in GROUPS]),
    "SRAM write": ("outp", [(16 * g + 9, 8, [g], "3–5") for g in GROUPS]),
    "convolve": ("comp", [(16 * g + 33, 8, [g], "") for g in GROUPS]),
    "pool": ("comp", [(16 * g + 44 + 4 * h, 1, [g], "") for g in GROUPS for h in (0, 1)]),
    "DRAM write": ("in", [(16 * g + 50, 14, [g - 1, g], "") for g in (-2, 0, 2)]),
}
LABEL = (
    "Timeline of 64 cycles, which is four repetitions of the schedule. Eight columns are read "
    "from DRAM and SRAM in the first repetition, written to SRAM, convolved and pooled in the "
    "third, and written to DRAM in the fourth. DRAM reads fill every cycle, while the other "
    "blocks are busy for half of them or less."
)


def render(inputs: dict[str, Path]) -> str:
    if "sim" not in inputs:
        raise ValueError("RTL timing figure requires the 'sim' input directory")
    with (inputs["sim"] / "timing.csv").open(encoding="utf-8") as file:
        cycles = list(csv.DictReader(file))
    ticks = range(0, LENGTH + 1, 16)
    out = ['<path d="' + "".join(f"M{LEFT + CYCLE * c:g} 20V170" for c in ticks) + '" class="grid"/>']
    for c in ticks:
        out.append(f'<text x="{LEFT + CYCLE * c:g}" y="184" class="muted" text-anchor="middle">{c}</text>')
    out.append(f'<text x="{LEFT + CYCLE * 32:g}" y="199" class="muted" text-anchor="middle">cycles</text>')
    out.append('<text x="440" y="13" class="muted" text-anchor="end">busy</text>')
    for row, (name, (color, bars)) in enumerate(LANES.items()):
        y = 26 + 24 * row
        busy = [0] * LENGTH
        out.append(f'<text x="{LEFT - 8}" y="{y + 13}" text-anchor="end">{name}</text>')
        for start, length, groups, label in bars:
            a, b = max(start, 0), min(start + length, LENGTH)
            if a >= b:
                continue
            busy[a:b] = [1] * (b - a)
            text = ""
            if label and b - a >= 6:  # a cut off bar may be too narrow
                text = f'<text x="{LEFT + CYCLE * (a + b) / 2:g}" y="{y + 13}" text-anchor="middle">{label}</text>'
            out.append(
                f'<g class="bar{" lit" if 0 in groups else ""}" data-group="{" ".join(map(str, groups))}">'
                f'<rect x="{LEFT + CYCLE * a + 0.5:.1f}" y="{y}" width="{CYCLE * (b - a) - 1:.1f}" height="18" class="{color}"/>'
                f"{text}</g>"
            )
        if busy != [int(cycle[name]) for cycle in cycles]:
            raise ValueError(f"The schedule for {name} does not match the simulation")
        out.append(f'<text x="440" y="{y + 13}" text-anchor="end">{int(100 * sum(busy) / LENGTH + 0.5)}%</text>')
    return f'<svg class="fig" viewBox="0 0 440 204" role="img" aria-label="{LABEL}">\n' + "\n".join(out) + "\n</svg>"
