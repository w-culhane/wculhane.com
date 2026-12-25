// Draws the parts of a layout that there are a lot of with WebGL2: flat cells, the inside of cells, wires, and
// vias. Everything is an instanced rectangle. The shader finds how much of each pixel a rectangle covers, so
// that thin wires don't shimmer. Each layer of metal is first drawn by itself, as how much of each pixel is in
// it, so that it can fade or turn into outlines as a whole.
import { COLORS } from "./cnn-colors.js";
import { HEIGHT, isLow, layerOf, ownersOf, SITE, WIDTHS } from "./cnn-gates.js";
import { BACKGROUND } from "./cnn-shades.js";

const TILE = 16; // µm, of the squares that wires and vias are sorted into
const LONGEST = [16, 64, 1e4]; // µm. Wires are sorted by length too, since tiles have where they start.
const WIDE = 1024; // of the textures that hold lists
const UNITS = 400; // per µm, for wires and vias
const REACH = 0.5; // µm that the widest wires and vias go past their middles

const COMMON = `#version 300 es
precision highp float; precision highp int; precision highp usampler2D; precision highp isampler2D;
uniform vec4 view; // corner in µm, pixels per µm, height in pixels
uniform vec2 grow; // black edge and inset of the clear part, in pixels
uniform float wide; uniform int only; uniform usampler2D state;
flat out vec4 box; flat out float hole; flat out vec4 paint;
void place(vec4 r, bool isHole, bool keep) {
  vec2 a = (r.xy - view.xy) * view.z, b = (r.zw - view.xy) * view.z;
  box = vec4(a.x, view.w - b.y, b.x, view.w - a.y);
  hole = isHole ? 1. : 0.;
  int i = gl_VertexID % 6;
  vec2 corner = vec2(i == 1 || i == 2 || i == 4, i == 2 || i == 4 || i == 5);
  vec2 p = mix(box.xy - grow.x - .5, box.zw + grow.x + .5, corner);
  gl_Position = keep ? vec4(p / vec2(wide, view.w) * 2. - 1., 0, 1) : vec4(2, 2, 2, 1);
}
bool wanted(uint net) {
  if (only == 0) return true;
  bool own = texelFetch(state, ivec2(net % ${WIDE}u, net / ${WIDE}u), 0).r > 0u;
  return own == (only == 2);
}`;
const VERTEX = {
  // As packed below, and the same box as wireBox()
  wire: `layout(location=0) in uvec3 a;
const float widths[${WIDTHS.length}] = float[](${WIDTHS.map((w) => w.toFixed(3)).join()});
void main() {
  uint code = a.y >> 27;
  float w = widths[(code >> 1) - 1u];
  vec2 along = (code & 1u) == 1u ? vec2(0, 1) : vec2(1, 0), side = (1. - along) * w / 2.;
  vec2 at = vec2(a.x & 0x3ffffu, a.y & 0x3ffffu) / ${UNITS}., end = at + along * float(a.z & 0x3ffffu) / ${UNITS}.;
  if ((a.z & 0x40000000u) == 0u) at -= along * w / 2.;
  if ((a.z & 0x80000000u) == 0u) end += along * w / 2.;
  place(vec4(at - side, end + side), false, wanted((a.x >> 18) | ((a.y >> 18) & 511u) << 14));
}`,
  via: `layout(location=0) in uvec2 a; uniform isampler2D shapes;
void main() {
  int i = gl_VertexID / 6;
  vec4 r = vec4(texelFetch(shapes, ivec2(i % ${WIDE}, i / ${WIDE}), 0)) / 1000.;
  vec2 at = vec2(a.x & 0x3ffffu, a.y & 0x3ffffu) / ${UNITS}.;
  bool isHole = r.x > r.z;
  place(at.xyxy + (isHole ? r.zyxw : r), isHole, wanted((a.x >> 18) | ((a.y >> 18) & 511u) << 14));
}`,
  // The rectangles in a cell. Site and row, then its width in sites, turn, and kind
  inside: `layout(location=0) in uvec2 a; uniform isampler2D shapes; uniform vec2 origin;
void main() {
  int i = gl_VertexID / 6;
  vec4 r = vec4(texelFetch(shapes, ivec2(i % ${WIDE}, i / ${WIDE}), 0)) / 1000.;
  bool isHole = r.x > r.z;
  if (isHole) r = r.zyxw;
  float w = float(a.y & 255u) * ${SITE};
  if ((a.y & 512u) > 0u) r = vec4(w - r.z, r.y, w - r.x, r.w);
  if ((a.y & 256u) > 0u) r = vec4(r.x, ${HEIGHT} - r.w, r.z, ${HEIGHT} - r.y);
  vec2 at = origin + vec2(float(a.x & 65535u) * ${SITE}, float(a.x >> 16) * ${HEIGHT});
  place(at.xyxy + r, isHole, true);
}`,
  cell: `layout(location=0) in uvec2 a; layout(location=1) in uint style; layout(location=2) in uint hint;
uniform vec2 origin; uniform float gap; uniform vec3 strengths; uniform int part; uniform sampler2D palette;
void main() {
  vec2 at = origin + vec2(float(a.x & 65535u) * ${SITE}, float(a.x >> 16) * ${HEIGHT});
  bool lit = hint > 0u;
  vec4 color = texelFetch(palette, ivec2(style, lit && part == 1 ? 1 : 0), 0);
  paint = vec4(color.rgb, 1) * (part == 0 ? strengths.x : lit ? strengths.z : strengths.y);
  if (part == 2) paint = vec4(1);
  // In a mask, only the cells that stand out, which alpha has when nothing is lit
  place(vec4(at + gap, at + vec2(float(a.y & 255u) * ${SITE}, ${HEIGHT}) - gap), false, part != 2 || (strengths.x > 0. ? lit : color.a > .5));
}`,
  box: `layout(location=0) in vec4 a; layout(location=1) in float kind;
void main() { place(a, kind > 0., true); }`,
};
const COVER = `#version 300 es
precision highp float;
uniform vec2 grow; uniform vec4 color; uniform bool isCell;
flat in vec4 box; flat in float hole; flat in vec4 paint; out vec4 o;
float cover(float g) {
  vec2 d = clamp(min(box.zw + g, gl_FragCoord.xy + .5) - max(box.xy - g, gl_FragCoord.xy - .5), 0., 1.);
  return d.x * d.y;
}
void main() {
  if (isCell) o = paint * cover(0.);
  else if (color.a > 0.) o = color * cover(grow.x);
  else if (hole > 0.) o = vec4(0, 0, 0, cover(0.));
  else o = vec4(cover(0.), grow.x > 0. ? cover(grow.x) : 0., grow.y > 0. ? cover(-grow.y) : 0., 0);
}`;
const SCREEN = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0, 1); }`;
// Cover has how much of each pixel is in a layer, its black edges, the part that clears, and holes
const LAYER = `#version 300 es
precision highp float;
uniform sampler2D source; uniform vec4 color; uniform vec4 amounts; uniform int kind; out vec4 o;
void main() {
  vec4 c = texelFetch(source, ivec2(gl_FragCoord.xy), 0);
  if (kind == 1) { o = c * amounts.x; return; }
  if (kind == 2) { o = vec4(0, 0, 0, amounts.x * (1. - c.a)); return; }
  float hole = c.a * amounts.z;
  vec4 p = vec4(color.rgb * c.r, c.r + c.g * (1. - c.r)) * (1. - c.b * amounts.y);
  o = vec4(p.rgb * (1. - hole), hole + p.a * (1. - hole)) * amounts.x;
}`;

const rgb = (color) => (color[0] === "#" ? [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16)) : color.match(/\d+/g).map(Number));
const unit = (color) => [...rgb(color).map((v) => v / 255), 1];

// The largest rectangles that fit in a shape with square corners. They overlap, so that there are no
// seams between them.
export function rectanglesIn(points) {
  const [xs, ys] = [0, 1].map((side) => [...new Set(points.filter((_, i) => i % 2 === side))].sort((a, b) => a - b));
  const inside = (x, y) => {
    let is = false;
    for (let i = 0; i < points.length; i += 2) {
      const j = (i + 2) % points.length;
      if (points[i] === points[j] && points[i] > x && (points[i + 1] > y) !== (points[j + 1] > y)) is = !is;
    }
    return is;
  };
  const grid = ys.slice(1).map((y, b) => xs.slice(1).map((x, a) => inside((x + xs[a]) / 2, (y + ys[b]) / 2)));
  const full = (a1, b1, a2, b2) => {
    if (a1 < 0 || b1 < 0 || a2 >= xs.length || b2 >= ys.length) return false;
    for (let b = b1; b < b2; b += 1) for (let a = a1; a < a2; a += 1) if (!grid[b][a]) return false;
    return true;
  };
  const list = [];
  for (let b1 = 0; b1 < grid.length; b1 += 1) for (let a1 = 0; a1 < grid[0].length; a1 += 1) {
    for (let b2 = b1 + 1; b2 < ys.length && full(a1, b1, a1 + 1, b2); b2 += 1) {
      let a2 = a1 + 1;
      while (full(a1, b1, a2 + 1, b2)) a2 += 1;
      if (!full(a1 - 1, b1, a2, b2) && !full(a1, b1 - 1, a2, b2) && !full(a1, b1, a2, b2 + 1)) list.push([xs[a1], ys[b1], xs[a2], ys[b2]]);
    }
  }
  return list;
}

// Put things in order by group and tile, and say where each tile starts.
function sorted(count, keyCount, keyOf) {
  const first = new Uint32Array(keyCount + 1);
  const places = new Uint32Array(count);
  for (let i = 0; i < count; i += 1) {
    places[i] = keyOf(i);
    first[places[i] + 1] += 1;
  }
  for (let i = 0; i < keyCount; i += 1) first[i + 1] += first[i];
  const next = first.slice();
  for (let i = 0; i < count; i += 1) places[i] = next[places[i]]++;
  return [first, places];
}

// The wires, vias, and cells of a chip in the form that the shaders take:
//   wires  x and 14 bits of the net, y and the rest of the net and the code, length and the ends that are flush
//   vias   x and 14 bits of the net, y and the rest of the net
//   cells  site and row, width in sites and turn
export function pack({ size, origin, wire, via, firstWire, firstVia, count, x, y, turn, kind, kinds }, viaKinds) {
  const across = Math.ceil(size[0] / TILE);
  const tiles = across * Math.ceil(size[1] / TILE);
  const tileOf = (a, b) => Math.max(0, Math.floor(b / TILE)) * across + Math.max(0, Math.floor(a / TILE));

  const wireNet = ownersOf(firstWire);
  const [wireFirst, wirePlace] = sorted(wire.code.length, 24 * tiles, (i) => {
    const [code, long] = [wire.code[i], wire.length[i]];
    const group = (Math.min(code >> 1, 4) - 1) * 6 + (code & 1) * 3 + (long <= LONGEST[0] ? 0 : long <= LONGEST[1] ? 1 : 2);
    return group * tiles + tileOf(wire.x[i], wire.y[i]);
  });
  const wires = new Uint32Array(3 * wire.code.length);
  for (let i = 0; i < wire.code.length; i += 1) {
    const at = 3 * wirePlace[i];
    wires[at] = Math.round(wire.x[i] * UNITS) | (wireNet[i] << 18);
    wires[at + 1] = Math.round(wire.y[i] * UNITS) | ((wireNet[i] >> 14) << 18) | (wire.code[i] << 27);
    wires[at + 2] = Math.round(wire.length[i] * UNITS) | (wire.flush[i] << 30);
  }

  const viaNet = ownersOf(firstVia);
  const [viaFirst, viaPlace] = sorted(via.code.length, viaKinds * tiles, (i) => via.code[i] * tiles + tileOf(via.x[i], via.y[i]));
  const vias = new Uint32Array(2 * via.code.length);
  for (let i = 0; i < via.code.length; i += 1) {
    const at = 2 * viaPlace[i];
    vias[at] = Math.round(via.x[i] * UNITS) | (viaNet[i] << 18);
    vias[at + 1] = Math.round(via.y[i] * UNITS) | ((viaNet[i] >> 14) << 18);
  }

  const cells = new Uint32Array(2 * count);
  for (let i = 0; i < count; i += 1) {
    cells[2 * i] = Math.round((x[i] - origin[0]) / SITE) | (Math.round((y[i] - origin[1]) / HEIGHT) << 16);
    cells[2 * i + 1] = Math.round(kinds[kind[i]].width / SITE) | (turn[i] << 8);
  }
  return { across, tiles, wireFirst, wires, wirePlace, viaFirst, vias, cells };
}

// This is null without WebGL2, or if that is done without a graphics card, which is slower than a 2D canvas.
export function createGl(canvas, library) {
  const gl = canvas.getContext("webgl2", { antialias: false, failIfMajorPerformanceCaveat: true });
  if (!gl) return null;

  // ---- Programs ----
  const compile = (vertex, fragment) => {
    const program = gl.createProgram();
    for (const [type, text] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    return program;
  };
  const programs = Object.fromEntries([...Object.entries(VERTEX).map(([name, text]) => [name, compile(`${COMMON}\n${text}`, COVER)]), ["layer", compile(SCREEN, LAYER)]]);
  const at = {};
  for (const [name, program] of Object.entries(programs)) {
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      if (!gl.isContextLost()) console.error(name, gl.getProgramInfoLog(program), ...gl.getAttachedShaders(program).map((shader) => gl.getShaderInfoLog(shader)));
      return null;
    }
    at[name] = {};
    for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i += 1) {
      const { name: uniform } = gl.getActiveUniform(program, i);
      at[name][uniform] = gl.getUniformLocation(program, uniform);
    }
    gl.useProgram(program);
    ["state", "shapes", "palette", "source"].forEach((texture, i) => gl.uniform1i(at[name][texture] ?? null, i));
  }
  let now = null;
  const use = (name) => {
    gl.useProgram(programs[name]);
    now = at[name];
  };

  // ---- Data ----
  const buffer = (data, usage = gl.STATIC_DRAW) => {
    const made = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, made);
    gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    return made;
  };
  const texture = (slot, format, w, h, layout, type, data) => {
    const made = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + slot);
    gl.bindTexture(gl.TEXTURE_2D, made);
    for (const side of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, side, gl.NEAREST);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, format, w, h, 0, layout, type, data);
    return made;
  };

  // Rectangles in each kind of cell, in runs by what they are, and then in each via, by layer
  const shapes = [];
  const run = (rects) => {
    shapes.push(...rects);
    return [shapes.length - rects.length, rects.length];
  };
  const flipped = ([a, b, c, d]) => [c, b, a, d]; // a hole
  const all = (some) => some.flatMap(rectanglesIn);
  const kinds = library.kinds.map((kind) => {
    const [diffusion, poly, contact, metal1] = kind.shapes;
    const devices = (type) => kind.transistors.filter((device) => device[0] === type).map((device) => device[2]);
    return {
      "nmos-diffusion": run(all(diffusion.filter(isLow))), "pmos-diffusion": run(all(diffusion.filter((p) => !isLow(p)))),
      poly: run(all(poly)), nmos: run(devices("NMOS")), pmos: run(devices("PMOS")), metal1: run([...all(metal1), ...all(contact).map(flipped)]),
    };
  });
  const viaRuns = library.vias.map((via) => {
    const layers = {};
    for (const [name, boxes] of Object.entries(via)) {
      const metal = Number(name.match(/\d+/)[0]);
      const isHole = name.startsWith("via");
      const layer = layerOf(isHole ? metal + 1 : metal);
      layers[layer] ??= [];
      for (const [x, y, w, h] of boxes) layers[layer].push(isHole ? flipped([x, y, x + w, y + h]) : [x, y, x + w, y + h]);
    }
    return Object.fromEntries(Object.entries(layers).map(([layer, list]) => [layer, run(list)]));
  });
  const rows = Math.ceil(shapes.length / WIDE);
  const shapeData = new Int16Array(WIDE * rows * 4);
  shapes.forEach((r, i) => shapeData.set(r, 4 * i));
  texture(1, gl.RGBA16I, WIDE, rows, gl.RGBA_INTEGER, gl.SHORT, shapeData);

  const METALS = ["metal1", "metal2", "metal3", "metal4"];

  const loaded = new WeakMap();
  function load(chip, { stripes, rest, restVias }) {
    if (loaded.has(chip)) return loaded.get(chip);
    const { wires, vias, cells, across, tiles, wireFirst, viaFirst } = chip.packed ?? pack(chip, viaRuns.length);
    chip.packed = null; // The graphics card has it now.
    const boxes = (list, holes = []) => ({
      count: list.length + holes.length,
      buffer: buffer(new Float32Array([list, holes].flatMap((some, isHole) => some.flatMap(([x, y, w, h]) => [x, y, x + w, y + h, isHole])))),
    });
    const netRows = Math.ceil(chip.port.length / WIDE);
    const data = {
      across, tiles, wireFirst, viaFirst, cells, netRows,
      wireBuffer: buffer(wires), viaBuffer: buffer(vias), cellBuffer: buffer(cells),
      styleBuffer: buffer(new Uint8Array(chip.count), gl.DYNAMIC_DRAW),
      hints: new Uint8Array(chip.count), hintBuffer: buffer(new Uint8Array(chip.count), gl.DYNAMIC_DRAW),
      nearBuffer: gl.createBuffer(),
      ground: boxes([[0, 0, ...chip.size]]), ram: null,
      rails: boxes(chip.rails.map(([x, y, long, wide]) => [x, y - wide / 2, long, wide])),
      stripes: boxes(stripes), rings: boxes(rest, restVias),
      palette: texture(2, gl.RGBA8, 256, 2, gl.RGBA, gl.UNSIGNED_BYTE, null),
      state: texture(0, gl.R8UI, WIDE, netRows, gl.RED_INTEGER, gl.UNSIGNED_BYTE, new Uint8Array(WIDE * netRows)),
      style: null, own: null, // what is in the last two and styleBuffer
    };
    loaded.set(chip, data);
    return data;
  }

  // ---- Targets ----
  const targets = {};
  function targetOf(name, slot) {
    let target = targets[name];
    if (target?.w !== canvas.width || target.h !== canvas.height) {
      if (target) {
        gl.deleteTexture(target.texture);
        gl.deleteFramebuffer(target.frame);
      }
      target = { w: canvas.width, h: canvas.height, texture: texture(slot, gl.RGBA8, canvas.width, canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, null), frame: gl.createFramebuffer() };
      gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, target.texture, 0);
      targets[name] = target;
    }
    return target;
  }
  const joinUp = () => gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_COLOR, gl.ONE, gl.ONE_MINUS_SRC_ALPHA); // the union, whatever the order
  const goOver = () => gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  let view = null; // the uniforms that every program has
  function start(name, { grow = [0, 0], color = [0, 0, 0, 0], only = 0 } = {}) {
    use(name);
    gl.uniform4f(now.view, ...view.at);
    gl.uniform1f(now.wide, canvas.width);
    gl.uniform2f(now.grow, ...grow);
    gl.uniform4f(now.color, ...color);
    gl.uniform1i(now.only ?? null, only);
    gl.uniform1i(now.isCell, name === "cell" ? 1 : 0);
    if (now.origin) gl.uniform2f(now.origin, ...view.origin);
  }
  function attribute(place, made, size, type, stride, offset, isFloat) {
    gl.bindBuffer(gl.ARRAY_BUFFER, made);
    gl.enableVertexAttribArray(place);
    if (isFloat) gl.vertexAttribPointer(place, size, type, false, stride, offset);
    else gl.vertexAttribIPointer(place, size, type, stride, offset);
    gl.vertexAttribDivisor(place, 1);
  }
  const onlyFirst = () => {
    gl.disableVertexAttribArray(1);
    gl.disableVertexAttribArray(2);
  };
  function drawBoxes({ count, buffer: made }, options) {
    if (!count) return;
    start("box", options);
    attribute(0, made, 4, gl.FLOAT, 20, 0, true);
    attribute(1, made, 1, gl.FLOAT, 20, 16, true);
    gl.disableVertexAttribArray(2);
    gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
  }
  // The runs of a group that are in tiles, joined where one ends where the next starts
  function eachRun(data, first, group, [x1, y1, x2, y2], each) {
    const down = data.tiles / data.across;
    const inside = (v, most) => Math.min(most - 1, Math.max(0, Math.floor(v / TILE)));
    let [from, to] = [-1, -1];
    for (let row = inside(y1, down); row <= inside(y2, down); row += 1) {
      const base = group * data.tiles + row * data.across;
      const [a, b] = [first[base + inside(x1, data.across)], first[base + inside(x2, data.across) + 1]];
      if (a === b) continue;
      if (a === to) to = b;
      else {
        if (to > from) each(from, to - from);
        [from, to] = [a, b];
      }
    }
    if (to > from) each(from, to - from);
  }
  function drawWires(data, layer, [x1, y1, x2, y2], options) {
    start("wire", options);
    onlyFirst();
    const metal = METALS.indexOf(layer);
    for (let group = metal * 6; group < metal * 6 + 6; group += 1) {
      const long = LONGEST[group % 3];
      const isTall = group % 6 >= 3;
      eachRun(data, data.wireFirst, group, [x1 - REACH - (isTall ? 0 : long), y1 - REACH - (isTall ? long : 0), x2 + REACH, y2 + REACH], (from, count) => {
        attribute(0, data.wireBuffer, 3, gl.UNSIGNED_INT, 12, 12 * from);
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, count);
      });
    }
  }
  function drawVias(data, layer, [x1, y1, x2, y2], options) {
    start("via", options);
    onlyFirst();
    viaRuns.forEach((runs, code) => {
      if (!runs[layer]) return;
      const [first, many] = runs[layer];
      eachRun(data, data.viaFirst, code, [x1 - REACH, y1 - REACH, x2 + REACH, y2 + REACH], (from, count) => {
        attribute(0, data.viaBuffer, 2, gl.UNSIGNED_INT, 8, 8 * from);
        gl.drawArraysInstanced(gl.TRIANGLES, 6 * first, 6 * many, count);
      });
    });
  }
  // Put a target on the screen or on another one.
  function put(source, frame, { kind = 0, color = [0, 0, 0, 1], strength = 1, clear = 0, holes = 1 }) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    goOver();
    use("layer");
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, source.texture);
    gl.uniform1i(now.kind, kind);
    gl.uniform4f(now.color, ...color);
    gl.uniform4f(now.amounts, strength, clear, holes, 0);
    onlyFirst();
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function begin(target) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.frame);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  function prepare(chip, look, own, bars) {
    const data = load(chip, bars);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, data.palette);
    if (data.style !== look.style) {
      data.style = look.style;
      gl.bindBuffer(gl.ARRAY_BUFFER, data.styleBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, look.style);
      const colors = new Uint8Array(2048);
      look.styles.forEach((color, i) => colors.set([...rgb(color), look.outside[i] ? 0 : 255], 4 * i));
      look.bright.forEach((color, i) => colors.set([...rgb(color), 255], 1024 + 4 * i));
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 256, 2, gl.RGBA, gl.UNSIGNED_BYTE, colors);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, data.state);
    if (own && data.own !== own) {
      data.own = own;
      const nets = new Uint8Array(WIDE * data.netRows);
      nets.set(own);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, WIDE, data.netRows, gl.RED_INTEGER, gl.UNSIGNED_BYTE, nets);
    }
    return data;
  }

  // Start a picture. Outside of the layouts it is clear.
  function clear() {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
  }

  // What is below the text and what is lit, for one chip
  //   box, real      what is in view in µm, and pixels per µm
  //   pixel          pixels of the canvas in one of the page
  //   look           the colors of cells, as lookAt() has them
  //   own, hinted    the nets of what is selected, and which cells stay bright, or null
  //   cells          the ones in view, which are only needed when they are hinted or near
  //   base, near     how strong flat cells and what is inside of them are
  //   gap            around cells, in µm
  //   layers         [name, strength, how much it is only outlines] for the metal over the cells
  //   outer, inner   how strong the wires that aren't in own are, and the ones that are
  //   tint           how much is left inside of outlines
  //   edge, line     the black around shapes in µm, or 0, and the width of outlines
  //   bars, power    the power wires, and { stripes, rings, clear } for how strong they are, or null
  function draw(chip, { box, real, pixel, look, own, hinted, cells, ram, base, near, gap, layers, outer, inner, tint, edge, line, bars, power, shown }) {
    const data = prepare(chip, look, own, bars);
    view = { at: [box[0], box[1], real, canvas.height], origin: chip.origin };
    const cover = targetOf("cover", 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    goOver();
    drawBoxes(data.ground, { color: unit(BACKGROUND) });
    if (ram) {
      const [x, y, w, h] = ram.box;
      data.ram ??= { count: 1, buffer: buffer(new Float32Array([x, y, x + w, y + h, 0])) };
      drawBoxes(data.ram, { color: unit(ram.color) });
    }

    // Cells are in rows, so the ones in view are at least in a run of rows.
    const { rows: starts } = chip;
    const rowAt = (y) => Math.min(starts.length - 1, Math.max(0, y));
    const from = starts[rowAt(Math.floor((box[1] - chip.origin[1]) / HEIGHT))];
    const to = starts[rowAt(Math.floor((box[3] - chip.origin[1]) / HEIGHT) + 1)];
    if (hinted) {
      for (const cell of cells) data.hints[cell] = hinted(cell) ? 1 : 0;
      gl.bindBuffer(gl.ARRAY_BUFFER, data.hintBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, from, data.hints, from, to - from);
    }
    const drawCells = (part, strengths, inset) => {
      if (to <= from) return;
      start("cell");
      attribute(0, data.cellBuffer, 2, gl.UNSIGNED_INT, 8, 8 * from);
      attribute(1, data.styleBuffer, 1, gl.UNSIGNED_BYTE, 1, from);
      attribute(2, data.hintBuffer, 1, gl.UNSIGNED_BYTE, 1, from);
      gl.uniform1f(now.gap, inset);
      gl.uniform3f(now.strengths, ...strengths);
      gl.uniform1i(now.part, part);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, to - from);
    };
    drawCells(hinted ? 1 : 0, [base, 0.2, 1 - 0.4 * near], gap);

    if (near) {
      const sheet = targetOf("sheet", 3);
      begin(sheet);
      goOver();
      // Together by kind, which each have their own rectangles
      const counts = new Uint32Array(kinds.length + 1);
      for (const cell of cells) counts[chip.kind[cell] + 1] += 1;
      for (let i = 0; i < kinds.length; i += 1) counts[i + 1] += counts[i];
      const next = counts.slice();
      const list = new Uint32Array(2 * cells.length);
      for (const cell of cells) {
        const p = 2 * next[chip.kind[cell]]++;
        list[p] = data.cells[2 * cell];
        list[p + 1] = data.cells[2 * cell + 1];
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, data.nearBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, list, gl.STREAM_DRAW);
      const drawInside = (what, options) => {
        start("inside", options);
        onlyFirst();
        for (let i = 0; i < kinds.length; i += 1) {
          const [first, many] = kinds[i][what];
          if (counts[i + 1] === counts[i] || !many) continue;
          attribute(0, data.nearBuffer, 2, gl.UNSIGNED_INT, 8, 8 * counts[i]);
          gl.drawArraysInstanced(gl.TRIANGLES, 6 * first, 6 * many, counts[i + 1] - counts[i]);
        }
      };
      for (const layer of ["nmos-diffusion", "pmos-diffusion", "poly", "nmos", "pmos"]) {
        if (!shown.has(layer.split("-")[0])) continue;
        if (layer === "poly") drawInside("poly", { grow: [edge * real, 0], color: [0, 0, 0, 1] });
        drawInside(layer, { color: unit(COLORS.layers[layer]) });
      }
      if (shown.has("metal1")) {
        begin(cover);
        joinUp();
        const options = { grow: [edge * real, 0] };
        drawBoxes(data.rails, options);
        drawWires(data, "metal1", box, options);
        drawVias(data, "metal1", box, options);
        drawInside("metal1", options);
        put(cover, sheet.frame, { color: unit(COLORS.layers.metal1) });
      }
      if (hinted || own) {
        begin(cover);
        goOver();
        drawCells(2, [hinted ? 1 : 0, 0, 0], 0);
        put(cover, sheet.frame, { kind: 2, strength: hinted ? 0.8 : 0.6 });
      }
      put(sheet, null, { kind: 1, strength: near });
    }

    for (const only of own ? [1, 2] : [0]) {
      for (const [layer, strength, cleared] of layers) {
        begin(cover);
        joinUp();
        const options = { grow: [edge * real, cleared ? line * pixel : 0], only };
        drawWires(data, layer, box, options);
        if (edge) drawVias(data, layer, box, options);
        put(cover, null, { color: unit(COLORS.layers[layer]), strength: strength * (only === 2 ? inner : outer), clear: cleared * (1 - tint), holes: 1 - 0.6 * cleared });
      }
    }

    if (power) {
      const color = unit(COLORS.layers.power);
      begin(cover);
      joinUp();
      drawBoxes(data.stripes, { grow: [0, 2 * pixel] });
      put(cover, null, { color, strength: power.stripes, clear: 1 - 0.35 * (1 - power.clear) });
      begin(cover);
      joinUp();
      drawBoxes(data.rings, { grow: [edge * real, 0] });
      put(cover, null, { color, strength: power.rings });
    }
  }
  return { clear, draw };
}
