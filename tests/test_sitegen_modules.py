"""Unit tests for sitegen courses, resume, video, figures, and CLI modules."""

from __future__ import annotations

import copy
import io
import json
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

from jinja2 import Environment, FileSystemLoader
from PIL import Image

from sitegen.__main__ import _parse_inputs, main
from sitegen.courses import (
    _academic_year,
    _chart_values,
    _course_sort_key,
    _term_columns,
    expand_courses_placeholders,
)
from sitegen.figures import expand_figure_placeholders, expand_player_placeholders
from sitegen.resume import _resume_dates, expand_resume_placeholders, render_resume_section
from sitegen.video import expand_video_placeholders, render_video

TEMPLATE_DIR = Path(__file__).resolve().parents[1] / "templates"


def _sample_course_data() -> dict:
    return {
        "width": 400,
        "height": 300,
        "groups": [
            {"name": "core", "label": "Core", "color": "#112233"},
        ],
        "terms": [
            {
                "name": "Fall 2024",
                "headers": [
                    {"x": 10, "y": 10, "w": 100, "show_credits": True, "label": "Fall 2024"},
                    {"x": 10, "y": 240, "w": 100, "show_credits": False, "label": "Fall 2024"},
                ],
            },
            {
                "name": "Spring 2025",
                "headers": [
                    {"x": 160, "y": 10, "w": 100, "show_credits": True, "label": "Spring 2025"},
                    {"x": 160, "y": 240, "w": 100, "show_credits": False, "label": "Spring 2025"},
                ],
            },
        ],
        "courses": [
            {
                "id": "c2",
                "code": "ECE 201",
                "title": "Circuits",
                "term": "Spring 2025",
                "group": "core",
                "instructor_label": "Doe",
                "credits": 3,
                "x": 160,
                "y": 50,
                "w": 100,
                "h": 40,
            },
            {
                "id": "c1",
                "code": "ECE 101A",
                "title": "Intro",
                "term": "Fall 2024",
                "group": "core",
                "instructor_label": "Smith",
                "credits": 4,
                "x": 10,
                "y": 50,
                "w": 100,
                "h": 40,
            },
        ],
        "edges": [
            {"from": "c1", "to": "c2", "is_coreq": False},
            {"from": "c1", "to": "c2", "is_coreq": True},
        ],
        "junctions": [
            {"from": "c1", "x": 120, "y": 70},
        ],
    }


class TestCoursesModule(unittest.TestCase):
    def test_sort_key_and_academic_year(self) -> None:
        self.assertEqual(_course_sort_key({"code": "ECE 101A"}), ("ECE", 101, "A"))
        self.assertEqual(_course_sort_key({"code": "SPECIAL"}), ("SPECIAL", 0, ""))
        self.assertEqual(_academic_year("Fall 2024"), "2024\u201325")
        self.assertEqual(_academic_year("Spring 2025"), "2024\u201325")
        self.assertEqual(_academic_year("Summer 2025"), "2024\u201325")
        self.assertEqual(_academic_year("Fall 2024-25"), "2024\u201325")
        with self.assertRaises(ValueError):
            _academic_year("Invalid Term")

    def test_term_columns_and_non_mutating_chart_values(self) -> None:
        data = _sample_course_data()
        before = copy.deepcopy(data)
        cols = _term_columns(data["terms"], data["courses"], data["width"])
        self.assertEqual(cols, [(0.0, 135.0), (135.0, 400.0)])

        values = _chart_values("grad", {"catalog": "https://ex/{code}", "title": "Grad"}, data)
        self.assertEqual(data, before)
        self.assertEqual(values["height"], 240)
        self.assertEqual(values["line_kinds"], [("prereq", "prerequisite"), ("coreq", "corequisite")])
        self.assertEqual([c["code"] for c in values["groups"]["core"]["courses"]], ["ECE 101A", "ECE 201"])
        self.assertEqual(values["courses"][1]["href"], "https://ex/ECE%20101A")
        self.assertIn("2024\u201325", values["years"])

    def test_expand_courses_placeholders(self) -> None:
        env = Environment(loader=FileSystemLoader(str(TEMPLATE_DIR)), autoescape=True)
        with tempfile.TemporaryDirectory() as tmp:
            doc_dir = Path(tmp)
            (doc_dir / "courses_grad.json").write_text(json.dumps(_sample_course_data()), encoding="utf-8")
            html = "<div><!-- courses:grad --></div>"
            out = expand_courses_placeholders(html, {"grad": {"title": "Grad Plan"}}, doc_dir, env)
            self.assertIn("ECE 101A", out)
            self.assertIn("ECE 201", out)
            with self.assertRaises(ValueError):
                expand_courses_placeholders(html, {}, doc_dir, env)
            with self.assertRaises(ValueError):
                expand_courses_placeholders(html, {"grad": {}}, None, env)
            with self.assertRaises(FileNotFoundError):
                expand_courses_placeholders("<!-- courses:missing -->", {"missing": {}}, doc_dir, env)


class TestResumeModule(unittest.TestCase):
    def test_dates_and_sections(self) -> None:
        self.assertEqual(_resume_dates({"date": "May 2025"}), '<span class="date">May 2025</span>')
        self.assertEqual(
            _resume_dates({"date": "May 2024, Aug 2024"}),
            '<span class="date range">May&nbsp;2024, Aug&nbsp;2024</span>',
        )
        self.assertEqual(
            _resume_dates({"start": "Jan 2023", "end": "May 2024"}),
            '<span class="date range">Jan&nbsp;2023&nbsp;– May&nbsp;2024</span>',
        )
        rendered = render_resume_section(
            "education",
            [
                {
                    "id": "u",
                    "institution": "State <U>",
                    "degree": "BS ECE",
                    "gpa": "3.9",
                    "date": "May 2024",
                    "page": "/projects/",
                    "bullets": ["Honors & Awards"],
                }
            ],
        )
        self.assertIn('id="u"', rendered)
        self.assertIn('<a href="/projects/">State &lt;U&gt;</a>', rendered)
        self.assertIn("GPA: 3.9", rendered)
        self.assertIn("<li>Honors &amp; Awards</li>", rendered)

    def test_expand_resume_placeholders(self) -> None:
        self.assertEqual(expand_resume_placeholders("<p>plain</p>", None), "<p>plain</p>")
        with self.assertRaises(ValueError):
            expand_resume_placeholders("<!-- resume:work -->", None)
        with tempfile.TemporaryDirectory() as tmp:
            doc_dir = Path(tmp)
            with self.assertRaises(FileNotFoundError):
                expand_resume_placeholders("<!-- resume:work -->", doc_dir)
            (doc_dir / "resume.toml").write_text(
                '[[work]]\nid = "acme"\ncompany = "Acme"\ntitle = "Intern"\n'
                'location = "Austin, TX"\nstart = "May 2024"\nend = "Aug 2024"\n'
                'bullets = ["Built tests"]\n',
                encoding="utf-8",
            )
            out = expand_resume_placeholders("<!-- resume:work -->", doc_dir)
            self.assertIn("Acme", out)
            self.assertIn("Built tests", out)


class TestVideoModule(unittest.TestCase):
    def test_render_and_expand_video(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            media_dir = Path(tmp)
            Image.new("RGB", (320, 180), color=(10, 20, 30)).save(media_dir / "clip.webp", "WEBP")
            html = render_video("clip", media_dir, "A & B", 'Demo "clip"')
            self.assertIn('width="320" height="180"', html)
            self.assertIn('aria-label="Demo &quot;clip&quot;"', html)
            self.assertIn("<figcaption>A &amp; B</figcaption>", html)
            expanded = expand_video_placeholders(
                '<!-- video:clip caption="Demo" label="Clip" -->', media_dir
            )
            self.assertIn('<video src="/media/clip.mp4"', expanded)


class TestFiguresModule(unittest.TestCase):
    def test_expand_figure_and_player_placeholders(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            page_dir = Path(tmp)
            (page_dir / "static.svg").write_text("<svg/>\n", encoding="utf-8")
            self.assertEqual(
                expand_figure_placeholders("<!-- figure:static -->", page_dir, {}),
                "<svg/>",
            )
            with self.assertRaises(ValueError):
                expand_figure_placeholders('<!-- figure:static a="1" -->', page_dir, {})
            with self.assertRaises(FileNotFoundError):
                expand_figure_placeholders("<!-- figure:missing -->", page_dir, {})

        player = expand_player_placeholders('<!-- player: steps="12" step="3" unit="frame" -->')
        self.assertIn('aria-label="Previous frame"', player)
        self.assertIn('aria-label="Frame"', player)
        self.assertIn('max="12" value="3"', player)
        self.assertIn("<output>3 / 12</output>", player)


class TestCliMain(unittest.TestCase):
    def test_parse_inputs_and_build_check_commands(self) -> None:
        self.assertEqual(_parse_inputs(["a=/tmp/a", "b=/tmp/b"]), {"a": Path("/tmp/a"), "b": Path("/tmp/b")})
        with self.assertRaises(SystemExit):
            _parse_inputs(["invalid"])
        with self.assertRaises(SystemExit):
            _parse_inputs(["=/tmp/a"])

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            src = root / "src"
            dst = root / "dst"
            (src / "css").mkdir(parents=True)
            (src / "css" / "style.css").write_text("body{}\n", encoding="utf-8")
            (src / "robots.txt").write_text("user-agent: *\n", encoding="utf-8")
            (src / "index.md").write_text("# Hello\n", encoding="utf-8")
            (src / "projects.md").write_text("# Projects\n", encoding="utf-8")
            (src / "courses.md").write_text("# Courses\n", encoding="utf-8")
            (src / "resume.md").write_text("# Resume\n", encoding="utf-8")
            (src / "404.md").write_text(
                '+++\noutput = "404.html"\nsitemap = false\nnoindex = true\n+++\n# 404\n',
                encoding="utf-8",
            )

            out = io.StringIO()
            with redirect_stdout(out):
                code = main(["build", "--src", str(src), "--template-dir", str(TEMPLATE_DIR), "--dst", str(dst)])
            self.assertEqual(code, 0)
            self.assertIn("Built 5 page(s)", out.getvalue())

            out = io.StringIO()
            with redirect_stdout(out):
                code = main(["check", "--dst", str(dst)])
            self.assertEqual(code, 0)
            self.assertIn("All checks passed", out.getvalue())

            err = io.StringIO()
            with redirect_stderr(err):
                code = main(["check", "--dst", str(dst), "--require-file", "absent.txt"])
            self.assertEqual(code, 1)
            self.assertIn("absent.txt", err.getvalue())


if __name__ == "__main__":
    unittest.main()
