// Unit tests for what the CNN accelerator's WebGL2 renderer gives to its shaders, which don't run here.
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import { contains } from "../src/projects/cnn-accelerator/cnn-cell.js";
import { HEIGHT, kindOf, ownersOf, SITE, wireBox } from "../src/projects/cnn-accelerator/cnn-gates.js";
import { createGl, pack, rectanglesIn } from "../src/projects/cnn-accelerator/cnn-gates-gl.js";
import { loadTestData, makeNode } from "./cnn_test_helpers.mjs";

let library;
let chips;

before(async () => {
  ({ library, chips } = await loadTestData());
});

const isNear = (a, b, what) => assert.ok(Math.abs(a - b) < 0.002, `${what}: ${a} and ${b}`);

describe("cnn-gates-gl.js", () => {
  it("does without WebGL2", () => {
    assert.equal(createGl(makeNode("canvas"), library), null);
  });

  it("packs every wire with its box, net, and tile", () => {
    for (const chip of Object.values(chips)) {
      const { wires, wirePlace, wireFirst, tiles } = pack(chip, library.vias.length);
      const nets = ownersOf(chip.firstWire);
      assert.equal(new Set(wirePlace).size, chip.wire.code.length);
      assert.equal(wireFirst.length, 24 * tiles + 1);
      assert.equal(wireFirst.at(-1), chip.wire.code.length);
      for (let i = 0; i < nets.length; i += 101) {
        const [a, b, c] = wires.subarray(3 * wirePlace[i], 3 * wirePlace[i] + 3);
        assert.equal((a >>> 18) | (((b >>> 18) & 511) << 14), nets[i]);
        const code = b >>> 27;
        assert.equal(code, chip.wire.code[i]);
        // As the shader puts it together
        const [metal, x, y, w, h] = wireBox(chip, i);
        const wide = code & 1 ? w : h;
        const [before, after] = [c & 0x40000000 ? 0 : wide / 2, c & 0x80000000 ? 0 : wide / 2];
        isNear((a & 0x3ffff) / 400 - (code & 1 ? wide / 2 : before), x, `x of ${i} on ${metal}`);
        isNear((b & 0x3ffff) / 400 - (code & 1 ? before : wide / 2), y, `y of ${i} on ${metal}`);
        isNear((c & 0x3ffff) / 400 + before + after, code & 1 ? h : w, `length of ${i} on ${metal}`);
      }
    }
  });

  it("packs every via and cell", () => {
    for (const chip of Object.values(chips)) {
      const { vias, cells, viaFirst } = pack(chip, library.vias.length);
      assert.equal(viaFirst.at(-1), chip.via.code.length);
      const nets = ownersOf(chip.firstVia);
      const all = (values) => values.reduce((sum, value) => sum + value, 0);
      assert.equal(all(Array.from({ length: nets.length }, (_, i) => (vias[2 * i] >>> 18) | ((vias[2 * i + 1] >>> 18) << 14))), all(nets));
      for (let i = 0; i < chip.count; i += 101) {
        isNear(chip.origin[0] + (cells[2 * i] & 65535) * SITE, chip.x[i], "x");
        isNear(chip.origin[1] + (cells[2 * i] >>> 16) * HEIGHT, chip.y[i], "y");
        isNear((cells[2 * i + 1] & 255) * SITE, kindOf(chip, i).width, "width");
        assert.equal((cells[2 * i + 1] >>> 8) & 3, chip.turn[i]);
      }
    }
  });

  it("covers the shapes in cells with rectangles", () => {
    for (const kind of library.kinds) {
      for (const points of kind.shapes.flat()) {
        const boxes = rectanglesIn(points);
        const [xs, ys] = [0, 1].map((side) => [...new Set(points.filter((_, i) => i % 2 === side))].sort((a, b) => a - b));
        for (let i = 1; i < xs.length; i += 1) {
          for (let j = 1; j < ys.length; j += 1) {
            const [x, y] = [(xs[i] + xs[i - 1]) / 2, (ys[j] + ys[j - 1]) / 2];
            assert.equal(boxes.some(([x1, y1, x2, y2]) => x > x1 && x < x2 && y > y1 && y < y2), contains(points, x, y), kind.name);
          }
        }
      }
    }
  });
});
