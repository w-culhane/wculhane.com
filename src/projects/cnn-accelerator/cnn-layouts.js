import { clamp, el, svg } from "/js/dom.js";
import { button, createViewer } from "/js/viewer.js";
import { COLORS } from "./cnn-colors.js";
import { cellAt, cellsIn, groupOf, HEIGHT, kindOf, loadAdders, loadChip, loadLibrary, loadStates, pinsOf } from "./cnn-gates.js";
import { createPainter, DETAIL, EDGES, LAYERS, NEAR, probe, UPPER } from "./cnn-gates-view.js";
import {
  around,
  branchOf,
  depthOf,
  elsewhere,
  FAINT,
  framed,
  hasDiagram,
  hasOwnWires,
  holds,
  initChip,
  insideNets,
  isColumn,
  isIn,
  isInsideCell,
  isStrictAncestor,
  levelsTo,
  lookAt,
  membersOf,
  netsOf,
  ODD,
  parentOf,
  RAM,
  roleIn,
  same,
  scopeOf,
  selectedCellOf,
  SPREAD,
  squareMicrons,
  touching,
  UNIT,
} from "./cnn-layout-model.js";
import { createSidebar, moveWithArrows } from "./cnn-layout-sidebar.js";
import { gateGroup } from "./cnn-layout-text.js";
import { EDGED, LIT, mix } from "./cnn-shades.js";

// Pointing at a part, in a layout or in the table, lights it up in both. While zoomed in, only
// clicks do anything. A click goes in by one level, such as from a convolver to one of its
// multipliers, to one bit of that, to a gate, and then to a wire or transistor in it. A click outside of what is
// selected goes back out, to the view that the last click was in. The sidebar describes what is
// selected and lists what is in it, and pointing at any of that lights it up in the layout. The layouts can
// be panned and zoomed in the page or expanded.

export function build(host) {
  const root = host.querySelector(".chip");
  const drawing = root.querySelector("svg");
  const canvas = el("canvas", {});
  const ramName = el("span", { className: "ram-name", textContent: RAM });
  root.append(canvas, ramName);
  const table = host.querySelector(".modules");
  const side = host.querySelector(".side");
  const details = side.querySelector(".details");
  const info = el("div", {});
  details.append(info);
  const diagrams = Object.fromEntries([...host.querySelectorAll("template[data-version]")].map((template) => [template.dataset.version, template.content.querySelector("svg")]));
  const machines = Object.fromEntries([...host.querySelectorAll("template[data-machine]")].map((template) => [template.dataset.machine, template.content.querySelector("svg")]));
  const bar = host.querySelector(".viewer-bar");
  const covers = [...root.querySelectorAll(".cover")];
  const rows = [...host.querySelectorAll(".modules [data-part]")];
  const full = drawing.getAttribute("viewBox").split(" ").map(Number);
  const corners = Object.fromEntries([...root.querySelectorAll("[data-version]")].map((g) => (
    [g.dataset.version, g.getAttribute("transform").match(/\d+/g).map((n) => n / UNIT)])));
  const shade = svg("g", { class: "outside" }, ...["gray", "shade"].map((name) => (
    svg("rect", { x: -full[2], y: -full[2], width: 3 * full[2], height: 3 * full[2], class: name }))));
  drawing.append(shade);

  let at = {};
  let lit = {}; // the part that is lit when no layout is open: { part, version if it is only in one }
  let picked = null; // the wire or transistor in the selected cell, as probe() has it
  let mouse = ""; // where it is on the screen
  let hint = null; // what the pointer is on in the sidebar: { target }, { type } of gate, { role } in an adder, { cells }, { cell }, or { pick }
  // What is kept lit after a click. It has a key, along with what a hint has. A state also has { state: its name,
  // cells, says, isSet, before: the view then }.
  let held = null;
  let trail = []; // what was selected before going in, and the view then
  let view = full;
  let scale = 1; // pixels per µm
  let painter = null;
  let frame = 0;
  let turn = 0;
  let pointer = null; // the last event from a mouse over the layouts
  let pin = null; // of the chip, that the pointer is on: { version, pin }
  const ramBox = ["x", "y", "width", "height"].map((name) => root.querySelector(".ram").getAttribute(name) / UNIT);
  const chips = {};
  const loading = new Map();
  const failed = new Set();
  const looks = new Map();

  const chipOf = (target = at) => chips[target.version];
  const isOpen = () => Boolean(chipOf());
  const activeCell = () => selectedCellOf(chipOf(), at);
  const isInGate = () => activeCell() >= 0 && !at.trace;
  // Whether both layouts are all in view. On a large screen, that can be at a scale where cells show.
  const isWhole = () => [0, 1].every((i) => view[i] < full[i] + 0.02 * full[2] && view[i] + view[i + 2] > full[i] + full[i + 2] - 0.02 * full[2]);
  const box = () => view.map((n) => n / UNIT);
  const repaint = () => { if (!frame) frame = requestAnimationFrame(paint); };

  function hintedIn(chip) {
    if (!at.version) {
      if (!lit.part) return null;
      const isHere = !lit.version || chips[lit.version] === chip;
      return (cell) => isHere && groupOf(chip, cell).part === lit.part;
    }
    const lights = hint ?? held;
    if (lights?.target?.value !== undefined) return (cell) => holds(chip, lights.target, cell);
    if (lights?.target) return (cell) => isIn(lights.target, groupOf(chip, cell));
    if (lights?.role !== undefined) return (cell) => isInsideCell(looks, chip, at, cell) && roleIn(chip, cell) === lights.role;
    if (lights?.type) return (cell) => isInsideCell(looks, chip, at, cell) && gateGroup(kindOf(chip, cell).name) === lights.type;
    if (lights?.tree) return (cell) => branchOf(lights.tree).has(cell);
    if (lights?.cells) return (cell) => lights.cells.has(cell);
    if (lights?.cell !== undefined) return (cell) => cell === lights.cell;
    return null;
  }

  // The cells that need edges to be found: a few that are lit, or that are selected
  const litCache = new WeakMap();
  function litIn(chip) {
    const what = at.version ? hint ?? held : lit;
    const cached = litCache.get(chip);
    if (cached && cached.what === what && cached.at === at) return cached.cells;
    let cells = null;
    if (!at.version) {
      const isLit = hintedIn(chip);
      if (isLit) {
        cells = [];
        for (let cell = 0; cell < chip.count && cells.length <= EDGED; cell += 1) if (isLit(cell)) cells.push(cell);
      }
    } else if (what) {
      if (what.cell !== undefined) cells = [what.cell];
      else if (what.cells) {
        cells = [];
        for (const cell of what.cells) {
          cells.push(cell);
          if (cells.length > EDGED) break;
        }
      } else if (what.tree) {
        cells = [];
        for (const cell of branchOf(what.tree)) {
          cells.push(cell);
          if (cells.length > EDGED) break;
        }
      } else {
        const isLit = hintedIn(chip);
        if (isLit) {
          cells = [];
          const scan = (what.role !== undefined || what.type) && (!hasDiagram(at) || at.stage !== undefined)
            ? membersOf(chip, at)
            : null;
          if (scan) {
            for (const cell of scan) {
              if (isLit(cell)) cells.push(cell);
              if (cells.length > EDGED) break;
            }
          } else {
            for (let cell = 0; cell < chip.count && cells.length <= EDGED; cell += 1) if (isLit(cell)) cells.push(cell);
          }
        }
      }
    }
    litCache.set(chip, { what, at, cells });
    return cells;
  }

  function fewIn(chip, target) {
    if (!target.version || !target.part || target.part === RAM || selectedCellOf(chip, target) >= 0) return null;
    const cells = litIn(chip) ?? membersOf(chip, target);
    return cells.length <= EDGED ? cells : null;
  }

  // What a box in the diagram is for
  function boxTarget(stage, lane) {
    const { version, part, block } = at;
    return elsewhere(at)[stage] ?? { version, part, block, stage, ...(lane >= 0 && { lane }) };
  }

  const sidebar = createSidebar({
    details,
    info,
    diagrams,
    machines,
    ramBox,
    getState: () => ({ at, hint, held, picked }),
    chipOf,
    hintedIn,
    boxTarget,
    actions: {
      go: (next, move) => go(next, move),
      enter: (next) => enter(next),
      jump: (target) => jump(target),
      back: () => back(),
      hold: (what) => hold(what),
      pick: (next) => pick(next),
      showHint: (next) => showHint(next),
    },
  });

  function sameHint(a, b) {
    if (a === b) return true;
    if (!a || !b) return false;
    if (a.pick !== undefined || b.pick !== undefined) return a.pick === b.pick;
    if (a.target && b.target) return same(scopeOf(a.target), scopeOf(b.target));
    return false;
  }

  function showHint(next) {
    if (sameHint(next, hint)) return;
    hint = next;
    sidebar.markLinks();
    sidebar.markSame();
    repaint();
  }

  // Light a wire or transistor in the layout and the schematic, or none if it already is.
  function pick(next) {
    const cell = activeCell();
    if (cell < 0) return;
    const kind = kindOf(chipOf(), cell);
    const [what, name] = next?.split(" ") ?? [];
    // A wide transistor is in several places, but once in the schematic.
    const samePick = what === "device" ? `device ${kind.fingers.get(Number(name))[0]}` : next;
    picked = samePick === picked ? null : samePick;
    sidebar.markLinks();
    sidebar.setReadout(kind, picked);
    repaint();
  }

  // Keep something lit until it is clicked again or something else is selected. For a state, that is what
  // it controls, which is also kept in view.
  function hold(what) {
    const before = held?.before ?? viewer.destination;
    held = held?.key === what.key ? null : { ...what, before };
    sidebar.syncHeld(held);
    repaint();
    // What a state controls can be anywhere, but the rest is already in view.
    if (!what.state) return;
    if (!held) {
      viewer.show(before);
      return;
    }
    const chip = chipOf();
    const [left, top] = corners[at.version];
    const [x1, y1, x2, y2] = [...what.cells].reduce(([a, b, c, d], cell) => (
      [Math.min(a, chip.x[cell]), Math.min(b, chip.y[cell]), Math.max(c, chip.x[cell]), Math.max(d, chip.y[cell])]), [Infinity, Infinity, 0, 0]);
    const room = 2 + 0.05 * Math.max(x2 - x1, y2 - y1, SPREAD[0]);
    viewer.show([left + x1 - room, top + y1 - room, x2 - x1 + 2 * room + 2, y2 - y1 + 2 * room + HEIGHT].map((n) => n * UNIT));
  }

  // One label for both the picture and the canvas, so that it stays the same while one fades into the other
  function placeRamName() {
    const [x, y, w, h] = ramBox;
    const size = Math.min(28, 0.12 * w * scale, 0.6 * h * scale);
    const [left, top] = [corners.hls[0] + x + w / 2 - box()[0], corners.hls[1] + y + h / 2 - box()[1]];
    ramName.style.display = size < 8 || at.version === "rtl" || isInGate() ? "none" : "";
    const part = isOpen() ? hint?.target?.part ?? at.part : lit.part;
    ramName.style.opacity = part && part !== RAM ? FAINT : 1;
    ramName.style.fontSize = `${size}px`;
    ramName.style.transform = `translate(${left * scale}px, ${top * scale}px) translate(-50%, -50%)`;
  }

  function paint() {
    frame = 0;
    aim();
    placeRamName();
    // Without anything selected, the cells show up once they are large enough.
    const strength = isOpen() ? 1 : clamp(scale / 2 - 1, 0, 1);
    canvas.style.opacity = strength;
    shade.style.display = isOpen() ? "" : "none";
    if (!painter) return;
    if (!strength) {
      painter.draw(box(), []);
      return;
    }
    painter.draw(box(), Object.keys(chips).filter((version) => !at.version || version === at.version).map((version) => {
      const chip = chips[version];
      const [left, top] = corners[version];
      const pointed = pin?.version === version ? pin.pin : null;
      const isLit = hintedIn(chip);
      const netGroups = netsOf(chip, at, { scale, lit: litIn(chip), isLit, lights: (hint ?? held)?.target, pickName: hint?.pick ?? picked, litColor: LIT });
      const hintNets = hint?.nets ? [[hint.nets, LIT, 1]] : hint?.net === undefined ? [] : [[[hint.net], LIT, 1]];
      const nets = [...hintNets, ...netGroups, ...(pointed?.net >= 0 ? [[[pointed.net], LIT, 1]] : [])];
      const only = hint?.target?.part ?? (at.version ? at.part : lit.part);
      const ram = version === "hls" && { box: ramBox, strength: !only || only === RAM ? 1 : FAINT };
      return {
        chip,
        left,
        top,
        ...lookAt(looks, chip, at, version),
        nets,
        own: touching(chip, at),
        few: fewIn(chip, at),
        ram,
        pin: pointed,
        pick: hint?.pick ?? picked,
        hinted: isLit,
        marked: at.trace ? at.cell : hint?.cell,
        selected: at.trace ? undefined : activeCell() >= 0 ? activeCell() : undefined,
      };
    }));
  }

  // Without a version, a part is lit in both layouts.
  function light({ version, part }) {
    if (lit.part === part && lit.version === version) return;
    lit = { part, version };
    root.classList.toggle("focus", Boolean(part));
    repaint();
    for (const item of covers) {
      item.classList.toggle("on", item.dataset.part === part && (!version || item.parentNode.dataset.version === version));
    }
    for (const row of rows) row.classList.toggle("on", row.dataset.part === part);
  }

  // The toggles for layers that aren't drawn from here are disabled, but stay where they are.
  function markLayers() {
    const isGate = isInGate();
    const chip = chipOf();
    const hasOwn = isOpen() && !isGate && !at.trace && (at.part === RAM || (hasOwnWires(chip, at) && Object.values(insideNets(chip, at)).some((nets) => nets.length)));
    for (const [layer, toggle] of toggles) {
      const isDrawn = scale >= (isGate ? DETAIL[0] : painter?.from[layer] ?? NEAR) || (hasOwn && layer.startsWith("metal"));
      toggle.disabled = !painter || !isDrawn || (isGate && UPPER.includes(layer));
    }
  }

  // The table has the area of each part, or only of what is in view after zooming in by hand. It
  // isn't there with a part of one layout, which has a list of its own areas. A layout that is still
  // loading, or that didn't load, says so instead.
  const cellsOf = (row) => [...row.children].slice(row.dataset.part ? 1 : 0);
  const whole = new Map([...table.rows].map((row) => [row, cellsOf(row).map((cell) => cell.textContent)]));
  function markTable() {
    table.classList.toggle("alone", Boolean(at.version));
    if (at.version) return;
    const [x, y, w] = box();
    const inView = !at.version && !isWhole() && scale > 2 && Object.keys(chips).length > 0;
    const areas = {};
    if (inView) {
      const h = root.clientHeight / scale;
      for (const [version, chip] of Object.entries(chips)) {
        const [left, top] = [x - corners[version][0], y - corners[version][1]];
        cellsIn(chip, left, top, left + w, top + h, (cell) => {
          const across = Math.min(chip.x[cell] + kindOf(chip, cell).width, left + w) - Math.max(chip.x[cell], left);
          const down = Math.min(chip.y[cell] + HEIGHT, top + h) - Math.max(chip.y[cell], top);
          const key = `${version} ${groupOf(chip, cell).part}`;
          areas[key] = (areas[key] ?? 0) + Math.max(across, 0) * Math.max(down, 0);
        });
      }
    }
    const areaOf = (version, part) => {
      if (loading.has(version)) return "…";
      if (failed.has(version)) return "n/a";
      const area = areas[`${version} ${part}`];
      return area ? squareMicrons(area) : "–";
    };
    for (const [row, texts] of whole) {
      const { part } = row.dataset;
      const shown = part ? [...["rtl", "hls"].map((version) => areaOf(version, part)), ""] : ["Area in view (µm²)", ...texts.slice(1)];
      cellsOf(row).forEach((cell, i) => { (cell.querySelector("button") ?? cell).textContent = inView ? shown[i] : texts[i]; });
    }
  }
  // Once the view stops moving, since there can be a lot of cells in it
  let waiting = 0;
  const markTableSoon = () => {
    clearTimeout(waiting);
    waiting = setTimeout(markTable, 80);
  };

  function render() {
    picked = null;
    hint = null;
    pin = null;
    light(isOpen() ? {} : at);
    for (const item of [root, table]) item.classList.toggle("deep", isOpen());
    sidebar.render(mouse);
    for (const row of rows) row.querySelector("button").setAttribute("aria-pressed", row.dataset.part === at.part);
    markLayers();
    markTable();
    repaint();
  }

  // Only the state machines need these, so a layout still opens without them, and they load again the
  // next time that something in it is selected.
  const statesOf = (version) => loadStates().then((states) => states[version], (error) => {
    console.error(error);
    return null;
  });

  function load(version) {
    if (chips[version]) return Promise.resolve();
    if (loading.has(version)) return loading.get(version);
    // The painter compiles its shaders, so make it while the layout is still loading.
    const library = loadLibrary().then((cells) => {
      painter ??= createPainter(canvas, cells, () => {
        markLayers();
        repaint();
      });
      return cells;
    });
    const promise = Promise.all([library, loadChip(version), statesOf(version), loadAdders()])
      .then(([cells, chip, states, adders]) => {
        initChip(chip, cells, states, adders[version]);
        chips[version] = chip;
        failed.delete(version);
      })
      .finally(() => { loading.delete(version); });
    loading.set(version, promise);
    return promise;
  }

  async function go(next, move = true) {
    const wasOpen = isOpen();
    const mine = ++turn;
    at = next;
    held = null;
    const open = chips[next.version];
    if (open && !open.states) {
      statesOf(next.version).then((states) => {
        open.states ??= states;
        if (states && mine === turn) render();
      });
    }
    if (next.version && !open) {
      render();
      failed.delete(next.version);
      try {
        await load(next.version);
      } catch (error) {
        console.error(error);
        if (mine === turn) at = { ...next, failed: true };
      }
      if (mine !== turn) return;
    }
    render();
    if (!move) return;
    if (isOpen()) viewer.show(framed(looks, chipOf(), at, corners[at.version], ramBox, root.clientWidth / root.clientHeight).map((n) => n * UNIT));
    else if (wasOpen) viewer.show(full);
  }

  // Go in, and remember where from.
  function enter(next) {
    trail.push({ at, view: viewer.destination });
    go(next);
  }

  // Go to something that was on the way in, with the view it had, or to anything else.
  function jump(target) {
    const i = trail.findIndex((step) => same(step.at, target));
    if (i >= 0) {
      const step = trail[i];
      trail = trail.slice(0, i);
      go(target, false);
      viewer.show(step.view);
      return;
    }
    trail = trail.filter((step) => isStrictAncestor(step.at, target));
    go(target, true);
  }

  function back() {
    if (!at.version) {
      at = {};
      trail = [];
      render();
      viewer.show(full);
      return;
    }
    jump(parentOf(chipOf(), at));
  }

  function pickStage(stage, lane) {
    const target = boxTarget(stage, lane);
    if (same(at, target)) back();
    else if (isStrictAncestor(at, target)) enter(target);
    else jump(target);
  }

  // Where the pointer is in the layout that is open, or in either if none is
  function locate(e) {
    const { left, top } = root.getBoundingClientRect();
    // Clicks are on whole pixels in some browsers, so everything else is too.
    const [across, down] = [Math.floor(e.clientX) - left - root.clientLeft, Math.floor(e.clientY) - top - root.clientTop];
    const [x, y] = [box()[0] + across / scale, box()[1] + down / scale];
    for (const version of at.version ? [at.version] : Object.keys(chips)) {
      const [a, b] = corners[version];
      const chip = chips[version];
      if (chip && x >= a && y >= b && x <= a + chip.size[0] && y <= b + chip.size[1]) return { version, x: x - a, y: y - b };
    }
    return null;
  }

  function isOnRam(e) {
    const spot = locate(e);
    if (spot?.version !== "hls") return false;
    const [x, y, w, h] = ramBox;
    return spot.x >= x && spot.x <= x + w && spot.y >= y && spot.y <= y + h;
  }

  // The pin of the chip that the pointer is on, while those show
  function findPin(e) {
    if (scale < EDGES || isInGate()) return null;
    const spot = locate(e);
    if (!spot) return null;
    let [best, least] = [null, 8 / scale];
    for (const one of chips[spot.version].places) {
      const away = Math.hypot(one.x - spot.x, one.y - spot.y);
      if (away < least) [best, least] = [one, away];
    }
    return best && { version: spot.version, pin: best };
  }

  function pointAt(next) {
    if (next?.pin === pin?.pin) return;
    pin = next;
    repaint();
  }

  // The cell there, or the closest one, since they are small and have gaps between them. Ones that
  // aren't part of what is selected don't count.
  function find(e) {
    const spot = locate(e);
    if (!spot) return null;
    const { version, x, y } = spot;
    const chip = chips[version];
    const counts = (cell) => !at.version || isInsideCell(looks, chip, at, cell);
    const exact = cellAt(chip, x, y);
    if (exact >= 0 && counts(exact)) return { version, cell: exact };
    const reach = (exact >= 0 ? 3 : 14) / scale;
    let best = null;
    let least = reach;
    cellsIn(chip, x - reach, y - reach, x + reach, y + reach, (cell) => {
      const across = Math.max(chip.x[cell] - x, x - chip.x[cell] - kindOf(chip, cell).width, 0);
      const away = Math.hypot(across, Math.max(chip.y[cell] - y, y - chip.y[cell] - HEIGHT, 0));
      if (away > least || !counts(cell)) return;
      least = away;
      best = { version, cell };
    });
    return best;
  }

  // One level in, toward a cell. Levels that are larger than the view are skipped, so that clicking on
  // something after zooming in on it never zooms out.
  function targetOf({ version, cell }) {
    if (isColumn(at.node) && !at.trace) return { ...scopeOf(at), cell };
    const chip = chips[version];
    const levels = levelsTo(chip, version, cell);
    const fits = (level) => {
      const [, , w, h] = around(looks, chip, level, corners[version], ramBox);
      return Math.max(w, (h * view[2]) / view[3]) < (1.3 * view[2]) / UNIT;
    };
    const depth = depthOf(at);
    const next = at.trace ? null : levels.find((level) => depthOf(level) > depth && fits(level));
    return next ?? { ...levels.at(-1), value: levels.at(-1).value ?? (at.trace ? undefined : at.value), cell };
  }

  // The wire or transistor of the selected cell that the pointer is on, "" for nothing in the cell,
  // or null outside of it
  function findInside(e) {
    const spot = locate(e);
    if (!spot) return null;
    const { x, y } = spot;
    const chip = chipOf();
    const cell = activeCell();
    if (cell < 0) return null;
    if (x >= chip.x[cell] && x <= chip.x[cell] + kindOf(chip, cell).width && y >= chip.y[cell] && y <= chip.y[cell] + HEIGHT) {
      return probe(chip, cell, x, y, painter.shown) ?? "";
    }
    const near = 0.035 + 3 / scale;
    for (const { name, net } of pinsOf(chip, cell)) {
      if (picked !== `net ${name}`) continue;
      for (let i = chip.firstWire[net]; i < chip.firstWire[net + 1]; i += 1) {
        const long = chip.wire.length[i];
        const [across, down] = chip.wire.code[i] & 1 ? [0, long] : [long, 0];
        if (x > chip.wire.x[i] - near && x < chip.wire.x[i] + across + near && y > chip.wire.y[i] - near && y < chip.wire.y[i] + down + near) return `net ${name}`;
      }
    }
    return null;
  }

  const coverAt = (e) => {
    const cover = document.elementFromPoint(e.clientX, e.clientY)?.closest(".cover");
    return cover ? { version: cover.parentNode.dataset.version, part: cover.dataset.part } : {};
  };
  // From far away, parts go by their covers, even when their cells show.
  const isFar = () => !isOpen() && (scale < 2 || isWhole());

  // The cursor shows whether a click would go in or out, also when the view moves below it.
  function aim() {
    if (!pointer || !isOpen()) return;
    const isOn = isInGate() ? findInside(pointer) !== null : at.part === RAM ? isOnRam(pointer) : find(pointer) !== null || (!at.part && isOnRam(pointer));
    root.classList.toggle("out", !isOn && !findPin(pointer));
  }

  root.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "mouse" || root.classList.contains("dragging")) return;
    pointer = e;
    pointAt(findPin(e));
    if (isOpen()) aim();
    else {
      const { part } = isFar() ? coverAt(e) : at;
      light(part ? { part } : at);
    }
  });
  root.addEventListener("pointerleave", () => {
    pointer = null;
    pointAt(null);
    light(isOpen() ? {} : at);
  });

  // Dragging ends with a click, which shouldn't select anything.
  root.addEventListener("click", (e) => {
    if (viewer.dragged) return;
    if (isInGate()) {
      const inside = findInside(e);
      if (inside === null) back();
      else if (scale < NEAR) go(at);
      else pick(inside || null);
      return;
    }
    // Pins only have a name and a wire, which touching them shows too.
    const onPin = findPin(e);
    if (e.pointerType !== "mouse" || onPin) pointAt(onPin);
    if (onPin) return;
    if (isOnRam(e) && (!isOpen() || !at.part || at.part === RAM)) {
      if (!isOpen() || !at.part) enter({ version: "hls", part: RAM });
      return;
    }
    // They also go by their covers before the cells have loaded.
    const found = isFar() ? null : find(e);
    // Clicks are rounded to a pixel, so with a mouse this is where it lit something.
    const { version, part } = isOpen() || found ? {} : coverAt(e.pointerType === "mouse" && pointer ? pointer : e);
    if (found) enter(targetOf(found));
    else if (part) enter({ version, part });
    else back();
  });

  for (const row of rows) {
    row.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse" && isFar()) light(row.dataset); });
    row.addEventListener("pointerleave", () => { if (!isOpen()) light(at); });
    row.addEventListener("click", () => jump(at.part === row.dataset.part && !at.version ? {} : { part: row.dataset.part }));
  }

  // The numbers go right to a part of one layout, and the headings to all of it.
  for (const b of table.querySelectorAll("button[data-version]")) {
    const { version } = b.dataset;
    const { part } = b.closest("tr").dataset;
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      enter({ version, ...(part && { part }) });
    });
    if (!part) continue;
    b.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse" && isFar()) light({ version, part }); });
    b.addEventListener("pointerleave", () => {
      if (isFar()) light({ part });
      else if (!isOpen()) light(at);
    });
  }

  for (const diagram of Object.values(diagrams)) {
    const parts = diagram.querySelectorAll(".part");
    for (const g of parts) {
      const { stage } = g.dataset;
      const lane = g.dataset.lane === undefined ? undefined : Number(g.dataset.lane);
      if (lane % 2 === 1) g.querySelector("rect").style.fill = mix(COLORS.stages[stage], ODD);
      g.addEventListener("click", () => pickStage(stage, lane));
      g.addEventListener("keydown", (e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        pickStage(stage, lane);
      });
    }
    moveWithArrows(parts);
  }

  // ---- The rest of the figure ----

  const toggles = new Map(Object.entries(LAYERS).map(([layer, name]) => {
    const toggle = button(name, () => {
      painter.toggle(layer);
      toggle.setAttribute("aria-pressed", painter.shown.has(layer));
      repaint();
    });
    toggle.setAttribute("aria-pressed", true);
    toggle.prepend(el("span", { className: `key cl-${layer}` }));
    return [layer, toggle];
  }));
  const layers = el("div", { className: "layers" }, ...toggles.values());
  const onPointerMove = (e) => { mouse = `${e.clientX} ${e.clientY}`; };
  document.addEventListener("pointermove", onPointerMove, true);
  bar.firstElementChild.after(layers);

  const pixels = Number(root.dataset.zoom);
  const body = el("div", { className: "body cells" });
  const main = el("div", { className: "main" });
  const mainBar = el("div", { className: "viewer-bar" });
  const viewer = createViewer({
    host,
    root,
    drawing,
    full,
    minWidth: 2 * UNIT,
    title: "Accelerator layouts",
    label: "Expanded view of the accelerator layouts",
    body,
    onView: ({ unit, view: next }) => {
      view = next;
      scale = UNIT / unit;
      // The picture has a pixel for each step of the grid that cells are on, so it only needs
      // sharp edges once those pixels are larger than the ones on the screen.
      root.classList.toggle("sharp", unit * pixels < devicePixelRatio);
      markLayers();
      markTableSoon();
      // Zooming in without selecting anything also shows the cells.
      if (scale > 2 && !at.version) {
        for (const [version, [left, top]] of Object.entries(corners)) {
          const near = box();
          const layout = root.querySelector(`[data-version="${version}"] .die`);
          const [w, h] = ["width", "height"].map((name) => layout.getAttribute(name) / UNIT);
          if (chips[version] || loading.has(version) || failed.has(version) || left > near[0] + near[2] || left + w < near[0] || top > near[1] + near[3] || top + h < near[1]) continue;
          load(version).then(() => {
            repaint();
            markLayers();
            markTableSoon();
          }, () => {
            failed.add(version);
            markTableSoon();
          });
          markTableSoon();
        }
      }
      repaint();
    },
    onReset: () => {
      trail = [];
      if (at.version) go({}, false);
    },
    onExpand: () => {
      mainBar.append(layers);
      main.append(root, mainBar);
      body.append(main, side);
    },
    onClose: () => {
      bar.firstElementChild.after(layers);
      bar.after(side);
    },
    canZoomAt: () => false,
  });

  render();
  viewer.showAll();

  return {
    destroy() {
      clearTimeout(waiting);
      cancelAnimationFrame(frame);
      document.removeEventListener("pointermove", onPointerMove, true);
      viewer.destroy();
    },
  };
}

if (typeof document !== "undefined") document.querySelectorAll(".cells").forEach(build);
