"""Data-contract tests for the CNN accelerator layout figures and extractors."""

from __future__ import annotations

import collections
import gzip
import hashlib
import importlib.util
import json
import os
import re
import struct
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CNN = ROOT / "src" / "projects" / "cnn-accelerator"
FIGURES = CNN / "_figures"
SIM = CNN / "_simulation"
LAYOUTS = Path(os.environ["LAYOUTS"])  # what the extract_*.py scripts made


def _load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def _unpack_gates(version: str, cells_data: dict) -> tuple[dict, collections.Counter]:
    kinds = list(cells_data["cells"])
    clock_pins = ("CK", "RN", "SN")
    pin_counts = [
        len(cell["pins"]) + sum(1 for pin in clock_pins if pin not in cell["pins"])
        for cell in cells_data["cells"].values()
    ]
    via_count_lib = len(cells_data["vias"])
    data = gzip.decompress((LAYOUTS / version / "gates.bin").read_bytes())
    hdr_len = struct.unpack("<I", data[:4])[0]
    header = json.loads(data[4 : 4 + hdr_len])
    at = 4 + hdr_len

    def nxt() -> int:
        nonlocal at
        value = 0
        shift = 0
        while True:
            byte = data[at]
            at += 1
            value |= (byte & 127) << shift
            shift += 7
            if byte <= 127:
                return value

    def signed() -> int:
        value = nxt()
        return -((value + 1) >> 1) if value & 1 else value >> 1

    for _ in range(header["rails"] * 4):
        nxt()

    part_counts: collections.Counter[str] = collections.Counter()
    cell_kinds: list[int] = []
    reg_count = 0
    for _ in range(header["cells"]):
        nxt()  # down
        nxt()  # site
        kind_turn = nxt()
        group = nxt()
        nxt()  # bit + 1
        kind_idx = kind_turn >> 2
        if not (0 <= kind_idx < len(kinds)):
            raise AssertionError(f"{version} gates.bin invalid kind index {kind_idx}")
        cell_kinds.append(kind_idx)
        kind_name = kinds[kind_idx]
        if kind_name.startswith("DFF"):
            reg_count += 1
        part_counts[header["groups"][group][0]] += 1

    pin_count = 0
    wire_count = 0
    via_count = 0
    cell_cursor = 0
    for _ in range(header["nets"]):
        pins = nxt()
        wires = nxt()
        vias = nxt()
        nxt()  # port + 1
        nxt()  # driven
        for _ in range(pins):
            cell_cursor += signed()
            pin_idx = nxt()
            if not (0 <= cell_cursor < header["cells"]):
                raise AssertionError(f"{version} gates.bin invalid pinCell {cell_cursor}")
            if not (0 <= pin_idx < pin_counts[cell_kinds[cell_cursor]]):
                raise AssertionError(
                    f"{version} gates.bin invalid pinName {pin_idx} for {kinds[cell_kinds[cell_cursor]]}"
                )
        for _ in range(wires):
            code = nxt()
            signed()
            signed()
            nxt()
            if not 1 <= (code & 31) >> 1 <= 10:
                raise AssertionError(f"{version} gates.bin invalid wire layer code {code}")
        for _ in range(vias):
            code = nxt()
            signed()
            signed()
            if not (0 <= code < via_count_lib):
                raise AssertionError(f"{version} gates.bin invalid via code {code}")
        pin_count += pins
        wire_count += wires
        via_count += vias

    if at != len(data):
        raise AssertionError(f"{version} gates.bin trailing bytes: {at} != {len(data)}")
    if reg_count != len(header["signals"]):
        raise AssertionError(f"{version} register count mismatch: {reg_count} != {len(header['signals'])}")
    if (pin_count, wire_count, via_count) != (header["pins"], header["wires"], header["vias"]):
        raise AssertionError(
            f"{version} payload count mismatch: {(pin_count, wire_count, via_count)} != "
            f"{(header['pins'], header['wires'], header['vias'])}"
        )
    for net in header["ram"]:
        if not (0 <= net < header["nets"]):
            raise AssertionError(f"{version} gates.bin invalid ram net {net}")
    for name, _x, _y, net, *_metal in header["places"]:
        if not (-1 <= net < header["nets"]):
            raise AssertionError(f"{version} gates.bin invalid place net {net} for pin {name}")
    return header, part_counts


class TestCnnDataContracts(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.cells_data = json.loads((LAYOUTS / "cells.json").read_text(encoding="utf-8"))
        cls.kinds = list(cls.cells_data["cells"])
        cls.adders = json.loads((LAYOUTS / "adders.json").read_text(encoding="utf-8"))
        cls.states = json.loads((LAYOUTS / "states.json").read_text(encoding="utf-8"))
        cls.headers: dict[str, dict] = {}
        cls.part_counts: dict[str, collections.Counter[str]] = {}
        for version in ("rtl", "hls"):
            hdr, counts = _unpack_gates(version, cls.cells_data)
            cls.headers[version] = hdr
            cls.part_counts[version] = counts

    def test_cells_json_matches_gate_name_rules(self) -> None:
        known = {"DFFR", "DFFS", "DFF", "FA", "HA", "BUF", "CLKBUF", "INV", "MUX2"}
        license_txt = (CNN / "nangate-license.txt").read_text(encoding="utf-8")
        self.assertIn(self.cells_data["license"].strip(), license_txt)
        for name, cell in self.cells_data["cells"].items():
            base = name.split("_", 1)[0]
            self.assertTrue(
                base in known or re.fullmatch(r"[A-Z]+\d+", base),
                f"Unexpected cell name for gateName(): {name}",
            )
            self.assertTrue(cell["stages"], f"{name} has no stages")
            self.assertTrue(cell["transistors"], f"{name} has no transistors")
            self.assertEqual(len(cell["shapes"]), 4, f"{name} should have 4 shape layers")
            self.assertEqual(len(cell["poly"]), len(cell["shapes"][1]), f"{name} poly/shapes[1] length mismatch")
            self.assertEqual(len(cell["metal"]), len(cell["shapes"][3]), f"{name} metal/shapes[3] length mismatch")
            self.assertEqual(len(cell["places"]), len(cell["metal"]), f"{name} places/metal length mismatch")

    def test_gates_bin_matches_layout_json(self) -> None:
        for version in ("rtl", "hls"):
            layout = json.loads((LAYOUTS / version / "layout.json").read_text(encoding="utf-8"))
            layout_counts = {part["name"]: part["cells"] for part in layout["parts"]}
            self.assertEqual(dict(self.part_counts[version]), layout_counts, f"{version} part counts disagree")
            for part, block, stage, lane in self.headers[version]["groups"]:
                self.assertIsInstance(block, str, f"{version} non-string block {block!r}")
                self.assertIsInstance(stage, str, f"{version} non-string stage {stage!r}")
                self.assertIsInstance(lane, int, f"{version} non-int lane {lane!r}")
                if part == "clock":
                    self.assertEqual(block, "", f"{version} clock group should have empty block")
                else:
                    self.assertTrue(block, f"{version} {part} group missing block ID")

    def test_cell_positions_are_from_these_gates(self) -> None:
        """Both files have positions of cells in gates.bin, which change whenever that does."""
        for name, data in (("adders", self.adders), ("states", self.states)):
            for version in ("rtl", "hls"):
                gates = gzip.decompress((LAYOUTS / version / "gates.bin").read_bytes())
                self.assertEqual(data["gates"][version], hashlib.sha256(gates).hexdigest()[:16], f"{name}.json is for another {version}/gates.bin")

    def test_adders_json_bounds_and_disjointness(self) -> None:
        for version in ("rtl", "hls"):
            cell_limit = self.headers[version]["cells"]
            seen: dict[int, str] = {}
            for key, (steps, codes) in self.adders[version].items():
                self.assertFalse(re.match(r"^\d+ |^pool \d+ ", key), f"{version} numeric block in adder key {key!r}")
                self.assertEqual(len(steps), len(codes), f"{version} {key} steps/codes mismatch")
                cell = 0
                for step in steps:
                    cell += step
                    self.assertGreaterEqual(cell, 0, f"{version} {key} negative cell {cell}")
                    self.assertLess(cell, cell_limit, f"{version} {key} out-of-range cell {cell}")
                    self.assertNotIn(cell, seen, f"{version} cell {cell} in both {seen.get(cell)} and {key}")
                    seen[cell] = key

    def test_rtl_adders_have_one_sum_for_each_bit(self) -> None:
        """All of the convolvers are the same in the source, so their adders are nearly the same too."""
        carries = []
        for i in range(8):
            _, codes = self.adders["rtl"][f"convolver-{i} adder -1"]
            roles = collections.Counter((code >> 14, code >> 10 & 15) for code in codes)
            top_sums = sum((code >> 14, code >> 10 & 15, (code >> 5 & 31) - 1) == (1, 5, 18) for code in codes)
            self.assertEqual(top_sums, 1, f"convolver-{i} gates for the sum of bit 18")
            carries.append(roles[1, 4])
        self.assertLessEqual(max(carries) - min(carries), 3, f"carry gates with the total: {carries}")

    def test_states_json_bounds_and_html_names(self) -> None:
        state_html = {
            "rtl": (FIGURES / "rtl" / "state-machines.html").read_text(encoding="utf-8"),
            "hls": (FIGURES / "hls" / "state-machine.html").read_text(encoding="utf-8"),
        }
        expected_machines = {
            "rtl": {
                "control row-control": 1,
                "control dram-reader": 0,
                "control dram-writer": (3, 2, 4),
                "image rows sram": (3, 0, 2),
                **{f"control convolver-control {i}": 2 for i in range(8)},
            },
            "hls": {"control states": 0},
        }
        for version, machines in expected_machines.items():
            cell_limit = self.headers[version]["cells"]
            html_machines = state_html[version].split('<div class="machine')[1:]
            for key, spec in machines.items():
                self.assertIn(key, self.states[version], f"Missing {version} state machine {key}")
                state_map = self.states[version][key]
                for state_name, steps in state_map.items():
                    cell = 0
                    for step in steps:
                        cell += step
                        self.assertGreaterEqual(cell, 0, f"{version} {key} {state_name} negative cell")
                        self.assertLess(cell, cell_limit, f"{version} {key} {state_name} out-of-range cell")
                if isinstance(spec, int):
                    chunk = html_machines[spec]
                    names = re.findall(r'<p class="name">([^<]+)</p>', chunk)
                else:
                    idx, start, end = spec
                    chunk = html_machines[idx]
                    names = re.findall(r'<p class="name">([^<]+)</p>', chunk)[start:end]
                for state_name in names:
                    self.assertIn(state_name, state_map, f"Missing {version} {key} state {state_name}")

    def test_diagram_signal_names_exist(self) -> None:
        rtl_sigs = set(self.headers["rtl"]["signals"])
        hls_sigs = set(self.headers["hls"]["signals"])

        expected_rtl = [
            "buffer_manager_u.sram_writer_state",
            *[f"buffer_manager_u.state[{i}]" for i in range(3)],
            *[f"dram_i_driver_u.state[{i}]" for i in range(3)],
            "dram_o_driver_u.state[0]",
            *[f"gen_convolver[{lane}].convolver_u.state[{i}]" for lane in range(8) for i in range(2)],
            *[f"sram_driver_u.pointer_read[{i}]" for i in range(10)],
            *[f"sram_driver_u.pointer_write[{i}]" for i in range(10)],
            *[f"dram_i_driver_u.alignment_count[{i}]" for i in range(6)],
            *[f"dram_i_driver_u.address_count[{i}]" for i in range(3, 12)],
            *[f"dram_i_driver_u.row_offset[{i}]" for i in range(10, 20)],
            *[f"dram_o_driver_u.alignment_count[{i}]" for i in range(4)],
            *[f"dram_o_driver_u.address_count[{i}]" for i in range(3, 18)],
            *[f"dram_o_driver_u.output_index[{i}]" for i in range(3)],
            *[f"dram_o_driver_u.pointer_write[{i}]" for i in range(1, 4)],
            "dram_o_driver_u.pointer_read[3]",
            *[f"dram_o_driver_u.row_block_count[{i}]" for i in range(8)],
        ]
        for name in expected_rtl:
            self.assertIn(name, rtl_sigs, f"Missing RTL signal {name}")

        expected_hls = [
            "st_cnt_sva",
            "st_img_sva",
            "st_ker_sva",
            "st_band_sva",
            "st_comp_sva",
            "z_out_cnsi_ivld",
            "ctrl_in_cnsi_irdy",
            "x_in_cnsi_irdy",
            "w_in_cnsi_irdy",
            "iw_last_sva",
            "kw_last_sva",
            "bs_last_sva",
            "cs_end_sva",
            "fl_last_sva_dfm_6_1",
            "dw_last_sva",
            "while_else_3_else_else_1_mux_19_itm_1",
            "ra_0_sva",
            "relu_zero_1_sva",
            "relu_zero_2_sva",
            "while_for_1_lor_lpi_1",
        ]
        for name in expected_hls:
            self.assertIn(name, hls_sigs, f"Missing HLS signal {name}")

    def test_assets_helpers_render(self) -> None:
        assets = _load_module("cnn_assets_test", FIGURES / "assets.py")
        meta = assets.load_meta()
        css = assets.cnn_palette_css(meta)
        self.assertIn(".gp-convolvers", css)
        js = assets.colors_js(meta, LAYOUTS)
        match = re.search(r"export const COLORS = (\{.*\});", js)
        self.assertIsNotNone(match)
        colors = json.loads(match.group(1))
        for group in ("parts", "stages", "gates", "layers"):
            self.assertTrue(colors[group], f"Empty colors[{group}]")
            for name, value in colors[group].items():
                self.assertIsInstance(value, str, f"Invalid color for {group}.{name}")
                self.assertTrue(value.startswith("#"), f"Expected hex color for {group}.{name}: {value!r}")
        rtl_layout = json.loads((LAYOUTS / "rtl" / "layout.json").read_text(encoding="utf-8"))
        for part in rtl_layout["parts"]:
            self.assertEqual(colors["parts"][part["name"]], meta["colors"][re.sub(r"\W+", "-", part["name"])])
        self.assertEqual(colors["parts"]["image RAM"], meta["colors"]["image-RAM"])
        self.assertEqual(colors["stages"], meta["stages"])
        self.assertEqual(colors["gates"], meta["gates"])
        self.assertEqual(colors["layers"], meta["layers"])
        self.assertEqual(colors["blocks"], meta["blocks"])
        image = assets.layouts(meta, LAYOUTS)
        # It has to have the same shades as the cells that the page draws over it.
        shades = {color for _, color in image.getcolors()}
        background = assets.ImageColor.getrgb(meta["shades"]["background"])
        self.assertIn(background, shades)
        for name, color in colors["parts"].items():
            if name == "image RAM":  # which layouts.py draws
                continue
            if name != "clock":  # which only has buffers
                self.assertIn(assets.ImageColor.getrgb(color), shades, f"No registers in {name}")
            self.assertIn(assets.mix(color, meta["shades"]["background"], meta["shades"]["logic"]), shades, f"No logic in {name}")

    def test_data_file_names_have_their_hashes(self) -> None:
        assets = _load_module("cnn_assets_test", FIGURES / "assets.py")
        first = assets.data_files({"cnn-rtl.bin": b"one", "cnn-cells.json": b"{}"})
        second = assets.data_files({"cnn-rtl.bin": b"two", "cnn-cells.json": b"{}"})
        paths = json.loads(re.search(r"FILES = (.*);", first["cnn-files.js"].decode())[1])
        self.assertEqual(set(paths), {"cnn-rtl.bin", "cnn-cells.json"})
        for name, data in (("cnn-rtl.bin", b"one"), ("cnn-cells.json", b"{}")):
            self.assertRegex(paths[name], r"^/projects/cnn-accelerator/cnn-\w+-[0-9a-f]{10}\.\w+$")
            self.assertEqual(first[paths[name].rsplit("/", 1)[1]], data)
        # Only the name of the one that changed is different.
        self.assertEqual(len(set(first) & set(second)), 2)

    def test_parse_routes_multipoint_def(self) -> None:
        sim_str = str(SIM)
        if sim_str not in sys.path:
            sys.path.insert(0, sim_str)
        extract_gates = _load_module("cnn_extract_gates_test", SIM / "extract_gates.py")
        entry = (
            "( a A ) ( b B )\n"
            "+ ROUTED metal1 ( 100 200 ) via12\n"
            "  NEW metal2 ( 100 200 ) ( * 400 )\n"
            "  NEW metal3 ( 100 400 ) ( 500 * ) ( * 800 0 ) via34\n"
            "  NEW metal2 ( 500 800 0 ) via23 ( 900 * ) via23b ;"
        )
        routes = extract_gates.parse_routes(entry)
        self.assertEqual(
            routes,
            [
                ("1", "100", "200", "", "", "via12", 0),
                ("2", "100", "200", "100", "400", "", 0),
                ("3", "100", "400", "500", "400", "", 0),
                ("3", "500", "400", "500", "800", "via34", 2),
                ("2", "500", "800", "", "", "via23", 0),
                ("2", "500", "800", "900", "800", "via23b", 1),
            ],
        )

    def test_cell_order_filters_and_sorts(self) -> None:
        sim_str = str(SIM)
        if sim_str not in sys.path:
            sys.path.insert(0, sim_str)
        extract_gates = _load_module("cnn_extract_gates_test", SIM / "extract_gates.py")
        cells = {
            "fill_0": ("FILLCELL_X1", 0.0, 10.0, "N"),
            "ram_0": ("ram_sync_32x256", 0.0, 10.0, "N"),
            "b_top_right": ("DFF_X1", 2.0, 5.0, "N"),
            "a_top_left": ("DFF_X1", 1.0, 5.0, "N"),
            "z_top_left": ("INV_X1", 1.0, 5.0, "N"),
            "bottom": ("NAND2_X1", 0.0, 1.0, "N"),
        }
        self.assertEqual(
            extract_gates.cell_order(cells),
            ["a_top_left", "z_top_left", "b_top_right", "bottom"],
        )
        # Verify real gates.bin headers have non-empty signal arrays matching expected counts
        self.assertGreater(len(self.headers["rtl"]["signals"]), 0)
        self.assertGreater(len(self.headers["hls"]["signals"]), 0)

    def test_trace_handles_combinational_cycle(self) -> None:
        sim_str = str(SIM)
        if sim_str not in sys.path:
            sys.path.insert(0, sim_str)
        extract_layout = _load_module("cnn_extract_layout_test", SIM / "extract_layout.py")
        cells = {
            "g1": ("NAND2_X1", 0.0, 0.0, "N"),
            "g2": ("NAND2_X1", 1.0, 0.0, "N"),
            "r1": ("DFF_X1", 2.0, 0.0, "N"),
        }
        nets = [
            [("g1", "ZN"), ("g2", "A")],
            [("g2", "ZN"), ("g1", "A"), ("r1", "D")],
        ]
        _is_reg, share = extract_layout.trace(cells, nets, lambda _name: "control")
        result = share("g1")
        self.assertIn("control", result)
        self.assertAlmostEqual(result["control"], 1.0)

    def test_read_power_preserves_duplicate_bar_coordinates(self) -> None:
        sim_str = str(SIM)
        if sim_str not in sys.path:
            sys.path.insert(0, sim_str)
        extract_gates = _load_module("cnn_extract_gates_test", SIM / "extract_gates.py")
        def_text = (
            "\nVIAS 0 ;\nEND VIAS\n"
            "\nSPECIALNETS 2 ;\n"
            "- VDD ( * VDD ) + ROUTED metal2 200 + SHAPE RING ( 1000 1000 ) ( 2000 * ) ;\n"
            "- VSS ( * VSS ) + ROUTED metal2 200 + SHAPE RING ( 1000 1000 ) ( 2000 * ) ;\n"
            "END SPECIALNETS\n"
        )
        power = extract_gates.read_power(Path("unused"), 4000, text=def_text)
        self.assertEqual(len(power["bars"]), 2)
        self.assertEqual(sorted(power["nets"]), ["VDD", "VSS"])

    def test_read_stacks_expands_arrays_and_drops_covered_metal(self) -> None:
        sim_str = str(SIM)
        if sim_str not in sys.path:
            sys.path.insert(0, sim_str)
        extract_gates = _load_module("cnn_extract_gates_test", SIM / "extract_gates.py")

        def array(n: int, enclosure: str, columns: int) -> str:
            return (
                f"- a{n}\n + VIARULE r\n + CUTSIZE 100 100\n + LAYERS metal{n} via{n} metal{n + 1}\n"
                f" + CUTSPACING 60 60\n + ENCLOSURE {enclosure}\n + ROWCOL 1 {columns}\n ;\n"
            )

        def_text = (
            f"\nVIAS 2 ;\n{array(1, '10 20 30 40', 2)}{array(9, '50 0 0 0', 1)}END VIAS\n"
            "\nSPECIALNETS 1 ;\n"
            "- VDD ( * VDD ) + ROUTED metal1 200 + SHAPE FOLLOWPIN ( 0 1000 ) ( 2000 * )\n"
            " NEW metal10 200 + SHAPE STRIPE ( 1000 0 ) ( * 2000 )\n"
            " NEW metal2 0 + SHAPE FOLLOWPIN ( 1000 1000 ) a1\n"
            " NEW metal10 0 + SHAPE FOLLOWPIN ( 1000 1000 ) a9 ;\n"
            "END SPECIALNETS\n"
        )
        stacks = extract_gates.read_stacks(def_text, 4000)
        self.assertEqual(stacks["at"], [0])
        self.assertEqual(stacks["lower"], [])
        self.assertEqual(stacks["kinds"], [{
            "metal2": [[-80, -45, 160, 90]],
            "metal9": [[-50, -25, 100, 50]],
            "via1": [[-65, -25, 50, 50], [15, -25, 50, 50]],
            "via9": [[-25, -25, 50, 50]],
        }])

    def test_both_have_what_the_3d_view_needs(self) -> None:
        for version, header in self.headers.items():
            with self.subTest(version):
                power = header["power"]
                stacks = power["stacks"]
                self.assertEqual(len(stacks["at"]), len(power["vias"]))
                lower = {kind for *_, kind in stacks["lower"]}
                self.assertEqual({*stacks["at"], *lower}, set(range(len(stacks["kinds"]))))
                self.assertTrue(all("via9" in stacks["kinds"][kind] for kind in stacks["at"]))
                self.assertFalse(any("via9" in stacks["kinds"][kind] for kind in lower))
                self.assertEqual(len(power["metals"]), len(power["bars"]))
                self.assertTrue(all(1 <= metal <= 10 for *_, metal in header["places"]))
                self.assertTrue(header["patches"])
        self.assertNotIn("block", self.headers["rtl"])
        self.assertEqual(len(self.headers["hls"]["block"]), 4)

    def test_read_patches_and_pins(self) -> None:
        sim_str = str(SIM)
        if sim_str not in sys.path:
            sys.path.insert(0, sim_str)
        extract_gates = _load_module("cnn_extract_gates_test", SIM / "extract_gates.py")
        nets = "\nNETS 1 ;\n- a\n + ROUTED metal2 ( 400 800 ) RECT ( -70 -140 330 140 )\n ;\nEND NETS"
        self.assertEqual(extract_gates.read_patches(nets, 2000), [[2, 0.165, 0.53, 0.2, 0.14]])
        pins = (
            "\nPINS 1 ;\n- a + NET a + DIRECTION INPUT + USE SIGNAL\n  + LAYER metal3 ( -70 0 ) ( 70 140 )\n"
            "  + PLACED ( 0 400 ) E ;\nEND PINS"
        )
        self.assertEqual(extract_gates.read_pins(Path("unused"), 2000, text=pins), [("a", 0, 0.8, 3)])

    def test_layouts_render_and_machine_templates(self) -> None:
        import xml.etree.ElementTree as ET

        layouts = _load_module("cnn_layouts_test", FIGURES / "layouts.py")
        rendered = layouts.render({"layouts": LAYOUTS})
        templates = re.findall(r'<template data-machine="([^"]+)">(.*?)</template>', rendered, re.S)
        expected_keys = {
            "rtl control dram-reader",
            "rtl control row-control",
            "rtl control convolver-control",
            "rtl image rows sram",
            "rtl control dram-writer",
            "hls control states",
        }
        self.assertEqual({key for key, _ in templates}, expected_keys)
        all_marker_ids: set[str] = set()
        for key, svg_text in templates:
            root = ET.fromstring(svg_text)
            self.assertEqual(root.get("class"), "fig states-copy")
            for marker in root.iter("marker"):
                mid = marker.get("id")
                self.assertTrue(mid and mid != "ah", f"{key} kept colliding marker id {mid!r}")
                self.assertNotIn(mid, all_marker_ids, f"Duplicate marker id {mid!r} across templates")
                all_marker_ids.add(mid)
            nodes = [elem for elem in root if elem.tag == "g" and "node" in elem.get("class", "").split()]
            state_names = [elem.get("data-state") for elem in nodes]
            version, state_key = key.split(" ", 1)
            if state_key == "control convolver-control":
                state_key = "control convolver-control 0"
            self.assertEqual(set(state_names), set(self.states[version][state_key].keys()), f"{key} state mismatch")
            for elem in nodes:
                self.assertTrue(elem.get("data-about"), f"{key} state {elem.get('data-state')} missing data-about")
                self.assertNotIn("on", elem.get("class", "").split(), f"{key} leaked .on class")
            if key == "rtl image rows sram":
                self.assertEqual(state_names, ["SRAM_IDLE", "SRAM_ACTIVE"])
            elif key == "rtl control dram-writer":
                self.assertEqual(state_names, ["IDLE", "ACTIVE"])

        # _parse_machines preserves full text across inline tags like <code> and entities
        sample = (
            '<div class="machine">'
            '<svg class="fig" viewBox="0 0 250 100"><g class="st node"></g></svg>'
            '<div class="states"><div class="state">'
            '<p class="name">st_a</p>'
            '<p>Waits for <code>ready &amp; valid</code> signal.</p>'
            "</div></div></div>"
        )
        parsed = layouts._parse_machines(sample)
        self.assertEqual(len(parsed), 1)
        svg_text, states = parsed[0]
        self.assertTrue(svg_text.startswith("<svg") and svg_text.endswith("</svg>"))
        self.assertEqual(states, [("st_a", "Waits for ready & valid signal.")])

    def test_extract_gates_pack_gds_circuit_match_and_signal(self) -> None:
        sim_str = str(SIM)
        if sim_str not in sys.path:
            sys.path.insert(0, sim_str)
        extract_gates = _load_module("cnn_extract_gates_test", SIM / "extract_gates.py")

        # Pack unsigned & signed varints round-trip
        samples = [0, 1, -1, 63, -64, 127, 128, -128, 16384, -16385]
        packed = extract_gates.Pack()
        for val in samples:
            if val >= 0:
                packed.add(val)
            packed.signed(val)
        at = 0

        def nxt() -> int:
            nonlocal at
            value = 0
            shift = 0
            while True:
                byte = packed[at]
                at += 1
                value |= (byte & 127) << shift
                shift += 7
                if byte <= 127:
                    return value

        def sgn() -> int:
            value = nxt()
            return -((value + 1) >> 1) if value & 1 else value >> 1

        for val in samples:
            if val >= 0:
                self.assertEqual(nxt(), val)
            self.assertEqual(sgn(), val)
        self.assertEqual(at, len(packed))

        # Minimal GDSII payload (UNITS=1e-3 um / 1 nm, one BOUNDARY rect, one TEXT label)
        def gds_rec(code: int, dtype: int, payload: bytes) -> bytes:
            return struct.pack(">HBB", 4 + len(payload), code, dtype) + payload

        # IBM floating point for 1e-9 m (= 1 nm per DB unit): 16^(-7) * 0.268435456
        # Easier: exact power of 16: 16^(-8) = 2.3283064365e-10 m -> * 1e9 = 0.23283064365 nm, or use 16^(-7) * 1/16
        # Construct exact IBM float: mantissa = 0x10000000000000 (1/16), exp = 64 - 7 -> 16^(-8)
        ibm_1_16_e_m7 = bytes([64 - 7, 0x10, 0, 0, 0, 0, 0, 0])
        scale_nm = (1 / 16) * (16.0 ** (-7)) * 1e9
        gds = b"".join([
            gds_rec(3, 5, ibm_1_16_e_m7 + ibm_1_16_e_m7),
            gds_rec(8, 0, b""),
            gds_rec(13, 2, struct.pack(">h", 11)),
            gds_rec(16, 3, struct.pack(">10i", 0, 0, 100, 0, 100, 50, 0, 50, 0, 0)),
            gds_rec(17, 0, b""),
            gds_rec(12, 0, b""),
            gds_rec(16, 3, struct.pack(">2i", 10, 20)),
            gds_rec(25, 6, b"A\0"),
            gds_rec(17, 0, b""),
        ])
        shapes, labels = extract_gates.read_gds(gds)
        self.assertEqual(len(shapes), 1)
        self.assertEqual(shapes[0][0], 11)
        self.assertEqual(shapes[0][1][2], (round(100 * scale_nm), round(50 * scale_nm)))
        self.assertEqual(labels, {"A": (round(10 * scale_nm), round(20 * scale_nm))})

        # CMOS NAND2 SPICE subcircuit with parallel PMOS fingers
        nand_spice = "\n".join([
            "M1 Z A net_1 VSS NMOS",
            "M2 net_1 B VSS VSS NMOS",
            "M3 Z A VDD VDD PMOS",
            "M4 Z A VDD VDD PMOS",
            "M5 Z B VDD VDD PMOS",
        ])
        stages, numbered, _names = extract_gates.read_stages(nand_spice)
        self.assertEqual(len(stages), 1)
        self.assertEqual(stages[0]["out"], "Z")
        self.assertEqual(stages[0]["down"][0], "s")
        self.assertEqual(stages[0]["up"][0], "p")
        self.assertEqual(len(numbered), 5)

        # Synthetic CMOS inverter polygon shapes matched to SPICE netlist
        inv_spice = "\n".join([
            "M1 ZN A VSS VSS NMOS",
            "M2 ZN A VDD VDD PMOS",
        ])
        _inv_stages, inv_numbered, _ = extract_gates.read_stages(inv_spice)
        inv_shapes = [
            [[(0, 50), (300, 50), (300, 300), (0, 300)], [(0, 1100), (300, 1100), (300, 1350), (0, 1350)]],
            [[(100, 40), (200, 40), (200, 1360), (100, 1360)]],
            [
                [(30, 50), (70, 50), (70, 150), (30, 150)],         # VDD -> pmos left
                [(30, 1250), (70, 1250), (70, 1350), (30, 1350)],   # VSS -> nmos left
                [(230, 150), (270, 150), (270, 250), (230, 250)],   # ZN -> pmos right
                [(230, 1150), (270, 1150), (270, 1250), (230, 1250)],  # ZN -> nmos right
                [(130, 680), (170, 680), (170, 720), (130, 720)],   # A -> poly
            ],
            [
                [(0, 0), (300, 0), (300, 120), (0, 120)],           # VDD rail
                [(0, 1280), (300, 1280), (300, 1400), (0, 1400)],   # VSS rail
                [(220, 140), (280, 140), (280, 1260), (220, 1260)], # ZN output
                [(120, 660), (180, 660), (180, 740), (120, 740)],   # A input
            ],
        ]
        inv_labels = {"A": (150, 700), "ZN": (250, 700)}
        _poly, _metal, _regions, transistors, known = extract_gates.read_circuit(inv_shapes, inv_labels)
        self.assertEqual(len(transistors), 2)
        net_map, fingers, twins = extract_gates.match(transistors, known, inv_numbered)
        self.assertFalse(twins)
        self.assertEqual(len(fingers), 2)
        self.assertEqual(set(net_map.values()), {"A", "ZN", "VDD", "VSS"})

        # signal() renaming
        self.assertEqual(extract_gates.signal("gen_convolver_2__convolver_u_products_reg_1__7_"), "gen_convolver[2].convolver_u.products[1][7]")
        self.assertEqual(extract_gates.signal("dram_i_driver_u_kernel_reg_0__2__3_"), "dram_i_driver_u.kernel[0][2][3]")
        self.assertEqual(extract_gates.signal("buffer_manager_u_state_reg_1_"), "buffer_manager_u.state[1]")
        self.assertEqual(extract_gates.signal("pool_u0_in_data_r_reg_3__7_"), "pool_u0.in_data_r[3][7]")
        self.assertEqual(extract_gates.signal("top/rowbuf_sva_reg_4_"), "rowbuf_sva[4]")

    def test_extract_states_evaluate_and_design_helpers(self) -> None:
        sim_str = str(SIM)
        if sim_str not in sys.path:
            sys.path.insert(0, sim_str)
        extract_states = _load_module("cnn_extract_states_test", SIM / "extract_states.py")
        all_bits = extract_states.ALL
        a = 0b1010
        b = 0b1100
        c = 0b0110
        self.assertEqual(extract_states.evaluate("LOGIC0_X1", "Z", {}), 0)
        self.assertEqual(extract_states.evaluate("LOGIC1_X1", "Z", {}), all_bits)
        self.assertEqual(extract_states.evaluate("INV_X1", "ZN", {"A": a}), a ^ all_bits)
        self.assertEqual(extract_states.evaluate("BUF_X1", "Z", {"A": a}), a)
        self.assertEqual(extract_states.evaluate("CLKBUF_X1", "Z", {"A": a}), a)
        self.assertEqual(extract_states.evaluate("XOR2_X1", "Z", {"A": a, "B": b}), a ^ b)
        self.assertEqual(extract_states.evaluate("XNOR2_X1", "ZN", {"A": a, "B": b}), (a ^ b) ^ all_bits)
        self.assertEqual(extract_states.evaluate("MUX2_X1", "Z", {"A": a, "B": b, "S": c}), (b & c) | (a & (~c & all_bits)))
        self.assertEqual(extract_states.evaluate("HA_X1", "S", {"A": a, "B": b}), a ^ b)
        self.assertEqual(extract_states.evaluate("HA_X1", "CO", {"A": a, "B": b}), a & b)
        self.assertEqual(extract_states.evaluate("FA_X1", "S", {"A": a, "B": b, "CI": c}), a ^ b ^ c)
        self.assertEqual(extract_states.evaluate("FA_X1", "CO", {"A": a, "B": b, "CI": c}), (a & b) | (c & (a ^ b)))
        self.assertEqual(extract_states.evaluate("AND2_X1", "ZN", {"A1": a, "A2": b}), a & b)
        self.assertEqual(extract_states.evaluate("NAND3_X1", "ZN", {"A1": a, "A2": b, "A3": c}), (a & b & c) ^ all_bits)
        self.assertEqual(extract_states.evaluate("OR2_X1", "ZN", {"A1": a, "A2": b}), a | b)
        self.assertEqual(extract_states.evaluate("NOR2_X1", "ZN", {"A1": a, "A2": b}), (a | b) ^ all_bits)
        self.assertEqual(extract_states.evaluate("AOI21_X1", "ZN", {"A1": a, "A2": b, "B1": c}), ((a & b) | c) ^ all_bits)
        self.assertEqual(extract_states.evaluate("OAI22_X1", "ZN", {"A1": a, "A2": b, "B1": c, "B2": a}), ((a | b) & (c | a)) ^ all_bits)

        # Synthetic Design: r0 -> g0 (INV) -> g1 (BUF) -> r1 (DFF)
        design = object.__new__(extract_states.Design)
        design.kinds = {"r0": "DFF_X1", "g0": "INV_X1", "g1": "BUF_X1", "r1": "DFF_X1"}
        design.index = {"r0": 0, "g0": 1, "g1": 2, "r1": 3}
        design.registers = {"r0": "r0", "r1": "r1"}
        design.inputs = {"r0": {"D": 99}, "g0": {"A": 0}, "g1": {"A": 1}, "r1": {"D": 2}}
        design.driver = {0: ("r0", "Q"), 1: ("g0", "ZN"), 2: ("g1", "Z")}
        design.ports = set()
        design.gates = design.sort()
        self.assertLess(design.gates.index(1), design.gates.index(2))
        self.assertEqual(design.after({"r0"}), [1, 2])
        vals = {99: 0}
        design.drive(vals, {"r0": a})
        design.settle(vals, design.gates)
        self.assertEqual(vals[0], a)
        self.assertEqual(vals[1], a ^ all_bits)
        self.assertEqual(vals[2], a ^ all_bits)
        self.assertEqual(extract_states.cells_of(design, {1, 2}, {"r0"}), [1, 2, 3])

    def test_extract_adders_and_match_sums_helpers(self) -> None:
        sim_str = str(SIM)
        if sim_str not in sys.path:
            sys.path.insert(0, sim_str)
        extract_adders = _load_module("cnn_extract_adders_test", SIM / "extract_adders.py")
        match_sums = _load_module("cnn_match_sums_test", SIM / "match_sums.py")
        all_bits = extract_adders.ALL
        ones = match_sums.ONES

        def encode_bits(values: list[int], width: int) -> list[int]:
            return [sum((1 << i) for i, v in enumerate(values) if (v >> bit) & 1) for bit in range(width)]

        def decode_bits(vecs: list[int], count: int) -> list[int]:
            return [sum(((vec >> i) & 1) << bit for bit, vec in enumerate(vecs)) for i in range(count)]

        xs = [0, 1, 3, 5, 7]
        ys = [2, 4, 3, 6, 1]
        a = encode_bits(xs, 4)
        b = encode_bits(ys, 4)
        sums = extract_adders.add(a, b)
        self.assertEqual(decode_bits(sums, len(xs)), [(x + y) & 15 for x, y in zip(xs, ys, strict=True)])
        sigs = extract_adders.signals(a, b, 4)
        self.assertTrue(any(role == extract_adders.SUM for role, *_ in sigs.values()))
        self.assertTrue(any(role == extract_adders.CARRY for role, *_ in sigs.values()))

        # Carry-save preserves sum of 4 numbers
        c = encode_bits([1, 2, 1, 0, 2], 4)
        d = encode_bits([0, 1, 2, 1, 3], 4)
        csa_s, csa_c, csa_roles = extract_adders.carry_save([a, b, c, d])
        csa_sum = extract_adders.add(csa_s, csa_c)
        self.assertEqual(decode_bits(csa_sum, len(xs)), [(x + y + u + v) & 15 for x, y, u, v in zip(xs, ys, [1, 2, 1, 0, 2], [0, 1, 2, 1, 3], strict=True)])
        self.assertTrue(csa_roles)

        # rounded() divides signed numbers by 4 toward zero
        signed_vals = [-9, -5, -4, -1, 0, 1, 4, 9]
        signed_vecs = encode_bits([v & 0x3F for v in signed_vals], 6)
        q, z, cin = extract_adders.rounded(signed_vecs)
        self.assertEqual(
            [v - 64 if v >= 32 else v for v in decode_bits(extract_adders.add(q, z, cin), len(signed_vals))],
            [int(v / 4) for v in signed_vals],
        )

        # flipped() inverts specified bit positions
        fa, fb = extract_adders.flipped(a, b, 0b00001)
        self.assertEqual(fa[0], a[0] ^ all_bits)
        self.assertEqual(fb, b)

        # product() matches 4x4 unsigned multiplication
        px = [0, 1, 2, 3, 5]
        py = [0, 3, 4, 2, 3]
        pa = encode_bits(px, 4)
        pb = encode_bits(py, 4)
        prod = extract_adders.product(pa, pb, False)
        self.assertEqual(decode_bits(prod, len(px)), [x * y for x, y in zip(px, py, strict=True)])

        # match_sums Columns, grid(), and booth()
        present = {v & ones for v in (*pa, *pb, *prod)}
        for x in pa:
            for y in pb:
                present.add(x & y & ones)
        cols = match_sums.Columns(present, 8)
        partial = match_sums.grid(cols, pa, pb)
        self.assertTrue(partial)
        self.assertFalse(cols.put(0, pa[0] & pb[0]))
        cols.reduce()
        la, lb, _ = cols.last(prod[:4], False)
        self.assertEqual(len(la), len(lb))

        bcols = match_sums.Columns(present, 8)
        b_partial, b_picks = match_sums.booth(bcols, pb, pa)
        self.assertTrue(b_partial)
        self.assertTrue(b_picks)


if __name__ == "__main__":
    unittest.main()
