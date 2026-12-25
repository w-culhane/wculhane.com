"""Unit tests for sitegen.build and sitegen.check."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path

from sitegen.build import build_site
from sitegen.check import check_site

TEMPLATE_DIR = Path(__file__).resolve().parents[1] / "templates"


class TestBuildAndCheck(unittest.TestCase):
    def _make_minimal_site(self, src: Path) -> None:
        (src / "css").mkdir(parents=True)
        (src / "js").mkdir(parents=True)
        (src / "css" / "style.css").write_text("body{}\n", encoding="utf-8")
        (src / "css" / "toc.css").write_text(".toc{}\n", encoding="utf-8")
        (src / "js" / "toc.js").write_text("console.log('toc');\n", encoding="utf-8")
        (src / "js" / "helper.js").write_text("export const x = 1;\n", encoding="utf-8")
        (src / "js" / "app.js").write_text('import "./toc.js";\nimport "./helper.js";\n', encoding="utf-8")
        (src / "robots.txt").write_text("user-agent: *\n", encoding="utf-8")
        (src / "index.md").write_text(
            '+++\ntoc = true\nscripts = ["app"]\n+++\n\n# Home\n\n## Intro\n\nSee [courses](/courses/).\n',
            encoding="utf-8",
        )
        (src / "courses.md").write_text(
            '+++\naliases = ["/courses.html"]\n+++\n\n# Courses\n',
            encoding="utf-8",
        )
        (src / "projects.md").write_text("# Projects\n", encoding="utf-8")
        (src / "resume.md").write_text("# Resume\n", encoding="utf-8")
        (src / "404.md").write_text(
            '+++\noutput = "404.html"\nsitemap = false\nnoindex = true\n+++\n\n# 404\n',
            encoding="utf-8",
        )

    def test_build_check_and_asset_cache(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "src"
            dst1 = root / "dst1"
            dst2 = root / "dst2"
            marker = root / "runs.txt"
            self._make_minimal_site(src)

            proj_figs = src / "demo" / "_figures"
            proj_figs.mkdir(parents=True)
            (src / "demo" / "index.md").write_text("# Demo\n", encoding="utf-8")
            (proj_figs / "data.txt").write_text("v1", encoding="utf-8")
            (proj_figs / "assets.py").write_text(
                "from pathlib import Path\n"
                f"MARKER = Path({str(marker)!r})\n"
                "def files():\n"
                "    count = int(MARKER.read_text()) if MARKER.exists() else 0\n"
                "    MARKER.write_text(str(count + 1))\n"
                "    return {'out.txt': (Path(__file__).parent / 'data.txt').read_bytes()}\n",
                encoding="utf-8",
            )

            cache: dict = {}
            build_site(src, TEMPLATE_DIR, dst1, asset_cache=cache)
            self.assertEqual(marker.read_text(), "1")
            self.assertEqual((dst1 / "demo" / "out.txt").read_text(), "v1")
            self.assertIn('<script type="module" src="/js/app.js"></script>', (dst1 / "index.html").read_text())
            index_html = (dst1 / "index.html").read_text()
            self.assertIn('<link rel="modulepreload" href="/js/helper.js">', index_html)
            self.assertNotIn('<link rel="modulepreload" href="/js/toc.js">', index_html)
            self.assertNotIn('<link rel="modulepreload" href="/js/app.js">', index_html)
            self.assertEqual(check_site(dst1), [])

            # Second build with unchanged inputs hits cache
            build_site(src, TEMPLATE_DIR, dst2, asset_cache=cache)
            self.assertEqual(marker.read_text(), "1")
            self.assertEqual((dst2 / "demo" / "out.txt").read_text(), "v1")

            # Mutating _figures input invalidates cache
            (proj_figs / "data.txt").write_text("v2-longer", encoding="utf-8")
            build_site(src, TEMPLATE_DIR, dst2, asset_cache=cache)
            self.assertEqual(marker.read_text(), "2")
            self.assertEqual((dst2 / "demo" / "out.txt").read_text(), "v2-longer")

    def test_check_catches_errors(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "src"
            dst = root / "dst"
            self._make_minimal_site(src)
            (src / "index.md").write_text(
                "# Home\n\n[broken](/missing/) [badfrag](/courses/#nope)\n",
                encoding="utf-8",
            )
            (src / "js" / "app.js").write_text('fetch("/missing.json");\n', encoding="utf-8")
            build_site(src, TEMPLATE_DIR, dst)
            (dst / ".files").write_text("leak", encoding="utf-8")

            errors = check_site(dst, required_files=["need.txt"])
            joined = "\n".join(errors)
            self.assertIn("Forbidden file leaked", joined)
            self.assertIn("Missing required file: need.txt", joined)
            self.assertIn("broken internal href='/missing/'", joined)
            self.assertIn("broken fragment href='/courses/#nope'", joined)
            self.assertIn("broken path '/missing.json'", joined)

    def test_output_collision(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "src"
            dst = root / "dst"
            self._make_minimal_site(src)
            (src / "dup.md").write_text('+++\naliases = ["/courses.html"]\n+++\n# Dup\n', encoding="utf-8")
            with self.assertRaises(ValueError):
                build_site(src, TEMPLATE_DIR, dst)

    def test_plugin_cache_per_build(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "src"
            dst = root / "dst"
            loads = root / "loads.txt"
            self._make_minimal_site(src)

            figs = src / "demo" / "_figures"
            figs.mkdir(parents=True)
            (figs / "item.py").write_text(
                "from pathlib import Path\n"
                f"LOADS = Path({str(loads)!r})\n"
                "count = int(LOADS.read_text()) if LOADS.exists() else 0\n"
                "LOADS.write_text(str(count + 1))\n"
                "def render(label='x'):\n"
                "    return f'<span>{label}</span>'\n",
                encoding="utf-8",
            )
            (src / "demo" / "index.md").write_text(
                '# Demo\n\n<!-- figure:_figures/item label="a" -->\n\n<!-- figure:_figures/item label="b" -->\n',
                encoding="utf-8",
            )

            build_site(src, TEMPLATE_DIR, dst)
            self.assertEqual(loads.read_text(), "1")
            html_out = (dst / "demo" / "index.html").read_text(encoding="utf-8")
            self.assertIn("<span>a</span>", html_out)
            self.assertIn("<span>b</span>", html_out)

            # A subsequent build re-executes the plugin module
            build_site(src, TEMPLATE_DIR, dst)
            self.assertEqual(loads.read_text(), "2")

    def test_load_plugin_helper_shares_build_cache(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "src"
            dst = root / "dst"
            helper_loads = root / "helper_loads.txt"
            self._make_minimal_site(src)

            figs = src / "demo" / "_figures"
            figs.mkdir(parents=True)
            (figs / "shared.py").write_text(
                "from pathlib import Path\n"
                f"LOADS = Path({str(helper_loads)!r})\n"
                "count = int(LOADS.read_text()) if LOADS.exists() else 0\n"
                "LOADS.write_text(str(count + 1))\n"
                "def tag(name):\n"
                "    return f'<b>{name}</b>'\n",
                encoding="utf-8",
            )
            for mod_name in ("one", "two"):
                (figs / f"{mod_name}.py").write_text(
                    "from pathlib import Path\n"
                    "HERE = Path(__file__).parent\n"
                    "def render(load_plugin):\n"
                    "    shared = load_plugin(HERE / 'shared.py')\n"
                    f"    return shared['tag']('{mod_name}')\n",
                    encoding="utf-8",
                )
            (src / "demo" / "index.md").write_text(
                "# Demo\n\n<!-- figure:_figures/one -->\n\n<!-- figure:_figures/two -->\n",
                encoding="utf-8",
            )

            build_site(src, TEMPLATE_DIR, dst)
            self.assertEqual(helper_loads.read_text(), "1")
            html_out = (dst / "demo" / "index.html").read_text(encoding="utf-8")
            self.assertIn("<b>one</b>", html_out)
            self.assertIn("<b>two</b>", html_out)

            # Next build gets a fresh cache and re-executes the helper
            build_site(src, TEMPLATE_DIR, dst)
            self.assertEqual(helper_loads.read_text(), "2")

    def test_check_poster_and_minimal_without_courses(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "src"
            dst = root / "dst"
            tpl = root / "templates"
            tpl.mkdir()
            (tpl / "base.html").write_text(
                '<!DOCTYPE html><html><head><meta charset="utf-8">'
                "<title>{{ title }}</title></head><body>{{ content }}</body></html>\n",
                encoding="utf-8",
            )
            (src / "css").mkdir(parents=True)
            (src / "css" / "style.css").write_text("body{}\n", encoding="utf-8")
            (src / "robots.txt").write_text("user-agent: *\n", encoding="utf-8")
            (src / "index.md").write_text("# Home\n", encoding="utf-8")
            (src / "404.md").write_text(
                '+++\noutput = "404.html"\nsitemap = false\nnoindex = true\n+++\n\n# 404\n',
                encoding="utf-8",
            )

            build_site(src, tpl, dst)
            self.assertEqual(check_site(dst), [])
            self.assertTrue(
                any("courses/index.html" in e for e in check_site(dst, required_files=["courses/index.html"]))
            )

            (src / "index.md").write_text(
                '# Home\n\n<video poster="/missing.webp"></video>\n',
                encoding="utf-8",
            )
            build_site(src, tpl, dst)
            errors = check_site(dst)
            self.assertTrue(any("poster='/missing.webp'" in e for e in errors))

    def test_check_duplicate_ids_and_template_exclusion(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "src"
            dst = root / "dst"
            self._make_minimal_site(src)
            (src / "index.md").write_text(
                "# Home\n\n"
                '<svg><marker id="dup"></marker></svg>\n'
                '<svg><marker id="dup"></marker></svg>\n'
                '<template><div id="tmpl-only"></div><div id="tmpl-only"></div></template>\n'
                '<div id="tmpl-only"></div>\n',
                encoding="utf-8",
            )
            build_site(src, TEMPLATE_DIR, dst)
            errors = check_site(dst)
            self.assertTrue(any("duplicate id 'dup'" in e for e in errors), errors)
            self.assertFalse(any("tmpl-only" in e for e in errors), errors)

    def test_module_preloads_generated_js_and_comment_stripping(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "src"
            dst = root / "dst"
            self._make_minimal_site(src)
            (src / "js" / "commented.js").write_text("export const c = 1;\n", encoding="utf-8")
            (src / "js" / "app.js").write_text(
                '// import "./commented.js";\n'
                '/* import "./toc.js"; */\n'
                'import "./generated-meta.js";\n',
                encoding="utf-8",
            )
            js_figs = src / "js" / "_figures"
            js_figs.mkdir(parents=True)
            (js_figs / "assets.py").write_text(
                "def files():\n"
                "    return {'generated-meta.js': b'import \"./helper.js\";\\nexport const g = 1;\\n'}\n",
                encoding="utf-8",
            )
            build_site(src, TEMPLATE_DIR, dst)
            index_html = (dst / "index.html").read_text(encoding="utf-8")
            self.assertIn('<link rel="modulepreload" href="/js/generated-meta.js">', index_html)
            self.assertIn('<link rel="modulepreload" href="/js/helper.js">', index_html)
            self.assertNotIn("commented.js", index_html)
            self.assertEqual(check_site(dst), [])

    def test_check_skips_js_object_keys_but_checks_ternary_paths(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "src"
            dst = root / "dst"
            self._make_minimal_site(src)
            (src / "js" / "app.js").write_text(
                'const map = {\n  "./stack3d_bg.js": {},\n  "./other_missing.js": () => 1,\n};\n'
                'const url = true ? "/missing-ternary.json" : "/js/app.js";\n'
                "console.log(map, url);\n",
                encoding="utf-8",
            )
            build_site(src, TEMPLATE_DIR, dst)
            errors = check_site(dst)
            joined = "\n".join(errors)
            self.assertNotIn("stack3d_bg.js", joined)
            self.assertNotIn("other_missing.js", joined)
            self.assertIn("broken path '/missing-ternary.json'", joined)


if __name__ == "__main__":
    unittest.main()
