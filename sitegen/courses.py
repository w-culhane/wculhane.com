"""Course flowcharts and tables, from <!-- courses:name --> in a page.

The settings for each chart are in the page's frontmatter, under [courses.name]. The HTML is in
templates/courses.html.
"""

from __future__ import annotations

import itertools
import json
import re
import urllib.parse
from pathlib import Path
from typing import Any

from jinja2 import Environment

COURSES_PLACEHOLDER_RE = re.compile(r"<!--\s*courses:([a-zA-Z0-9_-]+)\s*-->")
COURSE_CODE_SORT_RE = re.compile(r"^([A-Za-z]+)\s+(\d+)(.*)$")
FLOWCHART_SRC_URL = "https://github.com/w-culhane/courses-flowchart"


def _course_sort_key(course: dict[str, Any]) -> tuple[str, int, str]:
    code = str(course["code"])
    match = COURSE_CODE_SORT_RE.match(code)
    if not match:
        return (code, 0, "")
    return (match.group(1), int(match.group(2)), match.group(3))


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
        round((left[1] + right[0]) / 2, 1) for left, right in itertools.pairwise(extents)
    ]
    return list(zip([0.0, *cuts], [*cuts, float(width)], strict=True))


def _chart_values(chart_name: str, settings: dict[str, str], data: dict[str, Any]) -> dict[str, Any]:
    """Work out what templates/courses.html needs from a chart's layout."""
    raw_terms, raw_courses, raw_edges = data["terms"], data["courses"], data["edges"]
    groups = {g["name"]: {**g, "courses": []} for g in data["groups"]}
    catalog = settings.get("catalog", "")

    courses: list[dict[str, Any]] = []
    for raw_course in raw_courses:
        course = {
            **raw_course,
            "href": catalog.replace("{code}", urllib.parse.quote(raw_course["code"])),
            "summary": (
                f"{raw_course['code']} — {raw_course['title']} · {raw_course['term']} · "
                f"{raw_course['instructor_label']} ({raw_course['credits']} cr)"
            ),
        }
        courses.append(course)
        groups[course["group"]]["courses"].append(course)
    for group in groups.values():
        group["courses"].sort(key=_course_sort_key)

    # Lines take the color of the course they start from.
    course_groups = {course["id"]: groups[course["group"]] for course in courses}
    edges = [
        {**edge, "from_group": course_groups[edge["from"]], "to_group": course_groups[edge["to"]]}
        for edge in raw_edges
    ]
    junctions = [
        {**junction, "from_group": course_groups[junction["from"]]}
        for junction in data["junctions"]
    ]

    # The page pins one row of term labels, so crop the repeated row at the bottom.
    repeated = [h["y"] for t in raw_terms for h in t["headers"] if not h["show_credits"]]
    height = min([data["height"], *repeated])

    # Academic years are for the zoomed-out view.
    terms: list[dict[str, Any]] = []
    years: dict[str, tuple[float, float]] = {}
    for raw_term, (x0, x1) in zip(
        raw_terms, _term_columns(raw_terms, courses, data["width"]), strict=True
    ):
        term = {
            **raw_term,
            "column": (x0, x1),
            "header": next(h for h in raw_term["headers"] if h["show_credits"]),
        }
        terms.append(term)
        year = _academic_year(term["name"])
        years[year] = (years.get(year, (x0, x1))[0], x1)

    # Only the line types this chart uses
    has_coreqs = any(edge["is_coreq"] for edge in edges)
    line_kinds = []
    if not all(edge["is_coreq"] for edge in edges):
        line_kinds.append(("prereq", "prerequisite"))
    if has_coreqs:
        line_kinds.append(("coreq", "corequisite"))

    return {
        "name": chart_name,
        "title": settings.get("title", f"{chart_name.capitalize()} coursework flowchart"),
        "focus": settings.get("focus", "0,0"),
        "svg_url": f"/doc/courses_{chart_name}.svg",
        "pdf_url": f"/doc/courses_{chart_name}.pdf",
        "source_url": FLOWCHART_SRC_URL,
        "width": data["width"],
        "height": height,
        "groups": groups,
        "terms": terms,
        "years": years,
        "courses": courses,
        "edges": edges,
        "junctions": junctions,
        "line_kinds": line_kinds,
        "has_coreqs": has_coreqs,
    }


def render_courses_section(
    chart_name: str, settings: dict[str, str], doc_dir: Path | None, templates: Environment
) -> str:
    if doc_dir is None:
        raise ValueError(
            f"Page uses <!-- courses:{chart_name} --> but --doc-dir was not provided"
        )
    json_path = doc_dir / f"courses_{chart_name}.json"
    if not json_path.is_file():
        raise FileNotFoundError(f"Course layout JSON not found: {json_path}")

    data = json.loads(json_path.read_text(encoding="utf-8"))
    return templates.get_template("courses.html").render(_chart_values(chart_name, settings, data))


def expand_courses_placeholders(
    rendered_html: str,
    settings: dict[str, dict[str, str]],
    doc_dir: Path | None,
    templates: Environment,
) -> str:
    def replace(match: re.Match[str]) -> str:
        chart_name = match.group(1)
        if chart_name not in settings:
            raise ValueError(f"No [courses.{chart_name}] in the page's frontmatter")
        return render_courses_section(chart_name, settings[chart_name], doc_dir, templates)

    return COURSES_PLACEHOLDER_RE.sub(replace, rendered_html)
