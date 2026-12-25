// Shared DOM mock, fixtures, and data loader for the CNN accelerator JS test suites.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { WIDTH } from "../src/projects/cnn-accelerator/cnn-diagrams.js";
import { loadAdders, loadChip, loadLibrary, loadStates } from "../src/projects/cnn-accelerator/cnn-gates.js";
import { initChip } from "../src/projects/cnn-accelerator/cnn-layout-model.js";

export const FIGURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../src/projects/cnn-accelerator/_figures");
const { LAYOUTS } = process.env; // what the extract_*.py scripts made
const FILE_MAP = {
  "/projects/cnn-accelerator/cnn-cells.json": "cells.json",
  "/projects/cnn-accelerator/cnn-adders.json": "adders.json",
  "/projects/cnn-accelerator/cnn-states.json": "states.json",
  "/projects/cnn-accelerator/cnn-rtl.bin": "rtl/gates.bin",
  "/projects/cnn-accelerator/cnn-hls.bin": "hls/gates.bin",
};

export const baseFetch = async (url) => {
  const rel = FILE_MAP[url];
  if (!rel) return new Response("not found", { status: 404 });
  return new Response(fs.readFileSync(path.join(LAYOUTS, rel)));
};
globalThis.fetch = baseFetch;

const kebabToCamel = (s) => s.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());

function getClasses(node) {
  const raw = node.attrs.class ?? node.className ?? "";
  return raw ? raw.trim().split(/\s+/) : [];
}

function setClasses(node, classes) {
  const value = classes.join(" ");
  node.attrs.class = value;
  node._className = value;
}

function matchesSimple(node, simple) {
  if (!node || typeof node !== "object" || !node.tag) return false;
  let rest = simple;
  const nots = [];
  rest = rest.replace(/:not\(([^)]+)\)/g, (_, inner) => {
    nots.push(inner);
    return "";
  });
  for (const inner of nots) {
    if (matchesSimple(node, inner)) return false;
  }
  const attrRe = /\[([^\]=]+)(?:=(?:"((?:\\.|[^"\\])*)"|([^\]]+)))?\]/g;
  for (const [, name, quoted, unquoted] of rest.matchAll(attrRe)) {
    const val = node.getAttribute(name);
    const rawExpected = quoted ?? unquoted;
    if (rawExpected === undefined) {
      if (val === null || val === undefined) return false;
    } else if (val !== rawExpected.replace(/\\(.)/g, "$1")) {
      return false;
    }
  }
  rest = rest.replace(attrRe, "");
  const idMatch = rest.match(/#([A-Za-z0-9_-]+)/);
  if (idMatch) {
    if (node.getAttribute("id") !== idMatch[1]) return false;
    rest = rest.replace(idMatch[0], "");
  }
  const classes = getClasses(node);
  for (const [, cls] of rest.matchAll(/\.([A-Za-z0-9_-]+)/g)) {
    if (!classes.includes(cls)) return false;
  }
  rest = rest.replace(/\.[A-Za-z0-9_-]+/g, "");
  if (rest && rest !== "*" && node.tag.toLowerCase() !== rest.toLowerCase()) return false;
  return true;
}

function tokenizeSelector(selector) {
  const tokens = [];
  let cur = "";
  let bracket = 0;
  let paren = 0;
  let quote = "";
  const flush = () => {
    if (cur) {
      tokens.push(cur);
      cur = "";
    }
  };
  for (let i = 0; i < selector.length; i += 1) {
    const ch = selector[i];
    if (quote) {
      cur += ch;
      if (ch === "\\" && i + 1 < selector.length) cur += selector[++i];
      else if (ch === quote) quote = "";
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === "[") {
      bracket += 1;
      cur += ch;
    } else if (ch === "]") {
      bracket -= 1;
      cur += ch;
    } else if (ch === "(") {
      paren += 1;
      cur += ch;
    } else if (ch === ")") {
      paren -= 1;
      cur += ch;
    } else if (!bracket && !paren && ch === ">") {
      flush();
      tokens.push(">");
    } else if (!bracket && !paren && /\s/.test(ch)) {
      flush();
    } else {
      cur += ch;
    }
  }
  flush();
  return tokens;
}

function matchesSelector(node, selector) {
  const tokens = tokenizeSelector(selector.trim());
  if (!tokens.length || !matchesSimple(node, tokens.at(-1))) return false;
  let cur = node.parentNode;
  for (let i = tokens.length - 2; i >= 0; i -= 1) {
    if (tokens[i] === ">") {
      const parentSel = tokens[--i];
      if (!cur || !matchesSimple(cur, parentSel)) return false;
      cur = cur.parentNode;
    } else {
      while (cur && !matchesSimple(cur, tokens[i])) cur = cur.parentNode;
      if (!cur) return false;
      cur = cur.parentNode;
    }
  }
  return true;
}

function collectMatches(root, selector, { includeSelf = false } = {}) {
  const selectors = selector.split(",").map((s) => s.trim()).filter(Boolean);
  const found = [];
  const visit = (node, self) => {
    if (!node || typeof node !== "object" || !node.tag) return;
    if (self && selectors.some((sel) => matchesSelector(node, sel))) found.push(node);
    for (const child of node.children) visit(child, true);
  };
  visit(root, includeSelf);
  return found;
}

export const stubCanvasContext = (overrides = {}) => ({
  fillStyle: "",
  strokeStyle: "",
  lineWidth: 1,
  lineJoin: "miter",
  globalAlpha: 1,
  globalCompositeOperation: "source-over",
  font: "",
  textAlign: "",
  textBaseline: "",
  resetTransform() {},
  clearRect() {},
  setTransform() {},
  fillRect() {},
  strokeRect() {},
  beginPath() {},
  moveTo() {},
  lineTo() {},
  closePath() {},
  rect() {},
  fill() {},
  stroke() {},
  save() {},
  restore() {},
  clip() {},
  translate() {},
  rotate() {},
  drawImage() {},
  measureText: (text) => ({ width: String(text).length * 7 }),
  fillText() {},
  strokeText() {},
  ...overrides,
});

export const makeNode = (tag) => {
  const node = {
    tag,
    attrs: {},
    dataset: {},
    style: {
      setProperty(k, v) {
        this[k] = String(v);
      },
      removeProperty(k) {
        delete this[k];
      },
    },
    children: [],
    parentNode: null,
    _className: "",
    textContent: "",
    get className() {
      return this._className;
    },
    set className(v) {
      this._className = String(v);
      this.attrs.class = this._className;
    },
    get id() {
      return this.attrs.id ?? "";
    },
    set id(v) {
      this.attrs.id = String(v);
    },
    get firstChild() {
      return this.children[0] ?? null;
    },
    get firstElementChild() {
      return this.children.find((c) => c && typeof c === "object" && c.tag) ?? null;
    },
    get rows() {
      return collectMatches(this, "tr");
    },
    clientWidth: 800,
    clientHeight: 600,
    clientLeft: 0,
    clientTop: 0,
    scrollWidth: 0,
    scrollLeft: 0,
    disabled: false,
    open: false,
    setAttribute(k, v) {
      const s = String(v);
      this.attrs[k] = s;
      if (k === "class") this._className = s;
      else if (k.startsWith("data-")) this.dataset[kebabToCamel(k.slice(5))] = s;
    },
    getAttribute(k) {
      if (k in this.attrs) return this.attrs[k];
      if (k === "class") return this._className || null;
      if (k.startsWith("data-")) {
        const key = kebabToCamel(k.slice(5));
        return key in this.dataset ? this.dataset[key] : null;
      }
      return null;
    },
    removeAttribute(k) {
      delete this.attrs[k];
      if (k === "class") this._className = "";
      else if (k.startsWith("data-")) delete this.dataset[kebabToCamel(k.slice(5))];
    },
    append(...items) {
      for (const item of items) {
        if (item && typeof item === "object") {
          item.remove?.();
          item.parentNode = this;
        }
        this.children.push(item);
      }
    },
    prepend(...items) {
      for (let i = items.length - 1; i >= 0; i -= 1) {
        const item = items[i];
        if (item && typeof item === "object") {
          item.remove?.();
          item.parentNode = this;
        }
        this.children.unshift(item);
      }
    },
    after(...items) {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx < 0) return;
      const insert = items.map((item) => {
        if (item && typeof item === "object") {
          item.remove?.();
          item.parentNode = this.parentNode;
        }
        return item;
      });
      this.parentNode.children.splice(idx + 1, 0, ...insert);
    },
    replaceChildren(...items) {
      for (const child of this.children) {
        if (child && typeof child === "object" && child.parentNode === this) child.parentNode = null;
      }
      this.children = [];
      this.append(...items);
    },
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
    },
    replaceWith(other) {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx < 0) return;
      if (other && typeof other === "object") {
        other.remove?.();
        other.parentNode = this.parentNode;
      }
      this.parentNode.children.splice(idx, 1, other);
      this.parentNode = null;
    },
    contains(target) {
      let cur = target;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    cloneNode(deep = false) {
      const copy = makeNode(this.tag);
      copy.attrs = { ...this.attrs };
      copy.dataset = { ...this.dataset };
      copy.style = { ...this.style };
      copy._className = this._className;
      copy.textContent = this.textContent;
      if (deep) {
        for (const child of this.children) {
          copy.append(child && typeof child === "object" && child.cloneNode ? child.cloneNode(true) : child);
        }
      }
      return copy;
    },
    querySelectorAll(selector) {
      return collectMatches(this, selector);
    },
    querySelector(selector) {
      return collectMatches(this, selector)[0] ?? null;
    },
    closest(selector) {
      let cur = this;
      while (cur) {
        if (matchesSelector(cur, selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, width: this.clientWidth, height: this.clientHeight };
    },
    setPointerCapture() {},
    hasPointerCapture() {
      return false;
    },
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
      this.dispatch("close", { target: this });
    },
    getContext(type) {
      return type === "2d" ? stubCanvasContext() : null;
    },
    listeners: {},
    focus() {
      const prev = globalThis.document.activeElement;
      if (prev && prev !== this) {
        prev.dispatch("blur", { target: prev, relatedTarget: this });
        let cur = prev;
        while (cur) {
          cur.dispatch("focusout", { target: prev, relatedTarget: this });
          cur = cur.parentNode;
        }
      }
      globalThis.document.activeElement = this;
      this.dispatch("focus", { target: this, relatedTarget: prev });
      let cur = this;
      while (cur) {
        cur.dispatch("focusin", { target: this, relatedTarget: prev });
        cur = cur.parentNode;
      }
    },
    addEventListener(type, fn) {
      this.listeners[type] ??= [];
      this.listeners[type].push(fn);
    },
    removeEventListener(type, fn) {
      if (!this.listeners[type]) return;
      this.listeners[type] = this.listeners[type].filter((item) => item !== fn);
    },
    dispatch(type, event = {}) {
      let stopped = false;
      const ev = {
        target: this,
        preventDefault() {},
        stopPropagation() {
          stopped = true;
        },
        ...event,
      };
      for (const fn of this.listeners[type] ?? []) fn(ev);
      return stopped;
    },
    dispatchBubble(type, event = {}) {
      let cur = this;
      let stopped = false;
      const ev = {
        target: this,
        preventDefault() {},
        stopPropagation() {
          stopped = true;
        },
        ...event,
      };
      while (cur && !stopped) {
        for (const fn of cur.listeners[type] ?? []) fn(ev);
        cur = cur.parentNode;
      }
    },
    click(extra = {}) {
      this.dispatchBubble("click", { pointerType: "mouse", clientX: 0, clientY: 0, ...extra });
    },
  };
  node.classList = {
    contains: (c) => getClasses(node).includes(c),
    add: (...cs) => {
      const next = new Set(getClasses(node));
      for (const c of cs) next.add(c);
      setClasses(node, [...next]);
    },
    remove: (...cs) => {
      const drop = new Set(cs);
      setClasses(node, getClasses(node).filter((c) => !drop.has(c)));
    },
    toggle: (c, force) => {
      const has = getClasses(node).includes(c);
      const want = force === undefined ? !has : Boolean(force);
      if (want) node.classList.add(c);
      else node.classList.remove(c);
      return want;
    },
  };
  return node;
};

const docListeners = new Map();
globalThis.CSS ??= { escape: (s) => String(s).replace(/([^a-zA-Z0-9_-])/g, "\\$1") };
globalThis.devicePixelRatio ??= 1;
globalThis.getComputedStyle ??= () => ({ fontFamily: "sans-serif" });
globalThis.matchMedia ??= () => ({ matches: true });
globalThis.requestAnimationFrame ??= (fn) => {
  fn(0);
  return 0;
};
globalThis.cancelAnimationFrame ??= () => {};
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};
globalThis.Path2D ??= class {
  moveTo() {}
  lineTo() {}
  closePath() {}
};
globalThis.document = {
  activeElement: null,
  body: makeNode("body"),
  createElement: makeNode,
  createElementNS: (_ns, tag) => makeNode(tag),
  querySelectorAll: () => [],
  removeEventListener() {},
  addEventListener(type, fn) {
    docListeners.set(type, [...(docListeners.get(type) ?? []), fn]);
  },
  elementFromPoint: () => null,
};

function decodeEntities(text) {
  return text
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&#39;", "'");
}

function buildMachinesFromHtml() {
  const { machines: specs } = JSON.parse(fs.readFileSync(path.join(FIGURES, "meta.json"), "utf8"));
  const fileChunks = new Map();
  const result = {};
  specs.forEach(({ key, file: rel, index: idx, slice, view: [top, height] }, seq) => {
    if (!fileChunks.has(rel)) {
      fileChunks.set(rel, fs.readFileSync(path.join(FIGURES, rel), "utf8").split('<div class="machine').slice(1));
    }
    const chunk = fileChunks.get(rel)[idx];
    const svgText = chunk.match(/<svg\b[\s\S]*?<\/svg>/)[0];
    let states = [...chunk.matchAll(/<p class="name">([^<]+)<\/p>\s*<p>([^<]+)<\/p>/g)].map((m) => [decodeEntities(m[1]), decodeEntities(m[2])]);
    if (slice) states = states.slice(slice[0], slice[1]);

    const picture = makeNode("svg");
    picture.setAttribute("class", "fig states-copy");
    picture.setAttribute("viewBox", `0 ${top} 250 ${height}`);
    const defs = makeNode("defs");
    const marker = makeNode("marker");
    marker.setAttribute("id", `ah-sm-${seq}`);
    defs.append(marker);
    picture.append(defs);

    const arrow = makeNode("path");
    arrow.setAttribute("d", `M88 ${top + 20}V${top + 40}`);
    arrow.setAttribute("marker-start", `url(#ah-sm-${seq})`);
    arrow.setAttribute("marker-end", `url(#ah-sm-${seq})`);
    picture.append(arrow);

    const nodeMatches = [...svgText.matchAll(/<g class="st node(?: on)?">([\s\S]*?)<\/g>/g)];
    const kept = slice ? nodeMatches.slice(slice[0], slice[1]) : nodeMatches;
    assert.equal(kept.length, states.length, `State count mismatch for ${key}`);
    kept.forEach((_m, i) => {
      const g = makeNode("g");
      g.setAttribute("class", "st node");
      g.setAttribute("data-state", states[i][0]);
      g.setAttribute("data-about", states[i][1]);
      picture.append(g);
    });
    result[key] = picture;
  });
  return result;
}

export const realMachines = buildMachinesFromHtml();

export function assertValidPlan(plan, context) {
  assert.ok(plan && Array.isArray(plan.boxes), `${context}: missing plan.boxes`);
  assert.ok(plan.boxes.length > 0, `${context}: empty plan.boxes`);
  assert.ok(plan.height > 0, `${context}: non-positive height`);
  for (let i = 0; i < plan.boxes.length; i += 1) {
    const a = plan.boxes[i];
    assert.ok(a.x >= 0 && a.y >= 0, `${context}: box ${i} (${a.label}) out of bounds top/left: (${a.x}, ${a.y})`);
    assert.ok(a.x + a.w <= WIDTH + 0.5, `${context}: box ${i} (${a.label}) exceeds WIDTH=${WIDTH}: ${a.x + a.w}`);
    assert.ok(a.y + a.h <= plan.height + 0.5, `${context}: box ${i} (${a.label}) exceeds height=${plan.height}: ${a.y + a.h}`);
    for (let j = i + 1; j < plan.boxes.length; j += 1) {
      const b = plan.boxes[j];
      const overlaps = a.x < b.x + b.w - 0.1 && a.x + a.w > b.x + 0.1 && a.y < b.y + b.h - 0.1 && a.y + a.h > b.y + 0.1;
      assert.ok(!overlaps, `${context}: boxes ${i} (${a.label}) and ${j} (${b.label}) overlap`);
    }
  }
}

export function makeStubDiagram(parts) {
  const root = makeNode("svg");
  for (const [stage, lane] of parts) {
    const g = makeNode("g");
    g.className = "part";
    g.setAttribute("data-stage", stage);
    if (lane !== undefined) g.setAttribute("data-lane", lane);
    g.append(makeNode("rect"));
    root.append(g);
  }
  return root;
}

export function makeHost() {
  const host = makeNode("figure");
  host.className = "viz cells";
  const chipDiv = makeNode("div");
  chipDiv.className = "chip";
  chipDiv.setAttribute("data-zoom", "0.5");
  const svgRoot = makeNode("svg");
  svgRoot.setAttribute("viewBox", "0 0 5000 3000");
  for (const version of ["rtl", "hls"]) {
    const g = makeNode("g");
    g.setAttribute("data-version", version);
    g.setAttribute("transform", `translate(${version === "rtl" ? 0 : 2500} 0)`);
    const cover = makeNode("path");
    cover.className = "cover";
    cover.setAttribute("data-part", "clock");
    const die = makeNode("rect");
    die.className = "die";
    die.setAttribute("width", "2000");
    die.setAttribute("height", "2000");
    g.append(cover, die);
    if (version === "hls") {
      const ram = makeNode("rect");
      ram.className = "cover ram";
      ram.setAttribute("data-part", "image RAM");
      ram.setAttribute("x", "100");
      ram.setAttribute("y", "100");
      ram.setAttribute("width", "400");
      ram.setAttribute("height", "400");
      g.append(ram);
    }
    svgRoot.append(g);
  }
  chipDiv.append(svgRoot);

  const bar = makeNode("div");
  bar.className = "viewer-bar";
  const expand = makeNode("button");
  expand.setAttribute("data-action", "expand");
  const fit = makeNode("button");
  fit.setAttribute("data-action", "fit");
  bar.append(expand, fit);

  const side = makeNode("div");
  side.className = "side";
  const details = makeNode("div");
  details.className = "details";
  const table = makeNode("table");
  table.className = "modules";
  const headTr = makeNode("tr");
  const thTitle = makeNode("td");
  thTitle.textContent = "Area";
  const thRtl = makeNode("th");
  const btnRtl = makeNode("button");
  btnRtl.setAttribute("data-version", "rtl");
  btnRtl.textContent = "RTL";
  thRtl.append(btnRtl);
  const thHls = makeNode("th");
  const btnHls = makeNode("button");
  btnHls.setAttribute("data-version", "hls");
  btnHls.textContent = "HLS";
  thHls.append(btnHls);
  headTr.append(thTitle, thRtl, thHls);
  table.append(headTr);
  for (const part of ["clock", "convolvers", "ReLU and pool"]) {
    const tr = makeNode("tr");
    tr.setAttribute("data-part", part);
    const tdName = makeNode("td");
    const nameBtn = makeNode("button");
    nameBtn.textContent = part;
    tdName.append(nameBtn);
    const tdRtl = makeNode("td");
    const rtlPartBtn = makeNode("button");
    rtlPartBtn.setAttribute("data-version", "rtl");
    rtlPartBtn.textContent = "1";
    tdRtl.append(rtlPartBtn);
    const tdHls = makeNode("td");
    const hlsPartBtn = makeNode("button");
    hlsPartBtn.setAttribute("data-version", "hls");
    hlsPartBtn.textContent = "1";
    tdHls.append(hlsPartBtn);
    tr.append(tdName, tdRtl, tdHls);
    table.append(tr);
  }
  side.append(details, table);
  host.append(chipDiv, bar, side);
  for (const version of ["rtl", "hls"]) {
    const tmpl = makeNode("template");
    tmpl.setAttribute("data-version", version);
    tmpl.content = makeNode("div");
    const dSvg = makeNode("svg");
    if (version === "rtl") {
      const mult = makeNode("g");
      mult.className = "part";
      mult.setAttribute("data-stage", "multiplier");
      mult.setAttribute("data-lane", "0");
      mult.setAttribute("role", "button");
      mult.append(makeNode("rect"));
      const label = makeNode("text");
      label.textContent = "multiplier 1";
      mult.append(label);
      dSvg.append(mult);
    }
    tmpl.content.append(dSvg);
    host.append(tmpl);
  }
  for (const [key, machineSvg] of Object.entries(realMachines)) {
    const tmpl = makeNode("template");
    tmpl.setAttribute("data-machine", key);
    tmpl.content = makeNode("div");
    tmpl.content.append(machineSvg.cloneNode(true));
    host.append(tmpl);
  }
  return { host, chipDiv, svgRoot, bar, side, details, table, btnRtl, btnHls };
}

let cachedData;
export async function loadTestData() {
  if (cachedData) return cachedData;
  const [library, rtl, hls, states, adders] = await Promise.all([
    loadLibrary(),
    loadChip("rtl"),
    loadChip("hls"),
    loadStates(),
    loadAdders(),
  ]);
  initChip(rtl, library, states.rtl, adders.rtl);
  initChip(hls, library, states.hls, adders.hls);
  // Verify initChip is idempotent on repeat calls
  const rtlSize0 = rtl.sizes[0];
  initChip(rtl, library, states.rtl, adders.rtl);
  assert.equal(rtl.sizes[0], rtlSize0);
  const layouts = {
    rtl: JSON.parse(fs.readFileSync(path.join(LAYOUTS, "rtl/layout.json"), "utf8")),
    hls: JSON.parse(fs.readFileSync(path.join(LAYOUTS, "hls/layout.json"), "utf8")),
  };
  cachedData = { library, chips: { rtl, hls }, layouts };
  return cachedData;
}
