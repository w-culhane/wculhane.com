"""The pipeline of the HLS accelerator, and the output buffer that it fills.

The page's script (outputBuffer in cnn-steps.js) moves the figure. It follows the state
machine in Accelerator.h for one kernel, and starts in the state drawn here.
"""

STEP = 169  # counted from 0, as in the script
ROWS, COLUMNS, STAGES, WORDS = 15, 15, 14, 30
FIRST_BAND, BAND, WORD_BYTES = 7, 5, 8  # cycles to load the first band, the others, and bytes per word
GROUPS = [("multiply and add", 6), ("ReLU", 2), ("pool", 4), ("format", 2)]
STAGE, STAGE_Y = 30.8, 24  # width and position of the stages
LEFT, TOP, PITCH_X, PITCH_Y = 68, 78, 11, 10  # buffer
WORD = 414  # x of the word that is being filled
LABEL = (
    "The 14 stages of the pipeline, above the output buffer. Results leave the last stage "
    "one at a time and collect in a word of eight bytes. Full words shift into the buffer, "
    "which holds 30 of them, and leave from its other end to the DMA controller."
)


def issued(step: int) -> tuple[int, int] | None:
    """The row and column that enter the pipeline in a cycle."""
    row, cycle = divmod(step - FIRST_BAND + BAND, BAND + COLUMNS)
    return (row, cycle - BAND) if step >= FIRST_BAND and row < ROWS and cycle >= BAND else None


def arrow(on: bool, x: float, y: float, across: int, down: int, length: float) -> str:
    """An arrow that lights up while results move along it."""
    points = [(0, 1), (length - 6, 1), (length - 6, 4), (length, 0), (length - 6, -4), (length - 6, -1), (0, -1)]
    path = "L".join(f"{x + across * a + down * b:g} {y + down * a + across * b:g}" for a, b in points)
    return f'<path d="M{path}z" class="move{" on" if on else ""}"/>'


def render() -> str:
    out, first = [], 0
    for name, count in GROUPS:
        a, b = 4 + first * STAGE, 4 + (first + count) * STAGE - 2
        out.append(f'<text x="{(a + b) / 2:g}" y="14" class="muted" text-anchor="middle">{name}</text>')
        out.append(f'<path d="M{a + 1:g} {STAGE_Y + 28}H{b - 1:g}" class="ln"/>')
        first += count
    working = [issued(STEP - stage) for stage in range(STAGES)]
    for stage, result in enumerate(working):
        x = 4 + stage * STAGE
        out.append(
            f'<g data-p="{stage}" class="stage{f" on r{result[0] % 2}" if result else ""}"><rect x="{x:g}" y="{STAGE_Y}" width="{STAGE - 2:g}" height="22"/>'
            f'<text x="{x + STAGE / 2 - 1:g}" y="{STAGE_Y + 15}" text-anchor="middle">{result[1] if result else ""}</text></g>'
        )
    done = [result for step in range(STEP - STAGES + 1) if (result := issued(step))]
    row, column = done[-1]
    words = 2 * row + (column >= 7) + (column == 14)
    partial = 0 if column in (7, 14) else (column + 1) % 8
    last = working[-1]
    middle = TOP + (WORD_BYTES // 2) * PITCH_Y
    out += [
        arrow(bool(last), WORD + 5, STAGE_Y + 32, 0, 1, TOP - STAGE_Y - 35),
        arrow(bool(last) and last[1] in (7, 14), WORD - 2, middle, -1, 0, 13),
        arrow(False, LEFT - 3, middle, -1, 0, 16),
        f'<rect x="4" y="{middle - 20}" width="42" height="40" rx="3" class="ext"/>',
        f'<text x="25" y="{middle + 4}" class="strong" text-anchor="middle">DMA</text>',
        f'<text x="{LEFT + WORDS * PITCH_X / 2:g}" y="{TOP + WORD_BYTES * PITCH_Y + 16}" class="strong" text-anchor="middle">output buffer</text>',
        f'<text x="{WORD + 5}" y="{TOP + WORD_BYTES * PITCH_Y + 16}" class="muted" text-anchor="middle">word</text>',
    ]
    for slot in range(WORDS + 1):
        # New words enter at the right, so the ones that arrived first are further to the left.
        word = slot - WORDS + words
        row = word // 2 if slot < WORDS else words // 2
        for byte in range(WORD_BYTES):
            full = word >= 0 if slot < WORDS else byte < partial
            zero = slot < WORDS and word % 2 and byte == 0
            state = "" if not full else " zero" if zero else f" r{row % 2}"
            x = LEFT + slot * PITCH_X if slot < WORDS else WORD
            out.append(f'<rect x="{x}" y="{TOP + byte * PITCH_Y}" width="{PITCH_X - 1}" height="{PITCH_Y - 1}" class="byte{state}"/>')
    return (
        f'<svg class="fig" viewBox="0 0 440 {TOP + WORD_BYTES * PITCH_Y + 22}" role="img" aria-label="{LABEL}" '
        f'data-rows="{ROWS}" data-columns="{COLUMNS}" data-stages="{STAGES}" data-words="{WORDS}" '
        f'data-first-band="{FIRST_BAND}" data-band="{BAND}" data-word-bytes="{WORD_BYTES}">\n'
        + "\n".join(out) + "\n</svg>\n"
    )
