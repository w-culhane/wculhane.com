// State-machine and counter diagram helpers for the CNN layout sidebar.
import { el } from "/js/dom.js";
import { countersOf, machineOf } from "./cnn-diagrams.js";
import { kindOf } from "./cnn-gates.js";
import { childrenOf, homeOf, isNamed, nameOf, plural, scopeOf, squareMicrons, unitsOf } from "./cnn-layout-model.js";
import { paragraph, press, rewriteMarkers } from "./cnn-sidebar-widgets.js";

// The diagram of the counters, with the cell count and area of each counter shown on hover
export function countersWithRest({ chip, at }) {
  const plan = countersOf(at);
  if (!plan?.boxes.some(({ to }) => to)) return plan;
  const all = childrenOf(chip, { ...scopeOf(at), value: undefined, node: undefined });
  const say = ({ name, count, area }) => `${name[0].toUpperCase()}${name.slice(1)}: ${plural(count, "cell")}, ${squareMicrons(area)}\u00a0µm²`;
  const boxesWithSay = plan.boxes.map((box) => {
    if (!box.to) return box;
    const found = all.find(({ target }) => target.value === box.to.value);
    return found ? { ...box, say: say(found) } : box;
  });
  return { ...plan, boxes: boxesWithSay };
}

// The names of the registers in some cells, with the largest first
function listOf(chip, at, cells) {
  const found = new Map();
  for (const cell of cells) {
    if (!kindOf(chip, cell).register) continue;
    const home = homeOf(chip, at.version, cell);
    const isHere = home.part === at.part;
    const isUnit = isHere && isNamed(chip, home);
    const isValue = home.value !== undefined && unitsOf(chip, home)[home.value].isValue;
    if (!isUnit && isHere && ((home.value !== undefined && !isValue) || home.block === at.block)) continue;
    const name = nameOf(chip, isUnit ? home : { version: at.version, part: home.part, block: home.block });
    found.set(name, { isUnit, count: (found.get(name)?.count ?? 0) + 1 });
  }
  if (!found.size) return "";
  // Counters are small but say more than a few registers of something else.
  const most = Math.max(...[...found.values()].map(({ count }) => count));
  const rank = ({ isUnit, count }) => (count >= most / 10 ? 2 : isUnit ? 1 : 0);
  const names = [...found].sort(([, a], [, b]) => rank(b) - rank(a) || b.count - a.count).map(([name]) => name);
  const some = names.length > 5 ? [...names.slice(0, 4), `${names.length - 4} others`] : names;
  return some.length < 3 ? some.join(" and ") : `${some.slice(0, -1).join(", ")}, and ${some.at(-1)}`;
}

export function drawMachine({ chip, getState, info, machines, hinting, actions }, text) {
  const { at, held } = getState();
  const plan = machineOf(at);
  if (!plan) return { nodes: [], tell: null };
  const { version, part, block, lane } = at;
  // All of the descriptions are in the same place, so that there is always room for the longest one.
  const readout = el("div", { className: "about" }, paragraph(text, "on"));
  const { key, notes = {} } = plan;
  const controlled = chip.states?.[`${part} ${block}${lane === undefined ? "" : ` ${lane}`}`];
  const sourceSvg = machines[key];
  if (!sourceSvg || !controlled) return { nodes: [], tell: null };
  const picture = sourceSvg.cloneNode(true);
  rewriteMarkers(picture);
  const shown = [...picture.querySelectorAll(".node")];
  const bits = version === "rtl" ? countersOf(at).boxes.filter(({ flop }) => flop !== undefined).length : 0;
  // Describe a state and show its flip-flops, or go back to the text for all of it
  const tell = (state) => {
    for (const line of readout.children) line.classList.toggle("on", line.textContent === (state?.says ?? text));
    for (const square of info.querySelectorAll("[data-flop]")) {
      const { flop } = square.dataset;
      square.classList.toggle("clear", Boolean(state) && !state.isSet(version === "rtl" ? Number(flop) : flop));
      square.classList.toggle("set", Boolean(state?.isSet(version === "rtl" ? Number(flop) : flop)));
    }
  };
  shown.forEach((node, i) => {
    const { state: name, about: aboutText } = node.dataset;
    for (const attribute of ["aria-pressed", "tabindex", "role"]) node.removeAttribute(attribute);
    node.classList.remove("on");
    const cells = controlled[name];
    const isReady = version === "rtl" && i === 0 && cells.size > 0;
    const code = version === "rtl" ? ` (${i.toString(2).padStart(bits, "0")})` : "";
    const listed = cells.size ? listOf(chip, at, cells) : "";
    const says = `${name}${code}: ${notes[name] ?? aboutText}${isReady ? (block === "dram-reader" ? " Tells the image row control that it is ready." : " Sets the ready signal.") : listed ? ` Controls ${listed}.` : ""}`;
    readout.append(paragraph(says));
    const isSet = (flop) => (version === "rtl" ? Boolean((i >> flop) & 1) : flop === name);
    const state = { key: name, state: name, cells, says, isSet };
    for (const type of ["pointerenter", "focus"]) node.addEventListener(type, () => tell(state));
    for (const type of ["pointerleave", "blur"]) node.addEventListener(type, () => tell(getState().held));
    if (!cells.size) {
      node.classList.add("none");
      node.setAttribute("tabindex", "0");
      node.setAttribute("aria-label", name);
      return;
    }
    press(node, name, () => actions.hold(state));
    node.setAttribute("aria-pressed", held?.key === name);
    node.dataset.hold = name;
    hinting(node, { state: name, cells });
  });
  return { nodes: [picture, readout], tell };
}
