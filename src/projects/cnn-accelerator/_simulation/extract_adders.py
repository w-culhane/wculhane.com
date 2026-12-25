"""Find what each gate in the adders and multipliers does, for the diagrams beside the layouts.

    python3 extract_adders.py <directory with rtl.def.gz and hls.def.gz>

It runs after extract_gates.py, since it writes the positions of cells in gates.bin to adders.json.

Synthesis chose the gates of these, so their names don't say anything. This simulates many random
inputs, and compares what comes out of each gate with every signal that a carry tree has for the
same inputs. Gates only have a role if they match, except for these, which come from how they are
connected:

- hold: between a sum and its register, to choose the new sum or keep the old one
- gates that only go to ones with the same role, since many signals take a few gates
"""

import collections
import json
import multiprocessing
import random
import re
import sys
from pathlib import Path

from extract_layout import output_dir, sort_all
from extract_states import ALL, WIDTH, Design, fingerprint
from match_sums import ONES, Columns, booth, grid

ROLES = ["full adders", "half sums", "generate", "propagate", "carries", "sums", "hold", "registers", "other", "picks", "partial products"]
FULL, HALF, GENERATE, PROPAGATE, CARRY, SUM, HOLD, REGISTER, OTHER, PICK, PARTIAL = range(len(ROLES))
BITS = 22
PROCESSES = 10
RESULT = "gen_convolver[{}].convolver_u.conv_result"


def add(a, b, carry=0):
    total = []
    for x, y in zip(a, b, strict=True):
        total.append(x ^ y ^ carry)
        carry = (x & y) | (carry & (x ^ y))
    return total


def signals(a, b, bits, carry=0):
    """{value: (role, highest bit, lowest bit)} of everything in a carry tree that adds a and b."""
    found = {}

    def put(value, *role):
        if value not in (0, ALL):
            found.setdefault(value, role)
            found.setdefault(value ^ ALL, role)

    for i in range(bits):
        put(a[i] ^ b[i], HALF, i, i)
        put(a[i] & b[i], GENERATE, i, i)
        put(a[i] | b[i], PROPAGATE, i, i)
    for i, value in enumerate(add(a, b, carry)[:bits]):
        put(value, SUM, i, i)
    for i in range(bits):
        generate, either, half = a[i] & b[i], a[i] | b[i], a[i] ^ b[i]
        if not i:
            put(generate | (either & carry), CARRY, 0, 0)
        for j in range(i - 1, -1, -1):
            generate |= either & a[j] & b[j]
            either &= a[j] | b[j]
            half &= a[j] ^ b[j]
            put(generate | (either & carry if not j else 0), CARRY, i, j)
            put(generate, CARRY, i, j)
            put(either, CARRY, i, j)
            put(half, CARRY, i, j)
    return found


class Adders(Design):
    def __init__(self, version, folder):
        super().__init__(version, folder)
        parts, places = sort_all(version, self._cells, self._nets)
        self.lanes = collections.defaultdict(list)
        for cell, (block, stage, lane, _) in places.items():
            if cell in self.kinds and parts[cell] == "convolvers":
                self.lanes[block, stage, lane].append(cell)
            elif cell in self.kinds and parts[cell] == "ReLU and pool":
                self.lanes["pool", block, lane].append(cell)
        self.outputs, self.sinks = collections.defaultdict(dict), collections.defaultdict(list)
        for net, (cell, pin) in self.driver.items():
            self.outputs[cell][pin] = net
        for cell, pins in self.inputs.items():
            for net in pins.values():
                self.sinks[net].append(cell)
        self.names = {cell: name for name, cell in self.registers.items()}

    def bits(self, name, count):
        return [self.registers[f"{name}[{i}]"] for i in range(count)]

    def value(self, cell):
        """What a register has now."""
        pins = self.outputs[cell]
        return self.values[pins["Q"]] if "Q" in pins else self.values[pins["QN"]] ^ ALL

    def read(self, cells, shift=0):
        """A signed number from its registers, with more copies of the sign."""
        values = [0] * shift + [self.value(cell) for cell in cells]
        return (values + [values[-1]] * BITS)[:BITS]

    def next(self, cell):
        return self.values[self.inputs[cell]["D"]]

    def between(self, net, cells, stop):
        """The gates in some cells that a net comes from, up to ones in stop and registers."""
        found, left = set(), [net]
        while left:
            cell = self.driver.get(left.pop(), (None,))[0]
            if cell in cells and cell not in stop and cell not in found and not self.is_register(cell):
                found.add(cell)
                left += self.inputs[cell].values()
        return found

    def name(self, cells, known):
        """{cell: role} of the ones whose outputs match."""
        roles = {}
        for cell in cells:
            for net in self.outputs[cell].values():
                if not self.is_register(cell) and self.values[net] in known:
                    roles[cell] = known[self.values[net]]
        return roles

    def finish(self, cells, roles, registers, sums):
        """Add the gates before the registers, and ones that only go to others with the same role."""
        cells = set(cells)
        after = collections.defaultdict(set)
        for bit, register in enumerate(registers):
            net = self.inputs[register]["D"]
            path = self.between(net, cells, roles)
            if not sums(bit):  # Without its sum, only what keeps the old value is certain.
                own = set(self.outputs[register].values())
                path = {cell for cell in path if own & set(self.inputs[cell].values())}
            for cell in path:
                after[cell].add(bit)
        for cell, bits in after.items():
            roles[cell] = (HOLD, *([bits.copy().pop()] * 2 if len(bits) == 1 else (-1, -1)))
        while True:
            added = {}
            for cell in cells - set(roles):
                to = [sink for net in self.outputs[cell].values() for sink in self.sinks[net]]
                found = {roles.get(sink) for sink in to}
                if not found or None in found or any(sink not in cells for sink in to):
                    continue
                if len(found) == 1:
                    added[cell] = found.pop()
                elif len({role[0] for role in found}) == 1:
                    added[cell] = (found.pop()[0], -1, -1)
            if not added:
                break
            roles.update(added)
        for cell in cells - set(roles):
            roles[cell] = (OTHER, -1, -1)


def opposite(rng, registers, a, b):
    """Make two numbers mostly the opposite of each other, for long carries."""
    use = rng.getrandbits(WIDTH) | rng.getrandbits(WIDTH)
    for one, two in zip(a, b, strict=False):
        noise = rng.getrandbits(WIDTH) & rng.getrandbits(WIDTH) & rng.getrandbits(WIDTH)
        registers[two] = (registers[two] & ~use) | ((registers[one] ^ ALL ^ noise) & use)


def hls(design, rng):
    """{(block, stage, lane): {cell: (0, *role)}}"""
    halves = [[design.bits(f"pp{half}_1_{12 * i + 11}_{12 * i}_sva", 12) for half in "lh"] for i in range(64)]
    products = [design.bits(f"prod_1_{16 * i + 3}_{16 * i}_sva", 4) + design.bits(f"prod_1_{16 * i + 15}_{16 * i + 4}_sva", 12) for i in range(64)]
    levels = {
        "sum2": (products, [design.bits(f"prod2_1_{17 * i + 16}_{17 * i}_sva", 17) for i in range(32)]),
    }
    levels["sum4"] = levels["sum2"][1], [design.bits(f"partial_{i}_sva", 18) for i in range(16)]
    levels["sum8"] = levels["sum4"][1], [design.bits(f"pair_sum_{i}_sva_1", 19) for i in range(8)]
    levels["sum16"] = levels["sum8"][1], [design.bits(f"acc2_{i}_sva_1", 20) for i in range(4)]

    def change(registers):
        for low, high in halves:
            opposite(rng, registers, low[4:], high)
        for before, _ in levels.values():
            for a, b in zip(before[::2], before[1::2], strict=True):
                opposite(rng, registers, a, b)

    design.values = design.start(rng, change)
    is_new = design.value(design.registers["while_stage_0_3"])

    def product(i):
        # The registers of the low bits also hold part of a kernel at other times, and the next adder
        # takes the product from before the multiplexers for that.
        low = design.read(halves[i][0])
        bits = [(low[bit] & is_new) | (design.value(products[i][bit]) & ~is_new & ALL) for bit in range(4)]
        bits += [design.next(cell) for cell in products[i][4:]]
        return (bits + [bits[-1]] * BITS)[:BITS]

    result = {}
    for (block, stage, lane), cells in design.lanes.items():
        if stage not in ("combine", *levels) or (lane < 0 and stage != "sum16"):
            continue
        count = {"combine": 16, "sum2": 8, "sum4": 4, "sum8": 2, "sum16": 1}[stage]
        i = convolver_index(block) * count + max(lane, 0)
        if stage == "combine":
            a, b = design.read(halves[i][0]), design.read(halves[i][1], 4)
            registers = products[i]
        else:
            before, after = levels[stage]
            a, b = (product(one) if stage == "sum2" else design.read(before[one]) for one in (2 * i, 2 * i + 1))
            registers = after[i]
        roles = design.name(cells, signals(a, b, len(registers)))
        present = {design.values[net] for cell in roles for net in design.outputs[cell].values()}
        totals = add(a, b)
        design.finish(cells, roles, registers, lambda bit, stage=stage: (stage == "combine" and bit < 4) or totals[bit] in present or totals[bit] ^ ALL in present)  # noqa: B023
        for bit, cell in enumerate(registers):
            if cell in roles:
                roles[cell] = (REGISTER, bit, bit)
        result[block, stage, lane] = {cell: (0, *role) for cell, role in roles.items()}
    return result


def rtl(design, rng):
    """The same, with 0 for what adds the products, 1 with the total, and 2 for the choice."""
    design.values = design.start(rng)
    values, result = design.values, {}
    for block in range(8):
        prefix = f"gen_convolver[{block}].convolver_u"
        cells = set(design.lanes[f"convolver-{block}", "adder", -1])
        ordered = sorted(cells)  # so that this always finds the same thing
        total = design.bits(f"{prefix}.conv_acc", 20)
        products = [0] * BITS
        for i in range(4):
            products = add(products, design.read(design.bits(f"{prefix}.products[{i}]", 16)))
        adders = {cell for cell in cells if design.kinds[cell].startswith(("FA", "HA"))}
        rows = {}

        def row(root, adders=adders, rows=rows, cells=cells):
            """Which row a full adder is in, from how many it comes after."""
            if root in rows:
                return rows[root]
            stack = [(root, False)]
            while stack:
                cell, ready = stack.pop()
                if ready:
                    sources = [design.driver[net][0] for net in design.inputs[cell].values() if net in design.driver]
                    rows[cell] = max([rows[one] for one in sources if one in cells and not design.is_register(one)], default=0) + (cell in adders)
                    continue
                if cell in rows:
                    continue
                rows[cell] = 0
                stack.append((cell, True))
                for net in design.inputs[cell].values():
                    if net in design.driver:
                        one = design.driver[net][0]
                        if one in cells and not design.is_register(one) and one not in rows:
                            stack.append((one, False))
            return rows[root]

        roles = {}
        for which, sums in enumerate((products, add(products, design.read(total)))):
            sums = sums[:20]
            ends = [next(net for cell in ordered for net in design.outputs[cell].values() if values[net] in (value, value ^ ALL)) for value in sums]
            paths = [design.between(net, cells, ()) for net in ends]
            inside = set().union(*paths)
            first = {cell: min(bit for bit in range(20) if cell in paths[bit]) for cell in inside}
            tree = inside - adders
            # The two numbers that the full adders leave for the tree
            left = collections.defaultdict(list)
            for net in sorted({net for cell in tree for net in design.inputs[cell].values()}):
                source, pin = design.driver[net]
                if source in tree:
                    continue
                if source in adders:
                    bit = first[source] + (pin == "CO")
                else:
                    match = re.search(r"\.(?:conv_acc|products\[\d\])\[(\d+)\]$", design.names.get(source, ""))
                    if not match:
                        continue
                    bit = int(match[1])
                if values[net] not in left[bit] and values[net] ^ ALL not in left[bit]:
                    left[bit].append(values[net])

            def numbers(start, picks, left=left, sums=sums):
                """The two numbers with a carry in, how many bits don't have them, and how many
                pairs could be right for each bit. Picks has which of those to use, if not the first."""
                carry, a, b, missing, counts = start, [], [], 0, []
                for bit in range(20):
                    some = [value for one in left[bit] for value in (one, one ^ ALL)] + [0]
                    pairs = [(x, y) for i, x in enumerate(some) for y in some[i + 1 :] if x ^ y ^ carry == sums[bit]]
                    real = [sum(value not in (0, ALL) for value in pair) for pair in pairs]
                    pairs = [pair for pair, n in zip(pairs, real, strict=True) if n == max(real)]
                    missing += not pairs
                    pick = picks.get(bit, 0)
                    x, y = pairs[pick if pick < len(pairs) else 0] if pairs else (sums[bit] ^ carry, 0)
                    a.append(x)
                    b.append(y)
                    counts.append(len(pairs))
                    carry = (x & y) | (carry & (x ^ y))
                return missing, a, b, counts

            def score(start, picks, tree=tree, numbers=numbers):
                """The right numbers explain the most gates."""
                missing, a, b, counts = numbers(start, picks)
                return (-missing, len(design.name(tree, signals(a, b, 20, start)))), counts

            starts = [0, *left[0], *(value ^ ALL for value in left[0])]
            least = min(numbers(start, {})[0] for start in starts)
            start = next(start for start in starts if numbers(start, {})[0] == least)
            picks = {}
            best, counts = score(start, picks)
            for bit in range(20):
                for pick in range(1, counts[bit]):
                    trial = {**picks, bit: pick}
                    found, others = score(start, trial)
                    if found > best:
                        best, picks, counts = found, trial, others
            missing, a, b, _ = numbers(start, picks)
            known = signals(a, b, 20, start)
            print(f"  {block} {which}: {missing} bits without two numbers")
            own = design.name(tree, known)
            for cell in adders & inside:
                own[cell] = (FULL, first[cell], row(cell))
            roles.update({cell: (which, *role) for cell, role in own.items()})
            roles.update({cell: (which, OTHER, -1, -1) for cell in tree - set(own)})
        choice = {cell: role[1:] for cell, role in roles.items()}
        design.finish(cells, choice, total, lambda _: True)
        for cell, role in choice.items():
            if cell not in roles:
                roles[cell] = (2, *role)
        # Gates that only go to ones with the same role, in each sum
        for which in (0, 1):
            some = {cell for cell, role in roles.items() if role[0] == which}
            own = {cell: roles[cell][1:] for cell in some if roles[cell][1] != OTHER}
            design.finish(some, own, [], None)
            roles.update({cell: (which, *role) for cell, role in own.items()})
        result[f"convolver-{block}", "adder", -1] = roles
    return result


def match(design, cells, columns, partial, picks, sums, first=0):
    """The roles of gates that add many bits. The columns have the ones that it starts from. If the
    lowest bits of the sum aren't used, first is the lowest one that is, and it can have a carry in."""
    cells = {cell for cell in cells if not design.is_register(cell)}
    values, sums = design.values, sums[first : columns.bits]
    columns.reduce()
    starts = [one for value in columns.columns[first] for one in (value, value ^ ONES)] if first else []
    columns.columns = columns.columns[first:]
    best = None
    for down in (False, True):
        a, b, start = columns.last(sums, down, (0, *starts))
        ends = {one for value in (*a, *b, start) for one in (value, value ^ ONES)}
        # From the last adder's side: the gates that make its two numbers, and everything before them
        makers = {cell for cell in cells for net in design.outputs[cell].values() if values[net] & ONES in ends}
        inside = set(makers)
        for cell in makers:
            for net in design.inputs[cell].values():
                inside |= design.between(net, cells, ())
        tree = cells - inside
        known = signals([*a, *[0] * BITS][:BITS], [*b, *[0] * BITS][:BITS], len(a), start)
        known = {value: (role, high + first, low + first) for value, (role, high, low) in known.items()}
        roles = {}
        for cell in tree:
            for net in design.outputs[cell].values():
                role = known.get(values[net] & ONES) or known.get(values[net] & ONES ^ ONES)
                if role:
                    roles[cell] = role
        if best is None or (len(a), len(roles)) > best[0]:
            best = (len(a), len(roles)), roles, inside
    (bits, _), roles, inside = best
    for cell in inside:
        for net in design.outputs[cell].values():
            for value in (values[net] & ONES, values[net] & ONES ^ ONES):
                if cell in roles:
                    break
                if value in picks:
                    roles[cell] = (PICK, picks[value], picks[value])
                elif value in partial:
                    roles[cell] = (PARTIAL, *partial[value])
                elif value in columns.found:
                    roles[cell] = (FULL, *columns.found[value])
    return roles, bits


def present(design, cells):
    """Every value in some cells, without the clock"""
    nets = {net for cell in cells for net in (*design.outputs[cell].values(), *design.inputs[cell].values()) if net in design.values}
    return {design.values[net] & ONES for net in nets}


def product(a, b, is_signed):
    a, b = [*a, *[a[-1]] * BITS][:BITS], [*b, *[b[-1] if is_signed else 0] * BITS][:BITS]
    total = [0] * BITS
    for j, y in enumerate(b):
        total = add(total, ([0] * j + [x & y for x in a])[:BITS])
    return total


def flipped(a, b, flip):
    both = [value ^ (ALL if flip >> i & 1 else 0) for i, value in enumerate([*a, *b])]
    return both[: len(a)], both[len(a) :]


def multiplier(design, cells, a, b, is_signed, bits):
    """Roles for a signed number times one that may be: b is the one that is split into digits"""
    there = present(design, cells)
    # Synthesis can store the opposite of a bit.
    kept = [0, *(1 << i for i in range(len(a) + len(b)))]
    flip = max(kept, key=lambda flip: sum(value & ONES in there or value & ONES ^ ONES in there for value in product(*flipped(a, b, flip), is_signed)[:bits]))
    a, b = flipped(a, b, flip)
    columns = Columns(there, bits)
    partial, picks = booth(columns, b, a) if is_signed else (grid(columns, a, b), {})
    for one in (0, ONES):
        partial.pop(one, None)
        picks.pop(one, None)
    return match(design, cells, columns, partial, picks, product(a, b, is_signed))


def sources(design, nets):
    """The names of the registers that some nets come from"""
    found, seen, left = set(), set(), list(nets)
    while left:
        net = left.pop()
        if net in seen or net not in design.driver:
            continue
        seen.add(net)
        cell = design.driver[net][0]
        if design.is_register(cell):
            found.add(design.names[cell])
        else:
            left += design.inputs[cell].values()
    return found


def convolver_index(block):
    return int(block.removeprefix("convolver-"))


def last_index(name):
    return int(re.search(r"\[(\d+)\]$", name)[1])


def rtl_multiplier(design, block, lane):
    names = [[], []]
    for which, bit in ((which, bit) for which in (0, 1) for bit in range(8)):
        # Some of the registers are only there once for several convolvers.
        every = [f"gen_convolver[{one}].convolver_u.multiplicands[{lane}][{which}][{bit}]" for one in (convolver_index(block), *range(8))]
        names[which].append(design.value(design.registers[next(name for name in every if name in design.registers)]))
    cells = design.lanes[block, "multiplier", lane]
    roles, bits = multiplier(design, cells, names[1], names[0], True, 16)
    design.finish({cell for cell in cells if not design.is_register(cell)}, roles, [], None)
    return {cell: (0, *role) for cell, role in roles.items()}, [bits]


def hls_multiplier(design, block, lane):
    """0 is the upper half of the kernel value, and 1 is the lower one."""
    cells, i = set(design.lanes[block, "multiplier", lane]), 16 * convolver_index(block) + lane
    result, found = {}, []
    paths = {half: design.bits(f"pp{half}_1_{12 * i + 11}_{12 * i}_sva", 12) for half in "hl"}
    ends = {half: [design.inputs[cell]["D"] for cell in registers] for half, registers in paths.items()}
    inside = {half: set().union(*(design.between(net, cells, ()) for net in nets)) for half, nets in ends.items()}
    for which, (half, other) in enumerate(("hl", "lh")):
        names = sorted(sources(design, ends[half]), key=lambda name: last_index(name) if "[" in name else -1)
        a = [design.value(design.registers[name]) for name in names if name.startswith("band_")]
        b = [design.value(design.registers[name]) for name in names if name.startswith("prod_1_")]
        assert (len(a), len(b)) == (8, 4), names
        own = inside[half] - inside[other]
        roles, bits = multiplier(design, own, a, b, half == "h", 12)
        design.finish(own | set(paths[half]), roles, paths[half], lambda _: True)
        for bit, cell in enumerate(paths[half]):
            roles[cell] = (REGISTER, bit, bit)
        result.update({cell: (which, *role) for cell, role in roles.items() if cell in cells})
        found.append(bits)
    result.update({cell: (2, OTHER, -1, -1) for cell in cells - set(result)})
    return result, found


def limit(rng, registers, cells):
    """Make many signed numbers small, so that rounding and clamping matter."""
    keep, sign = ALL, registers[cells[-1]]
    for cell in reversed(cells[:-1]):
        keep &= rng.getrandbits(WIDTH) | rng.getrandbits(WIDTH) | rng.getrandbits(WIDTH)
        registers[cell] = (registers[cell] & ~keep) | (sign & keep)


def carry_save(numbers):
    """Four numbers as two with the same sum, and {value: role} of both rows of full adders"""
    a, b, c, d = numbers
    roles = {}
    for row, last in enumerate((c, d), 1):
        carry = [0]
        for bit, some in enumerate(zip(a, b, last, strict=True)):
            x, y, z = some
            values = [x ^ y ^ z, (x & y) | (y & z) | (x & z)]
            carry.append(values[1])
            for one, two in ((x, y), (y, z), (x, z)):
                values += [one ^ two, one & two, one | two]
            for value in values:
                for one in (value, value ^ ALL):
                    if one not in (0, ALL):
                        roles.setdefault(one, (FULL, bit, row))
        a, b = [x ^ y ^ z for x, y, z in zip(a, b, last, strict=True)], carry[: len(a)]
    return a, b, roles


def rounded(number):
    """What adds to a signed number to divide it by four, and round toward zero: (the number without
    its two lowest bits, 0, the carry in)"""
    sign = number[-1]
    return [*number[2:], sign, sign], [0] * len(number), sign & (number[0] | number[1])


def group(design, cells, which, known, registers=()):
    """The roles in one part of the pooling, up to its registers"""
    known = [known] if isinstance(known, dict) else known
    roles = {}
    for one in known:
        roles = {**design.name(cells, one), **roles}
    design.finish(set(cells) | {cell for cell in registers if cell in design.names}, roles, registers, lambda _: True)
    for bit, cell in enumerate(registers):
        roles[cell] = (REGISTER, bit, bit)
    return {cell: (which, *role) for cell, role in roles.items()}


def relu(design, lane, number, results):
    """Divides a negative number by four. The last gates choose between that and the number."""
    cells = {cell for cell in design.lanes["pool", "relus", lane] if not design.is_register(cell)}
    a, b, carry = rounded(number)
    # The sign is either in the carry already, or only in the choice.
    known = [signals(a, b, 20, one) for one in (carry, number[0] | number[1])]
    roles = group(design, cells, 0, known, results)
    return {cell: role for cell, role in roles.items() if cell in cells}


def rtl_pools(design, rng):
    inputs = [[design.bits(f"pool_u{unit}.in_data_r[{i}]", 20) for i in range(4)] for unit in (0, 1)]
    totals = [design.bits(f"gen_convolver[{block}].convolver_u.conv_acc", 20) for block in range(8)]
    design.values = design.start(rng, lambda registers: [limit(rng, registers, cells) for cells in (*inputs[0], *inputs[1], *totals)])
    result = {}
    for unit, registers in enumerate(inputs):
        cells = [cell for cell in design.lanes["pool", f"pool-{unit + 1}", -1] if not design.is_register(cell)]
        numbers = [design.read(some) for some in registers]
        a, b, full = carry_save([numbers[i] for i in (0, 1, 3, 2)])
        roles = {**design.name(cells, signals(a, b, BITS)), **design.name(cells, full)}
        # Synthesis combined the rest with the last sum.
        design.finish(cells, roles, [], None)
        result["pool", f"pool-{unit + 1}", -1] = {cell: (0, *role) for cell, role in roles.items()}
    for lane, total in enumerate(totals):
        result["pool", "relus", lane] = relu(design, lane, design.read(total), design.bits(RESULT.format(lane), 20))
    return result


def hls_pools(design, rng):
    """0 is for the carry-save adders, 1 and 2 are the halves of the sum, 3 is the carry between
    them, and 4 divides."""
    one = design.registers
    sums = [design.bits(f"acc2_{i}_sva_1", 20) for i in range(4)]
    relus = [design.bits(f"{name}_lpi_1_dfm", 20) for name in ("while_for_a_qr_1", "while_for_qr_2", "while_for_qr_3", "while_for_qr")]
    first = [one["while_ac_int_cctor_2_0_sva"], *design.bits("pool_sum_bits_21_1_sva_1_9_0", 10), *design.bits("pool_sum_bits_21_1_sva_19_10_1", 10)]
    second = [one["operator_22_false_return_1_1_sva"], *design.bits("operator_22_false_return_1_21_2_sva_8_0", 9), *design.bits("while_slc_operator_22_false_return_1_21_2_19_9_itm", 11)]
    low = [*design.bits("pool4_10_1_sva", 10), one["while_ac_int_cctor_2_11_1_sva_10"]]
    high, upper = design.bits("while_ac_int_cctor_4_lpi_1", 11), design.bits("pool4_21_11_sva", 11)
    kept = [one["pool4_slc_pool4_10_1_0_itm"], *design.bits("pool4_slc_pool4_10_1_9_1_1_itm", 9)]
    average = [*design.bits("avg_19_0_sva_8_0", 9), *design.bits("avg_19_0_sva_18_9", 10), one["avg_19_0_sva_19"]]
    design.values = design.start(rng, lambda registers: [limit(rng, registers, cells) for cells in (*sums, *relus)])

    def value(cells, extend=False):
        some = [design.value(cell) for cell in cells]
        return (some + [some[-1] if extend else 0] * BITS)[:BITS]

    cells = {cell for cell in design.lanes["pool", "average", -1] if not design.is_register(cell)}
    result, left = {}, set(cells)
    quotient = value([*kept[1:], *upper], True)
    sticky = design.value(one["operator_22_true_1_asn_itm"]) | design.value(kept[0])
    _, _, full = carry_save([design.read(some) for some in relus])
    known = (
        (0, full, [*first, *second]),
        (1, signals(value(first[1:11]), value(second[:10]), 11), low),
        (2, signals(value(first[11:], True), value(second[10:]), 11), high),
        (3, signals(value(high), [0] * BITS, 11, design.value(low[10])), upper),
        (4, signals(quotient, [0] * BITS, 20, sticky & quotient[-1]), average),
    )
    for which, signs, registers in known:
        own = set().union(*(design.between(design.inputs[cell]["D"], left, ()) for cell in registers))
        left -= own
        result.update(group(design, own, which, signs, registers))
        if not which:  # The two numbers have the same bits.
            result.update({cell: (0, REGISTER, bit, bit) for some, low_bit in ((first, 0), (second, 1)) for bit, cell in enumerate(some, low_bit)})
    result.update({cell: (4, OTHER, -1, -1) for cell in design.lanes["pool", "average", -1] if cell not in result})
    found = {("pool", "average", -1): result}
    for lane, registers in enumerate(sums):
        found["pool", "relus", lane] = relu(design, lane, design.read(registers), relus[lane])
    return found


designs = {}  # for the other processes


def work(job):
    version, block, lane = job
    return job, *(rtl_multiplier if version == "rtl" else hls_multiplier)(designs[version], block, lane)


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    data = {"gates": {version: fingerprint(version) for version in ("rtl", "hls")}}
    for version, find in (("rtl", rtl), ("hls", hls)):
        design = designs[version] = Adders(version, Path(sys.argv[1]))
        found = find(design, random.Random(1))
        jobs = [(version, block, lane) for block, stage, lane in design.lanes if stage == "multiplier" and 0 <= lane < 16]
        if "fork" in multiprocessing.get_all_start_methods():
            with multiprocessing.get_context("fork").Pool(PROCESSES) as pool:
                results = list(pool.imap_unordered(work, jobs))
        else:
            results = [work(job) for job in jobs]
        for (_, block, lane), roles, bits in results:
            found[block, "multiplier", lane] = roles
            if min(bits) < (16 if version == "rtl" else 12):
                print(f"  {version} multiplier {block} {lane}: only {bits} bits")
        found.update((rtl_pools if version == "rtl" else hls_pools)(design, random.Random(1)))
        data[version] = {}
        for (block, stage, lane), roles in sorted(found.items(), key=str):
            counts = collections.Counter((role[0], ROLES[role[1]]) for role in roles.values())
            loose = sum(role[2] < 0 and role[1] != OTHER for role in roles.values())
            print(f"{version} {block} {stage} {lane}: {len(roles)} cells, {sum(n for (_, name), n in counts.items() if name == 'other')} other, {loose} for several bits")
            cells = sorted((design.index[cell], role) for cell, role in roles.items())
            steps = [cell - last for (last, _), (cell, _) in zip([(0, 0), *cells], cells, strict=False)]
            for _, (which, role, high, low) in cells:
                assert 0 <= which < 16 and 0 <= role < 16 and -1 <= high <= 30 and -1 <= low <= 30, (which, role, high, low)
            codes = [((which * 16 + role) * 32 + high + 1) * 32 + low + 1 for _, (which, role, high, low) in cells]
            data[version][f"{block} {stage} {lane}"] = [steps, codes]
    (output_dir() / "adders.json").write_text(json.dumps(data, separators=(",", ":")) + "\n")


if __name__ == "__main__":
    main()
