// The placed and routed layouts in 3D. This turns it into layers and boxes for the 3D
// viewer, which doesn't know anything about chips.
import { loadStack3d, rgb, showScene, showWhenNear } from "/js/stack-view.js";
import { COLORS } from "./cnn-colors.js";
import { groupOf, HEIGHT, loadChip, loadLibrary, SITE, WIDTHS, wireBox } from "./cnn-gates.js";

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
const RAM_METALS = 4; // that the image RAM uses, as in the file that it was placed with
const RAM_EDGE = 1.2; // around the RAM, where wires go to its pins, also from that file
const NAMES = { rtl: "RTL", hls: "HLS" };
const NEAREST = 1.5; // that the view gets to the ground
const [MOST, START] = [20, 3]; // times the actual height

const darker = (color) => `#${[1, 3, 5].map((i) => Math.round(Number.parseInt(color.slice(i, i + 2), 16) * 0.45).toString(16).padStart(2, "0")).join("")}`;
const bgr = (color) => {
  const n = rgb(color);
  return ((n & 255) << 16) | (n & 0xff00) | (n >> 16);
};

// Stack level (0 for silicon/cells, 1..10 for metals and the vias connecting up to them)
export function layerLevel(name) {
  if (name === "glass") return METALS.length;
  const match = name.match(/^(metal|pads|power|dummy|via|cuts)(\d+)$/);
  if (!match) return 0;
  const n = Number(match[2]);
  return match[1] === "via" || match[1] === "cuts" ? n + 1 : n;
}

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

// How wide each row is. The ones beside the RAM are shorter.
export function rowWidths(chip) {
  const left = chip.origin[0];
  const widthAt = new Map(); // of the rail at each y, without the pieces that go out to the rings
  const key = (y) => Math.round(y * 100);
  for (const [x, y, long] of chip.rails) if (Math.abs(x - left) < 0.01) widthAt.set(key(y), long);
  return chip.rows.slice(0, -1).map((_, row) => {
    const y = chip.origin[1] + row * HEIGHT;
    return Math.min(widthAt.get(key(y)), widthAt.get(key(y + HEIGHT)));
  });
}

// What fills the gaps in the rows of cells, as { kind, x, y, turn }. The layout is from before that step,
// so this puts in the widest ones that fit, from left to right.
export function fillGaps(chip, fillers) {
  const placed = [];
  const [left] = chip.origin;
  const widths = rowWidths(chip);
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
    fill(x, left + widths[row]);
  });
  return placed;
}

// Metal that isn't connected to anything, which goes in the empty parts of each layer so that they get polished
// evenly. This puts it on the dummy layers of a scene, as a grid of squares without the ones near wires.
export function addDummies({ width, height, layers, block }) {
  DUMMIES.forEach(([size, gap, away], i) => {
    const step = size + gap;
    const [columns, rows] = [width, height].map((n) => Math.floor((n - gap) / step));
    const isNear = new Uint8Array(columns * rows);
    const inRam = block && i + 2 <= RAM_METALS ? block : [];
    for (const boxes of [inRam, ...["metal", "pads", "power"].map((name) => layers.find((layer) => layer.name === `${name}${i + 2}`).boxes)]) {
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
  const widths = rowWidths(chip);
  const rows = chip.rows.slice(0, -1);
  const last = first + rows.length * HEIGHT;
  rows.forEach((cell, i) => {
    const y = first + i * HEIGHT;
    const isFlipped = chip.turn[cell] & 1;
    const across = widths[i];
    fillSilicon(left, isFlipped ? y + HEIGHT - WELL : y, across, WELL, N_WELL);
    fillSilicon(left, isFlipped ? y : y + WELL, across, HEIGHT - WELL);
    fillSilicon(left + across, y, width - left - across, HEIGHT);
  });
  fillSilicon(0, 0, width, first);
  fillSilicon(0, last, width, height - last);
  fillSilicon(0, first, left, last - first);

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
  const { bars, metals, vias: tops, stacks } = chip.power;
  bars.forEach((bar, i) => power[metals[i]].boxes.push(...bar));
  const stackShapes = stacks.kinds.map((kind) => shapesOf(kind, power, cuts));
  tops.forEach(([x, y, w, h], i) => place(stackShapes[stacks.at[i]], x + w / 2, y + h / 2));
  for (const [x, y, kind] of stacks.lower) place(stackShapes[kind], x, y);

  // The image RAM, which is an empty block. It is in pieces, since layers can't go past the bottom of the next one.
  let block = null;
  if (chip.block) {
    const [x, y, w, h] = chip.block;
    block = [x + RAM_EDGE, y + RAM_EDGE, w - 2 * RAM_EDGE, h - 2 * RAM_EDGE];
    const top = METALS[RAM_METALS - 1][1];
    const cuts = [...new Set([0, ...layers.map(({ bottom }) => bottom), top])].filter((z) => z >= 0 && z <= top).sort((a, b) => a - b);
    cuts.slice(1).forEach((end, i) => layer("ram", "cells", [cuts[i], end], parts["image RAM"], { material: SILICON }).boxes.push(...block));
  }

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
  return { width, height, layers, block, cells: [...cells, ...between], gaps: fillGaps(chip, fillers) };
}

// The cells, which are repeated, and what is in the gaps between them
function addCells(viewer, scene, chip) {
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

// Get everything that showScene needs for a version.
async function prepare(version) {
  const [library, chip] = await Promise.all([loadLibrary(), loadChip(version)]);
  // These take a while on slow devices, so let the page respond in between.
  await pause();
  const scene = sceneOf(chip, library);
  await pause();
  const title = `${NAMES[version]} version`;
  return {
    scene,
    title,
    label: `${title} in 3D`,
    alt: version === "hls" ? "The HLS version's chip at an angle, with a block for its image RAM in one corner." : undefined,
    fill: (viewer) => addCells(viewer, scene, chip),
    later: {
      dummy() {
        addDummies(scene);
        return scene.layers.filter(({ name }) => name.startsWith("dummy"));
      },
    },
  };
}

async function show(host, attempt) {
  const [Viewer, first] = await Promise.all([loadStack3d(attempt), prepare("rtl")]);
  const change = showScene(host, {
    ...first,
    Viewer,
    nearest: NEAREST,
    most: MOST,
    start: START,
    floor: -1,
    realistic: { floor: BASE, shows: "dummy", disables: "oxide" }, // the oxide is clear, like the glass
    peel: {
      levelOf: layerLevel,
      labelOf: (n) => (n === METALS.length ? "all" : n ? `≤M${n}` : "cells"),
    },
  });
  const buttons = [...host.querySelectorAll("[data-version]")];
  for (const button of buttons) {
    button.addEventListener("click", async () => {
      if (button.getAttribute("aria-pressed") === "true") return;
      for (const other of buttons) other.disabled = true;
      try {
        change(await prepare(button.dataset.version));
        for (const other of buttons) other.setAttribute("aria-pressed", other === button);
      } catch (error) {
        console.error(error); // the other version stays
      }
      for (const other of buttons) other.disabled = false;
    });
  }
}

const host = typeof document === "undefined" ? null : document.getElementById("cnn-chip-3d");
if (host) showWhenNear(host, show);
