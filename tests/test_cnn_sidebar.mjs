// Unit tests for CNN accelerator sidebar rendering, diagrams, state machines, and keyboard navigation.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, beforeEach, describe, it } from "node:test";

import { adderPlan } from "../src/projects/cnn-accelerator/cnn-adder-plans.js";
import { adderBitsOf, bitOffset, nodeName } from "../src/projects/cnn-accelerator/cnn-adders.js";
import { countersOf, diagramOf } from "../src/projects/cnn-accelerator/cnn-diagrams.js";
import { kindOf, pinsOf } from "../src/projects/cnn-accelerator/cnn-gates.js";
import {
  around,
  childrenOf,
  elsewhere,
  hasRoles,
  homeOf,
  isSharedScope,
  isStrictAncestor,
  levelsBelow,
  levelsTo,
  membersOf,
  nameOf,
  parentOf,
  registerBitsOf,
  signalOf,
  singleCellOf,
  valuesOf,
} from "../src/projects/cnn-accelerator/cnn-layout-model.js";
import { createSidebar, moveWithArrows } from "../src/projects/cnn-accelerator/cnn-layout-sidebar.js";
import { drawLogic, ownGates } from "../src/projects/cnn-accelerator/cnn-logic.js";
import { assertValidPlan, FIGURES, loadTestData, makeNode, makeStubDiagram, realMachines } from "./cnn_test_helpers.mjs";

let library;
let chips;

before(async () => {
  ({ library, chips } = await loadTestData());
});

describe("cnn-layout-sidebar.js", () => {
  beforeEach(() => {
    globalThis.document.activeElement = null;
  });

  function runSidebar(at, { machines = realMachines, held = null, actions: extraActions = {} } = {}) {
    const details = makeNode("div");
    const info = makeNode("div");
    details.append(info);
    const diagrams = {
      rtl: makeStubDiagram([["multiplier", 0], ["multiplier", 1], ["relu"], ["control"]]),
      hls: makeStubDiagram([["multiplier", 0], ["multiplier", 1], ["relu"]]),
    };
    const sidebar = createSidebar({
      details,
      info,
      diagrams,
      machines,
      ramBox: [0, 0, 10, 10],
      getState: () => ({ at, hint: null, held, picked: null }),
      chipOf: (t = at) => chips[t.version],
      hintedIn: () => null,
      boxTarget: (stage, lane) => elsewhere(at)[stage] ?? { version: at.version, part: at.part, block: at.block, stage, ...(lane >= 0 && { lane }) },
      actions: {
        go() {},
        enter() {},
        jump() {},
        back() {},
        hold() {},
        pick() {},
        showHint() {},
        ...extraActions,
      },
    });
    sidebar.render("0 0");
    return info;
  }

  it("renders counter, port, and ReLU signal views without ReferenceError", () => {
    const targets = [
      { version: "rtl", part: "control", block: "dram-reader" },
      { version: "rtl", part: "control", block: "row-control" },
      { version: "rtl", part: "control", block: "dram-writer" },
      { version: "rtl", part: "image rows", block: "sram" },
      { version: "rtl", part: "control", block: "convolver-control", stage: "convolver", lane: 0 },
      { version: "hls", part: "control", block: "states" },
      { version: "hls", part: "control", block: "counters" },
      { version: "hls", part: "control", block: "ports-and-ram" },
      { version: "hls", part: "ReLU and pool", block: "relus", stage: "relu", lane: 1 },
    ];
    for (const target of targets) {
      const info = runSidebar(target);
      assert.ok(info.children.length > 0, `Empty sidebar for ${JSON.stringify(target)}`);
    }
    const readerInfo = runSidebar({ version: "rtl", part: "control", block: "dram-reader" });
    const copied = readerInfo.querySelector(".states-copy");
    assert.ok(copied, "Expected .states-copy SVG in dram-reader sidebar");
    const marker = copied.querySelector("marker[id]");
    assert.notEqual(marker.getAttribute("id"), "ah-sm-1");
    const pathEl = copied.querySelector("path");
    assert.equal(pathEl.getAttribute("marker-start"), `url(#${marker.getAttribute("id")})`);
    assert.equal(pathEl.getAttribute("marker-end"), `url(#${marker.getAttribute("id")})`);
  });

  it("keeps state machine diagram visible without duplicating descriptions when selecting RTL state", () => {
    const targets = [
      { version: "rtl", part: "image rows", block: "sram", value: "state" },
      { version: "rtl", part: "control", block: "row-control", value: "state" },
      { version: "rtl", part: "control", block: "dram-reader", value: "state" },
      { version: "rtl", part: "control", block: "dram-writer", value: "state" },
    ];
    for (const target of targets) {
      const info = runSidebar(target);
      assert.ok(info.querySelector(".states-copy"), `Missing .states-copy for ${JSON.stringify(target)}`);
      const aboutOn = info.querySelector(".about > p.on")?.textContent;
      assert.equal(aboutOn, "Holds the state, and has the logic for the next one.");
      const descParagraphs = info.children.filter((node) => node.tag === "p" && !node.classList.contains("numbers") && !node.classList.contains("spot"));
      assert.equal(descParagraphs.length, 0, `Expected no duplicate description paragraph for ${JSON.stringify(target)}`);
    }
  });

  it("gracefully omits state machine diagram when machines template map is empty", () => {
    const info = runSidebar({ version: "rtl", part: "control", block: "dram-reader" }, { machines: {} });
    assert.equal(info.querySelector(".states-copy"), null);
    assert.ok(info.children.length > 0);
  });

  it("renders single-cell gate, register, and trace sidebar views", () => {
    let combCell = -1;
    let regCell = -1;
    for (let c = 0; c < chips.rtl.count; c += 1) {
      if (kindOf(chips.rtl, c).register && regCell < 0) regCell = c;
      else if (!kindOf(chips.rtl, c).register && combCell < 0) combCell = c;
      if (combCell >= 0 && regCell >= 0) break;
    }
    assert.ok(combCell >= 0 && regCell >= 0);
    assert.ok(runSidebar({ version: "rtl", part: "convolvers", block: "convolver-0", cell: combCell }).children.length > 0);
    assert.ok(runSidebar({ version: "rtl", part: "convolvers", block: "convolver-0", cell: regCell }).children.length > 0);
    assert.ok(runSidebar({ version: "rtl", part: "convolvers", block: "convolver-0", cell: regCell, trace: true }).children.length > 0);
  });

  it("drawCell shows strictly the focused cell without expanding to upstream ownGates", () => {
    const faCell = 11201;
    assert.equal(kindOf(chips.rtl, faCell).name, "FA_X1");
    assert.ok(ownGates(chips.rtl, faCell, 6, 3).size > 1, "Expected FA_X1 to have upstream ownGates");
    const info = runSidebar({ ...homeOf(chips.rtl, "rtl", faCell), cell: faCell });
    const logicSvg = info.querySelector(".logic");
    assert.ok(logicSvg, "Expected .logic SVG for FA_X1");
    assert.equal(logicSvg.querySelectorAll(".gate.root").length, 1);
    assert.equal(logicSvg.querySelectorAll(".gate:not(.root)").length, 0);
  });

  it("flattens ReLU and pool hierarchy and removes wrapper block links", () => {
    const rtlKids = childrenOf(chips.rtl, { version: "rtl", part: "ReLU and pool" });
    assert.deepEqual(
      rtlKids.map((c) => c.name),
      ["leaky ReLU 1", "leaky ReLU 2", "leaky ReLU 3", "leaky ReLU 4", "leaky ReLU 5", "leaky ReLU 6", "leaky ReLU 7", "leaky ReLU 8", "pooling unit 1", "pooling unit 2"],
    );
    const hlsKids = childrenOf(chips.hls, { version: "hls", part: "ReLU and pool" });
    assert.deepEqual(
      hlsKids.map((c) => c.name),
      ["leaky ReLU 1", "leaky ReLU 2", "leaky ReLU 3", "leaky ReLU 4", "carry-save adders", "add lower half", "add upper half", "add the carry", "hold low bits", "divide by 4"],
    );
    const csaTarget = { version: "hls", part: "ReLU and pool", block: "average", value: "csa" };
    assert.deepEqual(
      levelsBelow(chips.hls, csaTarget).map((l) => nameOf(chips.hls, l)),
      ["HLS", "ReLU and pool", "carry-save adders"],
    );
    assert.deepEqual(parentOf(chips.hls, csaTarget), { version: "hls", part: "ReLU and pool" });
    assert.ok(isStrictAncestor({ version: "hls", part: "ReLU and pool" }, csaTarget));
    assert.ok(!isStrictAncestor({ version: "hls", part: "convolvers" }, csaTarget));

    const hlsConvPlan = diagramOf({ version: "hls", part: "convolvers" });
    const reluBox = hlsConvPlan.boxes.find((b) => b.label === "ReLU and pool");
    assert.ok(reluBox, "Expected single ReLU and pool box in HLS convolvers diagram");
    assert.equal(reluBox.to.block, undefined);

    for (const lane of [1, 2]) {
      const reluKids = childrenOf(chips.hls, { version: "hls", part: "ReLU and pool", block: "relus", stage: "relu", lane });
      assert.ok(!reluKids.some((c) => c.name === "shared logic"), `Unexpected shared logic in HLS leaky ReLU ${lane + 1}`);
    }
  });

  it("collapses 1-cell intermediate levels and removes phantom choicePlan target", () => {
    assert.deepEqual(
      levelsTo(chips.rtl, "rtl", 11201).map((l) => nameOf(chips.rtl, l)),
      ["RTL", "convolvers", "convolver 1", "multiplier 1", "carry-save adders"],
    );
    const valid2 = { version: "hls", part: "control", block: "pipeline-tags", value: "0 0 1" };
    assert.equal(valuesOf(chips.hls, valid2)["0 0 1"].length, 1);
    assert.ok(singleCellOf(chips.hls, valid2) >= 0);
    assert.deepEqual(
      levelsBelow(chips.hls, valid2).map((l) => nameOf(chips.hls, l)),
      ["HLS", "control", "pipeline tags"],
    );

    const choice = adderPlan(chips.rtl, { version: "rtl", part: "convolvers", block: "convolver-0", stage: "adder" });
    const prodBoxes = choice.boxes.filter((b) => b.to?.stage === "product");
    assert.equal(prodBoxes.length, 4);
    assert.deepEqual(prodBoxes.map((b) => b.to.lane), [0, 1, 2, 3]);

    for (const version of ["rtl", "hls"]) {
      const chip = chips[version];
      for (let cell = 0; cell < chip.count; cell += 1) {
        const levels = levelsTo(chip, version, cell);
        for (const lvl of levels) {
          if (lvl.value !== undefined || lvl.node !== undefined) {
            assert.equal(singleCellOf(chip, lvl), -1, `${version} cell ${cell} has 1-cell level ${JSON.stringify(lvl)}`);
          }
        }
      }
    }
  });

  it("suppresses mismatched diagrams on shared logic while keeping counters diagram", () => {
    const sharedTargets = [
      { version: "rtl", part: "image rows", block: "load-buffer", value: "other" },
      { version: "rtl", part: "ReLU and pool", block: "pool-1", value: "other" },
      { version: "hls", part: "output", block: "clipping", value: "other" },
      { version: "hls", part: "control", block: "pipeline-tags", value: "other" },
    ];
    for (const target of sharedTargets) {
      assert.ok(isSharedScope(chips[target.version], target));
      const info = runSidebar(target);
      assert.equal(info.querySelector(".stages"), null, `Unexpected .stages diagram on ${JSON.stringify(target)}`);
      assert.equal(info.querySelector(".grids"), null, `Unexpected .grids on ${JSON.stringify(target)}`);
    }
    const counterShared = runSidebar({ version: "hls", part: "control", block: "counters", value: "other" });
    assert.ok(counterShared.querySelector(".stages"), "Expected counters diagram on counters/shared logic");
  });

  it("hides redundant 1-role lists, keeps column legend/highlights, orders counter bits, and highlights handshakes", () => {
    assert.equal(hasRoles(chips.rtl, { version: "rtl", part: "convolvers", block: "convolver-0", stage: "adder", value: "add 0 adder" }), false);
    assert.equal(hasRoles(chips.rtl, { version: "rtl", part: "convolvers", block: "convolver-0", stage: "adder", value: "choose adder" }), false);
    assert.equal(hasRoles(chips.rtl, { version: "rtl", part: "ReLU and pool", block: "pool-1", value: "add" }), false);

    const colTarget = { version: "rtl", part: "convolvers", block: "convolver-0", stage: "multiplier", lane: 0, value: "sum multiplier 0", node: "column 8" };
    const colInfo = runSidebar(colTarget);
    assert.ok(colInfo.querySelector("ul"), "Expected role list or gate list for adder bit column");
    assert.ok(colInfo.querySelector(".logic"), "Expected logic gate diagram for adder bit column");
    assert.equal(colInfo.querySelector(".stages"), null, "Expected parent block diagram hidden on bit column page");
    const outNames = colInfo.querySelectorAll(".logic g.name text").filter((t) => Number(t.getAttribute("x")) > 0);
    assert.ok(outNames.length > 0, "Expected output sink labels on right side of drawGroup logic diagram");

    const bit3Target = { version: "rtl", part: "convolvers", block: "convolver-0", stage: "multiplier", lane: 0, value: "add multiplier 0", node: "column 3" };
    const bit3Info = runSidebar(bit3Target);
    assert.equal(bit3Info.querySelector(".path .name")?.textContent, "bit 3", "Expected bit 3 breadcrumb on 1-cell bit page");
    assert.ok(bit3Info.querySelector(".schematic"), "Expected transistor schematic directly on 1-cell bit page");
    assert.ok(bit3Info.querySelector(".schematic svg.adder-flow"), "Expected internal CMOS stage diagram for HA_X1");
    assert.deepEqual(
      bit3Info.querySelectorAll(".schematic .part button").map((b) => b.textContent),
      ["carry (CO)", "sum (S)"],
      "Expected HA_X1 grouped into carry (CO) and sum (S) parts",
    );
    assert.equal(bit3Info.querySelector(".logic .gate.root")?.getAttribute("role"), null, "Expected root gate on 1-cell bit page not to be clickable into a duplicate view");
    const [, , bit3W, bit3H] = around(new Map(), chips.rtl, bit3Target, [0, 0], [0, 0, 0, 0]);
    assert.ok(bit3W < 6 && bit3H < 3, `Expected 1-cell bit 3 to zoom directly to cell bounds, got ${bit3W}x${bit3H}`);

    const bit9Target = { version: "rtl", part: "convolvers", block: "convolver-0", stage: "multiplier", lane: 0, value: "add multiplier 0", node: "column 9" };
    const [, , bit9W, bit9H] = around(new Map(), chips.rtl, bit9Target, [0, 0], [0, 0, 0, 0]);
    assert.equal(bit9W, 22, "Expected multi-cell bit column to zoom to 22 µm width");
    assert.equal(bit9H, 14, "Expected multi-cell bit column to zoom to 14 µm height");

    const rowToRead = { version: "hls", part: "control", block: "counters", value: "row to read" };
    const rowRegs = valuesOf(chips.hls, rowToRead)["row to read"].filter((c) => kindOf(chips.hls, c).register);
    const rowBits = registerBitsOf(chips.hls, rowToRead, rowRegs);
    assert.deepEqual(rowBits.map(([b]) => b), [0, 1, 2, 3, 4]);
    assert.equal(signalOf(chips.hls, rowBits[0][1]), "ra_0_sva");

    const imagesLeft = { version: "hls", part: "control", block: "counters", value: "images left" };
    const imgRegs = valuesOf(chips.hls, imagesLeft)["images left"].filter((c) => kindOf(chips.hls, c).register);
    assert.deepEqual(registerBitsOf(chips.hls, imagesLeft, imgRegs).map(([b]) => b), [0, 1, 2, 3, 4, 5, 6, 7, "last"]);

    const imageWord = { version: "hls", part: "control", block: "counters", value: "image word" };
    const wordRegs = valuesOf(chips.hls, imageWord)["image word"].filter((c) => kindOf(chips.hls, c).register);
    assert.deepEqual(registerBitsOf(chips.hls, imageWord, wordRegs).map(([b]) => b), [0, 1, 2, 3, 4, 5, 6, "last"]);

    const buffer = runSidebar({ version: "hls", part: "output", block: "output-buffer" });
    for (const grid of buffer.querySelectorAll(".grid")) assert.equal(grid.querySelectorAll(".value").filter((node) => String(node.getAttribute("tabindex")) === "0").length, 1);

    const handshakesInfo = runSidebar({ version: "hls", part: "control", block: "ports-and-ram", value: "handshakes" });
    assert.equal(handshakesInfo.querySelectorAll(".stages .part.on").length, 4);
  });

  it("uses a top-level layout switcher and omits 'both' and chip root from breadcrumbs", () => {
    let current = {};
    const jumped = [];
    const details = makeNode("div");
    const info = makeNode("div");
    details.append(info);
    const diagrams = { rtl: makeNode("svg"), hls: makeNode("svg") };
    const sidebar = createSidebar({
      details,
      info,
      diagrams,
      ramBox: [0, 0, 10, 10],
      getState: () => ({ at: current, hint: null, held: null, picked: null }),
      chipOf: (t = current) => chips[t.version],
      hintedIn: () => null,
      boxTarget: (stage, lane) => ({ version: current.version, part: current.part, block: current.block, stage, ...(lane >= 0 && { lane }) }),
      actions: {
        go() {},
        enter() {},
        jump(target) {
          jumped.push(target);
          current = target;
          sidebar.render("0 0");
        },
        back() {},
        hold() {},
        pick() {},
        showHint() {},
      },
    });

    const buttons = () => details.querySelectorAll(".switcher button");
    const pressed = () => buttons().map((b) => b.getAttribute("aria-pressed"));
    const crumbs = () => info.querySelectorAll(".path button, .path .name").map((n) => n.textContent);

    sidebar.render("0 0");
    assert.deepEqual(buttons().map((b) => b.textContent), ["compare", "RTL", "HLS"]);
    assert.deepEqual(pressed(), ["true", "false", "false"]);
    assert.equal(info.querySelector(".path"), null);

    current = { part: "convolvers" };
    sidebar.render("0 0");
    assert.deepEqual(pressed(), ["true", "false", "false"]);
    assert.deepEqual(crumbs(), ["convolvers"]);

    buttons()[2].click();
    assert.deepEqual(jumped.at(-1), { version: "hls", part: "convolvers" });
    assert.deepEqual(pressed(), ["false", "false", "true"]);
    assert.deepEqual(crumbs(), ["convolvers"]);

    current = { version: "rtl", part: "convolvers", block: "convolver-0" };
    sidebar.render("0 0");
    assert.deepEqual(pressed(), ["false", "true", "false"]);
    assert.deepEqual(crumbs(), ["convolvers", "convolver 1"]);

    buttons()[1].click();
    assert.deepEqual(jumped.at(-1), { version: "rtl" });
    assert.equal(info.querySelector(".path"), null);

    current = { version: "hls", part: "image RAM" };
    sidebar.render("0 0");
    assert.deepEqual(crumbs(), ["image RAM"]);
    buttons()[1].click();
    assert.deepEqual(jumped.at(-1), { version: "rtl" });

    buttons()[0].click();
    assert.deepEqual(jumped.at(-1), {});
    assert.deepEqual(pressed(), ["true", "false", "false"]);
  });

  it("validates overhauled sidebar diagrams, bit offsets, output pins, clock trees, counter lists, and convolver SVGs", () => {
    const hlsPool = diagramOf({ version: "hls", part: "ReLU and pool" });
    assertValidPlan(hlsPool, "hls pools");
    const lowBox = hlsPool.boxes.find((b) => b.label === "add lower half");
    const highBox = hlsPool.boxes.find((b) => b.label === "add upper half");
    assert.ok(lowBox && highBox, "Expected parallel low/high boxes in HLS pools");
    assert.equal(lowBox.y, highBox.y);
    assert.notEqual(lowBox.x, highBox.x);

    const avgLow = { version: "hls", part: "ReLU and pool", block: "average", value: "low" };
    const avgHigh = { version: "hls", part: "ReLU and pool", block: "average", value: "high" };
    const avgCarry = { version: "hls", part: "ReLU and pool", block: "average", value: "carry" };
    assert.equal(bitOffset(avgLow), 1);
    assert.equal(bitOffset(avgHigh), 11);
    assert.equal(bitOffset(avgCarry), 11);
    assert.deepEqual(adderBitsOf(chips.hls, avgLow).map((b) => Number(b.name)), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    assert.deepEqual(adderBitsOf(chips.hls, avgHigh).map((b) => Number(b.name)), [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
    assert.deepEqual(adderBitsOf(chips.hls, avgCarry).map((b) => Number(b.name)), [11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21]);
    assert.equal(nodeName("column 0", undefined, bitOffset(avgHigh)), "bit 11");
    assert.equal(nodeName("column 10", undefined, bitOffset(avgLow)), "bit 11");

    const choice = adderPlan(chips.rtl, { version: "rtl", part: "convolvers", block: "convolver-0", stage: "adder" });
    assertValidPlan(choice, "rtl choicePlan");
    for (const label of ["add products", "add with total", "carry tree", "carry with total", "choose"]) {
      assert.ok(choice.boxes.some((b) => b.label === label), `Expected choicePlan box "${label}"`);
    }
    for (const value of ["add 0 adder", "carry 0 adder", "add 1 adder", "carry 1 adder", "choose adder"]) {
      const sub = adderPlan(chips.rtl, { version: "rtl", part: "convolvers", block: "convolver-0", stage: "adder", value });
      assertValidPlan(sub, `rtl adder ${value}`);
      assert.ok(sub.boxes.filter((b) => b.label).length > 0, `Expected source boxes for ${value}`);
    }

    for (const version of ["rtl", "hls"]) {
      const target = { version, part: "control", block: "output-pins" };
      const plan = diagramOf(target);
      assertValidPlan(plan, `${version} output-pins`);
      const chip = chips[version];
      const all = membersOf(chip, target);
      const portBoxes = plan.boxes.filter((b) => b.ports);
      assert.ok(portBoxes.length > 0);
      const covered = new Set();
      for (const cell of all) {
        const outNames = pinsOf(chip, cell).filter((p) => p.output && chip.port[p.net] >= 0).map((p) => chip.ports[chip.port[p.net]]);
        assert.ok(portBoxes.some((b) => outNames.some((n) => b.ports.test(n))), `${version} output-pins cell ${cell} (${outNames.join(",")}) unmatched`);
        covered.add(cell);
      }
      assert.equal(covered.size, all.length);
    }

    const hlsClockInfo = runSidebar({ version: "hls", part: "clock" });
    const treeTitles = hlsClockInfo.querySelectorAll(".trees span").map((s) => s.textContent);
    assert.ok(treeTitles[0].includes("7 levels"), `Unexpected HLS clock title: ${treeTitles[0]}`);
    assert.ok(treeTitles[1].includes("8 levels"), `Unexpected HLS reset title: ${treeTitles[1]}`);
    assert.ok(hlsClockInfo.querySelectorAll(".tree rect.cluster").length > 0, "Expected grouped cluster rects in HLS clock tree");

    const hlsCountersInfo = runSidebar({ version: "hls", part: "control", block: "counters" });
    assert.ok(hlsCountersInfo.querySelector(".stages"), "Expected counter diagram");
    const ulText = hlsCountersInfo.querySelectorAll("ul li").map((li) => li.children.map((c) => c.textContent).join(" ")).join("\n");
    assert.ok(ulText.includes("shared logic"), "Expected shared logic row in counter child list");

    const flops = countersOf({ version: "hls", part: "control", block: "states" });
    assertValidPlan(flops, "hls FLOPS");
    assert.equal(flops.boxes.length, 6);
    assert.ok(flops.boxes.every((b) => b.label && b.flop));

    for (const version of ["rtl", "hls"]) {
      const svgText = fs.readFileSync(path.join(FIGURES, version, "convolver-stages.svg"), "utf8");
      assert.match(svgText, /viewBox="0 0 300 \d+"/);
    }
  });

  it("distinguishes non-child diagram options with .jump and .hold classes and clear labels", () => {
    const byLabel = (info, text) => info.querySelectorAll(".stages .part").find((g) => g.querySelector("text")?.textContent === text);

    const ctrlInfo = runSidebar({ version: "rtl", part: "control" });
    for (const child of ["DRAM reader", "image row control", "convolver control", "DRAM writer", "output pins"]) {
      const box = byLabel(ctrlInfo, child);
      assert.ok(box && !box.classList.contains("jump"), `Expected child "${child}" not to have .jump`);
    }
    for (const ext of ["kernels", "image rows", "convolvers", "output"]) {
      const box = byLabel(ctrlInfo, ext);
      assert.ok(box?.classList.contains("jump"), `Expected external "${ext}" to have .jump`);
      assert.match(box.getAttribute("aria-label"), /^Jump to /);
    }

    const adderInfo = runSidebar({ version: "rtl", part: "convolvers", block: "convolver-0", stage: "adder" });
    for (const child of ["add products", "add with total", "carry tree", "carry with total", "choose"]) {
      const box = byLabel(adderInfo, child);
      assert.ok(box && !box.classList.contains("jump"), `Expected child "${child}" not to have .jump`);
    }
    for (const sib of ["1", "2", "3", "4", "total"]) {
      const box = byLabel(adderInfo, sib);
      assert.ok(box?.classList.contains("jump"), `Expected non-child "${sib}" to have .jump`);
    }

    const pixelInfo = runSidebar({ version: "hls", part: "output", block: "clipping", value: "pixel" });
    const pixelBox = byLabel(pixelInfo, "pixel");
    assert.ok(pixelBox?.classList.contains("on") && !pixelBox.classList.contains("jump"));
    for (const other of ["divide by 4", "clamp to 8 bits", "next word", "finished word"]) {
      assert.ok(byLabel(pixelInfo, other)?.classList.contains("jump"), `Expected "${other}" to have .jump`);
    }

    const pinsInfo = runSidebar({ version: "rtl", part: "control", block: "output-pins" });
    for (const src of ["image row control", "DRAM reader", "SRAM interface", "DRAM writer"]) {
      assert.ok(byLabel(pinsInfo, src)?.classList.contains("jump"), `Expected source "${src}" to have .jump`);
    }
    for (const hold of ["ready (1)", "read (14)", "SRAM (33)", "write (17)"]) {
      const box = byLabel(pinsInfo, hold);
      assert.ok(box?.classList.contains("hold") && !box.classList.contains("jump"), `Expected "${hold}" to have .hold`);
    }

    const statesInfo = runSidebar({ version: "hls", part: "control", block: "states" });
    for (const local of ["st_cnt", "st_img", "st_ker", "st_band", "st_comp"]) {
      const box = byLabel(statesInfo, local);
      assert.ok(box && !box.classList.contains("jump"), `Expected local "${local}" not to have .jump`);
    }
    assert.ok(byLabel(statesInfo, "st_drain")?.classList.contains("jump"), "Expected external st_drain to have .jump");
  });

  it("does not throw in markDiagram on chip/part overviews and marks convolver stage jumps accurately", () => {
    assert.deepEqual(elsewhere({ version: "hls", part: "output" }), {});
    assert.deepEqual(elsewhere({ version: "rtl", part: "control", block: "dram-reader" }), {});
    for (const target of [{ version: "hls" }, { version: "hls", part: "output" }, { version: "rtl", part: "control" }]) {
      assert.ok(runSidebar(target).children.length > 0, `Expected sidebar output for ${JSON.stringify(target)}`);
    }

    const findStage = (info, stage, lane) => info.querySelectorAll("svg .part").find(
      (g) => g.dataset.stage === stage && (lane === undefined ? g.dataset.lane === undefined : Number(g.dataset.lane) === lane),
    );
    const makeConvSidebar = (at) => {
      const details = makeNode("div");
      const info = makeNode("div");
      details.append(info);
      const diagrams = {
        rtl: makeStubDiagram([["multiplier", 0], ["multiplier", 1], ["relu"], ["control"]]),
        hls: makeStubDiagram([["multiplier", 0], ["multiplier", 1], ["relu"]]),
      };
      const sidebar = createSidebar({
        details,
        info,
        diagrams,
        ramBox: [0, 0, 10, 10],
        getState: () => ({ at, hint: null, held: null, picked: null }),
        chipOf: (t = at) => chips[t.version],
        hintedIn: () => null,
        boxTarget: (stage, lane) => elsewhere(at)[stage] ?? { version: at.version, part: at.part, block: at.block, stage, ...(lane >= 0 && { lane }) },
        actions: { go() {}, enter() {}, jump() {}, back() {}, hold() {}, pick() {}, showHint() {} },
      });
      sidebar.render("0 0");
      return diagrams[at.version];
    };

    const convSvg = makeConvSidebar({ version: "rtl", part: "convolvers", block: "convolver-0" });
    assert.ok(!findStage(convSvg, "multiplier", 0).classList.contains("jump"));
    assert.ok(findStage(convSvg, "relu").classList.contains("jump"));
    assert.ok(findStage(convSvg, "control").classList.contains("jump"));

    const mulSvg = makeConvSidebar({ version: "rtl", part: "convolvers", block: "convolver-0", stage: "multiplier", lane: 0 });
    assert.ok(findStage(mulSvg, "multiplier", 0).classList.contains("on"));
    assert.ok(!findStage(mulSvg, "multiplier", 0).classList.contains("jump"));
    assert.ok(findStage(mulSvg, "multiplier", 1).classList.contains("jump"));
    assert.ok(findStage(mulSvg, "relu").classList.contains("jump"));
    assert.ok(findStage(mulSvg, "control").classList.contains("jump"));
  });

  it("depicts registers with clock chevrons (.clk), pipelined stages with bars (.pipe), and combinational logic plain", () => {
    const byLabel = (info, text) => info.querySelectorAll(".stages .part").find((g) => g.querySelector("text")?.textContent === text);
    const kindOfBox = (box) => (box?.querySelector("path.clk") ? "reg" : box?.querySelector("path.pipe") ? "pipe" : "comb");

    const rtlPool = runSidebar({ version: "rtl", part: "ReLU and pool", block: "pool-1" });
    for (const label of ["result 1", "result 2", "result 3", "result 4", "pixel", "pixel buffer"]) {
      assert.equal(kindOfBox(byLabel(rtlPool, label)), "reg", `Expected ${label} to have .clk`);
    }
    for (const label of ["add 4 results", "carry tree", "divide and clamp"]) {
      assert.equal(kindOfBox(byLabel(rtlPool, label)), "comb", `Expected ${label} to be plain`);
    }

    const hlsClip = runSidebar({ version: "hls", part: "output", block: "clipping" });
    assert.equal(kindOfBox(byLabel(hlsClip, "divide by 4")), "pipe");
    assert.equal(kindOfBox(byLabel(hlsClip, "clamp to 8 bits")), "comb");
    for (const label of ["pixel", "next word", "finished word"]) {
      assert.equal(kindOfBox(byLabel(hlsClip, label)), "reg", `Expected ${label} to have .clk`);
    }

    const hlsRelu = runSidebar({ version: "hls", part: "ReLU and pool", block: "relus", stage: "relu", lane: 1 });
    assert.equal(kindOfBox(byLabel(hlsRelu, "sum of 16")), "pipe");
    assert.equal(kindOfBox(byLabel(hlsRelu, "carry-save adders")), "pipe");
    assert.equal(kindOfBox(byLabel(hlsRelu, "÷ 4 if negative")), "comb");
    assert.equal(kindOfBox(byLabel(hlsRelu, "edge")), "reg");
    assert.equal(kindOfBox(byLabel(hlsRelu, "result")), "reg");

    const hlsPorts = runSidebar({ version: "hls", part: "control", block: "ports-and-ram" });
    for (const label of ["CPU", "image", "kernels", "results", "first row", "band"]) {
      assert.equal(kindOfBox(byLabel(hlsPorts, label)), "reg", `Expected ${label} to have .clk`);
    }
    for (const label of ["RAM access", "band loads"]) {
      assert.equal(kindOfBox(byLabel(hlsPorts, label)), "pipe", `Expected ${label} to have .pipe`);
    }

    const hlsStates = runSidebar({ version: "hls", part: "control", block: "states" });
    assert.equal(hlsStates.querySelectorAll(".stages .part path.clk").length, 6);

    const hlsCounters = runSidebar({ version: "hls", part: "control", block: "counters" });
    assert.equal(kindOfBox(byLabel(hlsCounters, "st_img")), "reg");
    assert.equal(kindOfBox(byLabel(hlsCounters, "st_fl")), "comb");

    const rtlMult = runSidebar({ version: "rtl", part: "convolvers", block: "convolver-0", stage: "multiplier", lane: 0 });
    assert.equal(kindOfBox(byLabel(rtlMult, "pixel 1")), "reg");
    assert.equal(kindOfBox(byLabel(rtlMult, "partial products")), "comb");
    assert.equal(kindOfBox(byLabel(rtlMult, "carry-save adders")), "comb");
    assert.equal(kindOfBox(byLabel(rtlMult, "carry tree")), "comb");
    assert.equal(kindOfBox(byLabel(rtlMult, "product 1")), "reg");

    const hlsSum2 = runSidebar({ version: "hls", part: "convolvers", block: "convolver-0", stage: "sum2", lane: 0 });
    assert.equal(kindOfBox(byLabel(hlsSum2, "bit setup")), "comb");
    assert.equal(kindOfBox(byLabel(hlsSum2, "carry tree")), "comb");
    assert.equal(kindOfBox(byLabel(hlsSum2, "final sum")), "comb");
    assert.equal(kindOfBox(byLabel(hlsSum2, "registers")), "reg");

    const rtlRelu = runSidebar({ version: "rtl", part: "ReLU and pool", block: "relus", stage: "relu", lane: 0 });
    assert.equal(kindOfBox(byLabel(rtlRelu, "total")), "reg");
    assert.equal(kindOfBox(byLabel(rtlRelu, "÷ 4 and round")), "comb");
    assert.equal(kindOfBox(byLabel(rtlRelu, "choose")), "comb");
    assert.equal(kindOfBox(byLabel(rtlRelu, "result")), "reg");

    const hlsMultUpper = runSidebar({ version: "hls", part: "convolvers", block: "convolver-0", stage: "multiplier", lane: 0, value: "upper 0" });
    assert.equal(hlsMultUpper.querySelectorAll(".stages .part.bit").length, 0, "Expected no bit-square grid in HLS multiplier half");
    assert.ok(hlsMultUpper.querySelector(".choices"), "Expected bit button strip below HLS multiplier half diagram");

    const rtlSvg = fs.readFileSync(path.join(FIGURES, "rtl/convolver-stages.svg"), "utf8");
    const hlsSvg = fs.readFileSync(path.join(FIGURES, "hls/convolver-stages.svg"), "utf8");
    assert.equal((rtlSvg.match(/class="clk"/g) ?? []).length, 10);
    assert.equal((rtlSvg.match(/class="pipe"/g) ?? []).length, 1);
    assert.equal((hlsSvg.match(/class="clk"/g) ?? []).length, 0);
    assert.equal((hlsSvg.match(/class="pipe"/g) ?? []).length, 32);

    const faBoxes = (info) => info.querySelectorAll(".stages .part").filter((g) => g.querySelector("text")?.textContent === "FA");
    const hlsCsa = runSidebar({ version: "hls", part: "ReLU and pool", block: "average", value: "csa" });
    for (const label of ["ReLU 1", "ReLU 2", "ReLU 3", "ReLU 4", "sum and carry", "add lower half", "add upper half"]) {
      assert.ok(byLabel(hlsCsa, label), `Expected "${label}" in HLS CSA diagram`);
    }
    assert.equal(faBoxes(hlsCsa).length, 0, "Expected no FA block in HLS CSA");
    assert.equal(hlsCsa.querySelectorAll(".logic").length, 1, "Expected logic for one bit of the HLS CSA");
    assert.equal(kindOfBox(byLabel(hlsCsa, "sum and carry")), "reg");
    assert.equal(hlsCsa.querySelectorAll(".stages .part.bit").length, 0);
    assert.ok(hlsCsa.querySelectorAll(".stages path.wire.carry").length >= 1, "Expected a dashed carry wire in HLS CSA");

    const rtlCsa5 = runSidebar({ version: "rtl", part: "convolvers", block: "convolver-0", stage: "adder", value: "add 1 adder" });
    assert.equal(faBoxes(rtlCsa5).length, 1, "Expected 1 focal clickable FA block in RTL 5-input CSA");
    assert.equal(rtlCsa5.querySelectorAll(".stages g.ghost").length, 2, "Expected 2 ghosted neighbor FAs in RTL 5-input CSA");
    assert.ok(byLabel(rtlCsa5, "carry with total"), "Expected sink in RTL 5-input CSA");
    assert.equal(rtlCsa5.querySelectorAll(".stages .part.bit").length, 0);

    assert.deepEqual(
      hlsMultUpper.querySelectorAll(".stages .part.hold text").map((t) => t.textContent),
      ["partial products", "carry-save adders", "carry tree", "registers"],
    );
    assert.equal(kindOfBox(byLabel(hlsMultUpper, "registers")), "reg");
    assert.equal(kindOfBox(byLabel(hlsMultUpper, "add")), "comb");

    const rtlCarry0 = runSidebar({ version: "rtl", part: "convolvers", block: "convolver-0", stage: "adder", value: "carry 0 adder" });
    assert.deepEqual(
      rtlCarry0.querySelectorAll(".stages .part.hold text").map((t) => t.textContent),
      ["bit setup", "carry tree", "final sum"],
    );
    assert.equal(rtlCarry0.querySelectorAll(".logic").length, 2, "Expected logic for one bit and one group");
    assert.ok(byLabel(rtlCarry0, "choose"), "Expected downstream sink in RTL carry 0 adder");

    const hlsAvgLow = runSidebar({ version: "hls", part: "ReLU and pool", block: "average", value: "low" });
    assert.deepEqual(
      hlsAvgLow.querySelectorAll(".stages .part.hold text").map((t) => t.textContent),
      ["bit setup", "carry tree", "final sum", "registers"],
    );
    assert.ok(byLabel(hlsAvgLow, "add the carry") && byLabel(hlsAvgLow, "hold low bits"), "Expected downstream sinks in HLS average low");

    const multCsaTarget = { version: "rtl", part: "convolvers", block: "convolver-0", stage: "multiplier", lane: 0, value: "add multiplier 0" };
    const multCsaPlan = adderPlan(chips.rtl, multCsaTarget);
    const faPlanBox = multCsaPlan.boxes.find((b) => b.label === "FA");
    assert.ok(faPlanBox?.cell !== undefined && /^FA_/.test(kindOf(chips.rtl, faPlanBox.cell).name), "Expected focal FA box to target an actual FA_* cell");
    const multBits = adderBitsOf(chips.rtl, multCsaTarget);
    assert.ok(multBits.every((b) => b.target.cell === undefined && b.target.node?.startsWith("column ")), "Expected every bit button to target a bit column page");
    const bit10Target = multBits.find((b) => b.name === "10").target;
    assert.equal(levelsBelow(chips.rtl, bit10Target).at(-1).node, "column 10", "Expected 1-cell bit column to stay in breadcrumb");
    const rtlMultCsa = runSidebar(multCsaTarget);
    assert.ok(byLabel(rtlMultCsa, "partial products") && byLabel(rtlMultCsa, "carry tree"));
    assert.equal(faBoxes(rtlMultCsa).length, 1, "Expected 1 focal clickable FA block in RTL mult CSA");
    assert.equal(rtlMultCsa.querySelectorAll(".stages g.ghost").length, 2, "Expected 2 ghosted neighbor FAs in RTL mult CSA");
    assert.ok(faBoxes(rtlMultCsa).every((g) => !g.classList.contains("on")), "Expected no bogus .on border on FA block");
    assert.equal(rtlMultCsa.querySelectorAll(".stages .part.bit").length, 0);
    assert.deepEqual(
      rtlMultCsa.querySelectorAll(".choices button").map((b) => Number(b.textContent)),
      [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    );

    {
      const details = makeNode("div");
      const info = makeNode("div");
      details.append(info);
      let hint = null;
      const sidebar = createSidebar({
        details,
        info,
        diagrams: { rtl: makeStubDiagram([]), hls: makeStubDiagram([]) },
        ramBox: [0, 0, 10, 10],
        getState: () => ({ at: multCsaTarget, hint, held: null, picked: null }),
        chipOf: () => chips.rtl,
        hintedIn: () => null,
        boxTarget: () => multCsaTarget,
        actions: { go() {}, enter() {}, jump() {}, back() {}, hold() {}, pick() {}, showHint(h) { hint = h; sidebar.markSame(); } },
      });
      sidebar.render("0 0");
      hint = { target: { ...multCsaTarget, node: "column 9" } };
      sidebar.markSame();
      const lit = info.querySelectorAll(".choices button.hinted").map((b) => b.textContent);
      assert.deepEqual(lit, ["9"], `Expected only bit 9 highlighted, got ${JSON.stringify(lit)}`);
    }

    {
      const netsSeen = [];
      drawLogic(chips.rtl, {
        roots: [11200],
        cells: new Set([11200]),
        nameOf: () => "sig",
        decorate: (_node, info) => { if (info.nets) netsSeen.push(info.nets); },
        label: "FA test",
      });
      assert.ok(netsSeen.some((ns) => ns.includes(12524) && ns.includes(12523)), "Expected inverted input to include both pin net 12524 and driver net 12523");
    }

    const clampTarget = { version: "rtl", part: "ReLU and pool", block: "pool-1", value: "clamp" };
    const clampInfo = runSidebar(clampTarget);
    assert.ok(byLabel(clampInfo, "carry tree") && byLabel(clampInfo, "pixel"));
    assert.deepEqual(
      clampInfo.querySelectorAll(".stages .part.hold text").map((t) => t.textContent),
      ["shared range & carry", "per-bit clamp (bits 0–7)"],
    );
    assert.equal(kindOfBox(byLabel(clampInfo, "pixel")), "reg");
    assert.deepEqual(clampInfo.querySelectorAll(".choices button").map((b) => Number(b.textContent)), [0, 1, 2, 3, 4, 5, 6, 7]);
    const clampBit4 = runSidebar({ ...clampTarget, node: "column 4" });
    assert.ok(clampBit4.querySelector(".logic"), "Expected multi-gate logic diagram for clamp bit 4");
    assert.equal(clampBit4.querySelector(".stages"), null, "Expected parent diagram hidden on clamp bit 4");
    const clampBit7 = runSidebar({ ...clampTarget, node: "column 7" });
    assert.ok(clampBit7.querySelector(".schematic"), "Expected direct cell schematic for 1-cell clamp bit 7");
    assert.equal(clampBit7.querySelector(".path .name")?.textContent, "bit 7");
  });

  it("handles drawPlan hover/focus readouts safely and supports missing say text", () => {
    const details = makeNode("div");
    const info = makeNode("div");
    details.append(info);
    const sidebar = createSidebar({
      details,
      info,
      diagrams: { rtl: makeStubDiagram([]), hls: makeStubDiagram([]) },
      ramBox: [0, 0, 10, 10],
      getState: () => ({
        at: { version: "rtl", part: "control", block: "output-pins" },
        hint: null,
        held: null,
        picked: null,
      }),
      chipOf: () => chips.rtl,
      hintedIn: () => null,
      boxTarget: (stage, lane) => ({ stage, lane }),
      actions: { go() {}, enter() {}, jump() {}, back() {}, hold() {}, pick() {}, showHint() {} },
    });
    sidebar.render("0 0");
    const holdBox = info.querySelector(".stages .part.hold");
    const spot = info.querySelector(".spot");
    assert.ok(holdBox && spot);
    holdBox.dispatch("pointerenter", { pointerType: "mouse" });
    assert.notEqual(spot.textContent, "\u00a0");
    holdBox.dispatch("pointerleave", { pointerType: "mouse" });
    assert.equal(spot.textContent, "\u00a0");

    const clampInfo = runSidebar({ version: "rtl", part: "ReLU and pool", block: "pool-1", value: "clamp" });
    const clampHold = clampInfo.querySelector(".stages .part.hold");
    clampHold.dispatch("focus");
    clampHold.dispatch("blur");

    const csaInfo = runSidebar({ version: "rtl", part: "convolvers", block: "convolver-0", stage: "multiplier", lane: 0, value: "add multiplier 0" });
    for (const part of csaInfo.querySelectorAll(".stages .part")) {
      assert.notEqual(part.getAttribute("aria-label"), "undefined");
    }
  });

  it("exposes clock trees with role='group', keyboard roving tabindex, unique cluster keys, and 1-buffer enter", () => {
    const entered = [];
    const heldList = [];
    const details = makeNode("div");
    const info = makeNode("div");
    details.append(info);
    const sidebar = createSidebar({
      details,
      info,
      diagrams: { rtl: makeStubDiagram([]), hls: makeStubDiagram([]) },
      ramBox: [0, 0, 10, 10],
      getState: () => ({ at: { version: "hls", part: "clock" }, hint: null, held: null, picked: null }),
      chipOf: () => chips.hls,
      hintedIn: () => null,
      boxTarget: () => ({}),
      actions: {
        go() {},
        enter: (t) => entered.push(t),
        jump() {},
        back() {},
        hold: (w) => heldList.push(w),
        pick() {},
        showHint() {},
      },
    });
    sidebar.render("0 0");
    const trees = info.querySelectorAll(".tree");
    assert.equal(trees.length, 2);
    for (const tree of trees) {
      assert.equal(tree.getAttribute("role"), "group");
      const buttons = tree.querySelectorAll("[role=button]");
      assert.ok(buttons.length > 0);
      assert.equal(buttons.filter((b) => b.getAttribute("tabindex") === "0").length, 1);
      const keys = buttons.map((b) => b.dataset.hold).filter(Boolean);
      assert.equal(new Set(keys).size, keys.length, "Expected unique cluster data-hold keys");
    }
    const firstCluster = trees[0].querySelector("rect.cluster");
    assert.ok(firstCluster);
    firstCluster.click();
    assert.equal(heldList.length, 1);
    const singleBuf = trees[0].querySelectorAll("[role=button]").find((b) => !b.classList.contains("cluster"));
    assert.ok(singleBuf);
    singleBuf.click();
    assert.equal(entered.length, 1);
    assert.equal(entered[0].part, "clock");
    assert.equal(typeof entered[0].cell, "number");
    for (const tree of trees) {
      for (const one of tree.querySelectorAll("[role=button]").filter((b) => !b.classList.contains("cluster"))) {
        entered.length = 0;
        one.click();
        assert.equal(typeof entered[0]?.cell, "number", one.getAttribute("aria-label"));
      }
    }
  });

  it("expands listGates with CSS.escape focus restoration and delegates schematic link clicks", () => {
    const picked = [];
    const details = makeNode("div");
    const info = makeNode("div");
    details.append(info);
    let at = { version: "rtl", part: "convolvers", block: "convolver-0", stage: "multiplier", lane: 0, value: "add multiplier 0" };
    const sidebar = createSidebar({
      details,
      info,
      diagrams: { rtl: makeStubDiagram([]), hls: makeStubDiagram([]) },
      ramBox: [0, 0, 10, 10],
      getState: () => ({ at, hint: null, held: null, picked: null }),
      chipOf: () => chips.rtl,
      hintedIn: () => null,
      boxTarget: () => at,
      actions: { go() {}, enter() {}, jump() {}, back() {}, hold() {}, pick: (p) => picked.push(p), showHint() {} },
    });
    sidebar.render("0 0");
    const toggle = info.querySelector(".gates button[aria-expanded]");
    assert.ok(toggle);
    const key = toggle.dataset.key;
    toggle.click();
    assert.equal(globalThis.document.activeElement?.dataset.key, key);
    const kindToggle = info.querySelector(".gates .kind button[aria-expanded]");
    if (kindToggle) {
      assert.ok(info.querySelector(".gates .kind"));
      const kindKey = kindToggle.dataset.key;
      kindToggle.click();
      assert.equal(globalThis.document.activeElement?.dataset.key, kindKey);
    }
    assert.ok(info.querySelector(".gates .inner"));

    at = { version: "rtl", part: "convolvers", block: "convolver-0", stage: "multiplier", lane: 0, value: "add multiplier 0", node: "column 3" };
    sidebar.render("0 0");
    const link = info.querySelector(".schematic .link");
    assert.ok(link);
    link.click();
    assert.deepEqual(picked, [link.dataset.pick]);
  });

  it("updates state readouts, [data-flop] highlights, and holds states on drawMachine() interactions", () => {
    const heldCalls = [];
    const rtlInfo = runSidebar(
      { version: "rtl", part: "control", block: "dram-reader" },
      { actions: { hold: (state) => heldCalls.push(state) } },
    );
    const readerNodes = rtlInfo.querySelectorAll(".states-copy .node");
    const activeNode = readerNodes.find((n) => n.dataset.state === "READ_MIDDLE_ROW");
    assert.ok(activeNode);
    activeNode.dispatch("pointerenter", { pointerType: "mouse" });
    const onText = rtlInfo.querySelector(".about > p.on")?.textContent;
    assert.ok(onText?.startsWith("READ_MIDDLE_ROW"), `Unexpected active readout: ${onText}`);
    assert.ok(rtlInfo.querySelectorAll("[data-flop].set").length > 0);
    assert.ok(rtlInfo.querySelectorAll("[data-flop].clear").length > 0);
    activeNode.dispatch("pointerleave", { pointerType: "mouse" });
    activeNode.click();
    assert.equal(heldCalls.length, 1);
    assert.equal(heldCalls[0].state, "READ_MIDDLE_ROW");

    const hlsInfo = runSidebar({ version: "hls", part: "control", block: "states" });
    const flNode = hlsInfo.querySelectorAll(".states-copy .node").find((n) => n.dataset.state === "st_fl");
    assert.ok(flNode);
    flNode.dispatch("pointerenter", { pointerType: "mouse" });
    assert.equal(hlsInfo.querySelectorAll("[data-flop].set").length, 0);
    assert.equal(hlsInfo.querySelectorAll("[data-flop].clear").length, 6);
  });

  it("makes .node.none states keyboard-focusable without role='button'", () => {
    const details = makeNode("div");
    const info = makeNode("div");
    details.append(info);
    const emptyStateMap = {
      ...chips.rtl.states,
      "control dram-reader": {
        ...chips.rtl.states["control dram-reader"],
        AWAIT_START: new Set(),
      },
    };
    const origStates = chips.rtl.states;
    chips.rtl.states = emptyStateMap;
    try {
      const result = runSidebar({ version: "rtl", part: "control", block: "dram-reader" });
      const noneNode = result.querySelectorAll(".states-copy .node").find((n) => n.dataset.state === "AWAIT_START");
      assert.ok(noneNode);
      assert.ok(noneNode.classList.contains("none"));
      assert.equal(noneNode.getAttribute("tabindex"), "0");
      assert.equal(noneNode.getAttribute("role"), null);
      assert.equal(noneNode.getAttribute("aria-label"), "AWAIT_START");
      noneNode.focus();
      assert.ok(result.querySelector(".about > p.on")?.textContent.startsWith("AWAIT_START"));
      assert.equal(result.querySelectorAll("[data-flop].set").length, 0);
      assert.equal(result.querySelectorAll("[data-flop].clear").length, 3);
      noneNode.dispatch("blur");
      assert.ok(!result.querySelector(".about > p.on")?.textContent.startsWith("AWAIT_START"));
    } finally {
      chips.rtl.states = origStates;
    }
  });

  it("formats describePick()/setReadout() for parts, devices, supplies, inputs, and formulas", () => {
    const details = makeNode("div");
    const info = makeNode("div");
    details.append(info);
    const sidebar = createSidebar({
      details,
      info,
      diagrams: { rtl: makeStubDiagram([]), hls: makeStubDiagram([]) },
      machines: realMachines,
      ramBox: [0, 0, 10, 10],
      getState: () => ({ at: { version: "rtl", part: "convolvers", block: "convolver-0" }, hint: null, held: null, picked: null }),
      chipOf: () => chips.rtl,
      hintedIn: () => null,
      boxTarget: () => ({}),
      actions: { go() {}, enter() {}, jump() {}, back() {}, hold() {}, pick() {}, showHint() {} },
    });
    const readout = makeNode("output");
    readout.className = "readout";
    details.append(readout);

    const ha = library.kinds.find((k) => k.name.startsWith("HA_"));
    const dff = library.kinds.find((k) => k.name.startsWith("DFFR_"));
    assert.ok(ha && dff);
    sidebar.setReadout(ha, "part 0");
    assert.ok(readout.textContent.length > 0);
    sidebar.setReadout(ha, "device 0");
    assert.match(readout.textContent, /transistor/);
    sidebar.setReadout(ha, "net VDD");
    assert.equal(readout.textContent, "VDD: power");
    sidebar.setReadout(ha, "net GND");
    assert.equal(readout.textContent, "GND: ground");
    sidebar.setReadout(ha, "net A");
    assert.match(readout.textContent, /input/);
    sidebar.setReadout(ha, "net S");
    assert.match(readout.textContent, /output.*¬/);
    sidebar.setReadout(dff, "net Q");
    assert.match(readout.textContent, /^Q: output/);
  });

  it("paginates listGates() with 'N more' and moves focus to gate 40", () => {
    const info = runSidebar({ version: "rtl", part: "clock" });
    const typeToggle = info.querySelectorAll(".gates button[aria-expanded]").find((b) => /buffers and inverters/.test(b.textContent));
    assert.ok(typeToggle);
    typeToggle.click();
    const kindToggle = info.querySelectorAll(".gates .kind button[aria-expanded]").find((b) => {
      const countText = b.parentNode.querySelector(".count")?.textContent?.replaceAll(",", "");
      return Number(countText) > 40;
    });
    assert.ok(kindToggle, "Expected a gate kind with >40 cells");
    kindToggle.click();
    const moreBtn = info.querySelectorAll(".gates .inner button").find((b) => /more$/.test(b.textContent));
    assert.ok(moreBtn, "Expected 'N more' button");
    assert.equal(info.querySelectorAll(".gates .inner button[data-key]").length, 40);
    moreBtn.click();
    assert.ok(info.querySelectorAll(".gates .inner button[data-key]").length > 40);
    assert.equal(globalThis.document.activeElement?.dataset.key, "gate 40");
  });

  it("navigates grid squares and <g> stage boxes with moveWithArrows() arrow keys", () => {
    const info = runSidebar({ version: "rtl", part: "image rows", block: "load-buffer" });
    const first = info.querySelector('.grid .value[tabindex="0"]');
    assert.ok(first);
    first.focus();
    first.dispatch("keydown", { key: "ArrowRight" });
    const afterRight = globalThis.document.activeElement;
    assert.notEqual(afterRight, first);
    assert.equal(afterRight.getAttribute("tabindex"), "0");
    assert.equal(first.getAttribute("tabindex"), "-1");
    afterRight.dispatch("keydown", { key: "ArrowLeft" });
    assert.equal(globalThis.document.activeElement, first);
    first.dispatch("keydown", { key: "ArrowDown" });
    const afterDown = globalThis.document.activeElement;
    assert.notEqual(afterDown, first);
    afterDown.dispatch("keydown", { key: "ArrowUp" });
    assert.equal(globalThis.document.activeElement, first);

    const makeBox = (x, y, w, h) => {
      const g = makeNode("g");
      g.className = "part";
      const rect = makeNode("rect");
      rect.setAttribute("x", x);
      rect.setAttribute("y", y);
      rect.setAttribute("width", w);
      rect.setAttribute("height", h);
      g.append(rect);
      return g;
    };
    const boxes = [makeBox(10, 10, 40, 20), makeBox(60, 10, 40, 20), makeBox(10, 40, 40, 20)];
    moveWithArrows(boxes);
    assert.deepEqual(boxes.map((b) => b.getAttribute("tabindex")), ["0", "-1", "-1"]);
    boxes[0].focus();
    boxes[0].dispatch("keydown", { key: "ArrowRight" });
    assert.equal(globalThis.document.activeElement, boxes[1]);
    boxes[0].focus();
    boxes[0].dispatch("keydown", { key: "ArrowDown" });
    assert.equal(globalThis.document.activeElement, boxes[2]);
    assert.doesNotThrow(() => moveWithArrows([]));
  });
});
