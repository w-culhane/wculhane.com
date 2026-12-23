"""Rows of the image moving through the HLS accelerator's image buffer.

The photo is scaled down to 32 × 32, with eight levels of brightness. The page's script
(band in cnn-steps.js) moves the figure, which starts in the state drawn here: the fifth
cycle, when two rows are in the band and the next three are on their way.
"""

from pathlib import Path

from PIL import Image, ImageOps

SIZE = 32
WINDOW, STRIDE = 5, 2
RAM, RAM_Y, PIXEL = 4, 22, 4  # position of the image, and the size of its pixels
LEFT, PITCH, CELL = 164, 8.5, 7.5  # registers
FIRST, SECOND, BAND = 22, 46, 82  # y of the two registers and the band
READING, HELD = 4, [3, 2, 0, 1]  # rows of the image that are read, and in the registers and band
LABEL = (
    "Each cycle, a row of the image goes from the RAM into the first of two registers. It "
    "then moves to the second register, and to one of the five rows of the band. The 5 by 5 "
    "window at the left end of the band goes to the four convolvers, and the band shifts "
    "left by two pixels each cycle."
)


def render() -> str:
    photo = Image.open(Path(__file__).parents[2] / "cnn-input-full.webp").convert("L").resize((SIZE, SIZE), Image.Resampling.LANCZOS)
    photo = ImageOps.autocontrast(photo, cutoff=(2, 1))
    image = [[1 + photo.getpixel((x, y)) // 32 for x in range(SIZE)] for y in range(SIZE)]
    middle, right = LEFT + SIZE * PITCH / 2, LEFT + SIZE * PITCH - 1
    side, bottom = WINDOW * PITCH + 1, BAND + WINDOW * PITCH

    def arrow(name: str, on: bool, x: float, y: float, dx: float, dy: float) -> str:
        """An arrow that lights up while pixels move along it."""
        across, down = (dx > 0) - (dx < 0), (dy > 0) - (dy < 0)
        points = [(0, 1), (abs(dx + dy) - 7, 1), (abs(dx + dy) - 7, 4), (abs(dx + dy), 0)]
        points += [(along, -out) for along, out in reversed(points[:-1])]
        path = "L".join(f"{x + across * a + down * b:g} {y + down * a + across * b:g}" for a, b in points)
        return f'<path d="M{path}z" class="move {name}{" on" if on else ""}"/>'

    out = [
        f'<text x="{RAM + SIZE * PIXEL / 2:g}" y="14" class="strong" text-anchor="middle">image RAM</text>',
        f'<text x="{middle:g}" y="14" class="strong" text-anchor="middle">registers</text>',
        f'<text x="{right:g}" y="{BAND - 7}" class="strong" text-anchor="end">band</text>',
    ]
    for level in range(1, 9):
        pixels = "".join(
            f"M{RAM + x * PIXEL} {RAM_Y + y * PIXEL}h{PIXEL}v{PIXEL}h-{PIXEL}z"
            for y, row in enumerate(image) for x, value in enumerate(row) if value == level
        )
        out.append(f'<path d="{pixels}" class="pl p{level}"/>')
    window = f'width="{WINDOW * PIXEL}" height="{WINDOW * PIXEL}" class="now" data-k="window" visibility="hidden"'
    out += [
        f'<rect x="{RAM}" y="{RAM_Y}" width="{SIZE * PIXEL}" height="{WINDOW * PIXEL}" class="five" data-k="rows"/>',
        f'<rect x="{RAM}" y="{RAM_Y + READING * PIXEL}" width="{SIZE * PIXEL}" height="{PIXEL}" class="outp" data-k="read" visibility="visible"/>',
        f'<rect x="{RAM}" y="{RAM_Y}" {window}/>',
        arrow("load", True, RAM + SIZE * PIXEL + 5, FIRST + CELL / 2, LEFT - RAM - SIZE * PIXEL - 10, 0),
        arrow("load", True, middle, FIRST + CELL + 3, 0, SECOND - FIRST - CELL - 6),
        arrow("load", True, middle, SECOND + CELL + 3, 0, BAND - SECOND - CELL - 6),
    ]
    for line, y in enumerate([FIRST, SECOND, *(BAND + row * PITCH for row in range(WINDOW))]):
        for x in range(SIZE):
            state = f"pl p{image[HELD[line]][x]}" if line < len(HELD) else "pl"
            out.append(f'<rect x="{LEFT + x * PITCH:g}" y="{y:g}" width="{CELL}" height="{CELL}" class="{state}"/>')
    out += [
        f'<rect x="{LEFT - 1}" y="{BAND - 1}" width="{side}" height="{side}" class="now" data-k="end" visibility="hidden"/>',
        arrow("shift", False, LEFT + side / 2 - 1, bottom + 3, 0, 15),
        f'<rect x="{LEFT - 1}" y="{bottom + 21:g}" width="132" height="24" rx="3" class="box"/>',
        f'<text x="{LEFT + 65}" y="{bottom + 37:g}" class="strong" text-anchor="middle">convolvers</text>',
        arrow("shift", False, right, bottom + 12, -40, 0),
        f'<text x="{right:g}" y="{bottom + 31:g}" class="muted" text-anchor="end">2 pixels per cycle</text>',
    ]
    levels = "".join(str(value) for row in image for value in row)
    return (
        f'<svg class="fig" viewBox="0 0 440 {bottom + 48:g}" role="img" aria-label="{LABEL}" '
        f'data-size="{SIZE}" data-ram-x="{RAM}" data-ram-y="{RAM_Y}" data-pixel="{PIXEL}" '
        f'data-window="{WINDOW}" data-stride="{STRIDE}" data-image="{levels}">\n'
        + "\n".join(out) + "\n</svg>\n"
    )
