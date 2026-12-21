#!/usr/bin/env python3
"""Minimal static site generator, validator, and dev server for wculhane.com."""

from __future__ import annotations

import argparse
import html
import http.server
import posixpath
import re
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


def build_site(
    src_dir: Path,
    template_path: Path,
    dst_dir: Path,
    doc_dir: Path | None = None,
    font_dir: Path | None = None,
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

            document = (
                template_str.replace("{{title}}", html.escape(full_title))
                .replace("{{head_meta}}", head_meta)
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
    src_dir: Path, template_path: Path, doc_dir: Path | None = None
) -> dict[str, tuple[int, int]]:
    snap: dict[str, tuple[int, int]] = {}
    if template_path.is_file():
        st = template_path.stat()
        snap[str(template_path)] = (st.st_mtime_ns, st.st_size)
    for root_dir in (src_dir, doc_dir):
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
    host: str,
    port: int,
    base_url: str,
    site_title: str,
    doc_dir: Path | None = None,
    font_dir: Path | None = None,
) -> int:
    with tempfile.TemporaryDirectory(prefix="wculhane-site-") as tmp_root_str:
        tmp_root = Path(tmp_root_str)
        lock = threading.Lock()
        state: dict[str, Any] = {"gen": 0, "root": tmp_root / "build-0"}

        def rebuild(reason: str) -> None:
            next_gen = state["gen"] + 1
            next_root = tmp_root / f"build-{next_gen}"
            try:
                pages = build_site(
                    src_dir=src_dir,
                    template_path=template_path,
                    dst_dir=next_root,
                    doc_dir=doc_dir,
                    font_dir=font_dir,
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
            last_snap = _snapshot_inputs(src_dir, template_path, doc_dir)
            while not stop_event.wait(0.3):
                current_snap = _snapshot_inputs(src_dir, template_path, doc_dir)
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
            f"Serving http://{host}:{port} (watching {src_dir} and {template_path}, Ctrl-C to stop)",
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
    p_build.add_argument("--doc-dir", type=Path, default=None)
    p_build.add_argument("--font-dir", type=Path, default=None)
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
    p_serve.add_argument("--doc-dir", type=Path, default=None)
    p_serve.add_argument("--font-dir", type=Path, default=None)
    p_serve.add_argument("--template", type=Path, default=Path("templates/base.html"))
    p_serve.add_argument("--host", default="127.0.0.1")
    p_serve.add_argument("--port", type=int, default=8000)
    p_serve.add_argument("--base-url", default=DEFAULT_BASE_URL)
    p_serve.add_argument("--site-title", default=DEFAULT_SITE_TITLE)

    args = parser.parse_args(argv)

    if args.command == "build":
        pages = build_site(
            src_dir=args.src,
            template_path=args.template,
            dst_dir=args.dst,
            doc_dir=args.doc_dir,
            font_dir=args.font_dir,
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
            template_path=args.template,
            host=args.host,
            port=args.port,
            base_url=args.base_url,
            site_title=args.site_title,
            doc_dir=args.doc_dir,
            font_dir=args.font_dir,
        )

    return 2


if __name__ == "__main__":
    raise SystemExit(main())
