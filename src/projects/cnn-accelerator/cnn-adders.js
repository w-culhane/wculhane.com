// What the gates in the adders and multipliers do, from the file that extract_adders.py makes. Each
// has a role, and the bits that it is for: { which, role, high, low }. "Which" is for places with
// several of them. The adder of an RTL convolver adds the products both with and without the total (0
// and 1), and chooses one of those (2). An HLS multiplier has an upper and a lower half (0 and 1).

import { kindOf, pinsOf, sinksOf as netSinks } from "./cnn-gates.js";
import { HLS, RTL } from "./cnn-registers.js";

export const [FULL, HALF, GENERATE, PROPAGATE, CARRY, SUM, HOLD, REGISTER, OTHER, PICK, PARTIAL] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
export const ROLES = [
  ["full adders", "Full adders each add three bits to make a sum and a carry. Rows of them turn all of the numbers into two with the same sum, without waiting for carries to go from bit to bit."],
  ["half sums", "Whether exactly one of the two bits is 1. A carry into the bit flips it to make the sum."],
  ["generate", "Whether both bits are 1, which makes a carry."],
  ["propagate", "Whether either bit is 1, which passes on a carry."],
  ["carries", "Finds the carry into each bit from the generate and propagate signals of the bits below it."],
  ["sums", "Flips a half sum if there is a carry into it."],
  ["hold", "Chooses between the new sum and the old one. Some registers can also take a value for something else."],
  ["registers", "Holds the result for the next stage of the pipeline."],
  ["shared logic", "Buffers, and gates that don't match a part of the adder."],
  ["digits", "Each two bits of the pixel pick 0, 1, or 2 times the kernel value, or the negative of that. This is Booth encoding, which halves how many numbers there are to add."],
  ["partial products", "The multiples of the kernel value that the digits pick. Each is shifted by two more bits than the last one."],
];
const MULTIPLIERS = 4; // in each RTL convolver
const HALVES = ["upper", "lower"];
export const POOL = "ReLU and pool";
const AVERAGE = ["csa", "low", "high", "carry", "divide", "held"]; // the units of the HLS average, by which
// The groups in the RTL version: { key: [name, description, color, which of the sums] }
const TREE = "Adds the two numbers from the full adders. Each carry depends on all of the bits below it, so the higher bits are combined into groups that a carry can pass all at once.";
const GROUPS = {
  "add 0": ["add products", ROLES[FULL][1], 0, 0],
  "carry 0": ["carry tree", TREE, 4, 0],
  "add 1": ["add with total", ROLES[FULL][1], 8, 1],
  "carry 1": ["carry with total", TREE, 9, 1],
  choose: ["choose", "Starts a new total, adds to it, or keeps the old one.", 6, 2],
  other: ["shared logic", ROLES[OTHER][1], OTHER, 0],
};
const MULT_GROUPS = {
  partials: ["partial products", "Booth encoding takes two bits of the pixel at a time, which each pick 0, 1, or 2 times the kernel value, or the negative of that. This leaves four numbers to add instead of eight, and each is shifted by two more bits than the last. Negative ones are inverted, and a 1 is added to their lowest bit.", PARTIAL],
  add: ["carry-save adders", ROLES[FULL][1], FULL],
  sum: ["carry tree", "Adds the two numbers from the carry-save adders. The carry goes through the lowest bits one at a time, and then reaches several of the higher bits at once since those are combined into groups first.", CARRY],
  other: ["shared logic", ROLES[OTHER][1], OTHER],
};
const HLS_GROUPS = {
  setup: ["bit setup", "Finds each bit's half sum, generate, and propagate signals before carries are combined.", HALF],
  carry: ["carry tree", ROLES[CARRY][1], CARRY],
  sum: ["final sum", "Combines the half sums with the carries, and holds the old value when needed.", SUM],
  reg: ["registers", ROLES[REGISTER][1], REGISTER],
  other: ["shared logic", ROLES[OTHER][1], OTHER],
};
const PRODUCT_REGISTERS = "The next adder uses the product in the same cycle, so these only hold it while the pipeline first fills. Some of them hold a copy of the kernel for the multipliers instead.";
const RELU_GROUPS = {
  round: ["÷ 4 and round", "Moves each bit down two places. This rounds down, so it adds 1 to negative totals if either of the two bits that this drops is 1.", CARRY],
  choose: ["choose", "Picks the total, or the rounded quarter if it is negative.", HOLD],
  other: ["shared logic", ROLES[OTHER][1], OTHER],
};
export const COUNTS = { combine: 16, sum2: 8, sum4: 4, sum8: 2, sum16: 1 }; // in each HLS convolver

export function decode([steps, codes], add) {
  let cell = 0;
  steps.forEach((step, i) => {
    cell += step;
    const kind = codes[i] >> 10;
    add(cell, { which: kind >> 4, role: kind & 15, high: ((codes[i] >> 5) & 31) - 1, low: (codes[i] & 31) - 1 });
  });
}

// The units of all of the adders in a convolver, which cnn-units.js includes
export function adderUnits(version) {
  const units = {};
  const groupsFor = (groups, stage, lane, of) => {
    for (const [key, [name, about, color]] of Object.entries(groups)) {
      units[`${key} ${stage} ${Math.max(lane ?? 0, 0)}`] = { name, about: stage === "combine" && key === "reg" ? PRODUCT_REGISTERS : about, color, of, isAdder: true, isRest: key === "other" };
    }
  };
  if (version === "rtl") {
    for (const [key, [name, about, color]] of Object.entries(GROUPS)) units[`${key} adder`] = { name, about, color, of: { stage: "adder" }, isAdder: true, isRest: key === "other" };
    for (let lane = 0; lane < MULTIPLIERS; lane += 1) groupsFor(MULT_GROUPS, "multiplier", lane, { stage: "multiplier", lane });
    return units;
  }
  for (const [stage, count] of Object.entries(COUNTS)) {
    for (let lane = 0; lane < count; lane += 1) {
      groupsFor(HLS_GROUPS, stage, lane, { stage, ...(count > 1 && { lane }) });
    }
  }
  return units;
}

// The same for the leaky ReLUs in the RTL version
export const reluUnits = (lanes) => Object.fromEntries(Array.from({ length: lanes }, (_, lane) => Object.entries(RELU_GROUPS).map(([key, [name, about, color]]) => (
  [`${key} relu ${lane}`, { name, about, color, of: { stage: "relu", lane }, isAdder: true, isRest: key === "other" }]
))).flat());
export const roleName = (role, stage, value) => (role === HOLD && stage === "relu" ? "choose" : role === OTHER && value === "divide" ? "rounding" : ROLES[role][0]);

// The key of the unit that something in an adder is in
export function keyOf({ version, part, block, stage, lane }, { which, role }) {
  if (part === POOL && stage === "relu") {
    if (version === "hls") return `choose ${lane}`;
    const group = role === OTHER ? "other" : role === HOLD ? "choose" : "round";
    return `${group} relu ${lane}`;
  }
  if (part === POOL && version === "hls") return AVERAGE[which];
  if (part === POOL && /^pool-/.test(block)) return role === OTHER ? "clamp" : role === FULL ? "add" : "sum";
  if (stage === "multiplier" && version === "hls") return role === OTHER ? `other ${lane}` : `${HALVES[which]} ${lane}`;
  if (stage === "multiplier") {
    const group = role === OTHER ? "other" : role === PICK || role === PARTIAL ? "partials" : role === FULL ? "add" : "sum";
    return `${group} multiplier ${lane}`;
  }
  if (version === "hls") {
    const group = role === OTHER ? "other" : role === REGISTER ? "reg" : role === CARRY ? "carry" : role === SUM || role === HOLD ? "sum" : "setup";
    return `${group} ${stage} ${Math.max(lane ?? 0, 0)}`;
  }
  const group = role === OTHER ? "other" : which === 2 ? "choose" : `${role === FULL ? "add" : "carry"} ${which}`;
  return `${group} adder`;
}

// The HLS average has registers that only hold the lower bits of the sum for a cycle, which have their own
// unit. The lowest two only load for negative sums, and feeds has the registers that a gate goes to. The
// rest of what doesn't match a part of an adder there is for rounding.
export function placeHeld(adder, name, feeds) {
  if (adder.role !== OTHER) return adder;
  const which = AVERAGE.indexOf("held");
  if (name === undefined) {
    const at = HLS.average.lowest.findIndex((one) => feeds.length && feeds.every((other) => other === one));
    return at < 0 ? adder : { which, role: HOLD, high: at, low: at };
  }
  // Bit 0 of the sum comes right from the carry-save adders, so it only has a register in the lower half.
  if (name === HLS.average.first) return { which: AVERAGE.indexOf("low"), role: REGISTER, high: -1, low: -1 };
  const [, bit] = name.match(HLS.average.held) ?? [];
  const at = bit === undefined ? HLS.average.lowest.indexOf(name) : Number(bit) + 2;
  return at < 0 ? adder : { which, role: REGISTER, high: at, low: at };
}

// One place in an adder, or undefined for what is only in a group, such as gates for several bits.
// Registers are single cells.
export const nodeOf = ({ role, high, low }) => (role === OTHER || role === REGISTER || high < 0 ? undefined : `${role} ${high} ${low}`);
export const roleOf = (node) => Number(node.split(" ")[0]);

// All of the rows for one bit, instead of one place in them
export const isColumn = (node) => Boolean(node?.startsWith("column "));
export const isAt = (part, node) => (isColumn(node) ? part.role !== PICK && part.high === Number(node.slice(7)) : nodeOf(part) === node);

// Bit-index display offset for split adders (HLS average lower/upper halves).
export function bitOffset({ version, part, block, value }) {
  if (version === "hls" && part === POOL && block === "average") {
    if (value === "low") return 1;
    if (value === "high" || value === "carry") return 11;
  }
  return 0;
}

export function nodeName(node, stage, offset = 0) {
  if (isColumn(node)) return `bit ${Number(node.slice(7)) + offset}`;
  const [role, high, low] = node.split(" ").map(Number);
  if (role === PICK) return `digit ${high + 1}`;
  if (role === FULL || role === PARTIAL) return `${ONE[role][0]} ${role === FULL ? low : low + 1}, bit ${high + offset}`;
  const name = role === HOLD && stage === "relu" ? "choice" : ONE[role][0];
  return role === CARRY && high !== low && low > 0 ? `${name}, bits ${high + offset}–${low + offset}` : `${name}, bit ${high + offset}`;
}

// The same for one place in an adder: [name, description]
const ONE = {
  [FULL]: ["adder row", "Adds three bits, and makes a sum and a carry."],
  [HALF]: ["half sum", "Whether exactly one of the two bits is 1."],
  [GENERATE]: ["generate", "Whether both bits are 1, which makes a carry."],
  [PROPAGATE]: ["propagate", "Whether either bit is 1, which passes on a carry."],
  [CARRY]: ["carry", "Combines smaller groups of bits to find a carry."],
  [SUM]: ["sum", "Flips the half sum if there is a carry into it."],
  [HOLD]: ["hold", "Chooses between the new sum and the old one, or a value for something else."],
  [PICK]: ["digit", "Two bits of the pixel, which pick 0, 1, or 2 times the kernel value, or the negative of that."],
  [PARTIAL]: ["partial", "One bit of the multiple of the kernel value that a digit picks."],
};
export function aboutNode(node, { version, stage }, offset = 0) {
  if (version === "hls" && !isColumn(node) && roleOf(node) === PARTIAL) return "One bit of a multiple of the pixel, which the kernel value picks.";
  if (isColumn(node)) return `The gates for bit ${Number(node.slice(7)) + offset}.`;
  return roleOf(node) === HOLD && stage === "relu" ? "Picks the total, or the rounded quarter if it is negative." : ONE[roleOf(node)][1];
}

// For the wires in the logic diagrams
export function wireName({ role, high, low }, pin) {
  if (role === FULL) return `${{ S: "sum", CO: "carry" }[pin] ?? "adder"} ${high}`;
  if (role === PARTIAL) return `partial ${low + 1}[${high}]`;
  if (role === PICK) return `digit ${high + 1}`;
  if (role === CARRY) return low > 0 && high !== low ? `carry ${high}–${low}` : `carry ${high}`;
  return `${["adder", "half sum", "generate", "propagate", "", "sum", "hold", "sum", "logic", "digit", "partial"][role]}${high < 0 ? "" : ` ${high}`}`;
}

export const adderKey = ({ part, block, stage, lane }) => (
  part === POOL ? `pool ${block} ${lane ?? -1}` : `${block} ${stage} ${stage === "adder" || COUNTS[stage] === 1 ? -1 : lane}`
);

export const isClampTarget = ({ version, part, block, value }) => (
  version === "rtl" && part === "ReLU and pool" && /^pool-/.test(block) && value === "clamp"
);

const clampCache = new WeakMap();

// Partition RTL pool divide-and-clamp gates into shared range/carry logic vs. per-bit output cones
export function clampCones(chip, target) {
  const key = `${target.block} clamp`;
  let clamps = clampCache.get(chip);
  if (!clamps) {
    clamps = new Map();
    clampCache.set(chip, clamps);
  }
  if (!clamps.has(key)) {
    const entries = chip.adders.get(adderKey(target)) ?? [];
    const cells = entries.filter(([, one]) => keyOf(target, one) === "clamp").map(([cell]) => cell);
    const inClamp = new Set(cells);
    const reachMemo = new Map();
    const reach = (c) => {
      if (reachMemo.has(c)) return reachMemo.get(c);
      const found = new Set();
      reachMemo.set(c, found);
      for (const p of pinsOf(chip, c)) {
        if (!p.output) continue;
        for (const s of netSinks(chip, p.net)) {
          if (kindOf(chip, s.cell).register) {
            const sig = chip.signals[chip.signal[s.cell]] ?? "";
            const m = sig.match(RTL.pool.pixelBit);
            if (m) found.add(Number(m[1]));
          } else if (inClamp.has(s.cell)) {
            for (const b of reach(s.cell)) found.add(b);
          }
        }
      }
      return found;
    };
    const shared = [];
    const perBit = new Map();
    const perBitSet = new Map();
    for (const c of cells) {
      const bits = [...reach(c)];
      if (bits.length === 1) {
        const b = bits[0];
        if (!perBit.has(b)) {
          perBit.set(b, []);
          perBitSet.set(b, new Set());
        }
        perBit.get(b).push(c);
        perBitSet.get(b).add(c);
      } else {
        shared.push(c); // or a buffer for something else
      }
    }
    clamps.set(key, { shared, perBit, perBitSet });
  }
  return clamps.get(key);
}

// [bitLabel, target] items for the bit button strip on an adder/multiplier/ReLU/clamp unit
export function adderBitsOf(chip, target) {
  if (isClampTarget(target)) {
    const { perBit } = clampCones(chip, target);
    return [...perBit.keys()].sort((a, b) => a - b).map((bit) => ({
      name: String(bit),
      target: { version: target.version, part: target.part, block: target.block, value: "clamp", node: `column ${bit}` },
    }));
  }
  const entries = chip.adders.get(adderKey(target)) ?? [];
  const byBit = new Map();
  for (const [cell, one] of entries) {
    if (target.value !== undefined && keyOf(target, one) !== target.value) continue;
    if (one.role === PICK || one.high < 0) continue;
    if (!byBit.has(one.high)) byBit.set(one.high, []);
    byBit.get(one.high).push([cell, one]);
  }
  const offset = bitOffset(target);
  return [...byBit].sort(([a], [b]) => a - b).map(([bit]) => ({
    name: String(bit + offset),
    target: { version: target.version, part: target.part, block: target.block, stage: target.stage, lane: target.lane, value: target.value, node: `column ${bit}` },
  }));
}

export function isAdder({ version, part, block, stage, lane, value }) {
  if (part === POOL && stage === "relu") return version === "rtl" ? lane >= 0 && lane < 8 : /^choose /.test(value);
  if (part === POOL) return version === "hls" ? block === "average" && AVERAGE.includes(value) : (block === "pool-1" || block === "pool-2") && (value === "add" || value === "sum" || value === "clamp");
  if (part !== "convolvers") return false;
  if (stage === "multiplier") return version === "rtl" ? lane >= 0 && lane < MULTIPLIERS : /^(upper|lower) /.test(value);
  return version === "rtl" ? stage === "adder" : stage === "sum16" || (stage in COUNTS && lane >= 0 && lane < COUNTS[stage]);
}
