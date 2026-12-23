"""Files that the build makes from the SRAM layout, so that only what they are made from is committed."""

import json
import re
from pathlib import Path


def bounds(boxes: list[list[int]]) -> tuple[int, int, int, int]:
    """The [x, y, width, height] around a list of them."""
    x, y, w, h = zip(*boxes)
    left, top = min(x), min(y)
    return left, top, max(map(sum, zip(x, w))) - left, max(map(sum, zip(y, h))) - top


def sram_blocks(layout: dict) -> dict:
    """Where each block is. They overlap where one's routing crosses another, so this trims them to the cell array."""
    parts = layout["parts"]
    x, y, w, h = bounds([cell for row in layout["cells"] for cell in row])
    right, bottom = x + w, y + h
    _, write_top, _, write_height = bounds(parts["full_write_col_decoder_power"])
    read_left, read_top, read_width, read_height = bounds(parts["full_read_col_decoder"])
    _, flop_top, _, flop_height = bounds(parts["dflipflop"])
    edge = read_left + read_width
    return {
        "cell": [x, y, w, h],
        "row_decoder_write": [x, 0, w, y],
        "row_decoder_read": [x, bottom, w, layout["h"] - bottom],
        "full_write_col_decoder_power": [0, write_top, x, write_height],
        "full_read_col_decoder": [right, read_top, edge - right, read_height],
        "dflipflop": [edge, flop_top, layout["w"] - edge, flop_height],
    }


def sram_data() -> dict:
    """The SRAM layout as sram-layout.js reads it: shapes are SVG paths, and nets are flat lists of layer, x, y, width, height."""
    # This file is the only copy, since the scripts that made it from the GDS are gone. Its shapes
    # are [x, y, width, height] in units of 0.5 nm.
    layout = json.loads((Path(__file__).parent / "layout.json").read_text(encoding="utf-8"))
    order = ["bpr", "contact", "gate", "m0", "m1", "m2", "m3"]  # LAYER_OF in sram-layout.js
    for layer in layout["layers"]:
        for key in layer.keys() - {"id", "name"}:
            layer[key] = "".join(f"M{x} {y}h{w}v{h}h-{w}z" for x, y, w, h in layer[key])
    layout["layers"] = [{"d" if key == "shapes" else key: value for key, value in layer.items()} for layer in layout["layers"]]
    layout["devs"] = {part: {name: sum(boxes, []) for name, boxes in devices.items()} for part, devices in layout["devs"].items()}
    layout["nets"] = {
        net: [n for layer, boxes in shapes.items() for box in boxes for n in (order.index(layer), *box)]
        for net, shapes in layout["nets"].items()
    }
    layout["blocks"] = sram_blocks(layout)
    return layout


def sram_picture(layout: dict) -> str:
    """The SRAM layout with its blocks labeled, which sram-layout.js replaces with one that can be zoomed."""
    css = (Path(__file__).parents[1] / "sram.css").read_text(encoding="utf-8")
    colors = dict(re.findall(r"^(?:\.layer )?\.(ly-\S+|nmos|pmos|writes|reads|both) \{ (?:fill|--kind): (#\w+);", css, re.M))
    width, height = layout["w"], layout["h"]
    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="-60 -60 {width + 120} {height + 120}" width="1344" height="570">'
        '<rect x="-60" y="-60" width="100%" height="100%"/><g stroke="#000" stroke-width="9" paint-order="stroke">'
    ]
    for layer in layout["layers"]:
        for key in ("dummy", "d", "nmos", "pmos", "vias"):
            if key not in layer:
                continue
            name = {"d": f"ly-{layer['id']}", "dummy": "ly-dummy"}.get(key, key)
            fill = f' fill="{colors[name]}"' if name in colors else ""  # vias are black
            edge = "" if key == "d" and not layer["id"].startswith(("bpr", "fin")) else ' stroke="none"'
            out.append(f'<path{fill}{edge} d="{layer[key]}"/>')
    out.append(
        "</g><g font-family=\"ui-monospace, 'Cascadia Mono', 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace\" "
        'font-size="235" text-anchor="middle" fill="#fff">'
    )
    for block, label, kind in (
        ("cell", "bit cells", "both"),
        ("row_decoder_write", "write row decoder", "writes"),
        ("row_decoder_read", "read row decoder", "reads"),
        ("full_write_col_decoder_power", "write columns", "writes"),
        ("full_read_col_decoder", "read columns", "reads"),
        ("dflipflop", "flip-flops", "reads"),
    ):
        left, top, w, h = layout["blocks"][block]
        x, y, color = left + w / 2, top + h / 2, colors[kind]
        turn = f' transform="rotate(-90 {x} {y})"' if h > w else ""
        out.append(
            f'<rect x="{left + 15}" y="{top + 15}" width="{w - 30}" height="{h - 30}" fill="{color}" '
            f'fill-opacity=".8" stroke="{color}" stroke-width="22"/><text x="{x}" y="{y}" dominant-baseline="central" '
            f'stroke="#000" stroke-width="60" stroke-linejoin="round" paint-order="stroke"{turn}>{label}</text>'
        )
    return "".join([*out, "</g></svg>\n"])


def files() -> dict[str, bytes]:
    sram = sram_data()
    return {
        "media/sram-layout.svg": sram_picture(sram).encode(),
        "data/sram-layout.json": json.dumps(sram, separators=(",", ":")).encode(),
    }
