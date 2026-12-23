"""Unit tests for sitegen.courses, sitegen.resume, and sitegen.figures."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from jinja2 import Environment, FileSystemLoader, StrictUndefined

from sitegen.courses import (
    _academic_year,
    _chart_values,
    _course_sort_key,
    _term_columns,
    expand_courses_placeholders,
)
from sitegen.figures import expand_figure_placeholders, render_player
from sitegen.resume import (
    _resume_dates,
    expand_resume_placeholders,
    render_resume_section,
)

TEMPLATE_DIR = Path(__file__).resolve().parents[1] / "templates"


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


if __name__ == "__main__":
    unittest.main()
