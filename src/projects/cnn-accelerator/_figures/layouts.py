"""Both layouts at the same scale, with a table of the area of each part. The cells are a
picture from assets.py. Each part has a cover that darkens it when a different part is lit,
which the page's script (cnn-layouts.js) controls. The script draws the cells and wires over the
picture from the gates.bin files."""

import json
import re
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path

HERE = Path(__file__).parent
NAMES = {"rtl": "RTL", "hls": "HLS"}
CLOCK = "clock"  # a few cells all over the other parts
LABEL = (
    "Layouts of both versions at the same scale. The RTL version is on the left and a little over half as "
    "wide as the HLS version. Convolvers take up more than half of each."
)

BAR = """<div class="viewer-bar">
  <button type="button" class="viewer-btn" data-action="expand" disabled>expand</button>
  <button type="button" class="viewer-btn" data-action="fit" disabled>fit</button>
</div>"""


def thousands(area: float) -> str:
    return f"{area / 1000:.0f}" if area >= 10_000 else f"{area / 1000:.1f}"


def covers(layout: dict) -> str:
    """One for each part."""
    paths = []
    for part in layout["parts"]:
        if part["name"] == CLOCK:
            paths.append(f'<path d="{part["d"]}" class="cover clock" data-part="{CLOCK}"/>')
            continue
        paths.append(
            f'<path d="{part["region"]}" class="cover" data-part="{part["name"]}" '
            f'data-area="{part["area"]}" data-cells="{part["cells"]}"/>'
        )
    return "".join(paths)


MACHINE_SPECS = [
    ("rtl control dram-reader", "rtl/state-machines.html", 0, None, (0, 332)),
    ("rtl control row-control", "rtl/state-machines.html", 1, None, (0, 280)),
    ("rtl control convolver-control", "rtl/state-machines.html", 2, None, (0, 172)),
    ("rtl image rows sram", "rtl/state-machines.html", 3, (0, 2), (0, 118)),
    ("rtl control dram-writer", "rtl/state-machines.html", 3, (2, 4), (144, 118)),
    ("hls control states", "hls/state-machine.html", 0, None, (0, 370)),
]


class _MachineHtmlParser(HTMLParser):
    """Extract .machine <svg> markup and (.name, description) pairs using stdlib HTML parsing."""

    def __init__(self, source: str) -> None:
        super().__init__(convert_charrefs=True)
        self._source = source
        self._line_offsets = [0]
        for line in source.splitlines(keepends=True):
            self._line_offsets.append(self._line_offsets[-1] + len(line))
        self.machines: list[tuple[str, list[tuple[str, str]]]] = []
        self._div_stack: list[str | None] = []
        self._in_machine = False
        self._in_state = False
        self._svg_depth = 0
        self._svg_start: int | None = None
        self._cur_svg: str = ""
        self._cur_states: list[tuple[str, str]] = []
        self._p_mode: str | None = None  # "name" | "about" | None
        self._expect_about = False
        self._cur_name: list[str] = []
        self._cur_about: list[str] = []

    def _offset(self) -> int:
        lineno, col = self.getpos()
        return self._line_offsets[lineno - 1] + col

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        classes = set((dict(attrs).get("class") or "").split())
        if tag == "div":
            if "machine" in classes:
                self._in_machine = True
                self._cur_svg = ""
                self._cur_states = []
                self._div_stack.append("machine")
            elif self._in_machine and "state" in classes:
                self._in_state = True
                self._expect_about = False
                self._div_stack.append("state")
            else:
                self._div_stack.append(None)
        elif self._in_machine and tag == "svg" and not self._in_state:
            if self._svg_depth == 0:
                self._svg_start = self._offset()
            self._svg_depth += 1
        elif self._in_state and tag == "p":
            if "name" in classes:
                self._p_mode = "name"
                self._cur_name = []
                self._expect_about = False
            elif self._expect_about:
                self._p_mode = "about"
                self._cur_about = []
                self._expect_about = False

    def handle_endtag(self, tag: str) -> None:
        if self._svg_depth and tag == "svg":
            self._svg_depth -= 1
            if self._svg_depth == 0 and self._svg_start is not None:
                end = self._source.find(">", self._offset())
                if end >= 0:
                    self._cur_svg = self._source[self._svg_start : end + 1]
                self._svg_start = None
        elif self._p_mode and tag == "p":
            if self._p_mode == "name":
                self._expect_about = True
            elif self._p_mode == "about":
                self._cur_states.append(("".join(self._cur_name).strip(), "".join(self._cur_about).strip()))
            self._p_mode = None
        elif tag == "div" and self._div_stack:
            kind = self._div_stack.pop()
            if kind == "state":
                self._in_state = False
                self._expect_about = False
                self._p_mode = None
            elif kind == "machine":
                self.machines.append((self._cur_svg, self._cur_states))
                self._in_machine = False

    def handle_data(self, data: str) -> None:
        if self._p_mode == "name":
            self._cur_name.append(data)
        elif self._p_mode == "about":
            self._cur_about.append(data)


def _parse_machines(raw: str) -> list[tuple[str, list[tuple[str, str]]]]:
    parser = _MachineHtmlParser(raw)
    parser.feed(raw)
    parser.close()
    return parser.machines


_PATH_TOKEN_RE = re.compile(r"[MLHVmlhv]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?")


def _elem_y(elem: ET.Element, default: float) -> float:
    """Return an element's y coordinate from @y or its SVG path data."""
    y_attr = elem.get("y")
    if y_attr is not None:
        return float(y_attr)
    d = elem.get("d", "")
    if not d:
        return default
    tokens = _PATH_TOKEN_RE.findall(d)
    cmd = ""
    i = 0
    cur_y = 0.0
    while i < len(tokens):
        tok = tokens[i]
        if tok.isalpha():
            cmd = tok
            i += 1
            continue
        if cmd in ("M", "L"):
            if i + 1 < len(tokens):
                return float(tokens[i + 1])
            break
        if cmd in ("m", "l"):
            if i + 1 < len(tokens):
                cur_y += float(tokens[i + 1])
                return cur_y
            break
        if cmd == "V":
            return float(tok)
        if cmd == "v":
            cur_y += float(tok)
            return cur_y
        i += 1
    return default


def machine_templates() -> list[str]:
    """Build self-contained SVG templates for sidebar state-machine views."""
    templates = []
    cache: dict[str, list[tuple[str, list[tuple[str, str]]]]] = {}
    for seq, (key, rel_path, idx, state_slice, (top, height)) in enumerate(MACHINE_SPECS, start=1):
        if rel_path not in cache:
            raw = (HERE / rel_path).read_text(encoding="utf-8")
            cache[rel_path] = _parse_machines(raw)
        svg_text, states = cache[rel_path][idx]
        assert svg_text, f"Missing SVG for {key}"
        root = ET.fromstring(svg_text)
        if state_slice is not None:
            start, end = state_slice
            states = states[start:end]

        all_nodes = [elem for elem in root if elem.tag == "g" and "node" in elem.get("class", "").split()]
        kept_nodes = all_nodes[state_slice[0] : state_slice[1]] if state_slice is not None else all_nodes
        assert len(kept_nodes) == len(states), f"State count mismatch for {key}: {len(kept_nodes)} != {len(states)}"
        kept_set = set(kept_nodes)
        node_info = dict(zip(kept_nodes, states, strict=True))

        # Rewrite marker IDs per template so they never collide with #cnn-states or other templates.
        id_map: dict[str, str] = {}
        for marker in root.iter("marker"):
            old_id = marker.get("id")
            if old_id:
                new_id = f"ah-sm-{seq}-{len(id_map)}"
                id_map[old_id] = new_id
                marker.set("id", new_id)
        for elem in root.iter():
            for attr in ("marker-start", "marker-mid", "marker-end"):
                val = elem.get(attr)
                if val:
                    for old_id, new_id in id_map.items():
                        val = val.replace(f"url(#{old_id})", f"url(#{new_id})")
                    elem.set(attr, val)

        for elem in list(root):
            if elem.tag == "defs":
                continue
            if elem in kept_set:
                classes = [c for c in elem.get("class", "").split() if c != "on"]
                elem.set("class", " ".join(classes))
                for attr in ("aria-pressed", "tabindex", "role"):
                    elem.attrib.pop(attr, None)
                name, about = node_info[elem]
                elem.set("data-state", name)
                elem.set("data-about", about)
                continue
            if elem in all_nodes:
                root.remove(elem)
                continue
            y_num = _elem_y(elem, float(top))
            if y_num < top or y_num > top + height:
                root.remove(elem)

        root.set("viewBox", f"0 {top} 250 {height}")
        root.set("class", "fig states-copy")
        templates.append(f'<template data-machine="{key}">{ET.tostring(root, encoding="unicode")}</template>')
    return templates


def render(inputs: dict[str, Path]) -> str:
    meta = json.loads((HERE / "meta.json").read_text(encoding="utf-8"))
    gap = meta["layout"]["gap"]
    header = meta["layout"]["header"]
    zoom = meta["layout"]["zoom"]
    layouts = {version: json.loads((inputs["layouts"] / version / "layout.json").read_text(encoding="utf-8")) for version in NAMES}
    width = sum(layout["w"] for layout in layouts.values()) + gap
    height = header + max(layout["h"] for layout in layouts.values())
    out = [
        f'<div class="chip" style="aspect-ratio:{width}/{height}" data-zoom="{zoom}">'
        f'<svg viewBox="0 0 {width} {height}" role="img" aria-label="{LABEL}">',
        f'<image href="/projects/cnn-accelerator/cnn-layouts.webp" width="{width}" height="{height}"/>',
    ]
    labels, left = [], 0
    for version, layout in layouts.items():
        top = height - layout["h"]
        ram = ""
        if "ram" in layout:
            x1, y1, x2, y2 = layout["ram"]
            ram = (
                f'<rect x="{x1}" y="{y1}" width="{x2 - x1}" height="{y2 - y1}" class="cover ram" data-part="image RAM"/>'
            )
        out.append(
            f'<g data-version="{version}" transform="translate({left} {top})">'
            + covers(layout)
            + f'<rect width="{layout["w"]}" height="{layout["h"]}" class="die"/>{ram}</g>'
        )
        labels.append(f'<text x="{left + 40}" y="{top - 80}">{NAMES[version]}</text>')
        left += layout["w"] + gap
    out += [*labels, "</svg></div>", BAR, '<div class="side">', '<div class="details"></div>', '<table class="modules">', "<tr><td>Area (1,000s of µm²)</td>"]
    out += [f'<th><button type="button" data-version="{version}" title="Zoom in to {name}">{name}</button></th>' for version, name in NAMES.items()]
    out.append("<th>HLS ÷ RTL</th></tr>")
    for rtl, hls in zip(*(layout["parts"] for layout in layouts.values()), strict=True):
        name = rtl["name"]
        ratio = hls["area"] / rtl["area"]
        out.append(
            f'<tr data-part="{name}"><td><button type="button" aria-pressed="false">'
            f'<span class="key gp-{re.sub(r"\W+", "-", name)}"></span>{name}</button></td>'
            + "".join(
                f'<td><button type="button" data-version="{version}" title="Zoom in to {NAMES[version]} {name}">{thousands(part["area"])}</button></td>'
                for version, part in (("rtl", rtl), ("hls", hls))
            )
            + f'<td>{ratio:.{0 if ratio >= 3 else 1}f}×</td></tr>'
        )
    stages = [
        f'<template data-version="{version}">{(HERE / version / "convolver-stages.svg").read_text(encoding="utf-8")}</template>'
        for version in NAMES
    ]
    return "\n".join([*out, "</table>", "</div>", *stages, *machine_templates()])
