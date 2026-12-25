"""Check a built site for broken links and missing files."""

from __future__ import annotations

import posixpath
import re
import urllib.parse
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from html.parser import HTMLParser
from pathlib import Path

from .build import DEFAULT_BASE_URL
from .page import SITEMAP_NS

# Imports, and files that scripts load: whole strings such as "./dom.js" or "/projects/sram/sram-layout.json".
# Paths that a script puts together from parts aren't found.
SCRIPT_PATH_RE = re.compile(r"""(["'`])(\.{0,2}/[^"'`\s${}]*\.[a-z0-9]+)\1""")


@dataclass
class HtmlInspection:
    has_charset: bool = False
    titles: list[str] = field(default_factory=list)
    ids: set[str] = field(default_factory=set)
    duplicate_ids: list[str] = field(default_factory=list)
    links: list[tuple[str, str]] = field(default_factory=list)  # (attr, value)
    is_redirect: bool = False
    is_noindex: bool = False


class _HtmlInspector(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.result = HtmlInspection()
        self._in_title = False
        self._title_chunks: list[str] = []
        self._template_depth = 0

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag_l = tag.lower()
        attr_map = {k.lower(): (v or "") for k, v in attrs}

        if tag_l == "template":
            self._template_depth += 1

        if self._template_depth == 0 and attr_map.get("id"):
            elem_id = attr_map["id"]
            if elem_id in self.result.ids:
                self.result.duplicate_ids.append(elem_id)
            else:
                self.result.ids.add(elem_id)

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

        for attr_name in ("href", "src", "poster"):
            if attr_map.get(attr_name):
                self.result.links.append((attr_name, attr_map[attr_name]))

    def handle_endtag(self, tag: str) -> None:
        tag_l = tag.lower()
        if tag_l == "template" and self._template_depth > 0:
            self._template_depth -= 1
        elif tag_l == "title" and self._in_title:
            self._in_title = False
            self.result.titles.append("".join(self._title_chunks).strip())

    def handle_data(self, data: str) -> None:
        if self._in_title:
            self._title_chunks.append(data)


def _is_js_object_key(text: str, match: re.Match[str]) -> bool:
    """Return True when a matched string literal is an object-literal property key like `"./a.js":`."""
    after = match.end()
    while after < len(text) and text[after].isspace():
        after += 1
    if after >= len(text) or text[after] != ":":
        return False
    before = match.start() - 1
    while before >= 0 and text[before] in " \t":
        before -= 1
    return before < 0 or text[before] in ",{\n\r"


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
        for dup in inspector.result.duplicate_ids:
            errors.append(f"{rel_name}: duplicate id {dup!r}")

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

    # Verify the paths in scripts. Relative ones are from the script, as in imports.
    for script in sorted(dst_dir.rglob("*.js")):
        text = script.read_text(encoding="utf-8")
        for match in SCRIPT_PATH_RE.finditer(text):
            if _is_js_object_key(text, match):
                continue
            target_path, _ = _resolve_internal_target(dst_dir, script, match[2])
            if target_path is not None and not target_path.is_file():
                errors.append(f"{script.relative_to(dst_dir)}: broken path {match[2]!r}")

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
