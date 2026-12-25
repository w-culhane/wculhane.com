"""A picture of a layout and the controls of its 3D view, which stack-view.js turns into a viewer."""

OXIDE = "The oxide that insulates the transistors"
REFLECTIONS = "The lights that move over the glass and metal, when it is set to realistic"


def button(attributes: str, label: str) -> str:
    return f'<button type="button" class="viewer-btn" {attributes} disabled>{label}</button>'


def render(picture: str, alt: str, groups: list[tuple[str, str, str]], metals: int, versions: str = "") -> str:
    """Each group has the name that its layers have in the scene, a label, and the class of its color.

    `metals` is how many layers of metal there are, and `versions` has buttons for other layouts.
    """
    toggles = "\n".join(
        button(f'data-group="{group}" aria-pressed="true"', f'<span class="key {color}"></span>{label}')
        for group, label, color in groups
    )
    top = metals + 1  # after the transistors and contacts
    return f"""<div class="chip chip-3d">
<img src="{picture}" width="1200" height="750" loading="lazy" alt="{alt}">
</div>
<div class="viewer-bar">
{button('data-action="expand"', "expand")}
<span class="controls-3d">
{versions}<span class="layers-3d">
{button(f'data-group="oxide" aria-pressed="true" title="{OXIDE}"', "oxide")}
{toggles}
</span>
<label>stretch <input type="range" min="0" max="1" step="0.01" value="0.48" disabled><output>3.0×</output></label>
<label class="peel-3d">layers <input type="range" data-action="peel" min="0" max="{top}" step="1" value="{top}" disabled><output>all</output></label>
{button('data-action="rulers" aria-pressed="false"', "rulers")}
{button('data-action="realistic" aria-pressed="false"', "realistic")}
{button(f'data-action="reflections" aria-pressed="true" title="{REFLECTIONS}"', "reflections")}
</span>
{button('data-action="fit"', "fit")}
</div>"""
