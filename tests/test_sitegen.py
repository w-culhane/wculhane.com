"""Unit tests for the sitegen static site generator."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from jinja2 import Environment, FileSystemLoader, StrictUndefined

from sitegen.build import build_site
from sitegen.check import check_site
from sitegen.courses import (
    _academic_year,
    _chart_values,
    _course_sort_key,
    _term_columns,
    expand_courses_placeholders,
)
from sitegen.figures import expand_figure_placeholders, render_player
from sitegen.page import (
    alias_output_rel,
    expand_heading_dates,
    md_output_mapping,
    parse_frontmatter,
    parse_kv_attrs,
    render_sitemap,
    render_toc,
    should_skip,
    slugify,
)
from sitegen.resume import (
    _resume_dates,
    expand_resume_placeholders,
    render_resume_section,
)
from sitegen.serve import _is_nix_store_path, _rotate_build_root, _snapshot_inputs

REPO_ROOT = Path(__file__).resolve().parents[1]
TEMPLATE_DIR = REPO_ROOT / "templates"


class TestPageHelpers(unittest.TestCase):
    def test_parse_frontmatter(self) -> None:
        fm, body = parse_frontmatter('+++\ntitle = "Hello"\ntoc = true\n+++\n\n# Hello\n')
        self.assertEqual(fm, {"title": "Hello", "toc": True})
        self.assertEqual(body, "\n# Hello\n")

        fm_empty, body_plain = parse_frontmatter("# Plain\n")
        self.assertEqual(fm_empty, {})
        self.assertEqual(body_plain, "# Plain\n")

        with self.assertRaises(ValueError):
            parse_frontmatter("+++\ntitle = 'unterminated'\n")

    def test_heading_dates_and_slugify(self) -> None:
        self.assertEqual(slugify("32-bit SRAM {Spring 2026}"), "32-bit-sram")
        # Non-greedy across multiple headings on a single line
        html_in = '<h3 id="a">First {2025}</h3><h3 id="b">Second {2026}</h3>'
        html_out = expand_heading_dates(html_in)
        self.assertEqual(
            html_out,
            '<h3 id="a">First <span class="date">2025</span></h3>'
            '<h3 id="b">Second <span class="date">2026</span></h3>',
        )

    def test_render_toc(self) -> None:
        body = (
            '<h1 id="top">Top &amp; Title</h1>'
            '<h2 id="sec">Section <code>A</code></h2>'
            '<h3 id="sub">Sub</h3>'
        )
        toc = render_toc(body)
        self.assertIn('href="#top">Top &amp; Title</a>', toc)
        self.assertIn('href="#sec">Section A</a>', toc)
        self.assertIn('href="#sub">Sub</a>', toc)

        with self.assertRaises(ValueError):
            render_toc('<h2 id="a">No H1</h2>')

        with self.assertRaises(ValueError):
            render_toc('<h1 id="a">Top</h1><h3 id="b">Skipped H2</h3>')

    def test_paths_and_skip(self) -> None:
        self.assertEqual(md_output_mapping(Path("index.md")), (Path("index.html"), "/"))
        self.assertEqual(
            md_output_mapping(Path("courses.md")), (Path("courses/index.html"), "/courses/")
        )
        self.assertEqual(
            md_output_mapping(Path("projects/sram/index.md")),
            (Path("projects/sram/index.html"), "/projects/sram/"),
        )
        self.assertEqual(
            md_output_mapping(Path("404.md"), "404.html"), (Path("404.html"), "/404.html")
        )

        self.assertEqual(alias_output_rel("/courses.html"), Path("courses.html"))
        self.assertEqual(alias_output_rel("/old/"), Path("old/index.html"))
        with self.assertRaises(ValueError):
            alias_output_rel("relative.html")
        with self.assertRaises(ValueError):
            alias_output_rel("/")

        self.assertTrue(should_skip(Path("projects/sram/_figures/meta.json")))
        self.assertTrue(should_skip(Path(".git/HEAD")))
        self.assertFalse(should_skip(Path(".well-known/security.txt")))

    def test_kv_attrs_and_sitemap(self) -> None:
        self.assertEqual(
            parse_kv_attrs('part="cell" caption="A & B"'),
            {"part": "cell", "caption": "A & B"},
        )
        with self.assertRaises(ValueError):
            parse_kv_attrs("missing_equals")

        xml = render_sitemap(["https://example.com/b/", "https://example.com/a/"])
        self.assertLess(xml.index("/a/"), xml.index("/b/"))


class TestCourses(unittest.TestCase):
    def test_sort_and_academic_year(self) -> None:
        codes = [{"code": "ECE 511"}, {"code": "ECE 46"}, {"code": "CSCI 127"}]
        self.assertEqual(
            [c["code"] for c in sorted(codes, key=_course_sort_key)],
            ["CSCI 127", "ECE 46", "ECE 511"],
        )
        self.assertEqual(_academic_year("Fall 2025"), "2025\u201326")
        self.assertEqual(_academic_year("Spring 2026"), "2025\u201326")
        self.assertEqual(_academic_year("Summer 2026"), "2025\u201326")
        self.assertEqual(_academic_year("Fall 2025-26"), "2025\u201326")
        with self.assertRaises(ValueError):
            _academic_year("Q1 2026")

    def test_term_columns_and_expand(self) -> None:
        sample = {
            "width": 300,
            "height": 200,
            "groups": [
                {
                    "name": "Core",
                    "color": "#eef",
                    "dark_color": "#112",
                    "line_color": "#336",
                    "dark_line_color": "#88f",
                }
            ],
            "terms": [
                {
                    "name": "Fall 2025",
                    "credits": 3,
                    "headers": [
                        {"x": 10, "y": 0, "w": 100, "show_credits": True},
                        {"x": 10, "y": 180, "w": 100, "show_credits": False},
                    ],
                },
                {
                    "name": "Spring 2026",
                    "credits": 3,
                    "headers": [{"x": 160, "y": 0, "w": 100, "show_credits": True}],
                },
            ],
            "courses": [
                {
                    "id": "c1",
                    "code": "ECE 101",
                    "title": "Intro",
                    "title_lines": ["Intro"],
                    "term": "Fall 2025",
                    "instructor_label": "Smith",
                    "credits": 3,
                    "group": "Core",
                    "x": 10,
                    "y": 50,
                    "w": 100,
                    "h": 40,
                },
                {
                    "id": "c2",
                    "code": "ECE 201",
                    "title": "Next",
                    "title_lines": ["Next"],
                    "term": "Spring 2026",
                    "instructor_label": "Jones",
                    "credits": 3,
                    "group": "Core",
                    "x": 160,
                    "y": 50,
                    "w": 100,
                    "h": 40,
                },
            ],
            "edges": [{"from": "c1", "to": "c2", "d": "M110 70H160", "arrow": "", "is_coreq": False}],
            "junctions": [],
        }
        cols = _term_columns(sample["terms"], sample["courses"], sample["width"])
        self.assertEqual(cols, [(0.0, 135.0), (135.0, 300.0)])

        values = _chart_values("grad", {"title": "Grad", "catalog": "https://x/?q={code}"}, sample)
        self.assertEqual(values["height"], 180)
        self.assertEqual(values["courses"][0]["href"], "https://x/?q=ECE%20101")
        self.assertEqual(list(values["years"].keys()), ["2025\u201326"])

        with tempfile.TemporaryDirectory() as tmp:
            doc_dir = Path(tmp)
            (doc_dir / "courses_grad.json").write_text(json.dumps(sample), encoding="utf-8")
            env = Environment(
                loader=FileSystemLoader(TEMPLATE_DIR), autoescape=True, undefined=StrictUndefined
            )
            rendered = expand_courses_placeholders(
                "<!-- courses:grad -->",
                {"grad": {"title": "Grad"}},
                doc_dir,
                env,
            )
            self.assertIn("ECE 101", rendered)
            self.assertIn("viewer-bar", rendered)
            with self.assertRaises(ValueError):
                expand_courses_placeholders("<!-- courses:missing -->", {}, doc_dir, env)


class TestResumeAndFigures(unittest.TestCase):
    def test_resume_rendering(self) -> None:
        self.assertEqual(_resume_dates({"date": "May 2026"}), '<span class="date">May 2026</span>')
        self.assertIn("&nbsp;", _resume_dates({"start": "Jan 2025", "end": "Dec 2025"}))
        html_out = render_resume_section(
            "education",
            [
                {
                    "id": "ncsu",
                    "institution": "NC State",
                    "degree": "M.S. <CE>",
                    "gpa": "4.0",
                    "date": "2026",
                    "bullets": ["Thesis & work"],
                }
            ],
        )
        self.assertIn("GPA: 4.0", html_out)
        self.assertIn("M.S. &lt;CE&gt;", html_out)
        self.assertIn("Thesis &amp; work", html_out)

        with tempfile.TemporaryDirectory() as tmp:
            doc_dir = Path(tmp)
            (doc_dir / "resume.toml").write_text(
                '[[projects]]\nid = "p1"\nname = "Demo"\ndate = "2026"\nbullets = ["One"]\n',
                encoding="utf-8",
            )
            out = expand_resume_placeholders("<!-- resume:projects -->", doc_dir)
            self.assertIn('<h3 class="entry" id="p1">Demo', out)

    def test_figures_and_player_escaping(self) -> None:
        player = render_player("10", "2", unit='cycle"x')
        self.assertIn('aria-label="Previous cycle&quot;x"', player)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            figs = root / "_figures"
            figs.mkdir()
            data_dir = root / "inputs"
            data_dir.mkdir()
            (data_dir / "val.txt").write_text("42", encoding="utf-8")
            (figs / "plain.svg").write_text("<svg/>\n", encoding="utf-8")
            (figs / "with_inputs.py").write_text(
                "def render(inputs, tag='x'):\n"
                "    return f'<{tag}>' + (inputs['sim'] / 'val.txt').read_text() + f'</{tag}>'\n",
                encoding="utf-8",
            )
            (figs / "no_inputs.py").write_text(
                "def render(label='ok'):\n    return f'<span>{label}</span>'\n",
                encoding="utf-8",
            )

            out = expand_figure_placeholders(
                '<!-- figure:_figures/plain --> '
                '<!-- figure:_figures/with_inputs tag="b" --> '
                '<!-- figure:_figures/no_inputs label="hi" -->',
                root,
                {"sim": data_dir},
            )
            self.assertEqual(out, "<svg/> <b>42</b> <span>hi</span>")

            with self.assertRaises(ValueError):
                expand_figure_placeholders('<!-- figure:_figures/plain a="1" -->', root, {})


class TestBuildAndCheck(unittest.TestCase):
    def _make_minimal_site(self, src: Path) -> None:
        (src / "css").mkdir(parents=True)
        (src / "js").mkdir(parents=True)
        (src / "css" / "style.css").write_text("body{}\n", encoding="utf-8")
        (src / "css" / "toc.css").write_text(".toc{}\n", encoding="utf-8")
        (src / "js" / "toc.js").write_text("console.log('toc');\n", encoding="utf-8")
        (src / "js" / "app.js").write_text('import "./toc.js";\n', encoding="utf-8")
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


if __name__ == "__main__":
    unittest.main()
