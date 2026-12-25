import assert from "node:assert/strict";
import { test } from "node:test";
import { bindPanZoom } from "../src/js/viewer.js";

function bound(options = {}) {
  const target = new EventTarget();
  bindPanZoom(target, options);
  const send = (type, values) => {
    const event = new Event(type, { cancelable: true });
    for (const [name, value] of Object.entries(values)) Object.defineProperty(event, name, { value });
    target.dispatchEvent(event);
    return event;
  };
  return { send };
}

test("the menu only stays closed for a right click that can drag", () => {
  const opens = (options, button) => !bound(options).send("contextmenu", { button }).defaultPrevented;
  assert.equal(opens({ dragButtons: [0, 1, 2] }, 2), false);
  assert.equal(opens({ dragButtons: [0, 1, 2] }, 0), true);
  assert.equal(opens({}, 2), true);
});
