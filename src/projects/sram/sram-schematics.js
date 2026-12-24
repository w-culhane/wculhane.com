// The schematics on the SRAM page, and the devices in each
import { svg } from "/js/dom.js";
import { CIRCUIT_HEIGHT } from "./sram-meta.js";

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

// The redesign has a latch on AR0.
function readColumn(ar0 = "AR0") {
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
  s.net(ar0, "M290 160V152", [], [[290, 146, "middle", "AR0"]]);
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

// Two PMOS in parallel and two NMOS in series. a, b, and out are each [net, label].
function nand(s, gate, x, y, a, b, [out, label], top, between = `FFmid${gate}`) {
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
  s.net(between, `M${x + 154} ${y + 117}V${y + 119}`);
  s.net(out, `M${x + 72} ${y + 65}V${y + 78}H${x + 194}M${x + 154} ${y + 65}V${y + 78}`, [[x + 154, y + 78]], [[x + 200, y + 83, "start", label]]);
}

function latch() {
  const s = new Schematic(CIRCUIT_HEIGHT.latch, "Schematic of the latch: four NAND gates, each with two PMOS in parallel and two NMOS in series.");
  for (const spec of NANDS) nand(s, ...spec);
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
    devices: { ...drivers("n"), ...drivers("t"), I2t: INVERTER },
  },
  full_read_col_decoder: {
    label: "Layout of the read column decoder for one column",
    draw: () => readColumn(),
    note: "The path to output bit 0. Bit 1 uses columns 1 and 3.",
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
    note: "The first latch of output bit 0. Metal 2 is hidden.",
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
    note: "The first clock inverter of output bit 0. Metal 2 is hidden.",
    names: { CLK: "in", FFen1: "out" },
    devices: { P: "pull-up PMOS, 4 fins", N: "pull-down NMOS, 2 fins" },
  },
});

// The redesign's circuits. Device sizes are from its extracted netlist.

function nandDecoder() {
  const s = new Schematic(CIRCUIT_HEIGHT.nand_decoder, "Schematic of one write word line in the new decoder: a NAND gate with three address inputs and write enable, followed by an inverter.");
  const inputs = ["AW1", "AW2", "AW3", "WENBn"];
  inputs.forEach((name, i) => {
    const x = 90 + i * 80;
    s.fet(`P${i}`, x, 45, "left", true);
    s.vdd(x, 25);
    s.net(name, `M${x - 34} 45H${x - 30}`, [], [[x - 38, 50, "end"]]);
    const y = 118 + i * 40;
    s.fet(`N${i}`, 330, y, "left");
    s.net(name, `M296 ${y}H300`, [], [[292, y + 5, "end"]]);
  });
  s.gnd(330, 258);
  ["a", "b", "c"].forEach((mid, i) => s.net(`WWL7mid${mid}`, `M330 ${137 + i * 40}V${139 + i * 40}`));
  s.net("WWLn7", "M90 65V82H414M170 65V82M250 65V82M330 65V98", [[170, 82], [250, 82], [330, 82]]);
  s.inverter("INV", 428, 82);
  s.net("WWL7", "M444 82H456", [], [[460, 87, "start"]]);
  return s.root;
}

function senseAmp() {
  const s = new Schematic(CIRCUIT_HEIGHT.sense_amp, "Schematic of the sense amplifier: a clocked PMOS feeds two branches, one controlled by RD0, the output of the read column decoder, and one through three PMOS that are always on. Cross-coupled inverters below them amplify the difference, and a NOR latch holds the result.");
  const clock = (d, x, y, anchor) => s.net("CLKnSA", d, [], [[x, y, anchor, "CLKn"]]);
  s.fet("TAIL", 220, 42, "left", true);
  s.vdd(220, 22);
  clock("M186 42H190", 182, 47, "end");
  s.net("SAt", "M220 62V72M140 82V72H300V82", [[220, 72]]);
  // The input and the reference
  s.fet("IN", 140, 102, "left", true);
  s.net("RD0", "M106 102H110", [], [[102, 107, "end"]]);
  [102, 142, 182].forEach((y, i) => s.fet(`REF${i}`, 300, y, "right", true));
  s.net("GND", "M330 102V182M330 142H352", [[330, 142]]);
  s.gnd(352, 142);
  s.net("SAr1", "M300 121V123");
  s.net("SAr2", "M300 161V163");
  // Cross-coupled inverters
  for (const [side, x, gate] of [["A", 140, "right"], ["B", 300, "left"]]) {
    s.fet(`P${side}`, x, 222, gate, true);
    s.fet(`N${side}`, x, 282, gate);
    s.gnd(x, 302);
  }
  s.net("SAxa", "M140 122V202M140 172H76V178", [[140, 172]]);
  s.net("SAxb", "M300 202H440V210", [[300, 202]]);
  s.net("SAoa", "M140 242V262M270 222V282M76 262V257H270", [[140, 257], [270, 257]], [[108, 251, "middle", "A"]]);
  s.net("SAob", "M300 242V262M170 222V282M170 247H370V262", [[300, 247], [170, 247]], [[340, 241, "middle", "B"]]);
  // These hold everything low between reads.
  for (const [key, x, y, side] of [["RXA", 76, 198, "left"], ["RA", 76, 282, "left"], ["RXB", 440, 230, "left"], ["RB", 370, 282, "right"]]) {
    s.fet(key, x, y, side);
    s.gnd(x, y + 20);
    if (side === "left") clock(`M${x - 34} ${y}H${x - 30}`, x - 36, y + 5, "end");
    else clock(`M${x + 30} ${y}H${x + 34}`, x + 38, y + 5, "start");
  }
  s.device("LATCH", 400, 72, 56, 76, () => {
    s.at.append(svg("rect", { x: 400, y: 72, width: 56, height: 76, class: "sch" }));
    s.text(428, 106, "NOR");
    s.text(428, 122, "latch");
  });
  s.net("SAoa", "M390 90H400", [], [[386, 95, "end", "A"]]);
  s.net("SAob", "M390 130H400", [], [[386, 135, "end", "B"]]);
  s.net("DR0", "M456 90H466", [], [[470, 95, "start"]]);
  return s.root;
}

// Two NOR gates, with their inputs and outputs named instead of wired together
function norLatch() {
  const s = new Schematic(CIRCUIT_HEIGHT.nor_latch, "Schematic of the NOR latch: two NOR gates, each with two PMOS in series and two NMOS in parallel. Each gate has the other's output as an input.");
  for (const [gate, left, a, b, out, between] of [
    ["q", 0, ["SAoa", "A"], ["SAqn", "DRn"], ["DR0", "DR0"], "SAs1"],
    ["n", 250, ["SAob", "B"], ["DR0", "DR0"], ["SAqn", "DRn"], "SAs2"],
  ]) {
    const x = left + 72;
    const input = ([name, text], at, y) => s.net(name, `M${at - 34} ${y}H${at - 30}`, [], [[at - 38, y + 5, "end", text]]);
    s.fet(`${gate}PA`, x, 45, "left", true);
    s.fet(`${gate}PB`, x, 85, "left", true);
    s.fet(`${gate}NA`, x, 145, "left");
    s.fet(`${gate}NB`, x + 82, 145, "left");
    s.vdd(x, 25);
    s.gnd(x, 165);
    s.gnd(x + 82, 165);
    input(a, x, 45);
    input(b, x, 85);
    input(a, x, 145);
    input(b, x + 82, 145);
    s.net(between, `M${x} 64V66`);
    s.net(out[0], `M${x} 105V125M${x} 115H${x + 122}M${x + 82} 115V125`, [[x, 115], [x + 82, 115]], [[x + 128, 120, "start", out[1]]]);
  }
  return s.root;
}

function writeDriver() {
  const s = new Schematic(CIRCUIT_HEIGHT.write_driver, "Schematic of the write drivers for one column: a NAND gate for each of the two bit lines, with the select signal and either the write data or its inverse as inputs.");
  const select = ["sel0", "sel"];
  nand(s, "n", 0, 0, ["DW0", "DW0"], select, ["WBLn0", "WBLn0"], "B", "WBLn0low");
  nand(s, "t", 250, 0, ["DWn0", "DWn0"], select, ["WBL0", "WBL0"], "B", "WBL0low");
  return s.root;
}

const decoderInputs = ["AW1", "AW2", "AW3", "WENBn"];
const RESET = "reset NMOS, 2 fins: on while the clock is low";
const REFERENCE = "reference PMOS, 4 fins: always on";
const driver = (gate, data) => ({
  [`${gate}PA`]: `pull-up PMOS, 4 fins: on when ${data} is 0`,
  [`${gate}PB`]: "pull-up PMOS, 4 fins: on when the column isn't selected",
  [`${gate}T`]: "pull-down NMOS, 6 fins: on when the column is selected",
  [`${gate}B`]: `pull-down NMOS, 6 fins: on when ${data} is 1`,
});

Object.assign(CIRCUITS, {
  nand_decoder: {
    label: "Layout of the new write row decoder for one word line",
    note: "Write word line 7, one of eight. The read decoder leaves out WENBn.",
    draw: nandDecoder,
    devices: {
      ...Object.fromEntries(decoderInputs.flatMap((name, i) => [
        [`P${i}`, `pull-up PMOS, 4 fins: on when ${name} is 0`],
        [`N${i}`, `pull-down NMOS, 2 fins: on when ${name} is 1`],
      ])),
      INV: INVERTER,
    },
  },
  sense_amp: {
    label: "Layout of one sense amplifier",
    note: "Output bit 0, one of two. CLKn is the inverted clock.",
    draw: senseAmp,
    devices: {
      TAIL: "two PMOS in parallel, 4 fins each: on while the clock is high",
      IN: "input PMOS, 4 fins: on when RD0 is low",
      REF0: REFERENCE,
      REF1: REFERENCE,
      REF2: REFERENCE,
      PA: "cross-coupled PMOS, 4 fins",
      PB: "cross-coupled PMOS, 4 fins",
      NA: "cross-coupled NMOS, 2 fins",
      NB: "cross-coupled NMOS, 2 fins",
      RXA: RESET,
      RA: RESET,
      RXB: RESET,
      RB: RESET,
      LATCH: "two cross-coupled NOR gates: hold the output while A and B are both 0",
    },
  },
  nor_latch: {
    label: "Layout of the NOR latch",
    note: "The NOR latch of output bit 0. DRn is the inverse of DR0.",
    draw: norLatch,
    devices: Object.fromEntries([["q", "A", "DRn"], ["n", "B", "DR0"]].flatMap(([gate, a, b]) => [
      [`${gate}PA`, `pull-up PMOS, 4 fins: on when ${a} is 0`],
      [`${gate}PB`, `pull-up PMOS, 4 fins: on when ${b} is 0`],
      [`${gate}NA`, `pull-down NMOS, 2 fins: on when ${a} is 1`],
      [`${gate}NB`, `pull-down NMOS, 2 fins: on when ${b} is 1`],
    ])),
  },
  read_path: {
    label: "Layout of the new read column decoder for one column",
    note: "The path to output bit 0. Bit 1 uses columns 1 and 3.",
    draw: () => readColumn("AR0q"),
    devices: {
      PRE: "precharge PMOS, 4 fins: on while the clock is high",
      INV: "inverter: 12-fin PMOS, 2-fin NMOS",
      MUX0: "pass NMOS, 2 fins: on when AR0 is 0",
      MUX2: "pass NMOS, 2 fins: on when AR0 is 1",
    },
  },
  write_driver: {
    label: "Layout of the write drivers for one column",
    note: "Column 0, one of four. DWn0 is the inverse of DW0, and sel is 1 when writes are enabled and AW0 is 0.",
    draw: writeDriver,
    devices: { ...driver("n", "DW0"), ...driver("t", "DWn0") },
  },
});
