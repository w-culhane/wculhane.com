"""Timeline of the first image in the HLS accelerator, until its last kernel is written.

transfers.csv has the DMA transfers from a Verilog simulation of the SoC on 11 images, in cycles.
The DMA controller first reads everything from the source (including any wait for it) and
then writes it to the destination.
"""

import csv
from pathlib import Path

LEFT, RIGHT, HEIGHT = 114, 436, 16
ROWS = {"memory → DMA": 8, "DMA → accelerator": 30, "compute": 52, "accelerator → DMA": 74, "DMA → memory": 96}
SEND = 30  # cycles to read one kernel's results from the accelerator
COMPUTE = 315  # cycles to compute one kernel
KERNELS = 8
LABEL = (
    "Timeline of one image. Reading it from memory takes about half of the time, and moving "
    "it into the accelerator is much shorter. The accelerator then computes the eight "
    "kernels, and the results of each are written to memory while it computes the next. The "
    "last kernel is written after the next image loads."
)


def render(inputs: dict[str, Path]) -> str:
    if "hls" not in inputs:
        raise ValueError("HLS transfers figure requires the 'hls' input directory")
    with (inputs["hls"] / "transfers.csv").open(encoding="utf-8") as file:
        rows = [(r["kind"], *(float(r[k]) for k in ("start", "read", "write"))) for r in csv.DictReader(file)]
    # "out" is the results of a kernel. The others are images ("in-X") and kernels ("in-W").
    last = [i for i, (kind, *_) in enumerate(rows) if kind == "out"][KERNELS - 1]
    transfers = rows[: last + 1]
    loads = [(start, start + read, start + read + write) for kind, start, read, write in transfers if kind != "out"]
    # The accelerator sends its results once it has computed them, and then starts the next kernel.
    results = [(start + read - SEND, start + read, start + read + write) for kind, start, read, write in transfers if kind == "out"]
    computes = [results[0][0] - COMPUTE] + [sent for _, sent, _ in results]
    begin, end = loads[0][0], results[-1][2]

    def x(cycle: float) -> float:
        return LEFT + (cycle - begin) * (RIGHT - LEFT) / (end - begin)

    ticks = [(x(begin + c), c) for c in range(0, int(end - begin), 2000)]
    out = ['<path d="' + "".join(f"M{at:.2f} 4V116" for at, _ in ticks) + '" class="grid"/>']
    out += [f'<text x="{at:.2f}" y="130" class="muted" text-anchor="middle">{c:,}</text>' for at, c in ticks]
    out.append(f'<text x="{(LEFT + RIGHT) / 2:g}" y="145" class="muted" text-anchor="middle">cycles</text>')
    out += [f'<text x="{LEFT - 6}" y="{y + 12}" text-anchor="end">{name}</text>' for name, y in ROWS.items()]

    # Pointing at a bar lights up its last group.
    def bar(row: str, a: float, b: float, color: str, groups: str, label: object = "", state: str = " lit") -> None:
        y, width = ROWS[row], max(1, x(b) - x(a) - 0.4)
        text = f'<text x="{(x(a) + x(b)) / 2:.1f}" y="{y + 12}" text-anchor="middle">{label}</text>' if label != "" else ""
        out.append(
            f'<g class="bar{state}" data-group="{groups}"><rect x="{x(a) + 0.2:.2f}" y="{y}" width="{width:.2f}" '
            f'height="{HEIGHT}" class="{color}"/>{text}</g>'
        )

    everything = " ".join(map(str, range(8))) + " image-0"
    for i, (start, sent, done) in enumerate(loads):
        first = i < 2
        name = f"image {i // 2}" if i % 2 == 0 else ""
        group, state = (everything, " lit") if first else ("image-1", " named")
        bar("memory → DMA", start, sent, "in", group, name, state)
        bar("DMA → accelerator", sent, done, "arrow", group, "", state)
    out.append(f'<text x="{x(loads[1][1]) + 5:.1f}" y="{ROWS["memory → DMA"] + 12}" class="halo">kernels</text>')
    for k, start in enumerate(computes[:-1]):
        bar("compute", start, start + COMPUTE, "comp", f"image-0 {k}", k)
    bar("compute", computes[-1], end, "comp", "image-1", 0, "")
    for k, (start, sent, done) in enumerate(results):
        bar("accelerator → DMA", start, sent, "arrow", f"image-0 {k}")
        bar("DMA → memory", sent, done, "in", f"image-0 {k}", k)
    return f'<svg class="fig" viewBox="0 0 440 149" role="img" aria-label="{LABEL}">\n' + "\n".join(out) + "\n</svg>"
