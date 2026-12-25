// The viewer for layouts in 3D, with its controls. stack3d draws the layouts, and each project's script makes
// the scene.
import { createCompass } from "./compass.js";
import { el, hexInt, svg, whenNear } from "./dom.js";
import { rulersOf } from "./rulers.js";
import { bindExpand, bindPanZoom, createViewerDialog, ZOOM_STEP } from "./viewer.js";

const SHINE = 12; // like brushed metal
const VIEW = [-0.5, 0.75]; // which way it faces and how far down it looks at first, in radians
const VIEWS = { fit: VIEW, top: [0, Math.PI / 2], side: [0, 0], low: [-0.5, 0.14] };
const [MOST, START] = [10, 3]; // how much taller than it actually is it can be, and is at first
const MOVE = 280; // how long moving to a view takes, in ms
const LONGEST = 32; // that a frame counts for, so that slow ones don't skip the rest of a move

const SLOW = 24; // ms for each frame that is slow enough to make them less sharp while the view moves
const SAMPLES = 8; // frames to go by before each change
const [STEP, LEAST] = [0.8, 0.5]; // how much less sharp that makes them each time, and at most
const PATIENCE = 4; // changes that could have been, while frames are fast, before it tries sharper ones
// Smoothing edges takes a lot longer, so leave it out where there are at least this many pixels of the screen in each
// one of the page, and boxes in the scene.
const [DENSE, CROWDED] = [1.75, 100_000];
const REST = 150; // ms after it stops until it is sharp again

export const rgb = hexInt;

const BUSY = 8; // ms to work for before letting the page respond

// A function that waits for the page to respond to anything new, if it has been a while since it last could
function createPause() {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < BUSY) return;
    await (globalThis.scheduler?.yield?.() ?? new Promise((resolve) => { setTimeout(resolve); }));
    since = performance.now();
  };
}

// Some browsers remember that a script failed, so each try has its own address for it.
export async function loadStack3d(attempt) {
  const { default: init, Viewer } = await import(`/js/stack3d.js${attempt ? `?try=${attempt}` : ""}`);
  await init();
  return Viewer;
}

// How sharp frames should be while the view moves, as a part of all of the pixels across, from how long they take.
// This is for devices that are too slow to draw all of them.
export function createPacer() {
  let steps = 0; // down from all of the pixels
  let first = 0; // how long frames took before it went down
  let isDone = false; // since fewer pixels didn't help, such as when the browser limits frames to save power
  let [fast, wait, isTrying] = [0, PATIENCE, false]; // for sharper ones
  let times = [];
  return {
    get part() { return STEP ** steps; },
    // For when what it draws changes
    restart() {
      [steps, first, isDone, times] = [0, 0, false, []];
      [fast, wait, isTrying] = [0, PATIENCE, false];
    },
    add(took) {
      if (isDone) return;
      times.push(took);
      if (times.length < SAMPLES) return;
      const pace = times.sort((a, b) => a - b)[SAMPLES / 2];
      times = [];
      if (pace > SLOW && isTrying) wait *= 2; // so that it doesn't keep going back and forth
      isTrying = false;
      fast = pace <= SLOW ? fast + 1 : 0;
      if (fast) {
        first = 0;
        if (steps && fast >= wait) {
          steps -= 1;
          fast = 0;
          isTrying = true;
        }
      } else if (STEP ** (steps + 1) >= LEAST) {
        // Frames wait for the screen, so one step can help without it showing here. Only the last one tells.
        first ||= pace;
        steps += 1;
      } else {
        if (first && pace > 0.92 * first) {
          steps = 0;
          isDone = true;
        }
        first = 0;
      }
    },
  };
}

// Show a scene in a figure that has the picture and the buttons, as _figures/controls-3d.py makes.
//   Viewer     from loadStack3d
//   scene      { width, height, layers }. The layers have { group, bottom, top, color, boxes }, and can have
//              { colors, detail, isClear, isRound, material, only }. Boxes are flat lists of x, y, width, and
//              height. A layer with more than one group only shows when all of them do, or when the last one is
//              soloed. One without a group always shows, and is the base unless it is clear. One with `only` is
//              just for the actual materials (true) or the colors (false).
//   title, label   for the expanded view
//   nearest    that the view gets to the ground
//   fill       adds anything else to a new viewer, and can wait for the function that it also gets between steps
//   levelOf    a function for how far up a layer is by its name, for the slider: 0 for the transistors, 1 for the
//              contacts, and then the metals
//   lowest     the number of the lowest metal
//   alt        what it looks like, if that isn't the same as for the picture
//   getVersion an async function that gets the { scene, title, label, alt, fill } of a version, if there are
//              buttons for them
export async function showScene(host, { Viewer, nearest, levelOf, lowest, getVersion, ...first }) {
  let { scene, title, label, alt, fill } = first;
  const root = host.querySelector(".chip");
  const bar = host.querySelector(".viewer-bar");
  const [realistic, reflections, rulers, expand, fit] = ["realistic", "reflections", "rulers", "expand", "fit"].map((name) => bar.querySelector(`[data-action="${name}"]`));
  const slider = bar.querySelector('input:not([data-action="peel"])');
  const peel = bar.querySelector('[data-action="peel"]');
  const pictured = root.querySelector("img")?.alt ?? "";
  const overlay = svg("svg", { "aria-hidden": "true" });
  const { button: compass, turn: turnCompass } = createCompass("Face north, then see the top, the side, and all of it");
  const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);
  const scrollHint = el("div", {
    className: "scroll-hint-3d",
    textContent: `${isMac ? "⌘" : "Ctrl"} + scroll to zoom · or expand`,
  });
  scrollHint.setAttribute("aria-hidden", "true");
  const toggles = [...bar.querySelectorAll("[data-group]")];
  const hidden = new Set();
  let solo = null;
  let viewer = null;
  let lost = null; // the viewer from before the browser took its context away
  let frame = 0;
  let moveFrame = 0;
  let going = null; // { view, isFit } of where it is moving to
  let timer = 0;
  let hintTimer = 0;
  let restTimer = 0;
  let sharpness = 1; // of the canvas now, as createPacer() has it
  let tick = 0;
  let debug = null; // what shows how fast it is, if it is on
  const pacer = createPacer();

  let isGone = false;
  let builds = 0; // that replaced the viewer or will, so that an older one doesn't

  let canvas = makeCanvas(alt);
  function makeCanvas(alt) {
    const made = el("canvas", {});
    made.setAttribute("role", "img");
    made.setAttribute("aria-label", alt ?? pictured);
    made.addEventListener("webglcontextlost", (e) => {
      if (made !== canvas) return; // it isn't used anymore
      e.preventDefault();
      lost = viewer ?? lost;
      viewer = null;
    });
    made.addEventListener("webglcontextrestored", () => { if (made === canvas) rebuild().catch(console.error); });
    return made;
  }
  const height = () => MOST ** Number(slider.value);
  const stop = () => { cancelAnimationFrame(moveFrame); moveFrame = 0; going = null; };
  const draw = () => { if (!frame) frame = requestAnimationFrame(paint); };
  // This gets the time when it is for a frame, and not for a new size.
  function paint(now) {
    frame = 0;
    if (!viewer) return;
    if (now !== undefined) {
      setSharpness(pacer.part);
      clearTimeout(restTimer);
    }
    const isUnfinished = debug ? debug.draw(viewer, canvas, sharpness) : viewer.draw();
    cancelAnimationFrame(tick);
    // The browser is ready for another frame later if this one is slow. Ones that also get something ready don't count.
    if (now !== undefined && !isUnfinished) {
      tick = requestAnimationFrame((next) => {
        pacer.add(next - now);
        debug?.add(next - now);
        if (sharpness < 1) restTimer = setTimeout(sharpen, REST); // from here, since a slow frame can take longer than that
      });
    }
    const level = viewer.level();
    const [minLevel, maxLevel] = viewer.level_bounds();
    const [, , , yaw, pitch] = viewer.view();
    percent.textContent = `${Math.round(level * 100)}%`;
    zoomOut.disabled = level <= minLevel * 1.01;
    zoomIn.disabled = level >= maxLevel * 0.99;
    turnCompass(yaw, pitch);
    drawRulers();
    if (isUnfinished) draw();
    clearTimeout(timer);
    timer = setTimeout(prepare, 50);
  }
  const fitCanvas = () => viewer.resize(root.clientWidth, root.clientHeight, sharpness * Math.min(devicePixelRatio, 2));
  function setSharpness(next) {
    if (next === sharpness || !root.clientWidth || !root.clientHeight) return;
    sharpness = next;
    fitCanvas();
  }
  function sharpen() {
    if (!viewer || frame) return; // it is still moving
    setSharpness(1);
    cancelAnimationFrame(frame);
    paint();
  }
  function drawRulers() {
    if (rulers.getAttribute("aria-pressed") !== "true") {
      overlay.replaceChildren();
      return;
    }
    const [across, down] = [root.clientWidth, root.clientHeight];
    const lowest = Math.min(...scene.layers.filter(isUsed).map(({ bottom }) => bottom));
    const low = Math.min(0, ...scene.layers.filter(({ group }) => group).map(({ bottom }) => bottom));
    const highest = Math.max(...scene.layers.filter(({ isClear }) => !isClear).map(({ top }) => top));
    const lines = rulersOf({
      width: scene.width,
      depth: scene.height,
      height: highest,
      top: highest * height(),
      floor: lowest * height(),
      low: low * height(),
      matrix: viewer.matrix(),
      eye: viewer.eye(),
      view: [across, down],
    });
    const path = ([a, b, c, d]) => `M${a.toFixed(1)} ${b.toFixed(1)}L${c.toFixed(1)} ${d.toFixed(1)}`;
    overlay.setAttribute("viewBox", `0 0 ${across} ${down}`);
    overlay.replaceChildren(...lines.flatMap(({ line, marks, text, place: [x, y] }) => [
      svg("path", { d: [line, ...marks].map(path).join("") }),
      svg("text", { x: x.toFixed(1), y: y.toFixed(1) }, text),
    ]));
  }
  // Once it stops moving for a moment, get what is around the view ready.
  function prepare() {
    if (viewer?.prepare()) timer = setTimeout(prepare);
  }
  // Change the view, if there is one, and draw it.
  const change = (action) => (...values) => {
    stop();
    if (viewer) action(...values);
    draw();
  };
  function animateTo(goal, onDone = null) {
    stop();
    if (!viewer) return;
    const from = viewer.view();
    const dyaw = Math.atan2(Math.sin(goal[3] - from[3]), Math.cos(goal[3] - from[3]));
    const target = [...goal.slice(0, 3), from[3] + dyaw, goal[4], goal[5]];
    const ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : MOVE;
    going = { view: target, isFit: onDone !== null };
    let last = performance.now();
    let spent = 0;
    const step = (now) => {
      if (!viewer) { moveFrame = 0; return; }
      spent += Math.min(LONGEST, Math.max(0, now - last));
      last = now;
      const t = ms ? Math.min(1, spent / ms) : 1;
      const e = 1 - (1 - t) ** 3;
      if (t < 1) {
        viewer.set_view(...from.map((v, i) => v + (target[i] - v) * e));
        moveFrame = requestAnimationFrame(step);
      } else {
        moveFrame = 0;
        going = null;
        if (onDone) onDone();
        else viewer.set_view(...target);
      }
      draw();
    };
    step(last);
  }
  const stretch = change(() => {
    slider.nextElementSibling.textContent = `${height().toFixed(height() < 9.95 ? 1 : 0)}×`;
    viewer.set_stretch(height());
  });
  const resize = () => {
    if (!viewer || !root.clientWidth || !root.clientHeight) return;
    pacer.restart();
    sharpness = 1; // since nothing else would make it sharp again if it isn't moving
    fitCanvas();
    cancelAnimationFrame(frame);
    paint(); // now, since this clears the canvas and the next frame would be too late
  };
  const isRealistic = () => realistic.getAttribute("aria-pressed") === "true";
  const isUsed = ({ only }) => (only ?? isRealistic()) === isRealistic();
  const showLayers = change(() => {
    const top = Number(peel.value);
    peel.nextElementSibling.textContent = peel.value === peel.max ? "all" : ["transistors", "contacts"][top] ?? `≤M${top - 2 + lowest}`;
    scene.layers.forEach((layer, i) => {
      const { name, group } = layer;
      const groups = [group].flat();
      const isOn = solo && group ? groups.at(-1) === solo.group : !groups.some((part) => hidden.has(part));
      const isShown = isOn && levelOf(name) <= top;
      viewer.show_layer(i, isShown && isUsed(layer));
    });
  });
  const paintLayers = change(() => {
    const isTrue = isRealistic();
    pacer.restart();
    viewer.set_reflections(reflections.getAttribute("aria-pressed") !== "false");
    scene.layers.forEach(({ material }, i) => viewer.paint_layer(i, isTrue ? rgb(material) : undefined, isTrue ? SHINE : undefined));
    for (const toggle of toggles) {
      const key = toggle.querySelector(".key");
      const all = scene.layers.filter(({ group }) => [group].flat().at(-1) === toggle.dataset.group);
      const layer = all.find(({ name }) => name === toggle.dataset.group) ?? all[0]; // not the vias under a metal
      if (key) key.style.backgroundColor = isTrue ? layer.material : "";
    }
  });
  const showAll = change(() => viewer.look_from(...VIEW));
  const lookAt = (yaw, pitch) => {
    if (!viewer) return;
    animateTo(viewer.fit_view(yaw, pitch), () => viewer.look_from(yaw, pitch));
  };
  // Turn without moving or zooming, unless everything is in view and should stay that way.
  const turnTo = (yaw, pitch) => {
    if (!viewer) return;
    const [x, y, z, , , distance] = going?.view ?? viewer.view();
    if (going?.isFit ?? viewer.is_fitted()) lookAt(yaw, pitch);
    else animateTo([x, y, z, yaw, pitch, distance]);
  };
  const zoomBy = change((factor, x = root.clientWidth / 2, y = root.clientHeight / 2) => viewer.zoom(factor, x, y));
  const animateZoom = (factor, x = root.clientWidth / 2, y = root.clientHeight / 2) => {
    if (!viewer) return;
    animateTo(viewer.zoom_view(factor, x, y));
  };

  // Make a viewer for a scene. This takes a while, so the page can respond in between, and nothing uses it until it is done.
  async function build(canvas, { scene, fill }) {
    const pause = createPause();
    const sheet = matchMedia("(pointer: coarse)").matches ? 1024 : 2048; // less memory on phones
    const count = scene.layers.reduce((sum, { boxes }) => sum + boxes.length / 4, 0);
    const isSmooth = devicePixelRatio < DENSE || count < CROWDED;
    const made = new Viewer(canvas, scene.width, scene.height, nearest, isSmooth, sheet);
    try {
      for (const { bottom, top, color } of scene.layers) made.add_layer(bottom, top, rgb(color));
      for (const [i, { isClear, group, isRound, boxes, colors = [], detail = 0 }] of scene.layers.entries()) {
        if (isClear) made.clear_layer(i);
        else if (!group) made.base_layer(i);
        if (isRound) made.round_layer(i);
        if (boxes.length) made.add_boxes(i, new Float32Array(boxes), new Uint32Array(colors), detail);
        await pause();
      }
      await fill?.(made, pause);
      await pause();
    } catch (error) {
      discard(made);
      throw error;
    }
    return made;
  }
  function discard(made) {
    try {
      made?.free();
    } catch {
      // It can't be freed if it failed in the middle of something, such as when it ran out of memory.
    }
  }
  // Start drawing with a new viewer.
  function use(made) {
    viewer = made;
    if (lost) viewer.look_like(lost);
    showLayers();
    stretch();
    paintLayers();
    if (!lost) showAll();
    resize();
    lost?.free();
    lost = null;
  }
  async function rebuild() {
    builds += 1;
    const number = builds;
    const made = await build(canvas, { scene, fill });
    if (number === builds && !isGone) use(made);
    else discard(made);
  }

  const hint = el(
    "p",
    { className: "hint-3d" },
    el("span", { className: "mouse" }, "drag: orbit · right/shift-drag: pan · alt-drag / Q·E: height · scroll/pinch: zoom · 1–4: angles"),
    el("span", { className: "touch" }, "drag to orbit · two fingers to pan and zoom"),
  );
  const body = el("div", { className: "body" }, hint);
  const { dialog, titleEl, percent, buttons: { zoomOut, zoomIn } } = createViewerDialog({
    label,
    title,
    content: [body],
    onZoomOut: () => animateZoom(1 / ZOOM_STEP),
    onZoomIn: () => animateZoom(ZOOM_STEP),
    onFit: () => lookAt(...VIEWS.fit),
  });

  slider.value = Math.log(START) / Math.log(MOST); // about the same as in the page
  try {
    use(await build(canvas, { scene, fill })); // before anything on the page changes, in case it fails
  } catch (error) {
    dialog.remove();
    throw error;
  }
  root.replaceChildren(canvas, overlay, compass, scrollHint);
  let isDebugging = false;
  async function setDebugging(isOn) {
    isDebugging = isOn;
    if (!isOn) {
      debug?.destroy();
      debug = null;
      return;
    }
    const { createDebug } = await import("./stack-debug.js");
    if (!isDebugging || debug) return; // it changed in the meantime
    debug = createDebug(root);
    draw();
  }
  const onDebugKey = (e) => {
    if (e.key !== "D" || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target?.matches?.("input:not([type=range]), textarea, select, [contenteditable]")) return;
    setDebugging(!isDebugging).catch(console.error);
  };
  document.addEventListener("keydown", onDebugKey);
  if (new URLSearchParams(globalThis.location?.search).has("debug")) setDebugging(true).catch(console.error);
  root.classList.add("pannable");
  root.setAttribute("tabindex", "0");
  const syncToggles = () => {
    for (const toggle of toggles) toggle.setAttribute("aria-pressed", !hidden.has(toggle.dataset.group));
  };
  const showGroup = (group, isShown) => {
    solo = null;
    if (isShown) hidden.delete(group);
    else hidden.add(group);
    syncToggles();
    showLayers();
  };
  const soloGroup = (group) => {
    if (solo?.group === group) {
      hidden.clear();
      for (const name of solo.previous) hidden.add(name);
      solo = null;
    } else {
      solo = { group, previous: solo?.previous ?? new Set(hidden) };
      hidden.clear();
      for (const toggle of toggles) {
        if (toggle.dataset.group !== group) hidden.add(toggle.dataset.group);
      }
    }
    syncToggles();
    showLayers();
  };
  for (const toggle of toggles) {
    const { group } = toggle.dataset;
    toggle.title = toggle.title ? `${toggle.title} (Alt-click to solo)` : "Alt-click to solo";
    toggle.addEventListener("click", (e) => (e.altKey ? soloGroup(group) : showGroup(group, hidden.has(group))));
  }
  slider.addEventListener("input", stretch);
  peel.addEventListener("input", showLayers);
  const useless = toggles.find((toggle) => toggle.dataset.group === "oxide"); // it is clear, like the glass
  let before = 0;
  // The actual proportions and materials
  realistic.addEventListener("click", () => {
    const isOn = !isRealistic();
    realistic.setAttribute("aria-pressed", isOn);
    if (isOn) before = slider.value;
    slider.value = isOn ? 0 : before;
    slider.disabled = isOn;
    if (useless) useless.disabled = isOn;
    reflections.disabled = !isOn;
    showLayers();
    stretch(); // after that, since what is shown changes how far down it goes
    paintLayers();
  });
  reflections.addEventListener("click", () => {
    reflections.setAttribute("aria-pressed", reflections.getAttribute("aria-pressed") !== "true");
    paintLayers();
  });
  rulers.addEventListener("click", () => {
    rulers.setAttribute("aria-pressed", rulers.getAttribute("aria-pressed") !== "true");
    draw();
  });
  fit.addEventListener("click", () => lookAt(...VIEWS.fit));
  compass.addEventListener("pointerdown", (e) => e.stopPropagation());
  compass.addEventListener("dblclick", (e) => e.stopPropagation());
  compass.addEventListener("keydown", (e) => { if (e.key === "Enter") e.stopPropagation(); }); // or it would expand
  compass.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!viewer) return;
    const [, , , yaw, pitch] = going?.view ?? viewer.view(); // so that quick clicks go on to the next one
    if (Math.abs(Math.atan2(Math.sin(yaw), Math.cos(yaw))) > 0.05) turnTo(0, pitch);
    else if (pitch > VIEWS.top[1] - 0.05) turnTo(...VIEWS.side);
    else if (pitch < 0.05) turnTo(...VIEWS.fit);
    else turnTo(...VIEWS.top);
  });
  const openDialog = bindExpand(dialog, {
    host,
    body,
    root,
    parts: [root, bar],
    expand,
    onExpand: () => {
      scrollHint.classList.remove("shown");
      root.classList.add("zoomed"); // so that touches don't scroll
    },
    onClose: () => root.classList.remove("zoomed"),
  });
  expand.addEventListener("click", openDialog);
  const place = (x, y) => {
    const at = root.getBoundingClientRect();
    return [x - at.left - root.clientLeft, y - at.top - root.clientTop];
  };
  const applyDrag = (mode, dx, dy, x, y) => {
    if (mode === "elevate") viewer.elevate(dy);
    else if (mode === "pan") viewer.pan_at(...place(x, y), dx, dy);
    else viewer.orbit(dx, dy);
  };
  const controls = bindSceneControls(root, {
    dialog,
    scrollHint,
    getViewer: () => viewer,
    stop,
    change,
    draw,
    place,
    applyDrag,
    zoomBy,
    animateZoom,
    lookAt,
    openDialog,
    setMoveFrame: (id) => { moveFrame = id; },
    setHintTimer: (id) => {
      clearTimeout(hintTimer);
      hintTimer = id;
    },
  });
  const observer = new ResizeObserver(resize);
  observer.observe(root);
  for (const control of bar.querySelectorAll("button, input")) control.disabled = control === reflections; // which is just for the actual materials

  // The current version stays until the next one is ready, or if that fails.
  const changeTo = async (next) => {
    const nextCanvas = makeCanvas(next.alt); // so that the browser can free everything from the last one
    const made = await build(nextCanvas, next);
    if (isGone) {
      discard(made);
      return;
    }
    const before = { scene, title, label, alt, fill, canvas, viewer, lost };
    stop();
    controls.resetVelocity();
    try {
      ({ scene, title, label, alt, fill } = next);
      [canvas, viewer, lost] = [nextCanvas, null, null];
      use(made);
    } catch (error) {
      ({ scene, title, label, alt, fill, canvas, viewer, lost } = before);
      resize();
      discard(made);
      throw error;
    }
    builds += 1;
    before.canvas.replaceWith(canvas);
    titleEl.textContent = title;
    dialog.setAttribute("aria-label", label);
    for (const old of [before.viewer, before.lost]) old?.free();
    before.canvas.getContext("webgl2")?.getExtension("WEBGL_lose_context")?.loseContext();
  };
  const versions = [...bar.querySelectorAll("[data-version]")];
  for (const button of versions) {
    button.addEventListener("click", async () => {
      if (button.getAttribute("aria-pressed") === "true") return;
      for (const other of versions) other.disabled = true;
      try {
        await changeTo(await getVersion(button.dataset.version));
        for (const other of versions) other.setAttribute("aria-pressed", other === button);
      } catch (error) {
        console.error(error); // the other version stays
      }
      for (const other of versions) other.disabled = false;
    });
  }

  return {
    destroy() {
      isGone = true;
      document.removeEventListener("keydown", onDebugKey);
      setDebugging(false);
      cancelAnimationFrame(frame);
      cancelAnimationFrame(tick);
      frame = 0;
      stop();
      clearTimeout(timer);
      clearTimeout(hintTimer);
      clearTimeout(restTimer);
      observer.disconnect();
      controls.destroy();
      for (const old of [viewer, lost]) old?.free();
      viewer = null;
      lost = null;
      dialog.remove();
    },
  };
}

// Pointer drag, momentum coasting, pinch/wheel zoom, and keyboard presets for a 3D scene root.
function bindSceneControls(root, {
  dialog,
  scrollHint,
  getViewer,
  stop,
  change,
  draw,
  place,
  applyDrag,
  zoomBy,
  animateZoom,
  lookAt,
  openDialog,
  setMoveFrame,
  setHintTimer,
}) {
  let velocity = null;
  const onPointerDown = () => {
    stop();
    velocity = null;
  };
  root.addEventListener("pointerdown", onPointerDown);
  const panZoom = bindPanZoom(root, {
    dragButtons: [0, 1, 2],
    panStep: 20,
    onDrag: change((dx, dy, { button, shiftKey, altKey, clientX, clientY }) => {
      const mode = altKey ? "elevate" : button !== 0 || shiftKey ? "pan" : "orbit";
      applyDrag(mode, dx, dy, clientX, clientY);
      const now = performance.now();
      const dt = velocity && velocity.mode === mode ? Math.min(50, Math.max(8, now - velocity.at)) : 16;
      const [ivx, ivy] = [dx / dt, dy / dt];
      velocity = velocity && velocity.mode === mode
        ? { mode, vx: velocity.vx * 0.55 + ivx * 0.45, vy: velocity.vy * 0.55 + ivy * 0.45, x: clientX, y: clientY, at: now }
        : { mode, vx: ivx, vy: ivy, x: clientX, y: clientY, at: now };
    }),
    onGestureEnd: ({ wasDragging, wasCanceled }) => {
      const momentum = velocity;
      velocity = null;
      if (!wasDragging || wasCanceled || !momentum || !getViewer()) return;
      if (performance.now() - momentum.at > 60 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      let { vx, vy } = momentum;
      if (Math.hypot(vx, vy) < 0.08) return;
      let last = performance.now();
      const coast = (now) => {
        if (!getViewer()) { setMoveFrame(0); return; }
        const dt = Math.min(40, Math.max(1, now - last));
        last = now;
        const decay = Math.exp(-dt / 140);
        vx *= decay;
        vy *= decay;
        if (Math.hypot(vx, vy) < 0.02) { setMoveFrame(0); return; }
        applyDrag(momentum.mode, vx * dt, vy * dt, momentum.x, momentum.y);
        draw();
        setMoveFrame(requestAnimationFrame(coast));
      };
      setMoveFrame(requestAnimationFrame(coast));
    },
    onPinch: change(({ factor, dx, dy, clientX, clientY }) => {
      const viewer = getViewer();
      viewer.pan(dx, dy);
      viewer.zoom(factor, ...place(clientX, clientY));
    }),
    wheelRequiresModifier: () => !dialog.open,
    onWheelBlocked: () => {
      scrollHint.classList.add("shown");
      setHintTimer(setTimeout(() => scrollHint.classList.remove("shown"), 1400));
    },
    onWheelPan: change((dx, dy, x, y) => getViewer().pan_at(...place(x, y), dx, dy)),
    onWheelZoom: (factor, x, y) => zoomBy(factor, ...place(x, y)),
    onKeyPan: change((dx, dy, { shiftKey }) => {
      const viewer = getViewer();
      if (shiftKey) viewer.pan(dx * 3, dy * 3);
      else viewer.orbit(dx, dy);
    }),
    onZoomStep: (factor) => animateZoom(factor),
    onFit: () => lookAt(...VIEWS.fit),
    onExpand: openDialog,
  });
  const onKeyDown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const lift = { q: -40, e: 40 }[e.key.toLowerCase()];
    if (lift) {
      e.preventDefault();
      change(() => getViewer().elevate(lift))();
      return;
    }
    const preset = { 1: VIEWS.fit, 2: VIEWS.top, 3: VIEWS.side, 4: VIEWS.low }[e.key];
    if (!preset) return;
    e.preventDefault();
    lookAt(...preset);
  };
  const onDblClick = (e) => animateZoom(e.shiftKey ? 0.5 : 2, ...place(e.clientX, e.clientY));
  root.addEventListener("keydown", onKeyDown);
  root.addEventListener("dblclick", onDblClick);
  return {
    resetVelocity: () => { velocity = null; },
    destroy() {
      panZoom.destroy();
      root.removeEventListener("pointerdown", onPointerDown);
      root.removeEventListener("keydown", onKeyDown);
      root.removeEventListener("dblclick", onDblClick);
    },
  };
}

// Call show(host, attempt) once a figure is near, since there is a lot to load. The picture stays if it doesn't work.
export function showWhenNear(host, show) {
  whenNear(host, () => load(host, show));
}

// Loading can fail for a moment, such as while the preview is built again, so try a few times.
async function load(host, show) {
  for (const [attempt, wait] of [500, 2000, 5000, 0].entries()) {
    try {
      await show(host, attempt);
      return;
    } catch (error) {
      console.error(error);
      await new Promise((resolve) => { setTimeout(resolve, wait); });
    }
  }
  host.querySelector(".viewer-bar").remove();
}
