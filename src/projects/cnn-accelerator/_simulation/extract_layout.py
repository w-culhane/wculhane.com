"""Turn the placed designs into the data for the site's layout figure.

    python3 extract_layout.py <directory with rtl.def.gz, hls.def.gz, and nangate/>

The site build runs this and the other extract_*.py scripts on the layouts from Innovus. They write
to the directory that $LAYOUTS has. This one writes rtl/layout.json and hls/layout.json. Each has the
area in µm² of each part of the design, and SVG paths of its logic, of its registers, and of all
of its cells with the gaps between them. extract_gates.py makes the data for what is inside of the parts.
"""

import collections
import gzip
import itertools
import json
import os
import re
import sys
from pathlib import Path


def output_dir() -> Path:
    return Path(os.environ["LAYOUTS"])


SCALE = 10  # units per µm in the paths
WIDEST = 200  # units across the largest gap that is filled
# µm, of the empty block in the HLS version. It is the size of four of OpenROAD's fakeram45_32x64 side by side.
RAM = 147.44, 62.0

KERNELS, CONTROL, CLOCK = "kernels", "control", "clock"
CLOCK_PINS = ("CK", "RN", "SN")
# Synthesis puts everything in one module, so registers are sorted by name. CONTROL has the kernels
# at first, and sort_all splits those up.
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
# The stages of a convolver in the RTL, in the order that data goes through them.
STAGES = ["pixels", "multiplier", "product", "adder", "total", "relu", "result", "control"]
CONVOLVER_REGISTERS = [
    (r"in_data_r_reg_(\d)__(\d+)_", "pixels", "pixels"),
    (r"multiplicands_reg_(\d)__0__(\d+)_", "pixels", "pixels"),
    (r"products_reg_(\d)__(\d+)_", "product", "multiplier"),
    (r"conv_acc_reg()_(\d+)_", "total", "adder"),
    (r"conv_result_reg()_(\d+)_", "result", "relu"),
]
# The HLS version's control. Catapult named some of these itself, so those go by what they are connected
# to in the netlist. The first two of them reach as much as the other states do, and are probably the two
# states that have no registers with their names.
HLS_CONTROL = [
    ("states", r"operator_4_false_3_|while_else_3_else_else_1_else_else_else_if_|st_\w+_sva|flush|pend|last_test"),
    ("pipeline-tags", r"pj|col8|pair_|split_|v\w+_sva|z[cr]\w*_s|while_stage_|while_for_1_lor|while_if_1_if_unequal|while_and_(231|331)_"),
    ("ports-and-ram", r"\w+_cnsi_i|reg_img|while_and_162_|while_asn|while_else_3_asn|while_else_3_if_if_slc|while_else_3_else_(asn|lor|and)_"),
    ("counters", r"image_|kernel_|drain_|band_|compute_|fl_|nleft|operator_8_|(k|pi|iw|kw|dw|bs|cs)_|r[ab]_|while_else_3_else_else_1_|while_or_147_|while_while_nor_4_"),
]
SHARED = "shared"  # the block for logic that several others in a part use
# What is in each of the other parts, as (block, pattern, unit, registers in a unit). The unit is which
# of several copies a register is in, from its name, or the last number if that isn't in the name. The last block has whatever is left, and logic
# that doesn't belong to only one of the others. The names of the blocks on the site are in cnn-layout-text.js.
BLOCKS = {
    "rtl": {
        "image rows": [
            ("load-buffer", r"buffer_manager_u_load_buffer_reg_(\d)_", "row", 1),
            ("load-buffer", r"buffer_manager_u_dram_data_r_", "row", -1),
            ("waiting-buffer", r"buffer_manager_u_intermediate_buffer_reg_(\d)_", "row", 1),
            ("working-buffer", r"buffer_manager_u_working_buffer_reg_(\d)_", "row", 1),
            ("convolver-inputs", r"buffer_manager_u_conv_data_", "", 1),
            ("sram", r"sram_driver_u_|buffer_manager_u_sram_", "", 1),
            ("row-control", r"buffer_manager_u|sram_driver_u", "", 1),
            (SHARED, "", "", 1),
        ],
        "output": [
            ("pixel-buffer", r"dram_o_driver_u_out_buffer_reg_(\d+)_", "pixel", 1),
            ("snapshot", r"dram_o_driver_u_output_snapshot_reg_(\d+)_", "pixel", 1),
            ("dram-writer", "", "", 1),
        ],
        CONTROL: [
            ("kernel", r"dram_i_driver_u_kernel_reg_(\d)_", "row", 1),
            ("kernel-copy", r"gen_convolver_\d__convolver_u_kernel_r_reg_(\d)_", "row", 1),
            ("dram-reader", "dram_i_driver_u_", "", 1),
            (SHARED, "", "", 1),
        ],
        "ReLU and pool": [("pool-1", r"pool_u0", "", 1), ("pool-2", r"pool_u1", "", 1), (SHARED, "", "", 1)],  # and the ReLUs, from sort_all
    },
    "hls": {
        "convolvers": [
            (None, r"pp[hl]_1_\d+_(\d+)_sva", "multiplier", 12),
            (None, r"prod_1_\d+_(\d+)_sva", "combine", 16),
            (None, r"prod2_1_\d+_(\d+)_sva", "sum2", 17),
            (None, r"partial_(\d+)_sva", "sum4", 1),
            (None, r"pair_sum_(\d+)_sva", "sum8", 1),
            (None, r"acc2_(\d+)_sva", "sum16", 1),
            (SHARED, "", "", 1),
        ],
        "image rows": [
            ("row-reg-1", r"rowbuf_sva", "", 1),
            ("row-reg-2", r"rowbuf2_sva", "", 1),
            ("band", r"band_(\d)_sva", "row", 1),
            ("incoming-row", r"row_\d", "", 1),
            (SHARED, "", "", 1),
        ],
        "output": [
            ("output-buffer", r"outbuf_1_(?:\d+_)?(\d+)_sva", "word", 64),
            ("next-word", r"ow_", "", 1),
            ("finished-word", r"while_while_and_", "", 1),
            ("clipping", "", "", 1),
        ],
        CONTROL: [
            ("stored-kernels", r"kw_(\d+)_sva", "kernel", 2),
            ("current-kernel", r".*slc_kk", "", 1),
            *((block, pattern, "", 1) for block, pattern in HLS_CONTROL),
            (SHARED, "", "", 1),
        ],
        "ReLU and pool": [
            ("relus", r"while_for_a_qr_1_", "relu", 0),
            ("relus", r"while_for_qr_2_|relu_zero_1_", "relu", 1),
            ("relus", r"while_for_qr_3_|relu_zero_2_", "relu", 2),
            ("relus", r"while_for_qr_lpi_", "relu", 3),
            ("average", r"pool|avg|while_ac_int|while_slc|operator", "", 1),
            (SHARED, "", "", 1),
        ],
    },
}
OUTPUT_PINS = "output-pins"  # the block in CONTROL for the gates that only drive those
UNITS_IN_CONVOLVER = {"multiplier": 16, "combine": 16, "sum2": 8, "sum4": 4, "sum8": 2, "sum16": 1}
KERNEL = "kernel-row"  # Synthesis merged the kernel registers of all eight, so they aren't in any one.
# The parts that sort_all moves some of the blocks to, so that both versions have the same parts
MOVES = {
    "rtl": {
        (CONTROL, "kernel"): KERNELS,
        (CONTROL, "kernel-copy"): KERNELS,
        ("convolvers", KERNEL): KERNELS,
        ("image rows", "row-control"): CONTROL,
        ("output", "dram-writer"): CONTROL,
    },
    "hls": {
        (CONTROL, "stored-kernels"): KERNELS,
        (CONTROL, "current-kernel"): KERNELS,
    },
}
PARTS = ["convolvers", "image rows", "output", KERNELS, CONTROL, "ReLU and pool", CLOCK]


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


def connect(cells, nets):
    """Return is_register(cell) and [(driver, [(cell, pin)])] of each net."""
    kinds = {name: cell[0] for name, cell in cells.items()}

    def is_register(name):
        return kinds[name].startswith("DFF")

    def is_output(name, pin):
        adder = kinds[name].startswith(("FA", "HA"))
        return pin in ("Z", "ZN", "Q", "QN", "CO") or (pin == "S" and adder) or pin.startswith("data_out")

    connections = []
    for net in nets:
        pins = [(name, pin) for name, pin in net if name in kinds]
        driver = next((name for name, pin in pins if is_output(name, pin)), None)
        connections.append((driver, [(name, pin) for name, pin in pins if not is_output(name, pin)]))
    return is_register, connections


def trace(cells, nets, label):
    """Return share(cell), which splits a cell between the labels of the registers that it feeds."""
    is_register, connections = connect(cells, nets)
    loads = collections.defaultdict(list)
    for driver, sinks in connections:
        if driver:
            loads[driver] += sinks
    shares = {}

    def share(root):
        """How much of the logic after this cell is in each part, up to the next registers."""
        if root in shares:
            return shares[root]
        stack = [(root, False)]
        while stack:
            name, ready = stack.pop()
            if ready:
                total = collections.Counter()
                for load, pin in loads[name]:
                    if is_register(load):
                        parts = {CLOCK if pin in CLOCK_PINS else label(load): 1}
                    elif "ram_sync" in cells[load][0]:
                        parts = {CLOCK if "clk" in pin or "rst" in pin else "image rows": 1}
                    else:
                        parts = shares[load]
                    total.update(parts)
                whole = sum(total.values()) or 1
                shares[name] = collections.Counter({part: n / whole for part, n in total.items()})
                continue
            if name in shares:
                continue
            # Pre-seed as empty counter so any combinational cycle matches the recursive behavior.
            shares[name] = collections.Counter()
            stack.append((name, True))
            for load, _ in loads[name]:
                if not is_register(load) and "ram_sync" not in cells[load][0] and load not in shares:
                    stack.append((load, False))
        return shares[root]

    return is_register, share


def sort_cells(version, cells, nets):
    """Registers are sorted by name, and logic goes with the registers that it feeds."""

    def register_part(name):
        family = re.sub(r"\d+", "N", re.sub(r"_reg.*", "", name.split("/")[-1]))
        return next((part for part, names in REGISTERS[version].items() if re.match(names, family)), CONTROL)

    is_register, share = trace(cells, nets, register_part)

    def part(name):
        if is_register(name):
            return register_part(name)
        if name.split("/")[-1].startswith("CTS_"):
            return CLOCK
        best = share(name).most_common(1)
        # Logic that is shared between parts is what controls them.
        return best[0][0] if best and best[0][1] >= 0.6 else CONTROL

    return {name: part(name) for name in cells}


def sort_convolvers(cells, nets, parts):
    """Return {cell: (convolver, stage, lane, bit)} for the RTL's convolvers. Logic has no bit, and
    only what there are four of has a lane. The convolver is KERNEL or SHARED for what isn't in one."""

    def register(name):
        found = re.match(r"gen_convolver_(\d)__convolver_u_(.*)", name)
        if not found:
            return None
        convolver, rest = f"convolver-{found[1]}", found[2]
        if rest.startswith("multiplicands") and "__1__" in rest:
            return KERNEL, "", -1, -1, ""
        for pattern, stage, logic in CONVOLVER_REGISTERS:
            if match := re.fullmatch(pattern, rest):
                return convolver, stage, int(match[1] or -1), int(match[2]), logic
        return convolver, "control", -1, -1, "control"

    # Logic goes with the stage before the registers that it feeds.
    def label(name):
        found = register(name)
        return found and (found[0], found[4], found[2])

    is_register, share = trace(cells, nets, label)
    result = {}
    for name, part in parts.items():
        if part != "convolvers":
            continue
        if is_register(name):
            result[name] = register(name)[:4]
            continue
        owners, stages = collections.Counter(), collections.Counter()
        for key, amount in share(name).items():
            if isinstance(key, tuple):
                owners[key[0]] += amount
                stages[key] += amount
        owner, amount = owners.most_common(1)[0]
        if amount < 0.6:
            result[name] = SHARED, "", -1, -1
        elif owner == KERNEL:
            result[name] = KERNEL, "", -1, -1
        else:
            stage, lane = next(key[1:] for key, _ in stages.most_common() if key[0] == owner)
            result[name] = owner, stage, lane, -1
    return result


def sort_blocks(version, cells, nets, parts):
    """Return {cell: (block, stage, lane)} for the parts in BLOCKS. Logic goes with the registers that it feeds."""

    def register(name):
        for block, pattern, stage, size in BLOCKS[version].get(parts[name], []):
            if match := re.match(pattern, name.split("/")[-1]):
                lane = -1
                if stage:
                    lane = int(match[1]) // size if match.re.groups else size
                if block is None:
                    count = UNITS_IN_CONVOLVER[stage]
                    return f"convolver-{lane // count}", stage, lane % count if count > 1 else -1
                return block, stage, lane
        return None

    is_register, share = trace(cells, nets, lambda name: (parts[name], register(name)))
    result = {}
    for name, part in parts.items():
        if part not in BLOCKS[version]:
            continue
        if is_register(name):
            result[name] = register(name)
            continue
        if part == CONTROL and not share(name):
            result[name] = OUTPUT_PINS, "", -1
            continue
        blocks, units = collections.Counter(), collections.Counter()
        for key, amount in share(name).items():
            if isinstance(key, tuple) and key[0] == part:
                blocks[key[1][0]] += amount
                units[key[1]] += amount
        whole = sum(blocks.values())
        last = BLOCKS[version][part][-1][0]
        block, amount = blocks.most_common(1)[0] if blocks else (last, 0)
        if amount < 0.6 * whole or not whole:
            result[name] = last, "", -1
            continue
        # The adders for the HLS version's products also feed the next adders in the same cycle.
        products = [unit for unit in units if unit[:2] == (block, "combine")]
        if len(products) == 1:
            result[name] = products[0]
            continue
        stages = collections.Counter()
        for unit, some in units.items():
            if unit[0] == block:
                stages[unit[1]] += some
        stage = stages.most_common(1)[0][0]
        lane, some = next((unit[2], some) for unit, some in units.most_common() if unit[:2] == (block, stage))
        # Logic for several copies isn't in any one of them.
        result[name] = block, stage, lane if some >= 0.6 * stages[stage] else -1
    return result


def sort_all(version, cells, nets):
    """Return {cell: part} and {cell: (block, stage, lane, bit)}."""
    parts = sort_cells(version, cells, nets)
    places = {name: (*place, -1) for name, place in sort_blocks(version, cells, nets, parts).items()}
    if version == "rtl":
        for name, place in sort_convolvers(cells, nets, parts).items():
            convolver, stage, _, _ = place
            copy = int(convolver.removeprefix("convolver-")) if stage else -1
            # These are in the convolvers in the source, but the HLS version doesn't have them there.
            if stage == "relu":
                parts[name], place = "ReLU and pool", ("relus", "relu", copy, -1)
            elif stage == "control":
                parts[name], place = CONTROL, ("convolver-control", "convolver", copy, -1)
            places[name] = place
    for name, (block, *_) in places.items():
        parts[name] = MOVES[version].get((parts[name], block), parts[name])
    return parts, places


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


def read_lef(source):
    """The sizes, pins, and vias of the standard cells"""
    return next((source / "nangate/lef").glob("*.lef")).read_text()


def export(version, source):
    lef = read_lef(source)
    sizes = {kind: (float(w), float(h)) for kind, w, h in re.findall(r"\nMACRO (\S+)\n.*?\n\s*SIZE\s+(\S+)\s+BY\s+(\S+)", lef, re.S)}
    sizes["ram_sync_single_be"] = RAM
    (width, height), cells, nets = read_def(source / f"{version}.def.gz")
    cells = {name: cell for name, cell in cells.items() if not cell[0].startswith("FILL")}
    parts, _ = sort_all(version, cells, nets)

    logic, registers = collections.defaultdict(list), collections.defaultdict(list)
    area, count = collections.Counter(), collections.Counter()
    ram = None
    for name, (kind, x, y, orientation) in cells.items():
        w, h = sizes[kind]
        if "ram_sync" in kind:
            ram = [round(n * SCALE) for n in (x, max(0, height - y - h), min(width, x + w), height - y)]
            continue
        if orientation[-1] in "WE":
            w, h = h, w
        box = [round(n * SCALE) for n in (x, height - y - h, x + w, height - y)]
        (registers if kind.startswith("DFF") else logic)[parts[name]].append(box)
        area[parts[name]] += w * h
        count[parts[name]] += 1

    print(f"{version}: {sum(count.values())} cells, {sum(area.values()):,.0f} µm², die {width:.1f} × {height:.1f} µm")
    for part in PARTS:
        print(f"  {part:22}{count[part]:7}{area[part]:10,.0f} µm²{area[part] / sum(area.values()):7.1%}")
    filled = fill_gaps({part: logic[part] + registers[part] for part in PARTS})
    layout = {
        "w": round(width * SCALE),
        "h": round(height * SCALE),
        "parts": [
            {
                "name": part,
                "area": round(area[part]),
                "cells": count[part],
                "region": path_data(filled[part]),
                "logic": path_data(logic[part]),
                "registers": path_data(registers[part]),
            }
            for part in PARTS
        ],
    }
    if ram:
        layout["ram"] = ram  # an empty block
    out_dir = output_dir()
    (out_dir / version).mkdir(parents=True, exist_ok=True)
    (out_dir / version / "layout.json").write_text(json.dumps(layout, separators=(",", ":"), ensure_ascii=False))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    for name in ("rtl", "hls"):
        export(name, Path(sys.argv[1]))
