import assert from "node:assert/strict";
import { test } from "node:test";
import { bindPanZoom } from "../src/js/viewer.js";

function bound(options = {}) {
  const target = new EventTarget();
  const did = [];
  bindPanZoom(target, { onWheelPan: () => did.push("pan"), onWheelZoom: () => did.push("zoom"), ...options });
  const send = (type, values) => {
    const event = new Event(type, { cancelable: true });
    for (const [name, value] of Object.entries(values)) Object.defineProperty(event, name, { value });
    target.dispatchEvent(event);
    return event;
  };
  const wheel = (timeStamp, deltaY, rest = {}) => send("wheel", { timeStamp, deltaY, deltaX: 0, deltaMode: 0, ...rest });
  return { did, send, wheel };
}

test("a trackpad swipe keeps panning when it gets faster", () => {
  const { did, wheel } = bound();
  [10, 25, 60, 80, 30].forEach((delta, i) => wheel(i * 16, delta));
  assert.deepEqual(did, Array(5).fill("pan"));
});

test("a mouse wheel zooms, even in small steps", () => {
  const { did, wheel } = bound();
  wheel(0, 100, { wheelDeltaY: -120 });
  wheel(16, 5);
  wheel(1000, 4, { wheelDeltaY: -120 });
  wheel(2000, 3, { deltaMode: 1, wheelDeltaY: -144 });
  assert.deepEqual(did, Array(4).fill("zoom"));
});

test("a fast start on a trackpad pans, and pinching zooms", () => {
  const { did, wheel } = bound();
  wheel(0, 80, { wheelDeltaY: -240 });
  wheel(16, 5, { ctrlKey: true });
  assert.deepEqual(did, ["pan", "zoom"]);
});

test("the menu only stays closed for a right click that can drag", () => {
  const opens = (options, button) => !bound(options).send("contextmenu", { button }).defaultPrevented;
  assert.equal(opens({ dragButtons: [0, 1, 2] }, 2), false);
  assert.equal(opens({ dragButtons: [0, 1, 2] }, 0), true);
  assert.equal(opens({}, 2), true);
});
