// Core hierarchy, caching, and styling model for the CNN accelerator layouts.
import { adderKey, bitOffset, clampCones, decode, isAt, isClampTarget, isColumn, keyOf, nodeName, nodeOf, OTHER as OTHER_ROLE, placeHeld, roleOf } from "./cnn-adders.js";
export { isColumn };
import { prepare } from "./cnn-cell.js";
import { COLORS } from "./cnn-colors.js";
import { feeding, groupOf, HEIGHT, kindOf, pinsOf, sinksOf } from "./cnn-gates.js";
import { gridOf, placeIn } from "./cnn-grids.js";
import { BLOCKS, gateGroup, gateName, LEFT_OVER, SHARED_LOGIC, STAGES } from "./cnn-layout-text.js";
import { mix } from "./cnn-shades.js";
import { unitsOf as unitsIncluding } from "./cnn-units.js";

export const UNIT = 10; // units of the drawing per µm
export const ODD = 0.7; // strength of every other copy, which are often next to each other
export const SHARED = 99; // in place of the number of a copy, for logic that several copies use
export const NAMES = { rtl: "RTL", hls: "HLS" };
export const [REST, FAINT, GATE, FULL] = [0.16, 0.3, COLORS.shades.logic, 1]; // how bright cells are
export const LEVELS = ["part", "block", "stage", "lane", "value", "node", "cell"];
export const OTHER = "#8b96a3"; // what is left over in a part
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
export function stateOf(chip) {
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
export const unitScopeOf = (version, group, last = levelsOf(version, group).at(-1)) => (
  isFlattenedBlock(version, group.part, group.block) && group.block === "average"
    ? { version, part: group.part, block: group.block }
    : last
);
export const gridRollupName = (part) => ({ kernels: "kernel values", control: "pipeline tags" }[part] ?? "pixel registers");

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

export function ownerOf(chip, target, cell) {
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
const unitsIn = (chip, target) => (target.value !== undefined || target.node !== undefined || target.cell !== undefined ? [] : Object.entries(unitsOf(chip, target) ?? {})
  .filter(([, { of }]) => target.stage === of?.stage && target.lane === of?.lane).map(([name]) => name));

// Whether a block has copies of only one kind of thing
function isOnly(chip, { part, block }) {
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
function levelsOf(version, group) {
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

export const memo = (chip, name, target, make) => {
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
function lookOf(chip, target) {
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

function isTraced(looks, chip, target, cell) {
  const { outside, style } = lookAt(looks, chip, target, target.version);
  return !outside[style[cell]];
}

// Whether a cell is in what is selected. Only those can be clicked on.
export const isInsideCell = (looks, chip, target, cell) => (target.trace
  ? isTraced(looks, chip, target, cell)
  : holds(chip, target, cell) || (!target.stage && stageElsewhere(target, groupOf(chip, cell)) !== undefined));
