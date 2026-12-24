// Which gates to show for the parts of an adder or multiplier that repeat many times: one bit, one group
// of bits, or one bit of a partial product. They come from the netlist, and only count if trying
// every input gives the right outputs.

import { adderKey, bitOffset, CARRY, GENERATE, FULL, HALF, HOLD, keyOf, OTHER, PARTIAL, PICK, PROPAGATE, SUM } from "./cnn-adders.js";
import { groupOf, kindOf, pinsOf, sinksOf } from "./cnn-gates.js";
import { baseOf, isPlain, sourceOf } from "./cnn-logic.js";
import { HLS, isKernelCopy, RTL } from "./cnn-registers.js";

const majority = (a, b, c) => (a & b) | (c & (a | b));
const every = (bits) => bits.reduce((x, y) => x & y, 1);
const some = (bits) => bits.reduce((x, y) => x | y, 0);

// One output of a gate, from its inputs by the names of their pins
function outputOf(base, pins, output) {
  const all = Object.values(pins);
  const sets = () => Object.values(Object.groupBy(Object.keys(pins), (name) => name[0])).map((names) => names.map((name) => pins[name]));
  const type = base.replace(/\d+$/, "");
  if (type === "HA") return output === "CO" ? pins.A & pins.B : pins.A ^ pins.B;
  if (type === "FA") return output === "CO" ? majority(pins.A, pins.B, pins.CI) : pins.A ^ pins.B ^ pins.CI;
  if (type === "INV") return 1 - pins.A;
  if (type === "BUF") return pins.A;
  if (type === "MUX") return pins.S ? pins.B : pins.A;
  if (type === "AND") return every(all);
  if (type === "NAND") return 1 - every(all);
  if (type === "OR") return some(all);
  if (type === "NOR") return 1 - some(all);
  if (type === "XOR") return pins.A ^ pins.B;
  if (type === "XNOR") return 1 - (pins.A ^ pins.B);
  if (type === "AOI") return 1 - some(sets().map(every));
  if (type === "OAI") return 1 - every(sets().map(some));
  return undefined;
}

// What some gates depend on: { leaves: [{ net, nets, source, users }], solve(values of those by net) => outputs of the gates }
function trace(chip, roots, cells) {
  const leaves = new Map();
  const used = new Set();
  // Both outputs of a register are the same bit.
  const keyOfLeaf = ({ source, net }) => (source >= 0 && kindOf(chip, source).register ? `register ${source}` : net);
  const visit = (cell) => {
    if (used.has(cell)) return;
    used.add(cell);
    for (const { net, output } of pinsOf(chip, cell)) {
      if (output) continue;
      const from = sourceOf(chip, net);
      const key = keyOfLeaf(from);
      if (cells.has(from.source)) visit(from.source);
      else {
        if (!leaves.has(key)) leaves.set(key, { net: from.net, nets: new Set(), source: from.source, users: [] });
        leaves.get(key).nets.add(from.net);
        leaves.get(key).users.push(cell);
      }
    }
  };
  for (const root of roots) visit(root);
  const solve = (values, wanted = roots) => {
    const known = new Map();
    const solveFor = (cell, output) => {
      const key = `${cell} ${output}`;
      if (!known.has(key)) {
        const pins = {};
        for (const { name, net, output: isOutput } of pinsOf(chip, cell)) {
          if (isOutput) continue;
          const from = sourceOf(chip, net);
          pins[name] = (cells.has(from.source) ? solveFor(from.source, from.pin) : values.get(leaves.get(keyOfLeaf(from)).net)) ^ (from.inverted ? 1 : 0);
        }
        known.set(key, outputOf(baseOf(chip, cell), pins, output));
      }
      return known.get(key);
    };
    return wanted.map((one) => (Array.isArray(one) ? solveFor(...one) : solveFor(one, "S")));
  };
  return { leaves: [...leaves.values()], used, solve };
}

// The names of what comes in, for every net that it is on
const onNets = (leaves, names) => new Map(leaves.flatMap(({ net, nets }) => [...nets].map((one) => [one, names.get(net)])));

const bitsOf = (n, count) => Array.from({ length: count }, (_, i) => (n >> i) & 1);

// Which of the inputs and outputs are the opposite of what they should be, or null if it is something else.
// It has as few of them as possible, with the first ones in "inputs" counting the most.
function opposites(solve, inputs, expected) {
  const count = inputs.length;
  const rows = Array.from({ length: 1 << count }, (_, n) => {
    const bits = bitsOf(n, count);
    return [n, solve(new Map(inputs.map((net, i) => [net, bits[i]])))];
  });
  const costOf = (flip) => bitsOf(flip, count).reduce((sum, bit, i) => sum + bit * (count - i + 1), 0);
  const flips = Array.from({ length: 1 << count }, (_, i) => i).sort((a, b) => costOf(a) - costOf(b));
  for (const flip of flips) {
    const first = rows[0][1].map((value, i) => value ^ expected(bitsOf(rows[0][0] ^ flip, count))[i]);
    if (rows.every(([n, values]) => expected(bitsOf(n ^ flip, count)).every((value, i) => value === (values[i] ^ first[i])))) return { inputs: bitsOf(flip, count), outputs: first };
  }
  return null;
}

// The last gate of a group, past inverters
const lastOf = (chip, cells) => {
  const own = new Set(cells.filter((cell) => !isPlain(chip, cell)));
  const inner = new Set([...own].flatMap((cell) => pinsOf(chip, cell).filter(({ output }) => !output).map(({ net }) => sourceOf(chip, net).source)));
  const ends = [...own].filter((cell) => !inner.has(cell));
  return ends.length === 1 ? ends[0] : undefined;
};

// The slice with the most common gates. Of those that are the same, it is the first one.
function typical(chip, slices) {
  const shapeOf = ({ used }) => [...used].map((cell) => baseOf(chip, cell)).sort().join();
  const [best] = [...Map.groupBy(slices, shapeOf).values()].sort((a, b) => b.length - a.length || a[0].used.size - b[0].used.size);
  return best?.[0];
}

const not = (isOpposite, name) => `${isOpposite ? "not " : ""}${name}`;

// All of the gates that a unit's adder has, by role and bits
function placesOf(chip, target) {
  const all = chip.adders.get(adderKey(target)) ?? [];
  const which = all.find(([, one]) => one.role === CARRY && one.high >= 0 && keyOf(target, one) === target.value)?.[1].which;
  const places = new Map();
  for (const [cell, one] of all) {
    if (one.which !== which || one.high < 0) continue;
    const key = `${one.role} ${one.high} ${one.low}`;
    if (!places.has(key)) places.set(key, []);
    places.get(key).push(cell);
  }
  return { at: (role, high, low = high) => places.get(`${role} ${high} ${low}`) ?? [], roles: new Map(all) };
}

const SAYS = {
  [HALF]: "1 if only one of the two bits is 1",
  [GENERATE]: "Both bits are 1, which makes a carry",
  [PROPAGATE]: "Either bit is 1, which passes a carry on",
  [SUM]: "Flips the half sum if there is a carry in",
};

function carrySlices(chip, target) {
  const { at, roles } = placesOf(chip, target);
  const offset = bitOffset(target);
  const carries = [...roles.values()].filter(({ role, high, low }) => role === CARRY && high >= 0 && at(CARRY, high, low).length);
  const lowest = Math.min(...carries.map(({ low }) => low));
  const setup = (bit) => [HALF, GENERATE, PROPAGATE].flatMap((role) => at(role, bit));
  // bits are the ones that are added, from the lowest, and the carry comes from the bits below those.
  const make = (bits, cells, roots, expected, outputs) => {
    if (roots.some((cell) => cell === undefined)) return null;
    const traced = trace(chip, roots, new Set(cells));
    const known = traced.leaves.map((leaf) => {
      const from = roles.get(leaf.source);
      if (from?.role === CARRY && from.high === bits[0] - 1 && from.low === lowest) return { ...leaf, isCarry: true };
      const users = new Set(leaf.users.map((cell) => roles.get(cell)).filter(({ role }) => role !== CARRY && role !== SUM).map(({ high }) => high));
      return { ...leaf, bit: users.size === 1 && leaf.users.every((cell) => ![CARRY, SUM].includes(roles.get(cell).role)) ? [...users][0] : undefined };
    });
    const numbers = bits.map((bit) => known.filter((leaf) => leaf.bit === bit).sort((a, b) => a.net - b.net));
    const into = known.filter(({ isCarry }) => isCarry);
    if (known.length !== 2 * bits.length + 1 || into.length !== 1 || numbers.some((pair) => pair.length !== 2)) return null;
    const inputs = [...numbers.flat(), into[0]];
    const flips = opposites(traced.solve, inputs.map(({ net }) => net), expected);
    // Registers have names, so they can't be the opposite.
    if (!flips || inputs.some(({ source, isCarry }, i) => !isCarry && flips.inputs[i] && source >= 0 && kindOf(chip, source).register)) return null;
    const names = new Map(inputs.map(({ net, source, isCarry, bit }, i) => {
      // The registers after the carry-save adders are numbered from different bits.
      const isRegister = target.part === "convolvers" && source >= 0 && kindOf(chip, source).register;
      const name = isCarry ? "carry in" : isRegister ? undefined : `${"ab"[i % 2]}[${bit + offset}]`;
      return [net, name && not(flips.inputs[i], name)];
    }));
    const says = new Map([...traced.used].map((cell) => {
      const { role, high, low } = roles.get(cell);
      return [cell, SAYS[role] ?? (low === lowest ? `Carry into bit ${high + 1 + offset}` : `Carry through bits ${low + offset} and ${high + offset} together`)];
    }));
    return { roots, cells: traced.used, used: traced.used, names: onNets(traced.leaves, names), says, after: new Map(roots.map((cell, i) => [cell, [{ name: not(flips.outputs[i], outputs[i]) }]])) };
  };
  const bits = [...new Set(carries.map(({ high }) => high))].sort((a, b) => a - b);
  const ones = bits.map((bit) => {
    const next = at(CARRY, bit, lowest);
    const made = make([bit], [...setup(bit), ...at(SUM, bit), ...next], [lastOf(chip, at(SUM, bit)), lastOf(chip, next)], ([a, b, c]) => [a ^ b ^ c, majority(a, b, c)], [`sum[${bit + offset}]`, "carry out"]);
    return made && { ...made, text: `Bit ${bit + offset}, with the carry into bit ${bit + offset + 1}.` };
  });
  const groups = bits.map((bit) => {
    const next = at(CARRY, bit, lowest);
    const made = make([bit - 1, bit], [...setup(bit - 1), ...setup(bit), ...at(CARRY, bit, bit - 1), ...next], [lastOf(chip, next)], ([a, b, c, d, e]) => [majority(c, d, majority(a, b, e))], ["carry out"]);
    // The group has to be there, or it is only two bits after each other.
    return made && at(CARRY, bit, bit - 1).some((cell) => made.used.has(cell)) ? { ...made, text: `The carry through bits ${bit - 1 + offset} and ${bit + offset} together, which doesn't wait for the carry between them.` } : null;
  });
  return [typical(chip, ones.filter(Boolean)), typical(chip, groups.filter(Boolean))].filter(Boolean);
}

// All of the gates before one, back to the registers
function gatesBefore(chip, root) {
  const found = new Set([root]);
  for (const cell of found) {
    for (const { net, output } of pinsOf(chip, cell)) {
      const { source } = output ? { source: -1 } : sourceOf(chip, net);
      if (source >= 0 && !kindOf(chip, source).register) found.add(source);
    }
  }
  return found;
}

// The bit of the pixel or kernel that a register has. The multipliers in the HLS version take four bits of the kernel.
function factorOf(chip, source, signalOf, { version, value }) {
  if (source < 0 || !kindOf(chip, source).register) return undefined;
  const name = signalOf(chip, source);
  if (version === "rtl") {
    const found = name.match(/multiplicands\[\d\]\[(\d)\]\[(\d)\]$/);
    return found && `${found[1] === "0" ? "pixel" : "kernel"}[${found[2]}]`;
  }
  const bit = Number(name.match(/\[(\d+)\]$/)?.[1] ?? 0);
  if (isKernelCopy(name)) return `kernel[${(bit % 4) + (/^upper/.test(value) ? 4 : 0)}]`;
  return /^band_\d/.test(name) ? `pixel[${bit % 8}]` : undefined;
}

// One bit of a partial product with Booth encoding, with all of the gates for its digit
function partialSlices(chip, target, signalOf) {
  const isHls = target.version === "hls";
  const [picker, number] = isHls ? ["kernel", "pixel"] : ["pixel", "kernel"];
  const which = isHls ? 0 : undefined;
  const start = isHls ? 4 : 0; // the first bit of the digits
  const all = (chip.adders.get(adderKey(target)) ?? []).filter(([, one]) => one.high >= 0 && (which === undefined || one.which === which));
  const roles = new Map(all);
  const cellsOf = (role, high, low) => all.filter(([, one]) => one.role === role && one.high === high && one.low === low).map(([cell]) => cell);
  const slices = [];
  for (const digit of isHls ? [1] : [1, 2, 3]) {
    for (let j = 1; j < 8; j += 1) {
      const own = cellsOf(PARTIAL, 2 * digit + j, digit);
      const root = own.find((cell) => baseOf(chip, cell) === "OAI22" || baseOf(chip, cell) === "AOI22") ?? (isHls ? lastOf(chip, own) : undefined);
      if (root === undefined) continue;
      const traced = trace(chip, [root], isHls ? gatesBefore(chip, root) : new Set([...own, ...cellsOf(PARTIAL, 2 * digit + j - 1, digit), ...cellsOf(PICK, digit, digit)]));
      const names = new Map(traced.leaves.map(({ net, source }) => [net, factorOf(chip, source, signalOf, target)]));
      const wanted = [2 * digit - 1, 2 * digit, 2 * digit + 1].map((bit) => `${picker}[${bit + start}]`).concat(`${number}[${j - 1}]`, `${number}[${j}]`);
      const inputs = wanted.map((name) => [...names.keys()].find((net) => names.get(net) === name));
      if (names.size !== 5 || inputs.includes(undefined)) continue;
      const picks = ([low, middle, high]) => [low ^ middle, (high ^ middle) & (1 - (low ^ middle))];
      const flips = opposites(traced.solve, inputs, ([low, middle, high, below, here]) => {
        const [one, two] = picks([low, middle, high]);
        return [(one & (here ^ high)) | (two & (below ^ high))];
      });
      if (!flips) continue;
      // What each gate for the digit does, from its outputs for each of the eight digits
      const says = new Map();
      const labels = new Map();
      for (const cell of traced.used) {
        if (cell === root) says.set(cell, "Picks this bit for 1×, or the one below it for 2×");
        else if (roles.get(cell)?.role === PARTIAL) says.set(cell, `Flips the bit of the ${number} if the digit is negative`);
        else {
          const outputs = Array.from({ length: 8 }, (_, n) => {
            const bits = [...bitsOf(n, 3), 0, 0];
            const [value] = traced.solve(new Map(inputs.map((net, i) => [net, bits[i] ^ flips.inputs[i]])), [cell]);
            return [value, picks(bits)];
          });
          const which = [0, 1].find((i) => outputs.every(([value, picked]) => value === picked[i]) || outputs.every(([value, picked]) => value !== picked[i]));
          says.set(cell, which === undefined ? `Compares two bits of the ${picker}` : `Whether the digit is ${["1×", "2×"][which]}`);
          if (which !== undefined) labels.set(cell, ["1×", "2×"][which]);
        }
      }
      inputs.forEach((net, i) => { names.set(net, not(flips.inputs[i], names.get(net))); });
      slices.push({ roots: [root], cells: traced.used, used: traced.used, names: onNets(traced.leaves, names), says, labels, after: new Map([[root, [{ name: not(flips.outputs[0], `partial ${digit + 1}[${2 * digit + j}]`) }]]]), text: `Bit ${2 * digit + j} of partial product ${digit + 1}, with its digit.` });
    }
  }
  const one = typical(chip, slices);
  return one ? [one] : [];
}

// A slice whose inputs all have names. nameOf(leaf) has one of the inputs, and expected(their values)
// has the outputs. It is null if something else comes in, or if the outputs are wrong.
function checked(chip, { roots, cells, nameOf, inputs, expected, outputs, says, text }) {
  if (!roots.length || roots.includes(undefined)) return null;
  const traced = trace(chip, roots, new Set(cells));
  const names = new Map(traced.leaves.map((leaf) => [leaf.net, nameOf(leaf)]));
  if (names.size !== inputs.length || inputs.some((name) => ![...names.values()].includes(name))) return null;
  const leaves = inputs.map((name) => traced.leaves.find(({ net }) => names.get(net) === name));
  const flips = opposites(traced.solve, leaves.map(({ net }) => net), expected);
  if (!flips || leaves.some(({ source }, i) => flips.inputs[i] && source >= 0 && kindOf(chip, source).register)) return null;
  leaves.forEach(({ net }, i) => { names.set(net, not(flips.inputs[i], inputs[i])); });
  // A carry out that also goes to another gate here has a c in its gate, since it is not at the end.
  const inner = new Set([...traced.used].flatMap((cell) => pinsOf(chip, cell).filter(({ output }) => !output).map(({ net }) => sourceOf(chip, net).source)));
  const labels = new Map(roots.flatMap((cell, i) => (inner.has(cell) && outputs[i] === "carry out" ? [[cell, "c"]] : [])));
  return { roots, labels, cells: traced.used, used: traced.used, names: onNets(traced.leaves, names), says: new Map([...traced.used].map((cell) => [cell, says(cell)]).filter(([, words]) => words)), after: new Map(roots.map((cell, i) => [cell, [{ name: not(flips.outputs[i], outputs[i]) }]])), text };
}

const bitIn = (chip, signalOf, source, pattern) => {
  const found = source >= 0 && kindOf(chip, source).register && signalOf(chip, source).match(pattern);
  return found ? Number(found[1]) : undefined;
};

// Two bits of a number that a carry is added to, so that the carry goes through both. The names of the
// bits before and after are different.
function chainSlices(chip, target, { from, to, offset, registers }, signalOf) {
  const { at, roles } = placesOf(chip, target);
  const slices = Array.from({ length: 18 }, (_, i) => i + 1).map((bit) => {
    const next = at(CARRY, bit + 1, 0);
    return checked(chip, {
      roots: [bit, bit + 1].map((one) => lastOf(chip, at(SUM, one))).concat(lastOf(chip, next)),
      cells: [...at(SUM, bit), ...at(SUM, bit + 1), ...next],
      nameOf: ({ source }) => {
        const role = roles.get(source);
        if (role?.role === CARRY && role.high === bit - 1 && role.low === 0) return "carry in";
        const found = registers.map(([pattern, start]) => [bitIn(chip, signalOf, source, pattern), start]).find(([one]) => one !== undefined);
        return found && `${from}[${found[0] + found[1]}]`;
      },
      inputs: [`${from}[${bit + offset.from}]`, `${from}[${bit + 1 + offset.from}]`, "carry in"],
      expected: ([a, b, c]) => [a ^ c, b ^ (a & c), a & b & c],
      outputs: [`${to}[${bit + offset.to}]`, `${to}[${bit + 1 + offset.to}]`, "carry out"],
      says: (cell) => (roles.get(cell).role === CARRY ? "Passes the carry on if both bits are 1" : "Flips the bit if there is a carry into it"),
      text: `Bits ${bit + offset.to} and ${bit + 1 + offset.to}, with the carry through both.`,
    });
  });
  const one = typical(chip, slices.filter(Boolean));
  return one ? [one] : [];
}

const UPPER = [[HLS.average.upper, 11]];
const HELD = [[HLS.average.held, 2], [HLS.average.top, 11]];

// The carry that rounds a negative average, and the first bit that it goes into
function roundingSlices(chip, target, signalOf) {
  const { at, roles } = placesOf(chip, target);
  const [sum, carry] = [lastOf(chip, at(SUM, 0)), lastOf(chip, at(CARRY, 0))];
  const own = [...roles].filter(([cell, { role, which }]) => role === OTHER && which === 4 && !kindOf(chip, cell).register).map(([cell]) => cell);
  const one = checked(chip, {
    roots: [sum, carry],
    cells: [...at(SUM, 0), ...at(CARRY, 0), ...own],
    nameOf: ({ source }) => {
      const name = source >= 0 && kindOf(chip, source).register ? signalOf(chip, source) : "";
      const low = HLS.average.lowest.indexOf(name);
      if (low >= 0) return `sum[${low}]`;
      if (name.match(HLS.average.held)?.[1] === "0") return "sum[2]";
      return name.match(HLS.average.top)?.[1] === "10" ? "negative" : undefined;
    },
    inputs: ["sum[0]", "sum[1]", "sum[2]", "negative"],
    expected: ([a, b, c, sign]) => [c ^ (sign & (a | b)), c & sign & (a | b)],
    outputs: ["average[0]", "carry out"],
    says: (cell) => (own.includes(cell) ? "Whether a negative sum has to be rounded" : roles.get(cell).role === CARRY ? "Carry into bit 1 of the average" : "Adds 1 to the lowest bit"),
    text: "Adds 1 to round a negative sum.",
  });
  return one ? [one] : [];
}

// One bit of the four results, which goes through two rows of adders
function saveSlices(chip, target, signalOf) {
  const all = (chip.adders.get(adderKey(target)) ?? []).filter(([, { role, which }]) => role === FULL && which === 0);
  const roles = new Map(all);
  const slices = [];
  for (let bit = 1; bit < 20; bit += 1) {
    const cells = all.filter(([, { high }]) => high === bit).map(([cell]) => cell);
    const inside = new Set(cells);
    const leaves = (cell) => pinsOf(chip, cell).some(({ net, output }) => output && sinksOf(chip, net).some((sink) => (isPlain(chip, sink.cell) ? leaves(sink.cell) : !inside.has(sink.cell))));
    const ends = cells.filter((cell) => !isPlain(chip, cell) && leaves(cell));
    if (ends.length !== 3) continue;
    const first = ends.find((cell) => roles.get(cell).low === 1);
    const rest = ends.filter((cell) => cell !== first);
    if (first === undefined || rest.length !== 2) continue;
    const inputs = [0, 1, 2, 3].map((lane) => `R${lane + 1}[${bit}]`).concat("carry in");
    for (const roots of [[...rest, first], [rest[1], rest[0], first]]) {
      const one = checked(chip, {
        roots,
        cells,
        nameOf: ({ source }) => {
          const found = roles.get(source);
          if (found?.low === 1 && found.high === bit - 1) return "carry in";
          return source >= 0 && kindOf(chip, source).register && signalOf(chip, source).endsWith(`[${bit}]`) ? `R${groupOf(chip, source).lane + 1}[${bit}]` : undefined;
        },
        inputs,
        expected: ([a, b, c, d, into]) => {
          const sum = a ^ b ^ c;
          return [sum ^ d ^ into, majority(sum, d, into), majority(a, b, c)];
        },
        outputs: [`sum[${bit}]`, `carry[${bit + 1}]`, "carry out"],
        says: (cell) => (roles.get(cell).low === 1 ? "First row, which adds three of the results" : "Second row, which adds the last result and a carry"),
        text: `Bit ${bit} of the four results.`,
      });
      if (one) slices.push(one);
    }
  }
  const one = typical(chip, slices);
  return one ? [one] : [];
}

// The four partial products in one column of a lower half, which has no negative ones
function bitPartialSlices(chip, target, signalOf) {
  const all = (chip.adders.get(adderKey(target)) ?? []).filter(([, one]) => one.role === PARTIAL && one.which === 1);
  for (const bit of [6, 5, 4, 3]) {
    const roots = [0, 1, 2, 3].map((row) => lastOf(chip, all.filter(([, one]) => one.high === bit && one.low === row).map(([cell]) => cell)));
    const rows = [0, 1, 2, 3];
    const one = checked(chip, {
      roots,
      cells: roots,
      nameOf: ({ source }) => factorOf(chip, source, signalOf, target),
      inputs: rows.flatMap((row) => [`kernel[${row}]`, `pixel[${bit - row}]`]),
      expected: (bits) => rows.map((row) => bits[2 * row] & bits[2 * row + 1]),
      outputs: rows.map((row) => `partial ${row + 1}[${bit}]`),
      says: () => "1 if both bits are 1",
      text: `Bit ${bit} of the four partial products.`,
    });
    if (one) return [one];
  }
  return [];
}

// One column of the full adders in the RTL version, which each take three bits and make a sum and a carry
function columnSlices(chip, target, which, signalOf) {
  const all = chip.adders.get(adderKey(target)) ?? [];
  const roles = new Map(all);
  const rows = all.filter(([, one]) => one.role === FULL && one.which === which && one.high >= 0);
  const slices = [];
  for (const [bit, group] of Map.groupBy(rows, ([, { high }]) => high)) {
    const cells = new Set(group.map(([cell]) => cell).filter((cell) => baseOf(chip, cell) === "FA"));
    if (cells.size < 2) continue;
    const isInner = (cell) => pinsOf(chip, cell).some(({ net, output }) => output && sinksOf(chip, net).some((sink) => cells.has(sink.cell)));
    const ends = [...cells].filter((cell) => !isInner(cell));
    if (ends.length !== 1) continue;
    const roots = [...ends, ...[...cells].filter(isInner)];
    const traced = trace(chip, roots, cells);
    const nameOf = ({ source }) => {
      const role = roles.get(source);
      if ([FULL, HALF].includes(role?.role) && role.high === bit - 1) return "carry in";
      if (role?.role === PARTIAL) return `partial ${role.low + 1}[${bit}]`;
      if (source < 0 || !kindOf(chip, source).register) return undefined;
      const name = signalOf(chip, source);
      const product = name.match(RTL.convolver.product);
      return product ? `product ${Number(product[1]) + 1}[${product[2]}]` : name.endsWith(RTL.convolver.total(bit)) ? `total[${bit}]` : undefined;
    };
    const names = new Map(traced.leaves.map((leaf) => [leaf.net, nameOf(leaf)]));
    if ([...names.values()].includes(undefined) || new Set([...names.values()].filter((name) => name !== "carry in")).size < 4) continue;
    // The outputs have to add up to the same number as the inputs.
    const nets = [...names.keys()];
    const wanted = [[roots[0], "S"], ...roots.map((cell) => [cell, "CO"])];
    const isRight = Array.from({ length: 1 << nets.length }, (_, n) => bitsOf(n, nets.length)).every((bits) => {
      const [sum, ...carries] = traced.solve(new Map(nets.map((net, i) => [net, bits[i]])), wanted);
      const add = (some) => some.reduce((x, y) => x + y, 0);
      return add(bits) === sum + 2 * add(carries);
    });
    if (!isRight) continue;
    const after = new Map(roots.map((cell, i) => [cell, i ? [{ name: "carry out" }] : [{ name: `sum[${bit}]` }, { name: `carry[${bit + 1}]` }]]));
    slices.push({ roots, cells, used: cells, names: onNets(traced.leaves, names), says: new Map(roots.map((cell) => [cell, "Adds three bits, and makes a sum and a carry"])), after, text: `Bit ${bit} of each number.` });
  }
  const most = Math.max(...slices.map(({ used }) => used.size));
  const one = typical(chip, slices.filter(({ used }) => used.size === most));
  return one ? [one] : [];
}

// Both rows of adders in an RTL pooling unit, which are separate gates
function poolRowSlices(chip, target, signalOf) {
  const roles = new Map(chip.adders.get(adderKey(target)) ?? []);
  return [1, 2].flatMap((row) => poolRow(chip, target, signalOf, roles, row));
}

function poolRow(chip, target, signalOf, roles, row) {
  const all = [...roles].filter(([, one]) => one.role === FULL && one.low === row);
  const first = target.block === "pool-2" ? 5 : 1;
  const slices = [];
  for (let bit = 1; bit < 20; bit += 1) {
    const cells = all.filter(([, { high }]) => high === bit).map(([cell]) => cell);
    const inside = new Set(cells);
    const roots = cells.filter((cell) => pinsOf(chip, cell).every(({ net, output }) => !output || sinksOf(chip, net).every((sink) => !inside.has(sink.cell))));
    if (roots.length !== 2) continue;
    const nameOf = ({ source }) => {
      const role = roles.get(source);
      if (row === 2 && role?.role === FULL && role.low === 1) return role.high === bit ? `first sum[${bit}]` : role.high === bit - 1 ? `first carry[${bit}]` : undefined;
      const lane = bitIn(chip, signalOf, source, new RegExp(`in_data_r\\[(\\d)\\]\\[${bit}\\]$`));
      return lane === undefined ? undefined : `result ${lane + first}[${bit}]`;
    };
    const inputs = [...new Set(trace(chip, roots, inside).leaves.map(nameOf))].sort();
    if (inputs.length !== 3 || inputs.includes(undefined)) continue;
    for (const order of [roots, roots.toReversed()]) {
      const one = checked(chip, {
        roots: order,
        cells,
        nameOf,
        inputs,
        expected: ([a, b, c]) => [a ^ b ^ c, majority(a, b, c)],
        outputs: [`sum[${bit}]`, `carry[${bit + 1}]`],
        says: () => "Part of a full adder",
        text: row === 1 ? `Bit ${bit} of the first row, which adds three of the results.` : `Bit ${bit} of the second row, which adds the last result to the sum and carry of the first.`,
      });
      if (one) slices.push(one);
    }
  }
  const one = typical(chip, slices);
  return one ? [one] : [];
}

// One bit of the carry tree in an RTL pooling unit, and the carry through two of them. Synthesis combined the
// tree with the clamp, so this finds the gates from the sums instead of from their roles.
function poolTreeSlices(chip, target) {
  const all = chip.adders.get(adderKey(target)) ?? [];
  const before = (cell) => pinsOf(chip, cell).filter(({ output }) => !output).map(({ net }) => sourceOf(chip, net).source);
  const setups = new Map(); // from each bit: { sum, gates, pair, carry }
  for (const [sum, { role, high }] of all) {
    if (role !== SUM || !/^XN?OR/.test(baseOf(chip, sum))) continue;
    const inputs = before(sum);
    for (const half of inputs) {
      if (half < 0 || kindOf(chip, half).register) continue;
      const gates = before(half);
      if (gates.length !== 2 || gates.some((cell) => cell < 0 || kindOf(chip, cell).register)) continue;
      const pair = [...new Set(gates.flatMap(before))];
      const carry = inputs.find((cell) => cell !== half);
      if (pair.length === 2 && !gates.includes(carry)) setups.set(high, { sum, gates: [half, ...gates], pair, carry });
    }
  }
  const carriesOf = (bit) => all.filter(([, one]) => one.role === CARRY && one.high === bit).map(([cell]) => cell);
  const [ones, groups] = [[], []];
  for (const [bit, { sum, gates, pair, carry }] of setups) {
    const nameOf = ({ source }) => (source === carry ? "carry in" : pair.includes(source) ? `${"ab"[pair.indexOf(source)]}[${bit}]` : undefined);
    const says = (cell) => (cell === sum ? SAYS[SUM] : gates.includes(cell) ? "Compares the two bits" : `Carry into bit ${bit + 1}`);
    for (const next of carriesOf(bit)) {
      ones.push(checked(chip, { roots: [sum, next], cells: [sum, next, ...gates], nameOf, inputs: [`a[${bit}]`, `b[${bit}]`, "carry in"], expected: ([a, b, c]) => [a ^ b ^ c, majority(a, b, c)], outputs: [`sum[${bit}]`, "carry out"], says, text: `Bit ${bit}, with the carry into bit ${bit + 1}.` }));
    }
    const low = setups.get(bit - 1);
    if (!low) continue;
    groups.push(checked(chip, {
      roots: [lastOf(chip, carriesOf(bit))],
      cells: [...carriesOf(bit), ...gates, ...low.gates],
      nameOf: ({ source }) => (source === low.carry ? "carry in" : low.pair.includes(source) ? `${"ab"[low.pair.indexOf(source)]}[${bit - 1}]` : pair.includes(source) ? `${"ab"[pair.indexOf(source)]}[${bit}]` : undefined),
      inputs: [`a[${bit - 1}]`, `b[${bit - 1}]`, `a[${bit}]`, `b[${bit}]`, "carry in"],
      expected: ([a, b, c, d, e]) => [majority(c, d, majority(a, b, e))],
      outputs: ["carry out"],
      says: (cell) => ([...gates, ...low.gates].includes(cell) ? "Compares the two bits" : `Part of the carry into bit ${bit + 1}`),
      text: `The carry through bits ${bit - 1} and ${bit} together, which doesn't wait for the carry between them.`,
    }));
  }
  return [typical(chip, ones.filter(Boolean)), typical(chip, groups.filter(Boolean))].filter(Boolean);
}

// What the signals that control a register do, by trying all of its inputs. dataName(leaf) has the name of
// data, or nothing for a signal without a name.
export function controlNames(chip, register, cells, dataName) {
  const input = pinsOf(chip, register).find(({ name }) => name === "D");
  if (!input) return new Map();
  const { source: root, inverted } = sourceOf(chip, input.net);
  if (root < 0 || root === register || !cells.has(root)) return new Map();
  const traced = trace(chip, [root], new Set([...cells].filter((cell) => cell !== register)));
  const { leaves } = traced;
  if (leaves.length > 10) return new Map();
  const names = leaves.map((leaf) => (leaf.source === register ? "old value" : dataName(leaf)));
  const own = names.indexOf("old value");
  const rows = Array.from({ length: 1 << leaves.length }, (_, n) => {
    const bits = bitsOf(n, leaves.length);
    return [bits, traced.solve(new Map(leaves.map(({ net }, i) => [net, bits[i]])))[0] ^ (inverted ? 1 : 0)];
  });
  const isUsed = (data, control, level) => rows.some(([bits, out], n) => bits[control] === level && out !== rows[n ^ (1 << data)][1]);
  const roles = new Map();
  leaves.forEach(({ net }, i) => {
    if (names[i]) return;
    const when = (level) => rows.filter(([bits]) => bits[i] === level);
    const roleAt = (level) => {
      if (own >= 0 && when(level).every(([bits, out]) => out === bits[own])) return ["enable", "hold"][level];
      const set = [0, 1].find((value) => when(level).every(([, out]) => out === value));
      return set === undefined ? undefined : `${level ? "" : "not "}${["clear", "set"][set]}`;
    };
    // A signal that picks between data has the name of what is only used when it is on.
    const picked = names.map((name, data) => [name, data]).filter(([name, data]) => name && isUsed(data, i, 1) && !isUsed(data, i, 0));
    const taken = picked.length === 1 ? (picked[0][1] === own ? "hold" : `use ${picked[0][0].replace(/\[\d+\]$/, "")}`) : undefined;
    roles.set(net, roleAt(1) ?? roleAt(0) ?? taken ?? "select");
  });
  return onNets(leaves.filter(({ net }) => roles.has(net)), roles);
}

// What a total in the RTL version changes to
function totalSlices(chip, target, signalOf) {
  const all = chip.adders.get(adderKey(target)) ?? [];
  const roles = new Map(all);
  const slices = [];
  for (let bit = 1; bit < 19; bit += 1) {
    const root = lastOf(chip, all.filter(([, one]) => one.role === HOLD && one.high === bit).map(([cell]) => cell));
    if (root === undefined || baseOf(chip, root) !== "AOI222") continue;
    const pins = Object.fromEntries(pinsOf(chip, root).filter(({ output }) => !output).map((pin) => [pin.name, sourceOf(chip, pin.net)]));
    const data = ({ source }) => {
      const role = roles.get(source);
      if (role?.role === SUM && role.high === bit) return ["sum of 4", "new total"][role.which];
      return source >= 0 && kindOf(chip, source).register && signalOf(chip, source).endsWith(RTL.convolver.total(bit)) ? "total" : undefined;
    };
    // Each pair of pins has a bit, and whether to use it.
    const kinds = new Map();
    for (const letter of "ABC") {
      const pair = [pins[`${letter}1`], pins[`${letter}2`]];
      const from = pair.find(data);
      const pick = pair.find((pin) => pin !== from);
      if (!from) break;
      kinds.set(from.net, `${data(from)}[${bit}]`);
      kinds.set(pick.net, { "sum of 4": "first row", "new total": "next rows", total: "hold" }[data(from)]);
    }
    if (kinds.size !== 6) continue;
    const names = ["sum of 4", "new total", "total"].map((name) => `${name}[${bit}]`);
    const last = all.find(([cell, one]) => one.role === HOLD && one.high === bit && baseOf(chip, cell) === "INV")?.[0] ?? root;
    const one = checked(chip, {
      roots: [last],
      cells: [root, last],
      nameOf: ({ net }) => kinds.get(net),
      inputs: [...names, "first row", "next rows", "hold"],
      expected: ([a, b, c, first, next, hold]) => [(a & first) | (b & next) | (c & hold)],
      outputs: [`total[${bit}]`],
      says: (cell) => (cell === root ? "Picks one of the three bits" : "Inverter"),
      text: "The first row of the kernel starts a new total, and the other three add to it.",
    });
    if (one) slices.push(one);
  }
  const one = typical(chip, slices);
  return one ? [one] : [];
}

const isPixelBit = (name, bit) => name.match(RTL.pool.pixelBit)?.[1] === String(bit);

// One bit of a pixel in the RTL version, which is 0 for −128 and 1 for 127
function clampSlices(chip, target, signalOf) {
  const roles = new Map(chip.adders.get(adderKey(target)) ?? []);
  const slices = [];
  const before = (cell) => pinsOf(chip, cell).filter(({ output }) => !output).map(({ net }) => sourceOf(chip, net));
  const pixel = (bit) => ({ source }) => source >= 0 && kindOf(chip, source).register && isPixelBit(signalOf(chip, source), bit);
  for (let bit = 0; bit < 7; bit += 1) {
    const register = Array.from(sinkRegisters(chip, roles, bit, signalOf))[0];
    if (register === undefined) continue;
    const root = sourceOf(chip, pinsOf(chip, register).find(({ name }) => name === "D").net).source;
    if (root < 0 || baseOf(chip, root) !== "NAND3") continue;
    // Two of its inputs pick a quarter, and the other one is for the clamp and the old value.
    const parts = before(root).map(({ source }) => source);
    const last = parts.find((cell) => before(cell).some(({ source }) => source >= 0 && !kindOf(chip, source).register && before(source).some(pixel(bit))));
    const picks = parts.filter((cell) => cell !== last);
    if (last === undefined || picks.length !== 2) continue;
    const old = before(last).find(({ source }) => before(source).some(pixel(bit))).source;
    const plain = picks.find((cell) => before(cell).some(({ source }) => roles.get(source)?.role === SUM && roles.get(source).high === bit + 2));
    if (plain === undefined) continue;
    const isShared = ({ source }) => !/^XN?OR/.test(baseOf(chip, source));
    const kinds = new Map();
    for (const cell of picks) {
      for (const one of before(cell)) kinds.set(one.net, isShared(one) ? (cell === plain ? "positive" : "negative") : cell === plain ? `sum[${bit + 2}]` : `rounded[${bit + 2}]`);
    }
    for (const one of before(last)) if (one.source !== old) kinds.set(one.net, "over 127");
    for (const one of before(old)) kinds.set(one.net, pixel(bit)(one) ? `pixel[${bit}]` : "valid");
    const one = checked(chip, {
      roots: [root],
      cells: [root, ...picks, last, old],
      nameOf: ({ net }) => kinds.get(net),
      inputs: [`sum[${bit + 2}]`, `rounded[${bit + 2}]`, `pixel[${bit}]`, "valid", "positive", "negative", "over 127"],
      expected: ([sum, rounded, own, valid, positive, negative, over]) => [(sum & positive) | (rounded & negative) | over | (own & (1 - valid))],
      outputs: [`pixel[${bit}]`],
      says: (cell) => (cell === old ? "Keeps the old pixel if there isn't a new one" : cell === plain ? "Takes a quarter of a positive sum" : picks.includes(cell) ? "Takes the rounded quarter of a negative sum" : cell === last ? "Sets the bit if the average is over 127" : "Combines the bits, of which only one can be 1"),
      text: "Every bit but the sign is 1 if the average is over 127, and 0 if it is under −128.",
    });
    if (one) slices.push(one);
  }
  const one = typical(chip, slices);
  return one ? [one] : [];
}

// The registers of the pixel that these gates go to
function* sinkRegisters(chip, roles, bit, signalOf) {
  for (const cell of roles.keys()) {
    for (const { net, output } of pinsOf(chip, cell)) {
      if (!output) continue;
      for (const sink of sinksOf(chip, net)) if (kindOf(chip, sink.cell).register && isPixelBit(signalOf(chip, sink.cell), bit)) yield sink.cell;
    }
  }
}

// One bit of the clamp in the HLS version
function clippingSlices(chip, cells, signalOf) {
  const isNamed = ({ source }, pattern) => source >= 0 && kindOf(chip, source).register && pattern.test(signalOf(chip, source));
  const before = (cell) => pinsOf(chip, cell).filter(({ output }) => !output).map((pin) => ({ ...sourceOf(chip, pin.net), name: pin.name }));
  const slices = cells.filter((cell) => baseOf(chip, cell) === "NAND2").map((root) => {
    const inside = before(root).find(({ source }) => source >= 0 && baseOf(chip, source) === "AOI22")?.source;
    if (inside === undefined) return null;
    const pins = before(inside);
    const average = pins.find((one) => isNamed(one, HLS.clipping.average));
    if (!average) return null;
    const bit = signalOf(chip, average.source).match(/\[(\d)\]$/)[1];
    const kinds = new Map(before(root).filter(({ source }) => source !== inside).map(({ net }) => [net, "over 127"]));
    for (const one of pins) kinds.set(one.net, one === average ? `average[${bit}]` : isNamed(one, HLS.clipping.pixelBit) ? `pixel[${bit}]` : isNamed(one, HLS.clipping.valid) ? "valid" : "in range");
    return checked(chip, {
      roots: [root],
      cells: [root, inside],
      nameOf: ({ net }) => kinds.get(net),
      inputs: [`average[${bit}]`, `pixel[${bit}]`, "valid", "in range", "over 127"],
      expected: ([average, own, valid, inRange, over]) => [over | (average & inRange) | (own & (1 - valid))],
      outputs: [`pixel[${bit}]`],
      says: (cell) => (cell === root ? "Sets the bit if the average is over 127" : "Takes the average, or keeps the old pixel if there isn't a new one"),
      text: "Every bit but the sign is 1 if the average is over 127, and 0 if it is under −128.",
    });
  });
  const one = typical(chip, slices.filter(Boolean));
  return one ? [one] : [];
}

// A leaky ReLU: the choice for one bit, and the carry that rounds
function reluSlices(chip, target, signalOf) {
  const number = target.version === "rtl" ? "total" : "sum";
  const all = chip.adders.get(adderKey(target)) ?? [];
  const roles = new Map(all);
  const at = (role, high, low = high) => all.filter(([, one]) => one.role === role && one.high === high && one.low === low).map(([cell]) => cell);
  const shared = all.filter(([, one]) => one.role === HOLD && one.high < 0).map(([cell]) => cell);
  const nameOf = (carry) => ({ source }) => {
    const role = roles.get(source);
    if (role?.role === CARRY && role.high === carry && role.low === 0) return "carry in";
    const bit = bitIn(chip, signalOf, source, target.version === "rtl" ? RTL.convolver.totalBit : HLS.relu.total);
    if (bit !== undefined) return bit === 19 ? "negative" : `${number}[${bit}]`;
    const name = source >= 0 && kindOf(chip, source).register ? signalOf(chip, source) : "";
    if (name === HLS.relu.valid) return "valid";
    return name && HLS.relu.edges.includes(name) ? "past edge" : undefined;
  };
  const choices = [];
  for (let bit = 1; bit < 17; bit += 1) {
    for (const extra of [[], ["valid"], ["valid", "past edge"]]) {
      const one = checked(chip, {
        roots: [lastOf(chip, at(HOLD, bit))],
        cells: [...at(HOLD, bit), ...at(SUM, bit), ...at(HALF, bit), ...shared],
        nameOf: nameOf(bit - 1),
        inputs: [`${number}[${bit}]`, `${number}[${bit + 2}]`, "carry in", "negative", ...extra],
        expected: ([own, above, carry, sign, valid = 1, edge = 0]) => [edge ? 0 : sign & valid ? above ^ carry : own],
        outputs: [`result[${bit}]`],
        says: (cell) => {
          const { role, high } = roles.get(cell);
          if (role !== HOLD) return "Adds the carry to the bit from two places up";
          return high < 0 ? `Whether to use the ${number} or a quarter of it` : `Picks bit ${bit}, or bit ${bit + 2} if it is negative`;
        },
        text: `A negative ${number} is divided by four, so bit ${bit} comes from bit ${bit + 2} with the carry from rounding.`,
      });
      if (one) choices.push(one);
    }
  }
  const round = checked(chip, {
    roots: [lastOf(chip, at(CARRY, 0))],
    cells: [...at(CARRY, 0), ...at(HOLD, 0)],
    nameOf: nameOf(-1),
    inputs: [0, 1, 2].map((bit) => `${number}[${bit}]`),
    expected: ([a, b, c]) => [c & (a | b)],
    outputs: ["carry out"],
    says: (cell) => (roles.get(cell).role === CARRY ? "Carry into bit 1 of the quarter" : "Whether a dropped bit is 1"),
    text: "Rounding adds 1 if a dropped bit is 1.",
  });
  // These are two units in the RTL version.
  const slices = target.version === "hls" ? [typical(chip, choices), round] : [/^round /.test(target.value) ? round : typical(chip, choices)];
  return slices.filter(Boolean);
}

// The slices for a unit: [{ roots, cells, names, says, labels, after, text }]
export function slicesOf(chip, target, signalOf, cells = []) {
  const { version, part, stage, block, value } = target;
  if (value === undefined || target.node !== undefined) return [];
  if (version === "hls" && block === "clipping" && value === "clip") return clippingSlices(chip, cells, signalOf);
  if (part === "ReLU and pool") {
    if (/^(choose|round) /.test(value)) return reluSlices(chip, target, signalOf);
    if (/^pool-/.test(block)) return value === "add" ? poolRowSlices(chip, target, signalOf) : value === "clamp" ? clampSlices(chip, target, signalOf) : value === "sum" ? poolTreeSlices(chip, target) : [];
    if (version !== "hls" || block !== "average") return [];
    if (value === "csa") return saveSlices(chip, target, signalOf);
    if (value === "low" || value === "high") return carrySlices(chip, target);
    if (value === "carry") return chainSlices(chip, target, { from: "upper", to: "sum", offset: { from: 11, to: 11 }, registers: UPPER }, signalOf);
    if (value === "divide") return [...roundingSlices(chip, target, signalOf), ...chainSlices(chip, target, { from: "sum", to: "average", offset: { from: 2, to: 0 }, registers: HELD }, signalOf)];
    return [];
  }
  if (part !== "convolvers") return [];
  if (version === "hls" && stage === "multiplier") {
    const partials = /^upper /.test(value) ? partialSlices(chip, target, signalOf) : /^lower /.test(value) ? bitPartialSlices(chip, target, signalOf) : [];
    return partials.length ? [...partials, ...carrySlices(chip, target).slice(0, 1)] : [];
  }
  if (/^add /.test(value)) return columnSlices(chip, target, value === "add 1 adder" ? 1 : 0, signalOf);
  if (value === "choose adder") return totalSlices(chip, target, signalOf);
  if (/^partials /.test(value)) return partialSlices(chip, target, signalOf);
  const isCarry = version === "hls" ? /^carry /.test(value) : /^carry /.test(value) || (stage === "multiplier" && /^sum /.test(value));
  return isCarry ? carrySlices(chip, target) : [];
}
