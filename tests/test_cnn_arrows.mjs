// Compares every arrow in the diagrams beside the CNN accelerator's layouts with the netlist. There has to
// be a path from the cells of one box to the ones of the other that doesn't go through any other box.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { adderPlan } from "../src/projects/cnn-accelerator/cnn-adder-plans.js";
import { adderKey, FULL, isAdder, keyOf } from "../src/projects/cnn-accelerator/cnn-adders.js";
import { diagramOf } from "../src/projects/cnn-accelerator/cnn-diagrams.js";
import { driverOf, isClock, kindOf, loadAdders, loadChip, loadLibrary, loadStates, pinsOf, sinksOf } from "../src/projects/cnn-accelerator/cnn-gates.js";
import { cellOf, childrenOf, initChip, isSharedScope, membersOf } from "../src/projects/cnn-accelerator/cnn-layout-model.js";
import { BLOCKS } from "../src/projects/cnn-accelerator/cnn-layout-text.js";

const FIGURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/projects/cnn-accelerator/_figures");
const FILES = { "cnn-cells": "cells.json", "cnn-adders": "adders.json", "cnn-states": "states.json", "cnn-rtl": "rtl/gates.bin", "cnn-hls": "hls/gates.bin" };
globalThis.fetch = async (url) => new Response(fs.readFileSync(path.join(FIGURES, FILES[url.split("/").at(-1).split(".")[0]])));

const RAM = "image RAM";

// Arrows that do go through something else in their diagram. Those still need a path, which is through
// the cells of via() if there is one, since paths stop at registers.
const EXCEPTIONS = {
  rtl: [
    // The result of a leaky ReLU goes into a register that is in its convolver.
    { arrow: /: R\d -> pooling unit \d$/, via: (label) => ({ part: "convolvers", block: `convolver-${label.match(/: R(\d)/)[1] - 1}`, stage: "result" }) },
    // It has "ReLU and pool" beside it.
    { arrow: /^control: convolvers -> output$/, via: () => ({ part: "ReLU and pool" }) },
  ],
  hls: [
    // Some of the gates for this signal also go to the band, so they are in that.
    { arrow: /: band loads -> first row$/ },
    // Some copies are in registers of the adder after the same multiplier, with the gates before them.
    { arrow: /: current kernel -> kernel copy$/ },
  ],
};
// Diagrams with arrows to or from words, or that show the pins of one full adder
const LOOSE = {
  rtl: [/^control$/, /^control\/output-pins/, /^ReLU and pool\/pool-\d/, /\/add \d adder$/, /\/add multiplier \d$/],
  hls: [/^control\/(output-pins|ports-and-ram)/, /^(image rows|kernels|output)$/, /^ReLU and pool\/average\/csa$/],
};
const chips = {};
before(async () => {
  const [library, states, adders] = await Promise.all([loadLibrary(), loadStates(), loadAdders()]);
  for (const version of ["rtl", "hls"]) {
    chips[version] = await loadChip(version);
    initChip(chips[version], library, states[version], adders[version]);
  }
});

// Everything that can be selected and has a diagram: [target, plan]
function* plansOf(version) {
  const chip = chips[version];
  const seen = new Set();
  const left = [{ version }];
  for (const [part, blocks] of Object.entries(BLOCKS[version])) for (const block of Object.keys(blocks)) left.push({ version, part, block });
  while (left.length) {
    const target = left.pop();
    const key = JSON.stringify(target);
    if (seen.has(key) || target.part === RAM || target.part === "clock" || target.node !== undefined || target.cell !== undefined) continue;
    seen.add(key);
    left.push(...childrenOf(chip, target).map((child) => child.target));
    if (isSharedScope(chip, target)) continue;
    const plan = isAdder(target) ? adderPlan(chip, target) : diagramOf(target);
    if (plan) yield [target, plan];
  }
}

// The cells of a box, "RAM", or undefined if it doesn't stand for any
function cellsOf(chip, at, { to, signal, hold, ports, label }) {
  if (hold) return hold.cells;
  if (signal) return [cellOf(chip, signal)];
  if (ports) return membersOf(chip, at).filter((cell) => pinsOf(chip, cell).some(({ net, output }) => output && chip.port[net] >= 0 && ports.test(chip.ports[chip.port[net]])));
  if (label === "FA") return chip.adders.get(adderKey(at)).filter(([, one]) => one.role === FULL && keyOf(at, one) === at.value).map(([cell]) => cell);
  if (!to) return undefined;
  // As drawPlan() in cnn-layout-sidebar.js has it
  const isInside = (to.value !== undefined || to.node !== undefined) && to.part === undefined;
  const target = { version: at.version, part: at.part, ...(isInside && { block: at.block, stage: at.stage, lane: at.lane }), ...to };
  return target.part === RAM ? RAM : membersOf(chip, target);
}

// The nets that a cell drives
const driven = new Map();
function outputsOf(chip, cell) {
  if (!driven.has(chip)) driven.set(chip, []);
  driven.get(chip)[cell] ??= pinsOf(chip, cell).filter(({ output }) => output).map(({ net }) => net);
  return driven.get(chip)[cell];
}

// What some cells reach through gates that aren't in other boxes, up to registers
function reach(chip, cells, blocked = new Set()) {
  const found = new Set();
  const nets = cells === RAM
    ? [...chip.ram].filter((net) => driverOf(chip, net) < 0)
    : cells.flatMap((cell) => outputsOf(chip, cell));
  while (nets.length) {
    const net = nets.pop();
    if (chip.ram.has(net) && driverOf(chip, net) >= 0) found.add(RAM);
    for (const { cell, pin } of sinksOf(chip, net)) {
      if (isClock(pin) || found.has(cell)) continue;
      found.add(cell);
      if (!kindOf(chip, cell).register && !blocked.has(cell)) nets.push(...outputsOf(chip, cell));
    }
  }
  return found;
}

// The points of each line in a path, which only go across and down, or at an angle in a full adder
function linesOf(d) {
  const lines = [];
  let [x, y] = [0, 0];
  for (const [, command, a, b] of d.matchAll(/([MHVL])(-?[\d.]+)(?: (-?[\d.]+))?/g)) {
    if (command === "H") x = Number(a);
    else if (command === "V") y = Number(a);
    else [x, y] = [Number(a), Number(b)];
    if (command === "M") lines.push([]);
    lines.at(-1).push([x, y]);
  }
  return lines;
}
const isNear = ([x, y], { x: left, y: top, w, h }, by) => x >= left - by && x <= left + w + by && y >= top - by && y <= top + h + by;
const isOn = ([x, y], line) => line.slice(1).some(([x2, y2], i) => {
  const [x1, y1] = line[i];
  return x >= Math.min(x1, x2) - 1 && x <= Math.max(x1, x2) + 1 && y >= Math.min(y1, y2) - 1 && y <= Math.max(y1, y2) + 1;
});

// The arrows of a plan, as [index of the box it is from, index of the box it goes to], after following wires.
// The ones that aren't between two boxes are loose.
function arrowsOf(plan, boxes) {
  const pathOf = (one) => (Array.isArray(one) ? one : [one, ""]);
  const lines = [
    ...(plan.wires ?? []).map(pathOf).filter(([, kind]) => !kind?.includes("ghost")).flatMap(([d]) => linesOf(d).map((points) => ({ points }))),
    ...plan.arrows.flatMap((one) => linesOf(pathOf(one)[0]).map((points) => ({ points, isArrow: true }))),
  ];
  const groups = [];
  const touches = (a, b) => [a.points[0], a.points.at(-1)].some((point) => isOn(point, b.points)) || [b.points[0], b.points.at(-1)].some((point) => isOn(point, a.points));
  for (const line of lines) {
    const near = groups.filter((group) => group.some((other) => touches(line, other)));
    for (const group of near) groups.splice(groups.indexOf(group), 1);
    groups.push([...near.flat(), line]);
  }
  const [arrows, loose] = [new Map(), []];
  for (const group of groups) {
    const from = new Set();
    const to = new Set();
    for (const { points, isArrow } of group) {
      boxes.forEach((box, i) => {
        if (isNear(points[0], box, 0.5)) from.add(i);
        if (isArrow && isNear(points.at(-1), box, 3)) to.add(i);
      });
    }
    if (!from.size || !to.size) loose.push(group.map(({ points }) => points.join(" ")).join("; "));
    for (const a of from) for (const b of to) if (a !== b) arrows.set(`${a} ${b}`, [a, b]);
  }
  return { arrows: [...arrows.values()], loose };
}

function check(version, plans) {
  const chip = chips[version];
  const [wrong, loose, done, used] = [new Set(), new Set(), new Set(), new Set()];
  let count = 0;
  const hits = (found, cells) => (cells === RAM ? found.has(RAM) : cells.some((cell) => found.has(cell)));
  for (const [target, plan] of plans) {
    const where = ["part", "block", "stage", "lane", "value"].map((level) => target[level]).filter((one) => one !== undefined).join("/");
    const drawn = JSON.stringify([where.replace(/\d+/g, ""), plan]);
    if (done.has(drawn)) continue;
    done.add(drawn);
    const boxes = plan.boxes.map((box) => ({ ...box, ...(box.label === "FA" && plan.frames[0]) }));
    const cells = boxes.map((box) => cellsOf(chip, target, box));
    boxes.forEach((box, i) => assert.ok(cells[i] === undefined || cells[i].length, `${where}: nothing is in ${box.label}`));
    const { arrows, loose: ends } = arrowsOf(plan, boxes);
    if (ends.length) loose.add(where);
    for (const [from, list] of Map.groupBy(arrows, ([a]) => a)) {
      if (!cells[from]) continue;
      const own = new Set(cells[from] === RAM ? [] : cells[from]);
      const others = new Set(cells.filter((some, i) => some && some !== RAM && i !== from).flat().filter((cell) => !own.has(cell)));
      const found = reach(chip, cells[from], others);
      for (const [, to] of list) {
        if (!cells[to]) continue;
        count += 1;
        if (hits(found, cells[to])) continue;
        const label = `${where}: ${boxes[from].label} -> ${boxes[to].label}`;
        const exception = EXCEPTIONS[version].find(({ arrow }) => arrow.test(label));
        const via = exception?.via && membersOf(chip, { version, ...exception.via(label) });
        const isThere = exception && (via ? hits(reach(chip, cells[from]), via) && hits(reach(chip, via), cells[to]) : hits(reach(chip, cells[from]), cells[to]));
        if (isThere) used.add(exception);
        else wrong.add(label);
      }
    }
  }
  return { wrong: [...wrong], loose: [...loose], used, count };
}

describe("arrows in the diagrams", () => {
  for (const [version, least] of [["rtl", 1000], ["hls", 3000]]) {
    it(`follow the ${version.toUpperCase()} netlist`, () => {
      const { wrong, loose, used, count } = check(version, plansOf(version));
      assert.deepEqual(wrong, []);
      assert.ok(count > least, `Only found ${count} arrows`);
      assert.deepEqual(loose.filter((where) => !LOOSE[version].some((pattern) => pattern.test(where))), [], "Arrows that don't end at a box");
      assert.deepEqual(EXCEPTIONS[version].filter((one) => !used.has(one)).map(({ arrow }) => arrow), [], "Exceptions that aren't needed");
    });
  }

  it("are wrong if they go to the wrong box", () => {
    const target = { version: "hls", part: "control", block: "ports-and-ram" };
    const plan = diagramOf(target);
    const swap = { "RAM access": "band loads", "band loads": "RAM access" };
    const boxes = plan.boxes.map((box) => (swap[box.label] ? { ...box, to: { value: swap[box.label] } } : box));
    assert.deepEqual(check("hls", [[target, { ...plan, boxes }]]).wrong, [
      "control/ports-and-ram: RAM access -> image RAM",
      "control/ports-and-ram: band loads -> first row",
      "control/ports-and-ram: band loads -> band",
    ]);
  });
});
