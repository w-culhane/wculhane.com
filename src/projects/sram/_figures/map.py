"""The map of the SRAM's blocks. This only holds the space, and sram.js draws it."""


def render(lit: str = "", layout: str = "") -> str:
    """The blocks named in lit are highlighted. The redesign's map has layout="final"."""
    final = f' data-layout="{layout}"' if layout else ""
    return (
        f'<figure class="sram-map" data-lit="{lit}"{final}>'
        '<svg class="fig map" viewBox="0 0 324 196"></svg></figure>'
    )
