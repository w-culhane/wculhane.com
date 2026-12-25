// Sidebar DOM/SVG orchestrator and interaction handlers for the CNN accelerator layout viewer.
import { el } from "/js/dom.js";
import { button } from "/js/viewer.js";
import { adderPlan } from "./cnn-adder-plans.js";
import { aboutNode, adderBitsOf, bitOffset, isAdder, isColumn, roleOf } from "./cnn-adders.js";
import { COLORS } from "./cnn-colors.js";
import { countersOf, diagramOf } from "./cnn-diagrams.js";
import { groupOf, HEIGHT, kindOf } from "./cnn-gates.js";
import { gridOf } from "./cnn-grids.js";
import {
  blockOf,
  childrenOf,
  feedsOf,
  hasDiagram,
  hasRoles,
  holds,
  homeOf,
  isDirect,
  isFlattenedBlock,
  isSharedScope,
  isStrictAncestor,
  levelsBelow,
  membersOf,
  nameOf,
  NAMES,
  number,
  ODD,
  paintOf,
  plural,
  RAM,
  registerBitsOf,
  same,
  scopeOf,
  selectedCellOf,
  SHARED,
  shortName,
  squareMicrons,
  unitsOf,
  valuesOf,
} from "./cnn-layout-model.js";
import { CHIPS, gateGroup, PARTS, SHARED_LOGIC, STAGES } from "./cnn-layout-text.js";
import { mix } from "./cnn-shades.js";
import {
  describeCell,
  describePick,
  describeTrace,
  drawGroup,
  drawSlices,
  drawTypical,
  listGates,
  listRoles,
} from "./cnn-sidebar-cell.js";
import { countersWithRest, drawMachine } from "./cnn-sidebar-machine.js";
import { drawGrid, drawPlan, drawTrees, holding, moveWithArrows, paragraph } from "./cnn-sidebar-widgets.js";

export { moveWithArrows };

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

  // The rows of a grid, which can be kept lit
  const isInRow = (part, block, group) => group.part === part && group.block === block && group.stage === "row" && group.lane !== SHARED;
  function holdRows() {
    const { at, held } = getState();
    const { version, part, block } = at;
    const lanes = new Map(chipOf().groups.filter((group) => isInRow(part, block, group)).map((group) => [group.lane, group.stage]));
    if (!isDirect(at) || !lanes.size) return [];
    const nodes = [...lanes].sort(([a], [b]) => a - b).map(([lane, stage]) => {
      const what = { key: `row ${lane}`, target: { version, part, block, stage, lane } };
      const node = hinting(holding(held, actions, `row ${lane + 1}`, what), what);
      node.textContent = lane + 1;
      return node;
    });
    return [el("p", { className: "choices" }, "row", ...nodes)];
  }

  // The color that something has in the layout, or its own if that isn't one level in
  function colorIn(chip, target) {
    const { at } = getState();
    const isBeside = at.part !== undefined && (target.part !== at.part || (at.block !== undefined && target.block !== at.block));
    if (isBeside) return mix(COLORS.parts[target.part], 1);
    const collapsed = at.block === undefined && target.block !== undefined && !isFlattenedBlock(at.version, target.part, target.block);
    const { color, strength } = paintOf(chip, collapsed ? { version: at.version, part: target.part, block: target.block } : target);
    return mix(color, strength);
  }

  // Text about what is selected, and what is in it
  function describeScope() {
    const { at, held } = getState();
    const chip = chipOf();
    const { version, part, value } = at;
    const widgetCtx = { chip, at, held, getHeld: () => getState().held, hinting, follow, colorIn, boxes, squares, actions };
    const cellCtx = { chip, at, held, hinting, actions, opened };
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
      return [row(holding(held, actions, STAGES[kind][0], what), { count: sum("count"), area: sum("area") }, { color: COLORS.stages[kind], strength: 1 }, what)];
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
    const counters = countersWithRest({ chip, at });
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
          return [bits(register.cells), listGates(cellCtx, chip, gates, head)];
        }
      }
      if (hasRoles(chip, at)) return [...bitStrip, listRoles(cellCtx, chip, Object.values(counts).flatMap(({ cells }) => cells), row, head)];
      if (gridOf(at) && children.length && children[0].target.value !== undefined) {
        const rest = children.filter(({ target }) => unitsOf(chip, target)[target.value].isRest);
        return [...holdRows(), ...(rest.length ? [el("ul", {}, head, ...rest.map((child) => open(child)))] : [])];
      }
      if (!hasDiagram(at) && children.length && children.every(({ target }) => target.lane !== undefined && target.value === undefined)) {
        const [, , one = STAGES[children[0].target.stage][0]] = STAGES[children[0].target.stage];
        return [buttons(one, children.map(({ target }) => ({ name: target.lane === SHARED ? "shared" : target.lane + 1, target })))];
      }
      if (children.length) return [el("ul", {}, head, ...rowsOf(), ...(hasRam ? [ramItem()] : []))];
      return [...bitStrip, listGates(cellCtx, chip, counts, head)];
    };
    const isShared = isSharedScope(chip, at);
    const drawScopeDiagram = () => {
      if (at.node !== undefined) return [];
      return at.part === "clock" ? drawTrees(widgetCtx) : drawPlan(widgetCtx, isAdder(at) ? adderPlan(chip, at) : diagramOf(at));
    };
    // The counters come first, so that they stay in place when the state machine isn't there.
    const machine = value === undefined || nameOf(chip, at) === "state"
      ? drawMachine({ chip, getState, info, machines, hinting, actions }, text)
      : { nodes: [], tell: null };
    tellState = machine.tell;
    return [
      ...(!isShared && hasDiagram(at) && !diagramOf(at) && !isAdder(at) ? [diagrams[version]] : []),
      ...(isShared ? [] : drawScopeDiagram()),
      ...drawPlan(widgetCtx, counters),
      ...machine.nodes,
      ...drawGroup(cellCtx),
      ...(isShared ? [] : drawGrid(widgetCtx)),
      ...drawSlices(cellCtx),
      ...drawTypical(cellCtx),
      // The state machines and the clock have it below their diagrams, where it can change.
      ...(text && part !== "clock" && !machine.nodes.length ? [paragraph(text)] : []),
      paragraph(`${plural(count, "cell")}, ${squareMicrons(area)}\u00a0µm²${hasRam ? " without the RAM" : ""}`, "numbers"),
      ...listOne(),
    ];
  }

  function describe() {
    const { at, held } = getState();
    const { version, part } = at;
    const chip = chipOf();
    if (!part && !version) return [];
    const way = path();
    const head = way ? [way] : [];
    if (!version) return [...head, ...Object.keys(PARTS[part]).map((name) => about(part, name))];
    if (at.failed) return [...head, paragraph("The cells could not be loaded.")];
    if (!chip) return [...head, paragraph("Loading…", "numbers")];
    const cellCtx = { chip, at, held, hinting, actions, opened };
    if (at.trace) return [...head, ...describeTrace(cellCtx, at)];
    if (part === RAM) return [...head, paragraph(PARTS[RAM].HLS), paragraph(`${ramBox[2].toFixed(0)} × ${ramBox[3].toFixed(0)}\u00a0µm, ${plural(chip.ram.size, "wire")}`, "numbers")];
    const onlyCell = selectedCellOf(chip, at);
    // The grid or counters shouldn't move when the path gets longer.
    way?.classList.toggle("tall", onlyCell < 0 && Boolean(gridOf(at) ?? countersOf(at)));
    return [...head, ...(onlyCell < 0 ? describeScope() : describeCell(cellCtx, onlyCell))];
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
