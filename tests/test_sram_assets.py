"""Unit tests for SRAM figure asset helpers and simulation utilities."""

from __future__ import annotations

import gzip
import importlib.util
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRAM = ROOT / "src" / "projects" / "sram"
FIGURES = SRAM / "_figures"
SIM = SRAM / "_simulation"


def _load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


class TestSramAssets(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.assets = _load_module("sram_assets_test", FIGURES / "assets.py")
        cls.meta = cls.assets.load_meta()

    def test_bounds_grow_and_layer_paths(self) -> None:
        self.assertEqual(self.assets.bounds([[10, 20, 30, 40], [0, 50, 20, 10]]), (0, 20, 40, 40))
        self.assertEqual(self.assets.grow((10, 20, 30, 40), 5), (5, 15, 40, 50))
        paths = self.assets.layer_paths([{"id": "m1", "name": "Metal 1", "shapes": [[1, 2, 3, 4]]}])
        self.assertEqual(paths, [{"id": "m1", "name": "Metal 1", "d": "M1 2h3v4h-3z"}])

    def test_palette_css_and_meta_js(self) -> None:
        css = self.assets.sram_palette_css(self.meta)
        self.assertIn(".ly-m1", css)
        self.assertIn(".key.nmos", css)

        js = self.assets.sram_meta_js(self.meta)
        layer_match = re.search(r"export const LAYER_OF = (\[.*?\]);", js)
        self.assertIsNotNone(layer_match)
        self.assertEqual(json.loads(layer_match.group(1)), self.meta["layerOrder"])
        self.assertIn(f"export const GATE = {self.meta['layerOrder'].index('gate')};", js)

    def test_circuit_boxes_and_sram_picture(self) -> None:
        layout = {
            "w": 1000,
            "h": 800,
            "cells": [[[100, 100, 200, 150], [100, 250, 200, 150]]],
            "parts": {"full_write_col_decoder_power": [[0, 0, 50, 50], [100, 0, 50, 50]]},
            "devs": {"full_write_col_decoder_power": {"M1": [[120, 120, 30, 40]]}},
            "layers": [{"id": "m1", "d": "M0 0h100v50h-100z"}],
        }
        specs = {
            "cell": {"ratio": 2.0},
            "matrix": {},
            "full_write_col_decoder_power": {"ratio": 1.5, "inside": True},
        }
        boxes = self.assets.circuit_boxes(layout, specs)
        self.assertEqual(boxes["cell"]["circuit"], [100, 100, 200, 150])
        self.assertEqual(boxes["matrix"]["circuit"], [100, 100, 200, 300])
        self.assertLessEqual(boxes["full_write_col_decoder_power"]["box"][0] + boxes["full_write_col_decoder_power"]["box"][2], layout["w"] + 40)

        svg = self.assets.sram_picture(
            layout,
            [{"label": "Cell", "box": [100, 100, 200, 150], "kind": "both"}],
            self.meta,
        )
        self.assertTrue(svg.startswith("<svg "))
        self.assertIn(">Cell</text>", svg)
        self.assertIn('d="M0 0h100v50h-100z"', svg)


class TestSramSimulation(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        sim_str = str(SIM)
        if sim_str not in sys.path:
            sys.path.insert(0, sim_str)
        cls.waveforms = _load_module("sram_waveforms_test", SIM / "waveforms.py")
        cls.gds = _load_module("sram_gds_test", SIM / "gds.py")

    def test_waveforms_read_synthetic_tr0_gz(self) -> None:
        names = ["TIME", "v(clk)", "v(wbl0)", "v(wblb0)", "v(rbl0)", "v(dr0)"] + [
            f"v({s})" for s in self.waveforms.SIGNALS[6:]
        ]
        header_lines: list[str] = []
        current = ""
        for token in names:
            if current and len(current) + 1 + len(token) > 79:
                header_lines.append(current)
                current = token
            else:
                current = f"{current} {token}".lstrip()
        if current:
            header_lines.append(current)
        row0 = [0.0, 0.0, 0.7, 0.0, 0.7, 0.0, 0.0, 0.0, 0.0, 0.7, 0.7, 0.0]
        row1 = [1e-10, 0.7, 0.7, 0.0, 0.5, 0.7, 0.7, 0.0, 0.7, 0.5, 0.7, 0.7]
        sentinel = [1e30] * len(names)

        def fmt(r: list[float]) -> str:
            return " ".join(f"{v:.4E}" for v in r)

        header = "\n".join(header_lines)
        content = f"TITLE\n{header}\n$&%#\n{fmt(row0)}\n{fmt(row1)}\n{fmt(sentinel)}\n"
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "timing.tr0.gz"
            path.write_bytes(gzip.compress(content.encode("utf-8")))
            parsed = self.waveforms.read(path)
            self.assertEqual(parsed["time"], [0.0, 1e-10])
            self.assertEqual(parsed["clk"], [0.0, 0.7])
            self.assertEqual(parsed["xi32.wwl<0>"], [0.0, 0.7])

    def test_gds_geometry_wires_swap_page_name_join_rows_and_match(self) -> None:
        # widen()
        sliver = (10, 0, 5, 20)
        neighbor = (15, 0, 40, 20)
        self.assertEqual(self.gds.widen(sliver, {sliver, neighbor}), (10, 0, 45, 20))
        wide = (10, 0, 30, 20)
        self.assertEqual(self.gds.widen(wide, {wide}), wide)

        # overlap() & share_edge()
        self.assertTrue(self.gds.overlap((0, 0, 10, 10), (5, 5, 10, 10)))
        self.assertFalse(self.gds.overlap((0, 0, 10, 10), (10, 0, 10, 10)))
        self.assertTrue(self.gds.share_edge((0, 0, 10, 10), (10, 0, 10, 10)))
        self.assertFalse(self.gds.share_edge((0, 0, 10, 10), (10, 10, 10, 10)))

        # Wires union-find
        wires = self.gds.Wires({"m1": [[0, 0, 10, 10], [10, 0, 10, 10], [50, 0, 10, 10]]})
        self.assertEqual(wires.net(0), wires.net(1))
        self.assertNotEqual(wires.net(0), wires.net(2))
        self.assertEqual(wires.under("m1", (2, 2, 4, 4)), [0])

        # swap()
        devices = [
            ("n", "gA", ("mid", "VDD")),
            ("n", "gB", ("GND", "mid")),
        ]
        swapped = self.gds.swap(devices, r"mid")
        self.assertEqual(swapped, [("n", "gB", ("mid", "VDD")), ("n", "gA", ("GND", "mid"))])

        # page_name()
        renames = [(r"c(\d+)_q", r"Q@{}")]
        self.assertEqual(self.gds.page_name("c0_q", renames), "Q")
        self.assertEqual(self.gds.page_name("c5_q", renames), "Q@1 1")
        self.assertEqual(self.gds.page_name("keep", renames), "keep")

        # join_rows()
        self.assertEqual(
            self.gds.join_rows([(10, 20, 5, 10), (30, 20, 8, 10), (0, 50, 4, 6)]),
            [(10, 20, 28, 10), (0, 50, 4, 6)],
        )

        # match() determinism on a symmetric pair of parallel transistors
        layout = [("n", 1, (2, 3)), ("n", 4, (2, 3))]
        netlist = [("n", "G1", ("A", "B")), ("n", "G2", ("A", "B"))]
        pins = {2: "A", 3: "B"}
        first = self.gds.match(layout, netlist, pins)
        for _ in range(5):
            self.assertEqual(self.gds.match(layout, netlist, pins), first)


if __name__ == "__main__":
    unittest.main()
