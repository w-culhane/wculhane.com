"""The map of the SRAM's blocks. This only holds the space, and sram.js draws it."""


def render(lit: str = "") -> str:
    """The blocks named in lit are highlighted."""
    return (
        f'<figure class="sram-map" data-lit="{lit}">'
        '<svg class="fig map" viewBox="0 0 324 196"></svg></figure>'
    )
