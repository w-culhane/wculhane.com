"""Course flowcharts and tables, from <!-- courses:name ... --> in a page."""

from __future__ import annotations

import html
import json
import re
import urllib.parse
from pathlib import Path
from typing import Any

from .page import parse_kv_attrs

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
        attrs = parse_kv_attrs(match.group(2))
        return render_courses_section(chart_name, attrs, doc_dir)

    return COURSES_PLACEHOLDER_RE.sub(replace, rendered_html)
