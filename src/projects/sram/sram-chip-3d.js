// The SRAM layouts in 3D. This turns the same data as the flat ones into layers and boxes for the 3D viewer.
import { loadStack3d, showScene, showWhenNear } from "/js/stack-view.js";
import { loadLayout, pathRects } from "./sram-layout.js";
import { LAYER_COLORS } from "./sram-meta.js";

const UNIT = 0.0005; // µm in each unit of the layout
// The bottom and top of everything in nm above the silicon, from the parasitic extraction rules of FreePDK3
// (starrc/FreePDK3_RCtyp.itf). It has a single nanosheet in each transistor.
const RAIL = [-90, 0];
const OXIDE = [0, 23];
const GATE = [23, 46];
const CONTACT = [30, 46];
const SHEET = [37, 42];
const METALS = { m0: [69, 96], m1: [126, 156], m2: [186, 216], m3: [246, 276] };
const BASE = -190; // the bottom of the silicon, which is cut off here
// The width and height of the vias in units of the layout, from the GDS of the redesign. They are drawn as smaller
// squares in the flat layouts.
const RAIL_VIA = [21, 30];
const CONTACT_VIA = [26, 26];
const GATE_VIA = [26, 30];
const VIAS = { m1: [20, 28], m2: [28, 28], m3: [28, 28] };
const [SILICON, TRENCH] = ["#20242b", "#4a5360"];
const NEAREST = 0.12; // that the view gets to the ground, in µm
const [MOST, START] = [10, 2]; // times the actual height

const overlaps = ([x, y, w, h], [a, b, c, d]) => x < a + c && a < x + w && y < b + d && b < y + h;
const resize = ([x, y, w, h], [wide, tall]) => [x + (w - wide) / 2, y + (h - tall) / 2, wide, tall];

// Boxes that cover everything around some others, which can't overlap
export function around(boxes, width, height) {
  const edges = [...new Set([0, height, ...boxes.flatMap(([, y, , h]) => [y, y + h])])].sort((a, b) => a - b);
  return edges.slice(1).flatMap((bottom, i) => {
    const top = edges[i];
    const inside = boxes.filter(([, y, , h]) => y < bottom && y + h > top).sort((a, b) => a[0] - b[0]);
    const ends = [0, ...inside.flatMap(([x, , w]) => [x, x + w]), width];
    return Array.from({ length: ends.length / 2 }, (_, j) => [ends[2 * j], top, ends[2 * j + 1] - ends[2 * j], bottom - top]);
  }).filter(([, , w, h]) => w > 0 && h > 0);
}

export function sceneOf(data) {
  const { w: width, h: height } = data;
  const of = Object.fromEntries(data.layers.map((layer) => [layer.id, layer]));
  const shapes = (id, key = "d") => pathRects(of[id][key] ?? "");
  const layers = [];
  const add = (name, group, [bottom, top], color, boxes) => {
    layers.push({ name, group, bottom: bottom / 1000, top: top / 1000, color, boxes: boxes.flat().map((n) => n * UNIT) });
  };
  // The viewer draws layers from the lowest bottom to the highest, so ones that overlap have to be cut there.
  const addCut = (name, group, [bottom, top], ...rest) => {
    const cuts = [bottom, ...[GATE[0], CONTACT[0], ...SHEET].filter((z) => z > bottom && z < top), top];
    cuts.slice(1).forEach((end, i) => add(name, group, [cuts[i], end], ...rest));
  };

  const rails = shapes("bpr");
  const open = around(rails, width, height);
  add("base", null, [BASE, RAIL[0]], SILICON, [[0, 0, width, height]]);
  add("silicon", null, RAIL, SILICON, open);
  add("bpr", "bpr", RAIL, LAYER_COLORS.bpr, rails);
  add("oxide", "oxide", OXIDE, TRENCH, open); // with gaps, so that the rails aren't hidden

  addCut("dummy", "transistors", GATE, LAYER_COLORS.dummy, shapes("gate", "dummy"));
  addCut("gate", "transistors", GATE, LAYER_COLORS.gate, shapes("gate"));
  for (const id of ["fin-n", "fin-p"]) add(id, "transistors", SHEET, LAYER_COLORS[id], shapes(id));
  addCut("contact", "contact", CONTACT, LAYER_COLORS.contact, shapes("contact"));
  addCut("contact-vias", "contact", [RAIL[1], CONTACT[0]], LAYER_COLORS.contact, shapes("contact", "vias").map((box) => resize(box, RAIL_VIA)));

  const gates = shapes("gate");
  let below = GATE[1];
  for (const [id, span] of Object.entries(METALS)) {
    const sizeOf = (box) => VIAS[id] ?? (gates.some((gate) => overlaps(gate, box)) ? GATE_VIA : CONTACT_VIA);
    add(`${id}-vias`, id, [below, span[0]], LAYER_COLORS[id], shapes(id, "vias").map((box) => resize(box, sizeOf(box))));
    add(id, id, span, LAYER_COLORS[id], shapes(id));
    below = span[1];
  }
  return { width: width * UNIT, height: height * UNIT, layers };
}

async function show(host, attempt) {
  const isFinal = host.dataset.layout === "final";
  const [Viewer, data] = await Promise.all([loadStack3d(attempt), loadLayout(host.dataset.layout)]);
  const title = isFinal ? "New SRAM layout" : "SRAM layout";
  showScene(host, { Viewer, scene: sceneOf(data), title, label: `${title} in 3D`, nearest: NEAREST, most: MOST, start: START, floor: BASE / 1000 });
}

const hosts = typeof document === "undefined" ? [] : document.querySelectorAll(".sram-3d");
for (const host of hosts) showWhenNear(host, show);
