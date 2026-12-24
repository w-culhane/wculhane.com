// The diagrams in the sidebar of the layouts, apart from the ones of the convolvers. Every box stands
// for cells in the layout: { x, y, w, h, label, to }, where "to" is what it opens. With a corner, it also
// shows which of the four results that are averaged it computes.

import { COPY_SAYS } from "./cnn-connections.js";
import { CORNERS } from "./cnn-layout-text.js";
import { HLS, kernelCopy, RTL, upTo } from "./cnn-registers.js";
import { COUNTERS, isPerLane } from "./cnn-units.js";

const WIDTH = 300;
const HIGH = 24;
const STEP = 48;
const down = (x, y, length = STEP - HIGH) => `M${x} ${y}V${y + length - 2}`;

// How the parts of a chip are connected
function chipMap(version) {
  const isHls = version === "hls";
  const top = isHls ? 56 : 24;
  const row = (i) => top + i * STEP;
  const box = (part, x, y, w, h = HIGH) => ({ x, y, w, h, label: part, to: { part } });
  return {
    label: "How the parts are connected",
    height: row(3) + 58,
    boxes: [
      box("control", 2, 2, 58, row(3) + 22),
      box("kernels", 84, row(0), 92),
      box("image rows", 204, row(0), 94),
      box("convolvers", 84, row(1), 214),
      box("ReLU and pool", 84, row(2), 214),
      box("output", 84, row(3), 214),
      ...(isHls ? [box("image RAM", 226, 2, 72)] : []),
      { x: 2, y: row(3) + 34, w: 296, h: 20, label: "clock and reset", to: { part: "clock" } },
    ],
    arrows: [
      ...[0, 1, 2, 3].map((i) => `M60 ${row(i) + 12}H82`),
      `M60 ${top - 12}H216V${top - 2}`,
      down(130, row(0) + HIGH),
      down(251, row(0) + HIGH),
      ...(isHls
        ? [down(191, row(1) + HIGH)]
        : [down(166, row(1) + HIGH), `M216 ${row(2)}V${row(1) + HIGH + 2}`]),
      down(191, row(2) + HIGH),
      ...(isHls ? ["M60 14H224", "M248 56V28", "M274 26V54"] : []),
    ],
    words: [
      ...(isHls
        ? [[243, 44, "write", "end", "small"], [279, 44, "read", "start", "small"]]
        : [[161, row(1) + HIGH + 15, "totals", "end", "small"], [221, row(1) + HIGH + 15, "results", "start", "small"]]),
    ],
  };
}

// Boxes in a column, with plain text or clickable boxes for what comes before and after them
function chain(label, first, blocks, last, more = {}) {
  const w = more.w ?? 152;
  const x = more.x ?? (WIDTH - w) / 2;
  const mid = x + w / 2;
  const firstIsBox = Array.isArray(first);
  const lastIsBox = Array.isArray(last);
  const top = firstIsBox ? 2 + STEP : first ? 38 : 2;
  const boxes = blocks.map(([name, to, kind], i) => ({ x, y: top + i * STEP, w, h: HIGH, label: name, to, ...(kind && { kind }) }));
  const end = top + blocks.length * STEP - HIGH;
  const moreBoxes = [
    ...(firstIsBox ? [{ x, y: 2, w, h: HIGH, label: first[0], to: first[1], ...(first[2] && { kind: first[2] }) }] : []),
    ...(lastIsBox ? [{ x, y: end + STEP - HIGH, w, h: HIGH, label: last[0], to: last[1], ...(last[2] && { kind: last[2] }) }] : []),
    ...(more.boxes ?? []),
  ];
  const height = lastIsBox ? end + STEP + 4 : end + (last ? 38 : 4);
  return {
    label,
    height,
    boxes: [...boxes, ...moreBoxes],
    arrows: [
      ...(firstIsBox ? [down(mid, 2 + HIGH)] : first ? [down(mid, 14)] : []),
      ...boxes.slice(last ? 0 : 1).map((_, i) => down(mid, top + HIGH + i * STEP)),
      ...(more.arrows ?? []),
    ],
    words: [
      ...(!firstIsBox && first ? [[mid, 10, first]] : []),
      ...(!lastIsBox && last ? [[mid, end + 35, last]] : []),
      ...(more.words ?? []),
    ],
  };
}

const middle = ({ x, w }) => x + w / 2;
// What the convolvers share, and where their results go
function convolvers(count, inputs, below, extra = {}) {
  const above = inputs.map(([label, to, kind], i) => ({ x: 4 + i * 148, y: 2, w: 144, h: HIGH, label, to, ...(kind && { kind }) }));
  const each = 296 / count;
  const row = Array.from({ length: count }, (_, i) => ({
    x: 4 + i * each,
    y: 62,
    w: each - 4,
    h: 40,
    label: `${i + 1}`,
    to: { block: `convolver-${i}` },
    kind: "pipe",
    corner: i % 4,
    say: `Convolver ${i + 1}: ${CORNERS[i % 4]} result${count === 8 ? ` (pooling unit ${i < 4 ? 1 : 2})` : " of the 2×2 average"}`,
  }));
  const midBoxes = extra.boxes ?? [];
  const allBelow = [...midBoxes, ...below];
  return {
    label: "What the convolvers share, and where their results go",
    text: "Each convolver computes one of the four results in a 2×2 pool.",
    height: Math.max(...allBelow.map(({ y, h }) => y + h)) + 4,
    boxes: [...above, ...row, ...allBelow],
    wires: [...above.map((box) => `M${middle(box)} 26V44`), `M${middle(row[0])} 44H${middle(row.at(-1))}`],
    arrows: [
      ...row.flatMap((box) => [down(middle(box), 44, 18), down(middle(box), 102)]),
      ...(extra.arrows ?? []),
    ],
  };
}

const CONTROL = {
  rtl: {
    label: "What each state machine controls, and how they connect",
    height: 222,
    boxes: [
      { x: 4, y: 2, w: 134, h: HIGH, label: "DRAM reader", to: { block: "dram-reader" }, kind: "pipe" },
      { x: 178, y: 2, w: 118, h: HIGH, label: "kernels", to: { part: "kernels", block: undefined }, kind: "pipe" },
      { x: 4, y: 50, w: 134, h: HIGH, label: "image row control", to: { block: "row-control" }, kind: "pipe" },
      { x: 178, y: 50, w: 118, h: HIGH, label: "image rows", to: { part: "image rows", block: undefined }, kind: "pipe" },
      { x: 4, y: 98, w: 134, h: HIGH, label: "convolver control", to: { block: "convolver-control" }, kind: "pipe" },
      { x: 178, y: 98, w: 118, h: HIGH, label: "convolvers", to: { part: "convolvers", block: undefined }, kind: "pipe" },
      { x: 4, y: 146, w: 134, h: HIGH, label: "DRAM writer", to: { block: "dram-writer" }, kind: "pipe" },
      { x: 178, y: 146, w: 118, h: HIGH, label: "output", to: { part: "output", block: undefined }, kind: "pipe" },
      { x: 4, y: 194, w: 134, h: HIGH, label: "output pins", to: { block: "output-pins" } },
    ],
    arrows: [
      "M138 10H176",
      "M138 18H158V58H176",
      down(60, 26, 24),
      "M82 50V28",
      "M138 66H176",
      down(71, 74, 24),
      "M138 110H176",
      down(237, 122, 24),
      "M138 154H176",
      "M178 164H140",
      "M138 206H176",
    ],
    words: [
      [232, 137, "ReLU and pool", "end", "small"],
      [182, 210, "chip pins", "start"],
    ],
  },
  hls: {
    label: "What each part of the controller controls",
    height: 228,
    boxes: [
      { x: 8, y: 2, w: 136, h: HIGH, label: "states", to: { block: "states" }, kind: "pipe" },
      { x: 162, y: 2, w: 136, h: HIGH, label: "counters", to: { block: "counters" }, kind: "pipe" },
      { x: 8, y: 54, w: 136, h: HIGH, label: "ports and RAM", to: { block: "ports-and-ram" }, kind: "pipe" },
      { x: 162, y: 54, w: 136, h: HIGH, label: "pipeline tags", to: { block: "pipeline-tags" }, kind: "reg" },
      { x: 18, y: 104, w: 126, h: HIGH, label: "image RAM", to: { part: "image RAM", block: undefined } },
      { x: 18, y: 136, w: 126, h: HIGH, label: "output pins", to: { block: "output-pins" } },
      { x: 18, y: 168, w: 126, h: HIGH, label: "image rows", to: { part: "image rows", block: undefined }, kind: "pipe" },
      { x: 18, y: 200, w: 126, h: HIGH, label: "kernels", to: { part: "kernels", block: undefined }, kind: "pipe" },
      { x: 172, y: 104, w: 126, h: HIGH, label: "convolvers", to: { part: "convolvers", block: undefined }, kind: "pipe" },
      { x: 172, y: 136, w: 126, h: HIGH, label: "ReLU and pool", to: { part: "ReLU and pool", block: undefined }, kind: "pipe" },
      { x: 172, y: 168, w: 126, h: HIGH, label: "output", to: { part: "output", block: undefined }, kind: "pipe" },
    ],
    // The states and counters go down the middle, the ports down the left, and the tags down the right.
    wires: ["M76 26V40", "M230 26V40", "M76 40H230", "M153 40V212", "M24 78V90H8V148", "M178 78V90H162V175"],
    arrows: [
      "M144 9H160",
      "M162 19H146",
      down(76, 40, 14),
      down(230, 40, 14),
      "M8 116H16",
      "M8 148H16",
      "M153 180H146",
      "M153 212H146",
      "M153 186H170",
      "M162 116H170",
      "M162 148H170",
      "M162 175H170",
    ],
  },
};

const POOL = { part: "ReLU and pool" };
const FLOWS = {
  rtl: {
    convolvers: convolvers(
      8,
      [["convolver inputs", { part: "image rows", block: "convolver-inputs" }, "reg"], ["kernel row", { part: "kernels", block: "kernel-row" }, "reg"]],
      [1, 2].map((n) => ({ x: 4 + (n - 1) * 148, y: 170, w: 144, h: HIGH, label: `pooling unit ${n}`, to: { ...POOL, block: `pool-${n}` }, kind: "pipe" })),
      {
        boxes: upTo(8).map((i) => ({
          x: 4 + i * 37,
          y: 126,
          w: 33,
          h: 20,
          label: `R${i + 1}`,
          isNumber: true,
          to: { ...POOL, block: "relus", stage: "relu", lane: i },
          say: `Leaky ReLU ${i + 1}`,
        })),
        arrows: upTo(8).map((i) => down(20.5 + i * 37, 146, 24)),
      },
    ),
    control: CONTROL.rtl,
    "image rows": chain(
      "How pixels move through the image rows",
      ["DRAM reader", { part: "control", block: "dram-reader" }, "pipe"],
      [["load buffer", { block: "load-buffer" }, "reg"], ["waiting buffer", { block: "waiting-buffer" }, "reg"], ["working buffer", { block: "working-buffer" }, "reg"], ["convolver inputs", { block: "convolver-inputs" }, "reg"]],
      ["convolvers", { part: "convolvers", block: undefined }, "pipe"],
      {
        x: 112,
        w: 152,
        boxes: [{ x: 4, y: 50, w: 62, h: HIGH, label: "SRAM", to: { block: "sram" }, kind: "pipe" }],
        arrows: ["M112 56H68", "M66 68H110"],
        words: [[89, 51, "save", "middle", "small"], [89, 81, "reuse", "middle", "small"]],
      },
    ),
    output: chain(
      "How results leave the chip",
      ["pooling units", { part: "ReLU and pool", block: undefined }, "pipe"],
      [["pixel buffer", { block: "pixel-buffer" }, "reg"], ["snapshot", { block: "snapshot" }, "reg"]],
      ["DRAM writer", { part: "control", block: "dram-writer" }, "pipe"],
    ),
    kernels: chain(
      "How the kernel gets to the convolvers",
      ["DRAM reader", { part: "control", block: "dram-reader" }, "pipe"],
      [["kernel", { block: "kernel" }, "reg"], ["kernel copy", { block: "kernel-copy" }, "reg"], ["kernel row", { block: "kernel-row" }, "reg"]],
      ["convolvers", { part: "convolvers", block: undefined }, "pipe"],
    ),
  },
  hls: {
    convolvers: convolvers(4, [["band", { part: "image rows", block: "band" }, "reg"], ["current kernel", { part: "kernels", block: "current-kernel" }, "reg"]], [
      { x: 4, y: 126, w: 292, h: HIGH, label: "ReLU and pool", to: { part: "ReLU and pool", block: undefined }, kind: "pipe" },
    ]),
    control: CONTROL.hls,
    "image rows": chain(
      "How pixels move through the image rows",
      "DMA controller",
      [["incoming row", { block: "incoming-row" }, "reg"], ["image RAM", { part: "image RAM", block: undefined }], ["first row register", { block: "row-reg-1" }, "reg"], ["second row register", { block: "row-reg-2" }, "reg"], ["band", { block: "band" }, "reg"]],
      ["convolvers", { part: "convolvers", block: undefined }, "pipe"],
      {
        x: 42,
        w: 158,
        // The row for the band can come from either of them.
        arrows: ["M200 146H226V242H202"],
        words: [[231, 197, "or directly", "start", "small"]],
      },
    ),
    output: chain(
      "How results leave the chip",
      ["divide by 4", { ...POOL, block: "average", value: "divide" }, "pipe"],
      [["clamping", { block: "clipping" }, "pipe"], ["next word", { block: "next-word" }, "reg"], ["finished word", { block: "finished-word" }, "reg"], ["output buffer", { block: "output-buffer" }, "reg"]],
      "DMA controller",
      {
        x: 42,
        w: 158,
        // The last pixel of a word
        arrows: ["M200 62H226V158H202"],
        words: [[231, 113, "8th pixel", "start", "small"]],
      },
    ),
    kernels: chain(
      "How the kernels get to the convolvers",
      "DMA controller",
      [["stored kernels", { block: "stored-kernels" }, "reg"], ["current kernel", { block: "current-kernel" }, "reg"]],
      ["convolvers", { part: "convolvers", block: undefined }, "pipe"],
    ),
  },
};

function pools(version, block) {
  if (version === "hls") {
    const above = upTo(4).map((i) => ({
      x: 4 + i * 74,
      y: 50,
      w: 70,
      h: HIGH,
      label: `ReLU ${i + 1}`,
      to: { ...POOL, block: "relus", stage: "relu", lane: i },
      kind: "pipe",
      say: `Leaky ReLU ${i + 1}`,
    }));
    return {
      label: "From the results of the convolvers to their average",
      height: 318,
      boxes: [
        { x: 70, y: 2, w: 160, h: HIGH, label: "convolvers", to: { part: "convolvers", block: undefined }, kind: "pipe" },
        ...above,
        { x: 4, y: 98, w: 292, h: HIGH, label: "carry-save adders", to: { ...POOL, block: "average", value: "csa" }, kind: "pipe" },
        { x: 4, y: 146, w: 140, h: HIGH, label: "add lower half", to: { ...POOL, block: "average", value: "low" }, kind: "pipe" },
        { x: 156, y: 146, w: 140, h: HIGH, label: "add upper half", to: { ...POOL, block: "average", value: "high" }, kind: "pipe" },
        { x: 156, y: 194, w: 140, h: HIGH, label: "add the carry", to: { ...POOL, block: "average", value: "carry" }, kind: "pipe" },
        { x: 4, y: 194, w: 140, h: HIGH, label: "hold low bits", to: { ...POOL, block: "average", value: "held" }, kind: "reg" },
        { x: 4, y: 242, w: 292, h: HIGH, label: "divide by 4", to: { ...POOL, block: "average", value: "divide" }, kind: "pipe" },
        { x: 70, y: 290, w: 160, h: HIGH, label: "clamping", to: { part: "output", block: "clipping" }, kind: "pipe" },
      ],
      wires: ["M150 26V38", "M39 38H261"],
      arrows: [
        ...above.flatMap((box) => [down(middle(box), 38, 12), down(middle(box), 74, 24)]),
        down(74, 122, 24),
        down(226, 122, 24),
        down(226, 170, 24),
        "M112 170V182H190V192",
        down(74, 170, 24),
        down(74, 218, 24),
        down(226, 218, 24),
        down(150, 266, 24),
      ],
      words: [
        [69, 137, "bits 1–10", "end", "small"],
        [231, 137, "bits 11–21", "start", "small"],
        [148, 178, "carry", "middle", "small"],
      ],
    };
  }
  if (block === "pool-1" || block === "pool-2") {
    const results = [1, 2, 3, 4].map((n) => ({ x: 4 + (n - 1) * 74, y: 38, w: 70, h: HIGH, label: `result ${n}`, to: { ...POOL, block, value: `result ${n}` }, kind: "reg" }));
    return {
      label: "One pooling unit",
      height: 306,
      boxes: [
        ...results,
        ...[["add 4 results", "add"], ["carry tree", "sum"], ["divide and clamp", "clamp"]].map(([label, value], i) => ({ x: 4, y: 86 + i * STEP, w: 292, h: HIGH, label, to: { ...POOL, block, value } })),
        { x: 115, y: 230, w: 70, h: HIGH, label: "pixel", to: { ...POOL, block, value: "pixel" }, kind: "reg" },
        { x: 70, y: 278, w: 160, h: HIGH, label: "pixel buffer", to: { part: "output", block: "pixel-buffer" }, kind: "reg" },
      ],
      arrows: [...results.flatMap((box) => [down(middle(box), 14), down(middle(box), 62)]), ...[110, 158, 206, 254].map((y) => down(150, y))],
      words: [[150, 10, `convolvers ${block === "pool-1" ? "1 to 4" : "5 to 8"}`]],
    };
  }
  const above = upTo(8).map((i) => ({
    x: 4 + i * 37,
    y: 50,
    w: 33,
    h: HIGH,
    label: `R${i + 1}`,
    isNumber: true,
    to: { ...POOL, block: "relus", stage: "relu", lane: i },
    say: `Leaky ReLU ${i + 1}`,
  }));
  const units = [1, 2].map((n) => ({ x: 4 + (n - 1) * 148, y: 98, w: 144, h: HIGH, label: `pooling unit ${n}`, to: { ...POOL, block: `pool-${n}` }, kind: "pipe" }));
  return {
    label: "From the totals of the convolvers to the pixels of the output",
    height: 174,
    boxes: [
      { x: 70, y: 2, w: 160, h: HIGH, label: "convolvers", to: { part: "convolvers", block: undefined }, kind: "pipe" },
      ...above,
      ...units,
      { x: 70, y: 146, w: 160, h: HIGH, label: "pixel buffer", to: { part: "output", block: "pixel-buffer" }, kind: "reg" },
    ],
    wires: ["M150 26V38", "M20.5 38H279.5", "M76 122V134", "M224 122V134", "M76 134H224"],
    arrows: [...above.flatMap((box) => [down(middle(box), 38, 12), down(middle(box), 74, 24)]), down(150, 134, 12)],
  };
}

// The two halves of a multiplier in the HLS version, which has the lanes in the same order in both stages
function halves(block, lane) {
  const each = { part: "convolvers", block };
  const box = (x, y, w, label, to, kind) => ({ x, y, w, h: HIGH, label, to, kind });
  const parts = ["upper", "lower"].map((half, i) => box(4 + i * 148, 102, 144, `× ${half} 4 bits`, { ...each, stage: "multiplier", lane, value: `${half} ${lane}` }, "pipe"));
  const copies = ["upper", "lower"].map((half, i) => ({ x: 4 + i * 186, y: 50, w: 106, h: HIGH, label: "kernel copy", signal: kernelCopy(lane, half), kind: "reg", say: COPY_SAYS }));
  return {
    label: "One multiplier and the adder after it",
    height: 226,
    boxes: [
      box(70, 2, 160, "current kernel", { part: "kernels", block: "current-kernel" }, "reg"),
      ...copies,
      box(118, 50, 64, "band", { part: "image rows", block: "band" }, "reg"),
      ...parts,
      { x: 4, y: 150, w: 292, h: HIGH, label: "add", to: { ...each, stage: "combine", lane } },
      box(70, 198, 160, `sum of 2 (${(lane >> 1) + 1})`, { ...each, stage: "sum2", lane: lane >> 1 }, "pipe"),
    ],
    wires: ["M150 26V38", "M57 38H243", "M150 74V86", "M130 86H170"],
    arrows: [...copies.flatMap((copy) => [down(middle(copy), 38, 12), down(middle(copy), 74, 28)]), down(130, 86, 16), down(170, 86, 16), ...parts.map((part) => down(middle(part), 126)), down(150, 174)],
  };
}

// One leaky ReLU in the HLS version, with the parts of the convolver before and after it
function oneRelu(lane) {
  const column = { x: 70, w: 160, h: HIGH };
  const own = { ...POOL, block: "relus", stage: "relu", lane };
  const convolver = { part: "convolvers", block: `convolver-${lane}` };
  const edge = HLS.relu.edges[lane];
  return {
    label: "One leaky ReLU",
    height: 174,
    boxes: [
      { ...column, y: 2, label: "sum of 16", to: { ...convolver, stage: "sum16" }, kind: "pipe" },
      { ...column, y: 50, label: "÷ 4 if negative", to: { ...own, value: `choose ${lane}` } },
      { ...column, y: 98, label: "result", to: { ...own, value: `result ${lane}` }, kind: "reg" },
      { ...column, y: 146, label: "carry-save adders", to: { ...POOL, block: "average", value: "csa" }, kind: "pipe" },
      ...(edge ? [{ x: 2, y: 50, w: 44, h: HIGH, label: "edge", signal: edge, kind: "reg", say: "Whether the result is past the edge of the image, which makes it 0" }] : []),
    ],
    arrows: [down(150, 26), down(150, 74), down(150, 122), ...(edge ? ["M46 62H68"] : [])],
  };
}

const CLIPPING = {
  label: "From the average to the pixels of a word",
  height: 186,
  boxes: [
    { x: 70, y: 2, w: 160, h: HIGH, label: "divide by 4", to: { ...POOL, block: "average", value: "divide" }, kind: "pipe" },
    { x: 70, y: 50, w: 160, h: HIGH, label: "clamp to 8 bits", to: { value: "clip" } },
    { x: 70, y: 98, w: 160, h: HIGH, label: "pixel", to: { value: "pixel" }, kind: "reg" },
    { x: 4, y: 158, w: 140, h: HIGH, label: "next word", to: { block: "next-word" }, kind: "reg" },
    { x: 156, y: 158, w: 140, h: HIGH, label: "finished word", to: { block: "finished-word" }, kind: "reg" },
  ],
  wires: ["M150 122V134", "M74 134H226"],
  arrows: [down(150, 26), down(150, 74), down(74, 134, 24), down(226, 134, 24)],
  words: [[70, 149, "first pixels", "end", "small"], [230, 149, "last pixel", "start", "small"]],
};

const PORTS = {
  label: "The flip-flops for the ports of the chip, and what loads the rows",
  height: 178,
  boxes: [
    ...[
      ["CPU", HLS.ports.cpu, "Whether it is ready for the number of images"],
      ["image", HLS.ports.image, "Whether it is ready for a word of the image"],
      ["kernels", HLS.ports.kernels, "Whether it is ready for a word of the kernels"],
      ["results", HLS.ports.results, "Whether a word of the results is valid, which is also the flip-flop of st_drain"],
    ].map(([label, signal, say], i) => ({ x: 4 + i * 74, y: 16, w: 70, h: HIGH, label, signal, kind: "reg", say })),
    { x: 4, y: 102, w: 144, h: HIGH, label: "RAM access", to: { value: "RAM access" }, kind: "pipe" },
    { x: 152, y: 102, w: 144, h: HIGH, label: "band loads", to: { value: "band loads" }, kind: "pipe" },
    { x: 4, y: 150, w: 80, h: HIGH, label: "image RAM", to: { part: "image RAM", block: undefined } },
    { x: 108, y: 150, w: 96, h: HIGH, label: "first row", to: { part: "image rows", block: "row-reg-1" }, kind: "reg" },
    { x: 212, y: 150, w: 84, h: HIGH, label: "band", to: { part: "image rows", block: "band" }, kind: "reg" },
  ],
  wires: ["M4 82H296"],
  arrows: [
    ...[39, 113, 187, 261].map((x) => down(x, 40, 20)),
    down(44, 126, 24),
    down(178, 126, 24),
    down(254, 126, 24),
    "M84 162H106",
  ],
  words: [
    [4, 11, "port handshakes", "start", "small"],
    [113, 71, "ready (to CPU / DMA)"],
    [261, 71, "valid"],
    [4, 96, "memory control", "start", "small"],
  ],
};

const OUTPUT_PINS = {
  rtl: {
    label: "Which block drives each group of output pin inverters",
    height: 126,
    boxes: [
      { x: 4, y: 2, w: 134, h: HIGH, label: "image row control", to: { block: "row-control" }, kind: "pipe" },
      { x: 4, y: 34, w: 134, h: HIGH, label: "DRAM reader", to: { block: "dram-reader" }, kind: "pipe" },
      { x: 4, y: 66, w: 134, h: HIGH, label: "SRAM interface", to: { part: "image rows", block: "sram" }, kind: "pipe" },
      { x: 4, y: 98, w: 134, h: HIGH, label: "DRAM writer", to: { block: "dram-writer" }, kind: "pipe" },
      { x: 162, y: 2, w: 110, h: HIGH, label: "ready (1)", ports: /^ready/, say: "Whether the accelerator is ready to start." },
      { x: 162, y: 34, w: 110, h: HIGH, label: "read (14)", ports: /^input_addr/, say: "14 bits of the address in the input DRAM." },
      { x: 162, y: 66, w: 110, h: HIGH, label: "SRAM (33)", ports: /^(write_|read_)/, say: "13 bits of write data, 9 of the write address, 10 of the read address, and the read enable." },
      { x: 162, y: 98, w: 110, h: HIGH, label: "write (17)", ports: /^output_/, say: "12 bits of the address in the output DRAM, 4 of a pixel, and 1 of the command." },
    ],
    arrows: [14, 46, 78, 110].flatMap((y) => [`M138 ${y}H160`, `M272 ${y}H294`]),
  },
  hls: {
    label: "Which block drives each group of output pin inverters",
    height: 112,
    boxes: [
      { x: 4, y: 2, w: 142, h: HIGH, label: "output buffer", to: { part: "output", block: "output-buffer" }, kind: "reg" },
      { x: 154, y: 2, w: 142, h: HIGH, label: "ports and RAM", to: { block: "ports-and-ram" }, kind: "pipe" },
      { x: 4, y: 50, w: 142, h: HIGH, label: "results (64)", ports: /^z_out_msg/, say: "A word of eight results." },
      { x: 154, y: 50, w: 142, h: HIGH, label: "handshakes (4)", ports: /_(rdy|val)$/, say: "Ready for each of the three inputs, and valid for the results." },
    ],
    arrows: [down(75, 26, 24), down(225, 26, 24), down(75, 74, 20), down(225, 74, 20)],
  },
};

// The control of each convolver
const COUNTING = {
  label: "The control of each convolver",
  height: 100,
  boxes: upTo(8).flatMap((i) => [
    { x: 4 + i * 37, y: 16, w: 33, h: HIGH, label: `${i + 1}`, to: { block: "convolver-control", stage: "convolver", lane: i }, kind: "pipe" },
    { x: 4 + i * 37, y: 64, w: 33, h: HIGH, label: `${i + 1}`, to: { part: "convolvers", block: `convolver-${i}` }, kind: "pipe" },
  ]),
  arrows: upTo(8).map((i) => down(20.5 + i * 37, 40)),
  words: [[4, 10, "control", "start"], [4, 98, "convolvers", "start"]],
};

export function diagramOf({ version, part, block, stage, lane }) {
  if (!version) return null;
  if (!part) return chipMap(version);
  if (version === "hls" && part === "convolvers" && stage === "multiplier" && lane < 16) return halves(block, lane);
  if (version === "hls" && part === "output" && block === "clipping") return CLIPPING;
  if (version === "hls" && part === "control" && block === "ports-and-ram") return PORTS;
  if (part === "control" && block === "output-pins") return OUTPUT_PINS[version];
  if (version === "rtl" && part === "control" && block === "convolver-control" && lane === undefined) return COUNTING;
  if (part === "ReLU and pool" && block === "relus" && lane >= 0 && lane < 8) return version === "hls" ? oneRelu(lane) : null;
  if (part === "ReLU and pool" && block !== "shared") return pools(version, block);
  return block === undefined ? FLOWS[version][part] ?? null : null;
}
export { WIDTH };

// The registers of the state machines. HLS has one for each state.
const states = (name, bits) => upTo(bits).map((bit) => `${name}[${bit}]`);
const STATES = {
  rtl: {
    "image rows sram": () => [RTL.sram.state],
    "control row-control": () => states(RTL.rowControl.state, 3),
    "control dram-reader": () => states(RTL.dramReader.state, 3),
    "control dram-writer": () => states(RTL.dramWriter.state, 1),
    "control convolver-control": (lane) => states(RTL.convolver.state(lane), 2),
  },
};
const upper = (text) => text[0].toUpperCase() + text.slice(1);

const FLOPS = {
  label: "The flip-flops of the states",
  height: 64,
  arrows: [],
  words: [[4, 11, "state flip-flops", "start", "small"]],
  boxes: Object.entries(HLS.states).map(([state, signal], i) => (
    { x: 4 + (i % 3) * 98, y: 16 + Math.floor(i / 3) * 24, w: 94, h: 20, label: state, signal, flop: state, kind: "reg", say: `The flip-flop of ${state}${state === "st_cnt" ? ", which is inverted" : ""}` })),
};

export function countersOf({ version, part, block, lane }) {
  if (version === "hls" && part === "control" && block === "states") return FLOPS;
  const counters = COUNTERS[version]?.[part]?.[block];
  if (!counters || (isPerLane(version, part, block) && !(lane >= 0 && lane < 8))) return null;
  const state = STATES[version]?.[`${part} ${block}`]?.(lane);
  const shown = [...(state ? [["state", state]] : []), ...(isPerLane(version, part, block) ? [counters[lane]] : counters)];
  const [ROW, BIT, HEAD] = [20, 10, 114];
  const words = [];
  if (version === "rtl") {
    shown.forEach(([name, signals], i) => {
      if (name === "state") return;
      const bits = signals.map((s) => s.match(/\[(\d+)\]$/)?.[1]).filter((b) => b !== undefined).map(Number);
      if (bits.length && bits[0] !== 0) {
        const [low, high] = [bits[0], bits.at(-1)];
        words.push([HEAD + signals.length * BIT + 4, 2 + i * ROW + 11.5, low === high ? `[${low}]` : `[${high}:${low}]`, "start", "small"]);
      }
    });
  }
  return {
    label: "The bits of each counter",
    height: shown.length * ROW + 2,
    arrows: [],
    words,
    boxes: shown.flatMap(([name, signals, last, during, register], i) => {
      const y = 2 + i * ROW;
      const box = { y, h: ROW - 4 };
      return [
        { ...box, x: 2, w: HEAD - 6, label: name, to: { value: isPerLane(version, part, block) ? `${name} ${lane}` : name } },
        ...signals.map((signal, bit) => ({ ...box, x: HEAD + (signals.length - 1 - bit) * BIT, w: BIT - 2, label: "", signal, say: `${upper(name)}, bit ${(version === "rtl" && signal.match(/\[(\d+)\]$/)?.[1]) || bit}`, ...(name === "state" && { flop: bit }) })),
        ...(last ? [{ ...box, x: 200, w: 34, label: "last", signal: last, isNumber: true, kind: "reg", say: `Whether the ${name} is at its last value` }] : []),
        ...(during ? [{ ...box, x: 238, w: 60, label: during, isNumber: true, ...(register ? { signal: register, kind: "reg", say: `${upper(name)} only counts in ${during}` } : { say: `${upper(name)} only counts in ${during}, which has no flip-flop` }) }] : []),
      ];
    }),
  };
}

// The state machines, which come from self-contained templates emitted by layouts.py.
// In the RTL, a state is a number in the registers of a unit. In the HLS version, it has its own register.
const MACHINES = {
  rtl: {
    "row-control": { key: "rtl control row-control" },
    "dram-reader": { key: "rtl control dram-reader" },
    "dram-writer": { key: "rtl control dram-writer" },
    "convolver-control": { key: "rtl control convolver-control" },
  },
  hls: {
    states: {
      key: "hls control states",
      notes: {
        st_drain: "Sends the results to the DMA controller, 8 bytes at a time. The output is valid whenever it is in this state, so they share a flip-flop.",
        st_fl: "Waits for the last results to leave the pipeline. It has no flip-flop, since it is when all of the others are off.",
      },
    },
  },
};
const SRAM_WRITER = { key: "rtl image rows sram" };

export function machineOf({ version, part, block, lane }) {
  if (version === "rtl" && part === "image rows" && block === "sram") return SRAM_WRITER;
  // The convolvers each have a machine, so it only shows for one of them.
  if (part !== "control" || (version === "rtl" && block === "convolver-control" && !(lane >= 0 && lane < 8))) return undefined;
  return MACHINES[version][block];
}
