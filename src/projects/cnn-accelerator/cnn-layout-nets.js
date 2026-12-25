// Net connectivity, wire-selection, signal naming, and clock-tree helpers for the CNN accelerator layouts.
import { clamp } from "/js/dom.js";
import { OTHER as OTHER_ROLE, wireName } from "./cnn-adders.js";
import { COLORS } from "./cnn-colors.js";
import { driverOf, feeding, groupOf, isClock, kindOf, pinsOf, sinksOf } from "./cnn-gates.js";
import {
  childrenOf,
  colorOf,
  gridRollupName,
  hasDiagram,
  holds,
  homeOf,
  isNamed,
  isWithin,
  levelsTo,
  membersOf,
  memo,
  nameOf,
  OTHER,
  ownerOf,
  RAM,
  scopeOf,
  selectedCellOf,
  SHARED,
  signalOf,
  stageElsewhere,
  stateOf,
  unitScopeOf,
  unitsOf,
} from "./cnn-layout-core.js";
import { STAGES } from "./cnn-layout-text.js";
import { usesOf } from "./cnn-logic.js";
import { isKernelCopy } from "./cnn-registers.js";
import { EDGED } from "./cnn-shades.js";

const WIRED = 300; // cells in the largest thing that always shows its wires
const FEW = 20; // cells that also show the wires that go in and out
const MANY = 8; // pins that a shared gate goes to

// The nets between the stages of a block, with the stage that each comes from
function linksOf(chip, target) {
  const { links: cache } = stateOf(chip);
  const { part, block } = target;
  const key = `${part} ${block}`;
  const isHere = (group) => (group.part === part && group.block === block) || stageElsewhere(target, group) !== undefined;
  if (!cache.has(key)) {
    const links = [];
    const add = (net) => {
      const driver = driverOf(chip, net);
      const from = driver < 0 ? null : groupOf(chip, driver);
      const source = from && isHere(from) ? from : null;
      const to = sinksOf(chip, net).filter(({ pin }) => !isClock(pin)).map(({ cell }) => groupOf(chip, cell))
        .filter((group) => isHere(group) && group.stage !== source?.stage);
      if (to.length) links.push({ net, source, to });
    };
    const seen = new Set();
    for (let cell = 0; cell < chip.count; cell += 1) {
      if (!isHere(groupOf(chip, cell))) continue;
      for (const { net } of pinsOf(chip, cell)) {
        if (!seen.has(net)) add(net);
        seen.add(net);
      }
    }
    cache.set(key, links);
  }
  return cache.get(key);
}

// Small things show the wires between their gates from anywhere. Larger ones have too many to follow.
export const hasOwnWires = (chip, target) => Boolean(target.version && target.part) && selectedCellOf(chip, target) < 0
  && childrenOf(chip, target).every((child) => child.target.value !== undefined)
  && (target.part === "clock" || membersOf(chip, target).length <= WIRED);

// The nets that are only in the target, and the ones that also go somewhere else
export const insideNets = (chip, target) => memo(chip, "inside", target, () => {
  const cells = new Set(membersOf(chip, target));
  const seen = new Set();
  for (const cell of cells) {
    for (const pin of chip.pinsOf(cell)) seen.add(chip.pinNet[pin]);
  }
  const [closed, open] = [[], []];
  for (const net of seen) {
    const sinks = sinksOf(chip, net);
    const isFrom = cells.has(driverOf(chip, net));
    const inside = sinks.filter(({ cell }) => cells.has(cell)).length;
    if (isFrom && inside && inside === sinks.length) closed.push(net);
    // What goes in and out is only worth it for a few gates.
    else if ((isFrom && inside) || (cells.size <= FEW && (isFrom || inside) && sinks.length <= FEW)) open.push(net);
  }
  return { closed, open };
});

// The nets that have a cell in what is selected, for when all of the wires show
export function touching(chip, target) {
  if (!target.version || !target.part || (selectedCellOf(chip, target) >= 0 && !target.trace)) return null;
  return memo(chip, "touching", target, () => {
    const nets = new Uint8Array(chip.port.length);
    if (target.part === RAM || target.trace) {
      for (const net of target.trace ? feeding(chip, target.cell).nets : chip.ram) nets[net] = 1;
      return nets;
    }
    for (const cell of membersOf(chip, target)) {
      const names = kindOf(chip, cell).pinNames;
      for (const pin of chip.pinsOf(cell)) if (target.part === "clock" || !isClock(names[chip.pinName[pin]])) nets[chip.pinNet[pin]] = 1;
    }
    return nets;
  });
}

// The wires of something small. Only the ones of what is lit stay, if there is anything.
function ownWires(chip, target, { scale, lit, isLit }) {
  const { closed, open } = insideNets(chip, target);
  const strength = closed.length > 100 && target.part !== "clock" ? 0.45 + 0.35 * clamp((scale - 8) / 6, 0, 1) : 0.8;
  if (!lit) return [[closed, null, strength], [open, null, membersOf(chip, target).length <= FEW ? 0.6 : 0.35]];
  let on = () => false;
  if (target.part === "clock") on = (net) => isLit(driverOf(chip, net));
  else if (lit.length <= EDGED) {
    const nets = new Set(lit.flatMap((cell) => pinsOf(chip, cell).map(({ net }) => net)));
    on = (net) => nets.has(net);
  }
  const all = [...closed, ...open];
  return [[all.filter((net) => !on(net)), null, 0.12], [all.filter(on), null, 0.6]];
}

// Wires that stand out, with colors
export function netsOf(chip, target, { scale, lit, isLit, lights, pickName, litColor }) {
  if (target.trace) {
    const colors = new Map();
    for (const net of feeding(chip, target.cell).nets) {
      const driver = driverOf(chip, net);
      const color = driver < 0 ? "#ffffff" : colorOf(groupOf(chip, driver));
      if (!colors.has(color)) colors.set(color, []);
      colors.get(color).push(net);
    }
    return [...colors].map(([color, nets]) => [nets, color, color === "#ffffff" ? 0.4 : 0.9]);
  }
  const selected = selectedCellOf(chip, target);
  if (selected >= 0) {
    const pins = pinsOf(chip, selected).filter(({ name }) => pickName === `net ${name}`);
    return [[pins.map(({ net }) => net), litColor, 1]];
  }
  if (target.part === RAM) return [[[...chip.ram], null, 0.8]];
  if (hasOwnWires(chip, target)) return ownWires(chip, target, { scale, lit, isLit });
  // Between the stage that is lit and the others
  const stage = lights?.value === undefined ? lights?.stage : undefined;
  if (!COLORS.stages[stage] || target.block === undefined) return [];
  const isHere = (group) => group?.stage === stage;
  const colors = new Map();
  for (const { net, source, to } of linksOf(chip, target)) {
    // Wires from outside of the block go all over it.
    if (!source || (!isHere(source) && !to.some(isHere))) continue;
    const color = COLORS.stages[source.stage] ?? OTHER;
    if (!colors.has(color)) colors.set(color, []);
    colors.get(color).push(net);
  }
  return [...colors].map(([color, nets]) => [nets, color, 0.7]);
}

// The largest thing that has a cell and not what is selected
function outsideName(chip, target, cell) {
  const level = levelsTo(chip, target.version, cell).find((one) => !isWithin(target, one));
  if (level?.value !== undefined && unitsOf(chip, level)?.[level.value]?.isValue) return gridRollupName(level.part);
  if (level && level.node === undefined) return level.stage && level.lane !== undefined && level.value === undefined && hasDiagram(level) ? STAGES[level.stage][0] : nameOf(chip, level);
  const scope = unitScopeOf(target.version, groupOf(chip, cell));
  const val = ownerOf(chip, scope, cell);
  if (val !== undefined && unitsOf(chip, scope)?.[val]?.isValue) return gridRollupName(scope.part);
  return nameOf(chip, { ...scope, ...(val !== undefined && { value: val }) });
}

// What the gates that are left over go to, with the most common first
export function feedsOf(chip, target) {
  const { feeds } = stateOf(chip);
  const key = JSON.stringify(scopeOf(target));
  if (feeds.has(key)) return feeds.get(key);
  const counts = new Map();
  const add = (name) => counts.set(name, (counts.get(name) ?? 0) + 1);
  for (let cell = 0; cell < chip.count; cell += 1) {
    if (!holds(chip, target, cell)) continue;
    for (const { net, output } of pinsOf(chip, cell)) {
      if (!output) continue;
      if (chip.port[net] >= 0) add("pins of the chip");
      if (chip.ram.has(net)) add(RAM);
      for (const { cell: next } of sinksOf(chip, net)) if (!holds(chip, target, next)) add(outsideName(chip, target, next));
    }
  }
  const names = [...counts].sort(([, a], [, b]) => b - a).map(([name]) => name).filter((name) => !name.startsWith("shared logic"));
  const some = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  const text = !some.length ? "" : ` They feed ${some.length < 3 ? some.join(" and ") : `${some.slice(0, -1).join(", ")}, and ${some.at(-1)}`}.`;
  feeds.set(key, text);
  return text;
}

// Names that are too long for the diagrams
const SHORT = {
  "convolver signals": "convolver",
  intermediate_buffer: "waiting",
  "kernel row number": "kernel row",
  output_snapshot: "snapshot",
  working_buffer: "working",
  out_buffer: "pixel buffer",
  "image row control": "row control",
  "convolver control": "control",
  "divide and clamp": "clamp",
  "clamp to 8 bits": "clamp",
  "first row register": "row 1",
  "second row register": "row 2",
};

// Whether a cell has the name of what it makes, or only of where it is
export const hasSignalName = (chip, cell) => kindOf(chip, cell).register || (chip.adderOf.get(cell)?.role ?? OTHER_ROLE) !== OTHER_ROLE;
export const isShared = (chip, cell) => usesOf(chip, cell) >= MANY;

// A short name for what a cell makes
export function sourceName(chip, version, cell, pin) {
  const adder = chip.adderOf.get(cell);
  const home = homeOf(chip, version, cell);
  const isUnit = isNamed(chip, home);
  if (!kindOf(chip, cell).register) {
    if (adder && adder.role !== OTHER_ROLE) return wireName(adder, pin);
    // Synthesis doesn't keep the names of these, so this is where they are.
    const place = nameOf(chip, isUnit ? home : { version: home.version, part: home.part, block: home.block });
    return `${(SHORT[place] ?? place).replace(/ logic$/, "")} logic`;
  }
  const signal = signalOf(chip, cell);
  const bit = signal.match(/\[(\d+)\]$/)?.[1];
  let name = signal.replace(/(\[\d+\])+$/, "").split(".").at(-1);
  const [, terms] = home.stage?.match(/^sum(\d+)$/) ?? [];
  if (terms) name = `sum of ${terms}${home.lane === undefined ? "" : ` (${home.lane + 1})`}`;
  else if (home.stage === "combine" && isKernelCopy(signal)) name = "kernel copy";
  else if (home.stage === "combine") name = `product ${home.lane + 1}`;
  else if (home.stage === "multiplier") name = `${home.value?.split(" ")[0] ?? "half"} ${home.lane + 1}`;
  else if (adder) name = { csa: "carry-save", low: "lower sum", high: "upper sum", carry: "upper sum", divide: "average", held: "sum" }[home.value] ?? "sum";
  else if (isUnit) name = nameOf(chip, home);
  else if (home.lane !== undefined && home.lane !== SHARED) name = nameOf(chip, { ...home, value: undefined });
  else if (version === "hls") name = nameOf(chip, { version: home.version, part: home.part, block: home.block });
  name = SHORT[name] ?? name;
  return `${name.length > 14 ? `${name.slice(0, 13)}…` : name}${bit === undefined ? "" : `[${bit}]`}`;
}

export function treesOf(chip) {
  const state = stateOf(chip);
  if (state.trees) return state.trees;
  const nodes = new Map();
  for (let cell = 0; cell < chip.count; cell += 1) if (groupOf(chip, cell).part === "clock") nodes.set(cell, { cell, children: [], flops: [], size: 0, isReset: false });
  const roots = new Set(nodes.values());
  for (const node of nodes.values()) {
    for (const { net, output } of pinsOf(chip, node.cell)) {
      if (!output) continue;
      for (const { cell, pin: name } of sinksOf(chip, net)) {
        if (nodes.has(cell)) {
          node.children.push(nodes.get(cell));
          roots.delete(nodes.get(cell));
        } else if (isClock(name)) {
          node.flops.push(cell);
          if (name !== "CK") node.isReset = true;
        }
      }
    }
  }
  const measure = (node) => {
    const counts = {};
    const add = (part, n) => { counts[part] = (counts[part] ?? 0) + n; };
    for (const cell of node.flops) add(groupOf(chip, cell).part, 1);
    for (const child of node.children) {
      for (const [part, n] of Object.entries(measure(child))) add(part, n);
      node.isReset ||= child.isReset;
    }
    node.size = Object.values(counts).reduce((a, b) => a + b, 0);
    const [part, most] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0] ?? ["clock", 0];
    Object.assign(node, { part, share: node.size ? most / node.size : 0 });
    node.children.sort((a, b) => b.size - a.size);
    return counts;
  };
  for (const root of roots) measure(root);
  const sorted = [...roots].sort((a, b) => b.size - a.size);
  state.trees = { clock: sorted.filter((node) => !node.isReset), reset: sorted.filter((node) => node.isReset) };
  return state.trees;
}

// Everything that a clock buffer leads to
export function branchOf(node) {
  if (!node.all) {
    node.all = new Set([node.cell, ...node.flops]);
    for (const child of node.children) for (const cell of branchOf(child)) node.all.add(cell);
  }
  return node.all;
}
