"""Figures and their controls, from <!-- figure:path name="value" --> and <!-- player: ... --> in a page."""

from __future__ import annotations

import html
import inspect
import re
import runpy
from pathlib import Path
from typing import Any

from .page import parse_kv_attrs

# Drawings are kept out of the Markdown, in a _figures folder next to the page. The path in the
# placeholder is relative to the page, without the extension. Drawings can't be linked as images
# since they use the page's colors and scripts. The values go to render() in a .py file, which can
# accept an explicit `inputs` parameter mapping input names (such as "sim") to directories.
FIGURE_PLACEHOLDER_RE = re.compile(r"<!--\s*figure:([a-z0-9/_-]+)(?:\s+(.*?))?\s*-->")
PLAYER_PLACEHOLDER_RE = re.compile(r"<!--\s*player:\s*(.*?)\s*-->")


def load_plugin(
    script: Path, plugin_cache: dict[Path, dict[str, Any]] | None = None
) -> dict[str, Any]:
    """Execute a figure or assets script once per build when plugin_cache is provided."""
    key = script.resolve()
    if plugin_cache is not None and key in plugin_cache:
        return plugin_cache[key]
    namespace = runpy.run_path(str(script))
    if plugin_cache is not None:
        plugin_cache[key] = namespace
    return namespace


def call_plugin(
    script: Path,
    func_name: str,
    inputs: dict[str, Path],
    plugin_cache: dict[Path, dict[str, Any]] | None = None,
    **kwargs: Any,
) -> Any:
    """Run a figure or assets script and invoke `func_name`, passing helpers if declared."""
    namespace = load_plugin(script, plugin_cache)
    func = namespace[func_name]
    params = inspect.signature(func).parameters
    if "inputs" in params and "inputs" not in kwargs:
        kwargs["inputs"] = inputs
    if "load_plugin" in params and "load_plugin" not in kwargs:
        kwargs["load_plugin"] = lambda path: load_plugin(Path(path), plugin_cache)
    return func(**kwargs)


def expand_figure_placeholders(
    rendered_html: str,
    page_dir: Path,
    inputs: dict[str, Path],
    plugin_cache: dict[Path, dict[str, Any]] | None = None,
) -> str:
    def replace(match: re.Match[str]) -> str:
        base = page_dir / match.group(1)
        values = parse_kv_attrs(match.group(2) or "")
        for path in (base.with_suffix(".svg"), base.with_suffix(".html")):
            if path.is_file():
                if values:
                    raise ValueError(f"{path} doesn't take values: {match.group(0)}")
                return path.read_text(encoding="utf-8").rstrip("\n")
        script = base.with_suffix(".py")
        if script.is_file():
            return call_plugin(script, "render", inputs, plugin_cache=plugin_cache, **values)
        raise FileNotFoundError(f"Figure not found: {base}.svg, .html or .py")

    return FIGURE_PLACEHOLDER_RE.sub(replace, rendered_html)


def render_player(steps: str, step: str, unit: str = "step") -> str:
    """Controls for a figure that is played one step at a time. A script enables them."""
    esc_steps = html.escape(str(steps), quote=True)
    esc_step = html.escape(str(step), quote=True)
    esc_unit = html.escape(unit, quote=True)
    esc_unit_cap = html.escape(unit.capitalize(), quote=True)
    return f"""<div class="controls player">
<button type="button" data-do="back" aria-label="Previous {esc_unit}" disabled>‹</button>
<button type="button" data-do="play" aria-label="Play" disabled><svg viewBox="0 0 10 10" aria-hidden="true"><path class="play" d="M2 0.5L9.5 5L2 9.5z"/><path class="pause" d="M1.5 0.5h2.5v9h-2.5zM6 0.5h2.5v9h-2.5z"/></svg></button>
<button type="button" data-do="next" aria-label="Next {esc_unit}" disabled>›</button>
<input type="range" min="1" max="{esc_steps}" value="{esc_step}" aria-label="{esc_unit_cap}" disabled>
<output>{html.escape(str(step), quote=False)} / {html.escape(str(steps), quote=False)}</output>
</div>"""


def expand_player_placeholders(rendered_html: str) -> str:
    return PLAYER_PLACEHOLDER_RE.sub(
        lambda m: render_player(**parse_kv_attrs(m.group(1))), rendered_html
    )
