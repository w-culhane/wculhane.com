// Draws the inside of standard cells (diffusion, poly, transistors, contacts, Metal 1, and labels)
// onto a 2D canvas, and probes what lies under a point inside a cell.
import { contains, middleOf } from "./cnn-cell.js";
import { COLORS } from "./cnn-colors.js";
import { HEIGHT, isLow, kindOf } from "./cnn-gates.js";
import { BACKGROUND, LIT } from "./cnn-shades.js";

// Cells can be flipped both ways, and this goes either to or from that.
export const turned = (kind, turn, x, y) => [turn & 2 ? kind.width * 1000 - x : x, turn & 1 ? HEIGHT * 1000 - y : y];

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

export function createCellRenderer({ context, font, shown, edge, namesScale, lettersMin, contactColor }) {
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

  function drawContacts(kind, turn, contacts) {
    const path = polygons(kind, turn, contacts);
    context.fillStyle = contactColor;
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
    context.lineWidth = 2 * edge;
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
      if (size < lettersMin) hasGates = false;
      if (size < lettersMin || !shown.has(type.toLowerCase())) return;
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
      context.fillRect(-edge, -0.1, kind.width + 2 * edge, HEIGHT + 0.2);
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
    if (scale >= namesScale) drawNames(chip, cell, pick, part, scale, ratio, box);
  }

  return { shapesOf, drawSelected };
}
