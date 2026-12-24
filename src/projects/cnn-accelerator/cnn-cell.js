// What the transistors of a cell do, worked out from cells.json: the parts that it can be split into,
// and names for the wires that only join its transistors. A stage of a cell has a network that pulls
// its output up and one that pulls it down, with "s" for transistors in series, "p" for parallel, and
// "t" for a transistor. Those have their gate's net, and their numbers in the layout.

export const leavesOf = (tree) => (tree[0] === "t" ? [tree] : tree.slice(1).flatMap(leavesOf));
export const devicesOf = (tree) => leavesOf(tree).flatMap(([, , numbers]) => numbers);
export const inputsOf = ({ up, down }) => new Set([up, down].flatMap(leavesOf).map(([, gate]) => gate));

// The transistors at one end of a network
function endOf(tree, last) {
  if (tree[0] === "t") return tree[2];
  return tree[0] === "p" ? tree.slice(1).flatMap((part) => endOf(part, last)) : endOf(tree.at(last ? -1 : 1), last);
}

// Every place where transistors in series meet, as the network, which gap in it, and what is there
function gapsOf(tree) {
  if (tree[0] === "t") return [];
  const inside = tree.slice(1).flatMap(gapsOf);
  if (tree[0] === "p") return inside;
  return [...inside, ...tree.slice(2).map((part, i) => ({ tree, i, devices: new Set([...endOf(tree[i + 1], true), ...endOf(part, false)]) }))];
}

const touches = ([a1, b1, a2, b2], [x1, y1, x2, y2]) => (a2 === x1 || a1 === x2) && b1 < y2 && b2 > y1;
export const middleOf = (points) => [0, 1].map((axis) => (points[axis] + points[axis + 4]) / 2);

export function contains(points, x, y) {
  let inside = false;
  for (let i = 0, j = points.length - 2; i < points.length; j = i, i += 2) {
    const [x1, y1, x2, y2] = [points[i], points[i + 1], points[j], points[j + 1]];
    if (y1 > y !== y2 > y && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) inside = !inside;
  }
  return inside;
}

// Name the wires between transistors in series, in both the layout and the networks.
function nameGaps(kind) {
  const [, , contacts, metal] = kind.shapes;
  const gaps = kind.stages.flatMap(({ up, down }) => [up, down]).flatMap(gapsOf);
  const near = kind.diffusion.map(([net, boxes]) => (net ? [] : kind.transistors.flatMap((device, i) => (
    boxes.some((box) => touches(box, device[2])) ? [i] : []))));
  const joined = metal.map((points, i) => (kind.metal[i] ? [] : kind.diffusion.flatMap(([net, boxes], region) => {
    const isJoined = contacts.some((contact) => contains(points, ...middleOf(contact))
      && boxes.some(([x1, y1, x2, y2]) => { const [x, y] = middleOf(contact); return x >= x1 && x <= x2 && y >= y1 && y <= y2; }));
    return !net && isJoined ? [region] : [];
  })));
  let count = Math.max(0, ...kind.stages.map(({ out }) => Number(out.match(/^n(\d+)$/)?.[1] ?? 0)));
  const find = (devices) => gaps.find((gap) => devices.length && devices.every((device) => gap.devices.has(device)));
  const nameOf = (gap) => {
    if (gap && !gap.name) gap.name = `n${++count}`;
    return gap?.name ?? null;
  };
  // Ones with metal go first, since those have their names in the drawings.
  joined.forEach((regions, i) => {
    if (kind.metal[i]) return;
    const gap = find(regions.flatMap((region) => near[region]));
    kind.metal[i] = nameOf(gap);
    if (gap) gap.metal = true;
    for (const region of regions) kind.diffusion[region][0] = kind.metal[i];
  });
  kind.diffusion.forEach((region, i) => { region[0] ??= nameOf(find(near[i])); });
  kind.gaps = new Map();
  for (const { tree, i, name, metal: hasMetal } of gaps) {
    if (!kind.gaps.has(tree)) kind.gaps.set(tree, []);
    kind.gaps.get(tree)[i] = { name, hasMetal };
  }
}

// The output of a stage, such as ¬(A + B1·B2)
export function formulaOf({ down }) {
  const write = (tree, isInside) => {
    if (tree[0] === "t") return tree[1];
    const terms = [...new Set(tree.slice(1).map((part) => write(part, tree[0] === "s")))];
    const text = terms.join(tree[0] === "s" ? "·" : " + ");
    return isInside && tree[0] === "p" && terms.length > 1 ? `(${text})` : text;
  };
  const text = write(down, false);
  return /[·+]/.test(text) ? `¬(${text})` : `¬${text}`;
}

function typeOf({ down }) {
  const inputs = new Set(leavesOf(down).map(([, gate]) => gate)).size;
  if (inputs === 1) return "inverter";
  if (down.slice(1).some((part) => part[0] !== "t")) return "";
  return down[0] === "s" ? "NAND" : "NOR";
}

// Flip-flops are two latches, with what drives them and what they drive. Two stages that feed each
// other are a latch. In other cells, each stage is a part.
function partsOf({ name, stages, register }) {
  if (!register) {
    if (stages.length < 2) return [];
    if (/^[FH]A_/.test(name)) {
      const co = stages.find((s) => s.out === "CO");
      const sum = stages.find((s) => s.out === "S");
      const coIn = co && stages.find((s) => s !== co && inputsOf(co).has(s.out));
      const sumIn = sum && stages.find((s) => s !== sum && s !== coIn && inputsOf(sum).has(s.out));
      if (co && sum && coIn && sumIn) {
        return [
          { name: "carry (CO)", text: `${coIn.out} = ${formulaOf(coIn)}; CO = ${formulaOf(co)}`, stages: [coIn, co] },
          { name: "sum (S)", text: `${sumIn.out} = ${formulaOf(sumIn)}; S = ${formulaOf(sum)}`, stages: [sumIn, sum] },
        ];
      }
    }
    return stages.map((stage) => {
      const type = typeOf(stage);
      return { name: type ? `${stage.out}: ${type}` : stage.out, text: `${stage.out} = ${formulaOf(stage)}`, stages: [stage] };
    });
  }
  const byName = new Map(stages.map((stage) => [stage.out, stage]));
  const isClocked = (net) => net === "CK" || (byName.has(net) && [...inputsOf(byName.get(net))].every((input) => input !== net && !isLatched(input) && isClocked(input)));
  const isLatched = (net) => byName.has(net) && [...inputsOf(byName.get(net))].some((input) => byName.has(input) && inputsOf(byName.get(input)).has(net));
  const latched = stages.filter(({ out }) => isLatched(out));
  const readsData = latched.find((stage) => inputsOf(stage).has("D"));
  // The stage of a latch that the clock opens, and the one that is only fed by it
  const inOrder = (some) => some.toSorted((a, b) => inputsOf(b).size - inputsOf(a).size);
  const isFirst = (stage) => stage === readsData || (inputsOf(stage).has(readsData.out) && inputsOf(readsData).has(stage.out));
  const clock = stages.filter((stage) => !latched.includes(stage) && isClocked(stage.out));
  return [
    { name: "clock", text: "Inverts the clock, and inverts it again, for the latches.", stages: clock },
    { name: "first latch", text: "Follows D while the clock is low, and holds it while the clock is high.", stages: inOrder(latched.filter(isFirst)), isLatch: true },
    { name: "second latch", text: "Takes what the first latch holds when the clock rises, and keeps it while the clock is low.", stages: inOrder(latched.filter((stage) => !isFirst(stage))), isLatch: true },
    { name: "outputs", text: "Drive the wires outside of the cell.", stages: stages.filter((stage) => !latched.includes(stage) && !clock.includes(stage)) },
  ];
}

// Find what is in the layout for a part: its transistors, and the pieces of each layer that go with it
function shapesOfPart(kind, { stages }) {
  const trees = stages.flatMap(({ up, down }) => [up, down]);
  const devices = new Set(trees.flatMap(devicesOf));
  const nets = new Set(stages.map(({ out }) => out));
  for (const { tree } of trees.flatMap(gapsOf)) for (const gap of kind.gaps.get(tree)) nets.add(gap.name);
  const boxes = [...devices].map((i) => kind.transistors[i][2]);
  return {
    devices, nets,
    metal: new Set(kind.metal.flatMap((net, i) => (nets.has(net) ? [i] : []))),
    poly: new Set(kind.shapes[1].flatMap((points, i) => (boxes.some(([x1, y1, x2, y2]) => contains(points, (x1 + x2) / 2, (y1 + y2) / 2)) ? [i] : []))),
    diffusion: kind.diffusion.flatMap(([, some]) => (some.some((box) => boxes.some((device) => touches(box, device))) ? some : [])),
  };
}

export function prepare(kind) {
  if (kind.parts) return;
  nameGaps(kind);
  // The transistors in the layout that are one in the schematic, by the number of each
  kind.fingers = new Map(kind.stages.flatMap(({ up, down }) => [up, down].flatMap(leavesOf)).flatMap(([, , numbers]) => numbers.map((i) => [i, numbers])));
  kind.parts = partsOf(kind).map((part) => ({ ...part, ...shapesOfPart(kind, part) }));
}
