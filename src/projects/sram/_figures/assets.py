"""Files that the build makes from the SRAM layout and metadata."""

import base64
import functools
import io
import json
import math
from pathlib import Path

from fontTools import subset
from PIL import Image

HERE = Path(__file__).parent


@functools.lru_cache(maxsize=1)
def load_meta() -> dict:
    return json.loads((HERE / "meta.json").read_text(encoding="utf-8"))


# _simulation/gds.py makes the layouts. Their shapes are [x, y, width, height] in units of 0.5 nm.
@functools.lru_cache(maxsize=1)
def load_original_layout(folder: Path) -> dict:
    return json.loads((folder / "layout.json").read_text(encoding="utf-8"))


@functools.lru_cache(maxsize=1)
def load_final_layout(folder: Path) -> dict:
    return json.loads((folder / "layout-final.json").read_text(encoding="utf-8"))


@functools.lru_cache(maxsize=1)
def get_circuit_boxes(folder: Path) -> dict[str, dict[str, list[int]]]:
    return circuit_boxes(load_original_layout(folder), load_meta()["circuits"])


@functools.lru_cache(maxsize=1)
def get_final_circuit_boxes(folder: Path) -> dict[str, dict[str, list[int]]]:
    return circuit_boxes(load_final_layout(folder), load_meta()["finalCircuits"])


def bounds(boxes: list[list[int]]) -> tuple[int, int, int, int]:
    """The [x, y, width, height] around a list of them."""
    x, y, w, h = zip(*boxes, strict=True)
    left, top = min(x), min(y)
    return (
        left,
        top,
        max(map(sum, zip(x, w, strict=True))) - left,
        max(map(sum, zip(y, h, strict=True))) - top,
    )


def grow(box: tuple[int, int, int, int] | list[int], margin: int) -> tuple[int, int, int, int]:
    """Expand an [x, y, width, height] box by margin on every side."""
    x, y, w, h = box
    return x - margin, y - margin, w + 2 * margin, h + 2 * margin


def _round_half_up(value: float) -> int:
    return math.floor(value + 0.5)


def circuit_boxes(layout: dict, specs: dict) -> dict[str, dict[str, list[int]]]:
    """Compute each circuit's highlight region and framed SVG viewBox."""
    result: dict[str, dict[str, list[int]]] = {}
    for part, spec in specs.items():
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
        ratio = w / h if part == "matrix" else spec.get("ratio", 1.8)
        width = max(w, h * ratio)
        height = width / ratio
        left = x + (w - width) / 2
        if spec.get("inside"):
            left = min(left, layout["w"] + 40 - width)
        box = [_round_half_up(v) for v in (left, y + (h - height) / 2, width, height)]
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


def layer_paths(layers: list[dict]) -> list[dict]:
    """The layers with their shapes as SVG paths."""
    return [
        {
            ("d" if key == "shapes" else key): (
                value
                if key in ("id", "name")
                else "".join(f"M{x} {y}h{w}v{h}h-{w}z" for x, y, w, h in value)
            )
            for key, value in layer.items()
        }
        for layer in layers
    ]


def layout_data(raw: dict, meta: dict) -> dict:
    """A layout as sram-layout.js reads it: shapes are SVG paths, and nets are flat lists of layer, x, y, width, height."""
    order = meta["layerOrder"]
    devs = {
        part: {name: [v for box in boxes for v in box] for name, boxes in devices.items()}
        for part, devices in raw["devs"].items()
    }
    nets = {
        net: [n for layer, boxes in shapes.items() for box in boxes for n in (order.index(layer), *box)]
        for net, shapes in raw["nets"].items()
    }
    return {**raw, "layers": layer_paths(raw["layers"]), "devs": devs, "nets": nets}


def sram_data(meta: dict, folder: Path) -> dict:
    raw = load_original_layout(folder)
    return {**layout_data(raw, meta), "circuits": get_circuit_boxes(folder), "blocks": sram_blocks(raw)}


def final_data(meta: dict, folder: Path) -> dict:
    blocks = {name: spec["box"] for name, spec in meta["finalBlocks"].items()}
    return {
        **layout_data(load_final_layout(folder), meta),
        "circuits": get_final_circuit_boxes(folder),
        "blocks": blocks,
    }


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
    kind = {name: spec["kind"] for name, spec in (meta["blocks"] | meta["finalBlocks"]).items()}
    blocks, final_blocks = (
        {name: [spec["label"], spec["section"]] for name, spec in meta[key].items()} for key in ("blocks", "finalBlocks")
    )
    heights = {name: spec["height"] for name, spec in (meta["circuits"] | meta["finalCircuits"]).items()}
    layer_colors = {name: spec.get("swatch", spec["fill"]) for name, spec in meta["colors"]["layers"].items()}
    hidden = {
        name: spec["hide"]
        for name, spec in (meta["circuits"] | meta["finalCircuits"]).items()
        if "hide" in spec
    }
    return (
        "// Generated from _figures/meta.json\n"
        f"export const LAYER_OF = {json.dumps(layer_order)};\n"
        f"export const LAYER_COLORS = {json.dumps(layer_colors)};\n"
        f"export const GATE = {layer_order.index('gate')};\n"
        f"export const KIND = {json.dumps(kind)};\n"
        f"export const BLOCKS = {json.dumps(blocks)};\n"
        f"export const FINAL_BLOCKS = {json.dumps(final_blocks)};\n"
        f"export const CIRCUIT_HEIGHT = {json.dumps(heights)};\n"
        f"export const HIDDEN_LAYERS = {json.dumps(hidden)};\n"
    )


def font_face(font: Path, text: str) -> str:
    """The site's font with only the characters in text, as a stylesheet for an SVG used as an image."""
    options = subset.Options(flavor="woff2")
    with subset.load_font(font, options) as loaded:
        subsetter = subset.Subsetter(options)
        subsetter.populate(text=text)
        subsetter.subset(loaded)
        out = io.BytesIO()
        subset.save_font(loaded, out, options)
    data = base64.b64encode(out.getvalue()).decode()
    return (
        '<style>@font-face{font-family:"Iosevka Curly Slab";'
        f'src:url(data:font/woff2;base64,{data}) format("woff2")}}</style>'
    )


def sram_picture(layout: dict, blocks: list[dict], meta: dict, font: Path | None = None) -> str:
    """An SRAM layout with its blocks labeled. sram-layout.js replaces it with one that can be zoomed.

    An image can't use the page's fonts, so it has its own copy. Otherwise the labels would move
    when it is replaced.
    """
    colors = {
        **{f"ly-{name}": spec["fill"] for name, spec in meta["colors"]["layers"].items()},
        **meta["colors"]["devices"],
        **meta["colors"]["kinds"],
    }
    x, y, width, height = grow([0, 0, layout["w"], layout["h"]], 60)
    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{x} {y} {width} {height}" '
        f'width="1344" height="{round(1344 * height / width)}">',
        font_face(font, "".join(block["label"] for block in blocks)) if font else "",
        f'<rect x="{x}" y="{y}" width="100%" height="100%"/><g stroke="#000" stroke-width="9" paint-order="stroke">',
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
        "</g><g font-family=\"'Iosevka Curly Slab', ui-monospace, 'Cascadia Mono', 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace\" "
        'font-size="235" text-anchor="middle" fill="#fff">'
    )
    for block in blocks:
        left, top, w, h = block["box"]
        x, y, color = left + w / 2, top + h / 2, colors[block["kind"]]
        turn = f' transform="rotate(-90 {x} {y})"' if h > w else ""
        out.append(
            f'<rect x="{left + 15}" y="{top + 15}" width="{w - 30}" height="{h - 30}" fill="{color}" '
            f'fill-opacity=".8" stroke="{color}" stroke-width="22"/><text x="{x}" y="{y}" dominant-baseline="central" '
            f'stroke="#000" stroke-width="60" stroke-linejoin="round" paint-order="stroke"{turn}>{block["label"]}</text>'
        )
    return "".join([*out, "</g></svg>\n"])


def webp(path: Path) -> bytes:
    file = io.BytesIO()
    Image.open(path).convert("RGB").save(file, "WEBP", lossless=True, quality=100, method=4)
    return file.getvalue()


def files(inputs: dict[str, Path]) -> dict[str, bytes]:
    if "sram3d" not in inputs:
        raise ValueError("SRAM assets require the 'sram3d' input directory")
    names = [f"{view}-{size}" for view in ("sram-3d", "sram-3d-final") for size in ("1x", "2x", "phone")]
    pictures = {f"{name}.webp": webp(inputs["sram3d"] / f"{name}.png") for name in names}
    return {**pictures, **layout_files(inputs)}


def layout_files(inputs: dict[str, Path]) -> dict[str, bytes]:
    """Everything but the pictures of the 3D views, which are made with these"""
    if "sram" not in inputs:
        raise ValueError("SRAM layouts require the 'sram' input directory")
    meta = load_meta()
    fonts = inputs.get("fonts")
    font = fonts / "iosevka-curly-slab-regular.woff2" if fonts else None
    sram = sram_data(meta, inputs["sram"])
    blocks = [{**spec, "box": sram["blocks"][name]} for name, spec in meta["blocks"].items()]
    final = final_data(meta, inputs["sram"])
    final_blocks = [{**spec, "box": final["blocks"][name]} for name, spec in meta["finalBlocks"].items()]
    return {
        "sram-palette.css": sram_palette_css(meta).encode(),
        "sram-meta.js": sram_meta_js(meta).encode(),
        "sram-layout.svg": sram_picture(sram, blocks, meta, font).encode(),
        "sram-layout-final.svg": sram_picture(final, final_blocks, meta, font).encode(),
        "sram-layout.json": json.dumps(sram, separators=(",", ":")).encode(),
        "sram-layout-final.json": json.dumps(final, separators=(",", ":")).encode(),
    }
