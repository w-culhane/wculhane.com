#!/usr/bin/env python3
"""Minimal static site generator, validator, and dev server for wculhane.com."""

from __future__ import annotations

import argparse
import html
import http.server
import json
import posixpath
import re
import runpy
import shlex
import shutil
import sys
import tempfile
import threading
import tomllib
import urllib.parse
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

from markdown_it import MarkdownIt
from mdit_py_plugins.anchors import anchors_plugin

SITEMAP_NS = "http://www.sitemaps.org/schemas/sitemap/0.9"
DEFAULT_BASE_URL = "https://wculhane.com"
DEFAULT_SITE_TITLE = "William Culhane"

LIVE_RELOAD_SNIPPET = """
<script>
(() => {
  let gen = null;
  async function poll() {
    try {
      const res = await fetch("/__reload", { cache: "no-store" });
      if (res.ok) {
        const next = await res.text();
        if (gen !== null && next !== gen) {
          location.reload();
          return;
        }
        gen = next;
      }
    } catch (_) {}
    setTimeout(poll, 400);
  }
  poll();
})();
</script>
"""


@dataclass(frozen=True)
class Page:
    source: Path
    url_path: str
    output_rel: Path
    title: str
    in_sitemap: bool = True
    aliases: tuple[str, ...] = ()


@dataclass
class HtmlInspection:
    has_charset: bool = False
    titles: list[str] = field(default_factory=list)
    ids: set[str] = field(default_factory=set)
    links: list[tuple[str, str]] = field(default_factory=list)  # (attr, value)
    is_redirect: bool = False
    is_noindex: bool = False


class _FirstH1Extractor(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self._in_h1 = False
        self._done = False
        self._chunks: list[str] = []

    @property
    def text(self) -> str:
        return "".join(self._chunks).strip()

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if not self._done and tag.lower() == "h1":
            self._in_h1 = True

    def handle_endtag(self, tag: str) -> None:
        if self._in_h1 and tag.lower() == "h1":
            self._in_h1 = False
            self._done = True

    def handle_data(self, data: str) -> None:
        if self._in_h1:
            self._chunks.append(data)


class _HtmlInspector(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.result = HtmlInspection()
        self._in_title = False
        self._title_chunks: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag_l = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}

        if "id" in attr_map and attr_map["id"]:
            self.result.ids.add(attr_map["id"])

        if tag_l == "meta":
            if "charset" in attr_map and attr_map["charset"].strip():
                self.result.has_charset = True
            if attr_map.get("http-equiv", "").lower() == "refresh":
                self.result.is_redirect = True
            if (
                attr_map.get("name", "").lower() == "robots"
                and "noindex" in attr_map.get("content", "").lower()
            ):
                self.result.is_noindex = True
        elif tag_l == "title":
            self._in_title = True
            self._title_chunks = []

        for attr_name in ("href", "src"):
            if attr_name in attr_map and attr_map[attr_name]:
                self.result.links.append((attr_name, attr_map[attr_name]))

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() == "title" and self._in_title:
            self._in_title = False
            self.result.titles.append("".join(self._title_chunks).strip())

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self._title_chunks.append(data)


def slugify(text: str) -> str:
    slug = text.strip().lower()
    slug = re.sub(r"[^\w\s-]", "", slug)
    slug = re.sub(r"[\s_]+", "-", slug)
    slug = re.sub(r"-{2,}", "-", slug)
    return slug.strip("-")


def create_markdown() -> MarkdownIt:
    md = MarkdownIt("commonmark", {"html": True, "typographer": True})
    md.enable(["table", "strikethrough"])
    md.use(anchors_plugin, min_level=1, max_level=6, slug_func=slugify)
    return md


def parse_frontmatter(raw: str) -> tuple[dict[str, Any], str]:
    """Parse optional TOML frontmatter delimited by '+++' lines."""
    lines = raw.splitlines(keepends=True)
    if not lines or lines[0].strip() != "+++":
        return {}, raw

    for idx in range(1, len(lines)):
        if lines[idx].strip() == "+++":
            fm_text = "".join(lines[1:idx])
            body = "".join(lines[idx + 1 :])
            data = tomllib.loads(fm_text)
            if not isinstance(data, dict):
                raise ValueError("Frontmatter must be a TOML table")
            return data, body

    raise ValueError("Unterminated TOML frontmatter (missing closing '+++')")


def extract_first_h1(rendered_html: str) -> str:
    parser = _FirstH1Extractor()
    parser.feed(rendered_html)
    parser.close()
    return parser.text


TOC_HEADING_RE = re.compile(r'<h([123])\b[^>]*?\bid="([^"]+)"[^>]*>(.*?)</h\1>', re.DOTALL)


def render_toc(rendered_html: str) -> str:
    """List the h1, h2, and h3 headings of a page, nested by level."""
    headings = TOC_HEADING_RE.findall(rendered_html)
    if not headings or headings[0][0] != "1":
        raise ValueError("Table of contents: page must start with an h1")

    parts: list[str] = []
    depth = 0
    for level_str, anchor, inner in headings:
        level = int(level_str)
        label = re.sub(r"<[^>]+>", "", inner).strip()
        if level > depth + 1:
            raise ValueError(f"Table of contents: h{level} '{label}' skips a level")
        if level > depth:
            parts.append("<ul>")
        else:
            parts.append("</li>" + "</ul></li>" * (depth - level))
        parts.append(f'\n    <li><a href="#{anchor}">{label}</a>')
        depth = level
    parts.append("</li></ul>" * depth)
    return f'  <nav class="toc" aria-label="On this page">{"".join(parts)}</nav>\n'


def should_skip(rel_path: Path) -> bool:
    for part in rel_path.parts:
        if part.startswith(".") and part != ".well-known":
            return True
        if part.startswith("_"):
            return True
    return False


def md_output_mapping(rel_path: Path, custom_output: str | None = None) -> tuple[Path, str]:
    """Map a source .md relative path to (output_rel_path, canonical_url_path)."""
    if custom_output:
        cleaned = custom_output.strip().lstrip("/")
        if not cleaned:
            raise ValueError(f"Invalid 'output' path in {rel_path}: {custom_output!r}")
        out_rel = Path(cleaned)
        url_path = "/" + out_rel.as_posix()
        return out_rel, url_path

    if rel_path.name == "index.md":
        parent = rel_path.parent
        out_rel = parent / "index.html"
        if parent == Path("."):
            url_path = "/"
        else:
            url_path = "/" + parent.as_posix().strip("/") + "/"
    else:
        stem_dir = rel_path.with_suffix("")
        out_rel = stem_dir / "index.html"
        url_path = "/" + stem_dir.as_posix().strip("/") + "/"
    return out_rel, url_path


def alias_output_rel(alias: str) -> Path:
    cleaned = alias.strip()
    if not cleaned.startswith("/"):
        raise ValueError(f"Alias must start with '/': {alias!r}")
    stripped = cleaned.lstrip("/")
    if not stripped:
        raise ValueError(f"Alias cannot point to root '/': {alias!r}")
    if stripped.endswith("/"):
        return Path(stripped.rstrip("/")) / "index.html"
    return Path(stripped)


def mark_active_nav(document: str, url_path: str) -> str:
    """Add aria-current="page" to the matching link inside <nav>."""

    def replace_nav(match: re.Match[str]) -> str:
        nav_html = match.group(0)
        escaped_href = re.escape(html.escape(url_path, quote=True))
        return re.sub(
            rf'(<a\s+href="{escaped_href}")>',
            r'\1 aria-current="page">',
            nav_html,
            count=1,
        )

    return re.sub(r"<nav(?:\s[^>]*)?>.*?</nav>", replace_nav, document, count=1, flags=re.DOTALL)


def render_head_meta(
    *,
    full_title: str,
    site_title: str,
    canonical_url: str,
    description: str,
    noindex: bool,
) -> str:
    lines: list[str] = []
    if description:
        lines.append(
            f'  <meta name="description" content="{html.escape(description, quote=True)}">'
        )
    if noindex:
        lines.append('  <meta name="robots" content="noindex">')
    else:
        lines.append(f'  <link rel="canonical" href="{html.escape(canonical_url, quote=True)}">')
        lines.append('  <meta property="og:type" content="website">')
        lines.append(
            f'  <meta property="og:site_name" content="{html.escape(site_title, quote=True)}">'
        )
        lines.append(
            f'  <meta property="og:title" content="{html.escape(full_title, quote=True)}">'
        )
        if description:
            lines.append(
                f'  <meta property="og:description" content="{html.escape(description, quote=True)}">'
            )
        lines.append(
            f'  <meta property="og:url" content="{html.escape(canonical_url, quote=True)}">'
        )
    return "\n".join(lines) + ("\n" if lines else "")


def render_redirect_html(target_path: str, canonical_url: str) -> str:
    escaped_target = html.escape(target_path, quote=True)
    escaped_canonical = html.escape(canonical_url, quote=True)
    escaped_label = html.escape(target_path)
    return (
        "<!DOCTYPE html>\n"
        '<html lang="en">\n'
        "<head>\n"
        '  <meta charset="utf-8">\n'
        '  <meta name="robots" content="noindex">\n'
        "  <title>Redirecting…</title>\n"
        f'  <link rel="canonical" href="{escaped_canonical}">\n'
        f'  <meta http-equiv="refresh" content="0; url={escaped_target}">\n'
        "</head>\n"
        "<body>\n"
        f'  <p>Redirecting to <a href="{escaped_target}">{escaped_label}</a>.</p>\n'
        "</body>\n"
        "</html>\n"
    )


def render_sitemap(urls: list[str]) -> str:
    ET.register_namespace("", SITEMAP_NS)
    urlset = ET.Element(f"{{{SITEMAP_NS}}}urlset")
    for url in sorted(urls):
        url_el = ET.SubElement(urlset, f"{{{SITEMAP_NS}}}url")
        loc_el = ET.SubElement(url_el, f"{{{SITEMAP_NS}}}loc")
        loc_el.text = url
    ET.indent(urlset, space="  ")
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + ET.tostring(
        urlset, encoding="unicode"
    ) + "\n"


def format_title(page_title: str, site_title: str) -> str:
    if not page_title or page_title == site_title:
        return site_title
    return f"{page_title} — {site_title}"


COURSES_PLACEHOLDER_RE = re.compile(
    r"<!--\s*courses:([a-zA-Z0-9_-]+)\s+(.*?)\s*-->", re.DOTALL
)
COURSE_CODE_SORT_RE = re.compile(r"^([A-Za-z]+)\s+(\d+)(.*)$")
FLOWCHART_SRC_URL = "https://github.com/w-culhane/courses-flowchart"


def _course_sort_key(course: dict[str, Any]) -> tuple[str, int, str]:
    code = str(course["code"])
    match = COURSE_CODE_SORT_RE.match(code)
    if not match:
        return (code, 0, "")
    return (match.group(1), int(match.group(2)), match.group(3))


def _parse_kv_attrs(raw: str) -> dict[str, str]:
    attrs: dict[str, str] = {}
    for token in shlex.split(raw):
        if "=" not in token:
            raise ValueError(f"Invalid courses directive token: {token!r}")
        key, val = token.split("=", 1)
        attrs[key] = val
    return attrs


def _format_degree_name(name: str) -> str:
    escaped = html.escape(name)
    return re.sub(r"\b([BM]\.S\.) ", r"\1&nbsp;", escaped)


TERM_NAME_RE = re.compile(r"^(Fall|Winter|Spring|Summer) (\d{4})(-\d{2})?$")


def _academic_year(term_name: str) -> str:
    """Name the academic year a term falls in, counting summer as its end."""
    match = TERM_NAME_RE.match(term_name)
    if not match:
        raise ValueError(f"Can't tell the academic year of term {term_name!r}")
    season, year, spans_years = match.groups()
    start = int(year) if season == "Fall" or spans_years else int(year) - 1
    return f"{start}\u2013{(start + 1) % 100:02d}"


def _term_columns(
    terms: list[dict[str, Any]], courses: list[dict[str, Any]], width: float
) -> list[tuple[float, float]]:
    """Split the chart's width into one column per term, midway between cards."""
    extents: list[tuple[float, float]] = []
    for term in terms:
        boxes = [c for c in courses if c.get("term") == term["name"]]
        boxes = boxes or term["headers"]
        extents.append(
            (min(b["x"] for b in boxes), max(b["x"] + b["w"] for b in boxes))
        )
    cuts = [
        round((left[1] + right[0]) / 2, 1) for left, right in zip(extents, extents[1:])
    ]
    return list(zip([0.0, *cuts], [*cuts, float(width)]))


def render_courses_section(
    chart_name: str, attrs: dict[str, str], doc_dir: Path | None
) -> str:
    if doc_dir is None:
        raise ValueError(
            f"Page uses <!-- courses:{chart_name} ... --> but --doc-dir was not provided"
        )
    json_path = doc_dir / f"courses_{chart_name}.json"
    if not json_path.is_file():
        raise FileNotFoundError(f"Course layout JSON not found: {json_path}")

    data = json.loads(json_path.read_text(encoding="utf-8"))
    width = data["width"]
    height = data["height"]
    groups = data["groups"]
    terms = data["terms"]
    courses = data["courses"]
    edges = data["edges"]
    junctions = data.get("junctions", [])
    # The page pins one row of term labels, so crop the repeated row at the bottom.
    repeated = [h["y"] for t in terms for h in t["headers"] if not h.get("show_credits")]
    height = min([height, *repeated])

    group_colors = {
        g["name"]: (g["color"], g.get("dark_color", "#0e0e0e")) for g in groups
    }

    line_vars = {
        g["name"]: f'--fc-line-light:{html.escape(g["line_color"], quote=True)};'
        f'--fc-line-dark:{html.escape(g["dark_line_color"], quote=True)};'
        for g in groups
        if g.get("line_color") and g.get("dark_line_color")
    }
    line_styles = {name: f'style="{css}" ' for name, css in line_vars.items()}

    degree = attrs.get("degree", "")
    school = attrs.get("school", "")
    school_url = attrs.get("school_url", "")
    catalog_tpl = attrs.get("catalog", "")
    focus = attrs.get("focus", "0,0")
    title_attr = attrs.get("title", f"{chart_name.capitalize()} coursework flowchart")

    def catalog_href(code: str) -> str:
        if not catalog_tpl:
            return ""
        return catalog_tpl.replace("{code}", urllib.parse.quote(code))

    # 1. Degree summary header
    school_html = (
        f'<a href="{html.escape(school_url, quote=True)}">{html.escape(school)}</a>'
        if school_url
        else html.escape(school)
    )
    degree_html = (
        '<div class="degree-info">\n'
        f'  <div class="degree-name">{_format_degree_name(degree)}</div>\n'
        f'  <div class="degree-school">{school_html}</div>\n'
        "</div>"
    )

    # 2. SVG edges layer
    course_group = {str(c["id"]): str(c["group"]) for c in courses}
    svg_parts: list[str] = []
    for edge in edges:
        cls = "fc-edge fc-edge--coreq" if edge.get("is_coreq") else "fc-edge"
        from_g = course_group.get(str(edge.get("from", "")), "")
        to_g = course_group.get(str(edge.get("to", "")), "")
        arrow_svg = (
            f'<polygon class="fc-arrow" points="{html.escape(edge["arrow"], quote=True)}"/>'
            if edge.get("arrow")
            else ""
        )
        svg_parts.append(
            f'<g class="fc-edge-group" {line_styles.get(from_g, "")}'
            f'data-from-group="{html.escape(from_g, quote=True)}" '
            f'data-to-group="{html.escape(to_g, quote=True)}" '
            f'data-from="{html.escape(str(edge.get("from", "")), quote=True)}" '
            f'data-to="{html.escape(str(edge.get("to", "")), quote=True)}">'
            f'<path class="{cls}" d="{html.escape(edge["d"], quote=True)}"/>'
            f"{arrow_svg}</g>"
        )
    for junction in junctions:
        from_g = course_group.get(str(junction.get("from", "")), "")
        to_g = str(junction.get("group", ""))
        svg_parts.append(
            f'<circle class="fc-edge-group fc-junction" {line_styles.get(from_g, "")}'
            f'data-from-group="{html.escape(from_g, quote=True)}" '
            f'data-to-group="{html.escape(to_g, quote=True)}" '
            f'data-from="{html.escape(str(junction.get("from", "")), quote=True)}" '
            f'cx="{junction["x"]}" cy="{junction["y"]}" r="3"/>'
        )

    edges_svg = (
        f'<svg class="flowchart-edges" viewBox="0 0 {width} {height}" '
        f'width="{width}" height="{height}" aria-hidden="true">'
        + "".join(svg_parts)
        + "</svg>"
    )

    # 3. Term columns and their labels, plus academic years for the zoomed-out view
    columns = _term_columns(terms, courses, width)
    years: dict[str, tuple[float, float]] = {}
    for term, (x0, x1) in zip(terms, columns):
        year = _academic_year(term["name"])
        years[year] = (years.get(year, (x0, x1))[0], x1)

    def band_nodes(kind: str, spans: list[tuple[float, float]]) -> str:
        return "".join(
            f'<div class="fc-band fc-band--{kind}" '
            f'style="--x:{x0}px;--w:{round(x1 - x0, 1)}px;"></div>'
            for x0, x1 in spans[1::2]
        )

    bands_html = band_nodes("term", columns) + band_nodes("year", list(years.values()))

    axis_nodes: list[str] = []
    for term in terms:
        hdr = next(h for h in term["headers"] if h.get("show_credits"))
        axis_nodes.append(
            f'<div class="fc-term" style="--x:{hdr["x"]}px;--w:{hdr["w"]}px;">'
            f'<div class="fc-term-name">{html.escape(term["name"])}</div>'
            f'<div class="fc-term-cr">{int(term["credits"])} credits</div></div>'
        )
    for year, (x0, x1) in years.items():
        axis_nodes.append(
            f'<div class="fc-year" style="--x:{x0}px;--w:{round(x1 - x0, 1)}px;">{year}</div>'
        )
    axis_html = f'<div class="fc-axis">{"".join(axis_nodes)}</div>'

    # 4. Course cards
    card_nodes: list[str] = []
    for course in courses:
        code = str(course["code"])
        light_c, dark_c = group_colors.get(
            course["group"], (course.get("color", "white"), "#0e0e0e")
        )
        href = catalog_href(code)
        code_el = (
            f'<a class="fc-code" href="{html.escape(href, quote=True)}">{html.escape(code)}</a>'
            if href
            else f'<span class="fc-code">{html.escape(code)}</span>'
        )
        title_lines = course.get("title_lines") or [course["title"]]
        title_inner = "<br>".join(html.escape(line) for line in title_lines)
        instr = str(course.get("instructor_label", "N/A"))
        term_name = str(course.get("term", ""))
        cr = int(course["credits"])
        summary = f"{code} — {course['title']} · {term_name} · {instr} ({cr} cr)"
        card_nodes.append(
            f'<div class="fc-card" style="--x:{course["x"]}px;--y:{course["y"]}px;'
            f'--w:{course["w"]}px;--h:{course["h"]}px;'
            f'--fc-bg-light:{html.escape(light_c, quote=True)};'
            f'--fc-bg-dark:{html.escape(dark_c, quote=True)};" '
            f'data-course="{html.escape(str(course["id"]), quote=True)}" '
            f'data-group="{html.escape(str(course["group"]), quote=True)}" '
            f'data-summary="{html.escape(summary, quote=True)}" '
            f'title="{html.escape(summary, quote=True)}">'
            '<div class="fc-card-head">'
            f'{code_el}<span class="fc-instr">{html.escape(instr)}</span>'
            f'<span class="fc-cr">{cr}</span>'
            "</div>"
            f'<div class="fc-card-title">{title_inner}</div>'
            "</div>"
        )

    # 5. Legend for the expanded view (card anatomy + edge key + category chips)
    sample_card_html = (
        '<span class="fc-legend-card" aria-hidden="true">'
        '<span class="fc-legend-card-head">'
        '<span class="fc-legend-card-code">Code</span>'
        '<span class="fc-legend-card-instr">Instructor</span>'
        '<span class="fc-legend-card-cr">Cr</span>'
        "</span>"
        '<span class="fc-legend-card-title">Title</span>'
        "</span>"
    )
    # Only the line types this chart uses.
    arrow_items = "".join(
        '<span class="fc-legend-item">'
        f'<svg class="fc-legend-line fc-legend-line--{kind}" viewBox="0 0 36 8" '
        'width="36" height="8" aria-hidden="true">'
        '<path d="M0 4H29"/><polygon points="28,1 36,4 28,7"/></svg>'
        f"{label}</span>"
        for kind, label, is_coreq in (
            ("prereq", "prerequisite", False),
            ("coreq", "corequisite", True),
        )
        if any(bool(edge.get("is_coreq")) == is_coreq for edge in edges)
    )
    arrows_html = f'<span class="fc-legend-arrows">{arrow_items}</span>'
    group_chips: list[str] = []
    for g in groups:
        light_c, dark_c = g["color"], g.get("dark_color", "#0e0e0e")
        g_esc = html.escape(g["name"], quote=True)
        group_chips.append(
            f'<button type="button" class="fc-legend-group" data-group="{g_esc}" aria-pressed="false">'
            f'<span class="fc-swatch" style="--fc-bg-light:{html.escape(light_c, quote=True)};'
            f'--fc-bg-dark:{html.escape(dark_c, quote=True)};'
            f'{line_vars.get(g["name"], "")}" aria-hidden="true"></span>'
            f"<span>{html.escape(g['name'])}</span></button>"
        )
    legend_html = (
        '<template class="flowchart-legend-template"><div class="flowchart-legend">'
        f'<div class="fc-legend-key">{sample_card_html}{arrows_html}</div>'
        f'<div class="fc-legend-groups">{"".join(group_chips)}</div>'
        "</div></template>"
    )
    # Inline, a key is only needed to tell the two line types apart.
    has_coreqs = any(edge.get("is_coreq") for edge in edges)
    inline_key_html = (
        f'    <span class="flowchart-key">{arrow_items}</span>\n' if has_coreqs else ""
    )

    svg_url = f"/doc/courses_{chart_name}.svg"
    pdf_url = f"/doc/courses_{chart_name}.pdf"
    stage_cls = f"flowchart-stage flowchart-stage--{chart_name}"

    flowchart_html = (
        f'<figure class="flowchart flowchart--html" data-flowchart="html" '
        f'data-chart="{html.escape(chart_name, quote=True)}" '
        f'data-title="{html.escape(title_attr, quote=True)}" '
        f'data-svg="{html.escape(svg_url, quote=True)}" '
        f'data-pdf="{html.escape(pdf_url, quote=True)}" '
        f'data-source="{html.escape(FLOWCHART_SRC_URL, quote=True)}" '
        f'data-width="{width}" data-height="{height}" '
        f'data-focus="{html.escape(focus, quote=True)}">\n'
        f'  <div class="{stage_cls}" style="aspect-ratio:{width}/{height};" tabindex="0" role="region" '
        f'aria-label="{html.escape(title_attr, quote=True)}. Drag to pan, double-click or use Ctrl+scroll to zoom.">\n'
        f'    <div class="flowchart-scene" style="--scene-w:{width}px;--scene-h:{height}px;--fc-scale:1;">\n'
        f"      {bands_html}\n"
        f"      {edges_svg}\n"
        f"      {''.join(card_nodes)}\n"
        f"      {axis_html}\n"
        "    </div>\n"
        '    <div class="flowchart-status" aria-live="polite"></div>\n'
        "  </div>\n"
        f"  {legend_html}\n"
        '  <figcaption class="flowchart-bar">\n'
        '    <span class="flowchart-controls">\n'
        '      <button type="button" class="flowchart-btn" data-action="expand">expand</button>\n'
        "    </span>\n"
        f"{inline_key_html}"
        '    <span class="flowchart-links">'
        f'<a href="{html.escape(pdf_url, quote=True)}">PDF</a> &middot; '
        f'<a href="{html.escape(FLOWCHART_SRC_URL, quote=True)}">SRC</a></span>\n'
        "  </figcaption>\n"
        "</figure>"
    )

    # 6. Collapsible course tables grouped by flowchart category
    by_group: dict[str, list[dict[str, Any]]] = {g["name"]: [] for g in groups}
    for course in courses:
        by_group.setdefault(course["group"], []).append(course)

    group_blocks: list[str] = []
    for g in groups:
        g_name = g["name"]
        g_courses = sorted(by_group.get(g_name, []), key=_course_sort_key)
        if not g_courses:
            continue
        light_c, dark_c = g["color"], g.get("dark_color", "#0e0e0e")
        rows_html: list[str] = []
        for c in g_courses:
            code = str(c["code"])
            href = catalog_href(code)
            code_link = (
                f'<a href="{html.escape(href, quote=True)}">{html.escape(code)}</a>'
                if href
                else html.escape(code)
            )
            rows_html.append(
                f'<tr data-course="{html.escape(str(c["id"]), quote=True)}">'
                f"<td>{code_link}</td>"
                f"<td>{html.escape(str(c['title']))}</td>"
                f"<td>{int(c['credits'])}</td></tr>"
            )
        group_blocks.append(
            f'<details class="course-group" data-group="{html.escape(g_name, quote=True)}">\n'
            "<summary>"
            f'<span class="fc-swatch" style="--fc-bg-light:{html.escape(light_c, quote=True)};'
            f'--fc-bg-dark:{html.escape(dark_c, quote=True)};'
            f'{line_vars.get(g["name"], "")}" aria-hidden="true"></span>'
            f'<span class="course-group-title">{html.escape(g_name)}</span>'
            "</summary>\n"
            "<table><thead><tr><th>Code</th><th>Course</th><th>Cr</th></tr></thead>\n"
            f"<tbody>{''.join(rows_html)}</tbody></table>\n"
            "</details>"
        )

    tables_html = (
        f'<div class="course-groups" data-course-groups data-chart="{html.escape(chart_name, quote=True)}">\n'
        + "\n".join(group_blocks)
        + "\n</div>"
    )

    return f"{degree_html}\n{flowchart_html}\n{tables_html}"


def expand_courses_placeholders(rendered_html: str, doc_dir: Path | None) -> str:
    def replace(match: re.Match[str]) -> str:
        chart_name = match.group(1)
        attrs = _parse_kv_attrs(match.group(2))
        return render_courses_section(chart_name, attrs, doc_dir)

    return COURSES_PLACEHOLDER_RE.sub(replace, rendered_html)


RESUME_PLACEHOLDER_RE = re.compile(r"<!--\s*resume:(education|work|projects)\s*-->")


def _resume_dates(entry: dict[str, Any]) -> str:
    """Render an entry's dates. Ranges and lists can only wrap between two dates."""
    if "date" in entry:
        dates = html.escape(entry["date"])
        if "," not in dates:
            return f'<span class="date">{dates}</span>'
        dates = ", ".join(d.strip().replace(" ", "&nbsp;") for d in dates.split(","))
    else:
        start, end = (html.escape(entry[k]).replace(" ", "&nbsp;") for k in ("start", "end"))
        dates = f"{start}&nbsp;– {end}"
    return f'<span class="date range">{dates}</span>'


def render_resume_section(section: str, entries: list[dict[str, Any]]) -> str:
    # Keys for the heading, the line below it, and that line's right edge
    heading_key, role_key, detail_key = {
        "education": ("institution", "degree", "gpa"),
        "work": ("company", "title", "location"),
        "projects": ("name", None, None),
    }[section]

    parts: list[str] = []
    for entry in entries:
        heading = html.escape(entry[heading_key])
        if "page" in entry:
            heading = f'<a href="{html.escape(entry["page"], quote=True)}">{heading}</a>'
        anchor = html.escape(entry["id"], quote=True)
        parts.append(f'<h3 class="entry" id="{anchor}">{heading} {_resume_dates(entry)}</h3>')
        if role_key and detail_key:
            detail = html.escape(entry[detail_key])
            if detail_key == "gpa":
                detail = f"GPA: {detail}"
            parts.append(
                f'<p class="role">{html.escape(entry[role_key])} <span>{detail}</span></p>'
            )
        items = "\n".join(f"<li>{html.escape(b, quote=False)}</li>" for b in entry["bullets"])
        parts.append(f"<ul>\n{items}\n</ul>")
    return "\n".join(parts)


def expand_resume_placeholders(rendered_html: str, doc_dir: Path | None) -> str:
    if not RESUME_PLACEHOLDER_RE.search(rendered_html):
        return rendered_html
    if doc_dir is None:
        raise ValueError("Page uses <!-- resume:... --> but --doc-dir was not provided")
    toml_path = doc_dir / "resume.toml"
    if not toml_path.is_file():
        raise FileNotFoundError(f"Resume data not found: {toml_path}")
    data = tomllib.loads(toml_path.read_text(encoding="utf-8"))
    return RESUME_PLACEHOLDER_RE.sub(
        lambda m: render_resume_section(m.group(1), data[m.group(1)]), rendered_html
    )


# Drawings are kept out of the Markdown. They can't be linked as images since they use the
# page's colors and scripts. A .py file draws a chart from data. It can use SRC, the source
# directory, and SIM, which has the results of scripts/cnn/simulate.py.
FIGURE_PLACEHOLDER_RE = re.compile(r"<!--\s*figure:([a-z0-9/-]+)\s*-->")
PLAYER_PLACEHOLDER_RE = re.compile(r"<!--\s*player:\s*(.*?)\s*-->")


def expand_figure_placeholders(rendered_html: str, figure_dir: Path, inputs: dict[str, Path | None]) -> str:
    def replace(match: re.Match[str]) -> str:
        base = figure_dir / match.group(1)
        for path in (base.with_suffix(".svg"), base.with_suffix(".html")):
            if path.is_file():
                return path.read_text(encoding="utf-8").rstrip("\n")
        script = base.with_suffix(".py")
        if script.is_file():
            return runpy.run_path(str(script), inputs)["render"]()
        raise FileNotFoundError(f"Figure not found: {base}.svg, .html or .py")

    return FIGURE_PLACEHOLDER_RE.sub(replace, rendered_html)


def render_player(steps: str, step: str, unit: str = "step") -> str:
    """Controls for a figure that is played one step at a time. A script enables them."""
    return f"""<div class="controls player">
<button type="button" data-do="back" aria-label="Previous {unit}" disabled>‹</button>
<button type="button" data-do="play" aria-label="Play" disabled><svg viewBox="0 0 10 10" aria-hidden="true"><path class="play" d="M2 0.5L9.5 5L2 9.5z"/><path class="pause" d="M1.5 0.5h2.5v9h-2.5zM6 0.5h2.5v9h-2.5z"/></svg></button>
<button type="button" data-do="next" aria-label="Next {unit}" disabled>›</button>
<input type="range" min="1" max="{steps}" value="{step}" aria-label="{unit.capitalize()}" disabled>
<output>{step} / {steps}</output>
</div>"""


def expand_player_placeholders(rendered_html: str) -> str:
    return PLAYER_PLACEHOLDER_RE.sub(
        lambda m: render_player(**_parse_kv_attrs(m.group(1))), rendered_html
    )


def build_site(
    src_dir: Path,
    template_path: Path,
    dst_dir: Path,
    figure_dir: Path = Path("figures"),
    doc_dir: Path | None = None,
    font_dir: Path | None = None,
    sim_dir: Path | None = None,
    base_url: str = DEFAULT_BASE_URL,
    site_title: str = DEFAULT_SITE_TITLE,
    live_reload: bool = False,
) -> list[Page]:
    if not src_dir.is_dir():
        raise FileNotFoundError(f"Source directory not found: {src_dir}")
    if not template_path.is_file():
        raise FileNotFoundError(f"Template file not found: {template_path}")

    base_url = base_url.rstrip("/")
    template_str = template_path.read_text(encoding="utf-8")
    md = create_markdown()
    figure_inputs = {"SRC": src_dir, "SIM": sim_dir}

    if dst_dir.exists():
        shutil.rmtree(dst_dir)
    dst_dir.mkdir(parents=True, exist_ok=True)

    written: dict[Path, str] = {}
    pages: list[Page] = []

    def claim_output(out_rel: Path, origin: str) -> Path:
        if out_rel in written:
            raise ValueError(
                f"Output path collision for '{out_rel}': "
                f"already written by {written[out_rel]}, now by {origin}"
            )
        written[out_rel] = origin
        out_abs = dst_dir / out_rel
        out_abs.parent.mkdir(parents=True, exist_ok=True)
        return out_abs

    all_files = sorted(p for p in src_dir.rglob("*") if p.is_file())

    for src_file in all_files:
        rel_path = src_file.relative_to(src_dir)
        if should_skip(rel_path):
            continue

        if rel_path.suffix == ".md":
            raw = src_file.read_text(encoding="utf-8")
            frontmatter, body_md = parse_frontmatter(raw)
            rendered_body = md.render(body_md).rstrip()
            has_courses = bool(COURSES_PLACEHOLDER_RE.search(rendered_body))
            rendered_body = expand_courses_placeholders(rendered_body, doc_dir)
            rendered_body = expand_resume_placeholders(rendered_body, doc_dir)
            rendered_body = expand_figure_placeholders(rendered_body, figure_dir, figure_inputs)
            rendered_body = expand_player_placeholders(rendered_body)

            page_title = str(frontmatter.get("title") or "").strip()
            if not page_title:
                page_title = extract_first_h1(rendered_body)

            full_title = format_title(page_title, site_title)
            custom_output = frontmatter.get("output")
            if custom_output is not None and not isinstance(custom_output, str):
                raise ValueError(f"Invalid 'output' in {rel_path}: expected string")

            out_rel, url_path = md_output_mapping(rel_path, custom_output)
            canonical_url = f"{base_url}{url_path}"
            desc = str(frontmatter.get("description") or "").strip()
            noindex = bool(frontmatter.get("noindex", False))
            in_sitemap = bool(frontmatter.get("sitemap", not noindex))

            head_meta = render_head_meta(
                full_title=full_title,
                site_title=site_title,
                canonical_url=canonical_url,
                description=desc,
                noindex=noindex,
            )

            head_extra_lines: list[str] = []
            if font_dir is not None:
                for font_name in (
                    "iosevka-curly-slab-regular.woff2",
                    "iosevka-curly-slab-bold.woff2",
                ):
                    if (font_dir / font_name).is_file():
                        head_extra_lines.append(
                            f'  <link rel="preload" href="/fonts/{font_name}" as="font" type="font/woff2" crossorigin>'
                        )
            styles = frontmatter.get("styles", [])
            if not isinstance(styles, list) or not all(isinstance(name, str) for name in styles):
                raise ValueError(f"Invalid 'styles' in {rel_path}: expected list of strings")
            if frontmatter.get("toc", False):
                styles = ["toc", *styles]
            if has_courses:
                styles = [*styles, "viewer", "flowchart"]
            for name in styles:
                head_extra_lines.append(
                    f'  <link rel="stylesheet" href="/css/{html.escape(name, quote=True)}.css">'
                )
            if has_courses:
                head_extra_lines.append(
                    '  <script>document.documentElement.classList.add("js");</script>'
                )
                head_extra_lines.append(
                    '  <script src="/js/flowchart.js" defer onerror="document.documentElement.classList.remove(\'js\')"></script>'
                )
            toc = ""
            if frontmatter.get("toc", False):
                toc = render_toc(rendered_body)
                head_extra_lines.append('  <script src="/js/toc.js" defer></script>')
            head_extra = "\n".join(head_extra_lines) + ("\n" if head_extra_lines else "")

            document = (
                template_str.replace("{{title}}", html.escape(full_title))
                .replace("{{head_meta}}", head_meta)
                .replace("{{head_extra}}", head_extra)
                .replace("{{toc}}", toc)
                .replace("{{content}}", rendered_body)
            )
            if not noindex:
                document = mark_active_nav(document, url_path)
            if live_reload:
                document = document.replace("</body>", f"{LIVE_RELOAD_SNIPPET}</body>")

            out_abs = claim_output(out_rel, str(rel_path))
            out_abs.write_text(document, encoding="utf-8")

            raw_aliases = frontmatter.get("aliases", [])
            if isinstance(raw_aliases, str):
                raw_aliases = [raw_aliases]
            if not isinstance(raw_aliases, list):
                raise ValueError(f"Invalid 'aliases' in {rel_path}: expected list of strings")

            aliases: list[str] = []
            for alias in raw_aliases:
                if not isinstance(alias, str):
                    raise ValueError(f"Invalid alias entry in {rel_path}: {alias!r}")
                alias_rel = alias_output_rel(alias)
                alias_abs = claim_output(alias_rel, f"alias {alias} from {rel_path}")
                alias_abs.write_text(
                    render_redirect_html(url_path, canonical_url), encoding="utf-8"
                )
                aliases.append(alias)

            pages.append(
                Page(
                    source=rel_path,
                    url_path=url_path,
                    output_rel=out_rel,
                    title=full_title,
                    in_sitemap=in_sitemap,
                    aliases=tuple(aliases),
                )
            )
        else:
            out_abs = claim_output(rel_path, str(rel_path))
            shutil.copyfile(src_file, out_abs)

    assets = figure_dir / "assets.py"
    if assets.is_file():
        for name, data in runpy.run_path(str(assets), figure_inputs)["files"]().items():
            claim_output(Path(name), "figures/assets.py").write_bytes(data)

    if doc_dir is not None:
        if not doc_dir.is_dir():
            raise FileNotFoundError(f"Documents directory not found: {doc_dir}")
        for doc_file in sorted(p for p in doc_dir.iterdir() if p.is_file()):
            if doc_file.suffix.lower() not in (".pdf", ".svg"):
                continue
            out_abs = claim_output(Path("doc") / doc_file.name, f"doc-dir:{doc_file.name}")
            shutil.copyfile(doc_file, out_abs)

    if font_dir is not None:
        if not font_dir.is_dir():
            raise FileNotFoundError(f"Fonts directory not found: {font_dir}")
        for font_file in sorted(p for p in font_dir.iterdir() if p.is_file()):
            if font_file.suffix.lower() not in (".woff2", ".woff"):
                continue
            out_abs = claim_output(Path("fonts") / font_file.name, f"font-dir:{font_file.name}")
            shutil.copyfile(font_file, out_abs)

    sitemap_urls = [f"{base_url}{page.url_path}" for page in pages if page.in_sitemap]
    sitemap_abs = claim_output(Path("sitemap.xml"), "generated sitemap")
    sitemap_abs.write_text(render_sitemap(sitemap_urls), encoding="utf-8")

    return pages


def _resolve_internal_target(dst_dir: Path, current_html: Path, raw_target: str) -> tuple[Path | None, str]:
    parsed = urllib.parse.urlsplit(raw_target)
    if parsed.scheme or parsed.netloc:
        return None, ""
    if not parsed.path and parsed.fragment:
        return current_html, parsed.fragment

    if parsed.path.startswith("/"):
        norm = posixpath.normpath(parsed.path)
        rel = norm.lstrip("/")
        candidate = dst_dir / rel if rel else dst_dir
    else:
        cur_rel_dir = current_html.parent.relative_to(dst_dir).as_posix()
        joined = posixpath.normpath(posixpath.join("/" + cur_rel_dir, parsed.path))
        rel = joined.lstrip("/")
        candidate = dst_dir / rel if rel else dst_dir

    if candidate.is_dir():
        candidate = candidate / "index.html"
    return candidate, parsed.fragment


def check_site(
    dst_dir: Path,
    base_url: str = DEFAULT_BASE_URL,
    required_files: list[str] | None = None,
) -> list[str]:
    errors: list[str] = []
    base_url = base_url.rstrip("/")

    if not dst_dir.is_dir():
        return [f"Built site directory does not exist: {dst_dir}"]

    # Check for forbidden leaked files
    for forbidden in (".files", ".git", ".gitmodules"):
        for match in dst_dir.rglob(forbidden):
            errors.append(f"Forbidden file leaked into output: {match.relative_to(dst_dir)}")

    # Check required files exist and are non-empty
    default_required = [
        "index.html",
        "404.html",
        "courses/index.html",
        "courses.html",
        "css/style.css",
        "robots.txt",
        "sitemap.xml",
    ]
    for rel in [*default_required, *(required_files or [])]:
        p = dst_dir / rel
        if not p.is_file():
            errors.append(f"Missing required file: {rel}")
        elif p.stat().st_size == 0:
            errors.append(f"Required file is empty: {rel}")

    # Parse all HTML files
    html_files = sorted(dst_dir.rglob("*.html"))
    if not html_files:
        errors.append("No HTML files found in output directory")

    inspections: dict[Path, HtmlInspection] = {}
    for html_file in html_files:
        inspector = _HtmlInspector()
        inspector.feed(html_file.read_text(encoding="utf-8"))
        inspector.close()
        inspections[html_file] = inspector.result

        rel_name = html_file.relative_to(dst_dir)
        if not inspector.result.has_charset:
            errors.append(f"{rel_name}: missing <meta charset>")
        if not inspector.result.titles or not any(inspector.result.titles):
            errors.append(f"{rel_name}: missing or empty <title>")

    # Verify all internal links, assets, and fragment targets
    for html_file, info in inspections.items():
        rel_name = html_file.relative_to(dst_dir)
        for attr, value in info.links:
            if value.startswith(("http://", "https://", "mailto:", "tel:", "data:", "javascript:")):
                continue
            target_path, fragment = _resolve_internal_target(dst_dir, html_file, value)
            if target_path is None:
                continue
            try:
                target_path.resolve().relative_to(dst_dir.resolve())
            except ValueError:
                errors.append(f"{rel_name}: {attr}={value!r} escapes output directory")
                continue

            if not target_path.is_file():
                errors.append(f"{rel_name}: broken internal {attr}={value!r}")
                continue

            if fragment and target_path.suffix == ".html":
                target_info = inspections.get(target_path)
                if target_info is not None and fragment not in target_info.ids:
                    errors.append(
                        f"{rel_name}: broken fragment {attr}={value!r} "
                        f"(id {fragment!r} not found in {target_path.relative_to(dst_dir)})"
                    )

    # Validate sitemap.xml
    sitemap_path = dst_dir / "sitemap.xml"
    if sitemap_path.is_file():
        try:
            tree = ET.parse(sitemap_path)
            root = tree.getroot()
            locs = [
                (el.text or "").strip()
                for el in root.findall(f"{{{SITEMAP_NS}}}url/{{{SITEMAP_NS}}}loc")
            ]
            if not locs:
                errors.append("sitemap.xml: contains no <loc> entries")
            for loc in locs:
                if not loc.startswith(base_url + "/"):
                    errors.append(f"sitemap.xml: <loc> does not start with {base_url}/: {loc}")
                    continue
                url_path = loc[len(base_url) :]
                target, _ = _resolve_internal_target(dst_dir, dst_dir / "index.html", url_path)
                if target is None or not target.is_file():
                    errors.append(f"sitemap.xml: <loc> target missing: {loc}")
                elif target in inspections and inspections[target].is_redirect:
                    errors.append(f"sitemap.xml: <loc> points to redirect page: {loc}")
                elif target in inspections and inspections[target].is_noindex:
                    errors.append(f"sitemap.xml: <loc> points to noindex page: {loc}")
        except ET.ParseError as exc:
            errors.append(f"sitemap.xml: XML parse error: {exc}")

    return errors


def _snapshot_inputs(
    src_dir: Path, template_path: Path, figure_dir: Path, doc_dir: Path | None = None
) -> dict[str, tuple[int, int]]:
    snap: dict[str, tuple[int, int]] = {}
    for path in (template_path, Path(__file__)):
        if path.is_file():
            st = path.stat()
            snap[str(path)] = (st.st_mtime_ns, st.st_size)
    for root_dir in (src_dir, figure_dir, doc_dir):
        if root_dir is None or not root_dir.is_dir():
            continue
        for p in sorted(root_dir.rglob("*")):
            if p.is_file():
                rel = p.relative_to(root_dir)
                if root_dir == src_dir and should_skip(rel):
                    continue
                try:
                    st = p.stat()
                except FileNotFoundError:
                    continue
                snap[str(p)] = (st.st_mtime_ns, st.st_size)
    return snap


def serve_site(
    src_dir: Path,
    template_path: Path,
    figure_dir: Path,
    host: str,
    port: int,
    base_url: str,
    site_title: str,
    doc_dir: Path | None = None,
    font_dir: Path | None = None,
    sim_dir: Path | None = None,
) -> int:
    with tempfile.TemporaryDirectory(prefix="wculhane-site-") as tmp_root_str:
        tmp_root = Path(tmp_root_str)
        lock = threading.Lock()
        state: dict[str, Any] = {"gen": 0, "root": tmp_root / "build-0"}

        def rebuild(reason: str) -> None:
            next_gen = state["gen"] + 1
            next_root = tmp_root / f"build-{next_gen}"
            try:
                # Load this script again so that edits to it apply without a restart.
                pages = runpy.run_path(__file__)["build_site"](
                    src_dir=src_dir,
                    template_path=template_path,
                    figure_dir=figure_dir,
                    dst_dir=next_root,
                    doc_dir=doc_dir,
                    font_dir=font_dir,
                    sim_dir=sim_dir,
                    base_url=base_url,
                    site_title=site_title,
                    live_reload=True,
                )
            except Exception as exc:
                print(f"[build error] ({reason}): {exc}", file=sys.stderr, flush=True)
                shutil.rmtree(next_root, ignore_errors=True)
                return

            with lock:
                old_root: Path = state["root"]
                state["gen"] = next_gen
                state["root"] = next_root

            if old_root.exists():
                shutil.rmtree(old_root, ignore_errors=True)
            print(
                f"[built #{next_gen}] {len(pages)} page(s) ({reason})",
                flush=True,
            )

        rebuild("initial")

        stop_event = threading.Event()

        def watch_loop() -> None:
            last_snap = _snapshot_inputs(src_dir, template_path, figure_dir, doc_dir)
            while not stop_event.wait(0.3):
                current_snap = _snapshot_inputs(src_dir, template_path, figure_dir, doc_dir)
                if current_snap != last_snap:
                    changed = sorted(
                        (set(current_snap) ^ set(last_snap))
                        | {
                            k
                            for k in set(current_snap) & set(last_snap)
                            if current_snap[k] != last_snap[k]
                        }
                    )
                    last_snap = current_snap
                    summary = ", ".join(Path(c).name for c in changed[:3])
                    if len(changed) > 3:
                        summary += f" (+{len(changed) - 3} more)"
                    rebuild(f"changed: {summary}")

        watcher = threading.Thread(target=watch_loop, daemon=True)
        watcher.start()

        class DevHandler(http.server.SimpleHTTPRequestHandler):
            def __init__(self, *args: Any, **kwargs: Any) -> None:
                with lock:
                    current_root = str(state["root"])
                super().__init__(*args, directory=current_root, **kwargs)

            def end_headers(self) -> None:
                self.send_header("Cache-Control", "no-store")
                super().end_headers()

            def send_error(
                self, code: int, message: str | None = None, explain: str | None = None
            ) -> None:
                if code == 404:
                    not_found = Path(self.directory) / "404.html"
                    if not_found.is_file():
                        body = not_found.read_bytes()
                        self.send_response(404)
                        self.send_header("Content-Type", "text/html; charset=utf-8")
                        self.send_header("Content-Length", str(len(body)))
                        self.end_headers()
                        if self.command != "HEAD":
                            self.wfile.write(body)
                        return
                super().send_error(code, message, explain)

            def do_GET(self) -> None:
                if self.path == "/__reload":
                    with lock:
                        payload = str(state["gen"]).encode("ascii")
                    self.send_response(200)
                    self.send_header("Content-Type", "text/plain; charset=utf-8")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                    return
                super().do_GET()

            def log_message(self, format: str, *args: Any) -> None:
                if args and isinstance(args[0], str) and "/__reload" in args[0]:
                    return
                super().log_message(format, *args)

        class ReusableThreadingHTTPServer(http.server.ThreadingHTTPServer):
            allow_reuse_address = True

        server = ReusableThreadingHTTPServer((host, port), DevHandler)
        print(
            f"Serving http://{host}:{port} (watching {src_dir}, {figure_dir} and {template_path}, Ctrl-C to stop)",
            flush=True,
        )
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            print("\nStopping dev server.", flush=True)
        finally:
            stop_event.set()
            server.server_close()
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Build, check, or serve wculhane.com")
    sub = parser.add_subparsers(dest="command", required=True)

    p_build = sub.add_parser("build", help="Build the static site")
    p_build.add_argument("--src", type=Path, default=Path("src"))
    p_build.add_argument("--figures", type=Path, default=Path("figures"))
    p_build.add_argument("--doc-dir", type=Path, default=None)
    p_build.add_argument("--font-dir", type=Path, default=None)
    p_build.add_argument("--sim-dir", type=Path, required=True)
    p_build.add_argument("--template", type=Path, default=Path("templates/base.html"))
    p_build.add_argument("--dst", type=Path, required=True)
    p_build.add_argument("--base-url", default=DEFAULT_BASE_URL)
    p_build.add_argument("--site-title", default=DEFAULT_SITE_TITLE)

    p_check = sub.add_parser("check", help="Validate a built static site")
    p_check.add_argument("--dst", type=Path, required=True)
    p_check.add_argument("--base-url", default=DEFAULT_BASE_URL)
    p_check.add_argument(
        "--require-file",
        action="append",
        default=[],
        help="Additional file (relative to --dst) that must exist and be non-empty",
    )

    p_serve = sub.add_parser("serve", help="Run local live-reload preview server")
    p_serve.add_argument("--src", type=Path, default=Path("src"))
    p_serve.add_argument("--figures", type=Path, default=Path("figures"))
    p_serve.add_argument("--doc-dir", type=Path, default=None)
    p_serve.add_argument("--font-dir", type=Path, default=None)
    p_serve.add_argument("--sim-dir", type=Path, required=True)
    p_serve.add_argument("--template", type=Path, default=Path("templates/base.html"))
    p_serve.add_argument("--host", default="127.0.0.1")
    p_serve.add_argument("--port", type=int, default=8000)
    p_serve.add_argument("--base-url", default=DEFAULT_BASE_URL)
    p_serve.add_argument("--site-title", default=DEFAULT_SITE_TITLE)

    args = parser.parse_args(argv)

    if args.command == "build":
        pages = build_site(
            src_dir=args.src,
            figure_dir=args.figures,
            template_path=args.template,
            dst_dir=args.dst,
            doc_dir=args.doc_dir,
            font_dir=args.font_dir,
            sim_dir=args.sim_dir,
            base_url=args.base_url,
            site_title=args.site_title,
        )
        print(f"Built {len(pages)} page(s) into {args.dst}")
        return 0

    if args.command == "check":
        errors = check_site(
            dst_dir=args.dst,
            base_url=args.base_url,
            required_files=args.require_file,
        )
        if errors:
            for err in errors:
                print(f"ERROR: {err}", file=sys.stderr)
            return 1
        print(f"All checks passed for {args.dst}")
        return 0

    if args.command == "serve":
        return serve_site(
            src_dir=args.src,
            figure_dir=args.figures,
            template_path=args.template,
            host=args.host,
            port=args.port,
            base_url=args.base_url,
            site_title=args.site_title,
            doc_dir=args.doc_dir,
            font_dir=args.font_dir,
            sim_dir=args.sim_dir,
        )

    return 2


if __name__ == "__main__":
    raise SystemExit(main())
