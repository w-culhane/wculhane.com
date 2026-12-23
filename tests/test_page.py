"""Unit tests for sitegen.page."""

from __future__ import annotations

import unittest
from pathlib import Path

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


if __name__ == "__main__":
    unittest.main()
