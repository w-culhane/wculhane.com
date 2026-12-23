#!/usr/bin/env python3
"""Simulate the RTL accelerator to get the data behind the CNN page's figures. The build runs this.

usage: python3 simulate.py <srcs of the RTL project> <photo> <output directory>

It runs the RTL on the photo with the horizontal edge kernel and writes:
  timing.csv       which blocks are busy in each cycle
  cnn-steps.json   the steps of the figures that can be played
"""

import csv
import itertools
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SIZE = 1024
KERNEL = [-1] * 4 + [0] * 4 + [1] * 4 + [0] * 4
ROW, COLUMN = 82, 292  # output pixel that the figures follow
GROUP = 2 * COLUMN // 8  # group of eight input columns that it starts in


def simulate(srcs: Path, image: bytes, work: Path) -> tuple[list[dict], list[int]]:
    for source in (srcs / "rtl/dut.sv", srcs / "tb/sram1r1w.sv", HERE / "tb.sv"):
        shutil.copy(source, work)
    # The kernel comes before the image. Pixels are signed.
    memory = [w & 255 for w in KERNEL] + [(p - 128) & 255 for p in image]
    (work / "mem.hex").write_text("\n".join(f"{b:02x}" for b in memory) + "\n")
    flags = ["--binary", "--timing", "-Wno-fatal", "-Wno-lint", "-O3", "-j", "4", "--top-module", "tb", "-o", "tb"]
    build = subprocess.run(
        ["verilator", *flags, "tb.sv", "dut.sv", "sram1r1w.sv"], cwd=work, capture_output=True, text=True
    )
    if build.returncode:
        sys.exit(build.stderr)
    subprocess.run(["./obj_dir/tb"], cwd=work, check=True, capture_output=True)

    def parse(value: str) -> int | list[int]:
        return [int(v) for v in value.split(",")[:-1]] if "," in value else int(value)

    lines = (work / "trace.txt").read_text().splitlines()
    trace = [{k: parse(v) for k, v in (field.split("=") for field in line.split())} for line in lines]
    return trace, [int(v) for v in (work / "out.txt").read_text().split()]


def timing(trace: list[dict]) -> list[list[int]]:
    """64 cycles from the first pixel of a row, where a DRAM write starts at cycle 18."""
    first = next(
        i for i, t in enumerate(trace)
        if t["read_align"] == 11 and trace[i + 18]["write_state"] and not trace[i + 17]["write_state"]
    )
    signals = ("dram_valid", "sram_valid", "sram_write", "convolve", "pool_done", "write_state")
    return [[c, *(int(bool(t[s])) for s in signals)] for c, t in enumerate(trace[first : first + 64])]


def column_of(t: dict) -> int:
    """Image column that is arriving. The group is counted one cycle late."""
    return 8 * (t["group"] + t["copy"]) + t["column"]


def buffers(trace: list[dict], first: int, image: bytes) -> dict:
    """Which group of eight columns is in every register of the three buffers.

    The registers only hold pixels, so this repeats the updates of the buffer manager with
    the column of each pixel, and checks the pixels against the image.
    """
    loading, waiting, working = ([[None] * 8 for _ in range(5)] for _ in range(3))
    cells, rows = [], []
    for i in range(first + 65):
        t = trace[i]
        if i >= first:
            for name, buffer in (("loading", loading), ("waiting", waiting), ("working", working)):
                for r in range(5):
                    for c, column in enumerate(buffer[r]):
                        if column is not None and image[(2 * ROW + r) * SIZE + column] - 128 != t[name][8 * r + c]:
                            sys.exit(f"cycle {i - first}: wrong pixel in the {name} buffer")
            columns = [column for buffer in (loading, waiting, working) for r in buffer for column in r]
            # 0 is empty, and 1 to 3 are the colors of the groups.
            cells.append("".join("0" if c is None else str(1 + (c // 8 - GROUP) % 3) for c in columns))
            rows.append(t["conv_row"] if t["convolve"] else -1)
        full = [r[:] for r in loading]
        column = column_of(t)
        if t["dram_valid"]:
            loading[t["row"] + 3][t["column"]] = column
        if t["sram_valid"]:
            for r in range(3):
                loading[r][t["column"]] = column
        if t["shift"]:
            working = [a[4:] + b[:4] for a, b in zip(working, waiting, strict=True)]
            waiting = [r[4:] + [None] * 4 for r in waiting]
        if t["copy"]:
            waiting = full
    # Cycles where the note below the figure changes
    return {"cells": cells, "rows": rows, "notes": [0, 8, 16, 21, 33, 37, 44, 50]}


def convolver(trace: list[dict], first: int) -> list[dict]:
    """Registers of convolver 0 from the first row reaching the multipliers to the result."""
    steps = []
    for d in range(3, 10):  # cycles since it started
        t = trace[first + 33 + d]
        values = [*t["pixels"], *t["multiplicands"], *t["weights"], *t["products"], t["total"], t["results"][0]]
        # Kernel row in each pair of registers, or -1 if they belong to a different pixel
        rows = [d - k if 0 <= d - k < 4 else -1 for k in (2, 3, 4, 5)] + [1 if d == 9 else -1]
        steps.append({"v": values, "r": rows})
    return steps


def writer(trace: list[dict], output: list[int]) -> dict:
    """The DRAM writer's circular buffer, only for cycles where something changes."""
    states = []
    for before, t in itertools.pairwise(trace):
        read = t["write_address"] - ROW * 512
        sending = before["write_state"] and before["write_align"] > 5
        left = 14 - before["write_align"] if sending else 8 if t["write_state"] and t["write_align"] else 0
        if t["write_state"] and t["write_align"]:
            read += 8
        states.append([read + t["write_size"], read, left, int(sending)])
    start = COLUMN // 8 * 8  # first of the eight pixels that are written together
    first = next(i for i, s in enumerate(states) if s[:3] == [start + 4, start, 0])
    steps = []
    for i in range(first, first + 33):
        if not steps or states[i] != steps[-1][:4]:
            steps.append([*states[i], int(states[i][0] != states[i - 1][0]), i - first + 1])
    return {"values": output[ROW * 512 + start - 8 : ROW * 512 + start + 16], "steps": steps}


def magick(*args: str, data: bytes | None = None) -> bytes:
    return subprocess.run(["magick", *args], input=data, check=True, capture_output=True).stdout


def main() -> None:
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    srcs, photo, output_dir = Path(sys.argv[1]), sys.argv[2], Path(sys.argv[3])
    image = magick(photo, "-colorspace", "Gray", "-depth", "8", "gray:-")
    with tempfile.TemporaryDirectory() as work:
        trace, output = simulate(srcs, image, Path(work))

    # The figures start when the first pixel of the group arrives from DRAM, column 7 first.
    first = next(i for i, t in enumerate(trace) if t["dram_valid"] and column_of(t) == 8 * GROUP + 7)
    steps = {
        "rtl": buffers(trace, first, image),
        "conv": convolver(trace, first),
        "writer": writer(trace, output),
    }
    output_dir.mkdir(parents=True, exist_ok=True)
    (output_dir / "cnn-steps.json").write_text(json.dumps(steps, separators=(",", ":")))
    with (output_dir / "timing.csv").open("w", newline="") as file:
        table = csv.writer(file, lineterminator="\n")
        table.writerow(["cycle", "DRAM read", "SRAM read", "SRAM write", "convolve", "pool", "DRAM write"])
        table.writerows(timing(trace))


if __name__ == "__main__":
    main()
