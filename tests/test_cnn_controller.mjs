// Unit tests for CNN accelerator painter, pan/zoom viewer, and layout controller.
import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import { bindPanZoom, createViewer } from "../src/js/viewer.js";
import { COLORS } from "../src/projects/cnn-accelerator/cnn-colors.js";
import { kindOf, resetCache } from "../src/projects/cnn-accelerator/cnn-gates.js";
import { createPainter } from "../src/projects/cnn-accelerator/cnn-gates-view.js";
import { lookAt, membersOf } from "../src/projects/cnn-accelerator/cnn-layout-model.js";
import { build as buildLayouts } from "../src/projects/cnn-accelerator/cnn-layouts.js";
import { baseFetch, loadTestData, makeHost, makeNode } from "./cnn_test_helpers.mjs";

let library;
let chips;

before(async () => {
  ({ library, chips } = await loadTestData());
});

// There is no WebGL2 here, so these are for the 2D canvas that is used without it.
const only2d = (make) => (type) => (type === "2d" ? make() : null);

describe("cnn-gates-view.js createPainter()", () => {
  it("shows metal from the top layer down before transistors, and then only as outlines, without WebGL2", () => {
    const [drawn, cleared] = [new Set(), new Set()];
    const makeCtx = () => {
      const target = { globalAlpha: 1, globalCompositeOperation: "source-over", measureText: () => ({ width: 0 }) };
      for (const name of ["resetTransform", "clearRect", "setTransform", "strokeRect", "beginPath", "moveTo", "lineTo", "closePath", "rect", "stroke", "save", "restore", "clip", "translate", "rotate", "drawImage", "fillText", "strokeText"]) target[name] = () => {};
      target.fillRect = () => drawn.add(target.fillStyle);
      target.fill = () => (target.globalCompositeOperation === "destination-out" ? cleared : drawn).add(target.fillStyle);
      return target;
    };
    const origCreate = globalThis.document.createElement;
    globalThis.document.createElement = (tag) => Object.assign(origCreate(tag), { getContext: only2d(makeCtx) });
    try {
      const canvas = Object.assign(makeNode("canvas"), { clientWidth: 800, clientHeight: 600, getContext: only2d(makeCtx) });
      const painter = createPainter(canvas, library);
      const base = { chip: chips.rtl, left: 0, top: 0, ...lookAt(new Map(), chips.rtl, { version: "rtl" }, "rtl") };
      const layersAt = (scale) => {
        drawn.clear();
        cleared.clear();
        painter.draw([130 - 400 / scale, 130 - 300 / scale, 800 / scale], [base]);
        const some = (colors) => ["metal4", "metal3", "metal2", "poly"].filter((layer) => colors.has(COLORS.layers[layer]));
        return [some(drawn), some(cleared)];
      };
      assert.deepEqual(layersAt(5), [[], []]);
      assert.deepEqual(layersAt(9), [["metal4"], []]);
      assert.deepEqual(layersAt(22), [["metal4", "metal3"], []]);
      assert.deepEqual(layersAt(30), [["metal4", "metal3", "metal2", "poly"], []]);
      assert.deepEqual(layersAt(55), [["metal4", "metal3", "metal2", "poly"], ["metal4", "metal3"]]);
      assert.deepEqual(layersAt(100), [["metal4", "metal3", "metal2", "poly"], ["metal4", "metal3", "metal2"]]);
    } finally {
      globalThis.document.createElement = origCreate;
    }
  });

  it("draws far, near, high, selected-cell, and toggled layers without NaN coordinates", () => {
    const ops = [];
    const checkFinite = (name, args) => {
      for (const v of args) if (typeof v === "number") assert.ok(Number.isFinite(v), `Non-finite ${name}: ${JSON.stringify(args)}`);
    };
    const makeCtx = () => ({
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      lineJoin: "miter",
      globalAlpha: 1,
      font: "",
      textAlign: "",
      textBaseline: "",
      resetTransform() {},
      clearRect(...args) { checkFinite("clearRect", args); ops.push("clearRect"); },
      setTransform(...args) { checkFinite("setTransform", args); },
      fillRect(...args) { checkFinite("fillRect", args); ops.push("fillRect"); },
      strokeRect(...args) { checkFinite("strokeRect", args); ops.push("strokeRect"); },
      beginPath() {},
      moveTo(...args) { checkFinite("moveTo", args); },
      lineTo(...args) { checkFinite("lineTo", args); },
      closePath() {},
      rect(...args) { checkFinite("rect", args); },
      fill() { ops.push("fill"); },
      stroke() { ops.push("stroke"); },
      save() {},
      restore() {},
      clip() {},
      translate(...args) { checkFinite("translate", args); },
      rotate(...args) { checkFinite("rotate", args); },
      drawImage() { ops.push("drawImage"); },
      measureText: (text) => ({ width: String(text).length * 7 }),
      fillText(text, ...args) { checkFinite("fillText", args); ops.push(`fillText:${text}`); },
      strokeText(text, ...args) { checkFinite("strokeText", args); ops.push(`strokeText:${text}`); },
    });
    const origCreate = globalThis.document.createElement;
    globalThis.document.createElement = (tag) => {
      const node = origCreate(tag);
      if (tag === "canvas") node.getContext = only2d(makeCtx);
      return node;
    };
    try {
      const canvas = makeNode("canvas");
      canvas.clientWidth = 800;
      canvas.clientHeight = 600;
      canvas.getContext = only2d(makeCtx);
      const painter = createPainter(canvas, library);
      const chip = chips.rtl;
      const look = lookAt(new Map(), chip, { version: "rtl" }, "rtl");
      const base = { chip, left: 0, top: 0, ...look };

      ops.length = 0;
      painter.draw([0, 0, chip.size[0]], [base]);
      assert.ok(ops.includes("fillRect"));

      ops.length = 0;
      const cell = Math.floor(chip.count / 2);
      const cx = chip.x[cell];
      const cy = chip.y[cell];
      painter.draw([cx - 10, cy - 10, 25], [base]);
      assert.ok(ops.includes("fill"));
      const withMetal1 = ops.filter((o) => o === "fill" || o === "stroke").length;

      painter.toggle("metal1");
      painter.toggle("poly");
      ops.length = 0;
      painter.draw([cx - 10, cy - 10, 25], [base]);
      assert.ok(ops.filter((o) => o === "fill" || o === "stroke").length < withMetal1);
      painter.toggle("metal1");
      painter.toggle("poly");

      ops.length = 0;
      painter.draw([0, 0, 12], [base]);
      assert.ok(ops.length > 0);
      painter.toggle("power");
      ops.length = 0;
      painter.draw([0, 0, 12], [base]);
      painter.toggle("power");

      const haCell = Array.from({ length: chip.count }, (_, i) => i).find((i) => kindOf(chip, i).name.startsWith("HA_"));
      assert.ok(haCell !== undefined);
      for (const pick of [null, "net A", "device 0", "part 0"]) {
        ops.length = 0;
        painter.draw([chip.x[haCell] - 2, chip.y[haCell] - 2, 5], [{ ...base, selected: haCell, pick }]);
        assert.ok(ops.some((o) => o.startsWith("fillText:")), `Expected gate labels at NAMES scale for pick=${pick}`);
      }
    } finally {
      globalThis.document.createElement = origCreate;
    }
  });

  it("omits hidden NMOS/PMOS diffusion and devices when highlighting a picked net or device", () => {
    const moveCounts = [];
    const makeCtx = () => ({
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1,
      lineJoin: "miter",
      globalAlpha: 1,
      font: "",
      textAlign: "",
      textBaseline: "",
      resetTransform() {},
      clearRect() {},
      setTransform() {},
      fillRect() {},
      strokeRect() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      closePath() {},
      rect() {},
      fill() {},
      stroke() {},
      save() {},
      restore() {},
      clip() {},
      translate() {},
      rotate() {},
      drawImage() {},
      measureText: (text) => ({ width: String(text).length * 7 }),
      fillText() {},
      strokeText() {},
    });
    const origPath2D = globalThis.Path2D;
    const origCreate = globalThis.document.createElement;
    let currentMoves = 0;
    globalThis.Path2D = class {
      moveTo() { currentMoves += 1; }
      lineTo() {}
      closePath() {}
    };
    globalThis.document.createElement = (tag) => {
      const node = origCreate(tag);
      if (tag === "canvas") node.getContext = only2d(makeCtx);
      return node;
    };
    try {
      const canvas = makeNode("canvas");
      canvas.clientWidth = 800;
      canvas.clientHeight = 600;
      canvas.getContext = only2d(makeCtx);
      const painter = createPainter(canvas, library);
      const chip = chips.rtl;
      const invCell = Array.from({ length: chip.count }, (_, i) => i).find((i) => kindOf(chip, i).name.startsWith("INV_"));
      const look = lookAt(new Map(), chip, { version: "rtl" }, "rtl");
      const base = { chip, left: 0, top: 0, ...look };

      // Measure net A highlight with all layers on vs NMOS+PMOS off
      painter.toggle("metal1");
      painter.toggle("poly");
      currentMoves = 0;
      painter.draw([chip.x[invCell] - 2, chip.y[invCell] - 2, 5], [{ ...base, selected: invCell, pick: "net ZN" }]);
      moveCounts.push(currentMoves);

      painter.toggle("nmos");
      painter.toggle("pmos");
      currentMoves = 0;
      painter.draw([chip.x[invCell] - 2, chip.y[invCell] - 2, 5], [{ ...base, selected: invCell, pick: "net ZN" }]);
      moveCounts.push(currentMoves);
      assert.ok(moveCounts[1] < moveCounts[0], `Expected fewer Path2D polygons when nmos/pmos hidden: ${JSON.stringify(moveCounts)}`);

      // Hidden transistor device pick produces zero device polygons
      const devMoves = [];
      painter.toggle("nmos"); // NMOS on, PMOS off
      const invKind = kindOf(chip, invCell);
      const pmosIdx = invKind.transistors.findIndex(([t]) => t === "PMOS");
      const nmosIdx = invKind.transistors.findIndex(([t]) => t === "NMOS");
      currentMoves = 0;
      painter.draw([chip.x[invCell] - 2, chip.y[invCell] - 2, 5], [{ ...base, selected: invCell, pick: `device ${nmosIdx}` }]);
      devMoves.push(currentMoves);
      currentMoves = 0;
      painter.draw([chip.x[invCell] - 2, chip.y[invCell] - 2, 5], [{ ...base, selected: invCell, pick: `device ${pmosIdx}` }]);
      devMoves.push(currentMoves);
      assert.ok(devMoves[1] < devMoves[0], `Expected fewer Path2D polygons for hidden PMOS device: ${JSON.stringify(devMoves)}`);
    } finally {
      globalThis.Path2D = origPath2D;
      globalThis.document.createElement = origCreate;
    }
  });
});

describe("src/js/viewer.js", () => {
  it("handles drag threshold, pinch, wheel modifier, keyboard shortcuts, and destroy() in bindPanZoom()", () => {
    const target = makeNode("div");
    const calls = { drag: 0, pinch: 0, end: [], wheel: 0, keyPan: 0, zoom: [], fit: 0, actual: 0, expand: 0 };
    const handle = bindPanZoom(target, {
      onDrag: () => { calls.drag += 1; },
      onPinch: () => { calls.pinch += 1; },
      onGestureEnd: (info) => calls.end.push(info),
      wheelRequiresModifier: () => true,
      onWheelZoom: () => { calls.wheel += 1; },
      onKeyPan: () => { calls.keyPan += 1; },
      onZoomStep: (f) => calls.zoom.push(f),
      onFit: () => { calls.fit += 1; },
      onActual: () => { calls.actual += 1; },
      onExpand: () => { calls.expand += 1; },
    });

    target.dispatch("pointerdown", { pointerType: "mouse", button: 0, pointerId: 1, clientX: 10, clientY: 10 });
    target.dispatch("pointermove", { pointerType: "mouse", pointerId: 1, clientX: 12, clientY: 12 });
    assert.equal(calls.drag, 0);
    assert.equal(handle.dragged, false);

    target.dispatch("pointermove", { pointerType: "mouse", pointerId: 1, clientX: 30, clientY: 10 });
    assert.equal(calls.drag, 1);
    assert.equal(handle.dragged, true);
    assert.ok(target.classList.contains("dragging"));
    target.dispatch("pointerup", { pointerType: "mouse", pointerId: 1 });
    assert.deepEqual(calls.end.at(-1), { wasDragging: true, wasPinching: false });

    target.dispatch("pointerdown", { pointerType: "touch", pointerId: 2, clientX: 0, clientY: 0 });
    target.dispatch("pointerdown", { pointerType: "touch", pointerId: 3, clientX: 100, clientY: 0 });
    target.dispatch("pointermove", { pointerType: "touch", pointerId: 3, clientX: 150, clientY: 0 });
    assert.equal(calls.pinch, 1);
    target.dispatch("pointerup", { pointerType: "touch", pointerId: 2 });
    target.dispatch("pointerup", { pointerType: "touch", pointerId: 3 });

    target.dispatch("wheel", { deltaY: -40, deltaMode: 0, ctrlKey: false, metaKey: false, clientX: 10, clientY: 10 });
    assert.equal(calls.wheel, 0);
    target.dispatch("wheel", { deltaY: -40, deltaMode: 0, ctrlKey: true, metaKey: false, clientX: 10, clientY: 10 });
    assert.equal(calls.wheel, 1);

    for (const key of ["ArrowLeft", "+", "-", "0", "1", "f", "Enter"]) {
      target.dispatch("keydown", { key, ctrlKey: false, metaKey: false, altKey: false });
    }
    assert.equal(calls.keyPan, 1);
    assert.equal(calls.zoom.length, 2);
    assert.equal(calls.fit, 1);
    assert.equal(calls.actual, 1);
    assert.equal(calls.expand, 2);

    handle.destroy();
    target.dispatch("keydown", { key: "0", ctrlKey: false, metaKey: false, altKey: false });
    assert.equal(calls.fit, 1);
  });

  it("supports secondary dragButtons, passes drag/key info, and suppresses contextmenu after right-drag", () => {
    const target = makeNode("div");
    const drags = [];
    const keyPans = [];
    const handle = bindPanZoom(target, {
      dragButtons: [0, 1, 2],
      onDrag: (dx, dy, info) => drags.push({ dx, dy, ...info }),
      onKeyPan: (dx, dy, info) => keyPans.push({ dx, dy, ...info }),
    });

    // Right-click without dragging should NOT suppress contextmenu.
    target.dispatch("pointerdown", { pointerType: "mouse", button: 2, pointerId: 1, clientX: 10, clientY: 10 });
    target.dispatch("pointerup", { pointerType: "mouse", pointerId: 1 });
    let prevented = false;
    target.dispatch("contextmenu", { preventDefault: () => { prevented = true; } });
    assert.equal(prevented, false);

    // Right-drag SHOULD pass button: 2 and suppress contextmenu.
    target.dispatch("pointerdown", { pointerType: "mouse", button: 2, pointerId: 2, clientX: 10, clientY: 10 });
    target.dispatch("pointermove", { pointerType: "mouse", pointerId: 2, clientX: 40, clientY: 25, shiftKey: false, altKey: true });
    target.dispatch("pointerup", { pointerType: "mouse", pointerId: 2 });
    assert.equal(drags.length, 1);
    assert.deepEqual(drags[0], { dx: 30, dy: 15, button: 2, shiftKey: false, altKey: true, pointerType: "mouse", clientX: 40, clientY: 25 });
    target.dispatch("contextmenu", { preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);

    // Middle-click prevents default (autoscroll) and drags with button: 1.
    let middlePrevented = false;
    target.dispatch("pointerdown", { pointerType: "mouse", button: 1, pointerId: 3, clientX: 50, clientY: 50, preventDefault: () => { middlePrevented = true; } });
    assert.equal(middlePrevented, true);
    target.dispatch("pointermove", { pointerType: "mouse", pointerId: 3, clientX: 70, clientY: 50, shiftKey: true });
    target.dispatch("pointerup", { pointerType: "mouse", pointerId: 3 });
    assert.equal(drags[1].button, 1);
    assert.equal(drags[1].shiftKey, true);

    // Key pan forwards shiftKey.
    target.dispatch("keydown", { key: "ArrowRight", ctrlKey: false, metaKey: false, altKey: false, shiftKey: true });
    assert.equal(keyPans.length, 1);
    assert.equal(keyPans[0].shiftKey, true);

    handle.destroy();
  });

  it("distinguishes trackpad wheel pan from pinch/mouse zoom and notifies on blocked inline wheel", () => {
    const target = makeNode("div");
    let blocked = 0;
    const pans = [];
    const zooms = [];
    let requireMod = true;
    const handle = bindPanZoom(target, {
      wheelRequiresModifier: () => requireMod,
      onWheelBlocked: () => { blocked += 1; },
      onWheelPan: (dx, dy) => pans.push([dx, dy]),
      onWheelZoom: (factor) => zooms.push(factor),
    });

    // Inline wheel without modifier fires onWheelBlocked and does not pan/zoom.
    target.dispatch("wheel", { deltaX: 0, deltaY: 100, deltaMode: 0, ctrlKey: false, metaKey: false, clientX: 10, clientY: 10 });
    assert.equal(blocked, 1);
    assert.equal(pans.length, 0);
    assert.equal(zooms.length, 0);

    // Expanded: trackpad two-finger scroll pans; pinch (ctrlKey) and mouse wheel notch zoom.
    requireMod = false;
    target.dispatch("wheel", { deltaX: 12, deltaY: -8, deltaMode: 0, ctrlKey: false, metaKey: false, clientX: 10, clientY: 10 });
    assert.deepEqual(pans, [[-12, 8]]);
    target.dispatch("wheel", { deltaX: 0, deltaY: -10, deltaMode: 0, ctrlKey: true, metaKey: false, clientX: 10, clientY: 10 });
    target.dispatch("wheel", { deltaX: 0, deltaY: -100, deltaMode: 0, ctrlKey: false, metaKey: false, clientX: 10, clientY: 10 });
    assert.equal(zooms.length, 2);

    handle.destroy();
  });

  it("handles zero-size containers without NaN and reparents on expand/close in createViewer()", () => {
    const host = makeNode("figure");
    const root = makeNode("div");
    root.clientWidth = 0;
    root.clientHeight = 0;
    const drawing = makeNode("svg");
    const expand = makeNode("button");
    expand.setAttribute("data-action", "expand");
    const fit = makeNode("button");
    fit.setAttribute("data-action", "fit");
    host.append(root, expand, fit);
    const body = makeNode("div");
    let expanded = 0;
    let closed = 0;
    const viewer = createViewer({
      host,
      root,
      drawing,
      full: [0, 0, 1000, 500],
      minWidth: 10,
      title: "Test",
      label: "Test viewer",
      body,
      onExpand: () => { expanded += 1; },
      onClose: () => { closed += 1; },
    });
    viewer.showAll();
    assert.ok(!drawing.getAttribute("viewBox").includes("NaN"));

    root.clientWidth = 800;
    root.clientHeight = 400;
    viewer.showAll();
    viewer.show([100, 100, 200, 100]);
    assert.ok(!drawing.getAttribute("viewBox").includes("NaN"));

    expand.click();
    assert.equal(expanded, 1);
    assert.equal(root.parentNode, body);
    viewer.dialog.close();
    assert.equal(closed, 1);
    assert.equal(root.parentNode, host);
  });
});

describe("cnn-layouts.js controller", () => {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 20));
  const waitFor = async (predicate, timeoutMs = 10_000) => {
    const start = Date.now();
    while (!predicate()) {
      if (Date.now() - start > timeoutMs) break;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  const loaded = (details) => waitFor(() => details.querySelectorAll("button").some((b) => b.textContent === "convolvers"));
  const clickButton = (root, text) => {
    const btn = root.querySelectorAll("button").find((b) => b.textContent === text);
    assert.ok(btn, `Missing button "${text}"`);
    btn.click();
    return btn;
  };
  const clickRoleButton = (root, text) => {
    const btn = root.querySelectorAll("[role=button]").find((b) => b.textContent === text || b.querySelector("text")?.textContent === text);
    assert.ok(btn, `Missing role=button "${text}"`);
    btn.click();
    return btn;
  };

  it("clears overview highlight on entering a chip and handles 1-cell bit column pointer events without throwing", async () => {
    const { host, chipDiv, details, table, btnRtl } = makeHost();
    buildLayouts(host);
    table.querySelector('tr[data-part="clock"]').click();
    assert.ok(chipDiv.classList.contains("focus"));
    assert.ok(chipDiv.querySelector(".cover.on"));

    btnRtl.click();
    await loaded(details);
    assert.ok(!chipDiv.classList.contains("focus"), "Expected .focus cleared when entering chip");
    assert.equal(chipDiv.querySelector(".cover.on"), null, "Expected .cover.on cleared when entering chip");

    clickButton(details, "convolvers");
    clickButton(details, "convolver 1");
    clickRoleButton(details, "multiplier 1");
    clickRoleButton(details, "carry-save adders");
    clickButton(details, "3");
    assert.equal(details.querySelector(".path .name")?.textContent, "bit 3");
    assert.ok(details.querySelector(".schematic"));

    assert.doesNotThrow(() => chipDiv.dispatch("pointermove", { pointerType: "mouse", clientX: 5, clientY: 5 }));
    assert.doesNotThrow(() => chipDiv.click({ clientX: 5, clientY: 5 }));
    assert.equal(details.querySelector(".path .name")?.textContent, "carry-save adders");
  });

  it("preserves column N when clicking a cell on the canvas inside a multi-cell bit column", async () => {
    const cases = [
      {
        btn: (h) => h.btnRtl,
        version: "rtl",
        path: ["ReLU and pool", "pooling unit 1", "divide and clamp", "3"],
        target: { version: "rtl", part: "ReLU and pool", block: "pool-1", value: "clamp", node: "column 3" },
        crumb: "bit 3",
      },
      {
        btn: (h) => h.btnHls,
        version: "hls",
        path: ["ReLU and pool", "add lower half", "6"],
        target: { version: "hls", part: "ReLU and pool", block: "average", value: "low", node: "column 5" },
        crumb: "bit 6",
      },
    ];
    for (const c of cases) {
      const h = makeHost();
      buildLayouts(h.host);
      c.btn(h).click();
      await loaded(h.details);
      for (const step of c.path) clickButton(h.details, step);
      assert.equal(h.details.querySelector(".path .name")?.textContent, c.crumb);

      // Click directly on the first cell inside the column
      const chip = chips[c.version];
      const cell = membersOf(chip, c.target)[0];
      const [vx, vy, vw, vh] = h.svgRoot.getAttribute("viewBox").split(" ").map(Number);
      const scale = h.chipDiv.clientWidth / (vw / 10);
      const cornerX = c.version === "rtl" ? 0 : 250;
      const clientX = Math.round((cornerX + chip.x[cell] + kindOf(chip, cell).width / 2 - vx / 10) * scale);
      const clientY = Math.round((chip.y[cell] + 0.7 - vy / 10) * scale);
      assert.ok(vh > 0);
      h.chipDiv.click({ clientX, clientY });

      const crumbsAfterEnter = h.details.querySelectorAll(".path button, .path .name").map((n) => n.textContent);
      assert.ok(crumbsAfterEnter.includes(c.crumb), `${c.version}: expected ${c.crumb} in breadcrumb after canvas click, got ${JSON.stringify(crumbsAfterEnter)}`);

      // Click outside to back out to column N
      h.chipDiv.click({ clientX: 5, clientY: 5 });
      assert.equal(h.details.querySelector(".path .name")?.textContent, c.crumb);
    }
  });

  it("keeps NMOS/PMOS/poly/M1 toggles enabled in single-cell view between DETAIL[0] and NEAR", async () => {
    const { host, chipDiv, bar, svgRoot, details, btnRtl } = makeHost();
    buildLayouts(host);
    btnRtl.click();
    await loaded(details);
    clickButton(details, "convolvers");
    clickButton(details, "convolver 1");
    clickRoleButton(details, "multiplier 1");
    clickRoleButton(details, "carry-save adders");
    clickButton(details, "3");

    // Zoom out slightly to scale = 20 px/µm (800px / 40µm): DETAIL[0]=16 <= 20 < NEAR=24
    const [vx, vy] = svgRoot.getAttribute("viewBox").split(" ").map(Number);
    svgRoot.setAttribute("viewBox", `${vx} ${vy} 400 300`);
    // Trigger onView via wheel zoom calculation -> check directly after a wheel with ctrlKey
    for (let i = 0; i < 6; i += 1) {
      const vw = svgRoot.getAttribute("viewBox").split(" ").map(Number)[2];
      const scale = chipDiv.clientWidth / (vw / 10);
      if (scale >= 16 && scale < 24) break;
      chipDiv.dispatch("wheel", { deltaY: scale >= 24 ? 120 : -120, deltaMode: 0, ctrlKey: true, metaKey: false, clientX: 400, clientY: 300 });
    }
    const vwNow = svgRoot.getAttribute("viewBox").split(" ").map(Number)[2];
    const scaleNow = chipDiv.clientWidth / (vwNow / 10);
    if (scaleNow >= 16 && scaleNow < 24) {
      const toggles = Object.fromEntries(bar.querySelectorAll(".layers button").map((b) => [b.textContent, b.disabled]));
      for (const name of ["NMOS", "PMOS", "poly", "M1"]) {
        assert.equal(toggles[name], false, `Expected ${name} enabled at scale ${scaleNow.toFixed(1)}`);
      }
      for (const name of ["M2", "M3", "M4+", "power"]) {
        assert.equal(toggles[name], true, `Expected ${name} disabled in single-cell view`);
      }
    }
  });

  it("round-trips trace and show-the-register cleanly on a 1-cell register bit column", async () => {
    const { host, details, btnHls } = makeHost();
    buildLayouts(host);
    btnHls.click();
    await loaded(details);
    clickButton(details, "ReLU and pool");
    clickButton(details, "hold low bits");
    clickButton(details, "2");
    await flush();
    assert.equal(details.querySelector(".path .name")?.textContent, "bit 2");
    assert.ok(details.querySelector(".schematic"));

    clickButton(details, "trace what feeds it");
    assert.ok(details.querySelectorAll("button").some((b) => b.textContent === "show the register"));
    clickButton(details, "show the register");

    const crumbs = details.querySelectorAll(".path button, .path .name").map((n) => n.textContent);
    assert.equal(crumbs.at(-1), "bit 2", `Expected breadcrumb to return to bit 2, got ${JSON.stringify(crumbs)}`);
    assert.equal(crumbs.filter((c) => c === "register").length, 0, `Unexpected duplicate register crumb: ${JSON.stringify(crumbs)}`);
    assert.equal(crumbs.at(-2), "hold low bits");
  });

  it("handles fetch failures with retry and ignores stale concurrent go() responses", async () => {
    const origError = console.error;
    console.error = () => {};
    try {
      resetCache();
      globalThis.fetch = async (url) => (url.endsWith("cnn-rtl.bin") ? new Response("err", { status: 500 }) : baseFetch(url));
      const { host, details, btnRtl } = makeHost();
      buildLayouts(host);
      btnRtl.click();
      await waitFor(() => details.querySelectorAll("p").some((p) => p.textContent === "The cells could not be loaded."));
      assert.ok(details.querySelectorAll("p").some((p) => p.textContent === "The cells could not be loaded."));

      globalThis.fetch = baseFetch;
      clickButton(details, "RTL");
      await waitFor(() => details.querySelectorAll("button").some((b) => b.textContent === "convolvers"));
      assert.ok(details.querySelectorAll("button").some((b) => b.textContent === "convolvers"));

      resetCache();
      let resolveRtl;
      globalThis.fetch = async (url) => {
        if (url.endsWith("cnn-rtl.bin")) {
          return new Promise((resolve) => {
            resolveRtl = () => resolve(baseFetch(url));
          });
        }
        return baseFetch(url);
      };
      const race = makeHost();
      buildLayouts(race.host);
      race.btnRtl.click();
      race.btnHls.click();
      await waitFor(() => race.details.querySelectorAll("button").some((b) => b.textContent === "convolvers"));
      assert.equal(race.details.querySelector('.switcher button[aria-pressed="true"]')?.textContent, "HLS");
      resolveRtl();
      await flush();
      assert.equal(race.details.querySelector('.switcher button[aria-pressed="true"]')?.textContent, "HLS");
    } finally {
      console.error = origError;
      globalThis.fetch = baseFetch;
    }
  });

  it("holds/restores state views, canonicalizes transistor fingers, updates markTable() on zoom, and reparents on expand/close", async () => {
    const { host, chipDiv, svgRoot, bar, side, details, table, btnRtl } = makeHost();
    buildLayouts(host);

    const expandBtn = bar.querySelector('[data-action="expand"]');
    const layersDiv = bar.querySelector(".layers");
    expandBtn.click();
    assert.notEqual(chipDiv.parentNode, host);
    assert.notEqual(layersDiv.parentNode, bar);
    assert.notEqual(side.parentNode, host);
    const dialog = globalThis.document.body.querySelectorAll("dialog").at(-1);
    dialog.close();
    assert.equal(chipDiv.parentNode, host);
    assert.equal(layersDiv.parentNode, bar);
    assert.equal(side.parentNode, host);

    btnRtl.click();
    await loaded(details);
    clickButton(details, "control");
    clickButton(details, "DRAM reader");
    const beforeView = svgRoot.getAttribute("viewBox");
    const stateNode = details.querySelectorAll(".states-copy .node").find((n) => n.dataset.state === "READ_MIDDLE_ROW");
    assert.ok(stateNode);
    stateNode.click();
    assert.notEqual(svgRoot.getAttribute("viewBox"), beforeView);
    stateNode.click();
    assert.equal(svgRoot.getAttribute("viewBox"), beforeView);

    clickButton(details, "RTL");
    clickButton(details, "convolvers");
    clickButton(details, "convolver 1");
    clickRoleButton(details, "multiplier 1");
    clickRoleButton(details, "carry-save adders");
    clickButton(details, "3");
    const devLink = details.querySelectorAll(".schematic .link").find((n) => n.dataset.pick?.startsWith("device "));
    assert.ok(devLink);
    devLink.click();
    assert.match(details.querySelector(".readout")?.textContent ?? "", /transistor/);
    devLink.click();
    assert.equal(details.querySelector(".readout")?.textContent, "");

    clickButton(details, "compare");
    for (let i = 0; i < 4; i += 1) {
      chipDiv.dispatch("wheel", { deltaY: -120, deltaMode: 0, ctrlKey: true, metaKey: false, clientX: 400, clientY: 300 });
    }
    await new Promise((resolve) => setTimeout(resolve, 140));
    assert.equal(table.rows[0].children[0].textContent, "Area in view (µm²)");
    bar.querySelector('[data-action="fit"]').click();
    await new Promise((resolve) => setTimeout(resolve, 140));
    assert.equal(table.rows[0].children[0].textContent, "Area");
  });

  async function withFrames(run) {
    const saved = [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame, globalThis.matchMedia, performance.now];
    let [now, id] = [1000, 0];
    const waiting = new Map();
    globalThis.requestAnimationFrame = (fn) => { waiting.set(++id, fn); return id; };
    globalThis.cancelAnimationFrame = (one) => waiting.delete(one);
    globalThis.matchMedia = () => ({ matches: false });
    performance.now = () => now;
    const advance = (ms) => {
      now += ms;
      const some = [...waiting.values()];
      waiting.clear();
      for (const fn of some) fn(now);
    };
    try {
      await run(advance);
    } finally {
      [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame, globalThis.matchMedia, performance.now] = saved;
    }
  }

  it("goes back to the whole view of something that was only passed through", async () => {
    await withFrames(async (advance) => {
      const { host, svgRoot, details, btnRtl } = makeHost();
      buildLayouts(host);
      btnRtl.click();
      await loaded(details);
      const settle = () => { for (let i = 0; i < 4; i += 1) advance(400); return svgRoot.getAttribute("viewBox"); };
      settle();
      clickButton(details, "convolvers");
      settle();
      clickButton(details, "convolver 1");
      const wanted = settle();
      clickButton(details, "convolvers");
      settle();
      clickButton(details, "convolver 1");
      advance(100);
      assert.notEqual(svgRoot.getAttribute("viewBox"), wanted);
      clickRoleButton(details, "multiplier 1");
      settle();
      clickButton(details, "convolver 1");
      assert.equal(settle(), wanted);

      clickButton(details, "RTL");
      settle();
      clickButton(details, "control");
      settle();
      clickButton(details, "DRAM reader");
      advance(100);
      const node = details.querySelectorAll(".states-copy .node").find((n) => n.dataset.state === "READ_MIDDLE_ROW");
      node.click();
      settle();
      node.click();
      const after = settle();
      clickButton(details, "control");
      settle();
      clickButton(details, "DRAM reader");
      assert.equal(after, settle());
    });
  });

  it("opens a layout without its states, and loads them later", async () => {
    const origError = console.error;
    console.error = () => {};
    try {
      resetCache();
      globalThis.fetch = async (url) => (url.endsWith("cnn-states.json") ? new Response("err", { status: 500 }) : baseFetch(url));
      const { host, details, btnRtl } = makeHost();
      buildLayouts(host);
      btnRtl.click();
      await loaded(details);
      clickButton(details, "control");
      clickButton(details, "DRAM reader");
      assert.equal(details.querySelectorAll(".states-copy").length, 0);
      await flush();
      globalThis.fetch = baseFetch;
      clickButton(details, "control");
      clickButton(details, "DRAM reader");
      await waitFor(() => details.querySelectorAll(".states-copy").length > 0);
      assert.equal(details.querySelectorAll(".states-copy").length, 1);
    } finally {
      console.error = origError;
      globalThis.fetch = baseFetch;
    }
  });

  it("says when a layout in view hasn't loaded, instead of that it has no area", async () => {
    resetCache();
    let fail;
    globalThis.fetch = async (url) => (url.endsWith("cnn-hls.bin") ? new Promise((resolve) => { fail = () => resolve(new Response("err", { status: 500 })); }) : baseFetch(url));
    try {
      const { host, chipDiv, table } = makeHost();
      buildLayouts(host);
      for (let i = 0; i < 4; i += 1) chipDiv.dispatch("wheel", { deltaY: -120, deltaMode: 0, ctrlKey: true, metaKey: false, clientX: 400, clientY: 300 });
      const cell = (column) => table.rows[2].children[column].querySelector("button").textContent;
      await waitFor(() => cell(2) === "…");
      assert.equal(cell(2), "…");
      assert.notEqual(cell(1), "…");
      fail();
      await waitFor(() => cell(2) === "n/a");
      assert.equal(cell(2), "n/a");
    } finally {
      globalThis.fetch = baseFetch;
    }
  });
});
