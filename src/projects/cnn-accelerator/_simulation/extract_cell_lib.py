"""Standard-cell GDSII, SPICE, and LEF library extraction for extract_gates.py."""

import collections
import hashlib
import itertools
import re
import struct

from extract_layout import read_lef

HEIGHT = 1400  # of a cell in nm
LAYERS = {1: "diffusion", 9: "poly", 10: "contact", 11: "metal1"}  # in the GDS files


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
