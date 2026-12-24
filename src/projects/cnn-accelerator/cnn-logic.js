// Draws gates with the usual symbols, from the netlist. Inputs are on the left. Inverters are only
// bubbles, and buffers aren't shown.
import { el, svg } from "/js/dom.js";
import { driverOf, isClock, kindOf, pinsOf, sinksOf } from "./cnn-gates.js";

const ROW = 14; // for each input
const BODY = 24; // width of a gate
const TRACK = 5; // between wires that go up or down beside each other
const LETTER = 6; // width of one, about
const QN = 8; // how far that output is below the middle of a register
const [MOST, WIDEST] = [16, 350]; // gates in a drawing, and how wide it can be

export const baseOf = (chip, cell) => kindOf(chip, cell).name.split("_")[0];
export const isPlain = (chip, cell) => /^(INV|BUF|CLKBUF)$/.test(baseOf(chip, cell));
const inputsOf = (chip, cell) => pinsOf(chip, cell).filter(({ name, output }) => !output && !isClock(name));
const outputsOf = (chip, cell) => pinsOf(chip, cell).filter(({ output }) => output);

// A cell and the gates that only lead to it, closest first
export function ownGates(chip, root, most = MOST, deepest = Infinity) {
  const own = new Set([root]);
  let count = 0;
  let edge = [root];
  for (let depth = 0; edge.length && depth < deepest; depth += 1) {
    const next = new Set();
    for (const cell of edge) {
      for (const { net } of inputsOf(chip, cell)) {
        const source = driverOf(chip, net);
        if (source >= 0 && !own.has(source) && !kindOf(chip, source).register) next.add(source);
      }
    }
    edge = [];
    for (const cell of next) {
      const isOwn = outputsOf(chip, cell).every(({ net }) => chip.port[net] < 0 && !chip.ram.has(net) && sinksOf(chip, net).every((sink) => own.has(sink.cell)));
      if (!isOwn) continue;
      if (!isPlain(chip, cell)) count += 1;
      if (count > most) return own;
      own.add(cell);
      edge.push(cell);
    }
  }
  return own;
}

// What drives a net, past inverters and buffers: { net, nets, source, pin, inverted, through: those cells }
export function sourceOf(chip, net) {
  const through = [];
  const nets = [net];
  let inverted = false;
  for (;;) {
    const source = driverOf(chip, net);
    if (source < 0 || !isPlain(chip, source)) {
      const pin = source < 0 ? "" : outputsOf(chip, source).find((one) => one.net === net).name;
      if (pin === "QN") inverted = !inverted;
      return { net, nets, source, pin, inverted, through };
    }
    if (baseOf(chip, source) === "INV") inverted = !inverted;
    through.push(source);
    net = inputsOf(chip, source)[0].net;
    nets.push(net);
  }
}

// The gates in some cells as a graph from their ends: { op, isInverted, cell, inputs: [{ ...source, gate }] }
function graphOf(chip, roots, cells) {
  const gates = new Map();
  const input = ({ name, net }) => {
    const found = sourceOf(chip, net);
    const isHere = found.source >= 0 && cells.has(found.source) && !kindOf(chip, found.source).register && !baseOf(chip, found.source).startsWith("LOGIC");
    return { ...found, name, gate: isHere ? gateOf(found.source, found.pin) : null };
  };
  const gateOf = (cell, pin) => {
    const key = `${cell} ${pin}`;
    if (gates.has(key)) return gates.get(key);
    const base = baseOf(chip, cell);
    const gate = { cell, depth: -1, isInverted: false, inputs: [] };
    gates.set(key, gate);
    const pins = inputsOf(chip, cell);
    const [, type, sizes] = base.match(/^([A-Z]+)(\d*)$/);
    if (type === "AOI" || type === "OAI") {
      // Pins with the same letter are combined first.
      const sets = Object.values(Object.groupBy(pins, ({ name }) => name[0]));
      Object.assign(gate, { op: type === "AOI" ? "OR" : "AND", isInverted: true });
      gate.inputs = sets.map((set) => (set.length === 1 ? input(set[0]) : {
        net: -1, source: cell, inverted: false, through: [], gate: { op: type === "AOI" ? "AND" : "OR", cell, depth: -1, isInverted: false, inputs: set.map(input) },
      }));
      return gate;
    }
    const isAdder = type === "FA" || type === "HA";
    gate.op = kindOf(chip, cell).register ? "FLOP" : isAdder ? (pin === "S" ? "SUM" : "CARRY") : isPlain(chip, cell) ? "PLAIN" : sizes && type.replace(/^X?N(?=AND|OR)/, (n) => (n === "XN" ? "X" : ""));
    gate.isInverted = ["NAND", "NOR", "XNOR", "INV"].includes(type);
    gate.inputs = pins.map(input);
    return gate;
  };
  const graph = roots.map((cell) => gateOf(cell, outputsOf(chip, cell)[0]?.name));
  // An adder is one box with both of its outputs, unless something else here uses its sum.
  for (const gate of graph) if (["SUM", "CARRY"].includes(gate.op) && !(gate.op === "CARRY" && gates.has(`${gate.cell} S`))) gate.op = baseOf(chip, gate.cell);
  return graph;
}

// How many pins a gate goes to, past buffers
export function usesOf(chip, cell) {
  return outputsOf(chip, cell).reduce((sum, { net }) => sum + sinksOf(chip, net).reduce((n, sink) => n + (isPlain(chip, sink.cell) ? usesOf(chip, sink.cell) : 1), 0), 0);
}

// The ends of a group of cells: its registers, and gates that don't go to others in it
export function endsOf(chip, cells) {
  const ends = new Set();
  for (const cell of cells) {
    const isEnd = kindOf(chip, cell).register || outputsOf(chip, cell).every(({ net }) => sinksOf(chip, net).every((sink) => !cells.has(sink.cell)));
    if (!isEnd) continue;
    // An inverter or buffer at the end stands for what drives it.
    const from = isPlain(chip, cell) ? sourceOf(chip, inputsOf(chip, cell)[0].net).source : cell;
    if (cells.has(from)) ends.add(from);
  }
  const roots = [...ends].filter((cell) => kindOf(chip, cell).register || !outputsOf(chip, cell).some(({ net }) => sinksOf(chip, net).some((sink) => cells.has(sink.cell) && !isPlain(chip, sink.cell))));
  return (roots.length ? roots : [...cells].slice(0, 1)).sort((a, b) => kindOf(chip, b).register - kindOf(chip, a).register);
}

// What a drawing looks like without the names, for finding ones that are the same
export function shapeOf(chip, root) {
  const [gate] = graphOf(chip, [root], ownGates(chip, root));
  const write = ({ op, isInverted, inputs }) => `${isInverted ? "~" : ""}${op}(${inputs.map((one) => (
    (one.inverted ? "~" : "") + (one.gate ? write(one.gate) : one.source === root ? "itself" : one.source < 0 ? "pin" : kindOf(chip, one.source).register ? "register" : "gate"))).sort().join()})`;
  return write(gate);
}

const heightOf = ({ op, inputs }) => (op === "FLOP" ? 32 : op === "MUX" ? 30 : Math.max(20, 7 * inputs.length + 5));

// Where everything goes. Columns are numbered from the right.
function place(graph, nameOf, after) {
  const deepen = (gate, depth) => {
    if (depth <= gate.depth) return;
    gate.depth = depth;
    for (const { gate: next } of gate.inputs) if (next) deepen(next, depth + 1);
  };
  for (const gate of graph) deepen(gate, 0);
  const all = [];
  let y = 8;
  const row = () => { y += ROW; return y - ROW; };
  const put = (gate) => {
    gate.isPlaced = true;
    const top = y;
    for (const one of gate.inputs) {
      const next = one.gate;
      if (next && !next.isPlaced && next.depth === gate.depth + 1) {
        put(next);
        one.y = next.y;
      } else {
        one.y = row();
        one.isAgain = Boolean(next);
      }
    }
    // Small gates with few inputs still need room.
    y = Math.max(y, top + heightOf(gate) + 4);
    const ys = gate.inputs.map((one) => one.y);
    gate.y = ys.length ? (ys[0] + ys.at(-1)) / 2 : row();
    if (gate.y - heightOf(gate) / 2 < top - ROW / 2) {
      const down = top - ROW / 2 - gate.y + heightOf(gate) / 2;
      gate.y += down;
      y = Math.max(y, gate.y + heightOf(gate) / 2 + ROW / 2);
    }
    all.push(gate);
  };
  for (const gate of graph) if (!gate.isPlaced) put(gate);

  // Wires that go up or down in each gap between columns, on tracks so that they don't overlap
  const gaps = [];
  const track = (gap, from, to, set) => {
    gaps[gap] ??= [];
    if (Math.abs(from - to) > 0.5) gaps[gap].push({ from, to, set });
  };
  for (const gate of all) {
    const high = heightOf(gate);
    gate.inputs.forEach((one, i) => {
      one.pin = gate.y + ((i + 1) / (gate.inputs.length + 1) - 0.5) * high;
      if (gate.op === "FLOP") one.pin = gate.y - 6;
      track(gate.depth, one.y, one.pin, (at) => { one.at = at; });
      if (one.isAgain) track(one.gate.depth - 1, one.gate.y, one.y, (at) => { one.away = at; });
    });
  }
  const columns = []; // the left and right of the gates in each
  const deepest = Math.max(...all.map(({ depth }) => depth));
  const widths = [];
  for (let depth = 0; depth <= deepest; depth += 1) {
    const tracks = [];
    for (const wire of (gaps[depth] ?? []).sort((a, b) => Math.abs(b.from - b.to) - Math.abs(a.from - a.to))) {
      const [low, high] = [Math.min(wire.from, wire.to) - 3, Math.max(wire.from, wire.to) + 3];
      let at = tracks.findIndex((taken) => taken.every(([a, b]) => high < a || low > b));
      if (at < 0) at = tracks.push([]) - 1;
      tracks[at].push([low, high]);
      wire.set(at);
    }
    widths[depth] = 12 + TRACK * tracks.length;
  }
  // From the right, and then moved so that the longest name on the left fits
  let x = 0;
  for (let depth = 0; depth <= deepest; depth += 1) {
    columns[depth] = [x - BODY, x];
    x -= BODY + widths[depth];
  }
  columns.push([x, x]);
  let left = x;
  for (const gate of all) {
    for (const one of gate.inputs) {
      if (one.gate) continue;
      one.name = nameOf(one);
      left = Math.min(left, columns[gate.depth + 1][1] - 3 - LETTER * one.name.length);
    }
  }
  const allAfter = after instanceof Map ? [...after.values()].flat() : after;
  const right = allAfter.length ? 14 + LETTER * Math.max(...allAfter.map(({ name }) => name.length)) : 8;
  return { all, columns, left: left - 2, width: right - left + 2, height: Math.max(y, 8 + ROW * allAfter.length) - 2 };
}

export const SHAPES = {
  AND: (w, h) => `M0 0H${w / 2}A${w / 2} ${h / 2} 0 0 1 ${w / 2} ${h}H0Z`,
  OR: (w, h) => `M0 0Q${w * 0.65} 0 ${w} ${h / 2}Q${w * 0.65} ${h} 0 ${h}Q${w * 0.25} ${h / 2} 0 0Z`,
  MUX: (w, h) => `M4 0L${w} 6V${h - 6}L4 ${h}Z`,
  PLAIN: (w, h) => `M4 0L${w} ${h / 2}L4 ${h}Z`,
};
SHAPES.XOR = (w, h) => `${SHAPES.OR(w, h)}M-3.5 0Q${w * 0.25 - 3.5} ${h / 2} -3.5 ${h}`;
export const boxed = (w, h) => `M0 0H${w}V${h}H0Z`;

// Draw some cells, which end at the roots. nameOf({ source, net, pin }) is for what isn't drawn, after
// has what the first root goes to, labels has short text for some gates, and decorate(node, { cells, net, open, say }) makes something clickable.
export function drawLogic(chip, { roots, cells, nameOf, after = [], labels, widest = WIDEST, decorate, label }) {
  let shown = cells;
  let plan = place(graphOf(chip, roots, shown), nameOf, after);
  // Leave out the gates that are farthest away until it fits.
  const rootSet = new Set(roots);
  while (plan.width > widest && plan.columns.length > 2) {
    const deepest = Math.max(...plan.all.map(({ depth }) => depth));
    const far = new Set(plan.all.filter(({ depth, cell }) => depth === deepest && !rootSet.has(cell)).map(({ cell }) => cell));
    const next = new Set([...shown].filter((cell) => !far.has(cell)));
    if (next.size === shown.size) break;
    shown = next;
    plan = place(graphOf(chip, roots, shown), nameOf, after);
  }
  const { all, columns, left, width, height } = plan;
  const picture = svg("svg", { class: "fig logic", viewBox: `${left} 0 ${Math.max(width, 300)} ${height}`, role: "group", "aria-label": label });
  const word = (x, y, text, attrs) => {
    const node = svg("text", { x, y, ...attrs });
    node.textContent = text;
    return node;
  };
  const trackX = (depth, at) => columns[depth][0] - 6 - TRACK * at;
  const wires = new Map(); // from each net: its path, which is one element so that it is the same brightness all over
  const bubbles = [];
  const symbols = [];
  const names = [];
  const add = (one, d) => {
    const key = one.net < 0 ? `inside ${wires.size}` : one.net;
    if (!wires.has(key)) wires.set(key, { d: "", net: one.net, nets: one.nets, source: one.source });
    wires.get(key).d += d;
  };
  const afterMap = after instanceof Map ? after : after.length ? new Map([[roots[0], after]]) : new Map();
  const byCell = Map.groupBy(all, ({ cell }) => cell);
  for (const gate of all) {
    const start = columns[gate.depth][0];
    const inset = { OR: 3, XOR: 0, MUX: 4, PLAIN: 4 }[gate.op] ?? 0;
    for (const one of gate.inputs) {
      const end = start + inset - (one.inverted ? 5 : 0);
      const turn = one.at === undefined ? "" : `H${trackX(gate.depth, one.at)}V${one.pin}`;
      let from = columns[gate.depth + 1][1];
      if (one.gate && !one.isAgain) from = columns[one.gate.depth][1] + (one.gate.isInverted ? 5 : 0);
      if (one.isAgain) {
        const out = columns[one.gate.depth][1] + (one.gate.isInverted ? 5 : 0);
        const away = one.away === undefined ? out : trackX(one.gate.depth - 1, one.away);
        add(one, `M${out} ${one.gate.y}H${away}V${one.y}${turn}H${end}`);
        if (one.away !== undefined) bubbles.push(svg("circle", { class: "joint", cx: away, cy: one.gate.y, r: 2 }));
      } else add(one, `M${from} ${one.y}${turn}H${end}`);
      if (one.inverted) {
        const bubble = svg("g", { class: "gate" }, svg("circle", { class: "body", cx: end + 2.5, cy: one.pin, r: 2.5 }));
        const inverters = one.through.filter((cell) => baseOf(chip, cell) === "INV");
        if (inverters.length) decorate(bubble, { cells: one.through, open: inverters[0], say: "Inverter" });
        bubbles.push(bubble);
      }
      if (!one.gate) {
        const name = svg("g", { class: "name" }, svg("rect", { x: from - 3 - LETTER * one.name.length, y: one.y - 7, width: LETTER * one.name.length + 2, height: 13 }), word(from - 3, one.y + 3.5, one.name, { "text-anchor": "end" }));
        const inputCells = one.source < 0 ? one.through : [one.source, ...one.through];
        decorate(name, { cells: inputCells, net: one.net, nets: one.nets, open: one.source < 0 ? undefined : one.source, source: one.source });
        names.push(name);
      }
    }
  }
  for (const [cell, gates] of byCell) {
    const symbol = svg("g", { class: `gate${roots.includes(cell) ? " root" : ""}` });
    for (const gate of gates) {
      const [x, high] = [columns[gate.depth][0], heightOf(gate)];
      const top = gate.y - high / 2;
      symbol.append(svg("path", { class: "body", d: (SHAPES[gate.op] ?? boxed)(BODY, high), transform: `translate(${x} ${top})` }));
      if (gate.isInverted) symbol.append(svg("circle", { class: "body", cx: x + BODY + 2.5, cy: gate.y, r: 2.5 }));
      if (gate.op === "FLOP") symbol.append(word(x + 3, gate.y - 3, "D"), word(x + BODY - 3, gate.y - 3, "Q", { "text-anchor": "end" }), svg("path", { class: "body", d: `M${x} ${top + high - 10}l5 4l-5 4` }));
      if (gate.op === "FLOP" && afterMap.get(cell)?.some(({ pin }) => pin === "QN")) symbol.append(word(x + BODY - 2, gate.y + QN + 3, "QN", { class: "pin", "text-anchor": "end" }));
      if (/^[FH]A$/.test(gate.op)) symbol.append(word(x + BODY / 2, gate.y + 3.5, gate.op, { "text-anchor": "middle" }));
      if (gate.op === "SUM" || gate.op === "CARRY") symbol.append(word(x + BODY / 2, gate.y + 3.5, gate.op === "SUM" ? "+" : "c", { "text-anchor": "middle" }));
      if (gate.op === "MUX") gate.inputs.forEach((one, i) => symbol.append(word(x + 7, one.pin + 3, ["0", "1", "s"][i], { class: "pin" })));
    }
    if (labels?.has(cell)) symbol.append(word(columns[gates[0].depth][0] + BODY / 2, gates[0].y + 3, labels.get(cell), { class: "pin", "text-anchor": "middle" }));
    decorate(symbol, { cells: [cell], open: cell });
    symbols.push(symbol);
  }
  const lines = [...wires.values()].map(({ d, net, nets }) => {
    const wire = svg("g", { class: "net" }, svg("path", { d, class: "grab" }), svg("path", { d, class: "line" }));
    if (net >= 0) decorate(wire, { net, nets });
    return wire;
  });
  let maxY = height;
  if (afterMap.size) {
    const rootGates = [...afterMap.entries()]
      .map(([cell, items]) => [all.find(({ depth, cell: c }) => !depth && c === cell), items])
      .filter(([gate, items]) => gate && items.length)
      .sort(([a], [b]) => a.y - b.y);
    let minAt = 8;
    for (const [gate, items] of rootGates) {
      const gy = gate.op === "FLOP" ? gate.y - 6 : gate.y;
      const ideal = gy - ((items.length - 1) * ROW) / 2;
      const start = Math.max(minAt, ideal);
      const out = columns[0][1] + (gate.isInverted ? 5 : 0);
      // The QN output of a register is below Q, and so is everything that it goes to.
      const isLow = ({ pin }) => gate.op === "FLOP" && pin === "QN";
      const sorted = [...items.filter((one) => !isLow(one)), ...items.filter(isLow)];
      let next = start;
      sorted.forEach(({ name, pin, ...rest }, i) => {
        const low = isLow({ pin });
        const isFirst = !i || low !== isLow(sorted[i - 1]);
        const from = low ? gate.y + QN : gy;
        const at = low && isFirst ? Math.max(next, from) : next;
        const across = low ? 4 : 7;
        lines.push(svg("g", { class: "net" }, svg("path", { class: "line", d: isFirst ? `M${out} ${from}H${across}${at === from ? "" : `V${at}`}H10` : `M${across} ${next - ROW}V${at}H10` })));
        next = at + ROW;
        const node = svg("g", { class: "name" }, svg("rect", { x: 11, y: at - 7, width: LETTER * name.length + 2, height: 13 }), word(12, at + 3.5, name));
        if (rest.open !== undefined) decorate(node, rest);
        names.push(node);
      });
      minAt = next;
      maxY = Math.max(maxY, minAt + 2);
    }
    if (maxY > height) picture.setAttribute("viewBox", `${left} 0 ${Math.max(width, 300)} ${maxY}`);
  }
  picture.append(...lines, ...symbols, ...bubbles, ...names);
  return el("div", {}, picture);
}
