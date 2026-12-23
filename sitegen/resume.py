"""Resume sections, from <!-- resume:section --> in a page."""

from __future__ import annotations

import html
import re
import tomllib
from pathlib import Path
from typing import Any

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
