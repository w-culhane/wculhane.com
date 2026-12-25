// Reusable SVG/DOM widgets, plan diagrams, clock trees, and register grids for the CNN layout sidebar.
import { el, svg } from "/js/dom.js";
import { button } from "/js/viewer.js";
import { OTHER as OTHER_ROLE } from "./cnn-adders.js";
import { COLORS } from "./cnn-colors.js";
import { WIDTH } from "./cnn-diagrams.js";
import { pinsOf } from "./cnn-gates.js";
import { gridOf } from "./cnn-grids.js";
import {
  branchOf,
  cellOf,
  depthOf,
  holds,
  homeOf,
  isStrictAncestor,
  isWithin,
  membersOf,
  nameOf,
  NAMES,
  paintOf,
  placeOfValue,
  plural,
  same,
  SHARED,
  treesOf,
  unitsOf,
  valuesOf,
} from "./cnn-layout-model.js";
import { PARTS } from "./cnn-layout-text.js";
import { mix } from "./cnn-shades.js";

const INDENT = 88; // for the names of the rows in a grid
const NUMBERS = 14; // the same for the numbers of the rows
const GRID = 320; // the width of the largest grids in pixels
const TOUCH = 24; // the smallest square on a touchscreen, where a wide grid scrolls instead

let markerSeq = 0;

// Make part of a drawing work like a button.
export function press(node, label, action) {
  for (const [name, value] of Object.entries({ role: "button", tabindex: 0, "aria-label": label })) node.setAttribute(name, value);
  node.addEventListener("click", action);
  node.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    action();
  });
}

// A button that keeps something lit
export function holding(held, actions, name, what) {
  const node = button(name, () => actions.hold(what), `Keep ${name} lit`);
  node.setAttribute("aria-pressed", held?.key === what.key);
  node.dataset.hold = what.key;
  return node;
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
export const cornerOf = (x, y, corner) => [0, 1, 2, 3].map((i) => (
  svg("path", { d: `M${x + 8 * (i % 2) + 1} ${y + 8 * (i >> 1) + 1}h6v6h-6z`, class: `corner${i === corner ? " on" : ""}` })));

export const paragraph = (textContent, className = "") => el("p", { textContent, className });

export function rewriteMarkers(picture) {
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

export function drawPlan({ chip, at, held, hinting, follow, colorIn, boxes, actions }, plan) {
  if (!plan) return [];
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

// The buffers of the clock and reset, as wide as the number of flip-flops that each leads to, with
// the ones it drives below it. Small neighboring buffers are grouped so none are dropped.
export function drawTrees({ chip, at, getHeld, hinting, actions }) {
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
          rect.setAttribute("aria-pressed", getHeld()?.key === what.key);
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
export function drawGrid({ chip, at, hinting, follow, squares, actions }) {
  const grid = gridOf(at);
  if (!grid) return [];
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
