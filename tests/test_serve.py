"""Unit tests for sitegen.serve."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from sitegen.serve import (
    _is_nix_store_path,
    _rotate_build_root,
    _snapshot_inputs,
    _snapshot_package,
)


class TestServe(unittest.TestCase):
    def test_rotate_build_root_retains_previous_generation(self) -> None:
        state: dict = {"gen": 0, "root": Path("build-0"), "prev": None}
        self.assertIsNone(_rotate_build_root(state, 1, Path("build-1")))
        self.assertEqual(state, {"gen": 1, "root": Path("build-1"), "prev": None})

        self.assertIsNone(_rotate_build_root(state, 2, Path("build-2")))
        self.assertEqual(state, {"gen": 2, "root": Path("build-2"), "prev": Path("build-1")})

        self.assertEqual(_rotate_build_root(state, 3, Path("build-3")), Path("build-1"))
        self.assertEqual(state, {"gen": 3, "root": Path("build-3"), "prev": Path("build-2")})

    def test_is_nix_store_path(self) -> None:
        self.assertTrue(_is_nix_store_path(Path("/nix/store/abc-foo")))
        with tempfile.TemporaryDirectory() as tmp:
            self.assertFalse(_is_nix_store_path(Path(tmp)))

    def test_snapshot_inputs_skips_hidden_pycache_and_nix_store(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "src"
            tpl = root / "templates"
            (src / ".hidden").mkdir(parents=True)
            (src / "__pycache__").mkdir(parents=True)
            tpl.mkdir()
            visible = src / "index.md"
            visible.write_text("# Hi\n", encoding="utf-8")
            (src / ".hidden" / "secret").write_text("x", encoding="utf-8")
            (src / "__pycache__" / "mod.pyc").write_bytes(b"x")
            template = tpl / "base.html"
            template.write_text("<html></html>\n", encoding="utf-8")

            snap = _snapshot_inputs(src, tpl, doc_dir=Path("/nix/store/abc-docs"))
            self.assertIn(str(visible), snap)
            self.assertIn(str(template), snap)
            self.assertFalse(any(".hidden" in k or "__pycache__" in k for k in snap))
            self.assertFalse(any(k.startswith("/nix/store/") for k in snap))

    def test_snapshot_package_skips_what_cargo_builds(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ("src/lib.rs", "target/release/lib.d", ".cache/x"):
                (root / name).parent.mkdir(parents=True, exist_ok=True)
                (root / name).write_text("x", encoding="utf-8")
            before = _snapshot_package(root)
            self.assertEqual(list(before), [str(root / "src/lib.rs")])
            (root / "src/lib.rs").write_text("xy", encoding="utf-8")
            self.assertNotEqual(_snapshot_package(root), before)


if __name__ == "__main__":
    unittest.main()
