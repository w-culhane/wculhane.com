"""Makes layout-final.json from the redesigned SRAM's GDS and netlist. It needs gdstk, and the build doesn't run it.

    python gds.py sram_vanilla.gds sram_vanilla.cdl layout-final.json

The wires are traced through the layout and matched to the netlist, which gives them their names.
"""

import itertools
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

import gdstk

# GDS layer numbers in FreePDK3
RAIL, ACTIVE, GATE, GATE_CUT = 0, 3, 4, 5
BREAK = 6  # a dummy gate that separates the transistors on either side
NMOS, PMOS, GATE_CONTACT = 7, 8, 11
# Each metal's layer, and the vias drawn on it
METALS = {
    "contact": ("Contacts", 9, [1]),
    "m0": ("Metal 0", 12, [10, 11]),
    "m1": ("Metal 1", 14, [13]),
    "m2": ("Metal 2", 16, [15]),
    "m3": ("Metal 3", 18, [17]),
}
SCALE = 2000  # 0.5 nm units from microns
CONDUCTORS = {"bpr": RAIL, **{name: layer for name, (_, layer, _) in METALS.items()}}
# The two layers that each kind of via joins
VIAS = {1: ("bpr", "contact"), 10: ("contact", "m0"), 11: ("gate", "m0"), 13: ("m0", "m1"), 15: ("m1", "m2"), 17: ("m2", "m3")}

type Box = tuple[int, int, int, int]
# Its type, gate, and the two ends of its channel. Transistors in parallel count as one.
type Device = tuple[str, str | int, tuple]

# Netlist names, and what the page calls them. The first that matches is used. The copy in the
# schematics has no place after its name.
CELL = r"XI0/XI(\d+)/"
RENAMES = [
    (r"gnd!", "GND"),
    (r"vdd!", "VDD"),
    (r"CKB", "CLKnSA"),
    (r"AR0Q", "AR0q"),
    (r"WBLB(\d)", r"WBLn\1"),
    (r"(RBLn|WWL|RWL)<(\d)>", r"\1\2"),
    (r"net100", "RD0"),
    (r"net104", "RD1"),
    (r"XI7/ARn", "ARn0"),
    (r"XI2/AWb(\d)", r"AWn\1"),
    (r"XI1/ARb(\d)", r"ARn\1"),
    (r"XI2/WEN", "WENBn"),
    (r"XI2/x(\d)", r"WWLn\1"),
    (r"XI1/x(\d)", r"RWLn\1"),
    (r"XI2/([abc])(\d)", r"WWL\2mid\1"),
    (r"XI1/([ab])(\d)", r"RWL\2mid\1"),
    (r"XI37/an", "AWn0"),
    (r"XI37/dn(\d)", r"DWn\1"),
    (r"XI37/s(\d)", r"sel\1"),
    (r"XI37/s(\d)p(\d)", r"sel\1mid\2"),
    (r"XI37/mb(\d)", r"WBLn\1low"),
    (r"XI37/m(\d)", r"WBL\1low"),
    (r"XI40/(\w+)", r"AL\1"),
    (r"XI35/(\w+)", r"SA\1"),
    (r"XI36/(\w+)", r"SA\1@1"),
    (CELL + "net30", "stack@{}"),
    (CELL + "(Qn?)", r"\2@{}"),
]

# The transistors in each schematic: type, gate, and the ends of the channel
INPUTS = ["AW1", "AW2", "AW3", "WENBn"]
STACK = ["WWLn7", "WWL7mida", "WWL7midb", "WWL7midc", "GND"]


def nand(key: str, data: str, out: str) -> dict[str, list[Device]]:
    return {
        f"{key}PA": [("p", data, ("VDD", out))],
        f"{key}PB": [("p", "sel0", ("VDD", out))],
        f"{key}T": [("n", "sel0", (out, f"{out}low"))],
        f"{key}B": [("n", data, ("GND", f"{out}low"))],
    }


def nor(key: str, data: str, other: str, out: str, between: str) -> dict[str, list[Device]]:
    return {
        f"{key}PA": [("p", data, ("VDD", between))],
        f"{key}PB": [("p", other, (between, out))],
        f"{key}NA": [("n", data, ("GND", out))],
        f"{key}NB": [("n", other, ("GND", out))],
    }


NOR_LATCH = {**nor("q", "SAoa", "SAqn", "DR0", "SAs1"), **nor("n", "SAob", "DR0", "SAqn", "SAs2")}

CIRCUITS: dict[str, dict[str, list[Device]]] = {
    "nand_decoder": {
        **{f"P{i}": [("p", name, ("VDD", "WWLn7"))] for i, name in enumerate(INPUTS)},
        **{f"N{i}": [("n", name, (STACK[i], STACK[i + 1]))] for i, name in enumerate(INPUTS)},
        "INV": [("p", "WWLn7", ("VDD", "WWL7")), ("n", "WWLn7", ("GND", "WWL7"))],
    },
    "sense_amp": {
        "TAIL": [("p", "CLKnSA", ("VDD", "SAt"))],
        "IN": [("p", "RD0", ("SAt", "SAxa"))],
        "REF0": [("p", "GND", ("SAt", "SAr1"))],
        "REF1": [("p", "GND", ("SAr1", "SAr2"))],
        "REF2": [("p", "GND", ("SAr2", "SAxb"))],
        "PA": [("p", "SAob", ("SAxa", "SAoa"))],
        "PB": [("p", "SAoa", ("SAxb", "SAob"))],
        "NA": [("n", "SAob", ("GND", "SAoa"))],
        "NB": [("n", "SAoa", ("GND", "SAob"))],
        "RXA": [("n", "CLKnSA", ("GND", "SAxa"))],
        "RA": [("n", "CLKnSA", ("GND", "SAoa"))],
        "RXB": [("n", "CLKnSA", ("GND", "SAxb"))],
        "RB": [("n", "CLKnSA", ("GND", "SAob"))],
        "LATCH": [device for devices in NOR_LATCH.values() for device in devices],
    },
    "nor_latch": NOR_LATCH,
    "write_driver": {**nand("n", "DW0", "WBLn0"), **nand("t", "DWn0", "WBL0")},
    "read_path": {
        "PRE": [("p", "CLKn", ("VDD", "RBLn0"))],
        "INV": [("p", "RBLn0", ("VDD", "RBL0")), ("n", "RBLn0", ("GND", "RBL0"))],
        "MUX0": [("n", "ARn0", ("RBL0", "RD0"))],
        "MUX2": [("n", "AR0q", ("RBL2", "RD0"))],
    },
    # These have no schematic, and only say where to label the wires.
    "cell": {"all": [("n", "WWL0", ("Qn", "WBLn0")), ("n", "WWL0", ("Q", "WBL0")), ("p", "Qn", ("Q", "VDD")), ("n", "RWL0", ("RBLn0", "stack"))]},
    "read_decoder": {"all": [("p", "AR1", ("RWLn7", "VDD")), ("n", "AR3", ("GND", "RWL7midb")), ("n", "RWLn7", ("GND", "RWL7"))]},
}


def combine(a: list, b: list, how: str) -> list:
    return gdstk.boolean(a, b, how, precision=1e-5)


# The wires to label in the layout of each
LABELS = {
    "nand_decoder": [*INPUTS, "WWLn7", "WWL7"],
    "sense_amp": ["CLKnSA", "RD0", "SAoa", "SAob", "DR0"],
    "nor_latch": ["SAoa", "SAob", "SAqn", "DR0"],
    "write_driver": ["DW0", "DWn0", "sel0", "WBLn0", "WBL0"],
    "read_path": ["CLKn", "RBLn0", "RBL0", "ARn0", "RD0"],
    # Only in the viewer
    "cell": ["WWL0", "RWL0", "WBL0", "WBLn0", "RBLn0", "Q", "Qn"],
    "read_decoder": ["AR1", "AR2", "AR3", "RWLn7", "RWL7"],
}


def rects(shapes: list) -> list[list[int]]:
    """Merged and cut into [x, y, width, height], with the GDS y axis along the page."""
    out = set()
    for shape in combine(shapes, [], "or"):
        levels = sorted({round(y, 5) for y in shape.points[:, 1]})
        for low, high in itertools.pairwise(levels):
            for part in combine([shape], [gdstk.rectangle((-99, low), (99, high))], "and"):
                (left, _), (right, _) = part.bounding_box()
                box = (low, left, high - low, right - left)
                out.add(tuple(round(v * SCALE) for v in box))
    return [list(box) for box in sorted(out)]


def overlap(a: Box, b: Box) -> bool:
    return a[0] < b[0] + b[2] and b[0] < a[0] + a[2] and a[1] < b[1] + b[3] and b[1] < a[1] + a[3]


def share_edge(a: Box, b: Box) -> bool:
    across = min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0])
    along = min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1])
    return min(across, along) >= 0 and max(across, along) > 0


class Wires:
    """Shapes on every layer, joined into nets."""

    def __init__(self, layers: dict[str, list[list[int]]]) -> None:
        self.shapes = [(name, tuple(box)) for name, boxes in layers.items() for box in boxes]
        self.on: dict[str, list[int]] = defaultdict(list)
        for i, (name, _) in enumerate(self.shapes):
            self.on[name].append(i)
        self.parent = list(range(len(self.shapes)))
        for ids in self.on.values():
            for a, b in itertools.combinations(ids, 2):
                if share_edge(self.shapes[a][1], self.shapes[b][1]):
                    self.join(a, b)

    def net(self, i: int) -> int:
        while self.parent[i] != i:
            self.parent[i] = i = self.parent[self.parent[i]]
        return i

    def join(self, a: int, b: int) -> None:
        self.parent[self.net(a)] = self.net(b)

    def under(self, name: str, box: Box) -> list[int]:
        return [i for i in self.on[name] if overlap(self.shapes[i][1], box)]


def extract(on: dict[int, list], gates: list, fins: dict[str, list]) -> tuple[Wires, dict[Device, list[Box]]]:
    """The nets, and the transistors with the places where their gates cross fins."""
    layers = {name: rects(on[layer]) for name, layer in CONDUCTORS.items()}
    layers["gate"] = rects(gates)
    # Dummy gates cut the fins too.
    channels = {kind: rects(combine(shapes, on[GATE], "not")) for kind, shapes in fins.items()}
    wires = Wires({**layers, **channels})
    for via, ends in VIAS.items():
        for hole in rects(on[via]):
            touching = [wires.under(end, tuple(hole)) for end in ends]
            if not all(touching):
                raise ValueError(f"Via with nothing on one side: {via} at {hole}")
            for i in itertools.chain(*touching):
                wires.join(i, touching[0][0])
    for kind in fins:
        for i in wires.on[kind]:
            for contact in wires.under("contact", wires.shapes[i][1]):
                wires.join(i, contact)

    crossings = []
    for kind, shapes in fins.items():
        for box in map(tuple, rects(combine(gates, shapes, "and"))):
            ends = [i for i in wires.on[kind] if share_edge(wires.shapes[i][1], box)]
            crossings.append((kind, box, wires.under("gate", box)[0], sorted(ends, key=lambda i: wires.shapes[i][1][1])))
    # A transistor with four fins has them in two pairs. Between two gates in series nothing
    # connects the pairs, but they are at the same voltage.
    contacted = {i for kind in fins for i in wires.on[kind] if wires.under("contact", wires.shapes[i][1])}
    rows = defaultdict(list)
    for kind, box, gate, ends in crossings:
        if len(ends) == 2:
            rows[kind, box[1], gate].append((box, ends))
    pairs = [
        (ends, ends2)
        for row in rows.values()
        for (box, ends), (box2, ends2) in itertools.combinations(row, 2)
        if abs(box[0] - box2[0]) < 150
    ]
    joined = True
    while joined:
        joined = False
        for ends, ends2 in pairs:
            for a, b in ((0, 1), (1, 0)):
                apart = wires.net(ends[b]) != wires.net(ends2[b])
                if apart and wires.net(ends[a]) == wires.net(ends2[a]) and not {ends[b], ends2[b]} & contacted:
                    wires.join(ends[b], ends2[b])
                    joined = True

    devices: dict[Device, list[Box]] = defaultdict(list)
    for kind, box, gate, ends in crossings:
        if len(ends) == 2:
            devices[kind, wires.net(gate), tuple(sorted(map(wires.net, ends)))].append(box)
    # Fins can run on past the last wire, under a gate that then has nothing, or the same wire, on
    # its other side.
    while True:
        uses = Counter(net for _, gate, ends in devices for net in (gate, *ends))
        loose = [device for device in devices if any(uses[end] == 1 for end in device[2]) or len(set(device[2])) == 1]
        if not loose:
            return wires, devices
        for device in loose:
            del devices[device]


def read_netlist(path: Path) -> list[Device]:
    """The transistors in the netlist, without its hierarchy."""
    cells: dict[str, tuple[list[str], list[list[str]]]] = {}
    lines: list[list[str]] = []
    for line in re.sub(r"\n\+", " ", path.read_text(encoding="utf-8")).splitlines():
        words = line.split()
        if words and words[0] == ".subckt":
            lines = []
            cells[words[1]] = (words[2:], lines)
        elif words and words[0][0] in "MX":
            lines.append(words)

    devices: dict[Device, None] = {}

    def expand(cell: str, prefix: str, names: dict[str, str]) -> None:
        def name(net: str) -> str:
            return net if net.endswith("!") else names.get(net, prefix + net)

        for word, *nets, kind in cells[cell][1]:
            nets = [name(net) for net in nets]
            if word[0] == "M":
                a, gate, b = nets
                devices[kind[0], gate, tuple(sorted((a, b)))] = None
            else:
                expand(kind, f"{prefix}{word}/", dict(zip(cells[kind][0], nets, strict=True)))

    expand("sram_vanilla", "", {})
    return list(devices)


def match(layout: list[Device], netlist: list[Device], pins: dict[int, str]) -> dict[int, str]:
    """The netlist's name for each net in the layout.

    Each net is told apart by the transistors on it and the nets those lead to, starting from the
    pins. Any that are still alike, such as two stacks in parallel, can go either way.
    """
    marks: list[dict] = [dict(pins), {name: name for name in pins.values()}]
    count = 0
    while True:
        alike: list[dict] = []
        for side, devices in enumerate((layout, netlist)):
            around = defaultdict(list)
            for kind, gate, (a, b) in devices:
                ma, mg, mb = (marks[side].get(net, "") for net in (a, gate, b))
                around[gate].append((kind, "gate", *sorted((ma, mb))))
                around[a].append((kind, "end", mg, mb))
                around[b].append((kind, "end", mg, ma))
            marks[side] = {net: str(hash((marks[side].get(net), *sorted(near)))) for net, near in around.items()}
            alike.append(defaultdict(list))
            for net, mark in marks[side].items():
                alike[side][mark].append(net)
        if Counter(marks[0].values()) != Counter(marks[1].values()):
            raise ValueError("The layout doesn't match the netlist")
        if len(alike[0]) > count:
            count = len(alike[0])
            continue
        # Nothing new was told apart, so pick one of the first few that are alike.
        rest = [(min(nets), mark) for mark, nets in alike[0].items() if len(nets) > 1]
        if not rest:
            break
        first, mark = min(rest)
        marks[0][first] = marks[1][min(alike[1][mark])] = "picked"
    names = {nets[0]: alike[1][mark][0] for mark, nets in alike[0].items()}
    if {(kind, names[gate], tuple(sorted((names[a], names[b])))) for kind, gate, (a, b) in layout} != set(netlist):
        raise ValueError("The layout doesn't match the netlist")
    return names


def page_name(name: str) -> str:
    for pattern, new in RENAMES:
        if found := re.fullmatch(pattern, name):
            cell = int(found[1]) if new.endswith("{}") else 0
            return found.expand(new).format(f"{cell // 4} {cell % 4}").removesuffix("@0 0")
    return name


def place_labels(nets: dict, vias: dict[str, list[Box]], devs: dict[str, dict[str, list[Box]]]) -> dict:
    """Where to write the names of the wires, each on the top layer there: name, x, y, vertical."""
    order = ["contact", "gate", *list(METALS)[1:]]
    shapes = {layer: [box for net in nets.values() for box in net.get(layer, [])] for layer in order}
    labels: dict[str, list] = {}
    for part, wanted in LABELS.items():
        # MUX2 is in another column, outside the picture.
        boxes = [box for key, found in devs[part].items() if key != "MUX2" for box in found]
        left, top = min(x for x, _, _, _ in boxes) - 45, min(y for _, y, _, _ in boxes) - 45
        right, bottom = max(x + w for x, _, w, _ in boxes) + 45, max(y + h for _, y, _, h in boxes) + 45
        labels[part] = []
        for name in wanted:
            text = "DRn" if name == "SAqn" else name.removeprefix("SA").removesuffix("SA")
            length = 11 * len(text) + 8
            spots = []
            for level, layer in enumerate(order):
                above = [*vias.get(layer, []), *itertools.chain(*(shapes[other] for other in order[level + 1 :]))]
                for x, y, w, h in nets[name].get(layer, []):
                    vertical = h > w
                    tw, th = (18, length) if vertical else (length, 18)
                    x0, x1 = max(x, left), min(x + w, right) - tw
                    y0, y1 = max(y, top), min(y + h, bottom) - th
                    for sx in range(x0, x1 + 1, 6) if not vertical else [x + (w - tw) // 2]:
                        for sy in range(y0, y1 + 1, 6) if vertical else [y + (h - th) // 2]:
                            spot = (sx, sy, tw, th)
                            if sx < left or sy < top or sx > x1 + 1 or sy > y1 + 1 or min(w, h) < 20:
                                continue
                            if not any(overlap(spot, other) for other in above):
                                cx, cy = sx + tw // 2, sy + th // 2
                                away = abs(cx - (left + right) / 2) + abs(cy - (top + bottom) / 2)
                                spots.append((vertical, away, cx, cy))
            if spots:
                vertical, _, x, y = min(spots)
                labels[part].append([name, x, y, int(vertical)])
            else:
                print(f"No room for {name} in {part}")
    return labels


def convert(gds: Path, cdl: Path) -> dict:
    top = next(cell for cell in gdstk.read_gds(gds).cells if cell.name == "sram_vanilla")
    (left, low), (right, high) = top.bounding_box()
    on: dict[int, list] = {}
    for shape in top.get_polygons():
        on.setdefault(shape.layer, []).append(shape.translate(-left, -low))

    fins = {kind: combine(on[ACTIVE], on[implant], "and") for kind, implant in (("n", NMOS), ("p", PMOS))}
    # A gate without a contact is a dummy.
    gates, dummies = [], []
    for piece in combine(on[GATE], on[GATE_CUT] + on[BREAK], "not"):
        (gates if combine([piece], on[GATE_CONTACT], "and") else dummies).append(piece)
    dummies += combine(combine(on[GATE], on[BREAK], "and"), on[GATE_CUT], "not")

    layers = [
        {"id": "bpr", "name": "Power rails", "shapes": rects(on[RAIL])},
        {"id": "fin-n", "name": "NMOS fins", "shapes": rects(fins["n"])},
        {"id": "fin-p", "name": "PMOS fins", "shapes": rects(fins["p"])},
        {
            "id": "gate",
            "name": "Gates",
            "shapes": rects(gates),
            "dummy": rects(dummies),
            "nmos": [[x, y + 6, w, h - 12] for x, y, w, h in rects(combine(gates, fins["n"], "and"))],
            "pmos": [[x, y + 6, w, h - 12] for x, y, w, h in rects(combine(gates, fins["p"], "and"))],
        },
    ]
    for name, (title, metal, vias) in METALS.items():
        # Every via is drawn the same size.
        holes = [[round(x + w / 2) - 7, round(y + h / 2) - 7, 14, 14] for via in vias for x, y, w, h in rects(on[via])]
        layers.append({"id": name, "name": title, "shapes": rects(on[metal]), "vias": holes})

    wires, found = extract(on, gates, fins)
    pins = {}
    for label in top.get_labels(depth=0):
        x, y = round((label.origin[1] - low) * SCALE), round((label.origin[0] - left) * SCALE)
        layer = next(name for name, number in CONDUCTORS.items() if number == label.layer)
        pins[wires.net(wires.under(layer, (x - 1, y - 1, 2, 2))[0])] = label.text
    names = {net: page_name(name) for net, name in match(list(found), read_netlist(cdl), pins).items()}

    nets: dict[str, dict[str, list[Box]]] = defaultdict(lambda: defaultdict(list))
    for i, (layer, box) in enumerate(wires.shapes):
        if layer not in fins:
            net = wires.net(i)
            nets[names.setdefault(net, f"NC{len(names)}")][layer].append(box)

    placed: dict[Device, list[Box]] = {}
    for (kind, gate, ends), boxes in found.items():
        # The fins of one gate as one box, with some of the channel on each side of the gate
        merged: list[Box] = []
        for x, y, w, h in sorted(boxes, key=lambda box: (box[1], box[0])):
            if merged and merged[-1][1] == y - 23 and x - merged[-1][0] - merged[-1][2] < 100:
                merged[-1] = (merged[-1][0], y - 23, x + w - merged[-1][0], h + 46)
            else:
                merged.append((x, y - 23, w, h + 46))
        placed[kind, names[gate], tuple(sorted(names[end] for end in ends))] = merged
    devs = {
        part: {
            key: [box for kind, gate, ends in devices for box in placed[kind, gate, tuple(sorted(ends))]]
            for key, devices in circuit.items()
        }
        for part, circuit in CIRCUITS.items()
    }

    width, height = round((high - low) * SCALE), round((right - left) * SCALE)
    vias = {layer["id"]: layer.get("vias", []) for layer in layers}
    labels = place_labels(nets, vias, devs)
    return {"w": width, "h": height, "layers": layers, "devs": devs, "nets": dict(sorted(nets.items())), "labels": labels}


if __name__ == "__main__":
    gds, cdl, out = map(Path, sys.argv[1:])
    out.write_text(json.dumps(convert(gds, cdl), separators=(",", ":")) + "\n", encoding="utf-8")
