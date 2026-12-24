// Draws the cells and wires of a layout on a canvas over the picture of it. Cells are flat colors
// from far away, and the metal over them shows up from the top layer down. Closer, they have their
// transistors and Metal 1, in the style of the SRAM's layout, and the metal above that turns into
// outlines so that it doesn't cover them. WebGL2 does most of this, in cnn-gates-gl.js. Without that, all of
// it is on the 2D canvas, which has less metal since it is much slower. Names and what is lit always are.
import { clamp } from "/js/dom.js";
import { contains, middleOf } from "./cnn-cell.js";
import { COLORS } from "./cnn-colors.js";
import { bins, cellsIn, driverOf, HEIGHT, isLow, kindOf, layerOf, ownersOf, sinksOf, wireBox } from "./cnn-gates.js";
import { createGl } from "./cnn-gates-gl.js";
import { BACKGROUND, EDGED, LIT, mix } from "./cnn-shades.js";

// Pixels per µm where things start to show, and where they are all the way in
export const EDGES = 12; // pins of the chip
export const NEAR = 24; // transistors and Metal 1
const [PINS, DEVICES] = [[EDGES, 18], [NEAR, 40]];
// The metal over cells, and vias and black edges, which are too small to see before that
const FULL = { power: [3, 6], metal4: [4, 8], metal3: [7, 12], metal2: [10, 16], fine: 16 };
const LESS = { power: [3, 6], metal4: [6, 12], metal3: [20, 30], metal2: [24, 40], fine: 40 };
export const DETAIL = [16, 30]; // the inside of the selected cell
// Where the layers that cover cells fade to outlines
const CLEAR = { power: [18, 40], metal4: [40, 60], metal3: [50, 75], metal2: [60, 90] };
const OVER = 0.6; // how strong wires are over flat cells, which they would mostly hide
const TINT = 0.1; // what is left inside of the outlines of wires
const DIM = 0.15; // wires that aren't part of what is selected or lit
const OUTLINES = 4; // where cells have edges
const EDGE = 0.012; // µm of black around shapes
const NAMES = 90; // where the selected cell has names
const LETTERS = 8; // the smallest text in it, in pixels
const CONTACT = "#f4efe2";
const PIN = 7; // the smallest that pins of the chip are, in pixels
export const LAYERS = { nmos: "NMOS", pmos: "PMOS", poly: "poly", metal1: "M1", metal2: "M2", metal3: "M3", metal4: "M4+", power: "power" };
const ABOVE = ["metal2", "metal3", "metal4"]; // from the lowest
export const UPPER = [...ABOVE, "power"];

const fade = (scale, from, to) => clamp((scale - from) / (to - from), 0, 1);

// What a point in a cell is on, from the top layer down, as "net A" or "device 3".
export function probe(chip, cell, x, y, shown) {
  const kind = kindOf(chip, cell);
  const [a, b] = turned(kind, chip.turn[cell], (x - chip.x[cell]) * 1000, (y - chip.y[cell]) * 1000);
  const [, poly, , metal] = kind.shapes;
  const metalAt = shown.has("metal1") ? metal.findIndex((points) => contains(points, a, b)) : -1;
  if (metalAt >= 0) return kind.metal[metalAt] ? `net ${kind.metal[metalAt]}` : null;
  const device = kind.transistors.findIndex(([type, , [x1, y1, x2, y2]]) => (
    shown.has(type.toLowerCase()) && a >= x1 && a <= x2 && b >= y1 && b <= y2));
  if (device >= 0) return `device ${device}`;
  const polyAt = shown.has("poly") ? poly.findIndex((points) => contains(points, a, b)) : -1;
  if (polyAt >= 0) return kind.poly[polyAt] ? `net ${kind.poly[polyAt]}` : null;
  const end = kind.diffusion.find(([, boxes]) => boxes.some((box) => {
    const [x1, y1, x2, y2] = box;
    return shown.has(isLow(box) ? "nmos" : "pmos") && a >= x1 && a <= x2 && b >= y1 && b <= y2;
  }));
  return end?.[0] ? `net ${end[0]}` : null;
}

// Cells can be flipped both ways, and this goes either to or from that.
const turned = (kind, turn, x, y) => [turn & 2 ? kind.width * 1000 - x : x, turn & 1 ? HEIGHT * 1000 - y : y];

const viewCache = new WeakMap();
function cacheOf(chip) {
  let cache = viewCache.get(chip);
  if (!cache) {
    cache = { stamp: 0, seen: null, stripes: null, netsIn: null, spacing: null };
    viewCache.set(chip, cache);
  }
  return cache;
}

// onChange is called when it goes from WebGL2 to the 2D canvas or back, which show layers at different scales.
export function createPainter(canvas, library, onChange = () => {}) {
  // Below the other canvas, since one can't have both
  const below = document.createElement("canvas");
  let surface = null;
  let show = LESS;
  const change = (next) => {
    surface = next;
    show = surface ? FULL : LESS;
    below.style.display = surface ? "" : "none";
    if (surface && !below.parentNode) canvas.before(below);
  };
  change(createGl(below, library));
  below.addEventListener("webglcontextlost", (e) => {
    e.preventDefault(); // or it never comes back
    change(null);
    onChange();
  });
  below.addEventListener("webglcontextrestored", () => {
    change(createGl(below, library));
    onChange();
  });

  const context = canvas.getContext("2d");
  const sheet = document.createElement("canvas"); // the detail, before it fades in as a whole
  const font = getComputedStyle(canvas).fontFamily;
  const shown = new Set(Object.keys(LAYERS));
  const paths = new Map();

  const polygons = (kind, turn, some) => {
    const path = new Path2D();
    for (const points of some) {
      for (let i = 0; i < points.length; i += 2) {
        const [x, y] = turned(kind, turn, points[i], points[i + 1]);
        path[i ? "lineTo" : "moveTo"](x / 1000, y / 1000);
      }
      path.closePath();
    }
    return path;
  };
  const corners = ([x1, y1, x2, y2]) => [x1, y1, x2, y1, x2, y2, x1, y2];

  // The shapes of a cell in one of its orientations, by layer
  function shapesOf(kind, turn) {
    const key = `${kind.name} ${turn}`;
    if (!paths.has(key)) {
      const [diffusion, poly, contact, metal1] = kind.shapes;
      const devices = (type) => kind.transistors.filter((device) => device[0] === type).map((device) => corners(device[2]));
      const add = (some) => polygons(kind, turn, some);
      paths.set(key, {
        "nmos-diffusion": add(diffusion.filter(isLow)), "pmos-diffusion": add(diffusion.filter((points) => !isLow(points))),
        poly: add(poly), nmos: add(devices("NMOS")), pmos: add(devices("PMOS")), metal1: add(metal1), contact: add(contact),
      });
    }
    return paths.get(key);
  }

  // The shapes of one net or transistor
  function shapesNamed(kind, turn, pick) {
    const [what, name] = pick.split(" ");
    if (what === "device") {
      // Every finger of the same transistor
      const some = (kind.fingers.get(Number(name)) ?? [Number(name)])
        .filter((i) => shown.has(kind.transistors[i][0].toLowerCase()));
      return polygons(kind, turn, some.map((i) => corners(kind.transistors[i][2])));
    }
    return polygons(kind, turn, [
      ...kind.shapes[3].filter((_, i) => shown.has("metal1") && kind.metal[i] === name),
      ...kind.shapes[1].filter((_, i) => shown.has("poly") && kind.poly[i] === name),
      ...kind.diffusion.filter(([net]) => net === name).flatMap(([, boxes]) => (
        boxes.filter((box) => shown.has(isLow(box) ? "nmos" : "pmos")).map(corners)
      )),
    ]);
  }

  function eachCell(target, chip, cells, each) {
    for (const cell of cells) {
      target.translate(chip.x[cell], chip.y[cell]);
      each(shapesOf(kindOf(chip, cell), chip.turn[cell]));
      target.translate(-chip.x[cell], -chip.y[cell]);
    }
  }

  function eachWire(chip, box, layers, each) {
    const cache = cacheOf(chip);
    cache.seen ??= new Uint32Array(chip.wire.code.length);
    cache.stamp += 1;
    for (const bin of bins(chip, ...box)) {
      for (const layer of layers) {
        for (const i of chip.wiresIn(bin, Number(layer.at(-1)))) {
          if (cache.seen[i] === cache.stamp) continue;
          cache.seen[i] = cache.stamp;
          each(i);
        }
      }
    }
  }

  // The boxes of a via on each layer, and its hole
  function viaBoxes(chip, i, each) {
    for (const [layer, boxes] of Object.entries(library.vias[chip.via.code[i]])) {
      const metal = Number(layer.match(/\d+/)[0]);
      const hole = layer.startsWith("via");
      for (const [x, y, w, h] of boxes) each(layerOf(hole ? metal + 1 : metal), hole, [chip.via.x[i] + x / 1000, chip.via.y[i] + y / 1000, w / 1000, h / 1000]);
    }
  }

  const fill = (target, boxes, grow = 0) => {
    for (const [x, y, w, h] of boxes) target.fillRect(x - grow, y - grow, w + 2 * grow, h + 2 * grow);
  };

  // Black edges go behind all of the shapes on a layer, so the ones that touch still join.
  function drawDevices(target, chip, cells) {
    for (const layer of ["nmos-diffusion", "pmos-diffusion", "poly", "nmos", "pmos"]) {
      if (!shown.has(layer.split("-")[0])) continue;
      if (layer === "poly") {
        target.strokeStyle = "#000";
        target.lineWidth = 2 * EDGE;
        eachCell(target, chip, cells, (shapes) => target.stroke(shapes.poly));
      }
      target.fillStyle = COLORS.layers[layer];
      eachCell(target, chip, cells, (shapes) => target.fill(shapes[layer]));
    }
  }

  // Metal goes from the lowest layer to the highest.
  function drawMetal(target, chip, cells, { wires, holes }, layers) {
    for (const layer of layers) {
      if (!shown.has(layer)) continue;
      const own = layer === "metal1" ? cells : [];
      target.fillStyle = "#000";
      target.strokeStyle = "#000";
      target.lineWidth = 2 * EDGE;
      fill(target, wires[layer], EDGE);
      eachCell(target, chip, own, (shapes) => target.stroke(shapes.metal1));
      target.fillStyle = COLORS.layers[layer];
      fill(target, wires[layer]);
      eachCell(target, chip, own, (shapes) => target.fill(shapes.metal1));
      target.fillStyle = "#000";
      eachCell(target, chip, own, (shapes) => target.fill(shapes.contact));
      fill(target, holes[layer] ?? []);
    }
  }

  // One layer of the metal above that. As it clears, the middle of its shapes is taken out, which shows
  // what is below. They go together, so that there are no lines where wires overlap.
  function drawAbove(target, { wires, holes }, layer, scale) {
    const clear = fade(scale, ...CLEAR[layer]);
    if (scale >= show.fine) {
      target.fillStyle = "#000";
      fill(target, wires[layer], EDGE);
    }
    target.fillStyle = COLORS.layers[layer];
    fill(target, wires[layer]);
    if (clear) {
      const line = 1.25 / scale;
      target.beginPath();
      for (const [x, y, w, h] of wires[layer]) target.rect(x + line, y + line, w - 2 * line, h - 2 * line);
      target.globalCompositeOperation = "destination-out";
      target.globalAlpha = clear * (1 - TINT);
      target.fill();
      target.globalCompositeOperation = "source-over";
      target.globalAlpha = 1;
    }
    target.globalAlpha = 1 - 0.6 * clear;
    target.fillStyle = "#000";
    fill(target, holes[layer]);
    target.globalAlpha = 1;
  }

  // The wide power wires that go over cells, with their vias, apart from the ones around the edge
  function stripesOf(chip) {
    const cache = cacheOf(chip);
    if (!cache.stripes) {
      const { bars, vias } = chip.power;
      const [left] = chip.origin;
      const isStripe = ([x, , w, h]) => h > w && w > 1 && x > left && x + w < chip.size[0] - left;
      const stripes = bars.filter(isStripe);
      const stripeSet = new Set(stripes);
      const isOn = ([x, y]) => stripes.some(([a, b, w, h]) => x > a && x < a + w && y > b && y < b + h);
      const barGaps = bars.map(([x, y, w, h]) => {
        const isTall = h > w;
        const on = vias
          .filter(([a, b, c, d]) => a < x + w && a + c > x && b < y + h && b + d > y)
          .map((via) => (isTall ? via[1] + via[3] / 2 : via[0] + via[2] / 2))
          .sort((a, b) => a - b);
        return on.slice(1).map((place, n) => (place + on[n]) / 2);
      });
      cache.stripes = { stripes, stripeSet, barGaps, rest: bars.filter((bar) => !isStripe(bar)), restVias: vias.filter((via) => !isOn(via)) };
    }
    return cache.stripes;
  }

  function drawStripes(chip, box, scale, strength) {
    const isInView = ([x, , w]) => x < box[2] && x + w > box[0];
    const some = stripesOf(chip).stripes.filter(isInView);
    const clear = fade(scale, ...CLEAR.power);
    context.save();
    context.globalAlpha = 0.35 * strength * (1 - clear);
    context.fillStyle = COLORS.layers.power;
    fill(context, some);
    context.globalAlpha = strength;
    context.strokeStyle = COLORS.layers.power;
    context.lineWidth = 2 / scale;
    const inset = 1 / scale; // so that the lines don't stick out
    for (const [x, y, w, h] of some) context.strokeRect(x + inset, y + inset, w - 2 * inset, h - 2 * inset);
    context.restore();
  }

  // Everything between cells, as the boxes and holes on each layer. The wires that are in some nets
  // are apart from the rest, other than on Metal 1. Only the layers that are asked for have any.
  function metalIn(chip, box, own, layers, viaLayers) {
    const empty = () => ({ wires: { metal1: [], metal2: [], metal3: [], metal4: [] }, holes: { metal2: [], metal3: [], metal4: [] } });
    const [rest, inside] = [empty(), empty()];
    rest.wires.metal1 = chip.rails
      .filter(([x, y, long, wide]) => x < box[2] && x + long > box[0] && y - wide / 2 < box[3] && y + wide / 2 > box[1])
      .map(([x, y, long, wide]) => [x, y - wide / 2, long, wide]);
    if (!layers.size) return { rest, inside };
    const { wireNet, viaNet } = netsIn(chip);
    const sideOf = (layer, net) => (layer !== "metal1" && own?.[net] ? inside : rest);
    eachWire(chip, box, layers, (i) => {
      const [metal, ...wire] = wireBox(chip, i);
      const layer = layerOf(metal);
      sideOf(layer, wireNet[i]).wires[layer].push(wire);
    });
    if (!viaLayers.size) return { rest, inside };
    for (const bin of bins(chip, ...box)) {
      for (const i of chip.viasIn(bin)) {
        viaBoxes(chip, i, (layer, hole, place) => {
          if (viaLayers.has(layer)) sideOf(layer, viaNet[i])[hole ? "holes" : "wires"][layer].push(place);
        });
      }
    }
    return { rest, inside };
  }

  // The net of each wire and via
  function netsIn(chip) {
    const cache = cacheOf(chip);
    cache.netsIn ??= { wireNet: ownersOf(chip.firstWire), viaNet: ownersOf(chip.firstVia) };
    return cache.netsIn;
  }

  // The names of the wide power wires, in the middle of what is in view and between vias
  function drawPowerNames(chip, box, scale, ratio, strength) {
    const { bars, nets } = chip.power;
    const { stripeSet, barGaps } = stripesOf(chip);
    context.save();
    context.globalAlpha = strength;
    context.textAlign = "center";
    context.textBaseline = "middle";
    bars.forEach(([x, y, w, h], i) => {
      const [wide, isTall] = [Math.min(w, h), h > w];
      const size = Math.min(14, 0.6 * wide * scale);
      const [from, to] = isTall ? [Math.max(y, box[1]), Math.min(y + h, box[3])] : [Math.max(x, box[0]), Math.min(x + w, box[2])];
      const isInView = isTall ? x < box[2] && x + w > box[0] : y < box[3] && y + h > box[1];
      if (size < LETTERS || !isInView || (to - from) * scale < 6 * size) return;
      let middle = (from + to) / 2;
      const gaps = barGaps[i];
      if (gaps.length) middle = gaps.reduce((best, gap) => (Math.abs(gap - middle) < Math.abs(best - middle) ? gap : best));
      // On the outline once there is only that, so that the name isn't on something else
      const across = stripeSet.has(bars[i]) ? 0.5 * (1 - fade(scale, ...CLEAR.power)) : 0.5;
      middle = clamp(middle, from + 2 * size / scale, to - 2 * size / scale);
      const [a, b] = isTall ? [x + across * w, middle] : [middle, y + h / 2];
      context.setTransform(ratio, 0, 0, ratio, (a - box[0]) * scale * ratio, (b - box[1]) * scale * ratio);
      if (isTall) context.rotate(-Math.PI / 2);
      context.font = `bold ${size}px ${font}`;
      const name = nets[i] === "VSS" ? "GND" : nets[i];
      context.lineJoin = "round";
      context.lineWidth = 4;
      context.strokeStyle = "#000";
      if (scale > CLEAR.power[0]) context.strokeText(name, 0, 0);
      context.fillStyle = "#fff";
      context.fillText(name, 0, 0);
    });
    context.restore();
  }

  // The usual distance from a pin of the chip to the next, so that they don't run together
  function spacingOf(chip) {
    const cache = cacheOf(chip);
    if (!cache.spacing) {
      const aways = chip.places.slice(1).map((pin, i) => Math.hypot(pin.x - chip.places[i].x, pin.y - chip.places[i].y)).sort((a, b) => a - b);
      cache.spacing = aways[Math.floor(aways.length / 2)] ?? 1;
    }
    return cache.spacing;
  }

  // The pins on the edges of the chip, with the name of the one that is pointed at
  function drawPins(chip, box, scale, ratio, strength, pointed) {
    const least = Math.max(PIN / scale, 0.14);
    const half = Math.min(least, Math.max(0.7 * spacingOf(chip), 3 / scale)) / 2;
    context.save();
    for (const pin of pointed ? [...chip.places, pointed] : chip.places) {
      if (pin.x < box[0] - half || pin.x > box[2] + half || pin.y < box[1] - half || pin.y > box[3] + half) continue;
      context.globalAlpha = strength * (pin.net < 0 && pin !== pointed ? 0.35 : 1);
      context.fillStyle = "#000";
      context.fillRect(pin.x - half - 1 / scale, pin.y - half - 1 / scale, 2 * half + 2 / scale, 2 * half + 2 / scale);
      context.fillStyle = pin === pointed ? LIT : "#fff";
      context.fillRect(pin.x - half, pin.y - half, 2 * half, 2 * half);
    }
    if (pointed) {
      const text = pointed.net < 0 ? `${pointed.name} (not used)` : pointed.name;
      context.globalAlpha = 1;
      context.font = `bold 14px ${font}`;
      const wide = context.measureText(text).width + 12;
      const [x, y] = [(pointed.x - box[0]) * scale, (pointed.y - box[1]) * scale];
      const across = (box[2] - box[0]) * scale;
      // Outside of the chip where there is room, so that it isn't over the wire
      const isAtBottom = y < 40 || (pointed.y > chip.size[1] - 1 && y + 40 < (box[3] - box[1]) * scale);
      context.setTransform(ratio, 0, 0, ratio, clamp(x - wide / 2, 4, across - wide - 4) * ratio, (isAtBottom ? y + 12 : y - 36) * ratio);
      context.fillStyle = "#000";
      context.fillRect(0, 0, wide, 24);
      context.strokeStyle = LIT;
      context.strokeRect(0.5, 0.5, wide - 1, 23);
      context.fillStyle = "#fff";
      context.textBaseline = "middle";
      context.fillText(text, 6, 12);
    }
    context.restore();
  }

  function drawRam(box, strength) {
    context.fillStyle = mix(COLORS.parts["image RAM"], strength);
    context.fillRect(...box);
  }

  // Draw on a sheet that can fade in as a whole.
  function drawFaded(transform, strength, each, isolate = false) {
    if (strength >= 1 && !isolate) {
      context.save();
      context.setTransform(...transform);
      each(context);
      context.restore();
      return;
    }
    if (sheet.width !== canvas.width || sheet.height !== canvas.height) Object.assign(sheet, { width: canvas.width, height: canvas.height });
    const target = sheet.getContext("2d");
    target.resetTransform();
    target.clearRect(0, 0, sheet.width, sheet.height);
    target.setTransform(...transform);
    each(target);
    context.save();
    context.resetTransform();
    context.globalAlpha = strength;
    context.drawImage(sheet, 0, 0);
    context.restore();
  }

  // Wires that stand out. From far away, they are as thin as they can be.
  function drawNets(chip, nets, color, scale, strength = 1) {
    context.globalAlpha = strength;
    const layers = {};
    const isLit = color === LIT;
    const thin = (isLit ? 2.5 : 1) / scale;
    for (const net of nets) {
      for (let i = chip.firstWire[net]; i < chip.firstWire[net + 1]; i += 1) {
        const [metal, x, y, w, h] = wireBox(chip, i);
        const layer = layerOf(metal);
        if (!color && !shown.has(layer)) continue;
        layers[layer] ??= [];
        const boxes = layers[layer];
        if (Math.min(w, h) >= thin) boxes.push([x, y, w, h]);
        else if (w > h) boxes.push([x, y + h / 2 - thin / 2, w, thin]);
        else boxes.push([x + w / 2 - thin / 2, y, thin, h]);
      }
    }
    // Together, so that the ends that overlap aren't brighter
    const groups = color ? [[color, Object.values(layers).flat()]] : Object.keys(LAYERS).map((layer) => [COLORS.layers[layer], layers[layer] ?? []]);
    if (isLit) {
      context.fillStyle = "#000";
      fill(context, groups[0][1], 1 / scale);
    }
    for (const [paint, boxes] of groups) {
      context.fillStyle = paint;
      context.beginPath();
      for (const some of boxes) context.rect(...some);
      context.fill();
    }
    context.globalAlpha = 1;
  }

  // The inside of a cell by itself, or only what goes with a part of it. Metal is see-through over
  // poly and transistors, and contacts have an X, since that is all that joins the two.
  function drawInside(kind, turn, part) {
    const [, poly, contact, metal1] = kind.shapes;
    const add = (some) => polygons(kind, turn, some);
    const some = (shapes, which) => (part ? shapes.filter((_, i) => which.has(i)) : shapes);
    const devices = (type, isIn) => add(kind.transistors.filter((device, i) => device[0] === type && (!part || part.devices.has(i) === isIn)).map((device) => corners(device[2])));
    const metal = some(metal1, part?.metal);
    const [polyPath, metalPath] = [add(some(poly, part?.poly)), add(metal)];
    const types = ["nmos", "pmos"].filter((type) => shown.has(type));
    context.lineJoin = "miter";
    context.lineWidth = 2 * EDGE;
    context.strokeStyle = "#000";
    const drawGates = () => {
      if (shown.has("poly")) {
        context.fillStyle = COLORS.layers.poly;
        context.fill(polyPath);
      }
      for (const type of types) {
        context.fillStyle = COLORS.layers[type];
        context.fill(devices(type.toUpperCase(), true));
      }
    };
    for (const type of types) {
      context.fillStyle = COLORS.layers[`${type}-diffusion`];
      context.fill(part ? add(part.diffusion.filter((points) => isLow(points) === (type === "nmos")).map(corners)) : shapesOf(kind, turn)[`${type}-diffusion`]);
    }
    if (shown.has("poly")) context.stroke(polyPath);
    drawGates();
    if (part && shown.has("poly")) {
      // Other transistors on the same poly
      context.fillStyle = "rgb(0 0 0 / 0.6)";
      for (const type of types) {
        context.save();
        context.clip(polyPath);
        context.fill(devices(type.toUpperCase(), false));
        context.restore();
      }
    }
    if (!shown.has("metal1")) return;
    context.stroke(metalPath);
    context.fillStyle = COLORS.layers.metal1;
    context.fill(metalPath);
    context.save();
    context.clip(metalPath);
    context.globalAlpha = 0.5;
    drawGates();
    context.restore();
    drawContacts(kind, turn, contact.filter((points) => metal.some((shape) => contains(shape, ...middleOf(points)))));
  }

  function drawContacts(kind, turn, contacts) {
    const path = polygons(kind, turn, contacts);
    context.fillStyle = CONTACT;
    context.fill(path);
    context.strokeStyle = "#000";
    context.lineWidth = 0.008;
    context.stroke(path);
    context.beginPath();
    for (const [x1, y1, , , x2, y2] of contacts) {
      const [[a, b], [c, d]] = [turned(kind, turn, x1, y1), turned(kind, turn, x2, y2)];
      context.moveTo(a / 1000, b / 1000);
      context.lineTo(c / 1000, d / 1000);
      context.moveTo(c / 1000, b / 1000);
      context.lineTo(a / 1000, d / 1000);
    }
    context.stroke();
  }

  // The selected cell by itself, with what is picked in it lit
  function drawSelected(chip, cell, pick, scale, ratio, box) {
    const kind = kindOf(chip, cell);
    const turn = chip.turn[cell];
    const [what, name] = pick?.split(" ") ?? [];
    const part = what === "part" ? kind.parts[name] : null;
    context.save();
    context.translate(chip.x[cell], chip.y[cell]);
    context.fillStyle = BACKGROUND;
    context.fillRect(0, 0, kind.width, HEIGHT);
    drawInside(kind, turn);
    if (pick) {
      context.fillStyle = "rgb(0 0 0 / 0.7)";
      context.fillRect(-EDGE, -0.1, kind.width + 2 * EDGE, HEIGHT + 0.2);
      if (part) drawInside(kind, turn, part);
      else {
        context.fillStyle = LIT;
        context.fill(shapesNamed(kind, turn, pick));
        const metal = kind.shapes[3].filter((_, i) => what === "net" && kind.metal[i] === name);
        if (shown.has("metal1")) drawContacts(kind, turn, kind.shapes[2].filter((points) => metal.some((shape) => contains(shape, ...middleOf(points)))));
      }
    }
    context.strokeStyle = "#fff";
    context.lineWidth = 1.5 / scale;
    context.strokeRect(0, 0, kind.width, HEIGHT);
    context.restore();
    if (scale >= NAMES) drawNames(chip, cell, pick, part, scale, ratio, box);
  }

  // Transistors have the names of their gates, as in the schematic, and metal has the name of its net.
  function drawNames(chip, cell, pick, part, scale, ratio, box) {
    const kind = kindOf(chip, cell);
    const turn = chip.turn[cell];
    context.save();
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.lineJoin = "round";
    context.lineWidth = 3;
    const write = (name, x, y, vertical, size, color, state) => {
      const [a, b] = turned(kind, turn, x, y);
      context.setTransform(ratio, 0, 0, ratio, (chip.x[cell] + a / 1000 - box[0]) * scale * ratio, (chip.y[cell] + b / 1000 - box[1]) * scale * ratio);
      if (vertical) context.rotate(-Math.PI / 2);
      context.font = `bold ${size}px ${font}`;
      context.fillStyle = state === "dim" ? "#fff" : "#000";
      context.strokeStyle = state === "lit" ? LIT : state === "dim" ? "#000" : color;
      context.strokeText(name, 0, 0);
      context.fillText(name, 0, 0);
    };

    let hasGates = true;
    kind.transistors.forEach(([type, gate, [x1, y1, x2, y2]], i) => {
      const size = Math.min(13, 0.0012 * (x2 - x1) * scale, (0.0018 * (y2 - y1) * scale) / gate.length);
      if (size < LETTERS) hasGates = false;
      if (size < LETTERS || !shown.has(type.toLowerCase())) return;
      const isLit = pick === `net ${gate}` || (pick?.startsWith("device") && kind.fingers.get(Number(pick.split(" ")[1])).includes(i));
      write(gate, (x1 + x2) / 2, (y1 + y2) / 2, true, size, COLORS.layers[type.toLowerCase()], isLit ? "lit" : pick && !part?.devices.has(i) ? "dim" : "");
    });
    if (shown.has("metal1")) {
      kind.places.forEach((place, i) => {
        const name = kind.metal[i];
        if (!place) return;
        const isRail = name === "VDD" || name === "GND";
        const [x, y, vertical] = isRail ? [kind.width * 500, place[1], 0] : place;
        const size = Math.min(18, (isRail ? 0.11 : 0.075) * scale);
        // Small pieces are mostly a contact, and lead to a transistor that has the same name.
        const half = [(0.28 * name.length * size * 1000) / scale, 30];
        const [across, down] = vertical ? half.toReversed() : half;
        const isCovering = kind.shapes[2].some(([a, b, , , c, d]) => Math.min(a, c) < x + across && Math.max(a, c) > x - across && Math.min(b, d) < y + down && Math.max(b, d) > y - down);
        if (isCovering && hasGates && kind.poly.includes(name)) return;
        write(name, x, y, vertical, size, COLORS.layers.metal1, pick === `net ${name}` ? "lit" : pick && !part?.metal.has(i) ? "dim" : "");
      });
    }
    context.restore();
  }

  // The cells at the ends of wires that are lit
  function drawEnds(chip, nets, scale, strength) {
    for (const net of nets) {
      const ends = [...new Set([driverOf(chip, net), ...sinksOf(chip, net).map(({ cell }) => cell)])].filter((cell) => cell >= 0);
      if (ends.length > EDGED) continue;
      drawEdges(chip, ends, scale, LIT, strength);
    }
  }

  // Edges around a few cells, which are at least large enough to find
  function drawEdges(chip, cells, scale, color, strength) {
    context.save();
    context.globalAlpha = strength;
    context.strokeStyle = color;
    context.lineWidth = 1 / scale;
    for (const cell of cells) {
      const { width } = kindOf(chip, cell);
      const [w, h] = [Math.max(width, 4 / scale), Math.max(HEIGHT, 4 / scale)];
      context.strokeRect(chip.x[cell] + (width - w) / 2, chip.y[cell] + (HEIGHT - h) / 2, w, h);
    }
    context.restore();
  }

  // What is below the names and what is lit, with WebGL2
  function drawGl({ chip, box, scale, ratio, look, hinted, ram, near, above, ...rest }) {
    const cells = [];
    if (near || hinted) cellsIn(chip, ...box, (cell) => cells.push(cell));
    surface.draw(chip, {
      ...rest, box, look, hinted, cells, near, shown,
      real: scale * ratio,
      pixel: ratio,
      ram: ram && { box: ram.box, color: mix(COLORS.parts["image RAM"], ram.strength) },
      layers: above.map((layer) => [layer, fade(scale, ...show[layer]), fade(scale, ...CLEAR[layer])]),
      tint: TINT,
      edge: scale >= show.fine ? EDGE : 0,
      line: 1.25,
      bars: stripesOf(chip),
    });
  }

  // The same on the 2D canvas
  function drawFlat({ chip, box, transform, scale, look: { styles, bright, outside, style }, own, hinted, isGate, ram, near, base, gap, above, outer, inner, power }) {
    const cells = styles.map(() => []);
    cellsIn(chip, ...box, (cell) => cells[style[cell]].push(cell));
    context.fillStyle = BACKGROUND;
    context.fillRect(0, 0, ...chip.size);
    if (ram) drawRam(ram.box, ram.strength);
    const drawCells = (some, color, strength) => {
      context.fillStyle = color;
      context.globalAlpha = strength;
      for (const cell of some) context.fillRect(chip.x[cell] + gap, chip.y[cell] + gap, kindOf(chip, cell).width - 2 * gap, HEIGHT - 2 * gap);
    };
    cells.forEach((some, i) => {
      if (!hinted) {
        drawCells(some, styles[i], base);
        return;
      }
      drawCells(some.filter((cell) => !hinted(cell)), styles[i], 0.2);
      drawCells(some.filter(hinted), bright[i], 1 - 0.4 * near);
    });
    context.globalAlpha = 1;
    if (!isGate) {
      const all = cells.flat();
      const layers = new Set(near ? ["metal1", ...above] : above);
      // The ends of vias on Metal 1 fade in with it.
      const viaLayers = scale >= show.fine ? layers : new Set(near ? ["metal1"] : []);
      const { rest, inside: ownMetal } = metalIn(chip, box, own, layers, viaLayers);
      if (near) {
        drawFaded(transform, near, (target) => {
          drawDevices(target, chip, all);
          drawMetal(target, chip, all, rest, ["metal1"]);
          if (!hinted && !own) return;
          // Everything but the cells that stand out, with what is between them
          target.fillStyle = `rgb(0 0 0 / ${hinted ? 0.8 : 0.6})`;
          target.beginPath();
          target.rect(box[0], box[1], box[2] - box[0], box[3] - box[1]);
          cells.forEach((some, i) => {
            for (const cell of some) if (hinted ? hinted(cell) : !outside[i]) target.rect(chip.x[cell], chip.y[cell], kindOf(chip, cell).width, HEIGHT);
          });
          target.fill("evenodd");
        }, Boolean(hinted || own));
      }
      for (const [some, strength] of [[rest, outer], ...(own ? [[ownMetal, inner]] : [])]) {
        for (const layer of above) {
          drawFaded(transform, strength * fade(scale, ...show[layer]), (target) => drawAbove(target, some, layer, scale), scale > CLEAR[layer][0]);
        }
      }
    }
    if (!power) return;
    const { rest, restVias } = stripesOf(chip);
    drawStripes(chip, box, scale, power.stripes);
    // The rings around the chip cover the ends of the stripes.
    drawFaded(transform, power.rings, (target) => drawMetal(target, chip, [], { wires: { power: rest }, holes: { power: restVias } }, ["power"]));
  }

  // Going in, the layers show up from the top: power, the wires over flat cells, and then transistors and
  // Metal 1. The ones on top then turn into outlines in the same order. The wires of what is selected
  // always show, and the rest stay faint around it.
  // chips has each layout to draw, with what tells the cells apart:
  //   chip, left, top   the layout, and where its corner is in µm
  //   styles, style     colors, and which of them each cell has
  //   outside           which of the colors are for cells that aren't in what is selected
  //   nets              [nets, color, strength], for wires that stand out. Without a color, they have those of their layers.
  //   selected, pick    a cell to show by itself, and the net or transistor in it that is lit
  //   marked            a cell to outline
  //   ram               the box of the image RAM, if it has one, and how bright that is
  //   pin               the pin of the chip that is pointed at
  //   hinted            which cells stay bright while the rest are dimmed, as a function
  function draw([x, y, w], chips) {
    const ratio = devicePixelRatio;
    const [width, height] = [canvas.clientWidth, canvas.clientHeight];
    if (!width || !height) return;
    if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
    if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
    context.resetTransform();
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (surface) {
      if (below.width !== canvas.width || below.height !== canvas.height) Object.assign(below, { width: canvas.width, height: canvas.height });
      below.style.opacity = canvas.style.opacity;
      surface.clear();
    }
    const scale = width / w;
    const real = scale * ratio;
    const [pinned, powered, near, detail] = [PINS, show.power, DEVICES, DETAIL].map((range) => fade(scale, ...range));
    for (const { chip, left, top, styles, bright, outside, style, nets = [], own, few, selected, pick, marked, hinted, ram, pin } of chips) {
      const box = [x - left, y - top, x - left + w, y - top + height / scale];
      if (box[2] < 0 || box[3] < 0 || box[0] > chip.size[0] || box[1] > chip.size[1]) continue;
      const transform = [real, 0, 0, real, -box[0] * real, -box[1] * real];
      const isGate = selected !== undefined;
      const strength = powered * (own || hinted ? 0.4 : 1); // of the power wires
      context.setTransform(...transform);
      (surface ? drawGl : drawFlat)({
        chip, box, transform, scale, ratio, look: { styles, bright, outside, style }, own: isGate ? null : own, hinted, isGate,
        ram: ram && { box: ram.box, strength: ram.strength * (isGate ? 1 - 0.75 * detail : 1) },
        near: isGate ? 0 : near,
        base: isGate ? 1 - 0.5 * detail : 1 - 0.6 * near - 0.2 * fade(scale, ...CLEAR.metal2),
        gap: scale >= OUTLINES ? 0.5 / scale : 0,
        above: isGate ? [] : ABOVE.filter((layer) => shown.has(layer) && fade(scale, ...show[layer])),
        outer: own || hinted ? DIM : OVER + (1 - OVER) * near,
        inner: hinted ? DIM : 0.8,
        power: powered && !isGate && shown.has("power") ? { stripes: strength, rings: powered, clear: fade(scale, ...CLEAR.power) } : null,
      });
      if (powered && !isGate && shown.has("power")) drawPowerNames(chip, box, scale, ratio, strength);
      const lit = nets.filter(([some, color]) => color === LIT && some.length);
      for (const [some, color, amount] of nets) if (color !== LIT) drawNets(chip, some, color, scale, amount);
      if (pin || lit.length) {
        context.fillStyle = `rgb(0 0 0 / ${isGate ? 0.4 : 0.7})`;
        context.fillRect(0, 0, ...chip.size);
      }
      for (const [some, , amount] of lit) {
        drawNets(chip, some, LIT, scale, amount);
        drawEnds(chip, some, scale, amount);
      }
      if (few && scale < 8) drawEdges(chip, few, scale, "#fff", 0.8 * (1 - fade(scale, 6, 8)));
      if (isGate) {
        const place = [chip.x[selected], chip.y[selected], kindOf(chip, selected).width, HEIGHT];
        if (detail) drawSelected(chip, selected, pick, scale, ratio, box);
        context.globalAlpha = 1 - detail;
        context.fillStyle = bright[style[selected]];
        if (detail < 1) context.fillRect(...place);
        context.globalAlpha = 1;
        // Wires also show over the cell, up to the pin that they go to.
        context.save();
        context.beginPath();
        context.rect(...place);
        context.clip();
        for (const [some, color, amount] of nets) drawNets(chip, some, color, scale, 0.45 * amount);
        context.restore();
      }
      if (!isGate && (pinned || pin)) drawPins(chip, box, scale, ratio, pin ? 1 : pinned, pin);
      const outlined = isGate && detail ? undefined : selected ?? marked;
      if (outlined !== undefined) {
        context.strokeStyle = "#fff";
        context.lineWidth = 2 / scale;
        context.strokeRect(chip.x[outlined], chip.y[outlined], kindOf(chip, outlined).width, HEIGHT);
      }
    }
  }

  return {
    draw,
    shown,
    toggle: (layer) => shown[shown.has(layer) ? "delete" : "add"](layer),
    // The pixels per µm that each layer shows up from
    get from() { return { metal1: NEAR, ...Object.fromEntries(UPPER.map((layer) => [layer, show[layer][0]])) }; },
  };
}
