import assert from "node:assert/strict";
import { test } from "node:test";
import { compassAt } from "../src/js/compass.js";

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} and ${b}`);

test("the compass is round from the top and flat from the side", () => {
  const [top, side] = [compassAt(0, Math.PI / 2), compassAt(0, 0)];
  close(top.drop, 0);
  close(side.tall, 0);
  assert.ok(top.tall > 10 && side.drop > 2);
  assert.ok(top.facets.every(({ isSeen }) => isSeen));
  assert.deepEqual(side.facets.filter(({ isSeen }) => isSeen).map(({ half }) => half), ["south", "south"]);
});

test("the needle points to where north is in the view", () => {
  const tip = (yaw, pitch) => compassAt(yaw, pitch).facets[0].points[1];
  const [x, y] = tip(0, Math.PI / 2);
  close(x, 0);
  assert.ok(y < 0);
  // Turning by a quarter puts north, which is y, on the right as in the camera.
  assert.ok(tip(Math.PI / 2, 1)[0] > 10);
});
