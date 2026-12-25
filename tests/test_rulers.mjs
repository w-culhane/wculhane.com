// The rulers around the 3D view of the chip
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { rulersOf } from "../src/js/rulers.js";

const VIEW = [800, 500];
// Looks from the front and above, from `away` and without turning
function looking(away, pitch = 0.8, [x, y] = [100, -50]) {
  const [s, c] = [Math.sin(pitch), Math.cos(pitch)];
  const back = [0, -c, s];
  const eye = [x + back[0] * away, y + back[1] * away, back[2] * away];
  const row = (axis, scale) => [...axis.map((n) => n * scale), -axis.reduce((sum, n, i) => sum + n * eye[i], 0) * scale];
  const rows = [row([1, 0, 0], 3 * VIEW[1] / VIEW[0]), row([0, s, c], 3), [0, 0, 0, 0], row(back, -1)];
  return { eye, matrix: Array.from({ length: 16 }, (_, i) => rows[i % 4][Math.floor(i / 4)]) };
}
const BOX = { width: 200, depth: 100, height: 12, top: 36, floor: -103 };
const rulers = (from) => rulersOf({ ...BOX, ...from, view: VIEW });
const lengthOf = ([a, b, c, d]) => Math.hypot(c - a, d - b);

describe("rulersOf", () => {
  it("has the actual size of each side, even when the height is stretched", () => {
    assert.deepEqual(rulers(looking(900)).map(({ text }) => text), ["200 µm", "100 µm", "12 µm"]);
  });

  it("has smaller units for smaller things", () => {
    const { eye, matrix } = looking(9, 0.8, [2, -1]);
    const lines = rulersOf({ width: 4.8265, depth: 2.0135, height: 0.371, top: 0.742, floor: -0.1, eye, matrix, view: VIEW });
    assert.deepEqual(lines.map(({ text }) => text), ["4.83 µm", "2.01 µm", "371 nm"]);
    assert.ok(lines.every(({ marks }) => marks.length > 1 && marks.length < 250));
  });

  it("puts marks along the whole line, at even distances", () => {
    const [{ line, marks }] = rulers(looking(900));
    const gaps = marks.slice(1).map(([x], i) => x - marks[i][0]);
    assert.ok(Math.min(...gaps) >= 6.9 && Math.max(...gaps) - Math.min(...gaps) < 0.01);
    assert.ok(Math.abs(marks.at(-1)[0] - marks[0][0] - lengthOf(line)) < 0.01);
  });

  it("stays in view and in front of the viewer when zoomed in", () => {
    for (const away of [900, 300, 60, 10]) {
      for (const at of [[100, -50], [5, -95], [195, -5]]) {
        for (const { line, marks, place } of rulers(looking(away, 0.8, at))) {
          for (const [i, n] of [...line, ...place].entries()) assert.ok(n >= -0.01 && n <= VIEW[i % 2] + 0.01, `${n} from ${away}`);
          assert.ok(marks.length < 250);
        }
      }
    }
  });

  it("stays above the bottom of the base when that is out of view", () => {
    const from = looking(100, 0);
    const box = { ...BOX, floor: -200, ...from, view: VIEW };
    const widths = (lines) => lines.filter(({ text }) => text === "200 µm");
    assert.equal(widths(rulersOf(box)).length, 0);
    const [{ line }] = widths(rulersOf({ ...box, low: -5 }));
    assert.ok(line[1] > VIEW[1] / 2 && line[1] < VIEW[1]);
    assert.deepEqual(rulersOf({ ...BOX, ...looking(900), view: VIEW, low: -5 }), rulers(looking(900)));
  });

  it("never goes behind the chip", () => {
    // Follow the line from the viewer to each mark, which can't go through the box.
    const isBlocked = (eye, matrix, [px, py]) => {
      const [nx, ny] = [(2 * px) / VIEW[0] - 1, 1 - (2 * py) / VIEW[1]];
      const row = (i) => [0, 1, 2].map((c) => matrix[4 * c + i]);
      const [a, b, w] = [row(0), row(1), row(3)];
      const [p, q] = [a.map((n, i) => n - nx * w[i]), b.map((n, i) => n - ny * w[i])];
      let ray = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
      if (ray[2] > 0) ray = ray.map((n) => -n);
      const sides = [[0, BOX.width], [-BOX.depth, 0], [BOX.floor, BOX.top]];
      const hits = sides.map(([low, high], i) => [(low - eye[i]) / ray[i], (high - eye[i]) / ray[i]].sort((m, n) => m - n));
      return Math.max(0, ...hits.map(([near]) => near)) + 1e-6 < Math.min(...hits.map(([, far]) => far));
    };
    let count = 0;
    for (const away of [900, 400, 200, 120]) {
      for (const at of [[100, -50], [10, -50], [190, -50], [100, -5], [100, -95]]) {
        const from = looking(away, 1.2, at);
        const seen = rulers(from);
        const isAbove = from.eye[1] >= -BOX.depth && from.eye[2] > BOX.top;
        if (!isAbove) continue;
        for (const { marks } of seen) {
          for (const mark of marks) assert.ok(!isBlocked(from.eye, from.matrix, mark), `${mark} from ${from.eye}`);
          count += marks.length;
        }
      }
    }
    assert.ok(count > 50);
  });

  it("leaves out the height from above the chip", () => {
    const seen = rulers(looking(900, Math.PI / 2));
    assert.deepEqual(seen.map(({ text }) => text), ["200 µm", "100 µm"]);
  });
});
