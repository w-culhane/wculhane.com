// What the 3D view of the chip gives to the viewer, from the real data
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, describe, it } from "node:test";
import { HEIGHT, loadChip, loadLibrary } from "../src/projects/cnn-accelerator/cnn-gates.js";
import { addDummies, grow, layerLevel, rowWidths, sceneOf } from "../src/projects/cnn-accelerator/cnn-chip-3d.js";

const METALS = Array.from({ length: 10 }, (_, i) => i + 1);
const PATHS = { "cnn-cells.json": "cells.json", "cnn-rtl.bin": "rtl/gates.bin", "cnn-hls.bin": "hls/gates.bin" };

for (const version of ["rtl", "hls"]) describe(`cnn-chip-3d.js ${version}`, () => {
  let chip;
  let scene;
  const usedPins = () => chip.places.filter(({ net }) => net >= 0);
  const boxesOf = (name) => {
    const { boxes } = scene.layers.find((layer) => layer.name === name);
    return Array.from({ length: boxes.length / 4 }, (_, i) => boxes.slice(4 * i, 4 * i + 4));
  };

  before(async () => {
    const original = globalThis.fetch;
    globalThis.fetch = async (url) => new Response(fs.readFileSync(path.join(process.env.LAYOUTS, PATHS[url.split("/").pop()])));
    try {
      const library = await loadLibrary();
      chip = await loadChip(version);
      scene = sceneOf(chip, library);
    } finally {
      globalThis.fetch = original;
    }
  });

  it("has every cell, wire, and via", () => {
    assert.equal(boxesOf("cells").length, chip.count);
    const count = (pattern) => scene.layers.filter(({ name }) => pattern.test(name)).reduce((sum, { boxes }) => sum + boxes.length / 4, 0);
    assert.equal(count(/^metal\d/), chip.wire.code.length + chip.rails.length + chip.patches.length + usedPins().length);
    assert.equal(count(/^via\d/), chip.via.code.length);
    assert.equal(count(/^cuts9$/), chip.power.vias.length);
    const { kinds, at, lower } = chip.power.stacks;
    const inStacks = (pattern) => [...at, ...lower.map(([, , kind]) => kind)].reduce((sum, kind) => sum + Object.entries(kinds[kind]).filter(([name]) => pattern.test(name)).flatMap(([, boxes]) => boxes).length, 0);
    assert.equal(count(/^cuts\d/), inStacks(/^via/));
    assert.equal(count(/^power\d/), inStacks(/^metal/) + chip.power.bars.length);
  });

  it("only puts the shapes in cells on layers of the cells", () => {
    for (const [layer] of scene.cells.flatMap(({ polygons }) => polygons)) {
      const { name, group } = scene.layers[layer] ?? {};
      assert.ok(name === "metal1" || [group].flat().includes("cells"), `${layer} is ${name}`);
    }
  });

  it("keeps the dummy silicon and gates away from each other and the filler cells", () => {
    const outline = ([layer, points]) => {
      const [x, y] = [0, 1].map((axis) => points.filter((_, i) => i % 2 === axis));
      return { name: scene.layers[layer].name, box: [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)] };
    };
    const kinds = scene.cells.filter(({ polygons }) => polygons.some(([layer]) => scene.layers[layer].name === "fill-active"));
    assert.ok(kinds.length > 0);
    for (const { width, polygons } of kinds) {
      const shapes = polygons.map(outline);
      const spare = shapes.filter(({ name }) => /^fill-(active|spacer)$/.test(name));
      const others = shapes.filter(({ name }) => !name.startsWith("fill-"));
      for (const one of spare) {
        const [a, b, c, d] = one.box;
        assert.ok(a > 0 && b > 0 && c < width && d < HEIGHT);
        for (const { box } of [...spare.filter((other) => other !== one), ...others]) {
          assert.ok(a >= box[2] || c <= box[0] || b >= box[3] || d <= box[1], `${one.box} touches ${box}`);
        }
      }
    }
  });

  it("keeps everything on the chip", () => {
    for (const { name, boxes } of scene.layers) {
      assert.ok(boxes.every((n) => Number.isFinite(n)), name);
      for (let i = 0; i < boxes.length; i += 4) {
        const [x, y, w, h] = boxes.slice(i, i + 4);
        assert.ok(w > 0 && h > 0 && x > -0.5 && y > -0.5 && x + w < scene.width + 0.5 && y + h < scene.height + 0.5, `${name} ${[x, y, w, h]}`);
      }
    }
  });

  it("has vias that touch the metals above and below them", () => {
    const named = Object.fromEntries(scene.layers.map((layer) => [layer.name, layer]));
    for (let i = 1; i < 10; i += 1) {
      assert.equal(named[`via${i}`].bottom, named[`metal${i}`].top);
      assert.equal(named[`via${i}`].top, named[`metal${i + 1}`].bottom);
    }
  });

  it("has no layers that go past the bottom of one above them, since the viewer draws them in order", () => {
    const layers = scene.layers.filter(({ isClear }) => !isClear); // it draws those last
    for (const a of layers) {
      for (const b of layers) {
        if ((a.only ?? b.only) !== (b.only ?? a.only)) continue; // they never show together
        assert.ok(a.bottom >= b.bottom || a.top <= b.bottom, `${a.name} and ${b.name}`);
      }
    }
  });

  const contains = ([x, y, w, h], [a, b, c, d]) => a > x - 1e-3 && b > y - 1e-3 && a + c < x + w + 1e-3 && b + d < y + h + 1e-3;

  it("has power vias that are all between two pieces of metal", () => {
    const rails = chip.rails.map(([x, y, long, wide]) => [x, y - wide / 2, long, wide]);
    // Sorted by row, since there are a lot of them
    const byRow = (boxes) => {
      const rows = new Map();
      for (const box of boxes) {
        for (let row = Math.floor(box[1]); row <= box[1] + box[3]; row += 1) rows.set(row, [...(rows.get(row) ?? []), box]);
      }
      return rows;
    };
    let below = byRow(rails);
    for (let i = 1; i < 10; i += 1) {
      const above = byRow(boxesOf(`power${i + 1}`));
      const cuts = boxesOf(`cuts${i}`);
      assert.ok(cuts.length > 1000);
      for (const cut of cuts) {
        for (const metal of [below, above]) assert.ok(metal.get(Math.floor(cut[1])).some((box) => contains(box, cut)), `cuts${i} ${cut}`);
      }
      below = above;
    }
  });

  it("connects each rail to only one of the power nets", () => {
    const { bars, nets, vias, stacks } = chip.power;
    const netOf = new Map();
    vias.forEach(([x, y, w, h], i) => {
      if (!("via1" in stacks.kinds[stacks.at[i]])) return;
      const [rail] = chip.rails.filter(([a, b, long]) => x > a && x < a + long && b > y && b < y + h);
      const net = nets[bars.findIndex((bar) => bar[3] > bar[2] && contains(bar, [x, y, w, h]))];
      assert.ok(net);
      assert.equal(netOf.get(rail[1]) ?? net, net);
      netOf.set(rail[1], net);
    });
    const inOrder = [...netOf].sort(([a], [b]) => a - b).map(([, net]) => net);
    assert.equal(inOrder.length, new Set(chip.rails.map(([, y]) => y)).size);
    inOrder.slice(1).forEach((net, i) => assert.notEqual(net, inOrder[i]));
  });

  it("has pins that touch the edges", () => {
    const onMetal = METALS.map((metal) => boxesOf(`metal${metal}`).slice(-usedPins().length));
    for (const { name, x, y, metal } of usedPins()) {
      const pin = onMetal[metal - 1].find((box) => contains([box[0] - 0.01, box[1] - 0.01, box[2] + 0.02, box[3] + 0.02], [x, y, 0, 0]));
      assert.ok(pin, name);
      const [a, b, w, h] = pin;
      assert.ok(Math.min(a, b, scene.width - a - w, scene.height - b - h) < 1e-3, name);
    }
  });

  it("ends flush wires at their ends", () => {
    const i = chip.wire.flush.findIndex((flush, at) => flush === 2 && chip.wire.code[at] === 2);
    const [x, y, long] = [chip.wire.x[i], chip.wire.y[i], chip.wire.length[i]];
    assert.ok(boxesOf("metal1").some((box) => [x - 0.0325, y - 0.0325, long + 0.0325, 0.065].every((n, at) => Math.abs(n - box[at]) < 1e-4)));
  });

  it("covers the chip with silicon, with an N-well under every PMOS and no NMOS", () => {
    const { boxes, colors } = scene.layers.find(({ name }) => name === "silicon");
    const all = Array.from(colors, (color, i) => ({ color, box: boxes.slice(4 * i, 4 * i + 4) }));
    const area = all.reduce((sum, { box: [, , w, h] }) => sum + w * h, 0);
    assert.ok(Math.abs(area - scene.width * scene.height) < 0.01);
    const at = (x, y) => all.find(({ box: [a, b, w, h] }) => x >= a && x <= a + w && y >= b && y <= b + h).color;
    const found = { NMOS: new Set(), PMOS: new Set() };
    for (let i = 0; i < chip.count; i += 97) {
      const { width, transistors } = chip.kinds[chip.kind[i]];
      for (const [type, , [x1, y1, x2, y2]] of transistors) {
        for (const [x, y] of [[x1 / 1000, y1 / 1000], [x2 / 1000, y2 / 1000]]) {
          found[type].add(at(chip.x[i] + (chip.turn[i] & 2 ? width - x : x), chip.y[i] + (chip.turn[i] & 1 ? HEIGHT - y : y)));
        }
      }
    }
    assert.equal(found.NMOS.size, 1);
    assert.equal(found.PMOS.size, 1);
    assert.notDeepEqual(found.NMOS, found.PMOS);
  });

  it("has contacts that reach either a source or drain, or the poly", () => {
    const named = Object.fromEntries(scene.layers.map((layer) => [layer.name, layer]));
    assert.equal(named.plug.bottom, named.nmos.top);
    assert.equal(named.plug.top, named.contact.bottom);
    assert.equal(named.contact.bottom, named.poly.top);
    assert.equal(named.contact.top, named.metal1.bottom);
    assert.equal(named.poly.bottom, named.channel.top);
    const key = (points) => points.join();
    for (const { polygons } of scene.cells) {
      const on = (name) => polygons.filter(([layer]) => scene.layers[layer].name === name).map(([, points]) => points);
      const deep = new Set(on("plug").map(key));
      const covers = (points, x, y) => points.filter((_, i) => i % 2 === 0).reduce((is, a, i) => {
        const [b, c, d] = [points[2 * i + 1], points[(2 * i + 2) % points.length], points[(2 * i + 3) % points.length]];
        return a === c && (b > y) !== (d > y) && x < a ? !is : is;
      }, false);
      for (const points of on("contact")) {
        const [x, y] = [(points[0] + points[4]) / 2, (points[1] + points[5]) / 2];
        assert.equal(on("poly").some((shape) => covers(shape, x, y)), !deep.has(key(points)));
        assert.equal([...on("nmos"), ...on("pmos")].some((shape) => covers(shape, x, y)), deep.has(key(points)));
      }
    }
  });

  it("adds dummy metal that doesn't touch any wires", () => {
    const named = (name) => scene.layers.find((layer) => layer.name === name);
    const before = scene.layers.map(({ boxes }) => boxes.length);
    addDummies(scene);
    scene.layers.forEach(({ name, boxes }, i) => assert.equal(boxes.length > before[i], name.startsWith("dummy"), name));
    for (const metal of METALS.slice(1)) {
      const dummies = boxesOf(`dummy${metal}`);
      assert.ok(dummies.every(([x, y, w, h]) => x > 0 && y > 0 && x + w < scene.width && y + h < scene.height));
      // The nearest wires are at least the smallest distance that the process allows
      const space = [0.07, 0.07, 0.14, 0.14, 0.14, 0.4, 0.4, 0.8, 0.8][metal - 2];
      const squares = new Map();
      const cover = ([x, y, w, h], each) => {
        for (let a = Math.floor((x - space) / 4); a <= (x + w + space) / 4; a += 1) {
          for (let b = Math.floor((y - space) / 4); b <= (y + h + space) / 4; b += 1) each(`${a} ${b}`);
        }
      };
      for (const box of dummies) cover(box, (key) => squares.set(key, [...(squares.get(key) ?? []), box]));
      for (const box of [`metal${metal}`, `pads${metal}`, `power${metal}`].flatMap(boxesOf)) {
        const [x, y, w, h] = box;
        cover(box, (key) => {
          for (const [a, b, c, d] of squares.get(key) ?? []) {
            assert.ok(x >= a + c + space - 1e-3 || a >= x + w + space - 1e-3 || y >= b + d + space - 1e-3 || b >= y + h + space - 1e-3, `${named(`dummy${metal}`).name} ${box}`);
          }
        });
      }
    }
  });

  it("fills every gap between cells, without going over any", () => {
    const widths = scene.cells.slice(chip.kinds.length).map(({ width }) => width);
    const [left] = chip.origin;
    const ends = rowWidths(chip);
    const rows = chip.rows.slice(0, -1).map((from, row) => (
      Array.from({ length: chip.rows[row + 1] - from }, (_, i) => [chip.x[from + i], chip.kinds[chip.kind[from + i]].width])));
    for (const { kind, x, y } of scene.gaps) rows[Math.round((y - chip.origin[1]) / HEIGHT)].push([x, widths[kind]]);
    for (const [i, row] of rows.entries()) {
      let end = left;
      for (const [x, wide] of row.sort(([a], [b]) => a - b)) {
        assert.ok(Math.abs(x - end) < 1e-3, `${x} after ${end}`);
        end = x + wide;
      }
      assert.ok(Math.abs(end - left - ends[i]) < 1e-3);
    }
  });

  if (version === "hls") {
    it("has a block for the image RAM, with no cells, fillers, or dummy metal in it", () => {
      const [x, y, w, h] = scene.block;
      const isIn = ([a, b, c, d]) => a < x + w && a + c > x && b < y + h && b + d > y;
      const ram = scene.layers.filter(({ name }) => name === "ram").sort((a, b) => a.bottom - b.bottom);
      assert.equal(ram[0].bottom, 0);
      ram.slice(1).forEach((layer, i) => assert.equal(layer.bottom, ram[i].top));
      assert.equal(ram.at(-1).top, scene.layers.find(({ name }) => name === "metal4").top);
      for (let i = 0; i < chip.count; i += 1) assert.ok(!isIn([chip.x[i], chip.y[i], chip.kinds[chip.kind[i]].width, HEIGHT]));
      for (const gap of scene.gaps) assert.ok(!isIn([gap.x, gap.y, scene.cells[chip.kinds.length + gap.kind].width, HEIGHT]));
      addDummies(scene);
      for (const metal of [1, 2, 3, 4]) {
        for (const name of ["metal", "pads", ...(metal > 1 ? ["power", "dummy"] : [])]) assert.ok(!boxesOf(`${name}${metal}`).some(isIn), `${name}${metal}`);
      }
    });
  }

  it("grows polygons on every side", () => {
    // An L, with a point in the middle of a side
    const points = [0, 0, 5, 0, 10, 0, 10, 4, 4, 4, 4, 10, 0, 10];
    const larger = [-1, -1, 5, -1, 11, -1, 11, 5, 5, 5, 5, 11, -1, 11];
    const reverse = (list) => list.map((_, i) => list[list.length - 2 - i + 2 * (i % 2)]);
    assert.deepEqual(grow(points, 1), larger);
    assert.deepEqual(grow(reverse(points), 1), reverse(larger));
  });

  it("only has polygons with square corners, which the viewer needs", () => {
    for (const { polygons } of scene.cells) {
      for (const [layer, points] of polygons) {
        assert.ok(scene.layers[layer]);
        for (let i = 0; i < points.length; i += 2) {
          const [x, y] = [points[(i + 2) % points.length], points[(i + 3) % points.length]];
          assert.ok(points[i] === x || points[i + 1] === y);
        }
      }
    }
  });

  it("maps every layer name to its stack peel level without floating vias", () => {
    assert.equal(layerLevel("cells"), 0);
    assert.equal(layerLevel("poly"), 0);
    assert.equal(layerLevel("metal1"), 1);
    assert.equal(layerLevel("via1"), 2);
    assert.equal(layerLevel("cuts4"), 5);
    assert.equal(layerLevel("power10"), 10);
    assert.equal(layerLevel("glass"), 10);
    for (const { name } of scene.layers) {
      const level = layerLevel(name);
      assert.ok(level >= 0 && level <= 10, `${name} -> ${level}`);
    }
  });
});
