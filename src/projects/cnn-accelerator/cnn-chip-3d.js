// The placed and routed RTL version in 3D. This turns it into layers and boxes for stack3d, which
// draws them and doesn't know anything about chips.
import { el, svg } from "/js/dom.js";
import { bindPanZoom, createViewerDialog, ZOOM_STEP } from "/js/viewer.js";
import { COLORS } from "./cnn-colors.js";
import { groupOf, HEIGHT, loadChip, loadLibrary, SITE, WIDTHS, wireBox } from "./cnn-gates.js";
import { rulersOf } from "./cnn-rulers.js";

// The bottom and top of each metal in µm, from the parasitic extraction rules of the NanGate library's
// process (calibrexRC.rul). Vias fill the space between them.
const METALS = [
  [0.37, 0.5], [0.62, 0.76], [0.88, 1.02], [1.14, 1.42], [1.71, 1.99],
  [2.28, 2.56], [2.85, 3.65], [4.47, 5.27], [6.09, 8.09], [10.09, 12.09],
];
// That file has 0.2 of oxide between the silicon and poly that isn't on a transistor, which is how deep the
// trenches around the transistors are. The silicon between them comes up to the same height, SURFACE.
const [SURFACE, POLY] = [0.2, 0.285];
// These aren't in the layout. The junctions and spacers are what the 2007 ITRS has for a half-pitch of 45 nm.
const JUNCTION = 0.02; // depth of the sources and drains
const SPACER = 20; // width in nm
const DIP = 0.003; // of the trench oxide, which is assumed and keeps it from flickering with the silicon
const SHOULDER = 0.015; // from the top of the poly down to the spacers, assumed
const WELL = 0.812; // from the side of a cell with the PMOS, in the GDS files
// The color that each material reflects in daylight, from its measured optical constants
// (refractiveindex.info). All of them are inside glass, where they reflect less than in air.
const LOOKS = {
  SILICON: "#7d8290", // also doped
  SILICIDE: "#878787", // from CoSi2 in red light, since there isn't more to go by, so it is gray
  TUNGSTEN: "#a7a39c",
  COPPER: "#f4c2ae",
  NITRIDE: "#616775", // on silicon, since it is clear
  GLASS: "#343535", // in air
};
const { SILICON, SILICIDE, TUNGSTEN, COPPER, NITRIDE, GLASS } = LOOKS;
const MATERIALS = {
  silicon: SILICON, "nmos-well": SILICON, "pmos-well": SILICON, channel: SILICON, base: SILICON,
  nmos: SILICIDE, pmos: SILICIDE, poly: SILICIDE, spacer: NITRIDE, plug: TUNGSTEN, contact: TUNGSTEN, glass: GLASS,
};
const SHINE = 12; // like brushed metal
const [P_WELL, N_WELL] = ["#15181d", "#33291f"];
const [P_SIDE, N_SIDE] = ["#46525f", "#7a5f45"]; // of the wells between trenches, lighter to stand out
const GAP = 0.05; // between the colors of cells
// Squares of dummy metal, as [size, gap between them, least distance from wires] in µm. The layout and the
// design rules don't have any, so these are typical proportions for the widths on Metal 2 and up.
const DUMMIES = [
  [0.5, 0.2, 0.14], [0.5, 0.2, 0.14], [0.8, 0.4, 0.28], [0.8, 0.4, 0.28], [0.8, 0.4, 0.28],
  [1.6, 0.8, 0.8], [1.6, 0.8, 0.8], [3.2, 1.6, 1.6], [3.2, 1.6, 1.6],
];
// The same for silicon and gates, as [left, top, right, bottom] in four sites of a gap
const FILL_ACTIVE = [[0.07, 0.17, 0.35, 0.6], [0.07, 0.9, 0.35, 1.23]];
const FILL_POLY = [[0.45, 0.2, 0.5, 1.2], [0.62, 0.2, 0.67, 1.2]];
const GLASS_TOP = 14.09; // of the glass over the wires, from the same file as the metals
const BASE = -100; // the bottom of the silicon with the actual materials, which is about as thin as chips are ground down to
const NEAREST = 1.5; // that the view gets to the ground
const VIEW = [-0.5, 0.75]; // which way it faces and how far down it looks at first, in radians
const VIEWS = { fit: VIEW, top: [0, Math.PI / 2], side: [-0.5, 0.14] };
const [LEAST, MOST] = [1, 20]; // times the actual height
const START = 3;

const rgb = (color) => Number.parseInt(color.slice(1), 16);
const darker = (color) => `#${[1, 3, 5].map((i) => Math.round(Number.parseInt(color.slice(i, i + 2), 16) * 0.45).toString(16).padStart(2, "0")).join("")}`;
const bgr = (color) => {
  const n = rgb(color);
  return ((n & 255) << 16) | (n & 0xff00) | (n >> 16);
};

// Move every side of a polygon with square corners outward.
export function grow(points, by) {
  const at = (i) => points.at(i % points.length);
  let area = 0;
  for (let i = 0; i < points.length; i += 2) area += at(i) * at(i + 3) - at(i + 2) * at(i + 1);
  const out = by * Math.sign(area);
  return points.map((n, i) => {
    // x moves with the vertical side at this corner, and y with the horizontal one.
    const [across, sign] = i % 2 ? [i - 1, -out] : [i + 1, out];
    return n + sign * Math.sign(at(across + 2) - at(across) || at(across) - at(across - 2));
  });
}

// What fills the gaps in the rows of cells, as { kind, x, y, turn }. The layout is from before that step,
// so this puts in the widest ones that fit, from left to right.
export function fillGaps(chip, fillers) {
  const placed = [];
  const [left, , across] = chip.rails[0];
  const sites = fillers.map(({ width }) => Math.round(width / SITE));
  const largest = sites.map((_, kind) => kind).sort((a, b) => sites[b] - sites[a]);
  chip.rows.slice(0, -1).forEach((from, row) => {
    const cells = Array.from({ length: chip.rows[row + 1] - from }, (_, i) => from + i).sort((a, b) => chip.x[a] - chip.x[b]);
    const y = chip.origin[1] + row * HEIGHT;
    const fill = (start, end) => {
      let at = Math.round((start - left) / SITE);
      let room = Math.round((end - left) / SITE) - at;
      for (const kind of largest) {
        for (; room >= sites[kind]; room -= sites[kind]) {
          placed.push({ kind, x: left + at * SITE, y, turn: chip.turn[from] & 1 });
          at += sites[kind];
        }
      }
    };
    let x = left;
    for (const cell of cells) {
      fill(x, chip.x[cell]);
      x = chip.x[cell] + chip.kinds[chip.kind[cell]].width;
    }
    fill(x, left + across);
  });
  return placed;
}

// Metal that isn't connected to anything, which goes in the empty parts of each layer so that they get polished
// evenly. This puts it on the dummy layers of a scene, as a grid of squares without the ones near wires.
export function addDummies({ width, height, layers }) {
  DUMMIES.forEach(([size, gap, away], i) => {
    const step = size + gap;
    const [columns, rows] = [width, height].map((n) => Math.floor((n - gap) / step));
    const isNear = new Uint8Array(columns * rows);
    for (const name of ["metal", "pads", "power"]) {
      const { boxes } = layers.find((layer) => layer.name === `${name}${i + 2}`);
      for (let at = 0; at < boxes.length; at += 4) {
        const [x, y, w, h] = [boxes[at], boxes[at + 1], boxes[at + 2], boxes[at + 3]];
        const first = (start) => Math.max(Math.floor((start - away - step) / step) + 1, 0);
        const last = (end, count) => Math.min(Math.ceil((end + away - gap) / step), count);
        const [from, to] = [first(x), last(x + w, columns)];
        for (let row = first(y); row < last(y + h, rows); row += 1) isNear.fill(1, row * columns + from, row * columns + Math.max(from, to));
      }
    }
    const { boxes } = layers.find((layer) => layer.name === `dummy${i + 2}`);
    isNear.forEach((near, at) => {
      if (!near) boxes.push(gap + (at % columns) * step, gap + Math.floor(at / columns) * step, size, size);
    });
  });
}

// Everything in the chip, as layers with { name, group, bottom, top, color, material, boxes, colors, detail }, and
// cells with the layer of each of their shapes, and then the ones in the gaps between them. Boxes are flat lists of x, y, width, and height. A layer with
// more than one group only shows when all of them do. One with `only` is just for the actual materials
// (true) or the colors (false).
export function sceneOf(chip, { kinds, fillers, vias }) {
  const layers = [];
  const layer = (name, group, [bottom, top], color, rest) => {
    layers.push({ name, group, bottom, top, color, material: MATERIALS[name] ?? COPPER, boxes: [], colors: [], detail: 0, ...rest });
    return layers.at(-1);
  };
  const { layers: colors, parts } = COLORS;
  const [width, height] = chip.size;
  const everywhere = [0, 0, width, height];

  layer("base", null, [BASE, -1], P_WELL, { only: true }).boxes.push(...everywhere);
  // Each row has an N-well under its PMOS, and the rest is P-type.
  const silicon = layer("silicon", null, [-1, 0], P_WELL);
  const fillSilicon = (x, y, w, h, color = P_WELL) => { silicon.boxes.push(x, y, w, h); silicon.colors.push(bgr(color)); };
  const [left, first] = chip.origin;
  const [, , across] = chip.rails[0];
  const rows = chip.rows.slice(0, -1);
  const last = first + rows.length * HEIGHT;
  rows.forEach((cell, i) => {
    const y = first + i * HEIGHT;
    const isFlipped = chip.turn[cell] & 1;
    fillSilicon(left, isFlipped ? y + HEIGHT - WELL : y, across, WELL, N_WELL);
    fillSilicon(left, isFlipped ? y : y + WELL, across, HEIGHT - WELL);
  });
  fillSilicon(0, 0, width, first);
  fillSilicon(0, last, width, height - last);
  fillSilicon(0, first, left, last - first);
  fillSilicon(left + across, first, width - left - across, last - first);

  // The trench oxide is one piece with the silicon of the transistors in it. Its top has the colors of the cells.
  const junction = SURFACE - JUNCTION;
  layer("oxide", "oxide", [0, junction], P_WELL, { only: false }).boxes.push(...everywhere);
  layer("nmos-well", "cells", [0, junction], P_SIDE);
  layer("pmos-well", "cells", [0, junction], N_SIDE);
  const floor = layer("cells", ["cells", "oxide"], [junction, SURFACE - DIP], "#ffffff", { only: false });
  for (let i = 0; i < chip.count; i += 1) {
    floor.boxes.push(chip.x[i] + GAP / 2, chip.y[i] + GAP / 2, chip.kinds[chip.kind[i]].width - GAP, HEIGHT - GAP);
    floor.colors.push(bgr(parts[groupOf(chip, i).part]));
  }
  layer("nmos", "cells", [junction, SURFACE], colors.nmos);
  layer("pmos", "cells", [junction, SURFACE], colors.pmos);
  layer("channel", "cells", [junction, SURFACE], "#f0c94a"); // the oxide between this and the gate is too thin to see
  layer("poly", "cells", [SURFACE, POLY], colors.poly);
  layer("spacer", "cells", [SURFACE, POLY - SHOULDER], "#9a6a62"); // around the poly, which hides its middle
  // The contacts are in two pieces, since the ones on poly start higher.
  layer("plug", "cells", [SURFACE, POLY], "#f4efe2", { isRound: true });
  layer("contact", "cells", [POLY, METALS[0][0]], "#f4efe2", { isRound: true });
  // Silicon and gates that aren't connected to anything, for the same reason as the dummy metal
  const spare = ["cells", "dummy"];
  layer("fill-well", spare, [0, junction], P_SIDE, { material: SILICON });
  layer("fill-active", spare, [junction, SURFACE], darker(colors.nmos), { material: SILICIDE });
  layer("fill-poly", spare, [SURFACE, POLY], darker(colors.poly), { material: SILICIDE });
  layer("fill-spacer", spare, [SURFACE, POLY - SHOULDER], darker("#9a6a62"), { material: NITRIDE });

  const groupAt = (metal) => `metal${Math.min(metal, 4)}`;
  // The lowest vias are left out from far away. There are few enough above them to always draw, so that
  // the pins on the edges don't look like they float.
  // The wide power wires are on Metal 9 and 10, and stacks of vias go from them down to the rails. These
  // are always drawn too, so that what is between the vias doesn't look like it floats.
  const [wires, pads, holes, power, cuts] = [[], [], [], [], []];
  METALS.forEach((span, i) => {
    const metal = i + 1;
    const group = groupAt(metal);
    wires[metal] = layer(`metal${metal}`, group, span, colors[group]);
    pads[metal] = layer(`pads${metal}`, group, span, colors[group], { detail: metal < 4 ? 0.14 : 0 });
    if (!i) return; // the rails are the only power on Metal 1
    const between = [METALS[i - 1][1], span[0]];
    holes[i] = layer(`via${i}`, group, between, colors[group], { detail: i < 4 ? 0.07 : 0, isRound: i < 7 });
    power[metal] = layer(`power${metal}`, "power", span, colors.power);
    cuts[i] = layer(`cuts${i}`, "power", between, colors.power, { isRound: i < 7 });
    layer(`dummy${metal}`, [group, "dummy"], span, darker(colors[group])); // empty until addDummies
  });

  for (const [x, y, long, wide] of chip.rails) wires[1].boxes.push(x, y - wide / 2, long, wide);
  chip.wire.code.forEach((_, i) => {
    const [metal, ...box] = wireBox(chip, i);
    wires[metal].boxes.push(...box);
  });
  for (const [metal, ...box] of chip.patches) wires[metal].boxes.push(...box);
  // The pins are squares that go in from the edges. The ones of unused inputs and outputs would float.
  for (const { x, y, net, metal } of chip.places) {
    if (net < 0) continue;
    const wide = WIDTHS[metal - 1];
    const inside = (n, size) => Math.min(Math.max(n - wide / 2, 0), size - wide);
    wires[metal].boxes.push(inside(x, width), inside(y, height), wide, wide);
  }
  const shapesOf = (via, metals, between) => Object.entries(via).flatMap(([name, boxes]) => {
    const [, kind, number] = name.match(/(\D+)(\d+)/);
    return boxes.map((box) => [(kind === "via" ? between : metals)[number], ...box.map((n) => n / 1000)]);
  });
  const place = (shapes, a, b) => {
    for (const [on, x, y, w, h] of shapes) on.boxes.push(a + x, b + y, w, h);
  };
  const shapes = vias.map((via) => shapesOf(via, pads, holes));
  chip.via.code.forEach((code, i) => place(shapes[code], chip.via.x[i], chip.via.y[i]));
  const { bars, vias: tops, stacks } = chip.power;
  for (const bar of bars) power[bar[2] > bar[3] ? 9 : 10].boxes.push(...bar);
  const stackShapes = stacks.kinds.map((kind) => shapesOf(kind, power, cuts));
  tops.forEach(([x, y, w, h], i) => place(stackShapes[stacks.at[i]], x + w / 2, y + h / 2));

  // Around all of the wires. It is only there with the actual materials, from far enough away.
  layer("glass", null, [0, GLASS_TOP], "#000000", { isClear: true, only: true }).boxes.push(...everywhere);

  const number = Object.fromEntries(layers.map(({ name }, i) => [name, i]));
  const cells = kinds.map((kind) => {
    const [active, poly, contact, metal1] = kind.shapes;
    const typeAt = (y) => (y > HEIGHT * 500 ? "nmos" : "pmos");
    const middle = (points) => (Math.min(...points.filter((_, i) => i % 2)) + Math.max(...points.filter((_, i) => i % 2))) / 2;
    const corners = ([x1, y1, x2, y2]) => [x1, y1, x2, y1, x2, y2, x1, y2];
    const ends = kind.diffusion.flatMap(([, boxes]) => boxes);
    const isOnEnd = ([x1, y1, , , x2, y2]) => {
      const [x, y] = [(x1 + x2) / 2, (y1 + y2) / 2];
      return ends.some(([a, b, c, d]) => x >= a && x <= c && y >= b && y <= d);
    };
    return {
      width: kind.width,
      polygons: [
        ...active.map((points) => [`${typeAt(middle(points))}-well`, points]),
        ...ends.map((box) => [typeAt(box[1]), corners(box)]),
        ...kind.transistors.map(([, , box]) => ["channel", corners(box)]),
        ...poly.flatMap((points) => [["poly", points], ["spacer", grow(points, SPACER)]]),
        ...contact.filter(isOnEnd).map((points) => ["plug", points]),
        ...contact.map((points) => ["contact", points]),
        ...metal1.map((points) => ["metal1", points]),
      ].map(([name, points]) => [number[name], points.map((n) => n / 1000)]),
    };
  });
  const between = fillers.map(({ width: wide, diffusion, contacts }) => ({
    width: wide,
    polygons: [
      // The silicon is doped the same way as the well that it connects to, which is the other way around from transistors.
      ...diffusion.flatMap((points) => (points[1] < HEIGHT * 500 ? [["pmos-well", points], ["nmos", points]] : [["nmos-well", points], ["pmos", points]])),
      ...contacts.flatMap((points) => [["plug", points], ["contact", points]]),
    ].map(([name, points]) => [number[name], points.map((n) => n / 1000)]),
  }));
  // Wide gaps also have silicon and gates in every four sites.
  for (const { width: wide, polygons } of between) {
    for (let x = 0; x + 4 * SITE < wide + 1e-6; x += 4 * SITE) {
      const add = (name, [a, b, c, d]) => polygons.push([number[name], [x + a, b, x + c, b, x + c, d, x + a, d]]);
      const edge = SPACER / 1000;
      for (const box of FILL_ACTIVE) for (const name of ["fill-well", "fill-active"]) add(name, box);
      for (const [a, b, c, d] of FILL_POLY) {
        add("fill-poly", [a, b, c, d]);
        add("fill-spacer", [a - edge, b - edge, c + edge, d + edge]);
      }
    }
  }
  return { width, height, layers, cells: [...cells, ...between], gaps: fillGaps(chip, fillers) };
}

function addBoxes(viewer, { boxes, colors, detail }, i) {
  if (boxes.length) viewer.add_boxes(i, new Float32Array(boxes), new Uint32Array(colors), detail);
}

function fill(viewer, scene, chip) {
  for (const { bottom, top, color } of scene.layers) viewer.add_layer(bottom, top, rgb(color));
  scene.layers.forEach((layer, i) => {
    if (layer.isClear) viewer.clear_layer(i);
    if (layer.isRound) viewer.round_layer(i);
    addBoxes(viewer, layer, i);
  });
  scene.cells.forEach(({ width, polygons }, i) => {
    viewer.add_kind(width, HEIGHT);
    for (const [layer, points] of polygons) viewer.add_polygon(i, layer, new Float32Array(points));
  });
  const { gaps } = scene;
  const all = (type, list, key) => type.from([...list, ...gaps.map((gap) => gap[key])]);
  const kinds = [...chip.kind, ...gaps.map(({ kind }) => chip.kinds.length + kind)];
  viewer.place_kinds(new Uint16Array(kinds), all(Float32Array, chip.x, "x"), all(Float32Array, chip.y, "y"), all(Uint8Array, chip.turn, "turn"), 0.08);
}

const pause = () => new Promise((resolve) => { setTimeout(resolve); });

async function start(host, attempt) {
  const [{ default: init, Viewer }, library, chip] = await Promise.all([import(`/js/stack3d.js${attempt ? `?try=${attempt}` : ""}`), loadLibrary(), loadChip("rtl")]);
  await init();
  // These take a while on slow devices, so let the page respond in between.
  await pause();
  const scene = sceneOf(chip, library);
  await pause();

  const root = host.querySelector(".chip");
  const bar = host.querySelector(".viewer-bar");
  const [realistic, rulers, expand, fit] = ["realistic", "rulers", "expand", "fit"].map((name) => bar.querySelector(`[data-action="${name}"]`));
  const slider = bar.querySelector("input");
  const canvas = el("canvas", {});
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", root.querySelector("img").alt);
  const overlay = svg("svg", { "aria-hidden": "true" });
  const toggles = [...bar.querySelectorAll("[data-group]")];
  const viewBtns = [...bar.querySelectorAll("[data-view]")];
  const hidden = new Set(toggles.filter((toggle) => toggle.getAttribute("aria-pressed") === "false").map((toggle) => toggle.dataset.group));
  let hasDummies = false;
  let viewer = null;
  let lost = null; // the viewer from before the browser took its context away
  let frame = 0;
  let moveFrame = 0;
  let timer = 0;

  const height = () => LEAST * (MOST / LEAST) ** Number(slider.value);
  const stop = () => { cancelAnimationFrame(moveFrame); moveFrame = 0; };
  const draw = () => { if (!frame) frame = requestAnimationFrame(paint); };
  function paint() {
    frame = 0;
    if (!viewer) return;
    const isUnfinished = viewer.draw();
    const level = viewer.level();
    const [minLevel, maxLevel] = viewer.level_bounds();
    percent.textContent = `${Math.round(level * 100)}%`;
    zoomOut.disabled = level <= minLevel * 1.01;
    zoomIn.disabled = level >= maxLevel * 0.99;
    drawRulers();
    if (isUnfinished) draw();
    clearTimeout(timer);
    timer = setTimeout(prepare, 50);
  }
  function drawRulers() {
    if (rulers.getAttribute("aria-pressed") !== "true") {
      overlay.replaceChildren();
      return;
    }
    const [across, down] = [root.clientWidth, root.clientHeight];
    const lines = rulersOf({
      width: scene.width,
      depth: scene.height,
      height: METALS.at(-1)[1],
      top: METALS.at(-1)[1] * height(),
      floor: (isRealistic() ? BASE : -1) * height(),
      matrix: viewer.matrix(),
      eye: viewer.eye(),
      view: [across, down],
    });
    const path = ([a, b, c, d]) => `M${a.toFixed(1)} ${b.toFixed(1)}L${c.toFixed(1)} ${d.toFixed(1)}`;
    overlay.setAttribute("viewBox", `0 0 ${across} ${down}`);
    overlay.replaceChildren(...lines.flatMap(({ line, marks, text, place: [x, y] }) => [
      svg("path", { d: [line, ...marks].map(path).join("") }),
      svg("text", { x: x.toFixed(1), y: y.toFixed(1) }, text),
    ]));
  }
  // Once it stops moving for a moment, get what is around the view ready.
  function prepare() {
    if (viewer?.prepare()) timer = setTimeout(prepare);
  }
  // Change the view, if there is one, and draw it.
  const change = (action) => (...values) => {
    stop();
    if (viewer) action(...values);
    draw();
  };
  function animateTo(goal, onDone) {
    stop();
    if (!viewer) return;
    const from = viewer.view();
    const dyaw = Math.atan2(Math.sin(goal[3] - from[3]), Math.cos(goal[3] - from[3]));
    const target = [...goal.slice(0, 3), from[3] + dyaw, goal[4], goal[5]];
    const ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 280;
    const start = performance.now();
    const step = (now) => {
      if (!viewer) { moveFrame = 0; return; }
      const t = ms ? Math.min(1, Math.max(0, now - start) / ms) : 1;
      const e = 1 - (1 - t) ** 3;
      if (t < 1) {
        viewer.set_view(...from.map((v, i) => v + (target[i] - v) * e));
        moveFrame = requestAnimationFrame(step);
      } else {
        moveFrame = 0;
        if (onDone) onDone();
        else viewer.set_view(...target);
      }
      draw();
    };
    step(start);
  }
  const stretch = change(() => {
    bar.querySelector("output").textContent = `${height().toFixed(height() < 9.95 ? 1 : 0)}×`;
    viewer.set_stretch(height());
  });
  const resize = () => {
    if (!viewer || !root.clientWidth || !root.clientHeight) return;
    viewer.resize(root.clientWidth, root.clientHeight, Math.min(devicePixelRatio, 2));
    cancelAnimationFrame(frame);
    paint(); // now, since this clears the canvas and the next frame would be too late
  };
  const isRealistic = () => realistic.getAttribute("aria-pressed") === "true";
  const showLayers = change(() => scene.layers.forEach(({ group, only }, i) => {
    const isShown = ![group].flat().some((name) => hidden.has(name));
    viewer.show_layer(i, isShown && (only ?? isRealistic()) === isRealistic());
  }));
  const paintLayers = change(() => {
    const isTrue = isRealistic();
    scene.layers.forEach(({ material }, i) => viewer.paint_layer(i, isTrue ? rgb(material) : undefined, isTrue ? SHINE : undefined));
    for (const key of bar.querySelectorAll(".key")) key.hidden = isTrue; // all of the metals are copper
  });
  const showAll = change(() => viewer.look_from(...VIEW));
  const lookAt = (yaw, pitch) => {
    if (!viewer) return;
    animateTo(viewer.fit_view(yaw, pitch), () => viewer.look_from(yaw, pitch));
  };
  const zoomBy = change((factor, x = root.clientWidth / 2, y = root.clientHeight / 2) => viewer.zoom(factor, x, y));
  const animateZoom = (factor, x = root.clientWidth / 2, y = root.clientHeight / 2) => {
    if (!viewer) return;
    animateTo(viewer.zoom_view(factor, x, y));
  };

  function build() {
    viewer = new Viewer(canvas, scene.width, scene.height, NEAREST);
    fill(viewer, scene, chip);
    if (lost) viewer.look_like(lost);
    showLayers();
    stretch();
    paintLayers();
    if (!lost) showAll();
    resize();
    lost?.free();
    lost = null;
  }

  const hint = el(
    "p",
    { className: "hint-3d" },
    el("span", { className: "mouse" }, "drag to orbit · right- or shift-drag to pan · scroll to zoom"),
    el("span", { className: "touch" }, "drag to orbit · two fingers to pan and zoom"),
  );
  const body = el("div", { className: "body" }, hint);
  const { dialog, percent, buttons: { zoomOut, zoomIn } } = createViewerDialog({
    label: "RTL version in 3D",
    title: "RTL version",
    content: [body],
    onZoomOut: () => animateZoom(1 / ZOOM_STEP),
    onZoomIn: () => animateZoom(ZOOM_STEP),
    onFit: () => lookAt(...VIEWS.fit),
  });

  slider.value = Math.log(START / LEAST) / Math.log(MOST / LEAST); // the same as in chip-3d.html
  try {
    build(); // before anything on the page changes, in case it fails
  } catch (error) {
    dialog.remove();
    throw error;
  }
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    lost = viewer ?? lost;
    viewer = null;
  });
  canvas.addEventListener("webglcontextrestored", build);

  root.replaceChildren(canvas, overlay);
  root.classList.add("pannable");
  root.setAttribute("tabindex", "0");
  const showGroup = (group, isShown) => {
    if (isShown) hidden.delete(group);
    else hidden.add(group);
    toggles.find((toggle) => toggle.dataset.group === group).setAttribute("aria-pressed", isShown);
    if (group === "dummy" && isShown && !hasDummies) {
      hasDummies = true;
      addDummies(scene);
      if (viewer) scene.layers.forEach((layer, i) => { if (layer.name.startsWith("dummy")) addBoxes(viewer, layer, i); });
    }
    showLayers();
  };
  for (const toggle of toggles) {
    const { group } = toggle.dataset;
    toggle.addEventListener("click", () => showGroup(group, hidden.has(group)));
  }
  slider.addEventListener("input", stretch);
  const oxide = toggles.find((toggle) => toggle.dataset.group === "oxide");
  let before = {};
  // The actual proportions and materials
  realistic.addEventListener("click", () => {
    const isOn = !isRealistic();
    realistic.setAttribute("aria-pressed", isOn);
    if (isOn) before = { height: slider.value, hadDummies: !hidden.has("dummy") };
    slider.value = isOn ? 0 : before.height;
    slider.disabled = isOn;
    oxide.disabled = isOn; // it is clear, like the glass
    showGroup("dummy", isOn || before.hadDummies);
    stretch(); // after that, since what is shown changes how far down it goes
    paintLayers();
  });
  rulers.addEventListener("click", () => {
    rulers.setAttribute("aria-pressed", rulers.getAttribute("aria-pressed") !== "true");
    draw();
  });
  fit.addEventListener("click", () => lookAt(...VIEWS.fit));
  for (const btn of viewBtns) btn.addEventListener("click", () => lookAt(...VIEWS[btn.dataset.view]));
  const openDialog = () => {
    if (dialog.open) return;
    host.style.minHeight = `${host.getBoundingClientRect().height}px`;
    body.prepend(root, bar);
    root.classList.add("zoomed"); // so that touches don't scroll
    dialog.showModal();
    root.focus({ preventScroll: true });
  };
  expand.addEventListener("click", openDialog);
  dialog.addEventListener("close", () => {
    host.prepend(root, bar);
    root.classList.remove("zoomed");
    host.style.minHeight = "";
    expand.focus({ preventScroll: true });
  });
  const place = (x, y) => {
    const at = root.getBoundingClientRect();
    return [x - at.left - root.clientLeft, y - at.top - root.clientTop];
  };
  bindPanZoom(root, {
    dragButtons: [0, 1, 2],
    panStep: 20,
    onDrag: change((dx, dy, { button, shiftKey, clientX, clientY }) => {
      if (button !== 0 || shiftKey) viewer.pan_at(...place(clientX, clientY), dx, dy);
      else viewer.orbit(dx, dy);
    }),
    onPinch: change(({ factor, dx, dy, clientX, clientY }) => {
      viewer.pan(dx, dy);
      viewer.zoom(factor, ...place(clientX, clientY));
    }),
    wheelRequiresModifier: () => !dialog.open,
    onWheelZoom: (factor, x, y) => zoomBy(factor, ...place(x, y)),
    onKeyPan: change((dx, dy, { shiftKey }) => (shiftKey ? viewer.pan(dx * 3, dy * 3) : viewer.orbit(dx, dy))),
    onZoomStep: (factor) => animateZoom(factor),
    onFit: () => lookAt(...VIEWS.fit),
    onExpand: openDialog,
  });
  root.addEventListener("keydown", (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const preset = { 1: VIEWS.fit, 2: VIEWS.top, 3: VIEWS.side }[e.key];
    if (!preset) return;
    e.preventDefault();
    lookAt(...preset);
  });
  root.addEventListener("dblclick", (e) => animateZoom(2, ...place(e.clientX, e.clientY)));
  new ResizeObserver(resize).observe(root);
  for (const control of [realistic, rulers, expand, fit, slider, ...toggles, ...viewBtns]) control.disabled = false;
}

// Loading can fail for a moment, such as while the preview is built again, so try a few times.
async function load(host) {
  // Some browsers remember that a script failed, so each try has its own address for it.
  for (const [attempt, wait] of [500, 2000, 5000, 0].entries()) {
    try {
      await start(host, attempt);
      return;
    } catch (error) {
      console.error(error);
      await new Promise((resolve) => { setTimeout(resolve, wait); });
    }
  }
  host.querySelector(".viewer-bar").remove();
}

const host = typeof document === "undefined" ? null : document.getElementById("cnn-chip-3d");
if (host) {
  // The data is over a megabyte, so wait until this is near. The picture stays if it doesn't work.
  new IntersectionObserver((entries, observer) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    observer.disconnect();
    load(host);
  }, { rootMargin: "600px" }).observe(host);
}
