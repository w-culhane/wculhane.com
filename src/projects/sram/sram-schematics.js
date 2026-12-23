// The schematics on the SRAM page, and the devices in each
import { svg } from "/js/dom.js";
import { CIRCUIT_FOCUS, CIRCUIT_HEIGHT } from "./sram-meta.js";

// Schematic symbols. Coordinates are the center of each device.

class Schematic {
  constructor(h, label) {
    this.root = svg("svg", { class: "fig schematic", viewBox: `0 0 500 ${h}`, role: "img", "aria-label": label });
    this.at = this.root;
  }

  line(d, cls = "sch") {
    this.at.append(svg("path", { d, class: cls }));
  }

  text(x, y, content, anchor = "middle", cls = "muted") {
    const t = svg("text", { x, y, class: cls, "text-anchor": anchor });
    t.textContent = content;
    this.at.append(t);
  }

  // Everything drawn inside highlights together, along with its transistors in the layout.
  device(key, x, y, width, height, draw) {
    this.at = svg("g", { class: "net", "data-net": `device ${key}` });
    this.root.append(this.at);
    this.at.append(svg("rect", { x, y, width, height, class: "area" }));
    draw();
    this.at = this.root;
  }

  // Vertical channel from y-20 to y+20, gate lead ending 30 to one side.
  fet(key, x, y, side, p) {
    const s = side === "right" ? 1 : -1;
    this.device(key, s > 0 ? x - 6 : x - 24, y - 18, 30, 36, () => {
      this.line(`M${x} ${y - 20}V${y - 9}H${x + 8 * s}V${y + 9}H${x}V${y + 20}M${x + 13 * s} ${y - 10}V${y + 10}`, p ? "sch pmos" : "sch nmos");
      if (p) this.at.append(svg("circle", { cx: x + 18.5 * s, cy: y, r: 5, class: "sch pmos" }));
      this.line(`M${x + (p ? 23.5 : 13) * s} ${y}H${x + 30 * s}`);
    });
  }

  // Horizontal channel from x-22 to x+22, gate lead ending 28 above or below.
  pass(key, x, y, side, p) {
    const s = side === "below" ? 1 : -1;
    this.device(key, x - 18, s > 0 ? y - 6 : y - 24, 36, 30, () => {
      this.line(`M${x - 22} ${y}H${x - 9}V${y + 8 * s}H${x + 9}V${y}H${x + 22}M${x - 10} ${y + 13 * s}H${x + 10}`, p ? "sch pmos" : "sch nmos");
      if (p) this.at.append(svg("circle", { cx: x, cy: y + 18.5 * s, r: 5, class: "sch pmos" }));
      this.line(`M${x} ${y + (p ? 23.5 : 13) * s}V${y + 28 * s}`);
    });
  }

  inverter(key, x, y) {
    this.device(key, x - 15, y - 14, 32, 28, () => {
      this.line(`M${x - 14} ${y - 13}V${y + 13}L${x + 9} ${y}z`);
      this.at.append(svg("circle", { cx: x + 12.5, cy: y, r: 3.5, class: "sch" }));
    });
  }

  vdd(x, y) { this.net("VDD", `M${x} ${y}V${y - 10}M${x - 10} ${y - 10}H${x + 10}`); }

  gnd(x, y) { this.net("GND", `M${x} ${y}V${y + 8}M${x - 10} ${y + 8}H${x + 10}M${x - 6} ${y + 12}H${x + 6}M${x - 2} ${y + 16}H${x + 2}`); }

  // A wire that can be highlighted. Dots are [x, y]; labels are [x, y, anchor, text].
  net(name, d, dots = [], labels = []) {
    const g = svg("g", { class: "net", "data-net": name });
    g.append(svg("path", { d, class: "grab" }), svg("path", { d, class: "sch" }));
    for (const [cx, cy] of dots) g.append(svg("circle", { cx, cy, r: 3, class: "dot" }));
    for (const [x, y, anchor, content] of labels) {
      const t = svg("text", { x, y, "text-anchor": anchor || "middle", class: "strong" });
      t.textContent = content || name;
      g.append(t);
    }
    this.root.append(g);
  }
}

function bitCell() {
  const s = new Schematic(CIRCUIT_HEIGHT.cell, "Schematic of the 8T bit cell: two cross-coupled inverters, two write access transistors, and a two-transistor read stack.");
  s.fet("PL", 165, 95, "right", true);
  s.fet("NL", 165, 205, "right");
  s.fet("PR", 255, 95, "left", true);
  s.fet("NR", 255, 205, "left");
  s.pass("M4", 95, 150, "above");
  s.pass("M5", 315, 150, "above");
  s.fet("RA", 432, 110, "left");
  s.fet("RD", 432, 172, "left");
  s.net("stack", "M432 130V152");
  s.vdd(165, 75);
  s.vdd(255, 75);
  s.gnd(165, 225);
  s.gnd(255, 225);
  s.gnd(432, 192);
  s.net("RWL0", "M46 16H402V110", [], [[40, 21, "end", "RWL"]]);
  s.net("WWL0", "M46 36H315V122M95 36V122", [[95, 36]], [[40, 41, "end", "WWL"]]);
  s.net("WBLn0", "M73 150H54V240", [], [[54, 257, "middle", "WBLn"]]);
  s.net("WBL0", "M337 150H356V240", [], [[356, 257, "middle", "WBL"]]);
  s.net("RBLn0", "M432 90V76H474V240", [], [[474, 257, "middle", "RBLn"]]);
  s.net("Qn", "M165 115V185M117 150H165M165 168H225M225 95V205", [[165, 150], [165, 168], [225, 168]], [[158, 180, "end"]]);
  s.net("Q", "M255 115V185M255 150H293M195 95V205M195 132H255M255 172H276V228H384V172H402", [[255, 132], [255, 150], [195, 132], [255, 172]], [[262, 128, "start"]]);
  s.text(95, 174, "M4");
  s.text(315, 174, "M5");
  return s.root;
}

function rowDecoder() {
  const s = new Schematic(CIRCUIT_HEIGHT.row_decoder_write, "Schematic of one write word line: a clocked PMOS pulls it up, three NMOS transistors pull it down, and a pass transistor connects it when writes are enabled.");
  s.fet("PU", 92, 74, "left", true);
  s.vdd(92, 54);
  s.net("CLK", "M50 74H62", [], [[46, 79, "end"]]);
  [3, 2, 1].forEach((bit, i) => {
    const x = 165 + i * 80;
    s.fet(`N${bit}`, x, 150, "left");
    s.gnd(x, 170);
    s.net(`AW${bit}`, `M${x - 30} 150V212`, [], [[x - 30, 229]]);
  });
  s.net("WWL0in", "M92 94V120H378M165 120V130M245 120V130M325 120V130", [[165, 120], [245, 120], [325, 120]]);
  s.pass("PP", 400, 120, "above", true);
  s.fet("ND", 446, 150, "left");
  s.gnd(446, 170);
  s.net("WENB", "M400 92V76M416 150H410V212", [], [[400, 68], [410, 229]]);
  s.net("WWL0", "M422 120H494M446 120V130", [[446, 120]], [[494, 110, "end"]]);
  return s.root;
}

function writeColumn() {
  const s = new Schematic(CIRCUIT_HEIGHT.full_write_col_decoder_power, "Schematic of the write column decoder for one column: write data and its inverse each go through two pass gates to a bit line, which a PMOS pulls up when the column is not selected.");
  for (const [y, name, side] of [[92, "WBLn0", "n"], [224, "WBL0", "t"]]) {
    s.net("DW0", `M44 ${y}H62`, [], [[40, y + 5, "end"]]);
    s.inverter(`I1${side}`, 76, y);
    if (side === "n") {
      s.net("WBLn0drv", `M92 ${y}H190`);
    } else {
      s.net("DW0inv", `M92 ${y}H112`);
      s.inverter("I2t", 126, y);
      s.net("WBL0drv", `M142 ${y}H190`);
    }
    s.pass(`WP${side}`, 212, y, "above", true);
    s.pass(`WP${side}`, 212, y, "below");
    s.net(`${name}mid`, `M234 ${y}H288`);
    s.pass(`AP${side}`, 310, y, "above", true);
    s.pass(`AP${side}`, 310, y, "below");
    s.net("WENB", `M212 ${y - 28}V${y - 34}`, [], [[212, y - 40]]);
    s.net("WENBn", `M212 ${y + 28}V${y + 34}`, [], [[212, y + 48]]);
    s.net("AW0", `M310 ${y - 28}V${y - 34}`, [], [[310, y - 40]]);
    s.net("AWn0", `M310 ${y + 28}V${y + 34}`, [], [[310, y + 48]]);
    s.fet(`PU${side}`, 372, y - 42, "right", true);
    s.vdd(372, y - 62);
    s.net("AWn0", `M402 ${y - 42}H414`, [], [[418, y - 37, "start"]]);
    s.net(name, `M332 ${y}H440M372 ${y - 22}V${y}`, [[372, y]], [[446, y + 5, "start"]]);
  }
  return s.root;
}

function readColumn() {
  const s = new Schematic(CIRCUIT_HEIGHT.full_read_col_decoder, "Schematic of the read path for output bit 0: precharge, inverter, and two pass transistors that select column 0 or 2.");
  s.fet("PRE", 110, 62, "left", true);
  s.vdd(110, 42);
  s.net("CLKn", "M66 62H80", [], [[62, 67, "end"]]);
  s.net("RBLn0", "M56 104H152M110 82V104", [[110, 104]], [[50, 109, "end"]]);
  s.inverter("INV", 166, 104);
  s.net("RBL0", "M182 104H268", [], [[222, 97]]);
  s.pass("MUX0", 290, 104, "above");
  s.net("ARn0", "M290 76V60", [], [[290, 52]]);
  s.net("RBL2", "M182 188H268", [], [[176, 193, "end"]]);
  s.pass("MUX2", 290, 188, "above");
  s.net("AR0", "M290 160V152", [], [[290, 146]]);
  s.net("RD0", "M312 104H440M312 188H350V104", [[350, 104]], [[446, 109, "start"]]);
  return s.root;
}

// Word lines run vertically and bit lines horizontally, as in the layout.
function matrix() {
  const s = new Schematic(CIRCUIT_HEIGHT.matrix, "Diagram of the bit cell matrix: eight word lines with four cells on each, joined by read and write word lines and three bit lines per column.");
  const at = (row) => 98 + (7 - row) * 52;
  for (let row = 0; row < 8; row++) {
    const x = at(row);
    s.net(`WWL${row}`, `M${x - 8} 30V262`);
    s.net(`RWL${row}`, `M${x + 8} 30V262`);
    s.text(x, 20, String(row), "middle", "strong");
  }
  s.text(2, 20, "word line", "start");
  for (let col = 0; col < 4; col++) {
    const y = 62 + col * 58;
    s.net(`WBLn${col}`, `M50 ${y - 10}H494`);
    s.net(`WBL${col}`, `M50 ${y}H494`);
    s.net(`RBLn${col}`, `M50 ${y + 10}H494`);
    s.text(42, y + 5, `col ${col}`, "end", "strong");
    for (let row = 0; row < 8; row++) {
      const g = svg("g", { class: "net", "data-net": `cell ${row} ${col}` });
      g.append(svg("rect", { x: at(row) - 16, y: y - 18, width: 32, height: 36, class: "cell" }));
      s.root.append(g);
    }
  }
  return s.root;
}

function flipFlop() {
  const s = new Schematic(CIRCUIT_HEIGHT.dflipflop, "Schematic of the flip-flop: two latches in series, enabled on opposite clock levels.");
  for (const [key, x] of [["L1", 168], ["L2", 326]]) {
    s.device(key, x, 24, 82, 84, () => {
      s.at.append(svg("rect", { x, y: 24, width: 82, height: 84, class: "sch" }));
      s.text(x + 41, 71, "latch");
      s.text(x + 7, 48, "D", "start");
      s.text(x + 75, 48, "Q", "end");
      s.text(x + 7, 97, "E", "start");
    });
  }
  s.net("RD0", "M56 43H168", [], [[50, 48, "end"]]);
  s.net("FFmid", "M250 43H326");
  s.net("DR0", "M408 43H452", [], [[458, 48, "start"]]);
  s.net("CLK", "M56 158H76", [], [[50, 163, "end"]]);
  s.inverter("I1", 90, 158);
  s.net("FFen1", "M106 158H214M138 158V92H168", [[138, 158]]);
  s.inverter("I2", 228, 158);
  s.net("FFen2", "M244 158H296V92H326");
  return s.root;
}

// One latch, as four NANDs with their inputs and outputs named instead of wired together.
// Each is [gate, x, y, input A, input B, output, the input whose NMOS is at the output].
const NANDS = [
  ["S", 0, 0, ["RD0", "D"], ["FFen1", "E"], ["FFsn", "Sn"], "B"],
  ["R", 0, 196, ["FFsn", "Sn"], ["FFen1", "E"], ["FFrn", "Rn"], "B"],
  ["Q", 256, 0, ["FFsn", "Sn"], ["FFqn", "Qn"], ["FFmid", "Q"], "A"],
  ["N", 256, 196, ["FFmid", "Q"], ["FFrn", "Rn"], ["FFqn", "Qn"], "B"],
];

function latch() {
  const s = new Schematic(CIRCUIT_HEIGHT.latch, "Schematic of the latch: four NAND gates, each with two PMOS in parallel and two NMOS in series.");
  for (const [gate, x, y, a, b, [out, label], top] of NANDS) {
    const input = ([name, text], at, level) => s.net(name, `M${at - 34} ${level}H${at - 30}`, [], [[at - 38, level + 5, "end", text]]);
    const [upper, lower] = top === "A" ? [a, b] : [b, a];
    s.fet(`${gate}PA`, x + 72, y + 45, "left", true);
    s.fet(`${gate}PB`, x + 154, y + 45, "left", true);
    s.vdd(x + 72, y + 25);
    s.vdd(x + 154, y + 25);
    s.fet(`${gate}T`, x + 154, y + 98, "left");
    s.fet(`${gate}B`, x + 154, y + 138, "left");
    s.gnd(x + 154, y + 158);
    input(a, x + 72, y + 45);
    input(b, x + 154, y + 45);
    input(upper, x + 154, y + 98);
    input(lower, x + 154, y + 138);
    s.net(`FFmid${gate}`, `M${x + 154} ${y + 117}V${y + 119}`);
    s.net(out, `M${x + 72} ${y + 65}V${y + 78}H${x + 194}M${x + 154} ${y + 65}V${y + 78}`, [[x + 154, y + 78]], [[x + 200, y + 83, "start", label]]);
  }
  return s.root;
}

function inverter() {
  const s = new Schematic(CIRCUIT_HEIGHT.inverter, "Schematic of an inverter: a PMOS to power and an NMOS to ground.");
  s.fet("P", 250, 45, "left", true);
  s.fet("N", 250, 105, "left");
  s.vdd(250, 25);
  s.gnd(250, 125);
  s.net("CLK", "M170 75H220M220 45V105", [[220, 75]], [[164, 80, "end", "in"]]);
  s.net("FFen1", "M250 65V85M250 75H330", [[250, 75]], [[336, 80, "start", "out"]]);
  return s.root;
}

const INVERTER = "inverter: 4-fin PMOS, 2-fin NMOS";
const drivers = (side) => ({
  [`I1${side}`]: INVERTER,
  [`WP${side}`]: "pass gate, 4-fin PMOS and 2-fin NMOS: on when writes are enabled",
  [`AP${side}`]: "pass gate, 4-fin PMOS and 2-fin NMOS: on when AW0 is 0",
  [`PU${side}`]: "pull-up PMOS, 4 fins: on when AW0 is 1",
});

// One circuit from each block, shown beside its schematic. The picture covers the devices
// listed in focus, or all of them.
export const CIRCUITS = {
  cell: {
    label: "Layout of one bit cell",
    draw: bitCell,
    note: "The cell at word line 0, column 0.",
    devices: {
      PL: "pull-up PMOS, 4 fins",
      NL: "pull-down NMOS, 4 fins",
      PR: "pull-up PMOS, 4 fins",
      NR: "pull-down NMOS, 4 fins",
      M4: "M4: write access NMOS, 4 fins",
      M5: "M5: write access NMOS, 4 fins",
      RA: "read access NMOS, 2 fins",
      RD: "read pull-down NMOS, 2 fins: on when Q is 1",
    },
  },
  matrix: {
    label: "Layout of the bit cell matrix",
    draw: matrix,
    note: "All 32 cells.",
    devices: {},
  },
  row_decoder_write: {
    label: "Layout of the write row decoder for one word line",
    draw: rowDecoder,
    note: "Write word line 0, one of eight. The others use the inverse of some address bits.",
    devices: {
      PU: "clocked pull-up PMOS, 2 fins",
      ...Object.fromEntries([1, 2, 3].map((b) => [`N${b}`, `pull-down NMOS, 2 fins: on when AW${b} is 1`])),
      PP: "pass PMOS, 4 fins: on when writes are enabled",
      ND: "pull-down NMOS, 2 fins: keeps the word line low when writes are disabled",
    },
  },
  full_write_col_decoder_power: {
    label: "Layout of the write column decoder for one column",
    draw: writeColumn,
    note: "Column 0, one of four, in the copy next to the bit cells.",
    focus: CIRCUIT_FOCUS.full_write_col_decoder_power,
    devices: { ...drivers("n"), ...drivers("t"), I2t: INVERTER },
  },
  full_read_col_decoder: {
    label: "Layout of the read column decoder for one column",
    draw: readColumn,
    note: "The path to output bit 0. Bit 1 uses columns 1 and 3.",
    focus: CIRCUIT_FOCUS.full_read_col_decoder,
    devices: {
      PRE: "precharge PMOS, 4 fins: on while the clock is high",
      INV: INVERTER,
      MUX0: "pass NMOS, 2 fins: on when AR0 is 0",
      MUX2: "pass NMOS, 2 fins: on when AR0 is 1",
    },
  },
  dflipflop: {
    label: "Layout of one output flip-flop",
    draw: flipFlop,
    note: "Output bit 0, one of two.",
    devices: {
      I1: INVERTER,
      I2: INVERTER,
      L1: "first latch: open while the clock is low",
      L2: "second latch: open while the clock is high",
    },
  },
};

Object.assign(CIRCUITS, {
  latch: {
    label: "Layout of one latch",
    draw: latch,
    note: "The first latch of output bit 0.",
    names: { RD0: "D", FFen1: "E", FFmid: "Q", FFqn: "Qn", FFsn: "Sn", FFrn: "Rn" },
    devices: Object.fromEntries(NANDS.flatMap(([gate, , , [, a], [, b], , top]) => {
      const [upper, lower] = top === "A" ? [a, b] : [b, a];
      return [
        [`${gate}PA`, `pull-up PMOS, 4 fins: on when ${a} is 0`],
        [`${gate}PB`, `pull-up PMOS, 4 fins: on when ${b} is 0`],
        [`${gate}T`, `pull-down NMOS, 2 fins: on when ${upper} is 1`],
        [`${gate}B`, `pull-down NMOS, 2 fins: on when ${lower} is 1`],
      ];
    })),
  },
  inverter: {
    label: "Layout of one inverter",
    draw: inverter,
    note: "The first clock inverter of output bit 0.",
    names: { CLK: "in", FFen1: "out" },
    devices: { P: "pull-up PMOS, 4 fins", N: "pull-down NMOS, 2 fins" },
  },
});
