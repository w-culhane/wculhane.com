"""A picture of a layout and the controls of its 3D view, which stack-view.js turns into a viewer."""

OXIDE = "The oxide that insulates the transistors"
REFLECTIONS = "The lights that move over the glass and metal, when it is set to realistic"


def button(attributes: str, label: str) -> str:
    return f'<button type="button" class="viewer-btn" {attributes} disabled>{label}</button>'


def render(
    picture: str,
    alt: str,
    groups: list[tuple[str, str, str]],
    metals: int,
    versions: dict[str, str] | None = None,
    shown: str = "",
    compass: str = "",
) -> str:
    """Each group has the name that its layers have in the scene, a label, and the class of its color.

    `metals` is how many layers of metal there are. `versions` has a label for each layout that it can switch
    between, and the picture is of the one with the name in `shown`. `compass` is what is in the compass at first.
    """
    toggles = "\n".join(
        button(f'data-group="{group}" aria-pressed="true"', f'<span class="key {color}"></span>{label}')
        for group, label, color in groups
    )
    switch = "\n".join(
        button(f'data-version="{name}" aria-pressed="{str(name == shown).lower()}"', label) for name, label in (versions or {}).items()
    )
    if switch:
        switch = f'<span class="versions-3d">\n{switch}\n</span>\n'
    top = metals + 1  # after the transistors and contacts
    if compass:
        compass = f'<span class="compass-3d">{compass}</span>\n'
    return f"""<div class="chip chip-3d">
<picture>
<source media="(max-width: 40em)" srcset="{picture}-phone.webp" width="341" height="212">
<img src="{picture}-1x.webp" srcset="{picture}-2x.webp 2x" width="606" height="378" loading="lazy" alt="{alt}">
</picture>
{compass}</div>
<div class="viewer-bar">
{button('data-action="expand"', "expand")}
<span class="controls-3d">
{switch}<span class="layers-3d">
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
