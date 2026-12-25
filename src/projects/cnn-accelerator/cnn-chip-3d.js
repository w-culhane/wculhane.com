// The placed and routed layouts in 3D
import { loadStack3d, showScene, showWhenNear } from "/js/stack-view.js";
import { METALS, sceneOf } from "./cnn-chip-scene.js";
import { HEIGHT, loadChip, loadLibrary } from "./cnn-gates.js";

const NAMES = { rtl: "RTL", hls: "HLS" };
const NEAREST = 1.5; // that the view gets to the ground

// How far up a layer is: 0 for the transistors, 1 for the contacts, and then the metals with the vias below them
export function layerLevel(name) {
  if (name === "glass") return METALS.length + 1;
  if (name === "plug" || name === "contact") return 1;
  const match = name.match(/^(metal|pads|power|via|cuts)(\d+)$/);
  if (!match) return 0;
  return Number(match[2]) + (match[1] === "via" || match[1] === "cuts" ? 2 : 1);
}

// The cells, which are repeated, and what is in the gaps between them
function addCells(viewer, scene, chip) {
  scene.cells.forEach(({ width, polygons }, i) => {
    viewer.add_kind(width, HEIGHT);
    for (const [layer, points] of polygons) viewer.add_polygon(i, layer, new Float32Array(points));
  });
  const { gaps } = scene;
  const all = (type, list, key) => type.from([...list, ...gaps.map((gap) => gap[key])]);
  const kinds = [...chip.kind, ...gaps.map(({ kind }) => chip.kinds.length + kind)];
  viewer.place_kinds(new Uint16Array(kinds), all(Float32Array, chip.x, "x"), all(Float32Array, chip.y, "y"), all(Uint8Array, chip.turn, "turn"), 0.08);
}

const pause = () => new Promise((resolve) => { setTimeout(resolve); });

// Get everything that showScene needs for a version.
async function prepare(version) {
  const [library, chip] = await Promise.all([loadLibrary(), loadChip(version)]);
  // These take a while on slow devices, so let the page respond in between.
  await pause();
  const scene = sceneOf(chip, library);
  await pause();
  const title = `${NAMES[version]} version`;
  return {
    scene,
    title,
    label: `${title} in 3D`,
    alt: version === "hls" ? "The HLS version's chip at an angle, with a block for its image RAM in one corner." : undefined,
    fill: (viewer) => addCells(viewer, scene, chip),
  };
}

async function show(host, attempt) {
  const [Viewer, first] = await Promise.all([loadStack3d(attempt), prepare("rtl")]);
  showScene(host, { ...first, Viewer, nearest: NEAREST, levelOf: layerLevel, lowest: 1, getVersion: prepare });
}

const host = typeof document === "undefined" ? null : document.getElementById("cnn-chip-3d");
if (host) showWhenNear(host, show);
