// Unit tests for CNN accelerator data model, diagrams, adders, logic, and schematics.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, describe, it } from "node:test";

import { adderPlan } from "../src/projects/cnn-accelerator/cnn-adder-plans.js";
import { adderUnits, isAdder } from "../src/projects/cnn-accelerator/cnn-adders.js";
import { formulaOf } from "../src/projects/cnn-accelerator/cnn-cell.js";
import { COLORS } from "../src/projects/cnn-accelerator/cnn-colors.js";
import { countersOf, diagramOf } from "../src/projects/cnn-accelerator/cnn-diagrams.js";
import { bins, cellAt, cellsIn, driverOf, isClock, kindOf, pinsOf, sinksOf } from "../src/projects/cnn-accelerator/cnn-gates.js";
import { probe } from "../src/projects/cnn-accelerator/cnn-gates-view.js";
import { gridOf } from "../src/projects/cnn-accelerator/cnn-grids.js";
import {
  around,
  cellOf,
  childrenOf,
  feedsOf,
  hasRoles,
  insideNets,
  lookAt,
  membersOf,
  nameOf,
  paintOf,
  registerBitsOf,
  signalOf,
  unitsOf,
  valuesOf,
} from "../src/projects/cnn-accelerator/cnn-layout-model.js";
import { BLOCKS, gateName } from "../src/projects/cnn-accelerator/cnn-layout-text.js";
import { drawLogic, ownGates, shapeOf } from "../src/projects/cnn-accelerator/cnn-logic.js";
import { isKernelCopy, kernelCopy } from "../src/projects/cnn-accelerator/cnn-registers.js";
import { drawSchematic } from "../src/projects/cnn-accelerator/cnn-schematic.js";
import { controlNames, slicesOf } from "../src/projects/cnn-accelerator/cnn-slices.js";
import { assertValidPlan, FIGURES, loadTestData } from "./cnn_test_helpers.mjs";

let library;
let chips;
let layouts;

before(async () => {
  ({ library, chips, layouts } = await loadTestData());
});

describe("cnn-cell.js", () => {
  it("prepares all 77 standard cells cleanly with valid parts, fingers, and formulas", () => {
    assert.equal(library.kinds.length, 77);
    for (const kind of library.kinds) {
      assert.ok(gateName(kind.name).length > 0, `${kind.name}: empty gateName`);
      assert.equal(kind.fingers.size, kind.transistors.length, `${kind.name}: fingers size mismatch`);
      kind.places.forEach((place, i) => {
        if (place) assert.ok(kind.metal[i], `${kind.name}: labeled metal[${i}] is null`);
      });
      if (kind.register) {
        assert.deepEqual(
          kind.parts.map((p) => p.name),
          ["clock", "first latch", "second latch", "outputs"],
          `${kind.name}: unexpected register parts`,
        );
        for (const part of kind.parts) {
          assert.ok(part.stages.length > 0, `${kind.name} ${part.name}: empty stages`);
          if (part.isLatch) assert.equal(part.stages.length, 2, `${kind.name} ${part.name}: latch must have 2 stages`);
        }
      } else {
        for (const stage of kind.stages) {
          assert.ok(formulaOf(stage).startsWith("¬"), `${kind.name}: bad formula ${formulaOf(stage)}`);
        }
      }
    }
  });
});

describe("cnn-layout-model.js", () => {
  it("orders register bits accurately for grid values and sparse counters", () => {
    const rtlLoad = { version: "rtl", part: "image rows", block: "load-buffer", value: "0 0 0" };
    const rtlLoadBits = registerBitsOf(chips.rtl, rtlLoad, valuesOf(chips.rtl, rtlLoad)["0 0 0"]);
    assert.deepEqual(rtlLoadBits.map(([b]) => b), [0, 1, 2, 3, 4, 5, 6, 7]);
    rtlLoadBits.forEach(([b, cell]) => {
      assert.equal(signalOf(chips.rtl, cell), `buffer_manager_u.load_buffer[0][0][${b}]`);
    });

    const hlsRow = { version: "hls", part: "image rows", block: "row-reg-1", value: "0 0 0" };
    const hlsRowBits = registerBitsOf(chips.hls, hlsRow, valuesOf(chips.hls, hlsRow)["0 0 0"]);
    assert.deepEqual(hlsRowBits.map(([b]) => b), [0, 1, 2, 3, 4, 5, 6, 7]);
    hlsRowBits.forEach(([b, cell]) => {
      assert.equal(signalOf(chips.hls, cell), `rowbuf_sva[${b}]`);
    });

    const hlsFinished = { version: "hls", part: "output", block: "finished-word", value: "0 0 0" };
    const hlsFinishedBits = registerBitsOf(chips.hls, hlsFinished, valuesOf(chips.hls, hlsFinished)["0 0 0"]);
    assert.deepEqual(hlsFinishedBits.map(([b]) => b), [0, 1, 2, 3, 4, 5, 6, 7]);
    assert.equal(signalOf(chips.hls, hlsFinishedBits[7][1]), "while_while_and_16_itm_1");

    const rtlColAddr = { version: "rtl", part: "control", block: "dram-reader", value: "column address" };
    const rtlColRegs = valuesOf(chips.rtl, rtlColAddr)["column address"].filter((c) => kindOf(chips.rtl, c).register);
    const rtlColBits = registerBitsOf(chips.rtl, rtlColAddr, rtlColRegs);
    assert.deepEqual(rtlColBits.map(([b]) => b), [3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("exposes both word 1 and port panels inside HLS output-buffer word 1", () => {
    const target = { version: "hls", part: "output", block: "output-buffer" };
    const grid = gridOf(target);
    const word0 = grid.one(0);
    assert.equal(word0.panels.length, 2);
    assert.deepEqual(word0.panels.map((p) => p.title), ["word 1", "port"]);
    const values = valuesOf(chips.hls, target);
    for (let panel = 0; panel < 2; panel += 1) {
      for (let col = 0; col < 8; col += 1) {
        const key = word0.place(panel, 0, col);
        assert.ok(values[key]?.length > 0, `Missing HLS output-buffer value ${key}`);
      }
    }
    const word1 = grid.one(1);
    assert.equal(word1.panels.length, 1);
    const chip = chips.hls;
    const atPort = new Set(Array.from({ length: 8 }, (_, col) => values[word0.place(1, 0, col)]).flat());
    for (const name of ["outbuf_1_6_0_sva[0]", "outbuf_1_6_0_sva_1[0]"]) {
      const cell = chip.signal.findIndex((signal) => signal >= 0 && chip.signals[signal] === name);
      assert.equal(atPort.has(cell), name === "outbuf_1_6_0_sva[0]", name);
    }
  });

  it("numbers the pixels in partial words from the first", () => {
    for (const [part, block, count] of [["image rows", "incoming-row", 24], ["output", "next-word", 7]]) {
      const target = { version: "hls", part, block };
      const values = valuesOf(chips.hls, target);
      for (let column = 0; column < count; column += 1) {
        const registers = (values[`0 0 ${column}`] ?? []).filter((cell) => kindOf(chips.hls, cell).register);
        assert.equal(registers.length, 8, `${block} pixel ${column + 1}`);
      }
      assert.equal(values[`0 0 ${count}`], undefined, `${block} has no pixel ${count + 1}`);
    }
  });

  it("only multiplies by the copy of the kernel in the product registers", () => {
    const chip = chips.hls;
    let copies = 0;
    for (let cell = 0; cell < chip.count; cell += 1) if (kindOf(chip, cell).register && isKernelCopy(signalOf(chip, cell))) copies += 1;
    assert.equal(copies, 128);
    for (let value = 0; value < 16; value += 1) for (const half of ["upper", "lower"]) assert.ok(isKernelCopy(kernelCopy(value, half)) && chip.signals.includes(kernelCopy(value, half)));
  });

  it("rolls 1-bit grid values into pipeline tags in feedsOf()", () => {
    const target = { version: "hls", part: "control", block: "pipeline-tags", value: "other" };
    const text = feedsOf(chips.hls, target);
    assert.ok(text.includes("pipeline tags"), `Expected pipeline tags in feedsOf: ${text}`);
    assert.doesNotMatch(text, /\b(valid|past right|past bottom), stage \d+/);
  });

  it("computes lookAt colors with hoisted hasRoles() on HLS adder units", () => {
    const target = { version: "hls", part: "convolvers", block: "convolver-0", stage: "sum2", lane: 0, value: "setup sum2 0" };
    assert.equal(hasRoles(chips.hls, target), true);
    const look = lookAt(new Map(), chips.hls, target, "hls");
    const setupCells = membersOf(chips.hls, target);
    const uniqueStyles = new Set(setupCells.map((cell) => look.styles[look.style[cell]]));
    assert.ok(uniqueStyles.size >= 2, `Expected multiple role colors in setup sum2 0, got ${uniqueStyles.size}`);
  });

  it("computes children, looks, names, paints, and bounding boxes for all parts and blocks", () => {
    const looks = new Map();
    for (const version of ["rtl", "hls"]) {
      const chip = chips[version];
      const ramBox = layouts[version].ram ? layouts[version].ram.map((n) => n / 10) : [0, 0, 0, 0];
      const top = { version };
      assert.ok(childrenOf(chip, top).length > 0);
      lookAt(looks, chip, top, version);
      for (const [part, blocks] of Object.entries(BLOCKS[version])) {
        const partTarget = { version, part };
        assert.ok(nameOf(chip, partTarget));
        assert.ok(paintOf(chip, partTarget).color);
        lookAt(looks, chip, partTarget, version);
        around(looks, chip, partTarget, [0, 0], ramBox);
        for (const block of Object.keys(blocks)) {
          const blockTarget = { version, part, block };
          assert.ok(nameOf(chip, blockTarget));
          assert.ok(paintOf(chip, blockTarget).color);
          childrenOf(chip, blockTarget);
          unitsOf(chip, blockTarget);
          lookAt(looks, chip, blockTarget, version);
          around(looks, chip, blockTarget, [0, 0], ramBox);
        }
      }
    }
  });
});

describe("cnn-diagrams.js & cnn-adders.js", () => {
  it("produces non-overlapping, in-bounds diagrams for all diagramOf and countersOf targets", () => {
    for (const version of ["rtl", "hls"]) {
      assertValidPlan(diagramOf({ version }), `${version} chipMap`);
      for (const [part, blocks] of Object.entries(BLOCKS[version])) {
        const partPlan = diagramOf({ version, part });
        if (partPlan) assertValidPlan(partPlan, `${version} ${part}`);
        for (const block of Object.keys(blocks)) {
          const blockPlan = diagramOf({ version, part, block });
          if (blockPlan) assertValidPlan(blockPlan, `${version} ${part} ${block}`);
          const countPlan = countersOf({ version, part, block });
          if (countPlan) assertValidPlan(countPlan, `${version} ${part} ${block} counters`);
        }
      }
    }
    assertValidPlan(diagramOf({ version: "hls", part: "convolvers", block: "convolver-0", stage: "multiplier", lane: 0 }), "hls multiplier halves");
    assert.equal(diagramOf({ version: "rtl", part: "ReLU and pool", block: "relus", stage: "relu", lane: 0 }), null);
    assertValidPlan(diagramOf({ version: "hls", part: "ReLU and pool", block: "relus", stage: "relu", lane: 1 }), "hls oneRelu");
    assertValidPlan(countersOf({ version: "rtl", part: "control", block: "convolver-control", stage: "convolver", lane: 0 }), "rtl convolver-control counters");
  });

  it("produces non-overlapping, in-bounds adderPlan diagrams", () => {
    const targets = [
      { version: "rtl", part: "convolvers", block: "convolver-0", stage: "adder" },
      { version: "rtl", part: "convolvers", block: "convolver-0", stage: "adder", value: "add 0 adder" },
      { version: "rtl", part: "convolvers", block: "convolver-0", stage: "adder", value: "carry 1 adder" },
      { version: "rtl", part: "convolvers", block: "convolver-0", stage: "multiplier", lane: 0 },
      { version: "rtl", part: "convolvers", block: "convolver-0", stage: "multiplier", lane: 0, value: "partials multiplier 0" },
      { version: "rtl", part: "convolvers", block: "convolver-0", stage: "multiplier", lane: 0, value: "add multiplier 0" },
      { version: "rtl", part: "convolvers", block: "convolver-0", stage: "multiplier", lane: 0, value: "sum multiplier 0" },
      { version: "rtl", part: "ReLU and pool", block: "relus", stage: "relu", lane: 0 },
      { version: "rtl", part: "ReLU and pool", block: "relus", stage: "relu", lane: 0, value: "round relu 0" },
      { version: "rtl", part: "ReLU and pool", block: "relus", stage: "relu", lane: 0, value: "choose relu 0" },
      { version: "rtl", part: "ReLU and pool", block: "pool-1", value: "add" },
      { version: "rtl", part: "ReLU and pool", block: "pool-1", value: "sum" },
      { version: "rtl", part: "ReLU and pool", block: "pool-1", value: "clamp" },
      { version: "hls", part: "convolvers", block: "convolver-0", stage: "multiplier", lane: 0, value: "upper 0" },
      { version: "hls", part: "convolvers", block: "convolver-0", stage: "multiplier", lane: 0, value: "lower 0" },
      { version: "hls", part: "convolvers", block: "convolver-0", stage: "combine", lane: 0 },
      { version: "hls", part: "convolvers", block: "convolver-0", stage: "sum2", lane: 0 },
      { version: "hls", part: "convolvers", block: "convolver-0", stage: "sum2", lane: 0, value: "setup sum2 0" },
      { version: "hls", part: "convolvers", block: "convolver-0", stage: "sum2", lane: 0, value: "carry sum2 0" },
      { version: "hls", part: "convolvers", block: "convolver-0", stage: "sum2", lane: 0, value: "sum sum2 0" },
      { version: "hls", part: "convolvers", block: "convolver-0", stage: "sum2", lane: 0, value: "reg sum2 0" },
      { version: "hls", part: "convolvers", block: "convolver-0", stage: "sum16" },
      { version: "hls", part: "ReLU and pool", block: "relus", stage: "relu", lane: 0, value: "choose 0" },
      { version: "hls", part: "ReLU and pool", block: "average", value: "csa" },
      { version: "hls", part: "ReLU and pool", block: "average", value: "divide" },
    ];
    for (const target of targets) {
      assert.ok(isAdder(target), `Expected isAdder true for ${JSON.stringify(target)}`);
      const plan = adderPlan(chips[target.version], target);
      assertValidPlan(plan, `adderPlan ${JSON.stringify(target)}`);
    }
  });

  it("finds one bit and one group for every carry tree, and one bit for every set of partial products", () => {
    const targets = ["low", "high"].map((value) => ({ version: "hls", part: "ReLU and pool", block: "average", value }));
    for (const version of ["rtl", "hls"]) {
      for (let i = 0; i < (version === "rtl" ? 8 : 4); i += 1) {
        for (const [value, { of }] of Object.entries(adderUnits(version))) {
          if (!(version === "rtl" ? /^(carry \d adder|(sum|partials) multiplier)/ : /^carry /).test(value)) continue;
          targets.push({ version, part: "convolvers", block: `convolver-${i}`, ...of, value });
        }
      }
    }
    let [found, wanted] = [0, 0];
    for (const target of targets) {
      const context = `${target.version} ${target.block} ${target.value}`;
      const slices = slicesOf(chips[target.version], target, signalOf);
      const isPartial = /^partials/.test(target.value);
      assert.ok(slices.length === (isPartial ? 1 : 2) || (target.stage === "sum2" && slices.length === 1), `${context}: ${slices.length} slices`);
      found += slices.length;
      wanted += isPartial ? 1 : 2;
      for (const { cells, roots, text } of slices) {
        assert.ok(cells.size > 3 && cells.size <= 16, `${context}: ${cells.size} gates`);
        assert.ok(roots.every((cell) => cells.has(cell)) && text, context);
      }
    }
    const inPool = (value, more) => slicesOf(chips.hls, { version: "hls", part: "ReLU and pool", ...more, value }, signalOf);
    const average = { block: "average" };
    assert.deepEqual(["csa", "carry", "divide", "held"].map((value) => inPool(value, average).length), [1, 1, 2, 0]);
    for (let lane = 0; lane < 4; lane += 1) assert.equal(inPool(`choose ${lane}`, { block: "relus", stage: "relu", lane }).length, 2, `leaky ReLU ${lane + 1}`);
    const { held, other } = valuesOf(chips.hls, { version: "hls", part: "ReLU and pool", block: "average" });
    const heldBits = held.filter((cell) => kindOf(chips.hls, cell).register).map((cell) => chips.hls.adderOf.get(cell).high);
    assert.deepEqual(heldBits.sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.equal(held.length, 15);
    assert.equal(other.length, 0, "Expected no leftover cells in the average");
    assert.ok(wanted - found <= 2, `Only ${found} of ${wanted} slices`);
  });

  it("names the signals that control a register by what they do", () => {
    const chip = chips.rtl;
    const rolesOf = (signal) => {
      const cell = Array.from({ length: chip.count }, (_, i) => i).find((i) => kindOf(chip, i).register && signalOf(chip, i).endsWith(signal));
      const nameData = ({ source }) => (source >= 0 && kindOf(chip, source).register ? "data" : undefined);
      return new Set(controlNames(chip, cell, ownGates(chip, cell), nameData).values());
    };
    assert.ok(["hold", "enable"].some((role) => rolesOf("dram_i_driver_u.kernel[2][1][7]").has(role)));
    assert.ok(rolesOf("buffer_manager_u.working_buffer[4][7][0]").size > 0);
  });

  it("finds checked gates for the other parts that repeat", () => {
    const names = (target, cells) => slicesOf(chips[target.version], target, signalOf, cells).map(({ after }) => [...after.values()].flat().map(({ name }) => name));
    const rtl = { version: "rtl", part: "ReLU and pool" };
    for (let lane = 0; lane < 8; lane += 1) {
      assert.deepEqual(names({ ...rtl, block: "relus", stage: "relu", lane, value: `choose relu ${lane}` }).map(([name]) => /^result\[/.test(name)), [true], `RTL leaky ReLU ${lane + 1}`);
      assert.deepEqual(names({ ...rtl, block: "relus", stage: "relu", lane, value: `round relu ${lane}` }).map(([name]) => /carry out$/.test(name)), [true], `RTL rounding ${lane + 1}`);
      const adder = { version: "rtl", part: "convolvers", block: `convolver-${lane}`, stage: "adder" };
      assert.deepEqual(names({ ...adder, value: "choose adder" }).map(([name]) => /^total\[/.test(name)), [true]);
      assert.deepEqual(["add 0 adder", "add 1 adder"].map((value) => names({ ...adder, value })[0].filter((name) => name === "carry out").length), [1, 2]);
      for (let i = 0; i < 4; i += 1) assert.equal(names({ ...adder, stage: "multiplier", lane: i, value: `add multiplier ${i}` }).length, 1);
    }
    for (const block of ["pool-1", "pool-2"]) assert.deepEqual(["add", "clamp", "sum"].map((value) => names({ ...rtl, block, value }).length), [2, 1, block === "pool-1" ? 2 : 1], block);
    for (let i = 0; i < 4; i += 1) {
      for (let lane = 0; lane < 16; lane += 1) {
        const target = { version: "hls", part: "convolvers", block: `convolver-${i}`, stage: "multiplier", lane };
        assert.match(names({ ...target, value: `upper ${lane}` })[0][0], /^(not )?partial 2/);
        assert.equal(names({ ...target, value: `lower ${lane}` })[0].length, 4);
      }
    }
    const clipping = { version: "hls", part: "output", block: "clipping" };
    assert.equal(names({ ...clipping, value: "clip" }, valuesOf(chips.hls, clipping).clip).length, 1);
  });
});

describe("cnn-logic.js", () => {
  it("terminates cleanly in drawLogic for wide AOI/OAI root cells", () => {
    for (const version of ["rtl", "hls"]) {
      const chip = chips[version];
      let target = -1;
      for (let cell = 0; cell < chip.count; cell += 1) {
        if (/^(AOI|OAI)22\d?_/.test(kindOf(chip, cell).name)) {
          target = cell;
          break;
        }
      }
      assert.ok(target >= 0, `Expected at least one AOI22*/OAI22* cell in ${version}`);
      const cells = ownGates(chip, target, 6, 3);
      assert.ok(cells.has(target));
      assert.ok(shapeOf(chip, target).length > 0);
      const out = drawLogic(chip, {
        roots: [target],
        cells,
        nameOf: () => "very_long_signal_name[19]",
        after: [{ name: "very_long_output_name[19]" }],
        decorate: () => {},
        label: `Test ${kindOf(chip, target).name}`,
      });
      assert.equal(out.tag, "div");
      assert.equal(out.children[0].tag, "svg");
    }
  });
});

describe("cnn-schematic.js", () => {
  it("renders schematics for all 77 standard cells across all 4 orientations", () => {
    for (const kind of library.kinds) {
      for (let turn = 0; turn < 4; turn += 1) {
        const node = drawSchematic(kind, turn);
        assert.equal(node.tag, "div");
        assert.ok(node.querySelectorAll("svg").length > 0, `${kind.name} turn=${turn}: missing SVG`);
      }
    }
  });
});

describe("insideNets()", () => {
  it("matches full-net scan on representative RTL and HLS targets", () => {
    const reference = (chip, target) => {
      const cells = new Set(membersOf(chip, target));
      const [closed, open] = [[], []];
      for (let net = 0; net < chip.port.length; net += 1) {
        const sinks = sinksOf(chip, net);
        const isFrom = cells.has(driverOf(chip, net));
        const inside = sinks.filter(({ cell }) => cells.has(cell)).length;
        if (isFrom && inside && inside === sinks.length) closed.push(net);
        else if ((isFrom && inside) || (cells.size <= 20 && (isFrom || inside) && sinks.length <= 20)) open.push(net);
      }
      return { closed: new Set(closed), open: new Set(open) };
    };
    const cases = [
      { version: "hls", part: "output", block: "output-buffer", stage: "word", lane: 0, value: "0 0 0" },
      { version: "rtl", part: "convolvers", block: "convolver-0", stage: "adder", value: "add 0 adder" },
      { version: "rtl", part: "control", block: "dram-reader", value: "column address" },
    ];
    for (const target of cases) {
      const chip = chips[target.version];
      const actual = insideNets(chip, target);
      const expected = reference(chip, target);
      assert.deepEqual(new Set(actual.closed), expected.closed, `closed mismatch for ${JSON.stringify(target)}`);
      assert.deepEqual(new Set(actual.open), expected.open, `open mismatch for ${JSON.stringify(target)}`);
    }
  });
});

describe("COLORS & BLOCKS contract parity", () => {
  it("keeps COLORS in sync with meta.json and rtl/layout.json, and all header blocks in BLOCKS", () => {
    const meta = JSON.parse(fs.readFileSync(path.join(FIGURES, "meta.json"), "utf8"));
    for (const part of layouts.rtl.parts) {
      assert.equal(COLORS.parts[part.name], meta.colors[part.name.replace(/\W+/g, "-")]);
    }
    assert.equal(COLORS.parts["image RAM"], meta.colors["image-RAM"]);
    assert.deepEqual(COLORS.stages, meta.stages);
    assert.deepEqual(COLORS.gates, meta.gates);
    assert.deepEqual(COLORS.layers, meta.layers);
    assert.deepEqual(COLORS.blocks, meta.blocks);

    for (const version of ["rtl", "hls"]) {
      const chip = chips[version];
      for (const { part, block } of chip.groups) {
        if (part === "clock") continue;
        assert.ok(BLOCKS[version][part]?.[block], `Missing BLOCKS[${version}][${part}][${block}]`);
      }
    }
  });
});

describe("cnn-gates.js, cnn-gates-view.js, and cnn-layout-model.js helpers", () => {
  it("computes bins, cellsIn, and cellAt accurately for real RTL and HLS cells", () => {
    for (const version of ["rtl", "hls"]) {
      const chip = chips[version];
      const cell = Math.floor(chip.count / 2);
      const cx = chip.x[cell] + kindOf(chip, cell).width / 2;
      const cy = chip.y[cell] + 0.7;
      const foundBins = bins(chip, cx, cy, cx, cy);
      assert.equal(foundBins.length, 1);
      const inBox = [];
      cellsIn(chip, chip.x[cell], chip.y[cell], chip.x[cell] + kindOf(chip, cell).width, chip.y[cell] + 1.4, (c) => inBox.push(c));
      assert.ok(inBox.includes(cell));
      assert.equal(cellAt(chip, cx, cy), cell);
      // Every wire is in the squares that it goes through, by its layer.
      const { code, x, y, length } = chip.wire;
      for (let i = 0; i < code.length; i += 997) {
        const [across, down] = code[i] & 1 ? [0, length[i]] : [length[i], 0];
        for (const bin of bins(chip, x[i], y[i], x[i] + across, y[i] + down)) {
          for (const layer of [1, 2, 3, 4]) assert.equal(chip.wiresIn(bin, layer).includes(i), layer === Math.min(code[i] >> 1, 4));
        }
      }
    }
  });

  it("probes standard cell interiors across orientations and toggled-off layers", () => {
    const chip = chips.rtl;
    let cell = -1;
    for (let i = 0; i < chip.count; i += 1) {
      if (/^INV_/.test(kindOf(chip, i).name)) {
        cell = i;
        break;
      }
    }
    assert.ok(cell >= 0);
    const kind = kindOf(chip, cell);
    const savedTurn = chip.turn[cell];
    const allLayers = new Set(["nmos", "pmos", "poly", "metal1"]);
    try {
      for (let turn = 0; turn < 4; turn += 1) {
        chip.turn[cell] = turn;
        const result = probe(chip, cell, chip.x[cell] + kind.width / 2, chip.y[cell] + 0.7, allLayers);
        assert.ok(result === null || /^(net |device )/.test(result), `Unexpected probe result ${result}`);
      }
      const noLayers = new Set();
      assert.equal(probe(chip, cell, chip.x[cell] + kind.width / 2, chip.y[cell] + 0.7, noLayers), null);
    } finally {
      chip.turn[cell] = savedTurn;
    }
  });

  it("returns finite bounds from around() when a target has zero cells", () => {
    const bounds = around(new Map(), chips.rtl, { version: "rtl", part: "nonexistent" }, [10, 20], [0, 0, 0, 0]);
    assert.equal(bounds.length, 4);
    assert.ok(bounds.every(Number.isFinite), `Expected finite bounds, got ${JSON.stringify(bounds)}`);
  });
});

describe("what the diagrams say about the netlist", () => {
  const reached = (chip, cells) => {
    const seen = new Set();
    const left = [...cells];
    while (left.length) {
      for (const { net, output } of pinsOf(chip, left.pop())) {
        if (!output) continue;
        for (const { cell, pin } of sinksOf(chip, net)) {
          if (isClock(pin) || seen.has(cell)) continue;
          seen.add(cell);
          if (!kindOf(chip, cell).register) left.push(cell);
        }
      }
    }
    return seen;
  };
  const reaches = (chip, from, to) => {
    const seen = reached(chip, from);
    return to.some((cell) => seen.has(cell));
  };
  const cellsOf = (version, target) => membersOf(chips[version], { version, ...target });

  it("has a path from each copy of the kernel to its half of a multiplier", () => {
    for (let i = 0; i < 4; i += 1) {
      for (let lane = 0; lane < 16; lane += 1) {
        const stage = { part: "convolvers", block: `convolver-${i}`, stage: "multiplier", lane };
        for (const half of ["upper", "lower"]) {
          const target = { version: "hls", ...stage, value: `${half} ${lane}` };
          const box = adderPlan(chips.hls, target).boxes.find(({ label }) => label === "kernel copy");
          assert.ok(reaches(chips.hls, [cellOf(chips.hls, box.signal)], membersOf(chips.hls, target)), `${half} ${lane}`);
        }
        const copies = diagramOf({ version: "hls", ...stage }).boxes.filter(({ label }) => label === "kernel copy");
        assert.deepEqual(copies.map(({ signal }) => signal), ["upper", "lower"].map((half) => kernelCopy(lane, half)));
      }
    }
  });

  it("only draws the pixel going to the Booth digits", () => {
    const stage = { part: "convolvers", block: "convolver-0", stage: "multiplier", lane: 0 };
    const target = { version: "rtl", ...stage, value: "partials multiplier 0" };
    const plan = adderPlan(chips.rtl, target);
    const held = (label) => plan.boxes.find((box) => box.label === label).hold.cells;
    const kernel = cellsOf("rtl", { part: "kernels", block: "kernel-row" });
    assert.ok(!reaches(chips.rtl, kernel, held("Booth digits")));
    assert.ok(reaches(chips.rtl, kernel, held("partial products")));
    assertValidPlan(plan, "partial products");
  });

  it("loads the first row from what is drawn above it", () => {
    const target = { part: "control", block: "ports-and-ram" };
    const row = cellsOf("hls", { part: "image rows", block: "row-reg-1" });
    assert.ok(reaches(chips.hls, cellsOf("hls", { ...target, value: "band loads" }), row));
    assert.ok(!reaches(chips.hls, cellsOf("hls", { ...target, value: "RAM access" }), row));
    const plan = countersOf({ version: "hls", ...target }) ?? diagramOf({ version: "hls", ...target });
    const box = (label) => plan.boxes.find((one) => one.label === label);
    const [first, loads] = [box("first row"), box("band loads")];
    assert.ok(first.x + first.w > loads.x);
    assertValidPlan(plan, "ports and RAM");
  });

  it("doesn't draw the registers of the products going to the next adder", () => {
    const target = { version: "hls", part: "convolvers", block: "convolver-0", stage: "combine", lane: 0, value: "reg combine 0" };
    assert.deepEqual(adderPlan(chips.hls, target).boxes.map(({ label }) => label).filter((label) => /^sum/.test(label)), []);
  });

  it("has every gate of a clamp in one of its boxes", () => {
    for (const block of ["pool-1", "pool-2"]) {
      const target = { version: "rtl", part: "ReLU and pool", block, value: "clamp" };
      const held = adderPlan(chips.rtl, target).boxes.flatMap(({ hold }) => hold?.cells ?? []);
      assert.deepEqual(held.sort((a, b) => a - b), membersOf(chips.rtl, target).toSorted((a, b) => a - b));
    }
  });

  it("draws the outputs of registers from the pins that they use", () => {
    const chip = chips.rtl;
    const usesOnly = (name) => (cell) => kindOf(chip, cell).register && pinsOf(chip, cell).filter(({ net, output }) => output && sinksOf(chip, net).length).every((pin) => pin.name === name);
    const cells = Array.from({ length: chip.count }, (_, cell) => cell);
    const draw = (cell, pins) => drawLogic(chip, {
      roots: [cell], cells: new Set([cell]), nameOf: () => "in", label: "", decorate() {}, after: pins.map((pin) => ({ name: "out", pin })),
    });
    const labels = (node) => node.querySelectorAll("text").map(({ textContent }) => textContent);
    const register = cells.find(usesOnly("QN"));
    assert.ok(labels(draw(register, ["QN"])).includes("QN"));
    assert.ok(!labels(draw(register, ["Q"])).includes("QN"));
    const starts = draw(register, ["Q", "Q", "QN", "QN"]).querySelectorAll(".line").map((path) => path.getAttribute("d")).filter((d) => /^M0 /.test(d));
    assert.equal(new Set(starts.map((d) => d.match(/^M0 ([\d.]+)/)[1])).size, 2);
  });
});
