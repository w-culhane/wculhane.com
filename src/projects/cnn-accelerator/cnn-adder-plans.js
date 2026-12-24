// The block diagrams of the arithmetic units, in the sidebar of the layouts. The boxes in the ones for
// one step of a unit come from the connections in cnn-connections.js.

import { adderBitsOf, adderKey, bitOffset, CARRY, clampCones, COUNTS, FULL, GENERATE, HALF, HOLD, isClampTarget, keyOf, OTHER, PARTIAL, PICK, POOL, PROPAGATE, REGISTER, ROLES, SUM } from "./cnn-adders.js";
import { connectionsOf } from "./cnn-connections.js";
import { kindOf } from "./cnn-gates.js";

const HIGH = 24;
const down = (x, y, length) => `M${x} ${y}V${y + length - 2}`;

// The block diagram for an adder, multiplier, or ReLU (and each of its phases)
export function adderPlan(chip, target) {
  const { version, part, block, stage, lane, value } = target;
  if (value === undefined) {
    if (stage === "adder") return choicePlan(block);
    if (version === "rtl" && stage === "multiplier") return multiplierPlan(block, lane);
    if (version === "rtl" && part === POOL && stage === "relu") return rtlReluPlan(lane);
    if (version === "hls" && stage in COUNTS) return hlsAdderPlan(block, stage, lane);
  }
  if (isClampTarget(target)) return clampPlan(chip, target);
  if (/^other( |$)/.test(value)) return null;
  const entries = (chip.adders.get(adderKey(target)) ?? []).filter(([, one]) => keyOf(target, one) === value);
  const cellsOf = (roles) => entries.filter(([, one]) => roles.includes(one.role)).map(([cell]) => cell);
  const combRoles = new Set(entries.map(([, one]) => one.role).filter((r) => r !== REGISTER && r !== OTHER));
  const regCells = cellsOf([REGISTER]);
  const isCsa = combRoles.size === 1 && combRoles.has(FULL);
  const isHalfMult = version === "hls" && stage === "multiplier" && combRoles.has(PARTIAL);
  const isPrefix = !isCsa && !isHalfMult && combRoles.has(GENERATE) && combRoles.has(CARRY) && combRoles.has(SUM);
  const isPartials = combRoles.has(PICK) && combRoles.has(PARTIAL) && !combRoles.has(FULL);
  const isHlsRelu = version === "hls" && part === POOL && stage === "relu";

  let stages;
  let bypass;
  if (isHalfMult) {
    stages = [
      ["partial products", "mult partials", cellsOf([PICK, PARTIAL]), PARTIAL, undefined, value?.startsWith("upper") ? "Each two bits of the kernel value pick a multiple of the pixel." : "The pixel ANDed with each bit of the kernel value."],
      ["carry-save adders", "mult csa", cellsOf([FULL]), FULL, undefined, "Adds the bits in each column, which leaves two numbers for the carry tree."],
      ["carry tree", "mult carry", cellsOf([HALF, GENERATE, PROPAGATE, CARRY, SUM, HOLD]), CARRY, undefined, "Adds the two numbers that are left."],
      ...(regCells.length ? [["registers", "mult reg", regCells, REGISTER, "reg", ROLES[REGISTER][1]]] : []),
    ];
  } else if (isPrefix) {
    stages = [
      ["bit setup", "prefix setup", cellsOf([HALF, GENERATE, PROPAGATE]), HALF, undefined, "Half sums, generate, and propagate for each bit."],
      ["carry tree", "prefix carry", cellsOf([CARRY]), CARRY, undefined, ROLES[CARRY][1]],
      ["final sum", "prefix sum", cellsOf([SUM, HOLD]), SUM, undefined, "Combines each bit's half sum with its incoming carry."],
      ...(regCells.length && stage !== "combine" ? [["registers", "prefix reg", regCells, REGISTER, "reg", ROLES[REGISTER][1]]] : []),
    ];
    bypass = [0, 2, "half sums"];
  } else if (isCsa) {
    stages = [
      ["carry-save adders", "csa full", cellsOf([FULL]), FULL, entries.some(([cell]) => /^FA_/.test(kindOf(chip, cell).name)) ? "csa" : undefined, ROLES[FULL][1]],
      ...(regCells.length ? [["sum and carry", "csa reg", regCells, REGISTER, "reg", "Two rows of registers hold the two numbers that are left."]] : []),
    ];
  } else if (isPartials) {
    return partialsPlan(target, cellsOf([PICK]), cellsOf([PARTIAL]));
  } else if (isHlsRelu) {
    stages = [
      ["÷ 4 and round", "relu round", cellsOf([HALF, PROPAGATE, CARRY, SUM]), CARRY, undefined, "Moves each bit down two places, and adds the carry from rounding."],
      ["choose", "relu choose", cellsOf([HOLD]), HOLD, undefined, "Picks the total, or the rounded quarter if it is negative."],
    ];
    bypass = [-1, 1, "if ≥ 0"];
  } else if (combRoles.size && regCells.length && value !== "held") {
    const label = value === "carry" ? "add the carry" : value === "divide" ? "divide by 4" : "compute";
    const mainRole = combRoles.has(SUM) ? SUM : combRoles.has(CARRY) ? CARRY : [...combRoles][0];
    stages = [
      [label, `step ${value}`, cellsOf([...combRoles]), mainRole, undefined, ROLES[mainRole][1]],
      ["registers", `reg ${value}`, regCells, REGISTER, "reg", ROLES[REGISTER][1]],
    ];
  } else {
    const ownLabel = value === "choose adder" ? "choose"
      : value === "held" ? "hold low bits"
      : value?.startsWith("choose ") ? "choose"
      : value?.startsWith("round ") ? "÷ 4 and round"
      : value?.startsWith("setup ") ? "bit setup"
      : value?.startsWith("carry ") ? "carry tree"
      : value?.startsWith("sum ") ? "final sum"
      : value?.startsWith("reg ") ? "registers"
      : value;
    stages = [[ownLabel, null, null, null, (value === "held" || !combRoles.size) && regCells.length ? "reg" : undefined, null]];
  }

  const { sources, sinks } = connectionsOf(target);
  const text = stage === "relu" && version === "rtl"
    ? "Negative totals round toward zero."
    : version === "rtl" && stage === "multiplier" && isCsa
      ? "Bits 0–2 have fewer than 3 partial-product bits, so carry-save adders start at bit 3."
      : "\u00a0";
  const plan = { label: "How this part of the arithmetic unit connects", text, boxes: [], frames: [], ghosts: [], wires: [], arrows: [], words: [] };
  const colX = bypass ? 52 : 70;
  const colW = bypass ? 156 : 160;
  const mid = colX + colW / 2;
  let y = 2;
  if (sources.length) {
    const equalW = sources.length === 1 ? colW : 296 / sources.length - 4;
    const totalChars = sources.reduce((sum, [label]) => sum + Math.max(label.length, 6), 0);
    const srcMids = [];
    let sx = sources.length === 1 ? colX : 4;
    const isTight = sources.length > 4;
    sources.forEach(([name, to, kind]) => {
      const label = isTight ? name.replace("product", "prod") : name;
      const w = sources.length === 3 ? ((296 - 4 * sources.length) * Math.max(label.length, 6)) / totalChars : equalW;
      plan.boxes.push({ x: sx, y, w, h: HIGH, label, ...(to.signal ? to : { to }), ...(kind && { kind }) });
      srcMids.push(sx + w / 2);
      sx += w + 4;
    });
    if (sources.length === 1) {
      plan.arrows.push(down(mid, y + HIGH, 18));
      y += HIGH + 18;
    } else {
      const busY = y + HIGH + 12;
      for (const mx of srcMids) plan.wires.push(`M${mx} ${y + HIGH}V${busY}`);
      plan.wires.push(`M${srcMids[0]} ${busY}H${srcMids.at(-1)}`);
      plan.arrows.push(down(mid, busY, 16));
      y = busY + 16;
    }
  }
  const stageYs = [];
  stages.forEach(([label, keyName, cells, role, kind, say], i) => {
    if (i) {
      if (isCsa) {
        plan.arrows.push(down(colX + colW * 0.35, y - 18, 18));
        plan.arrows.push([down(colX + colW * 0.65, y - 18, 18), "carry"]);
        plan.words.push([colX + colW * 0.35 - 4, y - 6, "sum", "end", "small"]);
        plan.words.push([colX + colW * 0.65 + 4, y - 6, "carry", "start", "small"]);
      } else {
        plan.arrows.push(down(mid, y - 18, 18));
      }
    }
    stageYs.push(y);
    const isSlice = kind === "csa";
    if (isSlice) {
      const fx = 28;
      const fw = 244;
      const fh = 76;
      const cx = fx + fw / 2;
      const bits = adderBitsOf(chip, target);
      const faEntries = entries.filter(([cell, one]) => one.role === FULL && /^FA_/.test(kindOf(chip, cell).name)).sort(([, a], [, b]) => a.high - b.high);
      const [faCell, faOne] = faEntries[Math.floor(faEntries.length / 2)] ?? entries[Math.floor(entries.length / 2)];
      plan.frames.push({ x: fx, y, w: fw, h: fh });
      plan.words.push([fx + 14, y + 42, "…", "middle", "small"], [fx + fw - 14, y + 42, "…", "middle", "small"]);
      if (bits.length) plan.words.push([fx + fw - 6, y + fh - 5, `bits ${bits[0].name}–${bits.at(-1).name}`, "end", "small"]);
      // Flanking ghosted neighbor FAs (bit k+1 on left, bit k-1 on right)
      for (const [nx, title, showCarry] of [[cx - 64, "bit k+1", false], [cx + 64, "bit k−1", true]]) {
        plan.words.push([nx, y + 12, title, "middle", "small ghost"]);
        for (const dx of [-8, 0, 8]) plan.wires.push([`M${nx + dx} ${y + 16}V${y + 28}`, "ghost"]);
        plan.ghosts.push({ x: nx - 17, y: y + 28, w: 34, h: 20, label: "FA" });
        plan.wires.push([`M${nx + 6} ${y + 48}V${y + 64}`, "ghost"]);
        if (showCarry) plan.wires.push([`M${nx - 6} ${y + 48}L${nx - 36} ${y + 64}`, "carry ghost"]);
      }
      // Focal clickable FA (bit k) in the center — opens a real FA cell
      plan.words.push([cx, y + 12, "bit k", "middle", "small"]);
      for (const dx of [-8, 0, 8]) plan.wires.push(`M${cx + dx} ${y + 16}V${y + 28}`);
      plan.boxes.push({ x: cx - 17, y: y + 28, w: 34, h: 20, label: "FA", role: FULL, cell: faCell, say: `Full adder (bit ${faOne.high + bitOffset(target)})` });
      plan.wires.push(`M${cx + 6} ${y + 48}V${y + 64}`);
      plan.wires.push([`M${cx - 6} ${y + 48}L${cx - 36} ${y + 64}`, "carry"]);
      plan.words.push([cx + 12, y + 61, "S", "start", "small"]);
      plan.words.push([cx - 30, y + 55, "C", "end", "small"]);
      y += fh + 18;
    } else if (keyName) {
      plan.boxes.push({ x: colX, y, w: colW, h: HIGH, label, ...(kind && { kind }), hold: { key: keyName, cells, role }, say });
      y += HIGH + 18;
    } else {
      plan.boxes.push({ x: colX, y, w: colW, h: HIGH, label, to: { value }, ...(kind && { kind }) });
      y += HIGH + 18;
    }
  });
  if (bypass) {
    const [fromIdx, toIdx, note] = bypass;
    const fromY = fromIdx < 0 ? 14 : stageYs[fromIdx] + HIGH / 2;
    const toY = stageYs[toIdx] + HIGH / 2;
    plan.arrows.push(`M${colX + colW} ${fromY}H${colX + colW + 26}V${toY}H${colX + colW + 2}`);
    plan.words.push([colX + colW + 31, (fromY + toY) / 2 + 3, note, "start", "small"]);
  }
  const lastEnd = y - 18;
  if (sinks.length) {
    if (sinks.length === 1) {
      const [label, to, kind] = sinks[0];
      if (isCsa) {
        plan.arrows.push(down(colX + colW * 0.35, lastEnd, 18));
        plan.arrows.push([down(colX + colW * 0.65, lastEnd, 18), "carry"]);
        plan.words.push([colX + colW * 0.35 - 4, lastEnd + 12, "sum", "end", "small"]);
        plan.words.push([colX + colW * 0.65 + 4, lastEnd + 12, "carry", "start", "small"]);
      } else {
        plan.arrows.push(down(mid, lastEnd, 18));
      }
      plan.boxes.push({ x: colX, y: lastEnd + 18, w: colW, h: HIGH, label, to, ...(kind && { kind }) });
      plan.height = lastEnd + 18 + HIGH + 4;
    } else {
      const busY = lastEnd + 12;
      const sinkY = busY + 16;
      const equalW = 296 / sinks.length - 4;
      const sinkMids = [];
      let sx = 4;
      sinks.forEach(([label, to, kind]) => {
        plan.boxes.push({ x: sx, y: sinkY, w: equalW, h: HIGH, label, to, ...(kind && { kind }) });
        sinkMids.push(sx + equalW / 2);
        plan.arrows.push(down(sx + equalW / 2, busY, 16));
        sx += equalW + 4;
      });
      plan.wires.push(`M${mid} ${lastEnd}V${busY}`, `M${sinkMids[0]} ${busY}H${sinkMids.at(-1)}`);
      plan.height = sinkY + HIGH + 4;
    }
  } else {
    plan.height = lastEnd + 4;
  }
  return plan;
}

// The digits only come from the pixel, but the partial products come from all three.
function partialsPlan(target, digits, partials) {
  const { sources: [[pixel, toPixel, pixelKind], [kernel, toKernel, kernelKind]], sinks: [[next, toNext]] } = connectionsOf(target);
  return {
    label: "How this part of the arithmetic unit connects",
    height: 182,
    text: "\u00a0",
    boxes: [
      { x: 4, y: 2, w: 140, h: HIGH, label: pixel, to: toPixel, kind: pixelKind },
      { x: 156, y: 2, w: 140, h: HIGH, label: kernel, to: toKernel, kind: kernelKind },
      { x: 4, y: 54, w: 112, h: HIGH, label: "Booth digits", hold: { key: "mult digits", cells: digits, role: PICK }, say: ROLES[PICK][1] },
      { x: 70, y: 106, w: 160, h: HIGH, label: "partial products", hold: { key: "mult partials", cells: partials, role: PARTIAL }, say: ROLES[PARTIAL][1] },
      { x: 70, y: 154, w: 160, h: HIGH, label: next, to: toNext },
    ],
    arrows: [down(60, 26, 28), down(93, 78, 28), down(130, 26, 80), down(207, 26, 80), down(150, 130, 24)],
  };
}

function choicePlan(block) {
  const part = "convolvers";
  const box = (x, y, w, label, to, kind) => ({ x, y, w, h: HIGH, label, to, ...(kind && { kind }) });
  return {
    label: "The two sums in the adder, and the choice between them",
    height: 248,
    boxes: [
      ...[0, 1, 2, 3].map((i) => ({ x: 4 + i * 36, y: 16, w: 32, h: HIGH, label: String(i + 1), to: { part, block, stage: "product", lane: i }, kind: "reg", say: `Product ${i + 1}` })),
      box(156, 16, 140, "total", { part, block, stage: "total" }, "reg"),
      box(4, 76, 140, "add products", { value: "add 0 adder" }),
      box(156, 76, 140, "add with total", { value: "add 1 adder" }),
      box(4, 124, 140, "carry tree", { value: "carry 0 adder" }),
      box(156, 124, 140, "carry with total", { value: "carry 1 adder" }),
      box(70, 172, 160, "choose", { value: "choose adder" }),
      box(70, 220, 160, "total", { part, block, stage: "total" }, "reg"),
    ],
    wires: [...[0, 1, 2, 3].map((i) => `M${20 + i * 36} 40V58`), "M20 58H190"],
    arrows: [down(74, 58, 18), down(190, 58, 18), down(260, 40, 36), down(74, 100, 24), down(226, 100, 24), down(110, 148, 24), down(190, 148, 24), down(150, 196, 24)],
    words: [[74, 10, "products"]],
  };
}

function multiplierPlan(block, lane) {
  const part = "convolvers";
  const col = { x: 70, w: 160, h: HIGH };
  return {
    label: "The three steps of one multiplier",
    height: 230,
    boxes: [
      { x: 4, y: 2, w: 140, h: HIGH, label: `pixel ${lane + 1}`, to: { part, block, stage: "pixels", lane }, kind: "reg" },
      { x: 156, y: 2, w: 140, h: HIGH, label: "kernel row", to: { part: "kernels", block: "kernel-row" }, kind: "reg" },
      { ...col, y: 58, label: "partial products", to: { value: `partials multiplier ${lane}` } },
      { ...col, y: 106, label: "carry-save adders", to: { value: `add multiplier ${lane}` } },
      { ...col, y: 154, label: "carry tree", to: { value: `sum multiplier ${lane}` } },
      { ...col, y: 202, label: `product ${lane + 1}`, to: { part, block, stage: "product", lane }, kind: "reg" },
    ],
    wires: ["M74 26V40", "M226 26V40", "M74 40H226"],
    arrows: [down(150, 40, 18), down(150, 82, 24), down(150, 130, 24), down(150, 178, 24)],
  };
}

function hlsAdderPlan(block, stage, lane) {
  const k = Math.max(lane ?? 0, 0);
  const { nodes, sources: inputs } = connectionsOf({ version: "hls", part: "convolvers", block, stage, lane, value: `setup ${stage} ${k}` });
  const [nextLabel, toNext] = nodes.next;
  const col = { x: 52, w: 156, h: HIGH };
  const isProduct = stage === "combine"; // the next adder doesn't wait for the registers of these
  return {
    label: "The steps of one adder, and its output registers",
    height: isProduct ? 246 : 278,
    boxes: [
      { x: 4, y: 2, w: 140, h: HIGH, label: inputs[0][0], to: inputs[0][1], kind: inputs[0][2] },
      { x: 156, y: 2, w: 140, h: HIGH, label: inputs[1][0], to: inputs[1][1], kind: inputs[1][2] },
      { ...col, y: 58, label: "bit setup", to: { value: `setup ${stage} ${k}` } },
      { ...col, y: 106, label: "carry tree", to: { value: `carry ${stage} ${k}` } },
      { ...col, y: 154, label: "final sum", to: { value: `sum ${stage} ${k}` } },
      { ...col, ...(isProduct ? { x: 156, w: 140, y: 218 } : { y: 202 }), label: "registers", to: { value: `reg ${stage} ${k}` }, kind: "reg" },
      { ...col, ...(isProduct ? { x: 4, w: 140, y: 218 } : { y: 250 }), label: nextLabel, to: toNext, kind: "pipe" },
    ],
    wires: ["M74 26V40", "M226 26V40", "M74 40H226", ...(isProduct ? ["M130 178V198", "M74 198H226"] : [])],
    arrows: [down(130, 40, 18), down(130, 82, 24), down(130, 130, 24), ...(isProduct ? [down(74, 198, 20), down(226, 198, 20)] : [down(130, 178, 24), down(130, 226, 24)]), "M208 70H234V166H210"],
    words: [[239, 121, "half sums", "start", "small"]],
  };
}

function rtlReluPlan(lane) {
  const convolver = { part: "convolvers", block: `convolver-${lane}` };
  const col = { x: 52, w: 156, h: HIGH };
  return {
    label: "One leaky ReLU",
    height: 174,
    boxes: [
      { ...col, y: 2, label: "total", to: { ...convolver, stage: "total" }, kind: "reg" },
      { ...col, y: 50, label: "÷ 4 and round", to: { value: `round relu ${lane}` } },
      { ...col, y: 98, label: "choose", to: { value: `choose relu ${lane}` } },
      { ...col, y: 146, label: "result", to: { ...convolver, stage: "result" }, kind: "reg" },
    ],
    arrows: [down(130, 26, 24), down(130, 74, 24), down(130, 122, 24), "M208 14H234V110H210"],
    words: [[239, 65, "if ≥ 0", "start", "small"]],
  };
}

function clampPlan(chip, target) {
  const { block } = target;
  const { shared, perBit } = clampCones(chip, target);
  const allPerBit = [...perBit.values()].flat();
  return {
    label: "How divide and clamp turns the sum into an 8-bit pixel",
    height: 178,
    text: "Dividing by four drops bits 0 and 1, which only affect the rounding.",
    boxes: [
      { x: 70, y: 2, w: 160, h: HIGH, label: "carry tree", to: { part: POOL, block, value: "sum" } },
      { x: 112, y: 50, w: 184, h: HIGH, label: "shared range & carry", hold: { key: "clamp shared", cells: shared, role: CARRY }, say: `${shared.length} shared gates for the upper carries, and for whether the average is below −128 or above 127.` },
      { x: 24, y: 102, w: 252, h: HIGH, label: "per-bit clamp (bits 0–7)", hold: { key: "clamp per-bit", cells: allPerBit, role: HOLD }, say: `${allPerBit.length} gates that pick each bit from the average or the end of the range.` },
      { x: 70, y: 150, w: 160, h: HIGH, label: "pixel", to: { part: POOL, block, value: "pixel" }, kind: "reg" },
    ],
    wires: ["M110 26V36H56", "M190 26V36H204"],
    arrows: [
      "M56 36V100",
      down(204, 36, 14),
      down(164, 74, 28),
      down(244, 74, 28),
      down(150, 126, 24),
    ],
    words: [
      [159, 91, "< −128 → −128", "end", "small"],
      [239, 91, "> 127 → 127", "end", "small"],
    ],
  };
}
