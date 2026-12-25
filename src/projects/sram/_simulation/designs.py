"""What gds.py needs to know about each SRAM: its nets' names, and the transistors in the schematics."""

from collections.abc import Iterator
from typing import NamedTuple

# Its type, gate, and the two ends of its channel. Transistors in parallel count as one.
type Device = tuple[str, str | int, tuple]


class Design(NamedTuple):
    # Netlist names, and what the page calls them. The first that matches is used. The copy in the
    # schematics has no place after its name.
    renames: list[tuple[str, str]]
    # The transistors in each schematic: type, gate, and the ends of the channel. The page's names
    # for these can be the same in several copies, which are all included.
    circuits: dict[str, dict[str, list[Device]]]
    # The wires to label in the layout of each: a name to find a place for, or name, x, y, vertical
    labels: dict[str, list]
    # Nets between two transistors in series that are in the opposite order from the netlist, which
    # makes no difference to the circuit
    swapped: str = ""
    whole_gates: bool = False  # draw gates across the breaks between transistors, where they are still wires
    margin: int = 0  # to add to each end of the transistors
    rows: tuple[str, ...] = ()  # circuits with everything in the same row as one box
    parts: tuple[str, ...] = ()  # cells to give the places of
    bit_cell: str = ""  # the cell to give the places of by word line and column


SUPPLIES = [(r"gnd!", "GND"), (r"vdd!", "VDD")]
CELL = r"XI0/XI(\d+)/"
FINAL_RENAMES = [
    *SUPPLIES,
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

FINAL_CIRCUITS: dict[str, dict[str, list[Device]]] = {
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

FINAL_LABELS = {
    "nand_decoder": [*INPUTS, "WWLn7", "WWL7"],
    "sense_amp": ["CLKnSA", "RD0", "SAoa", "SAob", "DR0"],
    "nor_latch": ["SAoa", "SAob", "SAqn", "DR0"],
    "write_driver": ["DW0", "DWn0", "sel0", "WBLn0", "WBL0"],
    "read_path": ["CLKn", "RBLn0", "RBL0", "ARn0", "RD0"],
    # Only in the viewer
    "cell": ["WWL0", "RWL0", "WBL0", "WBLn0", "RBLn0", "Q", "Qn"],
    "read_decoder": ["AR1", "AR2", "AR3", "RWLn7", "RWL7"],
}


def flip_flop_renames() -> Iterator[tuple[str, str]]:
    """Each output bit has two latches, which have four NAND gates each."""
    for bit, (cell, second) in enumerate((("XI35", "net374"), ("XI36", "net377"))):
        at = f"@{bit}" if bit else ""
        yield from ((f"{cell}/net9", f"FFen1{at}"), (f"{cell}/net11", f"FFen2{at}"), (f"{cell}/net7", f"FFmid{at}"))
        for latch, inverse in ((1, f"{cell}/net2"), (2, second)):
            at = f"@{bit} {latch}" if (bit, latch) != (0, 1) else ""
            yield from ((inverse, f"FFqn{at}"), (f"{cell}/XI{latch - 1}/net8", f"FFsn{at}"), (f"{cell}/XI{latch - 1}/net12", f"FFrn{at}"))
            for i, gate in enumerate("SRQN"):
                yield f"{cell}/XI{latch - 1}/XI{i}/net10", f"FFmid{gate}{at}"


# There are two write column decoders in parallel, and each has a half for WBLn and one for WBL.
WRITE = r"XI3[78]/"
ORIGINAL_RENAMES = [
    *SUPPLIES,
    (r"WBLB(\d)", r"WBLn\1"),
    (r"(RBLn|WWL|RWL)<(\d)>", r"\1\2"),
    (r"net100", "RD0"),
    (r"net104", "RD1"),
    (r"XI7/ARn", "ARn0"),
    (r"XI1/net(\d)", r"ARn\1"),
    (r"XI2/net9", "AWn1"),
    (r"XI2/net10", "AWn2"),
    (r"XI2/net11", "AWn3"),
    (r"XI2/WWL(\d)_IN", r"WWL\1in"),
    (WRITE + r"XI2[23]/AWn", "AWn0"),
    (WRITE + r"XI2[23]/WENBn", "WENBn"),
    *((f"{WRITE}XI22/net{net}", f"WBLn{i}mid") for i, net in enumerate((110, 117, 168, 169))),
    *((f"{WRITE}XI23/net{net}", f"WBL{i}mid") for i, net in enumerate((110, 117, 168, 169))),
    *((f"{WRITE}net{i}", name) for i, name in enumerate(("DW0inv", "DW1inv", "WBL0drv", "WBL1drv", "WBLn0drv", "WBLn1drv"), 1)),
    *flip_flop_renames(),
    (CELL + "net30", "stack@{}"),
    (CELL + "(Qn?)", r"\2@{}"),
]


def both(gate: str, n: tuple[str, str], p: tuple[str, str]) -> list[Device]:
    return [("p", gate, p), ("n", gate, n)]


def inverter(data: str, out: str) -> list[Device]:
    return both(data, ("GND", out), ("VDD", out))


def write_half(key: str, line: str) -> dict[str, list[Device]]:
    """Two pass gates in series, from the driver to a write bit line"""
    drv, mid = f"{line}drv", f"{line}mid"
    return {
        f"PU{key}": [("p", "AWn0", ("VDD", line))],
        f"AP{key}": [("n", "AWn0", (line, mid)), ("p", "AW0", (line, mid))],
        f"WP{key}": [("n", "WENBn", (drv, mid)), ("p", "WENB", (drv, mid))],
    }


def latch_nand(key: str, top: str, bottom: str, out: str, mid: str) -> dict[str, list[Device]]:
    """The gates of its pull-down transistors, from the output to ground"""
    return {
        f"{key}PA": [("p", top if key == "Q" else bottom, ("VDD", out))],
        f"{key}PB": [("p", bottom if key == "Q" else top, ("VDD", out))],
        f"{key}T": [("n", top, (out, mid))],
        f"{key}B": [("n", bottom, ("GND", mid))],
    }


def latch(data: str, enable: str, out: str, at: str = "") -> dict[str, list[Device]]:
    sn, rn, qn = f"FFsn{at}", f"FFrn{at}", f"FFqn{at}"
    return {
        **latch_nand("S", enable, data, sn, f"FFmidS{at}"),
        **latch_nand("R", enable, sn, rn, f"FFmidR{at}"),
        **latch_nand("Q", sn, qn, out, f"FFmidQ{at}"),
        **latch_nand("N", rn, out, qn, f"FFmidN{at}"),
    }


def together(devices: dict[str, list[Device]]) -> list[Device]:
    return [device for group in devices.values() for device in group]


FIRST_LATCH = latch("RD0", "FFen1", "FFmid")
ORIGINAL_CIRCUITS: dict[str, dict[str, list[Device]]] = {
    "cell": {
        "PL": [("p", "Q", ("VDD", "Qn"))],
        "NL": [("n", "Q", ("GND", "Qn"))],
        "PR": [("p", "Qn", ("VDD", "Q"))],
        "NR": [("n", "Qn", ("GND", "Q"))],
        "M4": [("n", "WWL0", ("Qn", "WBLn0"))],
        "M5": [("n", "WWL0", ("Q", "WBL0"))],
        "RA": [("n", "RWL0", ("RBLn0", "stack"))],
        "RD": [("n", "Q", ("GND", "stack"))],
    },
    "row_decoder_write": {
        "PP": [("p", "WENB", ("WWL0in", "WWL0"))],
        "ND": [("n", "WENB", ("GND", "WWL0"))],
        "PU": [("p", "CLK", ("VDD", "WWL0in"))],
        **{f"N{i}": [("n", f"AW{i}", ("GND", "WWL0in"))] for i in (1, 2, 3)},
    },
    "row_decoder_read": {
        "PU": [("p", "CLKn", ("VDD", "RWL0"))],
        **{f"N{i}": [("n", f"AR{i}", ("GND", "RWL0"))] for i in (1, 2, 3)},
    },
    "full_write_col_decoder_power": {
        **write_half("n", "WBLn0"),
        "I1n": inverter("DW0", "WBLn0drv"),
        **write_half("t", "WBL0"),
        "I2t": inverter("DW0inv", "WBL0drv"),
        "I1t": inverter("DW0", "DW0inv"),
    },
    "full_read_col_decoder": {
        "PRE": [("p", "CLKn", ("VDD", "RBLn0"))],
        "INV": inverter("RBLn0", "RBL0"),
        "MUX0": [("n", "ARn0", ("RBL0", "RD0"))],
        "MUX2": [("n", "AR0", ("RBL2", "RD0"))],
    },
    "dflipflop": {
        "I1": inverter("CLK", "FFen1"),
        "I2": inverter("FFen1", "FFen2"),
        "L1": together(FIRST_LATCH),
        "L2": together(latch("FFmid", "FFen2", "DR0", "@0 2")),
    },
    "latch": FIRST_LATCH,
    "inverter": {"P": [("p", "CLK", ("VDD", "FFen1"))], "N": [("n", "CLK", ("GND", "FFen1"))]},
}

ORIGINAL_LABELS = {
    "cell": [
        ("WWL0", 7938, 1369, False),
        ("RWL0", 8110, 1648, False),
        ("WBL0", 7789, 1606, False),
        ("WBLn0", 7976, 1438, False),
        ("RBLn0", 7976, 1690, False),
        ("Q", 8212, 1564, False),
        ("Qn", 8143, 1354, False),
    ],
    "row_decoder_write": [
        ("CLK", 8149, 892, False),
        ("AW1", 7873, 724, False),
        ("AW2", 7873, 640, False),
        ("AW3", 8146, 640, False),
        ("WENB", 7849, 976, False),
        ("WWL0", 8144, 1102, False),
    ],
    "row_decoder_read": [
        ("CLKn", 8119, 3244, False),
        ("AR1", 7873, 3328, False),
        ("AR2", 7873, 3412, False),
        ("AR3", 8146, 3412, False),
        ("RWL0", 7985, 3370, False),
    ],
    "full_write_col_decoder_power": [
        ("WENB", 1132, 1559, True),
        ("WENBn", 1329, 1518, True),
        ("AW0", 1186, 1529, True),
        ("AWn0", 1303, 1648, False),
        ("WBL0", 1508, 1606, False),
        ("WBLn0", 1509, 1438, False),
    ],
    "full_read_col_decoder": [
        ("CLKn", 8746, 1648, False),
        ("RBLn0", 8700, 1690, False),
        ("RBL0", 8747, 1438, False),
        ("ARn0", 8746, 1396, False),
        ("RD0", 8937, 1533, True),
    ],
    "dflipflop": [
        ("RD0", 9056, 2082, False),
        ("CLK", 9152, 1564, False),
        ("DR0", 9145, 1102, False),
    ],
    "latch": [
        ("RD0", 9056, 2082, False),
        ("FFen1", 9159, 1984, False),
        ("FFsn", 9285, 2094, False),
        ("FFrn", 9285, 1706, False),
        ("FFmid", 9474, 2026, False),
        ("FFqn", 9472, 1774, False),
    ],
    "inverter": [
        ("CLK", 9152, 1564, False),
        ("FFen1", 9160, 1522, False),
        ("VDD", 9196, 1606, False),
        ("GND", 9050, 1606, False),
    ],
}

DESIGNS = {
    "original": Design(
        ORIGINAL_RENAMES,
        ORIGINAL_CIRCUITS,
        ORIGINAL_LABELS,
        swapped=r"XI3[56]/XI[01]/XI[013]/net10",
        whole_gates=True,
        margin=14,
        rows=("dflipflop",),
        parts=("full_write_col_decoder_power", "full_read_col_decoder", "dflipflop"),
        bit_cell="bitcell_8t_vanilla",
    ),
    "final": Design(FINAL_RENAMES, FINAL_CIRCUITS, FINAL_LABELS),
}
