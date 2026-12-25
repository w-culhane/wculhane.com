import assert from "node:assert/strict";
import test from "node:test";

import { HtmlPanZoomViewer } from "../src/js/flowchart-viewer.js";

function makeTarget() {
  const attrs = {};
  const dataset = {};
  const classes = new Set();
  const listeners = new Map();
  const styleProps = {};
  return {
    attrs,
    dataset,
    style: {
      left: "0px",
      top: "0px",
      transform: "none",
      setProperty(k, v) { styleProps[k] = v; },
    },
    styleProps,
    textContent: "",
    disabled: false,
    classList: {
      add: (...cs) => cs.forEach((c) => classes.add(c)),
      remove: (...cs) => cs.forEach((c) => classes.delete(c)),
      toggle: (c, force) => {
        const want = force === undefined ? !classes.has(c) : Boolean(force);
        if (want) classes.add(c);
        else classes.delete(c);
        return want;
      },
      contains: (c) => classes.has(c),
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    querySelector: () => null,
    addEventListener(type, fn) {
      listeners.set(type, [...(listeners.get(type) ?? []), fn]);
    },
    removeEventListener(type, fn) {
      listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn));
    },
    listeners,
  };
}

test("HtmlPanZoomViewer fit, resetActual, zoomAt, zoomBy, panBy, LOD transitions, and destroy", () => {
  const origRO = globalThis.ResizeObserver;
  const origRAF = globalThis.requestAnimationFrame;
  const origCAF = globalThis.cancelAnimationFrame;
  let roDisconnected = false;
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() { roDisconnected = true; }
  };
  globalThis.requestAnimationFrame = (fn) => { fn(0); return 1; };
  globalThis.cancelAnimationFrame = () => {};

  try {
    const stage = makeTarget();
    const scene = makeTarget();
    const axis = makeTarget();
    scene.querySelector = (sel) => (sel === ".fc-axis" ? axis : null);
    const zoomLabel = makeTarget();
    const statusEl = makeTarget();
    statusEl.classList.add("is-visible");
    const buttons = {
      zoomOut: makeTarget(),
      zoomIn: makeTarget(),
      fit: makeTarget(),
      actual: makeTarget(),
    };

    const viewer = new HtmlPanZoomViewer({
      stage,
      scene,
      width: 2400,
      height: 1200,
      focus: [0.5, 0.5],
      zoomLabel,
      statusEl,
      buttons,
    });

    // Fit scale for 2400x1200 inside (800-12)x(600-12) is 788/2400 ≈ 0.3283 -> tile LOD
    assert.ok(viewer.fitScale < 0.35);
    assert.equal(viewer.lod, "tile");
    assert.equal(stage.dataset.lod, "tile");
    assert.equal(buttons.fit.disabled, true);
    assert.equal(buttons.zoomOut.disabled, true);

    // Zoom to 0.5 -> code LOD
    viewer.zoomAt(0.5, 400, 300);
    assert.equal(viewer.lod, "code");
    assert.equal(stage.dataset.lod, "code");
    assert.equal(zoomLabel.textContent, "50%");
    assert.equal(stage.classList.contains("is-zoomed"), true);

    // Zoom in to 1:1 via resetActual -> full LOD and status hidden
    viewer.resetActual();
    assert.equal(viewer.scale, 1);
    assert.equal(viewer.lod, "full");
    assert.equal(buttons.actual.disabled, true);
    assert.equal(statusEl.classList.contains("is-visible"), false);

    // zoomBy and panBy
    viewer.zoomBy(1.5);
    assert.ok(Math.abs(viewer.scale - 1.5) < 1e-6);
    const beforeTx = viewer.tx;
    viewer.panBy(50, -30);
    assert.ok(viewer.tx !== beforeTx);

    viewer.destroy();
    assert.equal(roDisconnected, true);
    for (const list of stage.listeners.values()) assert.equal(list.length, 0);
  } finally {
    globalThis.ResizeObserver = origRO;
    globalThis.requestAnimationFrame = origRAF;
    globalThis.cancelAnimationFrame = origCAF;
  }
});
