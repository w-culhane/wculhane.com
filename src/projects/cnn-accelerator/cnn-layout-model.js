// Pure hierarchy, caching, styling, net-selection, and geometry model for the CNN accelerator layouts.
import { clamp } from "/js/dom.js";
import { adderKey, bitOffset, clampCones, decode, isAt, isClampTarget, isColumn, keyOf, nodeName, nodeOf, OTHER as OTHER_ROLE, placeHeld, roleOf, wireName } from "./cnn-adders.js";
export { isColumn };
import { prepare } from "./cnn-cell.js";
import { COLORS } from "./cnn-colors.js";
import { driverOf, feeding, groupOf, HEIGHT, isClock, kindOf, pinsOf, sinksOf } from "./cnn-gates.js";
import { gridOf, placeIn } from "./cnn-grids.js";
import { BLOCKS, gateGroup, gateName, LEFT_OVER, SHARED_LOGIC, STAGES } from "./cnn-layout-text.js";
import { usesOf } from "./cnn-logic.js";
import { isKernelCopy } from "./cnn-registers.js";
import { EDGED, mix } from "./cnn-shades.js";
import { unitsOf as unitsIncluding } from "./cnn-units.js";

export const UNIT = 10; // units of the drawing per µm
export const ODD = 0.7; // strength of every other copy, which are often next to each other
export const SHARED = 99; // in place of the number of a copy, for logic that several copies use
export const NAMES = { rtl: "RTL", hls: "HLS" };
export const [REST, FAINT, GATE, FULL] = [0.16, 0.3, 0.6, 1]; // how bright cells are
export const SPREAD = [44, 28]; // µm across and down the closest view of anything that isn't a gate
const NODE_SPREAD = [22, 14]; // closer view for one bit column of an adder or multiplier
export const EDGE = 4; // µm past the edge of the chip that a view can start with
const WIRED = 300; // cells in the largest thing that always shows its wires
const FEW = 20; // cells that also show the wires that go in and out
const CLUSTER = 5; // µm between cells that are far apart
export const LEVELS = ["part", "block", "stage", "lane", "value", "node", "cell"];
export const OTHER = "#8b96a3"; // what is left over in a part
const MANY = 8; // pins that a shared gate goes to
export const RAM = "image RAM"; // in the HLS version, which has no cells in it
const CACHE_LIMIT = 200;

export const number = (n) => Number(n).toLocaleString("en-US");
export const squareMicrons = (n) => n.toLocaleString("en-US", n < 100 ? { maximumSignificantDigits: 3 } : { maximumFractionDigits: 0 });
export const plural = (n, word) => `${number(n)} ${word}${n === 1 ? "" : "s"}`;

export const signalOf = (chip, cell) => chip.signals[chip.signal[cell]];
export const labelOf = (chip, cell) => (chip.signal[cell] < 0 ? gateName(kindOf(chip, cell).name) : signalOf(chip, cell));

export function shortName(chip, cell) {
  const { stage, lane, block } = groupOf(chip, cell);
  if (chip.signal[cell] < 0) return gateName(kindOf(chip, cell).name);
  if (chip.bit[cell] < 0 || !block.startsWith("convolver-")) return "register";
  const what = { pixels: "pixel", product: "product" }[stage] ?? stage;
  return `${what}${lane < 0 ? "" : ` ${lane + 1}`}, bit ${chip.bit[cell]}`;
}

const modelCache = new WeakMap(); // what was already found in each chip
const emptyState = () => ({
  cache: new Map(),
  links: new Map(),
  boxes: new Map(),
  feeds: new Map(),
  children: new Map(),
  grids: new Map(),
  values: new Map(),
  owners: new Map(),
  adderIndex: new Map(),
  named: null,
  trees: null,
});
function stateOf(chip) {
  if (!modelCache.has(chip)) modelCache.set(chip, emptyState());
  return modelCache.get(chip);
}

export function cellOf(chip, name) {
  const state = stateOf(chip);
  state.named ??= new Map(Array.from(chip.signal, (signal, cell) => [chip.signals[signal], cell]));
  return state.named.get(name);
}

// Each convolver has a diagram.
export const hasDiagram = ({ part, block }) => part === "convolvers" && Boolean(block?.startsWith("convolver-"));
const convolverIndex = (block) => Number(block.slice("convolver-".length));
// Their ReLUs and control are in other parts, but show with them.
export const elsewhere = ({ version, block }) => (!block?.startsWith("convolver-") ? {} : {
  relu: { version, part: "ReLU and pool", block: "relus", stage: "relu", lane: convolverIndex(block) },
  ...(version === "rtl" && { control: { version, part: "control", block: "convolver-control", stage: "convolver", lane: convolverIndex(block) } }),
});
export const isIn = (target, group) => ["part", "block", "stage", "lane"].every((level) => target[level] === undefined || target[level] === group[level]);
export const stageElsewhere = (target, group) => (hasDiagram(target) ? Object.entries(elsewhere(target)).find(([, other]) => isIn(other, group))?.[0] : undefined);
export const scopeOf = ({ version, part, block, stage, lane, value, node }) => ({ version, part, block, stage, lane, value, node });
export const same = (a, b) => ["version", "part", "block", "stage", "lane", "value", "node", "cell", "trace"].every((key) => a[key] === b[key]);
export const depthOf = (target) => LEVELS.findLastIndex((level) => target[level] !== undefined);
export const isWithin = (target, outer) => LEVELS.every((level) => outer[level] === undefined || outer[level] === target[level]);

// Whether outer is strictly higher than inner in the breadcrumb hierarchy
export function isStrictAncestor(outer, inner) {
  if (!outer.version) return Boolean(inner.version || inner.part);
  if (outer.version !== inner.version || outer.trace) return false;
  if (outer.cell !== undefined) return Boolean(inner.trace) && same(scopeOf(outer), scopeOf(inner)) && outer.cell === inner.cell;
  if (!isWithin(inner, outer)) return false;
  if (depthOf(inner) > depthOf(outer)) return true;
  return inner.cell !== undefined && same(scopeOf(inner), scopeOf(outer));
}

// The immediate parent step of target according to the breadcrumb hierarchy
export function parentOf(chip, target) {
  if (target.trace) {
    const next = { ...target };
    delete next.trace;
    if (chip && isColumn(next.node) && singleCellOf(chip, next) === next.cell) delete next.cell;
    return next;
  }
  if (target.cell !== undefined) return chip ? levelsBelow(chip, target).at(-1) : scopeOf(target);
  if (target.version) return levelsBelow(chip, target).at(-2) ?? {};
  return {};
}

// Whether a block is flattened directly into its parent part (ReLU and pool).
export const isFlattenedBlock = (version, part, block) => part === "ReLU and pool" && (block === "relus" || (version === "hls" && block === "average"));

// The scope that owns a cell's units (for flattened average, the block stays attached).
const unitScopeOf = (version, group, last = levelsOf(version, group).at(-1)) => (
  isFlattenedBlock(version, group.part, group.block) && group.block === "average"
    ? { version, part: group.part, block: group.block }
    : last
);
const gridRollupName = (part) => ({ kernels: "kernel values", control: "pipeline tags" }[part] ?? "pixel registers");

// Whether a target is a "shared logic" bucket (block, stage lane, or unit).
export const isSharedScope = (chip, target) => target.block === "shared" || target.lane === SHARED || Boolean(target.value !== undefined && unitsOf(chip, target)?.[target.value]?.isRest);

// Whether the values in a grid are one level in from the block, not from one of the copies in it
export const isDirect = (target) => Boolean(gridOf(target)) && !gridOf(target).one;

export const placeOfValue = (value) => {
  const [panel, row, column] = value.split(" ").map(Number);
  return [row, column, panel];
};
export const blockOf = ({ version, part, block }) => BLOCKS[version][part][block];
export const colorOf = ({ part, stage }) => COLORS.stages[stage] ?? COLORS.parts[part];
export const roleIn = (chip, cell) => chip.adderOf.get(cell)?.role ?? OTHER_ROLE;

// The names of the registers that a gate goes to, through any other gates
function registersAfter(chip, gate) {
  const found = new Set();
  const seen = new Set();
  const visit = (cell) => {
    if (seen.has(cell)) return;
    seen.add(cell);
    for (const { net, output } of pinsOf(chip, cell)) {
      if (!output) continue;
      for (const { cell: next } of sinksOf(chip, net)) {
        if (kindOf(chip, next).register) found.add(signalOf(chip, next).replace(/\[\d+\]$/, ""));
        else visit(next);
      }
    }
  };
  visit(gate);
  return [...found];
}

export function initChip(chip, library, states, adders) {
  if (chip.ready) return;
  chip.ready = true;
  modelCache.set(chip, emptyState());
  chip.states = states;
  chip.adderOf = new Map(); // what each cell in the adders does
  chip.adders = new Map(Object.entries(adders).map(([key, codes]) => {
    const cells = [];
    decode(codes, (cell, found) => {
      const adder = key === "pool average -1" ? placeHeld(found, signalOf(chip, cell), chip.signal[cell] < 0 ? registersAfter(chip, cell) : []) : found;
      cells.push([cell, adder]);
      chip.adderOf.set(cell, adder);
    });
    return [key, cells];
  }));
  library.kinds.forEach(prepare);
  chip.sizes = new Uint32Array(chip.groups.length);
  chip.areas = new Float64Array(chip.groups.length);
  chip.group.forEach((group, cell) => {
    chip.sizes[group] += 1;
    chip.areas[group] += kindOf(chip, cell).width * HEIGHT;
  });
  // Where there are copies of something, what isn't in only one of them
  for (const group of chip.groups) {
    const { part, block, stage } = group;
    if (group.lane < 0 && chip.groups.some((other) => isIn({ part, block, stage }, other) && other.lane >= 0 && other.lane !== SHARED)) group.lane = SHARED;
  }
}

// The smaller things in a block: the ones in cnn-units.js, or the values in its grid. Those also have
// { isValue, registers, bits }, with the registers in order of their bits.
export function unitsOf(chip, { version, part, block }) {
  const grid = gridOf({ version, part, block });
  if (!grid || !chip) return unitsIncluding({ version, part, block });
  const { grids } = stateOf(chip);
  const key = `${part} ${block}`;
  if (grids.has(key)) return grids.get(key);
  const units = {};
  for (let cell = 0; cell < chip.count; cell += 1) {
    const group = groupOf(chip, cell);
    if (chip.signal[cell] < 0 || !isIn({ part, block }, group)) continue;
    const place = placeIn(grid, signalOf(chip, cell));
    if (!place) continue;
    const [bit, name] = [place.at(-1), place.slice(0, -1).join(" ")];
    const [row, column] = placeOfValue(name);
    const of = grid.one && { stage: group.stage, lane: group.lane };
    units[name] ??= { name: grid.name(...placeOfValue(name)), about: grid.about, isValue: true, isOdd: (row + column) % 2 === 1, of, registers: [] };
    units[name].registers[bit] = cell;
  }
  const ofs = grid.one ? [...new Map(Object.values(units).map(({ of }) => [of.lane, of])).values()] : [undefined];
  for (const of of ofs) units[of ? `other ${of.lane}` : "other"] = { name: "shared logic", about: LEFT_OVER[`${version} ${block}`] ?? SHARED_LOGIC, of, isRest: true };
  for (const unit of Object.values(units)) {
    if (unit.registers) {
      unit.bits = Object.entries(unit.registers).map(([bit, cell]) => [Number(bit), cell]).sort((a, b) => a[0] - b[0]);
      unit.registers = unit.bits.map(([, cell]) => cell);
    }
  }
  grids.set(key, units);
  return units;
}

// The cells of each unit in a block
export function valuesOf(chip, { version, part, block }) {
  const { values } = stateOf(chip);
  const key = `${part} ${block}`;
  if (!values.has(key)) {
    values.set(key, unitsOf(chip, { version, part, block }) ? unitCells(chip, { version, part, block }) : {});
  }
  return values.get(key);
}

function ownerOf(chip, target, cell) {
  valuesOf(chip, target);
  return stateOf(chip).owners.get(cell);
}

// The registers of each unit in order of their bits, and the gates that feed only those
function unitCells(chip, target) {
  const unitsMap = unitsOf(chip, target);
  const all = Object.entries(unitsMap);
  const units = all.filter(([, { isRest, isAdder: isIt }]) => !isRest && !isIt);
  const values = Object.fromEntries(all.map(([name]) => [name, []]));
  const inside = [];
  for (let cell = 0; cell < chip.count; cell += 1) if (isIn(target, groupOf(chip, cell))) inside.push(cell);
  const owners = new Map();
  const inGrid = new Map(units.flatMap((unit) => (unit[1].registers ?? []).map((cell) => [cell, unit])));
  const isGrid = inGrid.size > 0;
  const idOf = (unit) => (isGrid ? unit?.[0] : unit?.[1].find.source) ?? null;
  const findUnit = (cell) => (isGrid ? inGrid.get(cell) : chip.signal[cell] < 0 ? undefined : units.find(([, { find }]) => find.test(signalOf(chip, cell))));
  const unitOf = (cell) => {
    if (!owners.has(cell)) owners.set(cell, findUnit(cell));
    return owners.get(cell);
  };
  const reached = new Map(); // from each gate: patterns of the units, or null for anything else
  const reach = (cell) => {
    if (reached.has(cell)) return reached.get(cell);
    const found = new Set();
    reached.set(cell, found);
    for (const { net, output } of pinsOf(chip, cell)) {
      if (!output) continue;
      for (const { cell: next } of sinksOf(chip, net)) {
        if (kindOf(chip, next).register) found.add(idOf(unitOf(next)));
        else for (const one of reach(next)) found.add(one);
      }
    }
    return found;
  };
  const bitOf = (cell) => chip.adderOf.get(cell)?.high ?? Number(signalOf(chip, cell).match(/\[(\d+)\]$/)?.[1] ?? 0);
  const { owners: cellOwners } = stateOf(chip);
  for (const cell of inside) {
    const adder = chip.adderOf.get(cell);
    if (adder) {
      const { stage, lane } = groupOf(chip, cell);
      const name = keyOf({ ...target, stage, lane }, adder);
      values[name].push(cell);
      cellOwners.set(cell, name);
      continue;
    }
    const isRegister = kindOf(chip, cell).register;
    const feeds = isRegister ? null : reach(cell);
    const group = groupOf(chip, cell);
    const isHere = ({ of = {} }) => isIn(of, group);
    const isOwn = ([name, one]) => (isRegister ? unitOf(cell)?.[0] === name : feeds.size === 1 && feeds.has(name)) && isHere(one);
    const unit = (isGrid ? units.find(isOwn) : units.find(([, one]) => isHere(one) && (isRegister
      ? !one.only && chip.signal[cell] >= 0 && one.find.test(signalOf(chip, cell))
      : one.gates && feeds.size === 1 && feeds.has(one.find.source)))) ?? all.find(([, one]) => one.isRest && isHere(one));
    if (!unit) continue;
    values[unit[0]].push(cell);
    cellOwners.set(cell, unit[0]);
  }
  for (const [name, cells] of Object.entries(values)) {
    if (!cells.every((cell) => kindOf(chip, cell).register)) continue;
    const unit = unitsMap[name];
    if (unit?.registers && unit.registers.length === cells.length) values[name] = unit.registers.slice();
    else cells.sort((a, b) => bitOf(a) - bitOf(b));
  }
  return values;
}

// [bitLabel, cell] pairs in ascending bit order for a register unit or grid value
export function registerBitsOf(chip, target, cells) {
  const unit = target.value !== undefined ? unitsOf(chip, target)?.[target.value] : undefined;
  if (unit?.bits) return unit.bits;
  if (unit?.signals) {
    const byName = new Map(cells.map((cell) => [signalOf(chip, cell), cell]));
    const parsed = unit.signals.map((sig) => sig.match(/\[(\d+)\]$/)?.[1]);
    const useParsed = parsed.every(Boolean) && new Set(parsed).size === unit.signals.length;
    const pairs = unit.signals.flatMap((sig, i) => (byName.has(sig) ? [[useParsed ? Number(parsed[i]) : i, byName.get(sig)]] : []));
    if (unit.last && byName.has(unit.last)) pairs.push(["last", byName.get(unit.last)]);
    return pairs;
  }
  const bitNum = (cell) => chip.adderOf.get(cell)?.high ?? signalOf(chip, cell).match(/\[(\d+)\]$/)?.[1];
  const parsed = cells.map((cell) => {
    const bit = bitNum(cell);
    return bit === undefined ? null : [Number(bit), cell];
  });
  if (parsed.every(Boolean)) return parsed.sort((a, b) => a[0] - b[0]);
  return cells.map((cell, i) => [i, cell]);
}

export function holds(chip, target, cell) {
  if (!isIn(target, groupOf(chip, cell))) return false;
  if (target.value === undefined) return target.node === undefined || (chip.adderOf.has(cell) && isAt(chip.adderOf.get(cell), target.node));
  if (isClampTarget(target) && isColumn(target.node)) return clampCones(chip, target).perBitSet.get(Number(target.node.slice(7)))?.has(cell) ?? false;
  return ownerOf(chip, target, cell) === target.value && (target.node === undefined || isAt(chip.adderOf.get(cell), target.node));
}

// Whether what is selected has a color for each role in an adder (only when there are at least 2 distinct roles)
export function hasRoles(chip, target) {
  const unit = target.node === undefined && unitsOf(chip, target)?.[target.value];
  if (!isColumn(target.node) && !(unit?.isAdder && !unit.isRest && !unit.isMixed)) return false;
  return memo(chip, "roles", target, () => {
    const roles = new Set();
    for (const cell of membersOf(chip, target)) {
      roles.add(roleIn(chip, cell));
      if (roles.size > 1) return true;
    }
    return false;
  });
}

// Whether something is in a unit with a name of its own, not a square of a grid or what is left over
export const isNamed = (chip, home) => home.value !== undefined && !unitsOf(chip, home)[home.value].isRest && !unitsOf(chip, home)[home.value].isValue;

// The units that are one level in from the target, if it has any
export const unitsIn = (chip, target) => (target.value !== undefined || target.node !== undefined || target.cell !== undefined ? [] : Object.entries(unitsOf(chip, target) ?? {})
  .filter(([, { of }]) => target.stage === of?.stage && target.lane === of?.lane).map(([name]) => name));

// Whether a block has copies of only one kind of thing
export function isOnly(chip, { part, block }) {
  const stages = new Set(chip.groups.filter((group) => group.part === part && group.block === block && group.stage).map((group) => group.stage));
  return stages.size === 1;
}

// Returns the sole cell index if a unit or adder node/column holds exactly 1 cell, else -1.
export function singleCellOf(chip, target) {
  if (!chip || target.value === undefined && target.node === undefined) return -1;
  if (target.node !== undefined) {
    if (isClampTarget(target) && isColumn(target.node)) {
      const list = clampCones(chip, target).perBit.get(Number(target.node.slice(7)));
      return list?.length === 1 ? list[0] : -1;
    }
    const { adderIndex } = stateOf(chip);
    const aKey = adderKey(target);
    const cacheKey = `${aKey}|${target.value ?? ""}`;
    if (!adderIndex.has(cacheKey)) {
      const counts = new Map();
      const entries = chip.adders.get(aKey) ?? [];
      for (const [cell, one] of entries) {
        if (target.value !== undefined && keyOf(target, one) !== target.value) continue;
        const node = nodeOf(one);
        if (node) {
          const prev = counts.get(node);
          counts.set(node, prev === undefined ? cell : -2);
        }
        if (one.high >= 0 && isAt(one, `column ${one.high}`)) {
          const col = `column ${one.high}`;
          const prev = counts.get(col);
          counts.set(col, prev === undefined ? cell : -2);
        }
      }
      adderIndex.set(cacheKey, counts);
    }
    const found = adderIndex.get(cacheKey).get(target.node);
    return found >= 0 ? found : -1;
  }
  const cells = valuesOf(chip, target)?.[target.value];
  return cells?.length === 1 ? cells[0] : -1;
}

// The sole cell being inspected directly, whether selected by cell or by a 1-cell bit column
export const selectedCellOf = (chip, target) => (
  target.cell !== undefined ? target.cell : isColumn(target.node) && chip ? singleCellOf(chip, target) : -1
);

export const traceTargetOf = (chip, target) => ({ ...target, cell: selectedCellOf(chip, target), trace: true });

// Everything that a cell is in, from its layout to the smallest
export function levelsOf(version, group) {
  const { part, block, stage, lane } = group;
  const levels = [{ version }, { version, part }];
  if (block && !isFlattenedBlock(version, part, block)) levels.push({ version, part, block });
  // The rows of a grid are only lit together, like the copies in a convolver.
  if (stage && !isDirect({ version, part, block })) levels.push({ version, part, block, stage, ...(lane >= 0 && { lane }) });
  return levels;
}

// The same for something that is selected
export function levelsBelow(chip, { version, part, block, stage, lane, value, node }) {
  if (!part) return [{ version }];
  if (!chip) return [{ version }, { version, part }];
  const levels = levelsOf(version, { part, block: block ?? "", stage, lane: lane ?? -1 })
    .filter((level) => !(hasDiagram(level) && level.lane === SHARED));
  const last = levels.at(-1);
  const base = { ...last, ...(block && !last.block && { block }) };
  if (value === undefined) {
    if (node === undefined) return levels;
    const nodeTarget = { ...base, node };
    return singleCellOf(chip, nodeTarget) >= 0 ? levels : [...levels, nodeTarget];
  }
  const unit = { ...base, value };
  const keepUnit = singleCellOf(chip, unit) < 0;
  const next = [...levels, ...(keepUnit ? [unit] : [])];
  if (node !== undefined) {
    const nodeTarget = { ...unit, node };
    if (isColumn(node) || singleCellOf(chip, nodeTarget) < 0) next.push(nodeTarget);
  }
  return next;
}

// Everything that a cell is in, with its unit
export function levelsTo(chip, version, cell) {
  const group = groupOf(chip, cell);
  const levels = levelsOf(version, group).filter((level) => !(hasDiagram(level) && level.lane === SHARED));
  const last = levels.at(-1);
  const unitScope = unitScopeOf(version, group, last);
  if (!unitsIn(chip, unitScope).length) return levels;
  const value = ownerOf(chip, unitScope, cell);
  const unit = { ...unitScope, value };
  const adder = chip.adderOf.get(cell);
  const node = adder && nodeOf(adder);
  const keepUnit = singleCellOf(chip, unit) < 0;
  const next = [...levels, ...(keepUnit ? [unit] : [])];
  if (node) {
    const nodeTarget = { ...unit, node };
    if (singleCellOf(chip, nodeTarget) < 0) next.push(nodeTarget);
  }
  return next;
}
export const homeOf = (chip, version, cell) => levelsTo(chip, version, cell).at(-1);

// Where a block is in the order of cnn-layout-text.js, which also decides its color
const blockIndex = ({ version, part, block }) => Object.keys(BLOCKS[version][part]).indexOf(block);
function orderOf(target) {
  const { part, block, stage, lane } = target;
  if (part === "ReLU and pool") return stage === "relu" ? (lane ?? 0) : 100 + blockIndex(target);
  if (stage) return 100 * Object.keys(STAGES).indexOf(stage) + (lane ?? 0);
  return block === undefined ? Object.keys(COLORS.parts).indexOf(part) : blockIndex(target);
}

export function nameOf(chip, target) {
  const { version, part, block, stage, lane, value, node } = target;
  if (node !== undefined) return nodeName(node, stage, bitOffset(target));
  if (value !== undefined) return unitsOf(chip, target)[value].name ?? value;
  if (lane === SHARED) return isOnly(chip, target) ? "shared logic" : `shared logic of ${STAGES[stage][0]}`;
  if (lane !== undefined && /^sum\d/.test(stage)) return `sum of ${stage.slice(3)} (${lane + 1})`;
  if (lane !== undefined) return `${STAGES[stage][2] ?? STAGES[stage][0]} ${lane + 1}`;
  if (stage) return STAGES[stage][0];
  return block === undefined ? part ?? NAMES[version] : blockOf(target)[0];
}

export function paintOf(chip, { version, part, block, stage, lane, value, node }) {
  if (isColumn(node)) return { color: OTHER, strength: 1 };
  if (node !== undefined) return { color: COLORS.blocks[roleOf(node)], strength: 1 };
  const units = value !== undefined ? unitsOf(chip, { version, part, block }) : null;
  if (units) {
    if (units[value].isRest) return { color: OTHER, strength: 1 };
    const { color, isValue, isOdd } = units[value];
    if (isValue) return { color: paintOf(chip, { version, part, block }).color, strength: isOdd ? ODD : 1 };
    if (color !== undefined) return { color: COLORS.blocks[color], strength: 1 };
    return { color: COLORS.blocks[unitsIn(chip, { version, part, block, stage, lane }).indexOf(value) % COLORS.blocks.length], strength: 1 };
  }
  if (block === undefined) return { color: COLORS.parts[part], strength: 1 };
  if (lane === SHARED) return { color: OTHER, strength: 1 };
  const [, , isOther] = blockOf({ version, part, block }) ?? [];
  const color = COLORS.stages[stage] ?? (isOther ? OTHER : COLORS.blocks[blockIndex({ version, part, block }) % COLORS.blocks.length]);
  return { color, strength: lane % 2 === 1 ? ODD : 1 };
}

// What is one level in from the target, with colors: [{ target, name, color, strength, count, area }]
export function childrenOf(chip, target) {
  const { children: cache } = stateOf(chip);
  const key = JSON.stringify(scopeOf(target));
  if (!cache.has(key)) {
    const found = new Map();
    chip.groups.forEach((group, i) => {
      if (!isIn(target, group)) return;
      const child = levelsOf(target.version, group).find((level) => depthOf(level) > depthOf(target));
      if (!child) return;
      const name = JSON.stringify(child);
      if (!found.has(name)) found.set(name, { target: child, name: nameOf(chip, child), ...paintOf(chip, child), count: 0, area: 0 });
      found.get(name).count += chip.sizes[i];
      found.get(name).area += chip.areas[i];
    });
    const children = [...found.values()].sort((a, b) => orderOf(a.target) - orderOf(b.target));
    if (target.version === "hls" && target.part === "ReLU and pool" && target.block === undefined) {
      const avg = { version: "hls", part: "ReLU and pool", block: "average" };
      for (const value of unitsIn(chip, avg)) {
        const cells = valuesOf(chip, avg)[value];
        const child = { ...avg, value };
        const area = cells.reduce((sum, cell) => sum + kindOf(chip, cell).width * HEIGHT, 0);
        if (cells.length) children.push({ target: child, name: nameOf(chip, child), ...paintOf(chip, child), count: cells.length, area });
      }
    } else if (!children.length) {
      for (const value of unitsIn(chip, target)) {
        const cells = valuesOf(chip, target)[value];
        const child = { ...scopeOf(target), value };
        const area = cells.reduce((sum, cell) => sum + kindOf(chip, cell).width * HEIGHT, 0);
        if (cells.length) children.push({ target: child, name: nameOf(chip, child), ...paintOf(chip, child), count: cells.length, area });
      }
    }
    cache.set(key, children);
  }
  return cache.get(key);
}

const memo = (chip, name, target, make) => {
  const { cache } = stateOf(chip);
  const key = `${name} ${JSON.stringify([scopeOf(target), target.trace ? selectedCellOf(chip, target) : null])}`;
  if (!cache.has(key)) {
    if (cache.size > CACHE_LIMIT) cache.clear();
    cache.set(key, make());
  }
  return cache.get(key);
};

export const membersOf = (chip, target) => memo(chip, "cells", target, () => {
  const cells = [];
  for (let cell = 0; cell < chip.count; cell += 1) if (holds(chip, target, cell)) cells.push(cell);
  return cells;
});

// Something that has a color in a diagram or list keeps it when it is selected, with its registers
// brighter than its other gates. Larger things without one have a color for each type of gate.
export function shadesOf(chip, target) {
  if (target.value === undefined && target.stage === undefined) return (type) => [COLORS.gates[type], FULL];
  const { color } = paintOf(chip, target);
  const isMixed = memo(chip, "mixed", target, () => new Set(membersOf(chip, target).map((cell) => Boolean(kindOf(chip, cell).register))).size > 1);
  return (type) => [color, isMixed && type !== "register" ? GATE : FULL];
}

// The color and strength of a cell where the target is selected, and whether it is outside of that
export function lookOf(chip, target) {
  const { version, trace, cell: selected } = target;
  const rest = (cell, strength = REST) => [COLORS.parts[groupOf(chip, cell).part], strength, true];
  if (trace) {
    const cone = feeding(chip, selected);
    return (cell) => {
      if (cell === selected || cone.registers.has(cell)) return [colorOf(groupOf(chip, cell)), FULL];
      return cone.gates.has(cell) ? [colorOf(groupOf(chip, cell)), GATE] : rest(cell);
    };
  }
  const strength = (cell) => (kindOf(chip, cell).register ? FULL : GATE);
  if (!version) return (cell) => [COLORS.parts[groupOf(chip, cell).part], strength(cell)];
  const children = childrenOf(chip, target);
  const shades = shadesOf(chip, target);
  const units = new Map(children.filter((child) => child.target.value !== undefined).map((child) => [child.target.value, child]));
  const paints = chip.groups.map((group) => {
    const other = stageElsewhere(target, group);
    if (other) return target.stage ? "faint" : { color: COLORS.stages[other], strength: 1 };
    if (!isIn(target, group)) return group.part === target.part && group.block === target.block ? "faint" : null;
    const level = levelsOf(version, group).find((one) => depthOf(one) > depthOf(target));
    return level ? children.find((child) => same(child.target, level)) : "leaf";
  });
  const isByRole = hasRoles(chip, target);
  return (cell) => {
    const paint = paints[chip.group[cell]];
    if (isByRole && paint && !holds(chip, target, cell)) return rest(cell, FAINT);
    if (isByRole && paint) {
      const role = roleIn(chip, cell);
      return [role === OTHER_ROLE ? OTHER : COLORS.blocks[role], FULL];
    }
    if (target.value !== undefined && paint) return holds(chip, target, cell) ? shades(gateGroup(kindOf(chip, cell).name)) : rest(cell, FAINT);
    if (!paint) return rest(cell);
    if (paint === "faint") return rest(cell, FAINT);
    if (paint === "leaf" && units.size) {
      const unit = units.get(ownerOf(chip, target, cell));
      if (unit) return [unit.color, unit.strength * strength(cell)];
    }
    // The smallest things have a color for each type of gate, unless there are others beside them.
    if (paint === "leaf") return children.length ? [OTHER, strength(cell)] : shades(gateGroup(kindOf(chip, cell).name));
    return [paint.color, paint.strength * (target.block === undefined ? strength(cell) : FULL)];
  };
}

// Number the colors, for the painter.
export function lookAt(looks, chip, target, version) {
  const key = JSON.stringify([version, scopeOf(target), target.trace ? selectedCellOf(chip, target) : null]);
  if (!looks.has(key)) {
    const look = lookOf(chip, target);
    const styles = [];
    const bright = []; // when lit, even outside of what is selected
    const outside = [];
    const found = new Map();
    const style = new Uint8Array(chip.count);
    for (let cell = 0; cell < chip.count; cell += 1) {
      const [color, strength, isOutside = false] = look(cell);
      const name = `${color} ${strength} ${isOutside}`;
      if (!found.has(name)) {
        found.set(name, styles.length);
        styles.push(mix(color, strength));
        bright.push(mix(color, isOutside ? FULL : Math.max(strength, GATE)));
        outside.push(isOutside);
      }
      style[cell] = found.get(name);
    }
    if (looks.size > 40) looks.clear();
    looks.set(key, { styles, bright, outside, style });
  }
  return looks.get(key);
}

export function isTraced(looks, chip, target, cell) {
  const { outside, style } = lookAt(looks, chip, target, target.version);
  return !outside[style[cell]];
}

// Whether a cell is in what is selected. Only those can be clicked on.
export const isInsideCell = (looks, chip, target, cell) => (target.trace
  ? isTraced(looks, chip, target, cell)
  : holds(chip, target, cell) || (!target.stage && stageElsewhere(target, groupOf(chip, cell)) !== undefined));

// The nets between the stages of a block, with the stage that each comes from
export function linksOf(chip, target) {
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

// The cells that are in groups with at least a hundredth of them. Cells are in the same group if
// they are in the same square of a grid or in ones that touch.
function clustered(chip, cells) {
  const squares = Map.groupBy(cells, (cell) => `${Math.floor(chip.x[cell] / CLUSTER)} ${Math.floor(chip.y[cell] / CLUSTER)}`);
  const kept = [];
  for (const start of [...squares.keys()]) {
    if (!squares.has(start)) continue;
    const group = [];
    const left = [start];
    while (left.length) {
      const square = left.pop();
      const some = squares.get(square);
      if (!some) continue;
      squares.delete(square);
      group.push(some);
      const [column, row] = square.split(" ").map(Number);
      for (const across of [-1, 0, 1]) for (const down of [-1, 0, 1]) left.push(`${column + across} ${row + down}`);
    }
    const all = group.flat();
    if (all.length >= cells.length / 100) kept.push(all);
  }
  return kept.flat();
}

// The box around the target, without the few cells that are far from the rest
export function around(looks, chip, target, [left, top], ramBox) {
  const { trace } = target;
  const selected = selectedCellOf(chip, target);
  if (!target.part) return [left - 4, top - 4, chip.size[0] + 8, chip.size[1] + 8];
  if (selected >= 0 && !trace) {
    const { width } = kindOf(chip, selected);
    const wide = Math.max(2.6, 1.08 * width);
    return [left + chip.x[selected] + (width - wide) / 2, top + chip.y[selected] - 0.12, wide, HEIGHT + 0.24];
  }
  if (target.part === RAM) {
    const [x, y, w, h] = ramBox;
    return [left + x - 0.1 * w, top + y - 0.1 * w, 1.2 * w, h + 0.4 * w];
  }
  const { boxes } = stateOf(chip);
  const key = JSON.stringify([scopeOf(target), trace ? selected : null]);
  if (!boxes.has(key)) {
    const cells = [];
    const { outside, style } = trace ? lookAt(looks, chip, target, target.version) : {};
    for (let cell = 0; cell < chip.count; cell += 1) {
      if (trace ? !outside[style[cell]] : holds(chip, target, cell)) cells.push(cell);
    }
    if (!cells.length) return [left - 4, top - 4, chip.size[0] + 8, chip.size[1] + 8];
    const near = clustered(chip, cells);
    // Some are spread out too much to have groups, so this always has nearly all of the cells.
    const edges = (from) => {
      const values = cells.map((cell) => from[cell]).sort((a, b) => a - b);
      const skip = Math.floor(values.length / 50);
      const ends = [values[skip], values[values.length - 1 - skip]];
      return near.reduce(([least, most], cell) => [Math.min(least, from[cell]), Math.max(most, from[cell])], ends);
    };
    boxes.set(key, [edges(chip.x), edges(chip.y)]);
  }
  const [[x1, x2], [y1, y2]] = boxes.get(key);
  // With room around it to click on
  const room = 2 + 0.05 * Math.max(x2 - x1, y2 - y1);
  const sizes = [x2 - x1 + 2 * room + 2, y2 - y1 + 2 * room + HEIGHT];
  const minSpread = target.node !== undefined ? NODE_SPREAD : SPREAD;
  return [...[left + x1 - room, top + y1 - room].map((from, i) => from - Math.max(minSpread[i] - sizes[i], 0) / 2), ...sizes.map((size, i) => Math.max(size, minSpread[i]))];
}

// The view of something in the shape of the figure, moved so that it isn't half off of the chip
export function framed(looks, chip, target, corner, ramBox, shape) {
  const [x, y, w, h] = around(looks, chip, target, corner, ramBox);
  if (!target.version || !target.part || target.part === RAM) return [x, y, w, h];
  const sizes = [Math.max(w, h * shape), Math.max(h, w / shape)];
  return [...[x - (sizes[0] - w) / 2, y - (sizes[1] - h) / 2].map((from, i) => {
    const least = corner[i] - EDGE;
    const most = corner[i] + chip.size[i] + EDGE - sizes[i];
    return least < most ? clamp(from, least, most) : from;
  }), ...sizes];
}
