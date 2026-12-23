"""Turn the placed designs into the data for the site's layout figure.

    python3 extract_layout.py <directory with rtl.def.gz, hls.def.gz, and sizes-*.txt>

The site build doesn't run this, since its inputs are large and came from Innovus. It
writes rtl/layout.json and hls/layout.json in _figures. Each has the area in µm² of each part of
the design, one SVG path of its cells, and one that also has the gaps between them.
"""

import collections
import gzip
import itertools
import json
import re
import sys
from pathlib import Path

OUTPUT = Path(__file__).resolve().parents[1] / "_figures"
SCALE = 10  # units per µm in the paths
WIDEST = 200  # units across the largest gap that is filled

CONTROL, CLOCK = "kernels and control", "clock"
# Synthesis puts everything in one module, so registers are sorted by name.
REGISTERS = {
    "rtl": {
        CONTROL: r"dram_i_driver_u|.*_kernel_r",
        "convolvers": r"gen_convolver",
        "image rows": r"buffer_manager_u|sram_driver_u",
        "output": r"dram_o_driver_u",
        "ReLU and pool": r"pool_u",
    },
    "hls": {
        "image rows": r"rowbuf|band_N_sva|row_N",
        CONTROL: r"kw_|.*slc_kk",
        "convolvers": r"(pph|ppl|prod|partial|pair_sum|accN)_|prodN_",
        "ReLU and pool": r"while_for_(a_)?qr|relu_|pool_sum|poolN|while_slc_operator"
        r"|operator_N_(false_return|true)|while_ac_int_cctor|avg_",
        "output": r"outbuf|ow_|pixelN|while_while_and_N_itm",
    },
}
PARTS = ["convolvers", "image rows", "output", CONTROL, "ReLU and pool", CLOCK]


def read_def(path):
    """Return the die size in µm, {cell: (type, x, y, orientation)}, and [[(cell, pin)]]."""
    units, die, cells, nets = 2000, None, {}, []
    section, entry = None, ""
    with gzip.open(path, "rt") as file:
        for line in file:
            if line.startswith("UNITS"):
                units = int(line.split()[3])
            elif line.startswith("DIEAREA"):
                points = [int(n) for n in re.findall(r"-?\d+", line)]
                left, bottom = min(points[::2]), min(points[1::2])
                die = (max(points[::2]) - left) / units, (max(points[1::2]) - bottom) / units
            elif re.match(r"(COMPONENTS|NETS) \d", line):
                section = line.split()[0]
            elif line.startswith("END "):
                section = None
            elif section:
                entry += line
                if not line.rstrip().endswith(";"):
                    continue
                if section == "NETS":
                    connections = re.split(r"\n?\s*\+ ", entry, maxsplit=1)[0]
                    nets.append(re.findall(r"\( (\S+) (\S+) \)", connections))
                else:
                    match = re.match(
                        r"\s*- (\S+) (\S+).*?(?:PLACED|FIXED) \( (-?\d+) (-?\d+) \) (\S+)", entry, re.S
                    )
                    assert match, entry
                    name, kind, x, y, orientation = match.groups()
                    cells[name] = kind, (int(x) - left) / units, (int(y) - bottom) / units, orientation
                entry = ""
    return die, cells, nets


def sort_cells(version, cells, nets):
    """Registers are sorted by name, and logic goes with the registers that it feeds."""
    kinds = {name: cell[0] for name, cell in cells.items()}

    def is_register(name):
        return kinds[name].startswith("DFF")

    def is_output(name, pin):
        adder = kinds[name].startswith(("FA", "HA"))
        return pin in ("Z", "ZN", "Q", "QN", "CO") or (pin == "S" and adder) or pin.startswith("data_out")

    def register_part(name):
        family = re.sub(r"\d+", "N", re.sub(r"_reg.*", "", name.split("/")[-1]))
        return next((part for part, names in REGISTERS[version].items() if re.match(names, family)), CONTROL)

    loads = collections.defaultdict(list)
    for net in nets:
        pins = [(name, pin) for name, pin in net if name in kinds]
        driver = next((name for name, pin in pins if is_output(name, pin)), None)
        if driver:
            loads[driver] += [(name, pin) for name, pin in pins if not is_output(name, pin)]

    shares = {}

    def share(name):
        """How much of the logic after this cell is in each part, up to the next registers."""
        if name not in shares:
            total = collections.Counter()
            for load, pin in loads[name]:
                if is_register(load):
                    parts = {CLOCK if pin in ("CK", "RN", "SN") else register_part(load): 1}
                elif "ram_sync" in kinds[load]:
                    parts = {CLOCK if "clk" in pin or "rst" in pin else "image rows": 1}
                else:
                    parts = share(load)
                total.update(parts)
            whole = sum(total.values()) or 1
            shares[name] = collections.Counter({part: n / whole for part, n in total.items()})
        return shares[name]

    def part(name):
        if is_register(name):
            return register_part(name)
        if name.split("/")[-1].startswith("CTS_"):
            return CLOCK
        best = share(name).most_common(1)
        # Logic that is shared between parts is what controls them.
        return best[0][0] if best and best[0][1] >= 0.6 else CONTROL

    return {name: part(name) for name in cells}


def path_data(boxes):
    """Join the cells that touch in each row, and draw them with relative moves."""
    merged = []
    for left, top, right, bottom in sorted(boxes, key=lambda box: (box[1], box[0])):
        last = merged[-1] if merged else None
        if last and (last[1], last[3]) == (top, bottom) and left <= last[2]:
            last[2] = max(last[2], right)
        else:
            merged.append([left, top, right, bottom])
    data, x, y = "M0 0", 0, 0
    for left, top, right, bottom in merged:
        data += f"m{left - x} {top - y}h{right - left}v{bottom - top}h{left - right}z"
        x, y = left, top
    return data


def fill_gaps(boxes):
    """The cells of each part, with every gap in a row divided between the cells beside it.

    Clock cells are few and far between, so they count as gaps.
    """
    rows = collections.defaultdict(list)
    for part, some in boxes.items():
        if part != CLOCK:
            for left, top, right, bottom in some:
                rows[top, bottom].append([left, right, part])
    filled = collections.defaultdict(list)
    for (top, bottom), row in rows.items():
        row.sort()
        for one, two in itertools.pairwise(row):
            if 0 < two[0] - one[1] <= WIDEST:
                one[1] = two[0] = (one[1] + two[0]) // 2
        for left, right, part in row:
            filled[part].append([left, top, right, bottom])
    return filled


def export(version, source):
    sizes = {}
    for line in (source / f"sizes-{version}.txt").read_text().splitlines():
        kind, width, height = line.split()
        sizes[kind] = float(width), float(height)
    (width, height), cells, nets = read_def(source / f"{version}.def.gz")
    cells = {name: cell for name, cell in cells.items() if not cell[0].startswith("FILL")}
    parts = sort_cells(version, cells, nets)

    boxes, area, count = collections.defaultdict(list), collections.Counter(), collections.Counter()
    for name, (kind, x, y, orientation) in cells.items():
        if "ram_sync" in kind:
            continue
        w, h = sizes[kind]
        if orientation[-1] in "WE":
            w, h = h, w
        boxes[parts[name]].append([round(n * SCALE) for n in (x, height - y - h, x + w, height - y)])
        area[parts[name]] += w * h
        count[parts[name]] += 1

    print(f"{version}: {sum(count.values())} cells, {sum(area.values()):,.0f} µm², die {width:.1f} × {height:.1f} µm")
    for part in PARTS:
        print(f"  {part:22}{count[part]:7}{area[part]:10,.0f} µm²{area[part] / sum(area.values()):7.1%}")
    filled = fill_gaps(boxes)
    layout = {
        "w": round(width * SCALE),
        "h": round(height * SCALE),
        "parts": [
            {"name": part, "area": round(area[part]), "region": path_data(filled[part]), "d": path_data(boxes[part])}
            for part in PARTS
        ],
    }
    (OUTPUT / version / "layout.json").write_text(json.dumps(layout, separators=(",", ":"), ensure_ascii=False))


if __name__ == "__main__":
    sys.setrecursionlimit(200_000)
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    for name in ("rtl", "hls"):
        export(name, Path(sys.argv[1]))
