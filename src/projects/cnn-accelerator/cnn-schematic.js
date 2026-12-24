// Draws the transistors of a cell from its stages, in the order that they have in the layout.
import { el, svg } from "/js/dom.js";
import { devicesOf, inputsOf, leavesOf } from "./cnn-cell.js";
import { boxed, SHAPES } from "./cnn-logic.js";

const WIDTH = 46; // of one transistor
const TALL = 34;
const LEFT = 18; // room for the names of the first gates
const EDGE = 16; // above and below a stage, for the supplies

function measure(tree) {
  if (tree[0] === "t") return [WIDTH, TALL];
  const sizes = tree.slice(1).map(measure);
  const [widths, heights] = [0, 1].map((i) => sizes.map((size) => size[i]));
  const sum = (values) => values.reduce((a, b) => a + b, 0);
  return tree[0] === "s" ? [Math.max(...widths), sum(heights)] : [sum(widths), Math.max(...heights)];
}

// The lines of a path as boxes, to be filled in one go. Firefox draws strokes brighter where they
// overlap. They are on whole pixels, and wider by some amount on each side.
function boxesOf(d, wider) {
  let [x, y] = [0, 0];
  let boxes = "";
  for (const [, command, a, b] of d.matchAll(/([MHVhv])(-?[\d.]+)(?: (-?[\d.]+))?/g)) {
    const [n, isRelative] = [Number(a), command === "h" || command === "v"];
    const [x2, y2] = command === "M" ? [n, Number(b)] : /h/i.test(command) ? [isRelative ? x + n : n, y] : [x, isRelative ? y + n : n];
    if (command !== "M") {
      const [left, top] = [Math.min(x, x2) - wider, Math.min(y, y2) - wider];
      boxes += `M${left} ${top}h${Math.abs(x2 - x) + 1 + 2 * wider}v${Math.abs(y2 - y) + 1 + 2 * wider}H${left}z`;
    }
    [x, y] = [x2, y2];
  }
  return boxes;
}

// Something to draw stages on, which has everything that is also in the layout as a link
function createSheet(kind, turn) {
  const [mirrored, flipped] = [turn & 2, turn & 1];
  const devices = [];
  const nets = new Map(); // all of the wires of each, so that they light up together

  const wire = (net, d, text) => {
    if (!nets.has(net)) nets.set(net, { d: "", dots: [], bubbles: [], texts: [] });
    const found = nets.get(net);
    found.d += d;
    if (text) found.texts.push([text, net]);
  };
  const circle = (list, className, r) => (net, cx, cy) => { nets.get(net)[list].push({ cx: cx + 0.5, cy: cy + 0.5, r, class: className }); };
  const dot = circle("dots", "dot", 2.5);
  const bubble = circle("bubbles", "bubble", 2.5);

  // The wide line is for clicking on. Text stays upright when the rest is flipped.
  const link = (pick, label, d, ...rest) => svg("g", { class: "link", "data-pick": pick, role: "button", tabindex: "0", "aria-label": label }, svg("path", { d, class: "grab" }), ...rest);
  const write = ([{ y, ...where }, name]) => svg("text", { ...where, ...(flipped ? { y: 4 - y, transform: "scale(1 -1)" } : { y: y + 4 }) }, name);

  // Where a network is in the layout, from left to right
  const across = (tree) => {
    const xs = devicesOf(tree).map((i) => kind.transistors[i][2][0]);
    return (xs.reduce((a, b) => a + b, 0) / xs.length) * (mirrored ? -1 : 1);
  };

  // x is the middle of the network, and above and below are the nets at its ends. If there is a net that comes first, transistors in parallel start
  // with the one that has it. Ones on a joined net don't have its name, since there is a wire to
  // them. Returns how far right the network's wires go at the top and bottom.
  function place(tree, x, y, isUp, [above, below], { first, joined = [] } = {}) {
    if (tree[0] === "t") {
      const [, gate, numbers] = tree;
      const [a, b, middle] = [y + 9, y + TALL - 9, y + TALL / 2];
      wire(above, `M${x} ${y}V${a}H${x - 7}`);
      wire(below, `M${x} ${y + TALL}V${b}H${x - 7}`);
      const isJoined = joined.includes(gate) && (!first || x === joined.x);
      if (isJoined) joined.ys.push([gate, middle]);
      wire(gate, `M${x - (isUp ? 17 : 12)} ${middle}H${x - 20}`,
        !isJoined && { x: x - 22, y: middle, "text-anchor": "end" });
      if (isUp) bubble(gate, x - 14, middle);
      const d = `M${x - 7} ${a - 2}V${b + 2}M${x - 11} ${a}V${b}`;
      devices.push(link(`device ${numbers[0]}`, `${isUp ? "PMOS" : "NMOS"} transistor, gate ${gate}`, d, svg("path", { d, class: isUp ? "pmos" : "nmos" })));
      return [x, x];
    }
    const [width, height] = measure(tree);
    if (tree[0] === "s") {
      const parts = isUp ? tree.slice(1).reverse() : tree.slice(1);
      const gaps = isUp ? kind.gaps.get(tree).toReversed() : kind.gaps.get(tree);
      const between = [above, ...gaps.map(({ name }) => name), below];
      let top = y;
      const ends = parts.map((part, i) => {
        const end = place(part, x, top, isUp, [between[i], between[i + 1]], { first, joined });
        top += measure(part)[1];
        return { end, bottom: top };
      });
      gaps.forEach(({ name, hasMetal }, i) => {
        if (hasMetal) wire(name, "", { x: Math.max(ends[i].end[1], ends[i + 1].end[0]) + 4, y: ends[i].bottom });
      });
      return [ends[0].end[0], ends.at(-1).end[1]];
    }
    let left = x - width / 2;
    const isFirst = (part) => leavesOf(part).some(([, gate]) => gate === first);
    const middles = tree.slice(1).sort((a, b) => isFirst(b) - isFirst(a) || across(a) - across(b)).map((part) => {
      const [w, h] = measure(part);
      const middle = left + w / 2;
      left += w;
      place(part, middle, y, isUp, [above, below], { first, joined });
      if (h < height) wire(below, `M${middle} ${y + h}V${y + height}`);
      return middle;
    });
    const [start, end] = [Math.min(...middles, x), Math.max(...middles, x)];
    wire(above, `M${start} ${y}H${end}`);
    wire(below, `M${start} ${y + height}H${end}`);
    return [end, end];
  }

  // Transistors in parallel are right on these, and on the output, so that each net is one line.
  const supplies = (x, top, bottom) => {
    wire("VDD", `M${x - 9} ${top}h18`);
    wire("GND", `M${x - 9} ${bottom}h18M${x - 5} ${bottom + 3}h10M${x - 2} ${bottom + 6}h4`);
  };

  const finish = (width, height) => svg("svg", { viewBox: `0 0 ${width} ${height}`, width, height },
    svg("g", flipped ? { transform: `matrix(1 0 0 -1 0 ${height})` } : {},
      ...Array.from(nets, ([net, { d, dots, bubbles, texts }]) => {
        const label = net === "VDD" ? "Power (VDD)" : net === "GND" ? "Ground (GND)" : `Wire ${net}`;
        return link(`net ${net}`, label, d, svg("path", { d: boxesOf(d, 0), class: "wire" }), svg("path", { d: boxesOf(d, 1), class: "wire wide" }), ...[...dots, ...bubbles].map((at) => svg("circle", at)), ...texts.map(write));
      }),
      ...devices));

  return { wire, dot, place, supplies, finish };
}

function drawStage(kind, { out, up, down }, turn) {
  const sheet = createSheet(kind, turn);
  const [[upWidth, upHeight], [downWidth, downHeight]] = [measure(up), measure(down)];
  const [width, middle] = [Math.max(upWidth, downWidth) + LEFT + 26, EDGE + upHeight];
  const x = Math.max(upWidth, downWidth) / 2 + LEFT;
  const height = middle + downHeight + EDGE;
  sheet.place(up, x, EDGE, true, ["VDD", out]);
  sheet.place(down, x, middle, false, [out, "GND"]);
  sheet.wire(out, `M${x} ${middle}H${width - 22}`, { x: width - 19, y: middle, class: "strong" });
  sheet.supplies(x, EDGE, height - EDGE);
  return sheet.finish(width, height);
}

// Stages side by side, with wires between them instead of names. Each column is { out, up, down, first },
// where first is the net that goes to a transistor on both sides of the output.
function drawColumns(kind, columns, turn, { gap, connect }) {
  const sheet = createSheet(kind, turn);
  const tallest = (side) => Math.max(...columns.map((column) => measure(column[side])[1]));
  const middle = EDGE + tallest("up");
  const [top, bottom] = [EDGE, middle + tallest("down")];
  let left = LEFT + 6;
  const placed = columns.map(({ out, up, down, first }) => {
    const sides = [[up, true], [down, false]];
    // Wires to a gate go around the names of any others that are closer to the output.
    const isBeside = sides.every(([tree]) => tree[0] === "t" || (tree[0] === "p" ? tree.slice(1).every((part) => part[0] === "t") : tree[1][1] === first));
    const lane = isBeside ? 20 : 42;
    // Room for other names that are to the left of the wire
    const hasName = lane === 20 && sides.some(([tree]) => tree[0] === "s");
    const x = left + lane + (hasName ? 22 : 0);
    const joined = Object.assign([first], { x, ys: [] });
    let right = x;
    for (const [tree, isUp] of sides) {
      const [width, height] = measure(tree);
      const y = isUp ? middle - height : middle;
      const start = tree[0] === "p" ? x + (width - WIDTH) / 2 : x;
      sheet.place(tree, start, y, isUp, isUp ? ["VDD", out] : [out, "GND"], { first, joined });
      if (isUp) sheet.wire("VDD", `M${x} ${top}V${y}`);
      else sheet.wire("GND", `M${x} ${y + height}V${bottom}`);
      right = Math.max(right, x + width - WIDTH);
    }
    sheet.supplies(x, top, bottom);
    const ys = joined.ys.map(([, y]) => y);
    const at = { x, right, lane: x - lane, first, low: Math.max(...ys) };
    sheet.wire(first, `${ys.map((y) => `M${x - 20} ${y}H${at.lane}`).join("")}M${at.lane} ${Math.min(...ys)}V${Math.max(...ys)}`);
    left = right + gap;
    return at;
  });
  const [width, height] = connect(sheet, placed, { middle, bottom });
  return sheet.finish(width, height);
}

// A latch is a stage that the clock opens to its input, one that inverts that, and feedback from there.
// The transistors for the feedback are part of the first stage, but they have their own column.
function drawLatch(kind, [open, store], turn) {
  const other = ({ out }) => out !== store.out && out !== open.out;
  const clocks = new Set(["CK", ...kind.parts.find(({ name }) => name === "clock").stages.map(({ out }) => out)]);
  const known = new Set([...kind.stages.filter(other).map(({ out }) => out), "D"]);
  const data = [...inputsOf(open)].find((net) => known.has(net) && !clocks.has(net));
  const split = (tree, isInput) => {
    const some = tree.slice(1).filter((part) => leavesOf(part).some(([, gate]) => gate === data) === isInput);
    return some.length > 1 ? ["p", ...some] : some[0];
  };
  const columns = [true, false].map((isInput) => ({ out: open.out, up: split(open.up, isInput), down: split(open.down, isInput), first: isInput ? data : store.out }));
  columns.push({ ...store, first: open.out });
  return drawColumns(kind, columns, turn, {
    gap: 24,
    connect: (sheet, [input, feedback, inverter], { middle, bottom }) => {
      const [end, low] = [inverter.right + 18, bottom + 18];
      sheet.wire(data, `M${input.lane} ${middle}h-3`, { x: input.lane - 5, y: middle, "text-anchor": "end" });
      sheet.wire(open.out, `M${input.x} ${middle}H${inverter.lane}`, { x: input.x + 5, y: middle - 8, class: "strong" });
      sheet.dot(open.out, feedback.x, middle);
      sheet.dot(open.out, inverter.lane, middle);
      sheet.wire(store.out, `M${inverter.x} ${middle}H${end + 5}M${end} ${middle}V${low}H${feedback.lane}V${feedback.low}`,
        { x: end + 8, y: middle, class: "strong" });
      sheet.dot(store.out, end, middle);
      return [end + 26, low + 5];
    },
  });
}

// Inverters, where one can feed the next
function drawInverters(kind, stages, turn) {
  const feeds = (i) => i > 0 && inputsOf(stages[i]).has(stages[i - 1].out);
  return drawColumns(kind, stages.map((stage) => ({ ...stage, first: stage.up[1] })), turn, {
    gap: 62,
    connect: (sheet, placed, { middle, bottom }) => {
      placed.forEach(({ x, lane, first }, i) => {
        const { out } = stages[i];
        const isJoined = i + 1 < stages.length && feeds(i + 1);
        if (!feeds(i)) sheet.wire(first, `M${lane} ${middle}h-3`, { x: lane - 5, y: middle, "text-anchor": "end" });
        const end = isJoined ? placed[i + 1].lane : x + 12;
        sheet.wire(out, `M${x} ${middle}H${end}`, isJoined ? { x: x + 5, y: middle - 8, class: "strong" } : { x: x + 15, y: middle, class: "strong" });
        if (isJoined) sheet.dot(out, end, middle);
      });
      return [placed.at(-1).x + 34, bottom + EDGE];
    },
  });
}

const isInverter = ({ up, down }) => up[0] === "t" && down[0] === "t";

function drawStages(kind, { stages, isLatch }, turn) {
  if (isLatch) return [drawLatch(kind, stages, turn)];
  return stages.every(isInverter) ? [drawInverters(kind, stages, turn)] : stages.map((stage) => drawStage(kind, stage, turn));
}

// Compact internal gate-level stage diagram for HA_X* and FA_X* using the same gate symbols as cnn-logic.js
const GATE_SHAPES = { AND: SHAPES.AND, OR: SHAPES.OR, INV: (w, h) => `M0 0L${w} ${h / 2}L0 ${h}Z`, BOX: boxed };

function drawAdderFlow(kind) {
  if (!/^[FH]A_/.test(kind.name) || kind.parts.length !== 2) return null;
  const isFa = kind.name.startsWith("FA_");
  const coIn = kind.parts[0].stages[0].out;
  const sumIn = kind.parts[1].stages[0].out;
  const link = (pick, label, ...children) => svg("g", { class: "link", "data-pick": pick, role: "button", tabindex: "0", "aria-label": label }, ...children);
  const net = (name, d, labels = []) => link(`net ${name}`, `Wire ${name}`,
    svg("path", { d, class: "grab" }),
    svg("path", { d, class: "wire" }),
    svg("path", { d, class: "wire wide" }),
    ...labels.map(([x, y, text, anchor = "start", cls = ""]) => svg("text", { x, y, "text-anchor": anchor, ...(cls && { class: cls }) }, text)),
  );
  const gate = (partIdx, op, x, y, w, h, { inv = false, text = "" } = {}) => link(`part ${partIdx}`, kind.parts[partIdx].name,
    svg("path", { d: GATE_SHAPES[op](w, h), transform: `translate(${x} ${y})`, class: "stage-box" }),
    ...(inv ? [svg("circle", { cx: x + w + 2.5, cy: y + h / 2, r: 2.5, class: "stage-box" })] : []),
    ...(text ? [svg("text", { x: x + w / 2, y: y + h / 2 + 3.5, "text-anchor": "middle", class: "stage-label" }, text)] : []),
  );
  const items = [];
  if (!isFa) {
    // HA_X1: A,B -> NAND (n1) -> INV -> CO; A,B -> NOR (n2) & A,B -> AND -> NOR -> S
    items.push(
      net("A", "M22 14H58M34 14V54H62M34 54V74H112", [[18, 17.5, "A", "end"]]),
      net("B", "M22 26H58M42 26V64H62M42 64V84H112", [[18, 29.5, "B", "end"]]),
      net(coIn, "M91 20H150", [[120, 15, coIn, "middle"]]),
      net("CO", "M177 20H224", [[228, 23.5, "CO", "start", "strong"]]),
      net(sumIn, "M91 59H164", [[128, 54, sumIn, "middle"]]),
      svg("path", { d: "M136 79H148V74H164", class: "wire" }),
      net("S", "M193 69H224", [[228, 72.5, "S", "start", "strong"]]),
      gate(0, "AND", 58, 9, 28, 22, { inv: true }),
      gate(0, "INV", 150, 10, 22, 20, { inv: true }),
      gate(1, "OR", 58, 48, 28, 22, { inv: true }),
      gate(1, "AND", 112, 70, 24, 18),
      gate(1, "OR", 160, 58, 28, 22, { inv: true }),
    );
  } else {
    // FA_X1: A,B,CI -> carry(c) + inv (n1) -> INV -> CO; A,B,CI,n1 -> sum(+) + inv (n2) -> INV -> S
    items.push(
      net("A", "M22 7H58M30 7V64H58", [[18, 10.5, "A", "end"]]),
      net("B", "M22 20H58M38 20V72H58", [[18, 23.5, "B", "end"]]),
      net("CI", "M22 33H58M46 33V80H58", [[18, 36.5, "CI", "end"]]),
      net(coIn, "M99 20H152M124 20V44H50V56H58", [[132, 15, coIn, "middle"]]),
      net("CO", "M179 20H224", [[228, 23.5, "CO", "start", "strong"]]),
      net(sumIn, "M99 68H152", [[125, 63, sumIn, "middle"]]),
      net("S", "M179 68H224", [[228, 71.5, "S", "start", "strong"]]),
      gate(0, "BOX", 58, 2, 36, 36, { inv: true, text: "carry" }),
      gate(0, "INV", 152, 10, 22, 20, { inv: true }),
      gate(1, "BOX", 58, 52, 36, 32, { inv: true, text: "sum" }),
      gate(1, "INV", 152, 58, 22, 20, { inv: true }),
    );
  }
  return svg("svg", { class: "adder-flow", viewBox: "0 0 258 96", width: 258, height: 96, role: "group", "aria-label": `Internal stages of ${kind.name}` }, ...items);
}

// turn is how the cell is flipped in the layout, so that the schematic is the same way up.
export function drawSchematic(kind, turn) {
  const flow = drawAdderFlow(kind);
  const node = el("div", { className: "schematic" },
    ...(flow ? [flow] : []),
    ...(kind.parts.length ? kind.parts.map((part, i) => {
      const title = el("button", { type: "button", className: "link viewer-btn", textContent: part.name });
      title.dataset.pick = `part ${i}`;
      return el("div", { className: "part" }, title, el("div", {}, ...drawStages(kind, part, turn)));
    }) : drawStages(kind, kind, turn)));
  node.setAttribute("role", "group");
  node.setAttribute("aria-label", `Transistors of ${kind.name}`);
  return node;
}
