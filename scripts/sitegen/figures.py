"""Figures and their controls, from <!-- figure:path --> and <!-- player: ... --> in a page."""

from __future__ import annotations

import re
import runpy
from pathlib import Path

from .page import parse_kv_attrs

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
        lambda m: render_player(**parse_kv_attrs(m.group(1))), rendered_html
    )
