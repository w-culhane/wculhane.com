#!/usr/bin/env python3
"""Get the signals in the timing figures from HSPICE's waveforms. The build runs this.

usage: python3 waveforms.py <original .tr0.gz> <redesign .tr0.gz> <output .json>

Both files have the same sequence of reads and writes, each at its design's minimum clock period.
"""

import gzip
import json
import re
import sys
from pathlib import Path

CELL = "xi32."  # the SRAM in the test bench
SIGNALS = [
    "time", "clk", "wbl0", "wblb0", "rbl0", "dr0",
    *(CELL + name for name in ("wwl<0>", "wwl<1>", "rwl<0>", "rbln<0>", "i0|i0|q", "i0|i4|q")),
]


def read(path: Path) -> dict[str, list[float]]:
    """The values of each signal at every time. The header has fixed lines of 80 characters."""
    header, values = gzip.decompress(path.read_bytes()).decode().split("$&%#", 1)
    header = "".join(line.ljust(80)[:80] for line in header.split("\n"))
    names = [re.sub(r"^v\(", "", name.lower()).rstrip(")") for name in header[header.index("TIME") :].split()]
    numbers = [float(n) for n in re.findall(r"[-+]?\d?\.\d+E[-+]\d\d", values.split("\n", 1)[1])]
    rows = [numbers[i : i + len(names)] for i in range(0, len(numbers) - len(names) + 1, len(names))]
    rows = [row for row in rows if row[0] < 1e29]  # the last one only marks the end
    return {name: [row[names.index(name)] for row in rows] for name in SIGNALS}


if __name__ == "__main__":
    original, final, output = map(Path, sys.argv[1:])
    waveforms = {"original": read(original), "final": read(final)}
    output.write_text(json.dumps(waveforms, separators=(",", ":")) + "\n", encoding="utf-8")
