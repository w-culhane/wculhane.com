"""The parts of a page: frontmatter, Markdown, paths, table of contents, and metadata."""

from __future__ import annotations

import html
import re
import shlex
import tomllib
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from pathlib import Path
from typing import Any

from markdown_it import MarkdownIt
from mdit_py_plugins.anchors import anchors_plugin

SITEMAP_NS = "http://www.sitemaps.org/schemas/sitemap/0.9"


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


# A date at the end of a heading, as in "### Title {Spring 2026}"
HEADING_DATE_RE = re.compile(r"\s*\{([^{}]+)\}\s*(?=</h[1-6]>|$)")


def slugify(text: str) -> str:
    slug = HEADING_DATE_RE.sub("", text).strip().lower()
    slug = re.sub(r"[^\w\s-]", "", slug)
    slug = re.sub(r"[\s_]+", "-", slug)
    slug = re.sub(r"-{2,}", "-", slug)
    return slug.strip("-")


def create_markdown() -> MarkdownIt:
    md = MarkdownIt("commonmark", {"html": True, "typographer": True})
    md.enable(["table", "strikethrough"])
    md.use(anchors_plugin, min_level=1, max_level=6, slug_func=slugify)
    return md


def expand_heading_dates(rendered_html: str) -> str:
    return re.sub(
        r"<h[1-6]\b.*</h[1-6]>",
        lambda m: HEADING_DATE_RE.sub(r' <span class="date">\1</span>', m[0]),
        rendered_html,
    )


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


def parse_kv_attrs(raw: str) -> dict[str, str]:
    attrs: dict[str, str] = {}
    for token in shlex.split(raw):
        if "=" not in token:
            raise ValueError(f"Invalid directive token: {token!r}")
        key, val = token.split("=", 1)
        attrs[key] = val
    return attrs
