// Sidebar DOM/SVG renderers and interaction handlers for the CNN accelerator layout viewer.
import { el, svg } from "/js/dom.js";
import { button } from "/js/viewer.js";
import { adderPlan } from "./cnn-adder-plans.js";
import { aboutNode, adderBitsOf, bitOffset, isAdder, isColumn, OTHER as OTHER_ROLE, roleName, roleOf } from "./cnn-adders.js";
import { formulaOf } from "./cnn-cell.js";
import { COLORS } from "./cnn-colors.js";
import { countersOf, diagramOf, machineOf, WIDTH } from "./cnn-diagrams.js";
import { driverOf, feeding, groupOf, HEIGHT, kindOf, pinsOf, sinksOf } from "./cnn-gates.js";
import { gridOf } from "./cnn-grids.js";
import {
  blockOf,
  branchOf,
  cellOf,
  childrenOf,
  depthOf,
  feedsOf,
  hasDiagram,
  hasRoles,
  holds,
  homeOf,
  isDirect,
  isFlattenedBlock,
  isNamed,
  isSharedScope,
  isStrictAncestor,
  isWithin,
  labelOf,
  levelsBelow,
  membersOf,
  nameOf,
  NAMES,
  number,
  ODD,
  OTHER,
  paintOf,
  placeOfValue,
  plural,
  RAM,
  registerBitsOf,
  roleIn,
  same,
  scopeOf,
  selectedCellOf,
  SHARED,
  shadesOf,
  shortName,
  signalOf,
  sourceName,
  squareMicrons,
  traceTargetOf,
  treesOf,
  unitsOf,
  hasSignalName,
  isShared as isSharedGate,
  valuesOf,
} from "./cnn-layout-model.js";
import { CHIPS, GATES, gateGroup, gateName, PARTS, SHARED_LOGIC, STAGES } from "./cnn-layout-text.js";
import { drawLogic, endsOf, ownGates, shapeOf } from "./cnn-logic.js";
import { drawSchematic } from "./cnn-schematic.js";
import { mix } from "./cnn-shades.js";
import { controlNames, slicesOf } from "./cnn-slices.js";

const [ROWS, MORE] = [40, 100]; // how many gates a list has at first, and how many more it gets each time
const INDENT = 88; // for the names of the rows in a grid
const NUMBERS = 14; // the same for the numbers of the rows
const GRID = 320; // the width of the largest grids in pixels
const TOUCH = 24; // the smallest square on a touchscreen, where a wide grid scrolls instead

let markerSeq = 0;

// Make part of a drawing work like a button.
function press(node, label, action) {
  for (const [name, value] of Object.entries({ role: "button", tabindex: 0, "aria-label": label })) node.setAttribute(name, value);
  node.addEventListener("click", action);
  node.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    action();
  });
}

// Only one of these can be reached with Tab, and the arrow keys go to the closest one in a direction.
export function moveWithArrows(nodes) {
  const all = [...nodes];
  if (!all.length) return;
  const boxOf = (node) => {
    const rect = node.getAttribute("x") !== null ? node : node.querySelector("rect");
    return rect ? ["x", "y", "width", "height"].map((name) => Number(rect.getAttribute(name))) : [0, 0, 0, 0];
  };
  const only = (node) => { for (const one of all) one.setAttribute("tabindex", one === node ? 0 : -1); };
  only(all.find((node) => node.classList.contains("on") || node.getAttribute("aria-pressed") === "true") ?? all[0]);
  for (const node of all) {
    node.addEventListener("focus", () => only(node));
    node.addEventListener("keydown", (e) => {
      const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] ?? [];
      if (dx === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      const [x, y, w, h] = boxOf(node);
      let [next, least] = [null, Infinity];
      for (const one of all) {
        const [x2, y2, w2, h2] = boxOf(one);
        // Across, it has to be in the same row. Up and down, it is the closest row and then the closest across.
        const ahead = dx ? (y2 === y ? dx * (x2 - x) : 0) : dy * (y2 - y);
        const aside = dx ? 0 : Math.max(0, x2 - x - w, x - x2 - w2);
        const far = 1000 * ahead + aside + Math.abs(x2 + w2 / 2 - x - w / 2) / 1000;
        if (ahead > 0 && h2 && h && far < least) [next, least] = [one, far];
      }
      next?.focus();
    });
  }
}

// Four squares with one filled in
const cornerOf = (x, y, corner) => [0, 1, 2, 3].map((i) => (
  svg("path", { d: `M${x + 8 * (i % 2) + 1} ${y + 8 * (i >> 1) + 1}h6v6h-6z`, class: `corner${i === corner ? " on" : ""}` })));

const paragraph = (textContent, className = "") => el("p", { textContent, className });

export function createSidebar({
  details,
  info,
  diagrams,
  machines = {},
  ramBox,
  getState,
  chipOf,
  hintedIn,
  boxTarget,
  actions,
}) {
  const hints = new WeakMap(); // from the elements in the sidebar
  const opened = new Map(); // what is open in the list of gates of each unit: { type, kind, shown }
  let squares = new Map(); // the squares of the grid in the sidebar, with the registers of each
  let boxes = []; // of the other diagrams there: [element, target]
  let still = null; // where the mouse was when the sidebar last changed, until it moves
  let tellState = null; // active state-machine description updater

  const hinting = (node, what) => {
    hints.set(node, what);
    return node;
  };

  function markLinks() {
    const { hint, picked } = getState();
    const shown = hint?.pick ?? picked;
    for (const link of details.querySelectorAll(".link")) link.classList.toggle("on", link.dataset.pick === shown);
  }

  // A stage can be in the diagram and also in the list or the numbers below it.
  function markSame() {
    const { at, hint, held } = getState();
    const { stage, lane } = hint?.target ?? {};
    const isStageTarget = (t) => t?.stage !== undefined && t.value === undefined && t.node === undefined;
    const isSame = (other) => isStageTarget(hint?.target) && isStageTarget(other) && other.stage === stage && (lane === undefined || other.lane === undefined || Number(other.lane) === lane);
    for (const g of diagrams[at.version]?.querySelectorAll(".part") ?? []) g.classList.toggle("hinted", isSame(g.dataset));
    const chip = chipOf();
    const isLit = (hint ?? held) && chip && hintedIn(chip);
    for (const [square, cells] of squares) square.classList.toggle("hinted", Boolean(isLit) && cells.some(isLit));
    const isHint = (target) => Boolean(hint?.target && target?.version) && same(scopeOf(hint.target), scopeOf(target));
    const role = (hint ?? held)?.role; // of all of the squares in some rows
    const isInRole = ({ node }) => role !== undefined && node !== undefined && !isColumn(node) && roleOf(node) === role;
    for (const [box, target] of boxes) box.classList.toggle("hinted", isHint(target) || isInRole(target));
    for (const node of info.querySelectorAll("li, .choices button")) node.classList.toggle("hinted", isSame(hints.get(node)?.target ?? {}) || isHint(hints.get(node)?.target));
  }

  function markDiagram() {
    const { at } = getState();
    if (!hasDiagram(at)) return;
    const chip = chipOf();
    const group = at.trace ? groupOf(chip, at.cell) : at;
    for (const g of diagrams[at.version].querySelectorAll(".part")) {
      const { stage } = g.dataset;
      const lane = g.dataset.lane === undefined ? undefined : Number(g.dataset.lane);
      const isOn = stage === group.stage && (lane === undefined || !(group.lane >= 0) || lane === group.lane);
      const target = boxTarget(stage, lane);
      const isJump = Boolean(at.block) && !isOn && !isStrictAncestor(at, target);
      g.classList.toggle("on", isOn);
      g.classList.toggle("jump", isJump);
      const rect = g.querySelector("rect");
      if (rect) {
        const color = mix(COLORS.stages[stage], lane % 2 === 1 ? ODD : 1);
        if (isJump) {
          rect.style.fill = "";
          rect.style.setProperty("--c", color);
        } else {
          rect.style.removeProperty("--c");
          rect.style.fill = lane % 2 === 1 ? color : "";
        }
      }
    }
    const parts = [...diagrams[at.version].querySelectorAll(".part")];
    if (parts.length && !diagrams[at.version].contains(document.activeElement)) {
      const active = parts.find((g) => g.classList.contains("on")) ?? parts[0];
      for (const g of parts) g.setAttribute("tabindex", g === active ? 0 : -1);
    }
  }

  function syncHeld(held) {
    for (const node of info.querySelectorAll("[data-hold]")) node.setAttribute("aria-pressed", held?.key === node.dataset.hold);
    tellState?.(held);
    markSame();
  }

  function follow(target) {
    const { at } = getState();
    if (same(at, target)) actions.back();
    else if (isStrictAncestor(at, target)) actions.enter(target);
    else actions.jump(target);
  }

  const choices = (label, names, pick) => el("p", { className: "choices" }, label,
    ...[...names].map((name, i) => button(name, () => pick(i), `${label} ${name}`)));

  const switchTo = (version) => {
    const { at } = getState();
    if (!version) {
      if (at.version || at.part) actions.jump({});
      return;
    }
    if (at.version === version) {
      if (at.part || at.failed) actions.jump({ version });
      return;
    }
    const keepPart = at.part && (at.part !== RAM || version === "hls");
    actions.jump({ version, ...(keepPart && { part: at.part }) });
  };
  const modeButtons = [
    ["", "compare"],
    ["rtl", NAMES.rtl],
    ["hls", NAMES.hls],
  ].map(([version, label]) => {
    const node = button(label, () => switchTo(version));
    node.setAttribute("aria-pressed", !version);
    return [version, node];
  });
  const switcher = el("div", { className: "switcher" }, ...modeButtons.map(([, node]) => node));
  switcher.setAttribute("role", "group");
  switcher.setAttribute("aria-label", "Layout view");
  details.replaceChildren(switcher, info);

  function syncSwitcher() {
    const { at } = getState();
    for (const [version, node] of modeButtons) {
      const isOn = version ? at.version === version : !at.version;
      node.setAttribute("aria-pressed", isOn);
      if (version && isOn && at.part) node.setAttribute("title", `Show all of ${NAMES[version]}`);
      else node.removeAttribute("title");
    }
  }

  function path() {
    const { at } = getState();
    if (!at.version) return el("div", { className: "path" }, el("span", { className: "name", tabIndex: -1, textContent: at.part }));
    const { cell } = at;
    const chip = chipOf();
    const steps = levelsBelow(chip, at).slice(1).map((level) => [nameOf(chip, level), level]);
    if (cell !== undefined) steps.push([shortName(chip, cell), at]);
    if (!steps.length) return null;
    const last = steps.pop()[0];
    return el("div", { className: "path" },
      ...steps.flatMap(([name, target]) => [button(name, () => actions.jump(target)), "/"]),
      el("span", { className: "name", tabIndex: -1, textContent: last }));
  }

  const about = (part, version) => paragraph(`${version}: ${PARTS[part][version]}`);

  // A button for each cell at the other end of a wire
  function ends(chip, cells) {
    const { at } = getState();
    const few = cells.slice(0, 6).map(({ cell, pin }) => button(`${kindOf(chip, cell).name.split("_")[0]} ${pin}`, () => (
      actions.jump({ ...homeOf(chip, at.version, cell), cell })), `Go to ${labelOf(chip, cell)}, pin ${pin}`));
    return cells.length > few.length ? [...few, `and ${number(cells.length - few.length)} more`] : few;
  }

  // The logic diagram of some cells, with what is under the pointer written below it
  function logicOf({ roots, cells, after, text, label, names, says, labels, widest }) {
    const { at } = getState();
    const chip = chipOf();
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
  function outputsOf(chip, cell, limit = 4) {
    const { at } = getState();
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
  function drawCell(chip, cell) {
    return logicOf({ roots: [cell], cells: new Set([cell]), after: outputsOf(chip, cell, 4), text: "\u00a0", label: "Logic diagram" });
  }

  // All of the gates in a small group. It ends at the ones that don't go to others in it.
  function drawGroup() {
    const { at } = getState();
    if (at.node === undefined) return [];
    const chip = chipOf();
    const cells = new Set();
    for (let cell = 0; cell < chip.count; cell += 1) if (holds(chip, at, cell)) cells.add(cell);
    const roots = endsOf(chip, cells);
    const after = new Map(roots.map((cell) => [cell, outputsOf(chip, cell, roots.length > 1 ? 2 : 4)]));
    return logicOf({ roots, cells, after, text: "\u00a0", label: "Logic diagram" });
  }

  // The gates of one bit or group in an adder, since the others repeat them
  const drawSlices = () => slicesOf(chipOf(), getState().at, signalOf, valuesOf(chipOf(), getState().at)?.[getState().at.value]).flatMap((slice) => logicOf({ ...slice, widest: 440, label: "Logic diagram of one part" }));

  // One bit of a counter or a value
  function drawTypical() {
    const { at } = getState();
    const { value } = at;
    const chip = chipOf();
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
    return logicOf({ roots: [root], cells: ownGates(chip, root), text, label: "Logic diagram of one bit" });
  }

  function describeCell(cell = selectedCellOf(chipOf(), getState().at)) {
    const { at } = getState();
    const chip = chipOf();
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
        ? ends(chip, [{ cell: source, pin: pinsOf(chip, source).find((pin) => pin.net === net && pin.output).name }])
        : [isStored ? ram : ""];
      const what = { pick: `net ${name}` };
      list.append(hinting(el("dt", { textContent: name }), what), hinting(el("dd", { className: output ? "output" : "" },
        output ? "to " : "from ", ...(output ? [...ends(chip, others), ...(isStored ? [ram] : [])] : from), ...port), what));
    }
    return [
      ...(kind.register ? [el("p", {}, el("code", { textContent: signalOf(chip, cell) }))] : []),
      paragraph(`${kind.name}: ${gateName(kind.name)}, ${squareMicrons(kind.width * HEIGHT)}\u00a0µm²`),
      ...drawCell(chip, cell),
      el("output", { className: kind.parts.length ? "readout tall" : "readout" }),
      drawSchematic(kind, chip.turn[cell]),
      list,
      ...(kind.register ? [el("p", {}, button("trace what feeds it", () => actions.enter(traceTargetOf(chip, at))))] : []),
    ];
  }

  function describePick(kind, pick) {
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

  function describeTrace(target) {
    const chip = chipOf();
    const { at } = getState();
    const { gates, registers, outside } = feeding(chip, target.cell);
    const sources = [registers.size && plural(registers.size, "register"), outside && `${plural(outside, "signal")} from outside`]
      .filter(Boolean).join(" and ");
    return [
      el("p", {}, el("code", { textContent: signalOf(chip, target.cell) })),
      paragraph(gates.size ? `Depends on ${sources}, through ${plural(gates.size, "gate")}.` : `Comes directly from ${sources}.`),
      ...(at.trace && at.cell === target.cell ? [el("p", {}, button("show the register", actions.back))] : []),
    ];
  }

  // A button that keeps something lit
  function holding(name, what) {
    const { held } = getState();
    const node = button(name, () => actions.hold(what), `Keep ${name} lit`);
    node.setAttribute("aria-pressed", held?.key === what.key);
    node.dataset.hold = what.key;
    return node;
  }

  // What the gates in part of an adder do, with the colors that they have in the layout
  function listRoles(chip, cells, row, head) {
    const { at } = getState();
    const roles = Map.groupBy(cells, (cell) => roleIn(chip, cell));
    return el("ul", {}, head, ...[...roles].sort(([a], [b]) => (a === OTHER_ROLE) - (b === OTHER_ROLE) || a - b).map(([role, some]) => {
      const area = some.reduce((sum, cell) => sum + kindOf(chip, cell).width * HEIGHT, 0);
      const color = role === OTHER_ROLE ? OTHER : COLORS.blocks[role];
      const what = { key: `role ${role}`, role };
      return row(holding(roleName(role, at.stage, at.value), what), { count: some.length, area }, { color, strength: 1 }, what);
    }));
  }

  // The types of gates in a unit. One can be opened at a time, for the kinds of gates of that type and
  // then the gates, which are numbered from the top. Registers have names, so they go by word and bit.
  function listGates(chip, counts, head) {
    const { at } = getState();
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

  // One line about what is selected
  function aboutThis(target = getState().at) {
    const chip = chipOf();
    const { version, part, block, stage, lane, value, node } = target;
    if (!part) return CHIPS[version];
    if (block === undefined) return PARTS[part][NAMES[version]];
    if (node !== undefined) return aboutNode(node, target, bitOffset(target));
    if (value !== undefined) {
      const unit = unitsOf(chip, target)?.[value];
      return `${unit.about ?? ""}${unit.isRest ? feedsOf(chip, target) : ""}`;
    }
    if (lane === SHARED) return `${SHARED_LOGIC}${feedsOf(chip, target)}`;
    if (stage) {
      const text = STAGES[stage][lane === undefined ? 1 : 3] ?? STAGES[stage][1];
      return text[`${version} ${part}`] ?? text[version] ?? text;
    }
    return `${blockOf(target)[1]}${blockOf(target)[2] && blockOf(target)[0] === "shared logic" ? feedsOf(chip, target) : ""}`;
  }

  // The diagram of the counters, with the cell count and area of each counter shown on hover
  function countersWithRest() {
    const { at } = getState();
    const plan = countersOf(at);
    if (!plan?.boxes.some(({ to }) => to)) return plan;
    const chip = chipOf();
    const all = childrenOf(chip, { ...scopeOf(at), value: undefined, node: undefined });
    const say = ({ name, count, area }) => `${name[0].toUpperCase()}${name.slice(1)}: ${plural(count, "cell")}, ${squareMicrons(area)}\u00a0µm²`;
    const boxesWithSay = plan.boxes.map((box) => {
      if (!box.to) return box;
      const found = all.find(({ target }) => target.value === box.to.value);
      return found ? { ...box, say: say(found) } : box;
    });
    return { ...plan, boxes: boxesWithSay };
  }

  // The rows of a grid, which can be kept lit
  function holdRows() {
    const { at } = getState();
    const { version, part, block } = at;
    const lanes = new Map(chipOf().groups.filter((group) => isInRow(part, block, group)).map((group) => [group.lane, group.stage]));
    if (!isDirect(at) || !lanes.size) return [];
    const nodes = [...lanes].sort(([a], [b]) => a - b).map(([lane, stage]) => {
      const what = { key: `row ${lane}`, target: { version, part, block, stage, lane } };
      const node = hinting(holding(`row ${lane + 1}`, what), what);
      node.textContent = lane + 1;
      return node;
    });
    return [el("p", { className: "choices" }, "row", ...nodes)];
  }
  const isInRow = (part, block, group) => group.part === part && group.block === block && group.stage === "row" && group.lane !== SHARED;

  // The color that something has in the layout, or its own if that isn't one level in
  function colorIn(chip, target) {
    const { at } = getState();
    const isBeside = at.part !== undefined && (target.part !== at.part || (at.block !== undefined && target.block !== at.block));
    if (isBeside) return mix(COLORS.parts[target.part], 1);
    const collapsed = at.block === undefined && target.block !== undefined && !isFlattenedBlock(at.version, target.part, target.block);
    const { color, strength } = paintOf(chip, collapsed ? { version: at.version, part: target.part, block: target.block } : target);
    return mix(color, strength);
  }

  const drawDiagram = () => {
    const { at } = getState();
    if (at.node !== undefined) return [];
    return at.part === "clock" ? drawTrees() : drawPlan(isAdder(at) ? adderPlan(chipOf(), at) : diagramOf(at));
  };

  function drawPlan(plan) {
    if (!plan) return [];
    const { at, held } = getState();
    const chip = chipOf();
    const { version, part, block, stage, lane } = at;
    const readout = plan.boxes.some(({ say, ports, hold }) => say || ports || hold) ? el("p", { className: "spot", textContent: plan.text ?? "\u00a0" }) : null;
    const markerId = `ah-flow-${++markerSeq}`;
    const arrow = svg("marker", { id: markerId, viewBox: "0 0 8 8", refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" }, svg("path", { d: "M0 0L8 4L0 8z", class: "arrow" }));
    const picture = svg("svg", { class: "fig stages", viewBox: `0 0 ${WIDTH} ${plan.height}`, role: "group", "aria-label": plan.label }, svg("defs", {}, arrow));
    for (const { x, y, w, h } of plan.frames ?? []) picture.append(svg("rect", { x, y, width: w, height: h, rx: 3, class: "frame" }));
    for (const item of plan.wires ?? []) {
      const [d, cls] = Array.isArray(item) ? item : [item, ""];
      picture.append(svg("path", { d, class: cls ? `wire ${cls}` : "wire" }));
    }
    for (const item of plan.arrows) {
      const [d, cls] = Array.isArray(item) ? item : [item, ""];
      picture.append(svg("path", { d, class: cls ? `wire ${cls}` : "wire", "marker-end": `url(#${markerId})` }));
    }
    const word = (x, y, text, attrs) => {
      const node = svg("text", { x, y, "text-anchor": "middle", ...attrs });
      node.textContent = text;
      return node;
    };
    for (const [x, y, text, anchor = "middle", cls = ""] of plan.words ?? []) picture.append(word(x, y, text, { class: cls ? `muted ${cls}` : "muted", "text-anchor": anchor }));
    for (const { x, y, w, h, label } of plan.ghosts ?? []) {
      picture.append(svg("g", { class: "ghost" }, svg("rect", { x, y, width: w, height: h, rx: 1.5 }), word(x + w / 2, y + h / 2 + 4, label)));
    }
    const markOf = (kind, x, y, w, h) => {
      if (kind === "reg") {
        const cy = y + h / 2;
        const s = h <= 16 ? 3 : 3.5;
        return [svg("path", { class: "clk", d: `M${x + 1} ${cy - s}L${x + 1 + s + 0.5} ${cy}L${x + 1} ${cy + s}` })];
      }
      if (kind === "pipe") return [svg("path", { class: "pipe", d: `M${x + 1} ${y + h - 2}H${x + w - 1}` })];
      return [];
    };
    for (const { x, y, w, h, label, to, kind, role: boxRole, corner, signal, ports, hold, say, flop, cell: only, isNumber } of plan.boxes) {
      const tx = x + w / 2 + (kind === "reg" && w <= 56 ? 2 : 0);
      if ((ports || hold) && !to) {
        let matched;
        let key;
        let color;
        if (ports) {
          matched = new Set();
          for (const cell of membersOf(chip, at)) {
            if (pinsOf(chip, cell).some((pin) => pin.output && chip.port[pin.net] >= 0 && ports.test(chip.ports[chip.port[pin.net]]))) {
              matched.add(cell);
            }
          }
          key = label;
          color = COLORS.parts.control;
        } else {
          matched = new Set(hold.cells);
          key = hold.key;
          color = COLORS.blocks[hold.role];
        }
        const what = { key, cells: matched };
        const rect = svg("rect", { x, y, width: w, height: h });
        rect.style.setProperty("--c", color);
        const box = svg("g", { class: "part hold" }, rect, ...markOf(kind, x, y, w, h), word(tx, y + h / 2 + 4, label));
        box.setAttribute("aria-pressed", held?.key === what.key);
        box.dataset.hold = what.key;
        const holdLabel = `Keep ${label} lit`;
        const hoverText = say ?? holdLabel;
        press(box, holdLabel, () => actions.hold(what));
        if (readout) {
          for (const type of ["pointerenter", "focus"]) box.addEventListener(type, () => { readout.textContent = hoverText; });
          for (const type of ["pointerleave", "blur"]) box.addEventListener(type, () => { readout.textContent = plan.text ?? "\u00a0"; });
        }
        picture.append(hinting(box, what));
        continue;
      }
      if (!to) {
        const cell = only ?? (signal && cellOf(chip, signal));
        const isBit = !label;
        const home = cell !== undefined && homeOf(chip, version, cell);
        const isBeside = home && home.part === part && home.block === block;
        const isColored = isBeside && !unitsOf(chip, home)?.[home.value]?.isRest;
        const isChild = cell !== undefined && isStrictAncestor(at, { ...home, cell });
        const isOn = cell !== undefined && boxRole === undefined && at.value !== undefined && holds(chip, at, cell);
        const isJump = cell !== undefined && !isChild && !isOn;
        const showUnit = cell === undefined || (!isJump && !isColored && boxRole === undefined);
        const box = svg("g", { class: `part${showUnit ? " unit" : ""}${isJump ? " jump" : ""}${isBit ? " bit" : ""}${isOn ? " on" : ""}${isNumber ? " number" : ""}${cell === undefined ? " none" : ""}` }, svg("rect", { x, y, width: w, height: h }), ...markOf(kind, x, y, w, h), word(tx, y + h / 2 + (isNumber ? 3 : 4), label));
        if (readout && say) {
          for (const type of ["pointerenter", "focus"]) box.addEventListener(type, () => { readout.textContent = say; });
          for (const type of ["pointerleave", "blur"]) box.addEventListener(type, () => { readout.textContent = plan.text ?? "\u00a0"; });
        }
        if (cell !== undefined) {
          const aria = say ? (isJump && !isBit ? `Jump to ${label}. ${say}` : say) : (isJump && !isBit ? `Jump to ${label}` : label || "Cell");
          press(box, aria, () => follow({ ...home, cell }));
          hinting(box, { cells: new Set([cell]) });
          const role = boxRole ?? chip.adderOf.get(cell)?.role; // which has its own color in the layout
          const fill = role !== undefined && role !== OTHER_ROLE ? COLORS.blocks[role] : home.value === undefined ? COLORS.gates.register : colorIn(chip, home);
          if (isJump) box.firstChild.style.setProperty("--c", isBeside ? fill : colorIn(chip, home));
          else if (isColored || boxRole !== undefined) box.firstChild.style.fill = fill;
        }
        if (flop !== undefined) box.dataset.flop = flop;
        picture.append(box);
        continue;
      }
      // A unit is in what is selected, and a block or part isn't.
      const target = { version, part, ...((to.value !== undefined || to.node !== undefined) && to.part === undefined && { block, stage, lane }), ...to };
      const rect = svg("rect", { x, y, width: w, height: h });
      const isOn = depthOf(at) >= depthOf(target) && isWithin(at, target);
      const isChild = isStrictAncestor(at, target);
      const isJump = !isChild && !isOn;
      const boxColor = boxRole !== undefined ? COLORS.blocks[boxRole] : colorIn(chip, target);
      if (isJump) rect.style.setProperty("--c", boxColor);
      else rect.style.fill = boxColor;
      const box = svg("g", { class: `part${isJump ? " jump" : ""}${isOn ? " on" : ""}${label ? "" : " bit"}${isNumber ? " number" : ""}` }, rect, ...markOf(kind, x, y, w, h), word(tx, corner === undefined ? y + h / 2 + (isNumber ? 3 : 4) : y + 15, label));
      if (corner !== undefined) box.append(...cornerOf(x + w / 2 - 8, y + 20, corner));
      const targetName = nameOf(chip, target);
      const where = target.part !== at.part ? ` (in ${target.part})` : "";
      const ariaLabel = same(at, target) ? `Back out of ${targetName}` : isJump ? `Jump to ${targetName}${where}` : targetName;
      press(box, ariaLabel, () => follow(target));
      if (say) {
        const hoverText = say;
        for (const type of ["pointerenter", "focus"]) box.addEventListener(type, () => { readout.textContent = hoverText; });
        for (const type of ["pointerleave", "blur"]) box.addEventListener(type, () => { readout.textContent = plan.text ?? "\u00a0"; });
      }
      boxes.push([box, target]);
      picture.append(hinting(box, { target }));
    }
    return [picture, ...(readout ? [readout] : [])];
  }

  // The names of the registers in some cells, with the largest first
  function listOf(chip, cells) {
    const { at } = getState();
    const found = new Map();
    for (const cell of cells) {
      if (!kindOf(chip, cell).register) continue;
      const home = homeOf(chip, at.version, cell);
      const isHere = home.part === at.part;
      const isUnit = isHere && isNamed(chip, home);
      const isValue = home.value !== undefined && unitsOf(chip, home)[home.value].isValue;
      if (!isUnit && isHere && ((home.value !== undefined && !isValue) || home.block === at.block)) continue;
      const name = nameOf(chip, isUnit ? home : { version: at.version, part: home.part, block: home.block });
      found.set(name, { isUnit, count: (found.get(name)?.count ?? 0) + 1 });
    }
    if (!found.size) return "";
    // Counters are small but say more than a few registers of something else.
    const most = Math.max(...[...found.values()].map(({ count }) => count));
    const rank = ({ isUnit, count }) => (count >= most / 10 ? 2 : isUnit ? 1 : 0);
    const names = [...found].sort(([, a], [, b]) => rank(b) - rank(a) || b.count - a.count).map(([name]) => name);
    const some = names.length > 5 ? [...names.slice(0, 4), `${names.length - 4} others`] : names;
    return some.length < 3 ? some.join(" and ") : `${some.slice(0, -1).join(", ")}, and ${some.at(-1)}`;
  }

  function rewriteMarkers(picture) {
    for (const marker of picture.querySelectorAll("marker[id]")) {
      const oldId = marker.id;
      const newId = `ah-machine-${++markerSeq}`;
      marker.id = newId;
      for (const attr of ["marker-start", "marker-mid", "marker-end"]) {
        for (const elWithMarker of picture.querySelectorAll(`[${attr}="url(#${CSS.escape(oldId)})"]`)) {
          elWithMarker.setAttribute(attr, `url(#${newId})`);
        }
      }
    }
  }

  function drawMachine(text) {
    const { at, held } = getState();
    const plan = machineOf(at);
    if (!plan) return [];
    const chip = chipOf();
    const { version, part, block, lane } = at;
    // All of the descriptions are in the same place, so that there is always room for the longest one.
    const readout = el("div", { className: "about" }, paragraph(text, "on"));
    const { key, notes = {} } = plan;
    const controlled = chip.states?.[`${part} ${block}${lane === undefined ? "" : ` ${lane}`}`];
    const sourceSvg = machines[key];
    if (!sourceSvg || !controlled) return [];
    const picture = sourceSvg.cloneNode(true);
    rewriteMarkers(picture);
    const shown = [...picture.querySelectorAll(".node")];
    const bits = version === "rtl" ? countersOf(at).boxes.filter(({ flop }) => flop !== undefined).length : 0;
    // Describe a state and show its flip-flops, or go back to the text for all of it
    const tell = (state) => {
      for (const line of readout.children) line.classList.toggle("on", line.textContent === (state?.says ?? text));
      for (const square of info.querySelectorAll("[data-flop]")) {
        const { flop } = square.dataset;
        square.classList.toggle("clear", Boolean(state) && !state.isSet(version === "rtl" ? Number(flop) : flop));
        square.classList.toggle("set", Boolean(state?.isSet(version === "rtl" ? Number(flop) : flop)));
      }
    };
    tellState = tell;
    shown.forEach((node, i) => {
      const { state: name, about: aboutText } = node.dataset;
      for (const attribute of ["aria-pressed", "tabindex", "role"]) node.removeAttribute(attribute);
      node.classList.remove("on");
      const cells = controlled[name];
      const isReady = version === "rtl" && i === 0 && cells.size > 0;
      const code = version === "rtl" ? ` (${i.toString(2).padStart(bits, "0")})` : "";
      const listed = cells.size ? listOf(chip, cells) : "";
      const says = `${name}${code}: ${notes[name] ?? aboutText}${isReady ? (block === "dram-reader" ? " Tells the image row control that it is ready." : " Sets the ready signal.") : listed ? ` Controls ${listed}.` : ""}`;
      readout.append(paragraph(says));
      const isSet = (flop) => (version === "rtl" ? Boolean((i >> flop) & 1) : flop === name);
      const state = { key: name, state: name, cells, says, isSet };
      for (const type of ["pointerenter", "focus"]) node.addEventListener(type, () => tell(state));
      for (const type of ["pointerleave", "blur"]) node.addEventListener(type, () => tell(getState().held));
      if (!cells.size) {
        node.classList.add("none");
        node.setAttribute("tabindex", "0");
        node.setAttribute("aria-label", name);
        return;
      }
      press(node, name, () => actions.hold(state));
      node.setAttribute("aria-pressed", held?.key === name);
      node.dataset.hold = name;
      hinting(node, { state: name, cells });
    });
    return [picture, readout];
  }

  // The buffers of the clock and reset, as wide as the number of flip-flops that each leads to, with
  // the ones it drives below it. Small neighboring buffers are grouped so none are dropped.
  function drawTrees() {
    const { at } = getState();
    const chip = chipOf();
    const trees = treesOf(chip);
    const total = `${PARTS.clock[NAMES[at.version]]} One buffer can only drive so many others, so it takes several levels of them.`;
    const readout = paragraph(total, "about");
    const INDENT_TREE = 16;
    const BAR_W = GRID - INDENT_TREE;
    const MIN_ONE = 2.2;
    const HIGH = 14;
    const countBuffers = (nodes) => nodes.reduce((sum, node) => sum + 1 + countBuffers(node.children), 0);
    const pictures = Object.entries(trees).map(([name, tree]) => {
      const totalBufs = countBuffers(tree);
      let deepest = 0;
      let clusterSeq = 0;
      const picture = svg("svg", { class: "tree", role: "group", "aria-label": `The ${name} buffers, from the ${name} pin at the top to the ones that drive flip-flops at the bottom` });
      const bindReadout = (rect, description) => {
        for (const type of ["pointerenter", "focus"]) rect.addEventListener(type, () => { readout.textContent = description; });
        for (const type of ["pointerleave", "blur"]) rect.addEventListener(type, () => { readout.textContent = total; });
      };
      const place = (nodes, startX, spanW, level) => {
        const sumFlops = nodes.reduce((sum, node) => sum + node.size, 0);
        if (!sumFlops || !nodes.length) return;
        deepest = Math.max(deepest, level + 1);
        let x = startX;
        let cluster = [];
        let cx = x;
        let cw = 0;
        const flush = () => {
          if (!cluster.length) return;
          if (cluster.every(({ size }) => !size)) {
            cluster = [];
            return;
          }
          const partCounts = {};
          let flops = 0;
          const cells = new Set();
          const kids = [];
          for (const node of cluster) {
            flops += node.size;
            partCounts[node.part] = (partCounts[node.part] ?? 0) + node.size;
            for (const cell of branchOf(node)) cells.add(cell);
            for (const child of node.children) kids.push(child);
          }
          const [part, most] = Object.entries(partCounts).sort((a, b) => b[1] - a[1])[0] ?? ["clock", 0];
          const share = flops ? most / flops : 0;
          const description = cluster.length === 1
            ? `Level ${level + 1}: leads to ${plural(flops, "flip-flop")}${share < 0.995 ? `, ${Math.round(100 * share)}% of them` : ", all"} in ${part}.`
            : `Level ${level + 1}: ${plural(cluster.length, "buffer")} leading to ${plural(flops, "flip-flop")}${share < 0.995 ? `, ${Math.round(100 * share)}% of them` : ", all"} in ${part}.`;
          const rect = svg("rect", { ...(cluster.length > 1 && { class: "cluster" }), x: cx, y: level * HIGH, width: Math.max(1.2, cw - (cw > 3 ? 0.8 : 0.2)), height: HIGH - 1, fill: COLORS.parts[part] });
          if (cluster.length === 1) {
            const [{ cell }] = cluster; // which is empty by the time of a click
            hinting(rect, { tree: cluster[0] });
            press(rect, description, () => actions.enter({ version: at.version, part: "clock", cell }));
          } else {
            hinting(rect, { cells });
            const what = { key: `tree-${name}-${level}-${++clusterSeq}`, cells };
            rect.setAttribute("aria-pressed", getState().held?.key === what.key);
            rect.dataset.hold = what.key;
            press(rect, description, () => actions.hold(what));
          }
          bindReadout(rect, description);
          picture.append(rect);
          if (kids.length) place(kids, cx, cw, level + 1);
          cluster = [];
          cw = 0;
        };
        for (const node of nodes) {
          const width = (spanW * node.size) / sumFlops;
          if (width >= MIN_ONE) {
            flush();
            const description = `Level ${level + 1}: leads to ${plural(node.size, "flip-flop")}${node.share < 0.995 ? `, ${Math.round(100 * node.share)}% of them` : ", all"} in ${node.part}.`;
            const rect = svg("rect", { x, y: level * HIGH, width: Math.max(0.8, width - (width > 4 ? 1 : 0.3)), height: HIGH - 1, fill: COLORS.parts[node.part] });
            hinting(rect, { tree: node });
            press(rect, description, () => actions.enter({ version: at.version, part: "clock", cell: node.cell }));
            bindReadout(rect, description);
            picture.append(rect);
            if (node.children.length) place(node.children, x, width, level + 1);
          } else {
            if (cluster.length && cluster[0].part !== node.part && cw >= MIN_ONE) flush();
            if (!cluster.length) cx = x;
            cluster.push(node);
            cw += width;
          }
          x += width;
        }
        flush();
      };
      place(tree, INDENT_TREE, BAR_W, 0);
      for (let level = 0; level < deepest; level += 1) {
        const label = svg("text", { x: INDENT_TREE - 4, y: level * HIGH + HIGH - 4, "text-anchor": "end" });
        label.textContent = String(level + 1);
        picture.append(label);
      }
      moveWithArrows(picture.querySelectorAll("[role=button]"));
      picture.setAttribute("viewBox", `0 0 ${GRID} ${deepest * HIGH}`);
      return el("div", {}, el("span", { textContent: `${name} (${plural(totalBufs, "buffer")}, ${deepest} levels)` }), picture);
    });
    return [el("div", { className: "grids trees" }, ...pictures), readout];
  }

  // The registers of a block that holds pixels or kernels, with a square for each value. Selecting
  // one goes to its registers.
  function drawGrid() {
    const { at } = getState();
    const grid = gridOf(at);
    if (!grid) return [];
    const chip = chipOf();
    const { version, part, block, stage, lane, value } = at;
    const values = valuesOf(chip, at);
    const units = unitsOf(chip, at);
    // One of the copies has its own grid. All of them together only go to one of those.
    const one = grid.one && lane !== undefined && lane !== SHARED ? grid.one(lane) : null;
    const isCopies = Boolean(grid.one) && !one;
    const shown = one ? one.panels : grid.panels;
    const isNumbered = ({ rows, labels, isPlain }) => rows > 1 && !labels && !isPlain;
    const indent = shown[0].labels ? INDENT : shown.some(isNumbered) ? NUMBERS : 0;
    const most = one ? 34 : 22;
    const isTouch = globalThis.matchMedia?.("(pointer: coarse)").matches;
    const size = Math.max(isTouch ? TOUCH : 0, Math.min(most, Math.floor((GRID - indent) / ((!one && grid.across) || Math.max(...shown.map(({ columns }) => columns))))));
    const nameIn = one?.place ?? ((panel, row, column) => `${panel} ${row} ${column}`);
    const total = one ? one.total : grid.total;
    const readout = el("p", { className: "spot" });
    const wordsFor = (name) => {
      if (name === undefined) return total;
      const text = isCopies ? nameOf(chip, { version, part, block, ...units[name].of }) : one ? units[name].name : grid.say(...placeOfValue(name));
      return text[0].toUpperCase() + text.slice(1);
    };
    const tell = (name) => { readout.textContent = wordsFor(name); };
    const targetFor = (name) => (isCopies ? { version, part, block, ...units[name].of } : { version, part, block, ...(one && { stage, lane }), value: name });
    const open = (name) => {
      const target = targetFor(name);
      if (!isCopies && values[name].length === 1) {
        const only = values[name][0];
        actions.enter({ ...homeOf(chip, version, only), cell: only });
      } else follow(target);
    };
    const selected = values[value] && units[value].isValue ? value : undefined;
    const panels = shown.map(({ rows: high, columns, title, labels, headers, ticks, isPlain }, panel) => {
      const rowLabels = labels ?? (isNumbered({ rows: high, labels, isPlain }) ? Array.from({ length: high }, (_, i) => String(i + 1)) : null);
      const columnTicks = ticks ?? (isPlain || columns === 1 ? null : Array.from({ length: columns }, (_, i) => i + 1));
      const top = headers || columnTicks ? 12 : 0;
      const picture = svg("svg", { width: indent + columns * size, height: top + high * size, viewBox: `${-indent} ${-top} ${indent + columns * size} ${top + high * size}`, class: "grid", role: "group", "aria-label": title ?? total });
      if (headers) {
        headers.forEach((text, column) => {
          const label = svg("text", { class: "hdr", x: (column + 0.5) * size, y: -3, "text-anchor": "middle" });
          label.textContent = text;
          picture.append(label);
        });
      } else if (columnTicks) {
        for (const col1 of columnTicks) {
          const label = svg("text", { class: "hdr", x: (col1 - 0.5) * size, y: -3, "text-anchor": "middle" });
          label.textContent = String(col1);
          picture.append(label);
        }
      }
      for (let row = 0; row < high; row += 1) {
        if (rowLabels) {
          const label = svg("text", labels ? { x: -indent, y: (row + 0.75) * size } : { class: "hdr", x: -4, y: (row + 0.5) * size + 3, "text-anchor": "end" });
          label.textContent = rowLabels[row];
          picture.append(label);
        }
        for (let column = 0; column < columns; column += 1) {
          const name = nameIn(panel, row, column);
          const cells = values[name];
          const square = svg("rect", { x: column * size + 1, y: row * size + 1, width: size - 2, height: size - 2, class: `${cells ? "value" : "empty"}${name === selected ? " on" : ""}` });
          picture.append(square);
          if (!cells) continue;
          const paint = paintOf(chip, isCopies ? targetFor(name) : { version, part, block, value: name });
          square.style.fill = mix(paint.color, paint.strength);
          squares.set(square, cells);
          hinting(square, isCopies ? { target: targetFor(name) } : { cells: new Set(cells) });
          press(square, wordsFor(name), () => open(name));
          for (const type of ["pointerenter", "focus"]) square.addEventListener(type, () => tell(name));
          for (const type of ["pointerleave", "blur"]) square.addEventListener(type, () => tell(selected));
        }
      }
      return el("div", {}, ...(title ? [el("span", { textContent: title })] : []), picture);
    });
    tell(selected);
    for (const picture of panels) moveWithArrows(picture.querySelectorAll(".value"));
    return [el("div", { className: "grids" }, ...panels), readout];
  }

  // Text about what is selected, and what is in it
  function describeScope() {
    const { at } = getState();
    const chip = chipOf();
    const { version, part, value } = at;
    const counts = {};
    let [count, area] = [0, 0];
    for (let cell = 0; cell < chip.count; cell += 1) {
      if (!holds(chip, at, cell)) continue;
      const kind = kindOf(chip, cell);
      const type = gateGroup(kind.name);
      counts[type] ??= { count: 0, area: 0, cells: [] };
      counts[type].cells.push(cell);
      counts[type].count += 1;
      counts[type].area += kind.width * HEIGHT;
      count += 1;
      area += kind.width * HEIGHT;
    }
    const text = aboutThis();
    const children = childrenOf(chip, at);
    const head = el("li", { className: "head" }, el("span", { className: "count", textContent: "cells" }), el("span", { className: "area", textContent: "µm²" }));
    const swatchOf = ({ color, strength }) => {
      const swatch = el("span", { className: "key" });
      swatch.style.background = mix(color, strength);
      return swatch;
    };
    const row = (node, { count: n, area: size }, paint, what, className = "") => hinting(el("li", { className }, swatchOf(paint), node,
      el("span", { className: "count", textContent: number(n) }), el("span", { className: "area", textContent: squareMicrons(size) })), what);
    const open = (child, name = child.name, className = "") => {
      if (child.count === 1) {
        const only = child.target.value !== undefined ? valuesOf(chip, child.target)[child.target.value][0] : membersOf(chip, child.target)[0];
        return row(button(name, () => actions.enter({ ...homeOf(chip, version, only), cell: only })), child, child, { cell: only }, className);
      }
      return row(button(name, () => actions.enter(child.target)), child, child, { target: child.target }, className);
    };
    // The copies of something are in the diagram, so they are only lit together here.
    const kindRow = (kind, copies) => {
      const target = { ...scopeOf(at), stage: kind };
      const what = { key: `stage ${kind}`, target };
      const sum = (key) => copies.reduce((all, child) => all + child[key], 0);
      return [row(holding(STAGES[kind][0], what), { count: sum("count"), area: sum("area") }, { color: COLORS.stages[kind], strength: 1 }, what)];
    };
    const rowsOf = () => [...Map.groupBy(children, (child) => (hasDiagram(at) && child.target.lane !== undefined && child.target.value === undefined ? `stage ${child.target.stage}` : child))]
      .flatMap(([key, some]) => {
        if (typeof key === "string") return kindRow(some[0].target.stage, some);
        return [open(key)];
      });
    const hasRam = !part && version === "hls";
    const ramItem = () => {
      const target = { version, part: RAM };
      return hinting(el("li", {}, swatchOf(paintOf(chip, target)), button(RAM, () => actions.enter(target)), el("span", { className: "count", textContent: "–" }), el("span", { className: "area", textContent: squareMicrons(ramBox[2] * ramBox[3]) })), { target });
    };
    const buttons = (label, items) => {
      const line = choices(label, items.map(({ name }) => name), (i) => actions.enter(items[i].target));
      line.querySelectorAll("button").forEach((b, i) => hinting(b, items[i].target.cell === undefined ? { target: items[i].target } : { cell: items[i].target.cell }));
      return line;
    };
    const bits = (registers) => buttons("bit", registerBitsOf(chip, at, registers).map(([name, cell]) => ({ name: String(name), target: { ...scopeOf(at), cell } })));
    const counters = countersWithRest();
    const listOne = () => {
      const adderBits = isAdder(at) && value !== undefined && !unitsOf(chip, at)?.[value]?.isRest && at.node === undefined
        ? adderBitsOf(chip, at)
        : [];
      const bitStrip = adderBits.length ? [buttons("bit", adderBits)] : [];
      if (value !== undefined && !unitsOf(chip, at)[value].isRest) {
        const cells = valuesOf(chip, at)[value];
        if (cells.every((cell) => kindOf(chip, cell).register)) return [bits(cells)];
        if (unitsOf(chip, at)[value].isValue) {
          const { register, ...gates } = counts;
          return [bits(register.cells), listGates(chip, gates, head)];
        }
      }
      if (hasRoles(chip, at)) return [...bitStrip, listRoles(chip, Object.values(counts).flatMap(({ cells }) => cells), row, head)];
      if (gridOf(at) && children.length && children[0].target.value !== undefined) {
        const rest = children.filter(({ target }) => unitsOf(chip, target)[target.value].isRest);
        return [...holdRows(), ...(rest.length ? [el("ul", {}, head, ...rest.map((child) => open(child)))] : [])];
      }
      if (!hasDiagram(at) && children.length && children.every(({ target }) => target.lane !== undefined && target.value === undefined)) {
        const [, , one = STAGES[children[0].target.stage][0]] = STAGES[children[0].target.stage];
        return [buttons(one, children.map(({ target }) => ({ name: target.lane === SHARED ? "shared" : target.lane + 1, target })))];
      }
      if (children.length) return [el("ul", {}, head, ...rowsOf(), ...(hasRam ? [ramItem()] : []))];
      return [...bitStrip, listGates(chip, counts, head)];
    };
    const isShared = isSharedScope(chip, at);
    // The counters come first, so that they stay in place when the state machine isn't there.
    const machine = value === undefined || nameOf(chip, at) === "state" ? drawMachine(text) : [];
    return [
      ...(!isShared && hasDiagram(at) && !diagramOf(at) && !isAdder(at) ? [diagrams[version]] : []),
      ...(isShared ? [] : drawDiagram()),
      ...drawPlan(counters),
      ...machine,
      ...drawGroup(),
      ...(isShared ? [] : drawGrid()),
      ...drawSlices(),
      ...drawTypical(),
      // The state machines and the clock have it below their diagrams, where it can change.
      ...(text && part !== "clock" && !machine.length ? [paragraph(text)] : []),
      paragraph(`${plural(count, "cell")}, ${squareMicrons(area)}\u00a0µm²${hasRam ? " without the RAM" : ""}`, "numbers"),
      ...listOne(),
    ];
  }

  function describe() {
    const { at } = getState();
    const { version, part } = at;
    const chip = chipOf();
    if (!part && !version) return [];
    const way = path();
    const head = way ? [way] : [];
    if (!version) return [...head, ...Object.keys(PARTS[part]).map((name) => about(part, name))];
    if (at.failed) return [...head, paragraph("The cells could not be loaded.")];
    if (!chip) return [...head, paragraph("Loading…", "numbers")];
    if (at.trace) return [...head, ...describeTrace(at)];
    if (part === RAM) return [...head, paragraph(PARTS[RAM].HLS), paragraph(`${ramBox[2].toFixed(0)} × ${ramBox[3].toFixed(0)}\u00a0µm, ${plural(chip.ram.size, "wire")}`, "numbers")];
    const onlyCell = selectedCellOf(chip, at);
    // The grid or counters shouldn't move when the path gets longer.
    way?.classList.toggle("tall", onlyCell < 0 && Boolean(gridOf(at) ?? countersOf(at)));
    return [...head, ...(onlyCell < 0 ? describeScope() : describeCell(onlyCell))];
  }

  function render(mouse) {
    const focused = info.contains(document.activeElement);
    squares = new Map();
    boxes = [];
    tellState = null;
    syncSwitcher();
    info.replaceChildren(...describe());
    // A grid that is too wide for a touchscreen starts where the selected value is.
    for (const square of info.querySelectorAll(".grid .on")) {
      const box = square.closest(".grids > div");
      if (box?.scrollWidth > box?.clientWidth) box.scrollLeft = Number(square.getAttribute("x")) - box.clientWidth / 2;
    }
    if (focused) info.querySelector(".name")?.focus({ preventScroll: true });
    if (chipOf()) markDiagram();
    markSame();
    still = mouse;
    details.classList.add("still");
  }

  const spotOf = (e) => `${e.clientX} ${e.clientY}`;
  // Also for the keyboard. What comes up below the mouse after a click isn't lit until the mouse moves.
  for (const type of ["pointerover", "pointermove", "focusin"]) {
    details.addEventListener(type, (e) => {
      if (e.pointerType && e.pointerType !== "mouse") return;
      if (e.pointerType) {
        if (spotOf(e) === still || (type === "pointermove" && still === null)) return;
        still = null;
        details.classList.remove("still");
      }
      const link = e.target.closest(".link");
      const box = e.target.closest(".stages .part[data-stage]");
      const { stage, lane } = box?.dataset ?? {};
      let node = e.target;
      while (node && node !== details && !hints.has(node)) node = node.parentNode;
      if (link) actions.showHint({ pick: link.dataset.pick });
      else if (box) actions.showHint({ target: boxTarget(stage, lane === undefined ? undefined : Number(lane)) });
      else actions.showHint(hints.get(node) ?? null);
    });
  }
  details.addEventListener("pointerleave", () => actions.showHint(null));
  details.addEventListener("focusout", (e) => {
    if (!details.contains(e.relatedTarget)) actions.showHint(null);
  });
  details.addEventListener("click", (e) => {
    const link = e.target.closest(".link");
    if (link) actions.pick(link.dataset.pick);
  });
  details.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    const link = e.target.closest("g.link");
    if (!link) return;
    e.preventDefault();
    actions.pick(link.dataset.pick);
  });

  return {
    render,
    markLinks,
    markSame,
    syncHeld,
    setReadout: (kind, picked) => {
      const readout = details.querySelector(".readout");
      if (readout) readout.textContent = describePick(kind, picked);
    },
  };
}
