// Rulers along the sides of a chip, which are drawn over the 3D view
import { clamp } from "/js/dom.js";

const AWAY = 0.03; // how far they are from the chip, as a part of its longest side
const STEPS = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100]; // between marks, in µm
const CLOSEST = 7; // that marks get, in pixels
const [MARK, LONG_MARK] = [5, 9]; // how long they are
const EDGE = 26; // that the numbers stay away from the edge of the view
const BEHIND = 1e-3;

const sizeText = (length) => {
  if (length < 1) return `${Math.round(length * 1000)} nm`;
  return `${length < 10 ? length.toFixed(2) : Math.round(length)} µm`;
};

// The part of a line, from 0 to 1, that is in front of the viewer and in view
function visible(a, b) {
  let [from, to] = [0, 1];
  for (const side of [([x, , w]) => w - x, ([x, , w]) => w + x, ([, y, w]) => w - y, ([, y, w]) => w + y, ([, , w]) => w - BEHIND]) {
    const [p, q] = [side(a), side(b)];
    if (p < 0 && q < 0) return null;
    if (p < 0) from = Math.max(from, p / (p - q));
    if (q < 0) to = Math.min(to, p / (p - q));
  }
  return from < to ? [from, to] : null;
}

// Lines and numbers in pixels for a box with a size of width, depth, and height in µm. Its bottom and top are where
// it is drawn, since it can be stretched. `low` is the bottom of what is on the base, for when the bottom of that is
// out of view. `matrix` is in columns, and `eye` is where the viewer is.
export function rulersOf({ width, depth, height, top, floor, low = floor, matrix, eye, view: [across, down] }) {
  const clip = (x, y, z) => [0, 1, 3].map((row) => matrix[row] * x + matrix[4 + row] * y + matrix[8 + row] * z + matrix[12 + row]);
  const pixels = ([x, y, w]) => [(x / w + 1) * across / 2, (1 - y / w) * down / 2];
  const away = AWAY * Math.max(width, depth);
  const out = (dx, dy) => (p) => [p[0] + dx, p[1] + dy, p[2]];
  // A ruler is along the bottom of a side that faces the viewer. The chip would be in front of that for the other
  // sides, so theirs are level with the top. Both look the same from right above the ruler, so it doesn't jump.
  const right = { at: width + away, way: 1, isFacing: eye[0] > width + away, far: eye[0] < width / 2 };
  const left = { at: -away, way: -1, isFacing: eye[0] < -away, far: eye[0] >= width / 2 };
  const back = { at: away, way: 1, isFacing: eye[1] > away, far: eye[1] < -depth / 2 };
  const front = { at: -depth - away, way: -1, isFacing: eye[1] < -depth - away, far: eye[1] >= -depth / 2 };
  const isInside = eye[2] <= top;
  const along = (sides, make) => sides
    .filter(({ isFacing }) => isFacing || !isInside)
    .sort((a, b) => a.far - b.far)
    .map((side) => make(side, side.isFacing ? floor : top))
    .concat(sides.filter(({ isFacing }) => isFacing).map((side) => make(side, low)))
    .find(({ from, to }) => visible(clip(...from), clip(...to)));
  // The one for the height is at the far end of a side that faces the viewer.
  const [side, end] = [[front, back], [left, right]].map((sides) => sides.find(({ isFacing }) => isFacing));
  const farthest = (sides) => sides.find(({ far }) => far);
  const corner = side ? [farthest([left, right]), side] : end && [end, farthest([front, back])];
  return [
    along([front, back], ({ at, way }, z) => ({ length: width, from: [0, at, z], to: [width, at, z], outward: out(0, way) })),
    along([right, left], ({ at, way }, z) => ({ length: depth, from: [at, 0, z], to: [at, -depth, z], outward: out(way, 0) })),
    corner && {
      length: height,
      from: [corner[0].at, corner[1].at, 0],
      to: [corner[0].at, corner[1].at, top],
      outward: side ? out(corner[0].way, 0) : out(0, corner[1].way),
    },
  ].filter(Boolean).flatMap(({ length, from, to, outward }) => {
    const ends = [clip(...from), clip(...to)];
    const part = visible(...ends);
    if (!part) return [];
    const at = (t) => from.map((n, i) => n + (to[i] - n) * t);
    const [start, end] = part.map((t) => pixels(clip(...at(t))));
    const long = Math.hypot(end[0] - start[0], end[1] - start[1]);
    if (long < 2 * CLOSEST) return []; // it is seen from its end
    const middle = at((part[0] + part[1]) / 2);
    const [a, b] = [middle, outward(middle)].map((p) => pixels(clip(...p)));
    const size = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const way = [(b[0] - a[0]) / size, (b[1] - a[1]) / size];
    const shown = length * (part[1] - part[0]);
    const step = STEPS.find((n) => (n / shown) * long >= CLOSEST) ?? STEPS.at(-1);
    const marks = [];
    for (let i = Math.ceil((part[0] * length) / step); i * step <= part[1] * length + 1e-6; i += 1) {
      const [px, py] = pixels(clip(...at((i * step) / length)));
      const size = i % 5 ? MARK : LONG_MARK;
      marks.push([px, py, px + way[0] * size, py + way[1] * size]);
    }
    const [px, py] = pixels(clip(...middle));
    return [{
      line: [...start, ...end],
      marks,
      text: sizeText(length),
      place: [clamp(px + way[0] * 30, EDGE, across - EDGE), clamp(py + way[1] * 22, EDGE / 2, down - EDGE / 2)],
    }];
  });
}
