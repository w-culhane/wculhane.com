// The SRAM page: the circuits, the maps of the blocks, and the timing
import { el, svg } from "/js/dom.js";
import {
  BLOCKS, GATE, KIND, describe, dim, drawLayout, grow, loadLayout, locate, netAt, netRects, outline, whenNear, wireNames,
} from "./sram-layout.js";
import { FINAL_BLOCKS, HIDDEN_LAYERS, LAYER_OF } from "./sram-meta.js";
import { CIRCUITS } from "./sram-schematics.js";

const flat = (list) => Array.from({ length: list.length / 4 }, (_, i) => list.slice(4 * i, 4 * i + 4));

// A small map of the blocks, arranged as in the layout. light() fills in the ones named,
// where "cell" is a single bit cell and "matrix" is all of them.
// "access" is all of them too, but leaves out the wires that the other blocks don't use.
// The redesign has sense amps instead of flip-flops.
function blockMap(final) {
  const names = final ? FINAL_BLOCKS : BLOCKS;
  const output = final ? "sense_amp" : "dflipflop";
  const root = svg("svg", { class: "fig map", viewBox: "0 0 324 196", role: "group", "aria-label": final ? "Map of the redesigned SRAM's blocks" : "Map of the SRAM's blocks" });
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
  wire("M254 98H264", "right", [264, 98], "", [0, 0], reads, output);
  wire("M292 98H304", "right", [304, 98], "DR", [307, 102, "start"], output);
  for (const [id, x, y, w, h, label] of [
    ["cell", 98, 46, 90, 104, "bit cells"],
    ["row_decoder_write", 98, 2, 90, 24, "write rows"],
    ["row_decoder_read", 98, 170, 90, 24, "read rows"],
    [writes, 34, 48, 28, 100, "write columns"],
    [reads, 226, 48, 28, 100, "read columns"],
    [output, 264, 48, 28, 100, names[output][0]],
  ]) {
    const link = svg("a", { href: `#${names[id][1]}`, class: `spot ${KIND[id]}` });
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

function headingAbove(node) {
  let cur = node.previousElementSibling;
  while (cur && !/^H[23]$/.test(cur.tagName)) cur = cur.previousElementSibling;
  return cur;
}

// On wide screens one map stays beside the text and follows the section being read.
// The timing sections go by the step that is marked in their figure.
const sideSteps = new Map();
let followSections = () => {};
function buildSideMap(maps) {
  const drawn = [blockMap(false), blockMap(true)];
  drawn[1].root.style.display = "none";
  const side = el("aside", { className: "map-side" }, ...drawn.map(({ root }) => root));
  side.setAttribute("aria-label", "Current block");
  const litBy = new Map(maps.map((host) => [headingAbove(host), host.dataset.lit]));
  // Smaller headings only count if they have a map or a timing figure of their own.
  const headings = [...document.querySelectorAll("main > h2, main > h3")]
    .filter((h) => h.tagName === "H2" || litBy.has(h) || sideSteps.has(h));
  const redesign = document.getElementById("further-improvements");
  const isRedesign = (h) => Boolean(redesign && h && headings.indexOf(h) >= headings.indexOf(redesign));
  let last = null;
  followSections = () => {
    // The last section is too short to reach that high, so it counts at the bottom of the page.
    const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2;
    // The same line as in the table of contents
    const line = innerHeight * (atEnd ? 1 : 0.2);
    const heading = headings.filter((h) => h.getBoundingClientRect().top < line).pop();
    const lit = sideSteps.get(heading) || litBy.get(heading) || "";
    const which = Number(isRedesign(heading));
    if (`${which} ${lit}` === last) return;
    last = `${which} ${lit}`;
    // The redesign's introduction has nothing to light, but keeps the map so that it doesn't blink out.
    const shown = Boolean(lit || which);
    side.classList.toggle("shown", shown);
    if (!shown) return;
    drawn.forEach(({ root }, i) => { root.style.display = i === which ? "" : "none"; });
    drawn[which].light(lit);
  };
  document.querySelector("main").append(side);
  addEventListener("scroll", followSections, { passive: true });
  addEventListener("resize", followSections);
  followSections();
}

// A circuit's layout beside its schematic. Pointing at a part of either highlights it in both.
function buildCircuit(host, data) {
  const id = host.dataset.part;
  const part = CIRCUITS[id];
  const devices = Object.entries(data.devs[id] || {}).map(([key, list]) => [key, flat(list)]);
  const { circuit, box } = data.circuits[id];
  const hidden = HIDDEN_LAYERS[id] || [];
  const visible = (code) => !hidden.includes(LAYER_OF[code]);
  const inBox = ([a, b, c, d]) => a < box[0] + box[2] && a + c > box[0] && b < box[1] + box[3] && b + d > box[1];

  const { root, layers } = drawLayout(data, part.label, box);
  data.layers.forEach((layer, i) => { if (hidden.includes(layer.id)) layers[i].remove(); });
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
    const key = on?.startsWith("device ") ? on.slice(7) : null;
    const cell = on?.startsWith("cell ") ? on.split(" ").slice(1) : null;
    const rects = !on ? []
      : key ? flat(data.devs[id][key])
      : cell ? [data.cells[cell[0]][cell[1]]]
      : netRects(data, on, visible);
    const seen = rects.filter(inBox);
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
    const [name, layer] = netAt(data, p.x, p.y, 2 / p.scale, visible);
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

// Shows one simulated case at a time. Pointing at a step, in the chart or the list below it,
// marks it in both and on the side map. Each band names the blocks at work in that step.
function buildTiming(host, onStep) {
  const cases = [...host.querySelectorAll(".case")];
  const parts = cases.map((c) => [[...c.querySelectorAll(".stage-band")], [...c.querySelectorAll("li")]]);
  const mark = (c, step) => {
    for (const list of parts[c]) list.forEach((node, i) => node.classList.toggle("on", i === step));
    onStep(parts[c][0][step].dataset.blocks);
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

for (const id of ["sram-timing", "sram-timing-final"]) {
  const host = document.getElementById(id);
  if (!host) continue;
  const heading = headingAbove(host);
  buildTiming(host, (blocks) => {
    sideSteps.set(heading, blocks);
    followSections();
  });
}

const maps = [...document.querySelectorAll(".sram-map")];
for (const host of maps) {
  const { root, light } = blockMap(host.dataset.layout === "final");
  light(host.dataset.lit);
  host.replaceChildren(root);
}
if (maps.length) buildSideMap(maps.filter((host) => host.dataset.lit));

const fill = (hosts, which) => loadLayout(which).then((data) => hosts.forEach((host) => buildCircuit(host, data))).catch((error) => {
  console.error(error);
  // The schematics stay in place.
  for (const host of hosts) host.querySelector(".chip:empty")?.remove();
});
const redesigned = circuits.filter((host) => host.dataset.layout);
fill(circuits.filter((host) => !host.dataset.layout));
if (redesigned.length) whenNear(redesigned, () => fill(redesigned, "final"));
