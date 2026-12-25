"""Build the site into a directory."""

from __future__ import annotations

import posixpath
import re
import shutil
from collections import deque
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from jinja2 import Environment, FileSystemLoader, StrictUndefined
from markupsafe import Markup

from .courses import COURSES_PLACEHOLDER_RE, expand_courses_placeholders
from .figures import call_plugin, expand_figure_placeholders, expand_player_placeholders
from .page import (
    alias_output_rel,
    create_markdown,
    expand_heading_dates,
    extract_first_h1,
    format_title,
    md_output_mapping,
    parse_frontmatter,
    render_sitemap,
    render_toc,
    should_skip,
)
from .resume import expand_resume_placeholders
from .video import expand_video_placeholders

DEFAULT_BASE_URL = "https://wculhane.com"
DEFAULT_SITE_TITLE = "William Culhane"
PRELOAD_FONTS = ("iosevka-curly-slab-regular.woff2", "iosevka-curly-slab-bold.woff2")
MODULE_IMPORT_RE = re.compile(r"""(?:\bfrom|\bimport)\s+(["'])(\.{0,2}/[^"'\s]+\.js)\1""")


def _strip_js_comments(text: str) -> str:
    """Strip JS block and line comments without disturbing strings."""
    out: list[str] = []
    i = 0
    n = len(text)
    quote: str | None = None
    while i < n:
        ch = text[i]
        if quote is not None:
            out.append(ch)
            if ch == "\\" and i + 1 < n:
                out.append(text[i + 1])
                i += 2
                continue
            if ch == quote:
                quote = None
            i += 1
            continue
        if ch in ("'", '"', "`"):
            quote = ch
            out.append(ch)
            i += 1
            continue
        if ch == "/" and i + 1 < n and text[i + 1] == "/":
            i += 2
            while i < n and text[i] != "\n":
                i += 1
            continue
        if ch == "/" and i + 1 < n and text[i + 1] == "*":
            end = text.find("*/", i + 2)
            i = n if end == -1 else end + 2
            continue
        out.append(ch)
        i += 1
    return "".join(out)


def _module_preloads(
    src_dir: Path,
    entry_scripts: list[str],
    generated_js: dict[str, str] | None = None,
) -> list[str]:
    """Collect transitive local ES module imports for <link rel="modulepreload">."""
    entries = set(entry_scripts)
    seen = set(entry_scripts)
    preloads: list[str] = []
    queue = deque(entry_scripts)
    while queue:
        current = queue.popleft()
        src_path = src_dir / current.lstrip("/")
        if src_path.is_file():
            text = src_path.read_text(encoding="utf-8")
        elif generated_js and current in generated_js:
            text = generated_js[current]
        else:
            continue
        base_dir = posixpath.dirname(current)
        for match in MODULE_IMPORT_RE.finditer(_strip_js_comments(text)):
            spec = match.group(2)
            resolved = posixpath.normpath(spec if spec.startswith("/") else posixpath.join(base_dir, spec))
            if not resolved.startswith("/") or resolved in seen:
                continue
            seen.add(resolved)
            if resolved not in entries:
                preloads.append(resolved)
            queue.append(resolved)
    return preloads


@dataclass(frozen=True)
class Page:
    source: Path
    url_path: str
    output_rel: Path
    title: str
    in_sitemap: bool = True
    aliases: tuple[str, ...] = ()


AssetCache = dict[Path, tuple[tuple[tuple[str, int, int], ...], dict[str, bytes]]]


def _assets_fingerprint(
    assets_script: Path, inputs: dict[str, Path]
) -> tuple[tuple[str, int, int], ...]:
    """Snapshot files that an assets.py script can depend on for dev-server caching."""
    files: list[Path] = [
        p
        for p in sorted(assets_script.parent.rglob("*"))
        if p.is_file() and "__pycache__" not in p.parts
    ]
    # Non-code/non-doc assets in the project's directory (e.g. source photos)
    for p in sorted(assets_script.parents[1].iterdir()):
        if p.is_file() and p.suffix.lower() not in (".md", ".css", ".js"):
            files.append(p)
    for root in inputs.values():
        if root.is_dir():
            files.extend(p for p in sorted(root.rglob("*")) if p.is_file())

    entries: list[tuple[str, int, int]] = []
    for path in files:
        try:
            st = path.stat()
        except FileNotFoundError:
            continue
        entries.append((str(path), st.st_mtime_ns, st.st_size))
    return tuple(entries)


def build_site(
    src_dir: Path,
    template_dir: Path,
    dst_dir: Path,
    doc_dir: Path | None = None,
    font_dir: Path | None = None,
    inputs: dict[str, Path] | None = None,
    base_url: str = DEFAULT_BASE_URL,
    site_title: str = DEFAULT_SITE_TITLE,
    live_reload: str | None = None,
    asset_cache: AssetCache | None = None,
) -> list[Page]:
    if not src_dir.is_dir():
        raise FileNotFoundError(f"Source directory not found: {src_dir}")
    if not template_dir.is_dir():
        raise FileNotFoundError(f"Template directory not found: {template_dir}")

    base_url = base_url.rstrip("/")
    templates = Environment(
        loader=FileSystemLoader(template_dir),
        autoescape=True,
        undefined=StrictUndefined,
        trim_blocks=True,
        lstrip_blocks=True,
        keep_trailing_newline=True,
    )
    md = create_markdown()
    figure_inputs: dict[str, Path] = dict(inputs or {})
    if font_dir is not None:
        figure_inputs.setdefault("fonts", font_dir)
    plugin_cache: dict[Path, dict[str, Any]] = {}
    fonts = [name for name in PRELOAD_FONTS if font_dir and (font_dir / name).is_file()]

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

    # Generate _figures/assets.py outputs first so modulepreload can inspect generated JS modules.
    generated_js: dict[str, str] = {}
    generated_outputs: list[tuple[Path, str, bytes]] = []
    for assets in sorted(src_dir.rglob("_figures/assets.py")):
        page_dir = assets.parents[1].relative_to(src_dir)
        generated: dict[str, bytes]
        if asset_cache is not None:
            fingerprint = _assets_fingerprint(assets, figure_inputs)
            cached = asset_cache.get(assets)
            if cached is not None and cached[0] == fingerprint:
                generated = cached[1]
            else:
                generated = call_plugin(assets, "files", figure_inputs, plugin_cache=plugin_cache)
                asset_cache[assets] = (fingerprint, generated)
        else:
            generated = call_plugin(assets, "files", figure_inputs, plugin_cache=plugin_cache)
        origin = str(assets.relative_to(src_dir))
        for name, data in generated.items():
            out_rel = page_dir / name
            generated_outputs.append((out_rel, origin, data))
            if out_rel.suffix == ".js":
                generated_js["/" + out_rel.as_posix()] = data.decode("utf-8")

    all_files = sorted(p for p in src_dir.rglob("*") if p.is_file())

    for src_file in all_files:
        rel_path = src_file.relative_to(src_dir)
        if should_skip(rel_path):
            continue

        if rel_path.suffix == ".md":
            raw = src_file.read_text(encoding="utf-8")
            frontmatter, body_md = parse_frontmatter(raw)
            rendered_body = expand_heading_dates(md.render(body_md).rstrip())
            has_courses = bool(COURSES_PLACEHOLDER_RE.search(rendered_body))
            rendered_body = expand_courses_placeholders(
                rendered_body, frontmatter.get("courses", {}), doc_dir, templates
            )
            rendered_body = expand_resume_placeholders(rendered_body, doc_dir)
            rendered_body = expand_video_placeholders(rendered_body, src_dir / "media")
            rendered_body = expand_figure_placeholders(
                rendered_body, src_file.parent, figure_inputs, plugin_cache=plugin_cache
            )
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

            styles = frontmatter.get("styles", [])
            if not isinstance(styles, list) or not all(isinstance(name, str) for name in styles):
                raise ValueError(f"Invalid 'styles' in {rel_path}: expected list of strings")
            scripts = frontmatter.get("scripts", [])
            if not isinstance(scripts, list) or not all(isinstance(name, str) for name in scripts):
                raise ValueError(f"Invalid 'scripts' in {rel_path}: expected list of strings")
            toc = render_toc(rendered_body) if frontmatter.get("toc", False) else ""
            if toc:
                styles = ["toc", *styles]
            if has_courses:
                styles = [*styles, "viewer", "flowchart"]

            script_urls = [name if name.startswith("/") else f"/js/{name}.js" for name in scripts]
            entry_scripts = [
                *(["/js/flowchart.js"] if has_courses else []),
                *(["/js/toc.js"] if toc else []),
                *script_urls,
            ]
            modulepreloads = _module_preloads(src_dir, entry_scripts, generated_js)

            document = templates.get_template("base.html").render(
                title=full_title,
                site_title=site_title,
                description=desc,
                noindex=noindex,
                url_path=url_path,
                canonical_url=canonical_url,
                fonts=fonts,
                styles=[name if name.startswith("/") else f"/css/{name}.css" for name in styles],
                scripts=script_urls,
                modulepreloads=modulepreloads,
                has_courses=has_courses,
                toc=Markup(toc),
                content=Markup(rendered_body),
                live_reload=live_reload,
            )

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
                redirect = templates.get_template("redirect.html").render(
                    url_path=url_path, canonical_url=canonical_url
                )
                alias_abs.write_text(redirect, encoding="utf-8")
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

    # Write generated files next to the page that each _figures folder belongs to.
    for out_rel, origin, data in generated_outputs:
        claim_output(out_rel, origin).write_bytes(data)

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
