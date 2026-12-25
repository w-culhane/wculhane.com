// How fast a 3D view is, over its corner. Shift+D shows or hides it, and it is there from the start when the page's
// address has ?debug. Some browsers don't say how long the GPU takes.
import { el } from "./dom.js";

const FRAMES = 60; // to go by
const POLL = 50; // ms between looking for times from the GPU, which come a few frames later

const sorted = (values) => [...values].sort((a, b) => a - b);
export const at = (values, part) => sorted(values)[Math.min(values.length - 1, Math.floor(values.length * part))];
const push = (values, value) => {
  values.push(value);
  if (values.length > FRAMES) values.shift();
};
const ms = (values) => (values.length ? `${at(values, 0.5).toFixed(1)} ms` : "–");
const short = (n) => (n < 1000 ? `${n}` : n < 1e6 ? `${(n / 1000).toFixed(n < 1e4 ? 1 : 0)}k` : `${(n / 1e6).toFixed(2)}M`);

// What it says, from the times in ms and what the last frame had
export function describe({ frames, cpu, gpu, size: [width, height], sharpness, samples, stats, name }) {
  const [boxes, triangles, calls, pictures] = stats;
  const mean = frames.reduce((sum, time) => sum + time, 0) / frames.length;
  return [
    frames.length ? `${Math.round(1000 / mean)} fps · ${ms(frames)} · 95% under ${at(frames, 0.95).toFixed(1)}` : "move it to measure",
    `GPU ${ms(gpu)} · CPU ${ms(cpu)}`,
    `${width}×${height} · ${Math.round(sharpness * 100)}% sharp · ${samples ? `${samples}× antialiasing` : "no antialiasing"}`,
    `${short(triangles)} triangles · ${short(boxes)} boxes`,
    `${calls} draw calls · ${pictures} flat layers`,
    name,
  ].join("\n");
}

export function createDebug(root) {
  const text = el("pre", { className: "debug-3d" });
  text.setAttribute("aria-hidden", "true");
  root.append(text);
  let canvas = null;
  let gl = null;
  let timer = null; // the extension
  let waiting = []; // for times from the GPU
  let poll = 0;
  let last = null;
  let [frames, cpu, gpu] = [[], [], []];

  function look(next) {
    canvas = next;
    gl = canvas.getContext("webgl2");
    timer = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    const info = gl.getExtension("WEBGL_debug_renderer_info");
    const name = gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
    last = { name, samples: gl.getParameter(gl.SAMPLES) };
    waiting = [];
    [frames, cpu, gpu] = [[], [], []];
  }
  function show() {
    if (last?.stats) text.textContent = describe({ ...last, frames, cpu, gpu });
  }
  function collect() {
    poll = 0;
    if (gl.isContextLost()) {
      waiting = [];
      return;
    }
    const isWrong = gl.getParameter(timer.GPU_DISJOINT_EXT); // such as when it changed speed
    while (waiting.length && gl.getQueryParameter(waiting[0], gl.QUERY_RESULT_AVAILABLE)) {
      const query = waiting.shift();
      if (!isWrong) push(gpu, gl.getQueryParameter(query, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(query);
    }
    show();
    if (waiting.length) poll = setTimeout(collect, POLL);
  }

  return {
    // Draw a frame, and return what that does.
    draw(viewer, next, sharpness) {
      if (next !== canvas) look(next);
      const query = timer && waiting.length < FRAMES ? gl.createQuery() : null;
      if (query) gl.beginQuery(timer.TIME_ELAPSED_EXT, query);
      const start = performance.now();
      try {
        return viewer.draw();
      } finally {
        push(cpu, performance.now() - start);
        if (query) {
          gl.endQuery(timer.TIME_ELAPSED_EXT);
          waiting.push(query);
          if (!poll) poll = setTimeout(collect, POLL);
        }
        Object.assign(last, { size: [canvas.width, canvas.height], sharpness, stats: viewer.stats() });
        show();
      }
    },
    // How long it was from one frame to when the browser was ready for the next
    add(time) {
      push(frames, time);
      show();
    },
    destroy() {
      clearTimeout(poll);
      text.remove();
    },
  };
}
