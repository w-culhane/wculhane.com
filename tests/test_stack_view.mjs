import assert from "node:assert/strict";
import test from "node:test";

import { createPacer, showScene } from "../src/js/stack-view.js";
import { makeNode } from "./cnn_test_helpers.mjs";

class MockViewer {
  static instances = [];
  constructor(canvas, width, height, nearest, isSmooth) {
    this.isSmooth = isSmooth;
    this.canvas = canvas;
    this.width = width;
    this.height = height;
    this.nearest = nearest;
    this.shown = new Map();
    this.paints = new Map();
    this.stretch = 1;
    this.reflections = true;
    this.freed = false;
    MockViewer.instances.push(this);
  }
  add_layer() {}
  clear_layer() {}
  base_layer() {}
  round_layer() {}
  add_boxes() {}
  look_like() {}
  show_layer(i, on) { this.shown.set(i, on); }
  set_stretch(s) { this.stretch = s; }
  set_reflections(on) { this.reflections = on; }
  paint_layer(i, color, shine) { this.paints.set(i, [color, shine]); }
  look_from() {}
  resize() {}
  draw() { return false; }
  level() { return 1; }
  level_bounds() { return [0.5, 4]; }
  view() { return [0, 0, 0, 0, 0.75, 10]; }
  is_fitted() { return true; }
  fit_view() { return [0, 0, 0, 0, 0.75, 10]; }
  zoom_view() { return [0, 0, 0, 0, 0.75, 8]; }
  set_view() {}
  zoom() {}
  pan() {}
  pan_at() {}
  orbit() {}
  elevate() {}
  matrix() { return []; }
  eye() { return [0, 0, 0]; }
  prepare() { return false; }
  free() { this.freed = true; }
}

function makeScene(name = "v1") {
  return {
    width: 100,
    height: 100,
    layers: [
      { name: "m1", group: "m1", bottom: 0, top: 1, color: "#ff0000", material: "#f4c2ae", boxes: [0, 0, 10, 10] },
      { name: "m2", group: "m2", bottom: 1, top: 2, color: "#00ff00", material: "#a7a39c", boxes: [0, 0, 10, 10] },
      { name: `${name}-oxide`, group: "oxide", bottom: 0, top: 2, color: "#343535", material: "#343535", isClear: true, boxes: [] },
    ],
  };
}

function makeStackHost({ withOxideToggle = true, withVersions = false } = {}) {
  const host = makeNode("figure");
  const root = makeNode("div");
  root.className = "chip";
  const img = makeNode("img");
  img.alt = "Stack image";
  root.append(img);

  const bar = makeNode("div");
  bar.className = "viewer-bar";
  const mkBtn = (action, pressed = "false") => {
    const b = makeNode("button");
    b.setAttribute("data-action", action);
    b.setAttribute("aria-pressed", pressed);
    return b;
  };
  const realistic = mkBtn("realistic", "false");
  const reflections = mkBtn("reflections", "true");
  const rulers = mkBtn("rulers", "false");
  const expand = mkBtn("expand", "false");
  const fit = mkBtn("fit", "false");

  const slider = makeNode("input");
  slider.value = "0.5";
  const sliderOut = makeNode("output");
  const sliderWrap = makeNode("label");
  sliderWrap.append(slider, sliderOut);
  slider.nextElementSibling = sliderOut;

  const peel = makeNode("input");
  peel.setAttribute("data-action", "peel");
  peel.max = "3";
  peel.value = "3";
  const peelOut = makeNode("output");
  const peelWrap = makeNode("label");
  peelWrap.append(peel, peelOut);
  peel.nextElementSibling = peelOut;

  const groups = withOxideToggle ? ["m1", "m2", "oxide"] : ["m1", "m2"];
  const toggles = {};
  bar.append(realistic, reflections, rulers, expand, fit, sliderWrap, peelWrap);
  for (const group of groups) {
    const t = makeNode("button");
    t.setAttribute("data-group", group);
    t.setAttribute("aria-pressed", "true");
    t.append(Object.assign(makeNode("span"), { className: "key" }));
    toggles[group] = t;
    bar.append(t);
  }
  const versions = {};
  if (withVersions) {
    for (const v of ["v1", "v2"]) {
      const vb = makeNode("button");
      vb.setAttribute("data-version", v);
      vb.setAttribute("aria-pressed", String(v === "v1"));
      versions[v] = vb;
      bar.append(vb);
    }
  }
  host.append(root, bar);
  return { host, root, bar, realistic, reflections, rulers, slider, peel, toggles, versions };
}

test("edges are smooth unless the screen is dense and the scene is crowded", async () => {
  const before = globalThis.devicePixelRatio;
  const isSmooth = async (density, count) => {
    MockViewer.instances = [];
    globalThis.devicePixelRatio = density;
    const scene = makeScene("v1");
    scene.layers[0].boxes = new Array(4 * count).fill(1);
    const handle = await showScene(makeStackHost({}).host, { Viewer: MockViewer, nearest: 0.1, levelOf: () => 0, lowest: 1, scene, title: "", label: "" });
    handle.destroy();
    return MockViewer.instances[0].isSmooth;
  };
  try {
    assert.equal(await isSmooth(1, 100_000), true);
    assert.equal(await isSmooth(2, 100), true);
    assert.equal(await isSmooth(2, 100_000), false);
  } finally {
    globalThis.devicePixelRatio = before;
  }
});

test("showScene layer toggles, alt-click solo/unsolo, peel, realistic with/without oxide, version switch, and destroy", async () => {
  MockViewer.instances = [];
  const levelOf = (name) => (name.startsWith("m1") ? 2 : name.startsWith("m2") ? 3 : 0);

  // With oxide toggle and versions
  const ui = makeStackHost({ withOxideToggle: true, withVersions: true });
  const handle = await showScene(ui.host, {
    Viewer: MockViewer,
    nearest: 0.1,
    levelOf,
    lowest: 1,
    scene: makeScene("v1"),
    title: "V1",
    label: "V1 3D",
    getVersion: async (v) => ({ scene: makeScene(v), title: v.toUpperCase(), label: `${v} 3D` }),
  });
  const first = MockViewer.instances[0];
  assert.equal(first.shown.get(0), true);
  assert.equal(first.shown.get(1), true);

  // Toggle m1 off and on
  ui.toggles.m1.click();
  assert.equal(ui.toggles.m1.getAttribute("aria-pressed"), "false");
  assert.equal(first.shown.get(0), false);
  ui.toggles.m1.click();
  assert.equal(first.shown.get(0), true);

  // Alt-click solo and unsolo m2
  ui.toggles.m2.click({ altKey: true });
  assert.equal(first.shown.get(0), false);
  assert.equal(first.shown.get(1), true);
  ui.toggles.m2.click({ altKey: true });
  assert.equal(first.shown.get(0), true);
  assert.equal(first.shown.get(1), true);

  // Peel slider hides m2 (level 3 > 2)
  ui.peel.value = "2";
  ui.peel.dispatch("input");
  assert.equal(first.shown.get(0), true);
  assert.equal(first.shown.get(1), false);
  assert.equal(ui.peel.nextElementSibling.textContent, "≤M1");

  // Realistic mode disables slider and oxide toggle, enables reflections
  ui.realistic.click();
  assert.equal(ui.realistic.getAttribute("aria-pressed"), "true");
  assert.equal(ui.slider.disabled, true);
  assert.equal(ui.toggles.oxide.disabled, true);
  assert.equal(ui.reflections.disabled, false);

  // Switch version frees old viewer
  ui.versions.v2.click();
  await settled();
  assert.equal(first.freed, true);
  assert.equal(ui.versions.v2.getAttribute("aria-pressed"), "true");
  const second = MockViewer.instances[1];
  assert.ok(second);

  handle.destroy();
  assert.equal(second.freed, true);

  // Without oxide toggle, realistic toggle should not throw
  const uiNoOxide = makeStackHost({ withOxideToggle: false });
  const handle2 = await showScene(uiNoOxide.host, {
    Viewer: MockViewer,
    nearest: 0.1,
    levelOf,
    lowest: 1,
    scene: makeScene("no-ox"),
    title: "No oxide",
    label: "No oxide 3D",
  });
  uiNoOxide.realistic.click();
  assert.equal(uiNoOxide.realistic.getAttribute("aria-pressed"), "true");
  handle2.destroy();
});

test("frames only get less sharp when they are slow and that helps", () => {
  // Draw many frames that each take some time for how sharp they are, and get how sharp that ends up.
  const run = (timeOf) => {
    const pacer = createPacer();
    for (let i = 0; i < 200; i += 1) pacer.add(timeOf(pacer.part));
    return pacer.part;
  };
  assert.equal(run(() => 16), 1);
  // Mostly from pixels
  const part = run((sharp) => 40 * sharp ** 2);
  assert.ok(part < 1 && 40 * part ** 2 <= 24);
  assert.ok(run((sharp) => 200 * sharp ** 2) >= 0.5);
  // On a screen that shows 60 frames each second, where one step isn't enough to be in time for an earlier one
  const shown = (ms) => Math.ceil(ms * 0.06) / 0.06;
  assert.ok(shown(30 * run((sharp) => shown(30 * sharp ** 2)) ** 2) < 17);
  // Limited by something else
  assert.equal(run(() => 33), 1);
});

test("frames get sharper again once they are fast", () => {
  const pacer = createPacer();
  const run = (count, timeOf) => {
    const parts = [];
    for (let i = 0; i < count; i += 1) {
      pacer.add(timeOf(pacer.part));
      parts.push(pacer.part);
    }
    return parts;
  };
  assert.ok(run(100, (sharp) => 80 * sharp ** 2).at(-1) < 0.6);
  assert.equal(run(200, () => 16).at(-1), 1);
  // It tries sharper ones less and less if they are still slow.
  const parts = run(4000, (sharp) => 40 * sharp ** 2);
  assert.ok(parts.filter((part, i) => i && part !== parts[i - 1]).length < 20);
  // It tries again after a change, even if fewer pixels didn't help before.
  pacer.restart();
  assert.equal(run(200, () => 33).at(-1), 1);
  assert.equal(run(200, (sharp) => 80 * sharp ** 2).at(-1), 1);
  pacer.restart();
  assert.ok(run(100, (sharp) => 80 * sharp ** 2).at(-1) < 0.6);
});

// Wait for anything that doesn't need a timer.
const settled = () => new Promise((resolve) => { setImmediate(resolve); });

// Show a scene on a pretend screen, where each frame takes some time for how sharp it is.
async function withScreen(costOf, act) {
  const names = ["requestAnimationFrame", "cancelAnimationFrame", "setTimeout", "clearTimeout"];
  const saved = names.map((name) => globalThis[name]);
  const REFRESH = 1000 / 60;
  let [now, id, cost, canvas] = [0, 0, 0, null];
  let frames = new Map();
  const timers = new Map();
  const sizes = []; // how sharp the canvas was made each time
  globalThis.requestAnimationFrame = (fn) => { frames.set(++id, fn); return id; };
  globalThis.cancelAnimationFrame = (key) => frames.delete(key);
  globalThis.setTimeout = (fn, ms = 0) => { timers.set(++id, { fn, at: now + ms }); return id; };
  globalThis.clearTimeout = (key) => timers.delete(key);
  class ScreenViewer extends MockViewer {
    constructor(...values) { super(...values); canvas = this.canvas; }
    look_like() {}
    resize(...size) { sizes.push(size[2]); }
    draw() { cost += costOf(sizes.at(-1) ?? 1); return false; }
  }
  const ui = makeStackHost();
  const handle = await showScene(ui.host, {
    Viewer: ScreenViewer, nearest: 0.1, levelOf: () => 0, lowest: 1, scene: makeScene(), title: "Slow", label: "Slow 3D",
  });
  const run = (count, isMoving) => {
    for (let i = 0; i < count; i += 1) {
      const next = Math.max(1, Math.ceil((cost - 0.01) / REFRESH)) * REFRESH + now;
      cost = 0;
      for (;;) {
        const [key, timer] = [...timers].sort((a, b) => a[1].at - b[1].at)[0] ?? [];
        if (!timer || timer.at > next) break;
        timers.delete(key);
        now = Math.max(now, timer.at);
        timer.fn();
      }
      now = next;
      if (isMoving) ui.slider.dispatch("input"); // browsers send these right before a frame
      const ready = frames;
      frames = new Map();
      for (const fn of ready.values()) fn(now);
    }
  };
  try {
    await act({ ui, sizes, move: (count) => run(count, true), rest: (count) => run(count, false), canvas: () => canvas });
  } finally {
    handle.destroy();
    names.forEach((name, i) => { globalThis[name] = saved[i]; });
  }
}

test("a slow view stays less sharp until it stops", async () => {
  await withScreen((sharp) => 800 * sharp ** 2, ({ sizes, move, rest }) => {
    move(40);
    assert.ok(sizes.at(-1) < 0.6);
    const count = sizes.length;
    move(40); // over 150 ms each
    assert.equal(sizes.length, count);
    rest(30);
    assert.equal(sizes.at(-1), 1);
  });
});

test("a view is sharp after it gets its context back", async () => {
  await withScreen((sharp) => 60 * sharp ** 2, async ({ sizes, move, rest, canvas }) => {
    move(40);
    assert.ok(sizes.at(-1) < 1);
    canvas().dispatch("webglcontextlost");
    rest(30);
    canvas().dispatch("webglcontextrestored");
    await settled();
    rest(30);
    assert.equal(sizes.at(-1), 1);
  });
});
