// What the 3D views of the SRAMs give to the viewer, from the real layouts
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { around, levelOf, sceneOf } from "../src/projects/sram/sram-chip-3d.js";

const UNIT = 0.0005;
const area = (boxes) => boxes.reduce((sum, [, , w, h]) => sum + w * h, 0);
const touches = ([x, y, w, h], [a, b, c, d]) => x < a + c - 1e-6 && a < x + w - 1e-6 && y < b + d - 1e-6 && b < y + h - 1e-6;

it("covers everything around boxes once", () => {
  const holes = [[2, 0, 1, 10], [5, 3, 2, 4], [6, 8, 2, 1]];
  const boxes = around(holes, 10, 10);
  assert.equal(area(boxes) + area(holes), 100);
  const all = [...boxes, ...holes];
  all.forEach((one, i) => all.slice(i + 1).forEach((other) => assert.ok(!touches(one, other), `${one} and ${other}`)));
});

const FILES = {
  original: new URL("../src/projects/sram/_figures/layout.json", import.meta.url),
  final: path.join(process.env.SRAM, "layout-final.json"),
};

for (const [name, file] of Object.entries(FILES)) {
  describe(`3D ${name} layout`, () => {
    const raw = JSON.parse(fs.readFileSync(file));
    // As layer_paths in assets.py does it
    const path = (boxes) => boxes.map(([x, y, w, h]) => `M${x} ${y}h${w}v${h}h-${w}z`).join("");
    const layers = raw.layers.map(({ id, name, shapes, ...rest }) => (
      { id, name, d: path(shapes), ...Object.fromEntries(Object.entries(rest).map(([key, boxes]) => [key, path(boxes)])) }));
    const scene = sceneOf({ ...raw, layers });
    const named = Object.fromEntries(scene.layers.map((layer) => [layer.name, layer]));
    const boxesOf = (name) => Array.from({ length: named[name].boxes.length / 4 }, (_, i) => named[name].boxes.slice(4 * i, 4 * i + 4));

    it("has every shape and via", () => {
      for (const { id, shapes, vias } of raw.layers) {
        for (const layer of scene.layers.filter(({ name }) => name === id)) assert.equal(layer.boxes.length, 4 * shapes.length);
        if (vias) assert.equal(boxesOf(`${id}-vias`).length, vias.length);
      }
    });

    it("keeps everything on the chip", () => {
      assert.ok(Math.abs(scene.width - raw.w * UNIT) < 1e-9);
      for (const { name, boxes, color } of scene.layers) {
        assert.match(color, /^#[0-9a-f]{6}$/);
        for (let i = 0; i < boxes.length; i += 4) {
          const [x, y, w, h] = boxes.slice(i, i + 4);
          assert.ok(w > 0 && h > 0 && x > -0.02 && y > -0.02 && x + w < scene.width + 0.02 && y + h < scene.height + 0.02, `${name} ${[x, y, w, h]}`);
        }
      }
    });

    it("has no layers that go past the bottom of one above them, since the viewer draws them in order", () => {
      const solid = scene.layers.filter(({ isClear }) => !isClear);
      for (const a of solid) {
        for (const b of solid) {
          if ((a.only ?? b.only) !== (b.only ?? a.only)) continue; // they never show together
          assert.ok(a.bottom >= b.bottom || a.top <= b.bottom, `${a.name} and ${b.name}`);
        }
      }
    });

    it("has a material for everything, and glass around all of it above the silicon", () => {
      for (const { name, material } of scene.layers) assert.match(material ?? "", /^#[0-9a-f]{6}$/, name);
      const { glass } = named;
      assert.ok(glass.isClear && glass.only);
      assert.equal(glass.bottom, 0);
      assert.ok(scene.layers.every(({ top }) => top <= glass.top));
    });

    it("peels off the layers from the top", () => {
      const levels = ["silicon", "bpr", "gate", "contact-vias", "contact", "m0-vias", "m0", "m1", "m2", "m3", "glass"].map(levelOf);
      assert.deepEqual(levels, [0, 0, 0, 1, 1, 2, 2, 3, 4, 5, 5]);
    });

    it("has vias that touch the metals above and below them", () => {
      const ends = (name) => {
        const all = scene.layers.filter((layer) => layer.name === name);
        return [Math.min(...all.map(({ bottom }) => bottom)), Math.max(...all.map(({ top }) => top))];
      };
      const order = [["bpr"], ["contact"], ["m0"], ["m1"], ["m2"], ["m3"]].flat();
      order.slice(1).forEach((name, i) => {
        assert.deepEqual(ends(`${name}-vias`), [ends(order[i])[1], ends(name)[0]]);
        const below = name === "m0" ? [...boxesOf("contact"), ...boxesOf("gate")] : boxesOf(order[i]);
        for (const via of boxesOf(`${name}-vias`)) {
          for (const metal of [below, boxesOf(name)]) assert.ok(metal.some((box) => touches(box, via)), `${name} ${via}`);
        }
      });
      assert.equal(ends("gate")[1], ends("contact")[1]);
    });
  });
}
