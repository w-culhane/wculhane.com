"""Build the site into a directory."""

from __future__ import annotations

import html
import runpy
import shutil
from dataclasses import dataclass
from pathlib import Path

from jinja2 import Environment, FileSystemLoader, StrictUndefined

from .courses import COURSES_PLACEHOLDER_RE, expand_courses_placeholders
from .figures import expand_figure_placeholders, expand_player_placeholders
from .page import (
    alias_output_rel,
    create_markdown,
    expand_heading_dates,
    extract_first_h1,
    format_title,
    mark_active_nav,
    md_output_mapping,
    parse_frontmatter,
    render_head_meta,
    render_redirect_html,
    render_sitemap,
    render_toc,
    should_skip,
)
from .resume import expand_resume_placeholders
from .video import expand_video_placeholders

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


def build_site(
    src_dir: Path,
    template_dir: Path,
    dst_dir: Path,
    doc_dir: Path | None = None,
    font_dir: Path | None = None,
    sim_dir: Path | None = None,
    base_url: str = DEFAULT_BASE_URL,
    site_title: str = DEFAULT_SITE_TITLE,
    live_reload: bool = False,
) -> list[Page]:
    if not src_dir.is_dir():
        raise FileNotFoundError(f"Source directory not found: {src_dir}")
    if not template_dir.is_dir():
        raise FileNotFoundError(f"Template directory not found: {template_dir}")

    base_url = base_url.rstrip("/")
    template_str = (template_dir / "base.html").read_text(encoding="utf-8")
    templates = Environment(
        loader=FileSystemLoader(template_dir),
        autoescape=True,
        undefined=StrictUndefined,
        trim_blocks=True,
        lstrip_blocks=True,
    )
    md = create_markdown()
    figure_inputs = {"SIM": sim_dir}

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
            rendered_body = expand_heading_dates(md.render(body_md).rstrip())
            has_courses = bool(COURSES_PLACEHOLDER_RE.search(rendered_body))
            rendered_body = expand_courses_placeholders(
                rendered_body, frontmatter.get("courses", {}), doc_dir, templates
            )
            rendered_body = expand_resume_placeholders(rendered_body, doc_dir)
            rendered_body = expand_video_placeholders(rendered_body, src_dir / "media")
            rendered_body = expand_figure_placeholders(rendered_body, src_file.parent, figure_inputs)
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
                href = name if name.startswith("/") else f"/css/{name}.css"
                head_extra_lines.append(
                    f'  <link rel="stylesheet" href="{html.escape(href, quote=True)}">'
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

    # These go next to the page that the _figures folder belongs to.
    for assets in sorted(src_dir.rglob("_figures/assets.py")):
        page_dir = assets.parents[1].relative_to(src_dir)
        for name, data in runpy.run_path(str(assets), figure_inputs)["files"]().items():
            claim_output(page_dir / name, str(assets.relative_to(src_dir))).write_bytes(data)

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
