import assert from "node:assert/strict";
import test from "node:test";

import { clamp, el, hexInt, rgb, svg, whenNear } from "../src/js/dom.js";
import { observeActiveHeading } from "../src/js/scroll-spy.js";

test("dom helpers: clamp, hexInt, rgb, el, and svg", () => {
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(-3, 0, 10), 0);
  assert.equal(clamp(12, 0, 10), 10);

  assert.equal(hexInt("#ff8001"), 0xff8001);
  assert.deepEqual(rgb("#102030"), [16, 32, 48]);
  assert.deepEqual(rgb("rgb(12, 34, 56)"), [12, 34, 56]);

  const created = [];
  const origDoc = globalThis.document;
  globalThis.document = {
    createElement: (tag) => {
      const node = { tag, children: [], append(...items) { this.children.push(...items); } };
      created.push(node);
      return node;
    },
    createElementNS: (ns, tag) => {
      const attrs = {};
      return { ns, tag, attrs, children: [], setAttribute(k, v) { attrs[k] = v; }, append(...items) { this.children.push(...items); } };
    },
  };
  try {
    const div = el("div", { className: "box" }, "hi");
    assert.equal(div.tag, "div");
    assert.equal(div.className, "box");
    assert.deepEqual(div.children, ["hi"]);
    const rect = svg("rect", { width: 10, height: 20 });
    assert.equal(rect.ns, "http://www.w3.org/2000/svg");
    assert.deepEqual(rect.attrs, { width: 10, height: 20 });
  } finally {
    globalThis.document = origDoc;
  }
});

test("whenNear falls back immediately without IntersectionObserver and disconnects when intersecting", () => {
  const origIO = globalThis.IntersectionObserver;
  let calls = 0;
  try {
    globalThis.IntersectionObserver = undefined;
    whenNear({}, () => { calls += 1; });
    assert.equal(calls, 1);

    let callback;
    let disconnected = false;
    const observed = [];
    globalThis.IntersectionObserver = class {
      constructor(cb, opts) {
        callback = cb;
        this.opts = opts;
      }
      observe(node) { observed.push(node); }
      disconnect() { disconnected = true; }
    };
    const a = { id: "a" };
    const b = { id: "b" };
    whenNear([a, b], () => { calls += 1; }, "100px");
    assert.deepEqual(observed, [a, b]);
    callback([{ isIntersecting: false }]);
    assert.equal(calls, 1);
    assert.equal(disconnected, false);
    callback([{ isIntersecting: true }]);
    assert.equal(calls, 2);
    assert.equal(disconnected, true);
  } finally {
    globalThis.IntersectionObserver = origIO;
  }
});

test("observeActiveHeading tracks scroll, bottom fallback, and destroy()", () => {
  const listeners = new Map();
  const origAdd = globalThis.addEventListener;
  const origRemove = globalThis.removeEventListener;
  const origInnerHeight = globalThis.innerHeight;
  const origScrollY = globalThis.scrollY;
  const origDoc = globalThis.document;

  const items = [
    { top: 10 },
    { top: 300 },
    { top: 800 },
  ];
  const changes = [];
  globalThis.innerHeight = 1000;
  globalThis.scrollY = 0;
  globalThis.document = { documentElement: { scrollHeight: 2000 } };
  globalThis.addEventListener = (type, fn) => {
    listeners.set(type, [...(listeners.get(type) ?? []), fn]);
  };
  globalThis.removeEventListener = (type, fn) => {
    listeners.set(type, (listeners.get(type) ?? []).filter((f) => f !== fn));
  };

  try {
    const spy = observeActiveHeading(
      items,
      (item) => ({ getBoundingClientRect: () => ({ top: item.top }) }),
      (idx, prev) => changes.push([idx, prev]),
      { includeBottom: true, onLoad: true },
    );
    assert.deepEqual(changes, [[0, -1]]);

    // Bottom of page expands threshold to innerHeight (1000), selecting index 2 (top: 800)
    globalThis.scrollY = 1000;
    for (const fn of listeners.get("scroll") ?? []) fn();
    assert.deepEqual(changes, [[0, -1], [2, 0]]);

    // Scrolling back up selects index 0
    globalThis.scrollY = 0;
    items[1].top = 150;
    spy.update();
    assert.deepEqual(changes, [[0, -1], [2, 0], [1, 2]]);

    spy.destroy();
    assert.equal((listeners.get("scroll") ?? []).length, 0);
    assert.equal((listeners.get("resize") ?? []).length, 0);
    assert.equal((listeners.get("load") ?? []).length, 0);
  } finally {
    globalThis.addEventListener = origAdd;
    globalThis.removeEventListener = origRemove;
    globalThis.innerHeight = origInnerHeight;
    globalThis.scrollY = origScrollY;
    globalThis.document = origDoc;
  }
});
