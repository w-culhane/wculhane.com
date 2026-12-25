"""Turn the placed designs and the standard cells into the data for the inside of the site's layouts.

    python3 extract_gates.py <directory with rtl.def.gz, hls.def.gz, and nangate/>

It writes these to the same place as extract_layout.py:

- cells.json, with the shapes, pins, and transistors of each type of cell, and the shapes of the
  ones for filling gaps, which aren't in the designs
- rtl/gates.bin and hls/gates.bin, with every cell and wire (see pack())

cnn-gates.js reads these. The y axis points down in all of them.
"""

import collections
import functools
import gzip
import hashlib
import itertools
import json
import re
import struct
import sys
from pathlib import Path

from extract_layout import (
    CLOCK_PINS,
    OUTPUT,
    PARTS,
    RAM,
    read_def,
    read_lef,
    sort_all,
)

UNITS = 2000  # in the DEF files, per µm
STEP = 5  # of those in the units of the wires, which are 0.0025 µm
SITE, ROW = 380, 2800  # the grid that cells are on, in the units of the DEF files
HEIGHT = 1400  # of a cell in nm
LAYERS = {1: "diffusion", 9: "poly", 10: "contact", 11: "metal1"}  # in the GDS files
ORIENTATIONS = ["N", "FS", "FN", "S"]  # bit 0 flips y and bit 1 flips x


def read_gds(data):
    """Return [(layer, points in nm)] and {label: point}."""
    shapes, labels, scale, layer, kind, points, at = [], {}, 1, None, None, [], 0
    while at + 4 <= len(data):
        size, record = struct.unpack(">HH", data[at : at + 4])
        if not size:
            break
        body, code = data[at + 4 : at + size], record >> 8
        at += size
        if code == 3:  # UNITS, where the second number is the size in meters
            real = body[8:]
            scale = int.from_bytes(real[1:], "big") / 2**56 * 16.0 ** ((real[0] & 127) - 64) * 1e9
        elif code in (8, 9, 10, 11, 12, 45):
            kind = code
        elif code == 13:
            layer = struct.unpack(">h", body)[0]
        elif code == 16:
            numbers = struct.unpack(f">{len(body) // 4}i", body)
            points = [(round(x * scale), round(y * scale)) for x, y in zip(numbers[::2], numbers[1::2], strict=True)]
        elif code == 25:
            labels[body.rstrip(b"\0").decode()] = points[0]
        elif code == 17 and kind == 8:
            shapes.append((layer, points))
    return shapes, labels


def canonical(tree):
    """What a network does, without which transistors do it. A transistor is ["t", gate, its numbers]."""
    return tuple(tree[:2]) if tree[0] == "t" else (tree[0], *sorted(map(canonical, tree[1:]), key=str))


def merge(one, two):
    """Combine copies of a network, so that each transistor in it has the numbers of both."""
    if one[0] == "t":
        return ["t", one[1], [*one[2], *two[2]]]
    pairs = zip(*(sorted(tree[1:], key=lambda part: str(canonical(part))) for tree in (one, two)), strict=True)
    merged = {id(a): merge(a, b) for a, b in pairs}
    return [one[0], *(merged[id(part)] for part in one[1:])]


def join(kind, trees):
    """Transistors in series ("s") or in parallel ("p"). Wide ones are split up, so copies are left out."""
    flat = []
    for tree in trees:
        flat += tree[1:] if tree[0] == kind else [tree]
    if kind == "p":
        copies = {}
        for tree in flat:
            key = str(canonical(tree))
            copies[key] = merge(copies[key], tree) if key in copies else tree
        flat = [*copies.values()]
    return flat[0] if len(flat) == 1 else [kind, *flat]


def network(edges, start, end):
    """Reduce the transistors between two nets to one tree of what is in series and in parallel."""
    edges = [list(edge) for edge in edges]
    while len(edges) > 1:
        pairs = collections.defaultdict(list)
        for edge in edges:
            pairs[frozenset(edge[:2])].append(edge)
        if len(pairs) < len(edges):
            edges = [[*some[0][:2], join("p", [edge[2] for edge in some])] for some in pairs.values()]
            continue
        ends = collections.defaultdict(list)
        for edge in edges:
            for net in edge[:2]:
                ends[net].append(edge)
        middle = next((net for net, some in ends.items() if net not in (start, end) and len(some) == 2), None)
        if middle is None:
            return None
        one, two = ends[middle]
        a, b = (next(net for net in edge[:2] if net != middle) for edge in (one, two))
        # Keep the end that is closer to the output first.
        if b == start or a == end:
            (one, a), (two, b) = (two, b), (one, a)
        edges = [edge for edge in edges if edge is not one and edge is not two] + [[a, b, join("s", [one[2], two[2]])]]
    return edges[0][2] if edges and set(edges[0][:2]) == {start, end} else None


def read_stages(spice):
    """Split a cell into its stages, each with an output and the networks that pull it up and down.
    Also return the transistors as (type, gate, ends), and new names for the nets inside of it."""
    devices = {"NMOS": [], "PMOS": []}
    numbered = []
    for line in spice.splitlines():
        if line.startswith("M"):
            _, drain, gate, source, _, model = line.split()[:6]
            devices[model[:4]].append((drain, source, ["t", gate, [len(numbered)]]))
            numbered.append((model[:4], gate, frozenset((drain, source))))
    supplies = {"NMOS": "VSS", "PMOS": "VDD"}
    touched = [{net for edge in some for net in edge[:2]} for some in devices.values()]
    outputs = [net for net in sorted(touched[0] & touched[1], key=lambda net: (net[:4] != "net_", net)) if net not in supplies.values()]
    stages = []
    for output in outputs:
        trees = []
        for model, supply in supplies.items():
            # Everything that connects to the output without going through a supply or another output
            reached, some, left = {output}, [], [output]
            while left:
                net = left.pop()
                for edge in devices[model]:
                    if net in edge[:2] and edge not in some:
                        some.append(edge)
                        for other in edge[:2]:
                            if other not in reached and other != supply and other not in outputs:
                                reached.add(other)
                                left.append(other)
            trees.append(network(some, output, supply))
        if None in trees:
            raise ValueError(f"{output} is not between two networks")
        stages.append({"out": output, "down": trees[0], "up": trees[1]})

    # In the order that signals go through them, as far as there is one
    def inputs(tree):
        return {tree[1]} if tree[0] == "t" else set().union(*map(inputs, tree[1:]))

    ordered = []
    while stages:
        waiting = {stage["out"] for stage in stages}
        ready = next((s for s in stages if not (inputs(s["down"]) & waiting - {s["out"]})), stages[0])
        stages.remove(ready)
        ordered.append(ready)
    # The nets inside of a cell don't have useful names.
    names = {"VSS": "GND"}
    for stage in ordered:
        if stage["out"].startswith("net_"):
            names[stage["out"]] = f"n{len(names)}"

    def rename(tree):
        return ["t", names.get(tree[1], tree[1]), tree[2]] if tree[0] == "t" else [tree[0], *map(rename, tree[1:])]

    stages = [{"out": names.get(s["out"], s["out"]), "down": rename(s["down"]), "up": rename(s["up"])} for s in ordered]
    return stages, numbered, names


def contains(points, x, y):
    inside = False
    for (x1, y1), (x2, y2) in itertools.pairwise([*points, points[0]]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def pieces(squares):
    """Split a set of squares in a grid into the groups that touch."""
    squares, groups = set(squares), []
    while squares:
        group, edge = set(), [squares.pop()]
        while edge:
            i, j = edge.pop()
            group.add((i, j))
            near = {(i + 1, j), (i - 1, j), (i, j + 1), (i, j - 1)} & squares
            squares -= near
            edge += near
        groups.append(group)
    return groups


def read_circuit(shapes, labels):
    """Find the circuit that the shapes of a cell make. Return the net of each piece of poly and metal,
    the pieces of diffusion as (net, boxes), and the transistors as (type, gate, ends, box). Nets are
    numbers, and come with the names of the ones that have one."""
    diffusion, poly, contacts, metal = shapes
    xs, ys = (sorted({point[axis] for shape in diffusion + poly for point in shape}) for axis in (0, 1))
    grid = [(i, j) for i in range(len(xs) - 1) for j in range(len(ys) - 1)]

    def cover(shape):
        (left, right), (top, bottom) = ((min(n), max(n)) for n in zip(*shape, strict=True))
        return {
            (i, j) for i, j in grid
            if left <= xs[i] < right and top <= ys[j] < bottom and contains(shape, (xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2)
        }

    def box(group):
        columns, rows = zip(*group, strict=True)
        return [xs[min(columns)], ys[min(rows)], xs[max(columns) + 1], ys[max(rows) + 1]]

    active = set().union(*map(cover, diffusion))
    gates = [cover(shape) for shape in poly]
    ends = pieces(active - set().union(*gates))

    # Poly, metal, and diffusion that share a contact are one net.
    net = list(range(len(poly) + len(metal) + len(ends)))
    first_metal, first_end = len(poly), len(poly) + len(metal)

    def find(i):
        while net[i] != i:
            i = net[i]
        return i

    for contact in contacts:
        x, y = (sum(n) / len(n) for n in zip(*contact, strict=True))
        touching = [i for i, shape in enumerate(poly) if contains(shape, x, y)]
        touching += [first_metal + i for i, shape in enumerate(metal) if contains(shape, x, y)]
        touching += [first_end + i for i, group in enumerate(ends) if any(xs[a] <= x < xs[a + 1] and ys[b] <= y < ys[b + 1] for a, b in group)]
        if len(touching) != 2:
            raise ValueError(f"a contact touches {len(touching)} shapes")
        net[find(touching[0])] = find(touching[1])

    names = {}
    places = {**labels, "VDD": (1, 10), "VSS": (1, HEIGHT - 10)}
    for name, place in places.items():
        for i, shape in enumerate(metal):
            if contains(shape, *place):
                names[find(first_metal + i)] = name

    transistors = []
    for i, gate in enumerate(gates):
        for channel in pieces(gate & active):
            near = {(a + step, b) for a, b in channel for step in (-1, 1)} - channel
            sides = frozenset(find(first_end + k) for k, group in enumerate(ends) if group & near)
            place = box(channel)
            transistors.append(("NMOS" if place[1] + place[3] > HEIGHT else "PMOS", find(i), sides, place))
    regions = []
    for i, group in enumerate(ends):
        rows = collections.defaultdict(list)
        for a, b in sorted(group):
            rows[a].append(b)
        regions.append((find(first_end + i), [[xs[a], ys[min(some)], xs[a + 1], ys[max(some) + 1]] for a, some in rows.items()]))
    return [find(i) for i in range(len(poly))], [find(first_metal + i) for i in range(len(metal))], regions, transistors, names


def match(transistors, names, numbered):
    """Pair the nets of the shapes with the ones in the netlist. Two nets are the same if the same kinds
    of transistors connect to them. How many doesn't matter, since the netlist joins the fingers of a wide one."""

    def refine(devices, known):
        nets = {net for _, gate, ends in devices for net in (gate, *ends)}
        colors = {net: known.get(net, "") for net in nets}
        for _ in range(12):
            seen = collections.defaultdict(set)
            for model, gate, ends in devices:
                seen[gate].add((model, "gate", *sorted(colors[net] for net in ends)))
                for net in ends:
                    seen[net].add((model, "end", colors[gate], *sorted(colors[other] for other in ends - {net})))
            colors = {
                net: known.get(net) or hashlib.sha256(repr((colors[net], sorted(seen[net]))).encode()).hexdigest()
                for net in nets
            }
        return colors

    drawn = refine([device[:3] for device in transistors], names)
    ports = {name: name for name in names.values()}
    listed = refine(numbered, ports)
    if set(drawn.values()) != set(listed.values()):
        raise ValueError("the shapes and the netlist are different circuits")
    of_color = {}
    for net, color in listed.items():
        of_color.setdefault(color, net)
    fingers = [
        [i for i, (kind, gate, ends, _) in enumerate(transistors)
         if (kind, drawn[gate], {drawn[net] for net in ends}) == (model, listed[g], {listed[net] for net in e})]
        for model, g, e in numbered
    ]
    if not all(fingers) or set(itertools.chain(*fingers)) != set(range(len(transistors))):
        raise ValueError("some transistors have no match")
    twins = {net for net, color in listed.items() if of_color[color] != net}
    return {net: of_color[color] for net, color in drawn.items()}, fingers, twins


def label_place(shape, contacts):
    """Where a name fits inside of a piece of metal: [x, y, vertical]."""
    xs, ys = (sorted({point[axis] for point in shape}) for axis in (0, 1))
    middles = [(sum(n) / len(n) for n in zip(*contact, strict=True)) for contact in contacts]
    middles = [tuple(middle) for middle in middles]
    best = (-1, None)
    for vertical in (False, True):
        along, across = (ys, xs) if vertical else (xs, ys)
        # Strips of the wire between each pair of its edges, and the longest runs along them
        for low, high in itertools.combinations(across, 2):
            if not 60 <= high - low <= 180:
                continue
            centers = [low + 1, (low + high) / 2, high - 1]
            run = None
            for a, b in itertools.pairwise(along):
                middle = (a + b) / 2
                if all(contains(shape, *((c, middle) if vertical else (middle, c))) for c in centers):
                    run = (run[0] if run else a, b)
                    for step in range(run[0] + 30, run[1] - 29, 10):
                        x, y = ((low + high) / 2, step) if vertical else (step, (low + high) / 2)
                        room = min(step - run[0], run[1] - step, *(max(abs(x - i), abs(y - j)) for i, j in middles))
                        score = min(room, 110) + (0 if vertical else 5)
                        if score > best[0]:
                            best = (score, [round(x), round(y), int(vertical)])
                else:
                    run = None
    return best[1]


def in_nm(*numbers):
    """Round to 0.5 nm, which is the grid of the vias, and leave out .0 to be short."""
    halves = [round(n * 2) for n in numbers]
    return [n / 2 if n % 2 else n // 2 for n in halves]


def read_library(source, kinds):
    """The cells that the designs use, the ones for filling gaps, and the size of each type of via as {layer: [boxes]}."""
    cells, fillers = {}, {}
    library, lef = source / "nangate", read_lef(source)
    notice = (library / "LICENSE").read_text()
    for kind in sorted(kinds):
        shapes, labels = read_gds((library / f"gds/{kind}.gds").read_bytes())
        macro = lef[lef.index(f"\nMACRO {kind}\n") :]
        width = round(float(re.search(r"SIZE\s+([\d.]+)", macro)[1]) * 1000)
        flat = [
            [[n for x, y in points[:-1] for n in (x, HEIGHT - y)] for at, points in shapes if at == layer]
            for layer in LAYERS
        ]
        pins = {name: [x, HEIGHT - y] for name, (x, y) in labels.items() if name not in ("VDD", "VSS")}
        stages, numbered, names = read_stages((library / f"pre_spice/{kind}_pre.sp").read_text())
        shapes = [[list(zip(points[::2], points[1::2], strict=True)) for points in some] for some in flat]
        poly, metal, regions, transistors, known = read_circuit(shapes, pins)
        nets, fingers, twins = match(transistors, known, numbered)
        if twins & {name for name in names if name != "VSS"}:
            raise ValueError(f"{kind}: {twins} could be either of two nets")
        ports = {*pins, "VDD", *names}

        def name_of(net, nets=nets, names=names, ports=ports):
            """Nets between transistors in series have no names."""
            name = nets.get(net)
            return names.get(name, name) if name in ports else None

        def number(tree, fingers=fingers):
            if tree[0] == "t":
                return ["t", tree[1], sorted({i for device in tree[2] for i in fingers[device]})]
            return [tree[0], *map(number, tree[1:])]

        places = [label_place(shape, shapes[2]) for shape in shapes[3]]
        cells[kind] = {
            "width": width, "shapes": flat, "pins": pins,
            "stages": [{"out": s["out"], "down": number(s["down"]), "up": number(s["up"])} for s in stages],
            "poly": [*map(name_of, poly)],
            "metal": [*map(name_of, metal)],
            "places": places,
            "diffusion": [[name_of(net), boxes] for net, boxes in regions],
            "transistors": [[model, name_of(gate), box] for model, gate, _, box in transistors],
        }
    # These connect the silicon to the rails. Their metal is left out, since it is only the rails.
    for kind in sorted((file.stem for file in library.glob("gds/FILLCELL_X*.gds")), key=lambda name: int(name[10:])):
        shapes, labels = read_gds((library / f"gds/{kind}.gds").read_bytes())
        macro = lef[lef.index(f"\nMACRO {kind}\n") :]
        diffusion, poly, contacts = (
            [[n for x, y in points[:-1] for n in (x, HEIGHT - y)] for at, points in shapes if LAYERS.get(at) == layer]
            for layer in ("diffusion", "poly", "contact")
        )
        if poly or set(labels) != {"VDD", "VSS"}:
            raise ValueError(f"{kind} has more than connections to the rails")
        fillers[kind] = {
            "width": round(float(re.search(r"SIZE\s+([\d.]+)", macro)[1]) * 1000),
            "diffusion": diffusion,
            "contacts": contacts,
        }
    vias = {}
    for name, body in re.findall(r"\nVIA (\S+).*?\n(.*?)\nEND \1", lef, re.S):
        layer, boxes = None, collections.defaultdict(list)
        for line in body.splitlines():
            words = line.split()
            if words[:1] == ["LAYER"]:
                layer = words[1]
            elif words[:1] == ["RECT"]:
                x1, y1, x2, y2 = (float(n) * 1000 for n in words[1:5])
                boxes[layer].append(in_nm(x1, -y2, x2 - x1, y2 - y1))
        vias[name] = boxes
    return notice, cells, fillers, vias


class Pack(bytearray):
    """Whole numbers with seven bits in each byte, so that small ones are short."""

    def add(self, number):
        while number > 127:
            self.append(number & 127 | 128)
            number >>= 7
        self.append(number)

    def signed(self, number):
        self.add(number * 2 if number >= 0 else -number * 2 - 1)


POINT = r"\( (\S+) (\S+)(?: \d+)? \)"
ROUTE_CLAUSE = re.compile(r"(?:ROUTED|NEW)\s+metal(\d+)(?:\s+TAPER)?\s+(.*?)(?=\s+(?:ROUTED|NEW)\s+|;|$)", re.S)
ROUTE_TOKEN = re.compile(r"\( (\S+) (\S+)(?: (\d+))? \)|(via\w+)")


def parse_routes(entry):
    """Parse DEF ROUTED/NEW clauses (including multi-point polylines) into (layer, x1, y1, x2, y2, via, flush).

    Wires go past their ends by half of their width, other than ones that are flush, where the number
    after a point is 0. Bit 0 of flush is the first end and bit 1 is the second one."""
    routes = []
    for layer, body in ROUTE_CLAUSE.findall(entry):
        cur = None
        last_leg = None
        is_flush = False
        for token in ROUTE_TOKEN.finditer(body):
            via = token.group(4)
            if via:
                if last_leg is not None and not last_leg[5]:
                    last_leg[5] = via
                elif cur is not None:
                    routes.append([layer, cur[0], cur[1], "", "", via, 0])
                last_leg = None
                continue
            raw_x, raw_y, extension = token.group(1, 2, 3)
            assert extension in (None, "0")
            was_flush, is_flush = is_flush, extension == "0"
            if cur is None:
                cur = (raw_x, raw_y)
                continue
            nx = cur[0] if raw_x == "*" else raw_x
            ny = cur[1] if raw_y == "*" else raw_y
            last_leg = [layer, cur[0], cur[1], nx, ny, "", was_flush + 2 * is_flush]
            routes.append(last_leg)
            cur = (nx, ny)
    return [tuple(route) for route in routes]


def read_nets(path, text=None):
    """Yield the pins of each net, and its wires and vias as the DEF file has them."""
    if text is None:
        with gzip.open(path, "rt") as file:
            text = file.read()
    special = text[text.index("\nSPECIALNETS ") : text.index("\nEND SPECIALNETS")]
    rails = re.findall(rf"metal1 (\d+) \+ SHAPE (?:FOLLOWPIN|COREWIRE) {POINT} {POINT}", special)
    text = text[text.index("\nNETS ") : text.index("\nEND NETS")]
    entries = text.split("\n- ")[1:]
    return rails, [
        (re.findall(r"\( (\S+) (\S+) \)", re.split(r"\n?\s*\+ ", entry, maxsplit=1)[0]), parse_routes(entry))
        for entry in entries
    ]


def read_patches(text, top):
    """The small pieces of metal that the router adds to wires that are too short, as (layer, x, y,
    width, height) in µm."""
    text = text[text.index("\nNETS ") : text.index("\nEND NETS")]
    patches = []
    for layer, *numbers in re.findall(rf"metal(\d+) {POINT} RECT \( (\S+) (\S+) (\S+) (\S+) \)", text):
        x, y, x1, y1, x2, y2 = map(int, numbers)
        patches.append([int(layer), *(n / UNITS for n in (x + x1, top - y - y2, x2 - x1, y2 - y1))])
    return patches


def is_inside(box, other):
    (x, y, w, h), (a, b, c, d) = box, other
    return a <= x and b <= y and x + w <= a + c and y + h <= b + d


def read_stacks(text, top):
    """What each via in read_power() is on top of, down to the rails, as {"kinds": [{layer: boxes}],
    "at": the kind of each, "lower": [(x, y, kind)]}. Boxes are in nm from the middle of the via, as in
    cells.json. Metal that is inside of a rail, ring, or stripe is left out. The lower ones don't go up to
    Metal 10, and are in µm. Those are beside the RAM, where wires on Metal 5 go over to the other stacks."""
    rules = {}
    numbers = r"((?: -?\d+)+)"
    for name, size, layers, spacing, enclosure, grid in re.findall(
        rf"\n- (\S+)\s+\+ VIARULE \S+\s+\+ CUTSIZE{numbers}\s+\+ LAYERS((?: \w+)+)\s+\+ CUTSPACING{numbers}"
        rf"\s+\+ ENCLOSURE{numbers}\s+\+ ROWCOL{numbers}",
        text[text.index("\nVIAS ") : text.index("\nEND VIAS")],
    ):
        (w, h), (gap_x, gap_y), (rows, columns) = ([int(n) for n in some.split()] for some in (size, spacing, grid))
        wide, tall = columns * (w + gap_x) - gap_x, rows * (h + gap_y) - gap_y
        cuts = [
            [column * (w + gap_x) - wide / 2, row * (h + gap_y) - tall / 2, w, h]
            for row, column in itertools.product(range(rows), range(columns))
        ]
        around = [int(n) for n in enclosure.split()]
        pads = [[[-wide / 2 - x, -tall / 2 - y, wide + 2 * x, tall + 2 * y]] for x, y in (around[:2], around[2:])]
        below, cut, above = layers.split()
        rules[name] = {below: pads[0], cut: cuts, above: pads[1]}

    text = text[text.index("\nSPECIALNETS ") : text.index("\nEND SPECIALNETS")]
    wires, stacks = collections.defaultdict(list), collections.defaultdict(list)
    for entry in text.split("\n- ")[1:]:
        net = entry.split()[0]
        for layer, wide, *points in re.findall(rf"(metal\d+) ([1-9]\d*) \+ SHAPE \w+ {POINT} {POINT}", entry):
            x1, y1, x2, y2 = (int(b) if a == "*" else int(a) for a, b in zip(points, points[:2] * 2, strict=True))
            across, down = (int(wide) / 2, 0) if x1 == x2 else (0, int(wide) / 2)
            box = [min(x1, x2) - across, top - max(y1, y2) - down, abs(x2 - x1) + 2 * across, abs(y2 - y1) + 2 * down]
            wires[net, layer].append(box)
        for x, y, name in re.findall(r"metal\d+ 0 \+ SHAPE \w+ \( (\S+) (\S+) \) (\S+)", entry):
            stacks[int(x), top - int(y), net].append(name)

    kinds, at, lower = [], [], []
    for (x, y, net), names in sorted(stacks.items()):
        kind = collections.defaultdict(list)
        for name in names:
            for layer, boxes in rules[name].items():
                kind[layer] += [box for box in boxes if box not in kind[layer]]
        for layer, boxes in kind.items():
            near = [[a - x, b - y, w, h] for a, b, w, h in wires[net, layer]]
            kind[layer] = [
                box for box in boxes
                if not any(is_inside(box, other) for other in near + [some for some in boxes if some is not box])
            ]
        kind = {layer: [in_nm(*(n * 1000 / UNITS for n in box)) for box in kind[layer]] for layer in sorted(kind) if kind[layer]}
        if kind not in kinds:
            kinds.append(kind)
        if any("via9" in rules[name] for name in names):
            at.append(kinds.index(kind))
        else:
            lower.append((x / UNITS, y / UNITS, kinds.index(kind)))
    return {"kinds": kinds, "at": at, "lower": lower}


def read_power(path, top, text=None):
    """The rings, stripes, and other wires that bring power to the rails, and the vias to Metal 10, as boxes
    in µm. "metals" and "nets" are of each wire.

    Each via is at the top of a stack that goes down to a rail, which read_stacks() has the rest of.
    """
    if text is None:
        with gzip.open(path, "rt") as file:
            text = file.read()
    sizes = {}
    for name, body in re.findall(r"\n- (\S+)\n(.*?);", text[text.index("\nVIAS ") : text.index("\nEND VIAS")], re.S):
        if match := re.search(r"CUTSIZE (\d+) (\d+).*?CUTSPACING (\d+) (\d+).*?ROWCOL (\d+) (\d+)", body, re.S):
            sizes[name] = [int(n) for n in match.groups()]
    special = text[text.index("\nSPECIALNETS ") : text.index("\nEND SPECIALNETS")]
    bar_entries, vias = [], []
    shapes = [
        (net.split()[0], *shape)
        for net in special.split("\n- ")[1:]
        for shape in re.findall(rf"metal(\d+) ([1-9]\d*) \+ SHAPE \w+ {POINT} {POINT}", net)
    ]
    for net, layer, wide, x1, y1, x2, y2 in shapes:
        if layer == "1":
            continue
        a, b, half = int(x1), int(y1), int(wide) // 2
        c, d = a if x2 == "*" else int(x2), b if y2 == "*" else int(y2)
        across, down = (half, 0) if a == c else (0, half)
        bar = [min(a, c) - across, top - max(b, d) - down, abs(c - a) + 2 * across, abs(d - b) + 2 * down]
        bar_entries.append((bar, net, int(layer)))
    for x, y, name in re.findall(r"metal10 0 \+ SHAPE \w+ \( (\S+) (\S+) \) (\S+)", special):
        w, h, gap_x, gap_y, rows, columns = sizes[name]
        for row, column in itertools.product(range(rows), range(columns)):
            left = int(x) + (column - (columns - 1) / 2) * (w + gap_x) - w / 2
            vias.append([left, top - int(y) + (row - (rows - 1) / 2) * (h + gap_y) - h / 2, w, h])
    bar_entries.sort()
    return {
        "bars": [[round(n / UNITS, 4) for n in bar] for bar, *_ in bar_entries],
        "vias": [[round(n / UNITS, 4) for n in box] for box in sorted(vias)],
        "nets": [net for _, net, _ in bar_entries],
        "metals": [metal for *_, metal in bar_entries],
    }


def read_pins(path, top, text=None):
    """Where each pin of the chip is, as (name, x, y, layer) with x and y in µm. They are all on its
    edges, and are squares that go in from there and are as wide as the wires on the layer."""
    if text is None:
        with gzip.open(path, "rt") as file:
            text = file.read()
    text = text[text.index("\nPINS ") : text.index("\nEND PINS")]
    pins = re.findall(
        rf"\n- (\S+) \+ NET [^;]*?LAYER metal(\d+) \( -(\d+) 0 \) \( (\d+) (\d+) \)\s+\+ PLACED {POINT}", text
    )
    assert len(pins) == text.count("\n- ")
    assert all(2 * int(left) == 2 * int(right) == int(deep) for _, _, left, right, deep, *_ in pins)
    return [(name, int(x) / UNITS, (top - int(y)) / UNITS, int(layer)) for name, layer, *_, x, y in pins]


def signal(name):
    """The name of a register as it is in the source, such as pool_u0.in_data_r[3][7]."""
    name = name.split("/")[-1].removesuffix("_")
    name = re.sub(r"gen_convolver_(\d)__convolver_u_", r"gen_convolver[\1].convolver_u.", name)
    name = re.sub(r"^((?:dram_[io]_driver|sram_driver|buffer_manager|pool)_u\d?)_", r"\1.", name)
    base, _, index = name.partition("_reg")
    return base + "".join(f"[{n}]" for n in re.findall(r"\d+", index))


def cell_order(cells):
    """Canonical cell order (top-to-bottom, left-to-right, then name), excluding filler and RAM."""
    return sorted(
        (name for name, (kind, *_) in cells.items() if not kind.startswith("FILL") and "ram_sync" not in kind),
        key=lambda name: (-round(cells[name][2] * UNITS), round(cells[name][1] * UNITS), name),
    )


def pack(version, folder, kinds, via_names):
    """Pack a design as a JSON header after its length, and then these numbers for each:

    - rail: x, y, length, and width
    - cell, in order of y and then x: rows and sites since the last one, type and orientation,
      group, and bit + 1
    - net: how many pins, wires, and vias; the port + 1; whether its first pin drives it;
      (cell since the last one, pin) of each pin; (layer and direction, x and y since the
      last point, length) of each wire; and (type, x and y since the last point) of each via

    Bits 5 and 6 of the layer and direction are for the ends of wires that are flush.
    """
    path = folder / f"{version}.def.gz"
    (width, height), cells, nets = read_def(path)
    top = round(height * UNITS)
    parts, places = sort_all(version, cells, nets)
    image_ram = [
        [x, max(0, height - y - RAM[1]), min(RAM[0], width - x), min(RAM[1], height - y)]
        for kind, x, y, _ in cells.values()
        if "ram_sync" in kind
    ]  # x, y, width, and height
    cells = {name: cell for name, cell in cells.items() if cell[0] in kinds}

    placed = []
    for name in cell_order(cells):
        kind, x, y, orientation = cells[name]
        block, stage, lane, bit = places.get(name, ("", "", -1, -1))
        group = parts[name], block, stage, lane
        placed.append((top - round(y * UNITS) - ROW, round(x * UNITS), name, kind, orientation, group, bit))
    index = {cell[2]: i for i, cell in enumerate(placed)}
    ram = {name for name in parts if name not in index}
    left, upper = min(cell[1] for cell in placed), placed[0][0]
    groups = sorted({cell[5] for cell in placed}, key=lambda g: (PARTS.index(g[0]), *g[1:]))
    out, ports = Pack(), []

    def point(x, y):
        x, y = int(x), top - int(y)
        assert x % STEP == y % STEP == 0
        return x // STEP, y // STEP

    with gzip.open(path, "rt") as file:
        def_text = file.read()
    rails, routed = read_nets(path, text=def_text)
    for size, x1, y1, x2, y2 in rails:
        (a, b), (c, _) = point(x1, y1), point(x1 if x2 == "*" else x2, y1 if y2 == "*" else y2)
        for number in (min(a, c), b, abs(c - a), int(size) // STEP):
            out.add(number)
    row = site = 0
    for y, x, _, kind, orientation, group, bit in placed:
        assert (y - upper) % ROW == (x - left) % SITE == 0
        new_row, new_site = (y - upper) // ROW, (x - left) // SITE
        out.add(new_row - row)
        out.add(new_site - site if new_row == row else new_site)
        out.add(kinds.index(kind) * 4 + ORIENTATIONS.index(orientation))
        out.add(groups.index(group))
        out.add(bit + 1)
        row, site = new_row, new_site

    outputs = ("Z", "ZN", "Q", "QN", "CO")
    ordered = []
    for pins, routes in routed:
        port = next((pin for name, pin in pins if name == "PIN"), None)
        inside = [
            (pin in outputs or (pin == "S" and cells[name][0].startswith(("FA", "HA"))), index[name], pin)
            for name, pin in pins
            if name in index
        ]
        inside.sort(key=lambda pin: (not pin[0], pin[1]))
        if inside:
            ordered.append((inside, port, routes, any(name in ram for name, _ in pins)))
    ordered.sort(key=lambda net: net[0][0][1])
    counts = collections.Counter()
    last, at = 0, (0, 0)
    for pins, port, routes, _ in ordered:
        wires, vias, seen = [], [], set()
        for layer, x1, y1, x2, y2, via, flush in routes:
            start = point(x1, y1)
            end = point(x1 if x2 in ("", "*") else x2, y1 if y2 in ("", "*") else y2)
            if x2:
                (a, b), (c, d) = sorted((start, end))
                assert a == c or b == d
                if start > end:
                    flush = flush >> 1 | (flush & 1) << 1
                wires.append((int(layer) * 2 + (a == c) + flush * 32, a, b, c - a + d - b))
            if via and (via, end) not in seen:
                seen.add((via, end))
                vias.append((via_names.index(via), *end))
        for number in (len(pins), len(wires), len(vias), 0 if port is None else len(ports) + 1, pins[0][0]):
            out.add(number)
        if port is not None:
            ports.append(port)
        for _, cell, pin in pins:
            out.signed(cell - last)
            out.add(pin_index(placed[cell][3], pin))
            last = cell
        for code, x, y, length in wires:
            out.add(code)
            out.signed(x - at[0])
            out.signed(y - at[1])
            out.add(length)
            at = x, y
        for code, x, y in vias:
            out.add(code)
            out.signed(x - at[0])
            out.signed(y - at[1])
            at = x, y
        counts.update(nets=1, wires=len(wires), vias=len(vias), pins=len(pins))
    places = {net[1]: i for i, net in enumerate(ordered) if net[1] is not None}
    header = {
        "size": [width, height],
        "origin": [left / UNITS, upper / UNITS],
        "cells": len(placed),
        "rails": len(rails),
        "power": read_power(path, top, text=def_text) | {"stacks": read_stacks(def_text, top)},
        "patches": read_patches(def_text, top),
        **({"block": image_ram[0]} if image_ram else {}),
        **counts,
        "groups": groups,
        "ports": ports,
        "places": [
            [name, x, y, places.get(name, -1), layer]
            for name, x, y, layer in read_pins(path, top, text=def_text)
        ],
        "ram": [i for i, net in enumerate(ordered) if net[3]],
        "signals": [signal(name) for _, _, name, kind, *_ in placed if kind.startswith("DFF")],
    }
    text = json.dumps(header, separators=(",", ":")).encode()
    data = gzip.compress(struct.pack("<I", len(text)) + text + out, 9, mtime=0)
    (OUTPUT / version).mkdir(parents=True, exist_ok=True)
    (OUTPUT / version / "gates.bin").write_bytes(data)
    print(f"{version}: {dict(counts)}, {len(placed)} cells, {len(text) + len(out):,} bytes, {len(data):,} compressed")


@functools.cache
def pin_index(kind, pin):
    return PINS[kind].index(pin)


PINS = {}

if __name__ == "__main__":
    sys.setrecursionlimit(200_000)
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    source = Path(sys.argv[1])
    used = set()
    for design in ("rtl", "hls"):
        used |= {cell[0] for cell in read_def(source / f"{design}.def.gz")[1].values()}
    used = {kind for kind in used if "ram_sync" not in kind and not kind.startswith("FILL")}
    license_notice, library, fillers, via_shapes = read_library(source, used)
    PINS.update({kind: [*cell["pins"], *(p for p in CLOCK_PINS if p not in cell["pins"])] for kind, cell in library.items()})
    print(f"{len(library)} types of cells, which all match their netlists")
    data = {
        "license": license_notice,
        "layers": [*LAYERS.values()],
        "cells": library,
        "fillers": fillers,
        "vias": [*via_shapes.values()],
    }
    (OUTPUT / "cells.json").write_text(json.dumps(data, separators=(",", ":")) + "\n")
    for design in ("rtl", "hls"):
        pack(design, source, [*library], [*via_shapes])
