// The SRAM's layout, and the viewer for all of it
import { clamp, el, svg } from "/js/dom.js";
import { button, createViewer } from "/js/viewer.js";
import { BLOCKS, FINAL_BLOCKS, GATE, KIND, LAYER_OF } from "./sram-meta.js";

export { BLOCKS, GATE, KIND };

// Wires with no name in the schematic are described without one.
const UNNAMED = {
  stack: "between the two read transistors",
  FFmid: "between the latches",
  FFen1: "first latch enable",
  FFen2: "second latch enable",
  FFsn: "Sn: low when D and E are both 1",
  FFrn: "Rn: low when D is 0 and E is 1",
  FFqn: "Qn: inverse of Q",
  CLKnSA: "CLKn: inverted clock for the sense amplifiers",
  AR0q: "AR0: read address bit 0, held by a latch",
  SAt: "between the clocked PMOS and the two branches",
  SAxa: "end of the input branch",
  SAxb: "end of the reference branch",
  SAoa: "A: rises when RD is low",
  SAob: "B: rises when RD is high",
  SAqn: "DRn: inverse of the output",
  ...Object.fromEntries(["S", "R", "Q", "N"].map((g) => [`FFmid${g}`, "between the two pull-down transistors"])),
};

const UNNAMED_PATTERNS = [
  [/^WWL(\d)in$/, "word line $1 before the pass transistor"],
  [/^DW(\d)inv$/, "inverted write data bit $1"],
  [/^WBLn(\d)drv$/, "inverted write data bit $1, buffered"],
  [/^WBL(\d)drv$/, "write data bit $1, buffered"],
  [/^WBLn?\dmid$/, "between the pass gates"],
  [/^WBLn?\dlow$/, "between the two pull-down transistors"],
  [/^[WR]WL\dmid[abc]$/, "between two pull-down transistors"],
  [/^sel\dmid\d$/, "between the two pull-up transistors"],
  [/^SAr\d$/, "between two reference transistors"],
  [/^SAs\d$/, "between two pull-up transistors in the NOR latch"],
  [/^AL\w+$/, "inside the read address latch"],
  [/^NC\d+$/, "unconnected contact"],
];

const NET_NAMES = [
  [/^WWL(\d)$/, "write word line $1"],
  [/^RWL(\d)$/, "read word line $1"],
  [/^WWLn(\d)$/, "inverted write word line $1"],
  [/^RWLn(\d)$/, "inverted read word line $1"],
  [/^WBL(\d)$/, "write bit line, column $1"],
  [/^WBLn(\d)$/, "inverted write bit line, column $1"],
  [/^RBLn(\d)$/, "read bit line, column $1"],
  [/^RBL(\d)$/, "inverted read bit line, column $1"],
  [/^AW(\d)$/, "write address bit $1"],
  [/^AWn(\d)$/, "inverted write address bit $1"],
  [/^AR(\d)$/, "read address bit $1"],
  [/^ARn(\d)$/, "inverted read address bit $1"],
  [/^DW(\d)$/, "write data bit $1"],
  [/^DWn(\d)$/, "inverted write data bit $1"],
  [/^sel0$/, "selects columns 0 and 1 for writing"],
  [/^sel1$/, "selects columns 2 and 3 for writing"],
  [/^DR(\d)$/, "output data bit $1"],
  [/^RD(\d)$/, "output of the read column decoder, bit $1"],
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
export function describe(name) {
  const [base, at] = name.split("@");
  let text = UNNAMED[base];
  if (!text) {
    const unnamed = UNNAMED_PATTERNS.find(([re]) => re.test(base));
    const [pattern, words] = unnamed || NET_NAMES.find(([re]) => re.test(base));
    text = `${unnamed ? "" : `${base}: `}${base.replace(pattern, words)}`;
  }
  if (!at) return text;
  const [first, second] = at.split(" ");
  if (!/^(FF|SA)/.test(base)) return `${text}, word line ${first}, column ${second}`;
  return `${text}, bit ${first}${second ? `, latch ${second}` : ""}`;
}

// The same, but with the place of the copy in the schematics too.
function describeInFull(name) {
  if (/^(Q|Qn|stack)$/.test(name)) return describe(`${name}@0 0`);
  if (/^(FF(mid|en1|en2)|SA\w+)$/.test(name)) return describe(`${name}@0`);
  return describe(name.startsWith("FF") && !name.includes("@") ? `${name}@0 1` : name);
}

// Nets are stored flat, as layer, x, y, width, height. These are the shapes on visible layers.
export function netRects(data, name, visible) {
  const n = data.nets[name];
  const rects = [];
  for (let i = 0; i < n.length; i += 5) if (visible(n[i])) rects.push(n.slice(i + 1, i + 5));
  return rects;
}

// Half of the black edge that sram.css draws around the shapes on every layer but the power rails.
const EDGE = 4.5;
const RAIL = LAYER_OF.indexOf("bpr");

// The net that the pointer appears to touch, and its layer. Dummy gates and the black edges of
// shapes have no net, but they cover what is below them, so there the net is null.
export function netAt(data, x, y, slack, visible) {
  let best = null;
  let top = -1;
  const look = (name, layer, a, b, w, h) => {
    if (layer < top || (layer === top && best) || !visible(layer)) return;
    const away = Math.max(a - x, x - a - w, b - y, y - b - h);
    if (away <= slack) best = name;
    else if (layer !== RAIL && away <= EDGE) best = null;
    else return;
    top = layer;
  };
  for (const [name, n] of Object.entries(data.nets)) {
    for (let i = 0; i < n.length; i += 5) look(name, n[i], n[i + 1], n[i + 2], n[i + 3], n[i + 4]);
  }
  // These have no edge, and any gate they touch goes first.
  for (const [a, b, w, h] of data.dummies) {
    if (x >= a && x <= a + w && y >= b && y <= b + h) look(null, GATE, a, b, w, h);
  }
  return [best, top];
}

// A dark sheet over the layout, for showing highlights on top.
export function dim(data) {
  return svg("rect", { x: -data.w, y: -data.w, width: 3 * data.w, height: 3 * data.w, class: "dim" });
}

export const pathRects = (d) => Array.from(d.matchAll(/M(-?\d+) (-?\d+)h(\d+)v(\d+)/g), (m) => m.slice(1).map(Number));

// Shapes are paths of rectangles. Keep the ones that touch a box.
function clip(d, [x, y, w, h]) {
  return d.replace(/M(-?\d+) (-?\d+)h(\d+)v(\d+)h-\d+z/g, (shape, a, b, c, e) => (
    +a < x + w && +a + +c > x && +b < y + h && +b + +e > y ? shape : ""));
}

export function drawLayout(data, label, box) {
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

// Shorter names for wires in the schematics and written on the layout
const WIRE_LABELS = { AR0q: "AR0", CLKnSA: "CLKn", SAoa: "A", SAob: "B", SAqn: "DRn", sel0: "sel" };

// Names written inside the wires, as name, x, y, vertical.
export function wireNames(labels) {
  const g = svg("g", { class: "names" });
  for (const [name, x, y, vertical] of labels) {
    const t = svg("text", { x, y, "text-anchor": "middle", "dominant-baseline": "central" });
    if (vertical) t.setAttribute("transform", `rotate(-90 ${x} ${y})`);
    t.textContent = WIRE_LABELS[name] || name;
    g.append(t);
  }
  return g;
}

// The pointer's position in layout units, and how many pixels one unit takes.
export function locate(root, e) {
  const m = root.getScreenCTM();
  const { x, y } = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
  return { x, y, scale: m.a };
}

export const outline = (rects) => rects.map(([x, y, w, h]) => `M${x} ${y}h${w}v${h}h${-w}z`).join("");
export const grow = ([x, y, w, h], m) => [x - m, y - m, w + 2 * m, h + 2 * m];

// The whole layout, which can be panned and zoomed in the page or expanded.
function buildViewer(host, data) {
  const final = host.dataset.layout === "final";
  const title = final ? "New SRAM layout" : "SRAM layout";
  const { root, layers } = drawLayout(data, title);
  root.setAttribute("role", "group");
  const full = grow([0, 0, data.w, data.h], 60);
  const shade = svg("path", { class: "shade", "fill-rule": "evenodd" });
  const labeled = Object.keys(final ? data.labels : BLOCKS).flatMap((id) => data.labels[id]);
  const names = wireNames(labeled);
  // Each name goes with the top layer of its wire at that point.
  const nameLayers = labeled.map(([name, x, y]) => {
    const n = data.nets[name];
    let top = -1;
    for (let i = 0; i < n.length; i += 5) {
      if (x >= n[i + 1] && x <= n[i + 1] + n[i + 3] && y >= n[i + 2] && y <= n[i + 2] + n[i + 4]) top = Math.max(top, n[i]);
    }
    return LAYER_OF[top];
  });
  const plan = svg("g", { class: "plan" });
  const trace = svg("path", { class: "trace" });
  root.append(shade, dim(data), plan, trace, names);

  const { blocks } = data;
  for (const [id, [x, y, width, height]] of Object.entries(blocks)) {
    const [label, section] = (final ? FINAL_BLOCKS : BLOCKS)[id];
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

  let chosen = null;
  let overlay = true;
  let pinned = null;

  // Dim everything outside a block, or nothing.
  function choose(id) {
    chosen = id;
    shade.setAttribute("d", id ? outline([grow(full, data.w), blocks[id]]) : "");
  }

  const shown = new Set(data.layers.map((l) => l.id));
  const visible = (code) => shown.has(LAYER_OF[code]);
  const toggles = el("span", { className: "layers" });
  data.layers.forEach((layer, i) => {
    const b = button(layer.name, () => {
      const on = !shown.has(layer.id);
      b.setAttribute("aria-pressed", on);
      layers[i].style.display = on ? "" : "none";
      shown[on ? "add" : "delete"](layer.id);
      nameLayers.forEach((id, n) => { if (id === layer.id) names.children[n].style.display = on ? "" : "none"; });
      light(null);
    });
    b.setAttribute("aria-pressed", true);
    b.prepend(el("span", { className: `key ly-${layer.id}` }));
    toggles.append(b);
  });

  // The page and the expanded view each have a button for the block labels.
  const labels = host.querySelector('[data-action="labels"]');
  const readout = host.querySelector("output");
  const toggleLabels = () => {
    overlay = !overlay;
    for (const b of [labels, labelsToo]) b.setAttribute("aria-pressed", overlay);
    viewer.refresh();
  };
  labels.addEventListener("click", toggleLabels);
  const labelsToo = button("labels", toggleLabels);
  labelsToo.setAttribute("aria-pressed", true);
  toggles.append(labelsToo);

  const body = el("div", { className: "body" }, el("div", { className: "viewer-bar" }, toggles));
  const viewer = createViewer({
    host,
    root,
    full,
    minWidth: 300,
    title,
    label: `Expanded ${title}`,
    body,
    // The blocks fade out to show the wiring, and the wires get names once there is room.
    onView: ({ zoom, unit }) => {
      root.classList.toggle("whole", overlay && !chosen && zoom < 1.6);
      plan.style.opacity = clamp((1.8 - zoom) / 0.7, 0, 1);
      names.style.display = unit < 2.4 ? "" : "none";
    },
    onReset: () => choose(null),
    onExpand: () => body.append(readout),
    onClose: () => labels.before(readout),
    canZoomAt: (e) => !e.target.closest("[data-part]"),
  });

  // A pinned net stays lit wherever the pointer goes, until a click pins another or none.
  function light(name) {
    const on = pinned || name;
    const d = on ? outline(netRects(data, on, visible)) : "";
    root.classList.toggle("tracing", Boolean(pinned && d));
    trace.setAttribute("d", d);
    readout.textContent = on ? `${describeInFull(on)}${d ? "" : " (on hidden layers)"}` : "";
  }

  function pin(name) {
    pinned = pinned === name ? null : name;
    light(null);
  }

  function probe(e) {
    const p = locate(root, e);
    return netAt(data, p.x, p.y, 2 / p.scale, visible)[0];
  }

  root.addEventListener("pointermove", (e) => {
    if (e.pointerType === "mouse" && !viewer.pressed && !root.classList.contains("whole")) light(probe(e));
  });
  root.addEventListener("pointerleave", () => light(null));
  // In the page the blocks are links. Expanded, they zoom in.
  root.addEventListener("click", (e) => {
    const block = e.target.closest("[data-part]");
    const moved = viewer.dragged && e.detail;
    const expanded = viewer.dialog.open;
    if (block && (moved || expanded)) e.preventDefault();
    if (moved || (block && !expanded)) return;
    if (block) {
      choose(block.dataset.part);
      viewer.show(grow(blocks[chosen], 60));
      root.focus({ preventScroll: true });
    } else if (!root.classList.contains("whole")) {
      pin(probe(e));
    }
  });

  host.querySelector("img").replaceWith(root);
  viewer.showAll();
}

// Each layout is loaded once: the original, or "final" for the redesign.
const layouts = new Map();

export function loadLayout(which) {
  if (!layouts.has(which)) {
    const promise = fetch(which === "final" ? "/projects/sram/sram-layout-final.json" : "/projects/sram/sram-layout.json")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.statusText))))
      .then((data) => ({ ...data, dummies: data.layers.flatMap((l) => pathRects(l.dummy || "")) }))
      .catch((error) => {
        layouts.delete(which);
        throw error;
      });
    layouts.set(which, promise);
  }
  return layouts.get(which);
}

// Runs once any of the elements is nearly in view.
export function whenNear(nodes, action) {
  if (typeof IntersectionObserver !== "function") {
    action();
    return;
  }
  const observer = new IntersectionObserver((entries) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    observer.disconnect();
    action();
  }, { rootMargin: "600px" });
  for (const node of Array.isArray(nodes) ? nodes : [nodes]) observer.observe(node);
}

const viewers = typeof document === "undefined" ? [] : document.querySelectorAll("#sram-viewer, #sram-viewer-final");
for (const viewer of viewers) {
  const init = () => loadLayout(viewer.dataset.layout).then((data) => buildViewer(viewer, data)).catch((error) => {
    console.error(error);
    // The image stays in place.
    viewer.querySelector("img + .viewer-bar")?.remove();
  });
  // The projects index and the redesign are often not reached, so they wait until they are near.
  if (viewer.dataset.page || viewer.dataset.layout) whenNear(viewer, init);
  else init();
}
