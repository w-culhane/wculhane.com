"""Find what each state of the state machines controls, for the diagrams beside the site's layouts.

    python3 extract_states.py <directory with rtl.def.gz and hls.def.gz>

The site build doesn't run this, for the same reasons as extract_layout.py. Run it after
extract_gates.py, since it writes the positions of cells in gates.bin to _figures/states.json.

It simulates one clock cycle from many random values of the registers and inputs. Each is repeated
in every state of a machine, and what comes out differently depends on the state. That is:

- registers whose next value differs from the idle state, or from all of the other states in the
  HLS version, which doesn't have one where nothing happens
- the gates between the state and those registers that also differ

In half of the cycles, each counter has one of the values that something compares it with, since
random ones would almost never match.
"""

import collections
import gzip
import hashlib
import json
import random
import re
import struct
import sys
from pathlib import Path

from extract_gates import cell_order, signal
from extract_layout import OUTPUT, read_def

WIDTH = 1 << 14  # cycles in each round, as the bits of a number
ALL = (1 << WIDTH) - 1
ROUNDS = 3  # the first one finds nearly everything
OUTPUTS = ("Z", "ZN", "Q", "QN", "CO")

READER = ["AWAIT_START", "READ_KERNEL", "READ_FIRST_ROW", "READ_MIDDLE_ROW", "READ_LAST_ROW", "CLEANUP"]
MANAGER = ["IDLE", "FIRST_ROW", "ACTIVE", "LAST_ROW", "WAIT_FOR_RESULT"]
# {part, block, and lane on the site: (register, its bits, states in order of their codes)}
RTL = {
    "control row-control": ("buffer_manager_u.state", 3, MANAGER),
    "control dram-reader": ("dram_i_driver_u.state", 3, READER),
    "control dram-writer": ("dram_o_driver_u.state", 1, ["IDLE", "ACTIVE"]),
    "image rows sram": ("buffer_manager_u.sram_writer_state", 0, ["SRAM_IDLE", "SRAM_ACTIVE"]),
    **{f"control convolver-control {i}": (f"gen_convolver[{i}].convolver_u.state", 2, ["IDLE", "RUN", "TRANSITION"]) for i in range(8)},
}
# These are on in their states, except that st_cnt is stored inverted. None are on in st_fl.
HLS = {
    **{f"st_{name}": f"st_{name}_sva" for name in ("cnt", "img", "ker", "band", "comp")},
    "st_drain": "z_out_cnsi_ivld",
}
# The values that the source compares each counter with: {register: values}
COUNTERS = {
    "rtl": {
        "dram_i_driver_u.alignment_count": [1, 2, 7, 8, 9, 13, 15, 17, 24, 25, 39],
        "dram_i_driver_u.address_count": [0, 8, 0x10, 0x408],
        "dram_i_driver_u.row_offset": [0, 0x1400, 0xFF400, 0xFFC00],
        "buffer_manager_u.load_offset_x": [0, 5, 6, 7],
        "buffer_manager_u.load_offset_y": [0, 1, 2, 3, 4],
        "buffer_manager_u.load_count": [0, 126, 127],
        "buffer_manager_u.load_row": [0, 508, 509, 510],
        "buffer_manager_u.conv_offset_y": [0, 3],
        "buffer_manager_u.conv_count": [0, 1, 254, 255],
        "buffer_manager_u.conv_row": [0, 509, 510],
        "buffer_manager_u.wait_timer": [0, 40],
        "dram_o_driver_u.alignment_count": [0, 1, 4, 12, 13],
        "dram_o_driver_u.row_block_count": [0, 62, 63, 126, 127],
    },
    "hls": {
        "image_word_sva": [0, 126, 127],
        "kernel_word_sva": [0, 14, 15],
        "band_step_sva": [0, 4, 5, 6],
        "compute_step_sva": [0, 13, 14],
        "fl_step_sva": [0, 11, 12],
        "drain_word_sva": [0, 28, 29],
        "pi_sva": [0, 13, 14],
        "k_sva": [0, 6, 7],
        "nleft_sva_3_0": [0, 1],
        "nleft_sva_7_4": [0],
    },
}


def fingerprint(version):
    """What gates.bin has, since positions of cells from a different one would be for the wrong cells.
    The site's tests compare it. It isn't of the compressed file, which can depend on the version of zlib."""
    return hashlib.sha256(gzip.decompress((OUTPUT / version / "gates.bin").read_bytes())).hexdigest()[:16]


def evaluate(kind, output, pins):
    """The output of a gate, from {pin: value} of its inputs."""
    kind = re.sub(r"_X\d+$", "", kind)
    if kind.startswith("LOGIC"):
        return ALL if kind.startswith("LOGIC1") else 0
    if kind in ("INV", "BUF", "CLKBUF"):
        return pins["A"] ^ (ALL if kind == "INV" else 0)
    if kind in ("XOR2", "XNOR2"):
        return pins["A"] ^ pins["B"] ^ (ALL if kind == "XNOR2" else 0)
    if kind == "MUX2":
        return (pins["B"] & pins["S"]) | (pins["A"] & ~pins["S"] & ALL)
    if kind in ("FA", "HA"):
        a, b, c = pins["A"], pins["B"], pins.get("CI", 0)
        return a ^ b ^ c if output == "S" else (a & b) | (c & (a ^ b))
    match = re.fullmatch(r"(AND|NAND|OR|NOR|AOI|OAI)(\d+)", kind)
    assert match, kind
    if match[1] in ("AOI", "OAI"):  # pins with the same letter are combined first
        sets = collections.defaultdict(list)
        for pin, value in pins.items():
            sets[pin[0]].append(value)
        assert sorted(map(len, sets.values())) == sorted(map(int, match[2])), (kind, [*pins])
        is_and = match[1] == "OAI"
        return combine([combine(values, not is_and) for values in sets.values()], is_and) ^ ALL
    assert len(pins) == int(match[2]), (kind, [*pins])
    return combine([*pins.values()], "AND" in match[1]) ^ (ALL if match[1][0] == "N" else 0)


def combine(values, is_and):
    result = values[0]
    for value in values[1:]:
        result = result & value if is_and else result | value
    return result


class Design:
    def __init__(self, version, folder):
        self.version = version
        _, cells, nets = read_def(folder / f"{version}.def.gz")
        self._cells = cells
        self._nets = nets
        order = cell_order(cells)
        self.kinds = {name: cells[name][0] for name in order}
        self.index = {name: i for i, name in enumerate(order)}
        self.registers = {signal(name): name for name in order if self.kinds[name].startswith("DFF")}
        data = gzip.decompress((OUTPUT / version / "gates.bin").read_bytes())
        header = json.loads(data[4 : 4 + struct.unpack("<I", data[:4])[0]])
        assert header["cells"] == len(order)
        assert header["signals"] == [signal(name) for name in order if self.kinds[name].startswith("DFF")]

        self.inputs = collections.defaultdict(dict)  # {cell: {pin: net}}
        self.driver = {}  # {net: (cell, pin)}
        self.ports = set()  # nets that go to a pin of the chip
        for net, pins in enumerate(nets):
            for name, pin in pins:
                if name == "PIN":
                    self.ports.add(net)
                elif name in self.kinds:
                    if pin in OUTPUTS or (pin == "S" and self.kinds[name].startswith(("FA", "HA"))):
                        self.driver[net] = name, pin
                    else:
                        self.inputs[name][pin] = net
        self.gates = self.sort()

    def is_register(self, cell):
        return self.kinds[cell].startswith("DFF")

    def sort(self):
        """The nets that gates drive, each after what it depends on."""
        done, ordered = set(), []
        for net in self.driver:
            stack = [(net, False)]
            while stack:
                net, is_ready = stack.pop()
                if is_ready:
                    ordered.append(net)
                elif net not in done:
                    done.add(net)
                    if net in self.driver and not self.is_register(self.driver[net][0]):
                        stack += [(net, True), *((other, False) for other in self.inputs[self.driver[net][0]].values())]
        return ordered

    def after(self, cells):
        """The nets that gates drive which depend on some registers, in order."""
        reached = {net for net, (cell, _) in self.driver.items() if cell in cells}
        found = []
        for net in self.gates:
            if any(other in reached for other in self.inputs[self.driver[net][0]].values()):
                reached.add(net)
                found.append(net)
        return found

    def drive(self, values, registers):
        for net, (cell, pin) in self.driver.items():
            if cell in registers:
                values[net] = registers[cell] ^ (ALL if pin == "QN" else 0)

    def settle(self, values, nets):
        for net in nets:
            cell, output = self.driver[net]
            values[net] = evaluate(self.kinds[cell], output, {pin: values[other] for pin, other in self.inputs[cell].items()})

    def start(self, rng, change=None):
        """Random values for everything, as {net: value}. change(registers) can set some of them."""
        values = {net: rng.getrandbits(WIDTH) for cell in self.inputs.values() for net in cell.values() if net not in self.driver}
        registers = {cell: rng.getrandbits(WIDTH) for cell in self.registers.values()}
        for name, choices in COUNTERS[self.version].items():
            chosen = [rng.choice(choices) if rng.random() < 0.5 else None for _ in range(WIDTH)]
            fixed = int("".join("0" if value is None else "1" for value in chosen), 2)
            bits = [(int(match[1]), cell) for signal_, cell in self.registers.items() if (match := re.fullmatch(re.escape(name) + r"\[(\d+)\]", signal_))]
            assert bits, name
            for bit, cell in bits:
                ones = int("".join("1" if value is not None and value >> bit & 1 else "0" for value in chosen), 2)
                registers[cell] = (registers[cell] & ~fixed) | ones
        if change:
            change(registers)
        self.drive(values, registers)
        self.settle(values, self.gates)
        return values


def machines_of(design):
    """{key: (whether the first state is idle, {state: {register: its value}})}"""
    if design.version == "hls":
        cells = {state: design.registers[name] for state, name in HLS.items()}
        return {"control states": (False, {state: {cell: (state == other) != (other == "st_cnt") for other, cell in cells.items()} for state in (*HLS, "st_fl")})}
    return {
        key: (True, {
            state: {design.registers[f"{name}[{bit}]" if bits else name]: bool(code >> bit & 1) for bit in range(max(bits, 1))}
            for code, state in enumerate(states)
        })
        for key, (name, bits, states) in RTL.items()
    }


def compare(design, key, has_idle, states, found, values):
    """Add the nets that depend on each state to found[key, state]."""
    own = {cell for registers in states.values() for cell in registers}
    after = design.after(own)
    direct = [net for net, (cell, _) in design.driver.items() if cell in own]
    results = {}
    for state, registers in states.items():
        now = dict(values)
        design.drive(now, {cell: ALL if value else 0 for cell, value in registers.items()})
        design.settle(now, after)
        results[state] = now
    idle = next(iter(states))
    for state in states:
        others = [idle] if has_idle and state != idle else [other for other in states if other != state]
        if has_idle and state == idle:
            # Nothing happens then, except that some say that they are ready.
            here = {net for net in [*after, *direct] if results[state][net] == ALL and all(results[other][net] == 0 for other in others)}
            here = {net for net in here if any(name.endswith(".ready") and design.inputs[cell].get("D") == net for name, cell in design.registers.items())}
        else:
            here = {net for net in [*after, *direct] if all(results[state][net] != results[other][net] for other in others)}
        found[key, state] |= here


def cells_of(design, nets, own):
    """The registers that the nets go to, and the gates on the way there."""
    ends = {net for cell in design.registers.values() if cell not in own and (net := design.inputs[cell].get("D")) in nets}
    ends |= nets & design.ports
    registers = {cell for cell in design.registers.values() if cell not in own and design.inputs[cell].get("D") in ends}
    kept = set()
    for net in reversed(design.gates):
        if net in nets and net in ends | kept:
            cell = design.driver[net][0]
            registers.add(cell)
            kept |= set(design.inputs[cell].values())
    return sorted(design.index[cell] for cell in registers)


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    data = {"gates": {version: fingerprint(version) for version in ("rtl", "hls")}}
    for version in ("rtl", "hls"):
        design = Design(version, Path(sys.argv[1]))
        machines = machines_of(design)
        rng, found = random.Random(1), collections.defaultdict(set)
        for _ in range(ROUNDS):
            before = sum(map(len, found.values()))
            values = design.start(rng)
            for key, (has_idle, states) in machines.items():
                compare(design, key, has_idle, states, found, values)
            print(f"{version}: {sum(map(len, found.values())) - before} new")
        data[version] = {}
        for key, (_, states) in machines.items():
            own = {cell for registers in states.values() for cell in registers}
            data[version][key] = {}
            for state in states:
                cells = cells_of(design, found[key, state], own)
                # As the differences between them, which are shorter
                data[version][key][state] = [cell - last for last, cell in zip([0, *cells], cells, strict=False)]
                cell_set = set(cells)
                flops = sum(design.is_register(name) for name, i in design.index.items() if i in cell_set)
                print(f"  {key} {state}: {flops} registers, {len(cells) - flops} gates")
    (OUTPUT / "states.json").write_text(json.dumps(data, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
