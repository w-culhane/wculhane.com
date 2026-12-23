"""Files that the build makes from the SRAM layout and metadata."""

import json
import math
from pathlib import Path

HERE = Path(__file__).parent


def load_meta() -> dict:
    return json.loads((HERE / "meta.json").read_text(encoding="utf-8"))


def bounds(boxes: list[list[int]]) -> tuple[int, int, int, int]:
    """The [x, y, width, height] around a list of them."""
    x, y, w, h = zip(*boxes)
    left, top = min(x), min(y)
    return left, top, max(map(sum, zip(x, w))) - left, max(map(sum, zip(y, h))) - top


def grow(box: tuple[int, int, int, int] | list[int], margin: int) -> tuple[int, int, int, int]:
    """Expand an [x, y, width, height] box by margin on every side."""
    x, y, w, h = box
    return x - margin, y - margin, w + 2 * margin, h + 2 * margin


def _round_half_up(value: float) -> int:
    return int(math.floor(value + 0.5))


def circuit_boxes(layout: dict, meta: dict) -> dict[str, dict[str, list[int]]]:
    """Compute each circuit's highlight region and framed SVG viewBox."""
    result: dict[str, dict[str, list[int]]] = {}
    for part, spec in meta["circuits"].items():
        if part == "cell":
            circuit: tuple[int, int, int, int] = tuple(layout["cells"][0][0])
        elif part == "matrix":
            circuit = bounds([cell for row in layout["cells"] for cell in row])
        else:
            min_x = layout["parts"][part][1][0] if part == "full_write_col_decoder_power" else 0
            focus = spec.get("focus")
            near = [
                rect
                for key, rects in layout["devs"].get(part, {}).items()
                if not focus or key in focus
                for rect in rects
                if rect[0] >= min_x
            ]
            circuit = grow(bounds(near), 45)

        x, y, w, h = grow(circuit, 40)
        ratio = w / h if part == "matrix" else 1.8
        width = max(w, h * ratio)
        height = width / ratio
        box = [
            _round_half_up(v)
            for v in (x + (w - width) / 2, y + (h - height) / 2, width, height)
        ]
        result[part] = {"circuit": list(circuit), "box": box}
    return result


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


def sram_data(meta: dict) -> dict:
    """The SRAM layout as sram-layout.js reads it: shapes are SVG paths, and nets are flat lists of layer, x, y, width, height."""
    # This file is the only copy, since the scripts that made it from the GDS are gone. Its shapes
    # are [x, y, width, height] in units of 0.5 nm.
    layout = json.loads((HERE / "layout.json").read_text(encoding="utf-8"))
    order = meta["layerOrder"]
    for layer in layout["layers"]:
        for key in layer.keys() - {"id", "name"}:
            layer[key] = "".join(f"M{x} {y}h{w}v{h}h-{w}z" for x, y, w, h in layer[key])
    layout["layers"] = [{"d" if key == "shapes" else key: value for key, value in layer.items()} for layer in layout["layers"]]
    layout["circuits"] = circuit_boxes(layout, meta)
    layout["devs"] = {part: {name: sum(boxes, []) for name, boxes in devices.items()} for part, devices in layout["devs"].items()}
    layout["nets"] = {
        net: [n for layer, boxes in shapes.items() for box in boxes for n in (order.index(layer), *box)]
        for net, shapes in layout["nets"].items()
    }
    layout["blocks"] = sram_blocks(layout)
    return layout


def sram_palette_css(meta: dict) -> str:
    """Palette rules generated from meta.json so CSS and SVG share one source of truth."""
    colors = meta["colors"]
    lines = ["/* Generated from _figures/meta.json */"]
    for layer, spec in colors["layers"].items():
        if "swatch" in spec:
            lines.append(f".ly-{layer} {{ fill: {spec['fill']}; background: {spec['swatch']}; }}")
        else:
            lines.append(f".ly-{layer} {{ fill: {spec['fill']}; }}")
    for device, color in colors["devices"].items():
        lines.append(f".layer .{device} {{ fill: {color}; }}")
        lines.append(f".key.{device} {{ background: {color}; }}")
    for kind, color in colors["kinds"].items():
        lines.append(f".{kind} {{ --kind: {color}; }}")
    return "\n".join(lines) + "\n"


def sram_meta_js(meta: dict) -> str:
    """Shared SRAM block, layer, and circuit metadata generated from meta.json."""
    layer_order = meta["layerOrder"]
    kind = {name: spec["kind"] for name, spec in meta["blocks"].items()}
    blocks = {name: [spec["label"], spec["section"]] for name, spec in meta["blocks"].items()}
    heights = {name: spec["height"] for name, spec in meta["circuits"].items()}
    return (
        "// Generated from _figures/meta.json\n"
        f"export const LAYER_OF = {json.dumps(layer_order)};\n"
        f"export const GATE = {layer_order.index('gate')};\n"
        f"export const KIND = {json.dumps(kind)};\n"
        f"export const BLOCKS = {json.dumps(blocks)};\n"
        f"export const CIRCUIT_HEIGHT = {json.dumps(heights)};\n"
    )


def sram_picture(layout: dict, meta: dict) -> str:
    """The SRAM layout with its blocks labeled, which sram-layout.js replaces with one that can be zoomed."""
    colors = {
        **{f"ly-{name}": spec["fill"] for name, spec in meta["colors"]["layers"].items()},
        **meta["colors"]["devices"],
        **meta["colors"]["kinds"],
    }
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
    for block, spec in meta["blocks"].items():
        left, top, w, h = layout["blocks"][block]
        x, y, color = left + w / 2, top + h / 2, colors[spec["kind"]]
        turn = f' transform="rotate(-90 {x} {y})"' if h > w else ""
        out.append(
            f'<rect x="{left + 15}" y="{top + 15}" width="{w - 30}" height="{h - 30}" fill="{color}" '
            f'fill-opacity=".8" stroke="{color}" stroke-width="22"/><text x="{x}" y="{y}" dominant-baseline="central" '
            f'stroke="#000" stroke-width="60" stroke-linejoin="round" paint-order="stroke"{turn}>{spec["label"]}</text>'
        )
    return "".join([*out, "</g></svg>\n"])


def files() -> dict[str, bytes]:
    meta = load_meta()
    sram = sram_data(meta)
    return {
        "sram-palette.css": sram_palette_css(meta).encode(),
        "sram-meta.js": sram_meta_js(meta).encode(),
        "sram-layout.svg": sram_picture(sram, meta).encode(),
        "sram-layout.json": json.dumps(sram, separators=(",", ":")).encode(),
    }
