import assert from "node:assert/strict";
import test from "node:test";

import { describe, grow, netAt, netRects, outline, pathRects } from "../src/projects/sram/sram-layout.js";

test("sram layout describe handles named, unnamed, and positional nets", () => {
  assert.equal(describe("WWL0"), "WWL0: write word line 0");
  assert.equal(describe("Q@1 2"), "Q: stored bit, word line 1, column 2");
  assert.equal(describe("FFmid@3 1"), "between the latches, bit 3, latch 1");
  assert.equal(describe("SAoa@2"), "A: rises when RD is low, bit 2");
  assert.equal(describe("WWL1in"), "word line 1 before the pass transistor");
  assert.equal(describe("NC42"), "unconnected contact");
});

test("sram layout geometry helpers: pathRects, outline, grow", () => {
  const rects = pathRects("M10 -5h20v30h-20zM0 0h5v6h-5z");
  assert.deepEqual(rects, [[10, -5, 20, 30], [0, 0, 5, 6]]);
  assert.equal(outline(rects), "M10 -5h20v30h-20zM0 0h5v6h-5z");
  assert.deepEqual(grow([10, 20, 30, 40], 5), [5, 15, 40, 50]);
});

test("sram layout netRects and netAt respect layer priority, edges, and dummies", () => {
  // Layer codes match meta.json layerOrder: bpr=0, contact=1, gate=2, m0=3, m1=4, m2=5, m3=6
  const data = {
    nets: {
      VDD: [0, 0, 0, 100, 100], // bpr (no black edge)
      WWL0: [3, 10, 10, 40, 20], // m0
      RWL0: [4, 15, 12, 20, 16], // m1 (above m0)
    },
    dummies: [[70, 10, 10, 20]],
  };
  const allVisible = () => true;
  const noM1 = (layer) => layer !== 4;

  assert.deepEqual(netRects(data, "WWL0", allVisible), [[10, 10, 40, 20]]);
  assert.deepEqual(netRects(data, "RWL0", noM1), []);

  // Topmost net wins
  assert.deepEqual(netAt(data, 20, 20, 2, allVisible), ["RWL0", 4]);
  // With m1 hidden, m0 is hit
  assert.deepEqual(netAt(data, 20, 20, 2, noM1), ["WWL0", 3]);
  // Within black edge margin (4.5) of m0, returns null at layer 3
  assert.deepEqual(netAt(data, 6.5, 20, 1, allVisible), [null, 3]);
  // Inside dummy gate returns null at gate layer (2)
  assert.deepEqual(netAt(data, 75, 20, 1, allVisible), [null, 2]);
  // Power rail has no edge margin blocking
  assert.deepEqual(netAt(data, 90, 90, 1, allVisible), ["VDD", 0]);
});
