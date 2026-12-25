// Every cell and wire of the layouts, from the files that extract_gates.py, extract_adders.py, and
// extract_states.py make. Positions are in µm from the top left corner of the chip.

import { FILES } from "./cnn-files.js"; // where the data is, which the build makes

export const HEIGHT = 1.4; // of a cell
export const SITE = 0.19; // that the widths of cells are multiples of
const WIRE = 0.0025; // units of the wires
export const WIDTHS = [0.065, 0.07, 0.07, 0.14, 0.14, 0.14, 0.4, 0.4, 0.8, 0.8]; // of wires on each metal
const BIN = 8; // size of the squares that wires are sorted into
const CLOCK_PINS = ["CK", "RN", "SN"];
const PATIENCE = 10000; // ms that a worker has to read a layout, which takes one about 0.2 s on a desktop

const loaded = new Map();
export function resetCache() {
  loaded.clear();
}
function once(name, load) {
  if (!loaded.has(name)) {
    const file = fetch(FILES[name])
      .then((r) => (r.ok ? load(r) : Promise.reject(new Error(`${name}: ${r.status}`))));
    file.catch(() => loaded.delete(name));
    loaded.set(name, file);
  }
  return loaded.get(name);
}

export const loadLibrary = () => once("cnn-cells.json", async (r) => {
  const { cells, fillers, vias } = await r.json();
  const kinds = Object.entries(cells).map(([name, cell]) => ({
    ...cell,
    name,
    width: cell.width / 1000,
    register: name.startsWith("DFF"),
    pinNames: [...Object.keys(cell.pins), ...CLOCK_PINS.filter((pin) => !(pin in cell.pins))],
  }));
  return { kinds, fillers: Object.values(fillers).map((filler) => ({ ...filler, width: filler.width / 1000 })), vias };
});

export const loadChip = (version) => once(`cnn-${version}.bin`, async (r) => {
  const reader = startWorker("./cnn-gates-worker.js"); // while the file downloads
  try {
    const [{ kinds, vias }, file] = await Promise.all([loadLibrary(), r.arrayBuffer()]);
    const needed = kinds.map(({ width, register }) => ({ width, register }));
    const chip = (await reader?.read({ file, kinds: needed, viaKinds: vias.length })) ?? (await unpack(file, kinds));
    return finish(chip, kinds);
  } finally {
    reader?.stop();
  }
});

// A worker that answers one message, or null if there can't be one. It reads null if it fails or doesn't answer.
export function startWorker(path) {
  let worker;
  try {
    worker = new Worker(new URL(path, import.meta.url), { type: "module" });
  } catch {
    return null; // Some browsers don't have workers or don't allow them.
  }
  let timer = 0;
  let settle;
  const answer = new Promise((resolve) => { settle = resolve; });
  worker.onmessage = ({ data }) => settle(data);
  worker.onerror = () => settle(null);
  worker.onmessageerror = () => settle(null);
  return {
    read(message) {
      // A script that doesn't finish downloading, or a worker that the browser ended, has no event.
      timer = setTimeout(settle, PATIENCE, null);
      try {
        worker.postMessage(message);
      } catch {
        settle(null);
      }
      return answer;
    },
    stop() {
      clearTimeout(timer);
      worker.terminate();
    },
  };
}

export const loadAdders = () => once("cnn-adders.json", (r) => r.json());

// What each state of the state machines controls, as { version: { machine: { state: its cells } } }
export const loadStates = () => once("cnn-states.json", async (r) => {
  const cellsOf = (steps) => {
    let cell = 0;
    return new Set(steps.map((step) => { cell += step; return cell; }));
  };
  const each = (object, change) => Object.fromEntries(Object.entries(object).map(([key, value]) => [key, change(value)]));
  const { gates, ...versions } = await r.json(); // gates is only for the tests
  return each(versions, (machines) => each(machines, (states) => each(states, cellsOf)));
});

// Read the file of a layout. This is only data, so that a worker can send it, and finish() adds the rest.
// The numbers are in the order that pack() in extract_gates.py describes.
export async function unpack(file, kinds) {
  const bytes = new Uint8Array(await new Response(new Blob([file]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  const start = 4 + new DataView(bytes.buffer).getUint32(0, true);
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(4, start)));
  const { cells: count, nets, pins, wires, vias, origin, groups, signals } = header;
  let at = start;
  const next = () => {
    let value = 0;
    let shift = 0;
    let byte;
    do {
      byte = bytes[at++];
      value |= (byte & 127) << shift;
      shift += 7;
    } while (byte > 127);
    return value;
  };
  const signed = () => {
    const value = next();
    return value & 1 ? -((value + 1) >> 1) : value >> 1;
  };

  const chip = {
    count, signals, size: header.size, origin,
    groups: groups.map(([part, block, stage, lane]) => ({ part, block, stage, lane })),
    ports: header.ports,
    power: header.power, // the rings and stripes above everything, the vias on them, and what is below those
    patches: header.patches, // small pieces of metal on wires
    block: header.block ?? null, // the image RAM, as x, y, width, and height
    places: header.places.map(([name, x, y, net, metal]) => ({ name, x, y, net, metal })), // of the pins of the chip
    ram: new Set(header.ram), // the nets that go to the image RAM
    rails: Array.from({ length: header.rails }, () => [next() * WIRE, next() * WIRE, next() * WIRE, next() * WIRE]),
    x: new Float32Array(count),
    y: new Float32Array(count),
    kind: new Uint8Array(count),
    turn: new Uint8Array(count),
    group: new Uint16Array(count),
    bit: new Int8Array(count),
    signal: new Int32Array(count).fill(-1),
    rows: [0], // the first cell in each row
    port: new Int32Array(nets),
    driven: new Uint8Array(nets),
    firstPin: new Int32Array(nets + 1),
    firstWire: new Int32Array(nets + 1),
    firstVia: new Int32Array(nets + 1),
    pinCell: new Int32Array(pins),
    pinName: new Uint8Array(pins),
    pinNet: new Int32Array(pins),
    wire: { code: new Uint8Array(wires), flush: new Uint8Array(wires), x: new Float32Array(wires), y: new Float32Array(wires), length: new Float32Array(wires) },
    via: { code: new Uint8Array(vias), x: new Float32Array(vias), y: new Float32Array(vias) },
  };

  let site = 0;
  let registers = 0;
  for (let i = 0; i < count; i += 1) {
    const down = next();
    for (let n = 0; n < down; n += 1) chip.rows.push(i);
    site = next() + (down ? 0 : site);
    const type = next();
    chip.x[i] = origin[0] + site * SITE;
    chip.y[i] = origin[1] + (chip.rows.length - 1) * HEIGHT;
    chip.kind[i] = type >> 2;
    chip.turn[i] = type & 3;
    chip.group[i] = next();
    chip.bit[i] = next() - 1;
    if (kinds[type >> 2].register) chip.signal[i] = registers++;
  }
  chip.rows.push(count);

  let cell = 0;
  let pin = 0;
  let wire = 0;
  let via = 0;
  let x = 0;
  let y = 0;
  for (let net = 0; net < nets; net += 1) {
    const [pinEnd, wireEnd, viaEnd] = [pin + next(), wire + next(), via + next()];
    chip.port[net] = next() - 1;
    chip.driven[net] = next();
    for (; pin < pinEnd; pin += 1) {
      cell += signed();
      chip.pinCell[pin] = cell;
      chip.pinName[pin] = next();
      chip.pinNet[pin] = net;
    }
    for (; wire < wireEnd; wire += 1) {
      const code = next();
      chip.wire.code[wire] = code & 31;
      chip.wire.flush[wire] = code >> 5; // bits for the ends that it doesn't go past by half of its width
      x += signed();
      y += signed();
      chip.wire.x[wire] = x * WIRE;
      chip.wire.y[wire] = y * WIRE;
      chip.wire.length[wire] = next() * WIRE;
    }
    for (; via < viaEnd; via += 1) {
      chip.via.code[via] = next();
      x += signed();
      y += signed();
      chip.via.x[via] = x * WIRE;
      chip.via.y[via] = y * WIRE;
    }
    chip.firstPin[net + 1] = pin;
    chip.firstWire[net + 1] = wire;
    chip.firstVia[net + 1] = via;
  }
  chip.cellPins = index(count, pins, (add) => { for (let i = 0; i < pins; i += 1) add(chip.pinCell[i], i); });
  chip.across = Math.ceil(chip.size[0] / BIN);
  return chip;
}

function finish(chip, kinds) {
  chip.kinds = kinds;
  chip.pinsOf = listsOf(chip.cellPins);
  // Only the 2D canvas needs these, so they aren't made until then.
  chip.wiresIn = lazily(() => wireIndex(chip));
  chip.viasIn = lazily(() => {
    const { x, y } = chip.via;
    return listsOf(index(chip.across * Math.ceil(chip.size[1] / BIN), x.length, (add) => {
      for (let i = 0; i < x.length; i += 1) add(binAt(y[i], chip.size[1]) * chip.across + binAt(x[i], chip.size[0]), i);
    }));
  });
  return chip;
}

// A function that isn't made until it is called
function lazily(make) {
  let made = null;
  return (...values) => {
    made ??= make();
    return made(...values);
  };
}

// Lists of numbers for each key, in one array
function index(keys, total, each) {
  const first = new Int32Array(keys + 1);
  each((key) => { first[key + 1] += 1; });
  for (let i = 0; i < keys; i += 1) first[i + 1] += first[i];
  const items = new Int32Array(total || first[keys]);
  const filled = first.slice();
  each((key, item) => { items[filled[key]++] = item; });
  return { first, items };
}
const listsOf = ({ first, items }) => (key) => items.subarray(first[key], first[key + 1]);

// The wires in each square that are on Metal 1, 2, 3, or everything above that as 4. This is like index(),
// but without a function call for each wire, which takes over twice as long.
function wireIndex({ wire: { code, x, y, length }, size, across }) {
  const first = new Int32Array(4 * across * Math.ceil(size[1] / BIN) + 1);
  let items = null;
  let filled = null;
  for (const isCounting of [true, false]) {
    for (let i = 0; i < code.length; i += 1) {
      const vertical = code[i] & 1;
      const layer = Math.min(code[i] >> 1, 4) - 1;
      const [left, top] = [binAt(x[i], size[0]), binAt(y[i], size[1])];
      const right = vertical ? left : binAt(x[i] + length[i], size[0]);
      const bottom = vertical ? binAt(y[i] + length[i], size[1]) : top;
      for (let row = top; row <= bottom; row += 1) {
        for (let column = left; column <= right; column += 1) {
          const key = 4 * (row * across + column) + layer;
          if (isCounting) first[key + 1] += 1;
          else items[filled[key]++] = i;
        }
      }
    }
    if (!isCounting) break;
    for (let key = 1; key < first.length; key += 1) first[key] += first[key - 1];
    items = new Int32Array(first.at(-1));
    filled = first.slice();
  }
  return (bin, layer) => items.subarray(first[4 * bin + layer - 1], first[4 * bin + layer]);
}

const binAt = (value, size) => Math.min(Math.ceil(size / BIN) - 1, Math.max(0, Math.floor(value / BIN)));

// The squares that a box touches
export function bins(chip, x1, y1, x2, y2) {
  const [left, right] = [binAt(x1, chip.size[0]), binAt(x2, chip.size[0])];
  const list = [];
  for (let row = binAt(y1, chip.size[1]); row <= binAt(y2, chip.size[1]); row += 1) {
    for (let column = left; column <= right; column += 1) list.push(row * chip.across + column);
  }
  return list;
}

// Call back with each cell that is at least partly in a box. Cells are in order of x in each row.
export function cellsIn(chip, x1, y1, x2, y2, each) {
  const rows = chip.rows.length - 1;
  const last = Math.min(rows - 1, Math.floor((y2 - chip.origin[1]) / HEIGHT));
  for (let row = Math.max(0, Math.floor((y1 - chip.origin[1]) / HEIGHT)); row <= last; row += 1) {
    let low = chip.rows[row];
    let high = chip.rows[row + 1];
    while (low < high) {
      const mid = (low + high) >> 1;
      if (chip.x[mid] + chip.kinds[chip.kind[mid]].width < x1) low = mid + 1;
      else high = mid;
    }
    for (; low < chip.rows[row + 1] && chip.x[low] <= x2; low += 1) each(low);
  }
}

// The cell at a point, or the closest one beside it in a gap
export function cellAt(chip, x, y) {
  let best = -1;
  let least = 1;
  cellsIn(chip, x - least, y, x + least, y, (cell) => {
    const away = Math.max(chip.x[cell] - x, x - chip.x[cell] - chip.kinds[chip.kind[cell]].width, 0);
    if (away < least) [best, least] = [cell, away];
  });
  return best;
}

export const kindOf = (chip, cell) => chip.kinds[chip.kind[cell]];
export const groupOf = (chip, cell) => chip.groups[chip.group[cell]];

// The cell that drives a net, or -1
export const driverOf = (chip, net) => (chip.driven[net] ? chip.pinCell[chip.firstPin[net]] : -1);

// The pins of a cell, with their nets
export function pinsOf(chip, cell) {
  return Array.from(chip.pinsOf(cell), (pin) => {
    const net = chip.pinNet[pin];
    return { name: kindOf(chip, cell).pinNames[chip.pinName[pin]], net, output: chip.driven[net] === 1 && pin === chip.firstPin[net] };
  }).sort((a, b) => a.output - b.output || (a.name < b.name ? -1 : 1));
}

// What a net goes to, as cells and the names of their pins
export function sinksOf(chip, net) {
  const sinks = [];
  for (let pin = chip.firstPin[net] + chip.driven[net]; pin < chip.firstPin[net + 1]; pin += 1) {
    const cell = chip.pinCell[pin];
    sinks.push({ cell, pin: kindOf(chip, cell).pinNames[chip.pinName[pin]] });
  }
  return sinks;
}

// The metal that a wire is on, then its x, y, width, and height. Most go past their ends by half of their width.
export function wireBox({ wire }, i) {
  const metal = wire.code[i] >> 1;
  const wide = WIDTHS[metal - 1];
  const before = wire.flush[i] & 1 ? 0 : wide / 2;
  const long = wire.length[i] + before + (wire.flush[i] & 2 ? 0 : wide / 2);
  const [x, y] = [wire.x[i], wire.y[i]];
  return wire.code[i] & 1 ? [metal, x - wide / 2, y - before, wide, long] : [metal, x - before, y - wide / 2, long, wide];
}

export const layerOf = (metal) => `metal${Math.min(metal, 4)}`;
export const isLow = ([, y]) => y > HEIGHT * 500; // where the NMOS transistors and diffusion are

// The net of each wire, via, or pin, from the first one of each net
export function ownersOf(first) {
  const nets = new Int32Array(first.at(-1));
  for (let net = 0; net < first.length - 1; net += 1) nets.fill(net, first[net], first[net + 1]);
  return nets;
}

export const isClock = (pin) => CLOCK_PINS.includes(pin);

// Everything between a register and the ones before it. Some signals come from outside.
export function feeding(chip, register) {
  const gates = new Set();
  const registers = new Set();
  const nets = new Set();
  let outside = 0;
  const left = [register];
  while (left.length) {
    for (const { name, net, output } of pinsOf(chip, left.pop())) {
      if (output || nets.has(net) || isClock(name)) continue;
      nets.add(net);
      const source = driverOf(chip, net);
      if (source < 0) outside += 1;
      else if (kindOf(chip, source).register) registers.add(source);
      else if (!gates.has(source)) {
        gates.add(source);
        left.push(source);
      }
    }
  }
  return { gates, registers, nets, outside };
}
