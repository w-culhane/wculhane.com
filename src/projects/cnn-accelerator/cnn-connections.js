// What connects to what in the arithmetic units of both versions. This is the only place that has it, for
// the diagrams in cnn-adder-plans.js, and tests/test_cnn_arrows.mjs compares those with the netlist.

import { COUNTS, POOL } from "./cnn-adders.js";
import { kernelCopy } from "./cnn-registers.js";

export const COPY_SAYS = "The copy of the kernel value that this half reads. This opens the first of its four bits.";
const HALVES = ["upper", "lower"];
const BEFORE = { sum2: "combine", sum4: "sum2", sum8: "sum4", sum16: "sum8" };
const AFTER = { combine: "sum2", sum2: "sum4", sum4: "sum8", sum8: "sum16" };
const at = (part, block, { stage, lane, value } = {}) => ({ part, block, stage, lane, value });
const four = [1, 2, 3, 4];

// Each kind of unit has nodes, as { name: [label, target, kind] }, and edges between their names. The
// order of the edges is the order that boxes are in.
const KINDS = {
  rtlAdder({ part, block }) {
    const sum = (value) => at(part, block, { stage: "adder", value: `${value} adder` });
    return {
      nodes: {
        ...Object.fromEntries(four.map((n) => [`product ${n}`, [`product ${n}`, at(part, block, { stage: "product", lane: n - 1 }), "reg"]])),
        total: ["total", at(part, block, { stage: "total" }), "reg"],
        "add 0": ["add products", sum("add 0")],
        "carry 0": ["carry tree", sum("carry 0")],
        "add 1": ["add with total", sum("add 1")],
        "carry 1": ["carry with total", sum("carry 1")],
        choose: ["choose", sum("choose")],
      },
      edges: [
        ...four.flatMap((n) => [[`product ${n}`, "add 0"], [`product ${n}`, "add 1"]]),
        ["total", "add 1"],
        ["add 0", "carry 0"],
        ["add 1", "carry 1"],
        ["carry 0", "choose"],
        ["carry 1", "choose"],
        ["total", "choose"],
        ["choose", "total"],
      ],
    };
  },
  rtlMultiplier({ part, block, lane }) {
    const step = (name) => at(part, block, { stage: "multiplier", lane, value: `${name} multiplier ${lane}` });
    return {
      nodes: {
        pixel: ["pixel", at(part, block, { stage: "pixels", lane }), "reg"],
        kernel: ["kernel row", at("kernels", "kernel-row"), "reg"],
        partials: ["partial products", step("partials")],
        add: ["carry-save adders", step("add")],
        sum: ["carry tree", step("sum")],
        product: [`product ${lane + 1}`, at(part, block, { stage: "product", lane }), "reg"],
      },
      edges: [["pixel", "partials"], ["kernel", "partials"], ["partials", "add"], ["add", "sum"], ["sum", "product"]],
    };
  },
  hlsMultiplier({ part, block, lane }) {
    return {
      nodes: {
        band: ["band", at("image rows", "band"), "reg"],
        ...Object.fromEntries(HALVES.flatMap((half) => [
          [`copy ${half}`, ["kernel copy", { signal: kernelCopy(lane, half), say: COPY_SAYS }, "reg"]],
          [half, [`× ${half} 4 bits`, at(part, block, { stage: "multiplier", lane, value: `${half} ${lane}` }), "pipe"]],
        ])),
        combine: ["add", at(part, block, { stage: "combine", lane })],
      },
      edges: HALVES.flatMap((half) => [["band", half], [`copy ${half}`, half], [half, "combine"]]),
    };
  },
  hlsAdder({ part, block, stage, lane }) {
    const k = Math.max(lane ?? 0, 0);
    const step = (name) => at(part, block, { stage, lane, value: `${name} ${stage} ${k}` });
    const [before, after] = [BEFORE[stage], AFTER[stage]];
    const inputs = stage === "combine"
      ? HALVES.map((half) => [half, [`× ${half} 4 bits`, at(part, block, { stage: "multiplier", lane, value: `${half} ${lane}` }), "pipe"]])
      : [2 * k, 2 * k + 1].map((i) => [`input ${i}`, [before === "combine" ? `product ${i + 1}` : `sum of ${before.slice(3)} (${i + 1})`, at(part, block, { stage: before, lane: i }), before === "combine" ? undefined : "pipe"]]);
    const isLast = after === "sum16";
    return {
      nodes: {
        ...Object.fromEntries(inputs),
        setup: ["bit setup", step("setup")],
        carry: ["carry tree", step("carry")],
        sum: ["final sum", step("sum")],
        reg: ["registers", step("reg"), "reg"],
        next: after
          ? [isLast ? "sum of 16" : `sum of ${after.slice(3)} (${(k >> 1) + 1})`, at(part, block, { stage: after, lane: isLast ? undefined : k >> 1 }), "pipe"]
          : ["ReLU", at(POOL, "relus", { stage: "relu", lane: Number(block.slice("convolver-".length)) }), "pipe"],
      },
      edges: [
        ...inputs.map(([name]) => [name, "setup"]),
        ["setup", "carry"],
        ["setup", "sum"],
        ["carry", "sum"],
        ["sum", "reg"],
        // The next adder uses the products in the same cycle, and not from the registers.
        stage === "combine" ? ["sum", "next"] : ["reg", "next"],
      ],
    };
  },
  rtlRelu({ part, block, lane }) {
    const convolver = (stage) => at("convolvers", `convolver-${lane}`, { stage });
    return {
      nodes: {
        total: ["total", convolver("total"), "reg"],
        round: ["÷ 4 and round", at(part, block, { stage: "relu", lane, value: `round relu ${lane}` })],
        choose: ["choose", at(part, block, { stage: "relu", lane, value: `choose relu ${lane}` })],
        result: ["result", convolver("result"), "reg"],
      },
      edges: [["total", "round"], ["round", "choose"], ["total", "choose"], ["choose", "result"]],
    };
  },
  hlsRelu({ part, block, lane }) {
    return {
      nodes: {
        sum: ["sum of 16", at("convolvers", `convolver-${lane}`, { stage: "sum16" }), "pipe"],
        choose: ["÷ 4 if negative", at(part, block, { stage: "relu", lane, value: `choose ${lane}` })],
        result: ["result", at(part, block, { stage: "relu", lane, value: `result ${lane}` }), "reg"],
      },
      edges: [["sum", "choose"], ["choose", "result"]],
    };
  },
  rtlPool({ part, block }) {
    return {
      nodes: {
        ...Object.fromEntries(four.map((n) => [`result ${n}`, [`result ${n}`, at(part, block, { value: `result ${n}` }), "reg"]])),
        add: ["add 4 results", at(part, block, { value: "add" })],
        sum: ["carry tree", at(part, block, { value: "sum" })],
        clamp: ["divide and clamp", at(part, block, { value: "clamp" })],
        pixel: ["pixel", at(part, block, { value: "pixel" }), "reg"],
      },
      edges: [...four.map((n) => [`result ${n}`, "add"]), ["add", "sum"], ["sum", "clamp"], ["clamp", "pixel"]],
    };
  },
  average({ part, block }) {
    const step = (label, value, kind = "pipe") => [label, at(part, block, { value }), kind];
    return {
      nodes: {
        ...Object.fromEntries(four.map((n) => [`relu ${n}`, [`ReLU ${n}`, at(part, "relus", { stage: "relu", lane: n - 1 }), "pipe"]])),
        csa: step("carry-save adders", "csa"),
        low: step("add lower half", "low"),
        high: step("add upper half", "high"),
        carry: step("add the carry", "carry"),
        held: step("hold low bits", "held", "reg"),
        divide: step("divide by 4", "divide"),
        clamping: ["clamping", at("output", "clipping"), "pipe"],
      },
      edges: [
        ...four.map((n) => [`relu ${n}`, "csa"]),
        ["csa", "low"],
        ["csa", "high"],
        ["high", "carry"],
        ["low", "carry"],
        ["low", "held"],
        ["carry", "divide"],
        ["held", "divide"],
        ["divide", "clamping"],
      ],
    };
  },
};

// The nodes and edges around something, and the name of its own node
export function connectionsOf(target) {
  const { version, part, block, stage, lane, value } = target;
  const isRtl = version === "rtl";
  const first = value?.split(" ")[0];
  let [kind, name] = [undefined, first];
  if (part === POOL && stage === "relu") kind = isRtl ? "rtlRelu" : "hlsRelu";
  else if (part === POOL) kind = isRtl ? "rtlPool" : "average";
  else if (stage === "multiplier") kind = isRtl ? "rtlMultiplier" : "hlsMultiplier";
  else if (isRtl && stage === "adder") [kind, name] = ["rtlAdder", value?.replace(/ adder$/, "")];
  else if (!isRtl && stage in COUNTS) kind = "hlsAdder";
  const found = kind && KINDS[kind]({ part, block, stage, lane });
  if (!found) return { nodes: {}, edges: [], sources: [], sinks: [] };
  return {
    ...found,
    sources: found.edges.filter(([, to]) => to === name).map(([from]) => found.nodes[from]),
    sinks: found.edges.filter(([from]) => from === name).map(([, to]) => found.nodes[to]),
  };
}
