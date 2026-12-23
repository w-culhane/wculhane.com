(() => {
  "use strict";

  const NS = "http://www.w3.org/2000/svg";

  function el(tag, props, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  function svg(tag, attrs, ...children) {
    const node = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    node.append(...children);
    return node;
  }

  function bounds(rects) {
    const x = Math.min(...rects.map((r) => r[0]));
    const y = Math.min(...rects.map((r) => r[1]));
    return [
      x,
      y,
      Math.max(...rects.map((r) => r[0] + r[2])) - x,
      Math.max(...rects.map((r) => r[1] + r[3])) - y,
    ];
  }

  // Blocks are colored by whether they serve writes or reads.
  const KIND = {
    cell: "both",
    row_decoder_write: "writes",
    full_write_col_decoder_power: "writes",
    row_decoder_read: "reads",
    full_read_col_decoder: "reads",
    dflipflop: "reads",
  };

  // Schematic symbols. Coordinates are the center of each device.

  const HEIGHT = 276;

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
    const s = new Schematic(266, "Schematic of the 8T bit cell: two cross-coupled inverters, two write access transistors, and a two-transistor read stack.");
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
    const s = new Schematic(250, "Schematic of one write word line: a clocked PMOS pulls it up, three NMOS transistors pull it down, and a pass transistor connects it when writes are enabled.");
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
    const s = new Schematic(HEIGHT, "Schematic of the write column decoder for one column: write data and its inverse each go through two pass gates to a bit line, which a PMOS pulls up when the column is not selected.");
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
    const s = new Schematic(226, "Schematic of the read path for output bit 0: precharge, inverter, and two pass transistors that select column 0 or 2.");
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
    const s = new Schematic(HEIGHT, "Diagram of the bit cell matrix: eight word lines with four cells on each, joined by read and write word lines and three bit lines per column.");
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
    const s = new Schematic(190, "Schematic of the flip-flop: two latches in series, enabled on opposite clock levels.");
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
    const s = new Schematic(382, "Schematic of the latch: four NAND gates, each with two PMOS in parallel and two NMOS in series.");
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
    const s = new Schematic(150, "Schematic of an inverter: a PMOS to power and an NMOS to ground.");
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

  // The blocks in the layout picture. Each links to the section about it.
  const BLOCKS = {
    cell: ["bit cells", "bit-cell-matrix"],
    row_decoder_write: ["write row decoder", "row-decoders"],
    row_decoder_read: ["read row decoder", "row-decoders"],
    full_write_col_decoder_power: ["write columns", "write-column-decoder"],
    full_read_col_decoder: ["read columns", "read-column-decoder"],
    dflipflop: ["flip-flops", "output-flip-flops"],
  };

  // A small map of the blocks, arranged as in the layout. light() fills in the ones named,
  // where "cell" is a single bit cell and "matrix" is all of them.
  // "access" is all of them too, but leaves out the wires that the other blocks don't use.
  function blockMap() {
    const root = svg("svg", { class: "fig map", viewBox: "0 0 324 196", role: "group", "aria-label": "Map of the SRAM's blocks" });
    const parts = [];
    const text = (content, x, y, anchor) => {
      const t = svg("text", { x, y, "text-anchor": anchor });
      t.textContent = content;
      return t;
    };
    const wire = (d, dir, [x, y], label, [lx, ly, anchor = "middle"], ...ends) => {
      const head = { right: "l-6 -3v6z", down: "l-3 -6h6z", up: "l-3 6h6z" }[dir];
      const g = svg("g", { class: "link" });
      g.append(svg("path", { d, class: "wire" }), svg("path", { d: `M${x} ${y}${head}`, class: "arrow" }), text(label, lx, ly, anchor));
      root.append(g);
      parts.push([g, ends]);
    };
    const [writes, reads, cells] = ["full_write_col_decoder_power", "full_read_col_decoder", ["matrix", "cell"]];
    wire("M20 98H34", "right", [34, 98], "DW", [17, 102, "end"], writes);
    wire("M48 38V48", "down", [48, 48], "AW0", [48, 35], writes);
    wire("M62 98H98", "right", [98, 98], "WBL", [79, 92], writes, ...cells);
    wire("M84 14H98", "right", [98, 14], "AW3\u20131", [81, 18, "end"], "row_decoder_write");
    wire("M84 182H98", "right", [98, 182], "AR3\u20131", [81, 186, "end"], "row_decoder_read");
    wire("M143 26V46", "down", [143, 46], "WWL", [149, 40, "start"], "row_decoder_write", ...cells);
    wire("M143 170V150", "up", [143, 150], "RWL", [149, 164, "start"], "row_decoder_read", ...cells);
    wire("M188 98H226", "right", [226, 98], "RBLn", [206, 92], reads, ...cells);
    wire("M240 38V48", "down", [240, 48], "AR0", [240, 35], reads);
    wire("M254 98H264", "right", [264, 98], "", [0, 0], reads, "dflipflop");
    wire("M292 98H304", "right", [304, 98], "DR", [307, 102, "start"], "dflipflop");
    for (const [id, x, y, w, h, label] of [
      ["cell", 98, 46, 90, 104, "bit cells"],
      ["row_decoder_write", 98, 2, 90, 24, "write rows"],
      ["row_decoder_read", 98, 170, 90, 24, "read rows"],
      [writes, 34, 48, 28, 100, "write columns"],
      [reads, 226, 48, 28, 100, "read columns"],
      ["dflipflop", 264, 48, 28, 100, "flip-flops"],
    ]) {
      const link = svg("a", { href: `#${BLOCKS[id][1]}`, class: `spot ${KIND[id]}` });
      link.append(svg("rect", { x, y, width: w, height: h }));
      if (id === "cell") {
        // The 8 by 4 grid, with one cell filled at the same corner as the one shown.
        const mesh = svg("g", { class: "mesh" });
        mesh.append(
          svg("path", { d: [1, 2, 3].map((i) => `M${x} ${y + i * 26}h${w}`).join("") + [1, 2, 3, 4, 5, 6, 7].map((i) => `M${x + i * 11.25} ${y}v${h}`).join("") }),
          svg("rect", { x: x + w - 11.25, y, width: 11.25, height: 26 }));
        link.append(mesh);
        parts.push([mesh, ["cell"]]);
      }
      const cx = x + w / 2;
      const cy = y + h / 2;
      const t = text(label, cx, cy + 4, "middle");
      if (h > 90 && w < 50) t.setAttribute("transform", `rotate(-90 ${cx} ${cy})`);
      link.append(t);
      root.append(link);
      parts.push([link, id === "cell" ? ["matrix", "access"] : [id]]);
    }
    const light = (lit) => {
      const on = lit.split(" ");
      parts.forEach(([g, ids]) => g.classList.toggle("on", ids.some((id) => on.includes(id))));
    };
    return { root, light };
  }

  // On wide screens one map stays beside the text and follows the section being read.
  let sideStep = "";
  let followSections = () => {};
  function buildSideMap(maps) {
    const { root, light } = blockMap();
    const side = el("aside", { className: "sram-side" }, root);
    side.setAttribute("aria-label", "Current block");
    const litBy = new Map(maps.map((host) => [host.previousElementSibling, host.dataset.lit]));
    const timingHeading = document.getElementById("sram-timing").previousElementSibling.previousElementSibling;
    const headings = [...document.querySelectorAll("main > h2")];
    let last = null;
    followSections = () => {
      // The last section is too short to reach that high, so it counts at the bottom of the page.
      const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
      const line = innerHeight * (atEnd ? 1 : 0.4);
      const heading = headings.filter((h) => h.getBoundingClientRect().top < line).pop();
      const lit = heading === timingHeading ? sideStep : litBy.get(heading) || "";
      if (lit === last) return;
      last = lit;
      side.classList.toggle("shown", Boolean(lit));
      if (lit) light(lit);
    };
    document.querySelector("main").append(side);
    addEventListener("scroll", followSections, { passive: true });
    addEventListener("resize", followSections);
    followSections();
  }

  // One circuit from each block, shown beside its schematic. The picture covers the devices
  // listed in focus, or all of them.
  const CIRCUITS = {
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
      focus: ["WPn", "APn", "PUn", "WPt", "APt", "PUt"],
      devices: { ...drivers("n"), ...drivers("t"), I2t: INVERTER },
    },
    full_read_col_decoder: {
      label: "Layout of the read column decoder for one column",
      draw: readColumn,
      note: "The path to output bit 0. Bit 1 uses columns 1 and 3.",
      focus: ["PRE", "INV", "MUX0"],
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

  // Wires with no name in the schematic are described without one.
  const UNNAMED = {
    stack: "between the two read transistors",
    FFmid: "between the latches",
    FFen1: "first latch enable",
    FFen2: "second latch enable",
    FFsn: "Sn: low when D and E are both 1",
    FFrn: "Rn: low when D is 0 and E is 1",
    FFqn: "Qn: inverse of Q",
    ...Object.fromEntries(["S", "R", "Q", "N"].map((g) => [`FFmid${g}`, "between the two pull-down transistors"])),
  };

  const UNNAMED_PATTERNS = [
    [/^WWL(\d)in$/, "word line $1 before the pass transistor"],
    [/^DW(\d)inv$/, "inverted write data bit $1"],
    [/^WBLn(\d)drv$/, "inverted write data bit $1, buffered"],
    [/^WBL(\d)drv$/, "write data bit $1, buffered"],
    [/^WBLn?\dmid$/, "between the pass gates"],
    [/^NC\d+$/, "unconnected contact"],
  ];

  const NET_NAMES = [
    [/^WWL(\d)$/, "write word line $1"],
    [/^RWL(\d)$/, "read word line $1"],
    [/^WBL(\d)$/, "write bit line, column $1"],
    [/^WBLn(\d)$/, "inverted write bit line, column $1"],
    [/^RBLn(\d)$/, "read bit line, column $1"],
    [/^RBL(\d)$/, "inverted read bit line, column $1"],
    [/^AW(\d)$/, "write address bit $1"],
    [/^AWn(\d)$/, "inverted write address bit $1"],
    [/^AR(\d)$/, "read address bit $1"],
    [/^ARn(\d)$/, "inverted read address bit $1"],
    [/^DW(\d)$/, "write data bit $1"],
    [/^DR(\d)$/, "output data bit $1"],
    [/^RD(\d)$/, "flip-flop input, bit $1"],
    [/^WENB$/, "write enable, active low"],
    [/^WENBn$/, "inverted write enable"],
    [/^CLK$/, "clock"],
    [/^CLKn$/, "inverted clock"],
    [/^VDD$/, "power"],
    [/^GND$/, "ground"],
    [/^Q$/, "stored bit"],
    [/^Qn$/, "inverse of the stored bit"],
  ];

  // Nets that repeat are named for the copy in the schematics. The others have their place after
  // an @: word line and column in a cell, or output bit and latch in a flip-flop.
  function describe(name) {
    const [base, at] = name.split("@");
    let text = UNNAMED[base];
    if (!text) {
      const unnamed = UNNAMED_PATTERNS.find(([re]) => re.test(base));
      const [pattern, words] = unnamed || NET_NAMES.find(([re]) => re.test(base));
      text = `${unnamed ? "" : `${base}: `}${base.replace(pattern, words)}`;
    }
    if (!at) return text;
    const [first, second] = at.split(" ");
    if (!base.startsWith("FF")) return `${text}, word line ${first}, column ${second}`;
    return `${text}, bit ${first}${second ? `, latch ${second}` : ""}`;
  }

  // The same, but with the place of the copy in the schematics too.
  function describeInFull(name) {
    if (/^(Q|Qn|stack)$/.test(name)) return describe(`${name}@0 0`);
    if (/^FF(mid|en1|en2)$/.test(name)) return describe(`${name}@0`);
    return describe(name.startsWith("FF") && !name.includes("@") ? `${name}@0 1` : name);
  }

  // Nets are stored flat, as layer, x, y, width, height.
  function netPath(data, name) {
    const n = data.nets[name];
    let d = "";
    for (let i = 0; i < n.length; i += 5) d += `M${n[i + 1]} ${n[i + 2]}h${n[i + 3]}v${n[i + 4]}h${-n[i + 3]}z`;
    return d;
  }

  function netRects(data, name) {
    const n = data.nets[name];
    return Array.from({ length: n.length / 5 }, (_, i) => n.slice(5 * i + 1, 5 * i + 5));
  }

  // Layer codes used by the nets.
  const LAYER_OF = ["bpr", "contact", "gate", "m0", "m1", "m2", "m3"];
  const GATE = 2;

  // The topmost named net at a point, so the match is what the pointer appears to touch.
  function netAt(data, x, y, slack, visible) {
    let best = null;
    let top = -1;
    for (const [name, n] of Object.entries(data.nets)) {
      for (let i = 0; i < n.length; i += 5) {
        if (n[i] > top && visible(n[i])
          && x >= n[i + 1] - slack && x <= n[i + 1] + n[i + 3] + slack
          && y >= n[i + 2] - slack && y <= n[i + 2] + n[i + 4] + slack) {
          best = name;
          top = n[i];
        }
      }
    }
    return [best, top];
  }

  // A dark sheet over the layout, for showing highlights on top.
  function dim(data) {
    return svg("rect", { x: -data.w, y: -data.w, width: 3 * data.w, height: 3 * data.w, class: "dim" });
  }

  // Shapes are paths of rectangles. Keep the ones that touch a box.
  function clip(d, [x, y, w, h]) {
    return d.replace(/M(-?\d+) (-?\d+)h(\d+)v(\d+)h-\d+z/g, (shape, a, b, c, e) => (
      +a < x + w && +a + +c > x && +b < y + h && +b + +e > y ? shape : ""));
  }

  function drawLayout(data, label, box) {
    const root = svg("svg", { class: "chip", role: "img", "aria-label": label });
    const layers = data.layers.map((layer) => {
      const g = svg("g", { class: "layer" });
      const add = (d, cls) => { if (d) g.append(svg("path", { d: box ? clip(d, box) : d, class: cls })); };
      add(layer.dummy, "ly-dummy");
      add(layer.d, `ly-${layer.id}`);
      add(layer.nmos, "nmos");
      add(layer.pmos, "pmos");
      add(layer.vias, "vias");
      root.append(g);
      return g;
    });
    return { root, layers };
  }

  // Names written inside the wires, as name, x, y, vertical.
  function wireNames(labels) {
    const g = svg("g", { class: "names" });
    for (const [name, x, y, vertical] of labels) {
      const t = svg("text", { x, y, "text-anchor": "middle", "dominant-baseline": "central" });
      if (vertical) t.setAttribute("transform", `rotate(-90 ${x} ${y})`);
      t.textContent = name;
      g.append(t);
    }
    return g;
  }

  // The pointer's position in layout units, and how many pixels one unit takes.
  function locate(root, e) {
    const m = root.getScreenCTM();
    const { x, y } = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return { x, y, scale: m.a };
  }

  const flat = (list) => Array.from({ length: list.length / 4 }, (_, i) => list.slice(4 * i, 4 * i + 4));
  const outline = (rects) => rects.map(([x, y, w, h]) => `M${x} ${y}h${w}v${h}h${-w}z`).join("");
  const grow = ([x, y, w, h], m) => [x - m, y - m, w + 2 * m, h + 2 * m];

  // A circuit's layout beside its schematic. Pointing at a part of either highlights it in both.
  function buildCircuit(host, data) {
    const id = host.dataset.part;
    const part = CIRCUITS[id];
    const devices = Object.entries(data.devs[id] || {}).map(([key, list]) => [key, flat(list)]);
    // The write column decoder's copies are identical. Show the one next to the cells.
    const from = id === "full_write_col_decoder_power" ? data.parts[id][1][0] : 0;
    const near = devices.filter(([key]) => !part.focus || part.focus.includes(key))
      .flatMap(([, rects]) => rects).filter(([x]) => x >= from);
    const circuit = id === "cell" ? data.cells[0][0]
      : id === "matrix" ? bounds(data.cells.flat())
      : grow(bounds(near), 45);

    // The pictures have the same shape as the schematics, except the matrix, which is wider.
    const [x, y, w, h] = grow(circuit, 40);
    const ratio = id === "matrix" ? w / h : 1.8;
    const width = Math.max(w, h * ratio);
    const height = width / ratio;
    const box = [x + (w - width) / 2, y + (h - height) / 2, width, height].map(Math.round);
    const visible = ([a, b, c, d]) => a < box[0] + box[2] && a + c > box[0] && b < box[1] + box[3] && b + d > box[1];

    const { root } = drawLayout(data, part.label, box);
    root.setAttribute("viewBox", box.join(" "));
    const trace = svg("path", { class: "trace" });
    const labels = (data.labels[id] || []).map(([name, ...at]) => [
      part.names?.[name] || (id === "cell" ? name.replace("0", "") : name), ...at]);
    root.append(
      svg("path", { class: "shade", "fill-rule": "evenodd", d: outline([grow(box, 50), circuit]) }),
      dim(data), trace, wireNames(labels));

    const drawing = host.querySelector(".schematic");
    const readout = host.querySelector("output");
    let pinned = null;

    // Nets go by name, transistors by "device" and a key, and cells by word line and column.
    function light(name) {
      const on = name || pinned;
      const key = on && on.startsWith("device ") ? on.slice(7) : null;
      const cell = on && on.startsWith("cell ") ? on.split(" ").slice(1) : null;
      const rects = !on ? []
        : key ? flat(data.devs[id][key])
        : cell ? [data.cells[cell[0]][cell[1]]]
        : netRects(data, on);
      const seen = rects.filter(visible);
      root.classList.toggle("tracing", seen.length > 0);
      trace.setAttribute("d", outline(seen));
      trace.classList.toggle("device", Boolean(key || cell));
      drawing.querySelectorAll(".net").forEach((g) => g.classList.toggle("on", g.dataset.net === on));
      const text = key ? part.devices[key]
        : cell ? `The cell at word line ${cell[0]}, column ${cell[1]}`
        : on ? describe(on) : part.note;
      readout.textContent = on && !seen.length ? `${text} (outside the area shown)` : text;
    }
    const pin = (name) => {
      pinned = pinned === name ? null : name;
      light(null);
    };

    function probe(e) {
      const p = locate(root, e);
      const [name, layer] = netAt(data, p.x, p.y, 2 / p.scale, () => true);
      if (layer > GATE) return name;
      // A transistor is where a gate crosses the fins, in the middle of its box.
      const hit = devices.find(([, rects]) => rects.some(([a, b, c, d]) =>
        p.x >= a && p.x <= a + c && Math.abs(p.y - b - d / 2) <= 20));
      return hit ? `device ${hit[0]}` : name;
    }

    const mouse = (action) => (e) => { if (e.pointerType === "mouse") action(e); };
    root.addEventListener("pointermove", mouse((e) => light(probe(e))));
    root.addEventListener("pointerleave", mouse(() => light(null)));
    root.addEventListener("click", (e) => pin(probe(e)));
    drawing.querySelectorAll(".net").forEach((g) => {
      g.addEventListener("pointerenter", mouse(() => light(g.dataset.net)));
      g.addEventListener("pointerleave", mouse(() => light(null)));
      g.addEventListener("click", () => pin(g.dataset.net));
    });

    light(null);
    host.querySelector(".chip").replaceWith(root);
  }

  // The whole layout, which can be panned and zoomed in the page or expanded.
  function buildViewer(host, data) {
    const { root, layers } = drawLayout(data, "SRAM layout");
    root.setAttribute("role", "group");
    const full = grow([0, 0, data.w, data.h], 60);
    const shade = svg("path", { class: "shade", "fill-rule": "evenodd" });
    const names = wireNames(Object.keys(BLOCKS).flatMap((id) => data.labels[id]));
    const plan = svg("g", { class: "plan" });
    const trace = svg("path", { class: "trace" });
    root.append(shade, dim(data), plan, trace, names);
    root.classList.add("pannable");
    root.setAttribute("tabindex", "0");

    const { blocks } = data;
    for (const [id, [x, y, width, height]] of Object.entries(blocks)) {
      const [label, section] = BLOCKS[id];
      const link = svg("a", { href: `${host.dataset.page || ""}#${section}`, class: `pick ${KIND[id]}`, "data-part": id });
      link.append(svg("rect", { x: x + 15, y: y + 15, width: width - 30, height: height - 30 }));
      const cx = x + width / 2;
      const cy = y + height / 2;
      const t = svg("text", { x: cx, y: cy, "text-anchor": "middle", "dominant-baseline": "central" });
      if (height > width) t.setAttribute("transform", `rotate(-90 ${cx} ${cy})`);
      t.textContent = label;
      link.append(t);
      plan.append(link);
    }

    let frame = 0;
    let view = full;
    let chosen = null;
    let overlay = true;
    let pinned = null;

    // The view always has the shape of the element, so one scale converts pixels to layout units.
    const MIN_WIDTH = 300;
    const unit = () => view[2] / root.clientWidth;
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

    function fitted([x, y, w, h]) {
      const ratio = root.clientWidth / root.clientHeight;
      const width = Math.max(w, h * ratio);
      return [x + (w - width) / 2, y + (h - width / ratio) / 2, width, width / ratio];
    }

    function limited([x, y, w, h]) {
      const width = clamp(w, MIN_WIDTH, fitted(full)[2]);
      const height = (width * h) / w;
      const inside = (at, size, from, span) => (size >= span
        ? from + (span - size) / 2
        : clamp(at, from, from + span - size));
      return [
        inside(x + (w - width) / 2, width, full[0], full[2]),
        inside(y + (h - height) / 2, height, full[1], full[3]),
        width,
        height,
      ];
    }

    function setView(next) {
      view = next;
      root.setAttribute("viewBox", view.join(" "));
      const zoom = fitted(full)[2] / view[2];
      percent.textContent = `${Math.round(zoom * 100)}%`;
      zoomOut.disabled = zoom < 1.01;
      fit.disabled = zoom < 1.01;
      fitHere.disabled = zoom < 1.01;
      zoomIn.disabled = view[2] <= MIN_WIDTH * 1.01;
      // The blocks fade out to show the wiring, and the wires get names once there is room.
      root.classList.toggle("whole", overlay && !chosen && zoom < 1.6);
      plan.style.opacity = clamp((1.8 - zoom) / 0.7, 0, 1);
      root.classList.toggle("zoomed", zoom >= 1.01);
      names.style.display = unit() < 2.4 ? "" : "none";
    }

    // Dim everything outside a block, or nothing.
    function choose(id) {
      chosen = id;
      shade.setAttribute("d", id ? outline([grow(full, data.w), blocks[id]]) : "");
    }

    function show(target) {
      cancelAnimationFrame(frame);
      const from = view;
      const to = limited(fitted(target));
      const start = performance.now();
      const ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 350;
      const step = (now) => {
        const t = ms ? Math.min(1, Math.max(0, now - start) / ms) : 1;
        const e = t * (2 - t);
        setView(t < 1 ? from.map((v, i) => v + (to[i] - v) * e) : to);
        if (t < 1) frame = requestAnimationFrame(step);
      };
      step(start);
    }

    // Zoom by a factor, keeping the point at a fraction of the way across in place.
    function zoomBy(factor, fx = 0.5, fy = 0.5) {
      cancelAnimationFrame(frame);
      const [x, y, w, h] = view;
      const width = clamp(w / factor, MIN_WIDTH, fitted(full)[2]);
      const height = (width * h) / w;
      if (width > 0.99 * fitted(full)[2]) choose(null);
      setView(limited([x + (w - width) * fx, y + (h - height) * fy, width, height]));
    }

    function panBy(dx, dy) {
      cancelAnimationFrame(frame);
      setView(limited([view[0] - dx * unit(), view[1] - dy * unit(), view[2], view[3]]));
    }

    // The same controls as the coursework flowcharts.
    const tool = (label, action, name) => {
      const b = el("button", { type: "button", className: "flowchart-btn", textContent: label });
      if (name) b.setAttribute("aria-label", name);
      b.addEventListener("click", action);
      return b;
    };
    const percent = el("span", { className: "flowchart-zoom" });
    percent.setAttribute("aria-live", "polite");
    const zoomOut = tool("\u2212", () => zoomBy(1 / 1.25), "Zoom out");
    const zoomIn = tool("+", () => zoomBy(1.25), "Zoom in");
    const showAll = () => {
      cancelAnimationFrame(frame);
      choose(null);
      setView(fitted(full));
    };
    const fit = tool("fit", showAll);
    const close = tool("close", () => dialog.close());
    const zoomTools = el("span", { className: "flowchart-controls" }, zoomOut, percent, zoomIn, fit);

    // The bar in the page is part of the document, so that nothing moves when this loads.
    const bar = host.querySelector(".flowchart-bar");
    const readout = bar.querySelector("output");
    const [expand, fitHere, labels] = ["expand", "fit", "labels"].map((name) => bar.querySelector(`[data-action="${name}"]`));
    fitHere.addEventListener("click", () => {
      showAll();
      expand.focus({ preventScroll: true });
    });
    expand.addEventListener("click", () => {
      cancelAnimationFrame(frame);
      host.style.minHeight = `${host.getBoundingClientRect().height}px`;
      body.prepend(root);
      body.append(readout);
      dialog.showModal();
      root.focus({ preventScroll: true });
      setView(limited(fitted(view)));
    });
    const shown = new Set(data.layers.map((l) => l.id));
    const toggles = el("span", { className: "layers" });
    data.layers.forEach((layer, i) => {
      const b = tool(layer.name, () => {
        const on = !shown.has(layer.id);
        b.setAttribute("aria-pressed", on);
        layers[i].style.display = on ? "" : "none";
        shown[on ? "add" : "delete"](layer.id);
      });
      b.setAttribute("aria-pressed", true);
      b.prepend(el("span", { className: `key ly-${layer.id}` }));
      toggles.append(b);
    });

    // The page and the expanded view each have a button for the block labels.
    const toggleLabels = () => {
      overlay = !overlay;
      for (const b of [labels, labelsToo]) b.setAttribute("aria-pressed", overlay);
      setView(view);
    };
    labels.addEventListener("click", toggleLabels);
    const labelsToo = tool("labels", toggleLabels);
    labelsToo.setAttribute("aria-pressed", true);
    toggles.append(labelsToo);

    const body = el("div", { className: "body" }, el("div", { className: "flowchart-bar" }, toggles));
    const actions = el("span", { className: "flowchart-dialog-actions" }, zoomTools, close);
    const dialog = el("dialog", { className: "flowchart-dialog sram-dialog" },
      el("div", { className: "flowchart-dialog-bar" },
        el("span", { className: "flowchart-dialog-title" }, "SRAM layout"),
        actions), body);
    dialog.setAttribute("aria-label", "Expanded SRAM layout");
    dialog.addEventListener("close", () => {
      cancelAnimationFrame(frame);
      host.prepend(root);
      labels.before(readout);
      host.style.minHeight = "";
      setView(limited(fitted(view)));
      expand.focus({ preventScroll: true });
    });
    let downOnBackdrop = false;
    dialog.addEventListener("pointerdown", (e) => { downOnBackdrop = e.target === dialog; });
    dialog.addEventListener("click", (e) => { if (downOnBackdrop && e.target === dialog) dialog.close(); });

    function light(name) {
      const on = name || pinned;
      root.classList.toggle("tracing", Boolean(pinned) && !name);
      trace.setAttribute("d", on ? netPath(data, on) : "");
      readout.textContent = on ? describeInFull(on) : "";
    }

    function pin(name) {
      pinned = pinned === name ? null : name;
      light(null);
    }

    function probe(e) {
      const p = locate(root, e);
      return netAt(data, p.x, p.y, 2 / p.scale, (code) => shown.has(LAYER_OF[code]))[0];
    }
    const pointers = new Map();
    let dragged = false;
    let origin = null;
    const spread = () => {
      const [a, b] = [...pointers.values()];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, size: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
    };
    const fraction = (x, y) => {
      const at = root.getBoundingClientRect();
      return [(x - at.left) / at.width, (y - at.top) / at.height];
    };

    root.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (!pointers.size) dragged = false;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      origin = { x: e.clientX, y: e.clientY };
    });
    root.addEventListener("pointermove", (e) => {
      const last = pointers.get(e.pointerId);
      if (!last) {
        if (e.pointerType === "mouse" && !root.classList.contains("whole")) light(probe(e));
        return;
      }
      if (pointers.size === 1) {
        if (!dragged && Math.hypot(e.clientX - origin.x, e.clientY - origin.y) < 5) return;
        if (!dragged) root.setPointerCapture(e.pointerId);
        dragged = true;
        root.classList.add("dragging");
        panBy(e.clientX - last.x, e.clientY - last.y);
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      } else if (pointers.size === 2) {
        const before = spread();
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const after = spread();
        dragged = true;
        panBy(after.x - before.x, after.y - before.y);
        zoomBy(after.size / before.size, ...fraction(after.x, after.y));
      }
    });
    const release = (e) => {
      pointers.delete(e.pointerId);
      if (!pointers.size) root.classList.remove("dragging");
    };
    root.addEventListener("pointerup", release);
    root.addEventListener("pointercancel", release);
    root.addEventListener("pointerleave", (e) => {
      if (!root.hasPointerCapture(e.pointerId)) release(e);
      light(null);
    });
    root.addEventListener("dragstart", (e) => e.preventDefault());
    // In the page the blocks are links. Expanded, they zoom in.
    root.addEventListener("click", (e) => {
      const block = e.target.closest("[data-part]");
      const moved = dragged && e.detail;
      if (block && (moved || dialog.open)) e.preventDefault();
      if (moved || (block && !dialog.open)) return;
      if (block) {
        choose(block.dataset.part);
        show(grow(blocks[chosen], 60));
        root.focus({ preventScroll: true });
      } else if (!root.classList.contains("whole")) {
        pin(probe(e));
      }
    });
    root.addEventListener("dblclick", (e) => {
      if (!e.target.closest("[data-part]")) zoomBy(2, ...fraction(e.clientX, e.clientY));
    });
    // Plain scrolling moves the page, unless the figure is expanded.
    root.addEventListener("wheel", (e) => {
      if (!dialog.open && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const lines = e.deltaMode === 1 ? 16 : 1;
      zoomBy(Math.exp(-clamp(e.deltaY * lines, -120, 120) * 0.0025), ...fraction(e.clientX, e.clientY));
    }, { passive: false });
    root.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (step && root.classList.contains("zoomed")) panBy(...step);
      else if (e.key === "+" || e.key === "=") zoomBy(1.25);
      else if (e.key === "-") zoomBy(1 / 1.25);
      else if (e.key === "0") showAll();
      else return;
      e.preventDefault();
    });

    host.querySelector("img").replaceWith(root);
    document.body.append(dialog);
    setView(fitted(full));
    new ResizeObserver(() => {
      if (!root.clientWidth) return;
      const [x, y, w, h] = view;
      const height = (w * root.clientHeight) / root.clientWidth;
      setView(!fit.disabled ? limited([x, y + (h - height) / 2, w, height]) : fitted(full));
    }).observe(root);
  }

  // Shows one simulated case at a time. Pointing at a step, in the chart or the list below it,
  // marks it in both and on the side map. Each band names the blocks at work in that step.
  function buildTiming(host) {
    const cases = [...host.querySelectorAll(".case")];
    const parts = cases.map((c) => [[...c.querySelectorAll(".stage-band")], [...c.querySelectorAll("li")]]);
    const mark = (c, step) => {
      for (const list of parts[c]) list.forEach((node, i) => node.classList.toggle("on", i === step));
      sideStep = parts[c][0][step].dataset.blocks;
      followSections();
    };
    const buttons = [...host.querySelectorAll(".controls button")];
    buttons.forEach((b, i) => b.addEventListener("click", () => show(i)));
    const show = (shown) => {
      cases.forEach((c, i) => { c.hidden = i !== shown; });
      buttons.forEach((b, i) => b.setAttribute("aria-pressed", i === shown));
      mark(shown, 0);
    };
    parts.forEach((lists, c) => lists.forEach((list) => list.forEach((node, i) => {
      node.addEventListener("pointerenter", () => mark(c, i));
      node.addEventListener("click", () => mark(c, i));
    })));
    show(0);
  }

  // The page has an empty drawing of the right size for everything below, so that nothing moves
  // as they are filled in. Only the layout pictures wait for the data.
  const circuits = [...document.querySelectorAll(".circuit")];
  for (const host of circuits) host.querySelector(".schematic").replaceWith(CIRCUITS[host.dataset.part].draw());

  const maps = [...document.querySelectorAll(".sram-map")];
  for (const host of maps) {
    const { root, light } = blockMap();
    light(host.dataset.lit);
    host.replaceChildren(root);
  }
  if (maps.length) buildSideMap(maps.filter((host) => host.dataset.lit));

  const timing = document.getElementById("sram-timing");
  if (timing) buildTiming(timing);

  const viewer = document.getElementById("sram-viewer");
  fetch("/data/sram-layout.json")
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.statusText))))
    .then((data) => {
      buildViewer(viewer, data);
      circuits.forEach((host) => buildCircuit(host, data));
    })
    .catch((error) => {
      console.error(error);
      // The image and the schematics stay in place.
      viewer.querySelector("img + .flowchart-bar")?.remove();
      document.querySelectorAll(".circuit .chip:empty").forEach((chip) => chip.remove());
    });
})();
