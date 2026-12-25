// Unit tests for reading layouts in a worker, with one that runs here but can only send what a real one can.
import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";

import { loadChip, loadLibrary, resetCache } from "../src/projects/cnn-accelerator/cnn-gates.js";
import { pack } from "../src/projects/cnn-accelerator/cnn-gates-gl.js";
import "./cnn_test_helpers.mjs";

let handle;
let workers = [];
class FakeWorker {
  constructor(url, options) {
    assert.match(String(url), /cnn-gates-worker\.js$/);
    assert.equal(options.type, "module");
    workers.push(this);
  }

  postMessage(message) {
    globalThis.self.postMessage = (data, transfer = []) => {
      this.answer = data;
      this.onmessage({ data: structuredClone(data, { transfer }) });
    };
    handle({ data: structuredClone(message) });
  }

  terminate() {
    this.isStopped = true;
  }
}
const broken = {
  "doesn't start": class extends FakeWorker {
    postMessage() {
      this.onerror({});
    }
  },
  "can't be sent anything": class extends FakeWorker {
    postMessage() {
      throw new Error("no");
    }
  },
  "never answers": class extends FakeWorker {
    postMessage() {
      this.isSilent = true;
    }
  },
};
class ForbiddenWorker {
  constructor() {
    throw new Error("not allowed");
  }
}

const dataOf = (chip) => Object.fromEntries(Object.entries(chip).filter(([name, value]) => typeof value !== "function" && name !== "packed" && name !== "kinds"));

describe("cnn-gates-worker.js", () => {
  const { self: original } = globalThis;
  const plain = {};

  before(async () => {
    for (const version of ["rtl", "hls"]) plain[version] = await loadChip(version);
    globalThis.self = {};
    await import("../src/projects/cnn-accelerator/cnn-gates-worker.js");
    handle = globalThis.self.onmessage;
  });
  beforeEach(() => {
    resetCache();
    workers = [];
  });
  after(() => {
    delete globalThis.Worker;
    globalThis.self = original;
    resetCache();
  });

  it("gives the same layouts as without it, and what the shaders take", async () => {
    globalThis.Worker = FakeWorker;
    for (const version of ["rtl", "hls"]) {
      const chip = await loadChip(version);
      const library = await loadLibrary();
      assert.equal(chip.kinds, library.kinds);
      assert.deepEqual(dataOf(chip), dataOf(plain[version]));
      const { wirePlace, ...packed } = pack(plain[version], library.vias.length);
      assert.deepEqual(chip.packed, packed);
      for (const cell of [0, 1000, chip.count - 1]) assert.deepEqual(chip.pinsOf(cell), plain[version].pinsOf(cell));
      const { answer, isStopped } = workers.pop();
      assert.ok(isStopped);
      assert.equal(answer.wire.x.length, 0, "arrays are handed over, not copied");
      assert.equal(answer.packed.wires.length, 0);
    }
  });

  for (const [what, Broken] of Object.entries(broken)) {
    it(`does without a worker that ${what}`, async (t) => {
      globalThis.Worker = Broken;
      if (what === "never answers") {
        const { setTimeout: wait } = globalThis;
        t.mock.method(globalThis, "setTimeout", (call, ms, ...values) => wait(call, Math.min(ms, 20), ...values));
      }
      assert.deepEqual(dataOf(await loadChip("rtl")), dataOf(plain.rtl));
      assert.ok(workers[0].isStopped);
    });
  }

  it("does without workers when they aren't allowed", async () => {
    globalThis.Worker = ForbiddenWorker;
    assert.deepEqual(dataOf(await loadChip("rtl")), dataOf(plain.rtl));
  });

  it("says when it can't read a file", async () => {
    const { error } = console;
    const errors = [];
    console.error = (...values) => errors.push(values);
    try {
      let answer;
      globalThis.self.postMessage = (data) => { answer = data; };
      await handle({ data: { file: new ArrayBuffer(8), kinds: [], viaKinds: 1 } });
      assert.equal(answer, null);
      assert.equal(errors.length, 1);
    } finally {
      console.error = error;
    }
  });
});
