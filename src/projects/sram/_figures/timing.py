"""Simulated waveforms of one read or write. The steps in each are half cycles, and are listed below it.

waveforms.json has the signals of both designs, which run the same sequence at their minimum clock
periods. To print when every signal changes, for the delays in the page's tables:

    python3 timing.py <folder with waveforms.json>
"""

import functools
import itertools
import json
import sys
from bisect import bisect_left
from pathlib import Path
from typing import NamedTuple

VDD = 0.8
LEFT, RIGHT = 88, 472
BEFORE = 10  # ps shown before the first step
STEP = 0.25  # ps between points, before the ones on straight lines are left out
HEIGHT, ROW = 22, 35  # of each waveform, and between them

type Points = list[tuple[float, float]]


class Signal(NamedTuple):
    label: str
    name: str  # in the simulation
    kind: str  # its color


class Case(NamedTuple):
    cycle: int  # when it starts in the sequence
    steps: int
    after: int  # ps shown after the last step
    about: str
    titles: list[tuple[int, int, int, str]]  # first step, number of steps, row, text
    signals: list[Signal]


CLOCK = Signal("clock", "clk", "clk")
WWL = Signal("WWL", "xi32.wwl<0>", "w")
WBL = Signal("WBL", "wbl0", "w")
WBLN = Signal("WBLn", "wblb0", "w")
BIT = Signal("stored bit", "xi32.i0|i0|q", "q")
RWL = Signal("RWL", "xi32.rwl<0>", "r")
READ = [Signal("RBLn", "xi32.rbln<0>", "r"), Signal("RBL", "rbl0", "r"), Signal("DR", "dr0", "r")]

CASES = {
    "write-read": Case(
        2, 5, 10, "A 1 is written to a cell and read back on the next cycle.",
        [(0, 2, 0, "write a 1"), (2, 3, 0, "read it back")],
        [CLOCK, WWL, WBLN, BIT, RWL, *READ],
    ),
    "overwrite": Case(
        6, 5, 10, "A 0 is written over a 1 and read back on the next cycle.",
        [(0, 2, 0, "write a 0"), (2, 3, 0, "read it back")],
        [CLOCK, WWL, WBL, BIT, RWL, *READ],
    ),
    "other-word": Case(
        10, 4, 28, "The other word on the row is written, and then a 1 is written to this cell.",
        [(0, 2, 0, "write next to it"), (2, 2, 0, "write a 1")],
        [CLOCK, WWL, WBLN, BIT],
    ),
    "same-column": Case(
        14, 3, 10, "A 1 is written to one row while a 1 is read from another.",
        [(0, 2, 0, "write a 1 to row 1"), (0, 3, 1, "read a 1 from row 0")],
        [
            CLOCK, Signal("WWL1", "xi32.wwl<1>", "w"), WBLN, Signal("written bit", "xi32.i0|i4|q", "q"),
            RWL._replace(label="RWL0"), BIT._replace(label="read bit"), *READ,
        ],
    ),
    "same-address": Case(
        17, 5, 10, "A 0 is written over a 1 while the same cell is read, and then it is read again.",
        [(0, 2, 0, "write a 0"), (0, 2, 1, "read"), (2, 3, 1, "read again")],
        [CLOCK, WWL, WBL, BIT, RWL, *READ],
    ),
}

# The blocks on the map that work in each step
WRITE_ROW, READ_ROW = "row_decoder_write", "row_decoder_read"
WRITE_COLUMN, READ_COLUMN = "full_write_col_decoder_power", "full_read_col_decoder"
FLIP_FLOP, SENSE_AMP = "dflipflop", "sense_amp"
WRITE = f"{WRITE_ROW} {WRITE_COLUMN}"
WRITE_THEN_READ = [WRITE_COLUMN, f"{WRITE_ROW} access", READ_ROW, f"access {READ_COLUMN}", FLIP_FLOP]
WRITE_THEN_READ_FINAL = [WRITE, f"{WRITE} access", READ_ROW, f"{READ_ROW} access {READ_COLUMN}", SENSE_AMP]
BOTH = [f"{WRITE_COLUMN} {READ_ROW}", f"{WRITE_ROW} access {READ_COLUMN}"]
BOTH_FINAL = [f"{WRITE} {READ_ROW}", f"{WRITE} {READ_ROW} access {READ_COLUMN}", SENSE_AMP]
BLOCKS = {
    "original": {
        "write-read": WRITE_THEN_READ,
        "overwrite": WRITE_THEN_READ,
        "other-word": [WRITE_COLUMN, f"{WRITE_ROW} access"] * 2,
        "same-column": [*BOTH, FLIP_FLOP],
        "same-address": [*BOTH, f"{FLIP_FLOP} {READ_ROW}", f"access {READ_COLUMN}", FLIP_FLOP],
    },
    "final": {
        "write-read": WRITE_THEN_READ_FINAL,
        "overwrite": WRITE_THEN_READ_FINAL,
        "other-word": [WRITE, f"{WRITE_ROW} access", WRITE_COLUMN, f"{WRITE_COLUMN} access"],
        "same-column": BOTH_FINAL,
        "same-address": [*BOTH_FINAL, f"access {READ_COLUMN}", SENSE_AMP],
    },
}


@functools.lru_cache(maxsize=1)
def load_waveforms(folder: Path) -> dict[str, dict[str, list[float]]]:
    return json.loads((folder / "waveforms.json").read_text(encoding="utf-8"))


def value_at(times: list[float], values: list[float], time: float) -> float:
    i = min(max(bisect_left(times, time), 1), len(times) - 1)
    part = (time - times[i - 1]) / (times[i] - times[i - 1] or 1)
    return values[i - 1] + part * (values[i] - values[i - 1])


def crossings(times: list[float], values: list[float]) -> list[tuple[float, bool]]:
    """When a signal passes half of the supply voltage in ps, and whether it is rising."""
    half = VDD / 2
    return [
        ((t0 + (half - v0) / (v1 - v0) * (t1 - t0)) * 1e12, v1 > v0)
        for (t0, v0), (t1, v1) in itertools.pairwise(zip(times, values, strict=True))
        if (v0 < half) != (v1 < half)
    ]


def step_edges(waves: dict[str, list[float]], case: Case) -> tuple[float, list[float]]:
    """When the case starts, and when its steps start and end from then, in ps"""
    clock = crossings(waves["time"], waves["clk"])
    first = [i for i, (_, rising) in enumerate(clock) if rising][case.cycle]
    start = clock[first][0]
    return start, [time - start for time, _ in clock[first : first + case.steps + 1]]


def simplify(points: Points, error: float) -> Points:
    """Without the points that are this close to a line between the others (Ramer-Douglas-Peucker)"""
    if len(points) < 3:
        return points
    (x0, y0), (x1, y1) = points[0], points[-1]
    length = ((x1 - x0) ** 2 + (y1 - y0) ** 2) ** 0.5
    away = [abs((x1 - x0) * (y0 - y) - (x0 - x) * (y1 - y0)) / length for x, y in points[1:-1]]
    if max(away) < error:
        return [points[0], points[-1]]
    middle = away.index(max(away)) + 1
    return simplify(points[: middle + 1], error)[:-1] + simplify(points[middle:], error)


def render(case: str, inputs: dict[str, Path], layout: str = "original") -> str:
    """The redesign has layout="final"."""
    if "sram" not in inputs:
        raise ValueError("SRAM timing figures require the 'sram' input directory")
    waves = load_waveforms(inputs["sram"])[layout]
    spec, blocks = CASES[case], BLOCKS[layout][case]
    start, edges = step_edges(waves, spec)
    low, high = -BEFORE, edges[-1] + spec.after

    def x(time: float) -> float:
        return LEFT + (time - low) / (high - low) * (RIGHT - LEFT)

    top = 18 + 16 * max(row for _, _, row, _ in spec.titles)
    bottom = top + 46 + ROW * (len(spec.signals) - 1) + 7
    out = [
        f'<svg class="fig timing" viewBox="0 0 480 {bottom + 34}" role="img" '
        f'aria-label="Simulated waveforms. {spec.about} The steps are listed below.">'
    ]
    for first, steps, row, text in spec.titles:
        middle = x((edges[first] + edges[first + steps]) / 2)
        out.append(f'<text x="{middle:.1f}" y="{12 + 16 * row}" class="strong" text-anchor="middle">{text}</text>')
    for i, (begin, end) in enumerate(itertools.pairwise(edges)):
        lit = " on" if i == 0 and case == "write-read" else ""
        out.append(
            f'<g class="stage-band{lit}" data-blocks="{blocks[i]}">'
            f'<rect x="{x(begin):.1f}" y="{top}" width="{x(end) - x(begin):.1f}" height="{bottom - top}"/>'
            f'<text x="{x((begin + end) / 2):.1f}" y="{top + 14}" text-anchor="middle">{i + 1}</text></g>'
        )
    times = [low + STEP * i for i in range(int((high - low) / STEP) + 1)]
    for i, (label, name, kind) in enumerate(spec.signals):
        y = top + 46 + ROW * i
        points = [(x(t), y - value_at(waves["time"], waves[name], (start + t) * 1e-12) / VDD * HEIGHT) for t in times]
        path = "L".join(f"{px:.1f} {py:.1f}" for px, py in simplify(points, 0.2))
        out.append(
            f'<path d="M{LEFT} {y}H{RIGHT}" class="grid"/><text x="80" y="{y - 7}" text-anchor="end">{label}</text>'
            f'<path d="M{path}" class="trace-{kind}"/>'
        )
    for time in range(0, int(high) + 1, 25 if high - low < 140 else 50):
        out.append(f'<text x="{x(time):.1f}" y="{bottom + 14}" class="muted" text-anchor="middle">{time}</text>')
    out.append(f'<text x="{(LEFT + RIGHT) / 2}" y="{bottom + 29}" class="muted" text-anchor="middle">ps</text></svg>')
    return "\n".join(out)


def print_delays(folder: Path) -> None:
    for layout, waves in load_waveforms(folder).items():
        for name, case in CASES.items():
            start, edges = step_edges(waves, case)
            print(f"\n{layout} {name}: steps at", *(f"{edge:.1f}" for edge in edges))
            for label, signal, _ in case.signals[1:]:
                changes = []
                for time, rising in crossings(waves["time"], waves[signal]):
                    at = time - start
                    if -BEFORE < at < edges[-1] + case.after:
                        step = sum(edge <= at for edge in edges)
                        since = at - (edges[step - 1] if step else 0)
                        changes.append(f"{'rises' if rising else 'falls'} at {at:.1f} (step {step}, {since:+.1f})")
                print(f"  {label:12}", ", ".join(changes))


if __name__ == "__main__":
    print_delays(Path(sys.argv[1]))
