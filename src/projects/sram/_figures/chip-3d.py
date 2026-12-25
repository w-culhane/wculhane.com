"""A layout in 3D, which sram-chip-3d.js draws. It is a picture until that loads."""

GROUPS = [
    ("oxide", "oxide", "", "The oxide between the silicon and the transistors"),
    ("bpr", "power rails", "bpr", ""),
    ("transistors", "transistors", "gate", ""),
    ("contact", "contacts", "contact", ""),
    ("m0", "M0", "m0", ""),
    ("m1", "M1", "m1", ""),
    ("m2", "M2", "m2", ""),
    ("m3", "M3", "m3", ""),
]


def button(attributes: str, label: str) -> str:
    return f'<button type="button" class="viewer-btn" {attributes} disabled>{label}</button>'


def render(layout: str = "") -> str:
    """The redesign has layout="final"."""
    name = f"sram-3d-{layout}" if layout else "sram-3d"
    about = "The redesigned SRAM" if layout else "The SRAM"
    groups = "\n".join(
        button(
            f'data-group="{group}" aria-pressed="true"' + (f' title="{title}"' if title else ""),
            (f'<span class="key ly-{key}"></span>' if key else "") + label,
        )
        for group, label, key, title in GROUPS
    )
    return f"""<div class="chip chip-3d">
<img src="/projects/sram/{name}.webp" width="1200" height="750" loading="lazy" alt="{about}'s layout at an angle, with four layers of wires stacked above the transistors.">
</div>
<div class="viewer-bar">
{button('data-action="expand"', "expand")}
<span class="controls-3d">
<span class="layers-3d">
{groups}
</span>
<label>stretch <input type="range" min="0" max="1" step="0.01" value="0.3" disabled><output>2.0×</output></label>
<label class="peel-3d">layers <input type="range" data-action="peel" min="0" max="5" step="1" value="5" disabled><output>all</output></label>
{button('data-action="rulers" aria-pressed="false"', "rulers")}
{button('data-action="realistic" aria-pressed="false"', "realistic")}
{button('data-action="reflections" aria-pressed="true" title="The lights that move over the glass and metal, when it is set to realistic"', "reflections")}
</span>
{button('data-action="fit"', "fit")}
</div>"""
