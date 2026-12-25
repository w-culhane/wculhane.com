// Cell, logic-diagram, role-list, and gate-list renderers for the CNN layout sidebar.
import { el } from "/js/dom.js";
import { button } from "/js/viewer.js";
import { OTHER as OTHER_ROLE, roleName } from "./cnn-adders.js";
import { formulaOf } from "./cnn-cell.js";
import { COLORS } from "./cnn-colors.js";
import { countersOf } from "./cnn-diagrams.js";
import { driverOf, feeding, HEIGHT, kindOf, pinsOf, sinksOf } from "./cnn-gates.js";
import {
  hasSignalName,
  holds,
  homeOf,
  isShared as isSharedGate,
  labelOf,
  number,
  OTHER,
  plural,
  RAM,
  roleIn,
  scopeOf,
  selectedCellOf,
  shadesOf,
  shortName,
  signalOf,
  sourceName,
  squareMicrons,
  traceTargetOf,
  unitsOf,
  valuesOf,
} from "./cnn-layout-model.js";
import { GATES, gateName } from "./cnn-layout-text.js";
import { drawLogic, endsOf, ownGates, shapeOf } from "./cnn-logic.js";
import { drawSchematic } from "./cnn-schematic.js";
import { mix } from "./cnn-shades.js";
import { controlNames, slicesOf } from "./cnn-slices.js";
import { holding, paragraph, press } from "./cnn-sidebar-widgets.js";

const [ROWS, MORE] = [40, 100]; // how many gates a list has at first, and how many more it gets each time

// A button for each cell at the other end of a wire
export function ends({ at, actions }, chip, cells) {
  const few = cells.slice(0, 6).map(({ cell, pin }) => button(`${kindOf(chip, cell).name.split("_")[0]} ${pin}`, () => (
    actions.jump({ ...homeOf(chip, at.version, cell), cell })), `Go to ${labelOf(chip, cell)}, pin ${pin}`));
  return cells.length > few.length ? [...few, `and ${number(cells.length - few.length)} more`] : few;
}

// The logic diagram of some cells, with what is under the pointer written below it
export function logicOf({ chip, at, hinting, actions }, { roots, cells, after, text, label, names, says, labels, widest }) {
  const { version } = at;
  const readout = el("p", { className: "spot", textContent: text });
  const tell = (cell) => (cell === undefined ? "" : kindOf(chip, cell).register ? signalOf(chip, cell) : `${gateName(kindOf(chip, cell).name)}, ${sourceName(chip, version, cell).replace(/^adder /, "bit ")}`);
  const currentCell = selectedCellOf(chip, at);
  const decorate = (node, { cells: some, net, nets, open, say }) => {
    const source = net === undefined ? undefined : driverOf(chip, net);
    const words = say ?? says?.get(open) ?? (open !== undefined ? tell(open) : source >= 0 ? `Wire from ${sourceName(chip, version, source)}` : `Pin ${chip.ports[chip.port[net]] ?? RAM}`);
    for (const type of ["pointerenter", "focus"]) node.addEventListener(type, () => { readout.textContent = words; });
    for (const type of ["pointerleave", "blur"]) node.addEventListener(type, () => { readout.textContent = text; });
    if (open !== undefined && open !== currentCell) press(node, words, () => actions.jump({ ...homeOf(chip, version, open), cell: open }));
    hinting(node, { ...(some?.length && { cells: new Set(some) }), ...(nets?.length ? { nets } : net >= 0 ? { net } : {}) });
  };
  // The names of signals that control one register, if they do the same thing for all of them
  const controls = new Map();
  if (!names && roots.length <= 8) {
    const nameData = ({ source, net }) => (source < 0 ? chip.ports[chip.port[net]] ?? RAM : hasSignalName(chip, source) || !isSharedGate(chip, source) ? sourceName(chip, version, source) : undefined);
    for (const root of roots) {
      if (!kindOf(chip, root).register) continue;
      for (const [net, role] of controlNames(chip, root, cells, nameData)) controls.set(net, controls.has(net) && controls.get(net) !== role ? "select" : role);
    }
  }
  const nameOfInput = ({ source, net, pin }) => names?.get(net) ?? controls.get(net) ?? (source < 0 ? chip.ports[chip.port[net]] ?? RAM : source === roots[0] ? "old value" : sourceName(chip, version, source, pin));
  return [drawLogic(chip, { roots, cells, after, nameOf: nameOfInput, labels, widest, decorate, label }), readout];
}

// The output sinks of one gate or register, for the right side of a logic diagram. Registers with both
// outputs have up to two for each, and other cells have up to the limit.
export function outputsOf({ at }, chip, cell, limit = 4) {
  const all = [];
  for (const { name: pin, net, output } of pinsOf(chip, cell)) {
    if (!output) continue;
    const after = [];
    const names = new Map();
    for (const sink of sinksOf(chip, net)) {
      const name = kindOf(chip, sink.cell).register && sink.cell === cell ? "itself" : sourceName(chip, at.version, sink.cell);
      if (!names.has(name)) names.set(name, sink.cell);
    }
    for (const [name, open] of names) after.push({ name, open, cells: [open], net, pin });
    if (chip.port[net] >= 0) after.push({ name: chip.ports[chip.port[net]], pin });
    if (after.length) all.push(after);
  }
  const shorten = (after, most) => (after.length > most ? [...after.slice(0, most - 1), { name: `${after.length - (most - 1)} others`, pin: after[0].pin }] : after);
  if (kindOf(chip, cell).register && all.length > 1) return all.flatMap((after) => shorten(after, 2));
  return shorten(all.flat(), limit);
}

// A gate or register, with its immediate input and output labels
export function drawCell(ctx, chip, cell) {
  return logicOf(ctx, { roots: [cell], cells: new Set([cell]), after: outputsOf(ctx, chip, cell, 4), text: "\u00a0", label: "Logic diagram" });
}

// All of the gates in a small group. It ends at the ones that don't go to others in it.
export function drawGroup(ctx) {
  const { chip, at } = ctx;
  if (at.node === undefined) return [];
  const cells = new Set();
  for (let cell = 0; cell < chip.count; cell += 1) if (holds(chip, at, cell)) cells.add(cell);
  const roots = endsOf(chip, cells);
  const after = new Map(roots.map((cell) => [cell, outputsOf(ctx, chip, cell, roots.length > 1 ? 2 : 4)]));
  return logicOf(ctx, { roots, cells, after, text: "\u00a0", label: "Logic diagram" });
}

// The gates of one bit or group in an adder, since the others repeat them
export const drawSlices = (ctx) => slicesOf(ctx.chip, ctx.at, signalOf, valuesOf(ctx.chip, ctx.at)?.[ctx.at.value]).flatMap((slice) => logicOf(ctx, { ...slice, widest: 440, label: "Logic diagram of one part" }));

// One bit of a counter or a value
export function drawTypical(ctx) {
  const { chip, at } = ctx;
  const { value } = at;
  const unit = value === undefined ? undefined : unitsOf(chip, at)[value];
  if (!unit?.isValue && !(unit?.gates && countersOf(at))) return [];
  const registers = valuesOf(chip, at)[value].filter((cell) => kindOf(chip, cell).register);
  const count = registers.length;
  if (!count) return [];
  const [cells] = [...Map.groupBy(registers, (cell) => shapeOf(chip, cell)).values()].sort((a, b) => b.length - a.length);
  // The bits of a counter are often all different.
  const isMost = cells.length > 1 && cells.length >= count / 2;
  const root = isMost ? cells[0] : registers[count >> 1];
  const text = count === 1 ? "\u00a0" : isMost ? `${cells.length === count ? `All ${count}` : `${cells.length} of the ${count}`} bits use the same gates.` : `The ${count} bits use different gates.`;
  return logicOf(ctx, { roots: [root], cells: ownGates(chip, root), text, label: "Logic diagram of one bit" });
}

export function describeCell(ctx, cell = selectedCellOf(ctx.chip, ctx.at)) {
  const { chip, at, hinting, actions } = ctx;
  const { version } = at;
  const kind = kindOf(chip, cell);
  const pins = pinsOf(chip, cell);
  const list = el("dl", { className: "pins" });
  for (const { name, net, output } of pins) {
    const others = output ? sinksOf(chip, net) : [];
    const source = output ? -1 : driverOf(chip, net);
    const port = chip.port[net] < 0 ? [] : [el("code", { textContent: chip.ports[chip.port[net]] })];
    const isStored = chip.ram.has(net);
    const ram = button(RAM, () => actions.jump({ version, part: RAM }));
    const from = source >= 0
      ? ends(ctx, chip, [{ cell: source, pin: pinsOf(chip, source).find((pin) => pin.net === net && pin.output).name }])
      : [isStored ? ram : ""];
    const what = { pick: `net ${name}` };
    list.append(hinting(el("dt", { textContent: name }), what), hinting(el("dd", { className: output ? "output" : "" },
      output ? "to " : "from ", ...(output ? [...ends(ctx, chip, others), ...(isStored ? [ram] : [])] : from), ...port), what));
  }
  return [
    ...(kind.register ? [el("p", {}, el("code", { textContent: signalOf(chip, cell) }))] : []),
    paragraph(`${kind.name}: ${gateName(kind.name)}, ${squareMicrons(kind.width * HEIGHT)}\u00a0µm²`),
    ...drawCell(ctx, chip, cell),
    el("output", { className: kind.parts.length ? "readout tall" : "readout" }),
    drawSchematic(kind, chip.turn[cell]),
    list,
    ...(kind.register ? [el("p", {}, button("trace what feeds it", () => actions.enter(traceTargetOf(chip, at))))] : []),
  ];
}

export function describePick(kind, pick) {
  if (!pick) return "";
  const [what, name] = pick.split(" ");
  if (what === "part") return kind.parts[name].text;
  if (what === "device") {
    const [type, gate, [, top, , bottom]] = kind.transistors[Number(name)];
    const count = kind.fingers.get(Number(name)).length;
    return `${type} transistor, on when ${gate} is ${type === "NMOS" ? 1 : 0}. ${bottom - top} nm wide${count > 1 ? `, built as ${count} transistors in parallel` : ""}.`;
  }
  if (name === "VDD" || name === "GND") return `${name}: ${name === "VDD" ? "power" : "ground"}`;
  const stage = kind.stages.find(({ out }) => out === name);
  if (!stage) return `${name}: ${kind.pinNames.includes(name) ? "input" : "joins transistors in series"}`;
  const formula = kind.register ? "" : `, ${formulaOf(stage)}`;
  return `${name}: ${kind.pinNames.includes(name) ? "output" : "only used inside of this cell"}${formula}`;
}

export function describeTrace({ chip, at, actions }, target) {
  const { gates, registers, outside } = feeding(chip, target.cell);
  const sources = [registers.size && plural(registers.size, "register"), outside && `${plural(outside, "signal")} from outside`]
    .filter(Boolean).join(" and ");
  return [
    el("p", {}, el("code", { textContent: signalOf(chip, target.cell) })),
    paragraph(gates.size ? `Depends on ${sources}, through ${plural(gates.size, "gate")}.` : `Comes directly from ${sources}.`),
    ...(at.trace && at.cell === target.cell ? [el("p", {}, button("show the register", actions.back))] : []),
  ];
}

// What the gates in part of an adder do, with the colors that they have in the layout
export function listRoles({ at, held, actions }, chip, cells, row, head) {
  const roles = Map.groupBy(cells, (cell) => roleIn(chip, cell));
  return el("ul", {}, head, ...[...roles].sort(([a], [b]) => (a === OTHER_ROLE) - (b === OTHER_ROLE) || a - b).map(([role, some]) => {
    const area = some.reduce((sum, cell) => sum + kindOf(chip, cell).width * HEIGHT, 0);
    const color = role === OTHER_ROLE ? OTHER : COLORS.blocks[role];
    const what = { key: `role ${role}`, role };
    return row(holding(held, actions, roleName(role, at.stage, at.value), what), { count: some.length, area }, { color, strength: 1 }, what);
  }));
}

// The types of gates in a unit. One can be opened at a time, for the kinds of gates of that type and
// then the gates, which are numbered from the top. Registers have names, so they go by word and bit.
export function listGates({ at, hinting, actions, opened }, chip, counts, head) {
  const key = JSON.stringify(scopeOf(at));
  if (!opened.has(key)) opened.set(key, {});
  const state = opened.get(key);
  const list = el("ul", { className: "gates" });
  const shades = shadesOf(chip, scopeOf(at));
  const keyOf = (type) => {
    const node = el("span", { className: "key" });
    node.style.background = mix(...shades(type));
    return node;
  };
  const change = (next, focus) => {
    Object.assign(state, next);
    fill();
    list.querySelector(`[data-key="${CSS.escape(focus)}"]`)?.focus({ preventScroll: true });
  };
  const toggle = (name, focus, isOn, next) => {
    const node = button(name, () => change(next, focus));
    node.setAttribute("aria-expanded", isOn);
    node.dataset.key = focus;
    return node;
  };
  const numbers = (cells) => [
    el("span", { className: "count", textContent: number(cells.length) }),
    el("span", { className: "area", textContent: squareMicrons(cells.reduce((sum, cell) => sum + kindOf(chip, cell).width * HEIGHT, 0)) }),
  ];
  const enterCell = (cell) => actions.enter({ ...scopeOf(at), cell });
  const gates = (some) => {
    const { shown = ROWS } = state;
    const buttons = some.slice(0, shown).map(([cell, label], i) => {
      const node = hinting(button(label, () => enterCell(cell), `Go to ${labelOf(chip, cell)}${chip.signal[cell] < 0 ? ` ${label}` : ""}`), { cell });
      node.dataset.key = `gate ${i}`;
      return node;
    });
    const left = some.length - buttons.length;
    const more = left > 0 ? [button(`${number(left)} more`, () => change({ shown: shown + MORE }, `gate ${shown}`))] : [];
    return el("li", { className: "inner" }, ...buttons, ...more);
  };
  // What a gate is listed under, and its bit if it has one. Names end in ", bit 3" or "[3]".
  const placeOf = (cell) => {
    if (chip.signal[cell] < 0) return [gateName(kindOf(chip, cell).name)];
    const short = shortName(chip, cell);
    const name = short === "register" ? signalOf(chip, cell) : short;
    const [, word, bit] = name.match(/^(.+?)(?:, bit |\[)(\d+)\]?$/) ?? [null, name];
    return [word, bit];
  };
  const inside = (type, cells) => {
    const kinds = new Map();
    for (const cell of cells) {
      const [kind, bit] = placeOf(cell);
      if (!kinds.has(kind)) kinds.set(kind, []);
      kinds.get(kind).push([cell, bit ?? kinds.get(kind).length + 1]);
    }
    const isRegister = type === "register";
    if (isRegister) for (const some of kinds.values()) some.sort((x, y) => x[1] - y[1]);
    // With only one kind, its gates are right there.
    if (kinds.size === 1) return [gates([...kinds.values()][0])];
    const order = isRegister ? (x, y) => x[0].localeCompare(y[0], "en", { numeric: true }) : (x, y) => y[1].length - x[1].length;
    return [...kinds].sort(order).flatMap(([kind, some]) => {
      const all = some.map(([cell]) => cell);
      const isOn = state.kind === kind;
      const node = all.length === 1 ? button(kind, () => enterCell(all[0])) : toggle(kind, `kind ${kind}`, isOn, { kind: isOn ? null : kind, shown: ROWS });
      const row = hinting(el("li", { className: "kind" }, node, ...numbers(all)), { cells: new Set(all) });
      return isOn ? [row, gates(some)] : [row];
    });
  };
  function fill() {
    list.replaceChildren(head, ...Object.entries(GATES).filter(([type]) => counts[type]).flatMap(([type, name]) => {
      const { cells } = counts[type];
      const isOn = state.type === type;
      const row = hinting(el("li", {}, keyOf(type), toggle(name, `type ${type}`, isOn, { type: isOn ? null : type, kind: null, shown: ROWS }), ...numbers(cells)), { type });
      return isOn ? [row, ...inside(type, cells)] : [row];
    }));
  }
  fill();
  return list;
}
