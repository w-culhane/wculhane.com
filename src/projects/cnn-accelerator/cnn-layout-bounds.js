// Bounding-box and camera-framing geometry helpers for the CNN accelerator layouts.
import { clamp } from "/js/dom.js";
import { HEIGHT, kindOf } from "./cnn-gates.js";
import { holds, lookAt, RAM, scopeOf, selectedCellOf, stateOf } from "./cnn-layout-core.js";

export const SPREAD = [44, 28]; // µm across and down the closest view of anything that isn't a gate
const NODE_SPREAD = [22, 14]; // closer view for one bit column of an adder or multiplier
export const EDGE = 4; // µm past the edge of the chip that a view can start with
const CLUSTER = 5; // µm between cells that are far apart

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
