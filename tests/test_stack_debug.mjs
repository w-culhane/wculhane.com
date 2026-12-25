import assert from "node:assert/strict";
import test from "node:test";
import { at, describe } from "../src/js/stack-debug.js";

const VIEW = { frames: [], cpu: [1], gpu: [], size: [1212, 756], sharpness: 0.8, samples: 0, stats: [950, 151_128, 136, 13], name: "GPU" };

test("the debug overlay sums up the frames", () => {
  assert.equal(at([3, 1, 2], 0.5), 2);
  const lines = describe({ ...VIEW, frames: [10, 10, 10, 50], gpu: [8, 9, 7] }).split("\n");
  assert.equal(lines[0], "50 fps · 10.0 ms · 95% under 50.0");
  assert.equal(lines[1], "GPU 8.0 ms · CPU 1.0 ms");
  assert.equal(lines[2], "1212×756 · 80% sharp · no antialiasing");
  assert.equal(lines[3], "151k triangles · 950 boxes");
});

test("the debug overlay works before it moves and without times from the GPU", () => {
  const lines = describe({ ...VIEW, gpu: [] }).split("\n");
  assert.equal(lines[0], "move it to measure");
  assert.match(lines[1], /^GPU – · CPU 1.0 ms/);
});
