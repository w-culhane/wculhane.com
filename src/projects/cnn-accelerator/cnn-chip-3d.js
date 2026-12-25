// The placed and routed layouts in 3D
import { loadStack3d, showScene, showWhenNear } from "/js/stack-view.js";
import { METALS, packScene, partsOf } from "./cnn-chip-scene.js";
import { HEIGHT, loadChip, loadLibrary, startWorker } from "./cnn-gates.js";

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

// The cells, which are repeated, and what is in the gaps between them. pause() lets the page respond if it has been a while.
async function addCells(viewer, { cells, places: { kinds, x, y, turns } }, pause) {
  for (const [i, { width, polygons }] of cells.entries()) {
    viewer.add_kind(width, HEIGHT);
    for (const [layer, points] of polygons) viewer.add_polygon(i, layer, new Float32Array(points));
    await pause();
  }
  viewer.place_kinds(kinds, x, y, turns, 0.08);
}

async function loadScene(version) {
  const worker = startWorker("./cnn-chip-worker.js"); // while the files download
  try {
    const [library, chip] = await Promise.all([loadLibrary(), loadChip(version)]);
    return (await worker?.read({ chip: partsOf(chip), library })) ?? packScene(chip, library);
  } finally {
    worker?.stop();
  }
}

// Get everything that showScene needs for a version.
async function prepare(version) {
  const scene = await loadScene(version);
  const title = `${NAMES[version]} version`;
  return {
    scene,
    title,
    label: `${title} in 3D`,
    alt: version === "hls" ? "The HLS version's chip at an angle, with a block for its image RAM in one corner." : undefined,
    fill: (viewer, pause) => addCells(viewer, scene, pause),
  };
}

async function show(host, attempt) {
  const [Viewer, first] = await Promise.all([loadStack3d(attempt), prepare("rtl")]);
  await showScene(host, { ...first, Viewer, nearest: NEAREST, levelOf: layerLevel, lowest: 1, getVersion: prepare });
}

const host = typeof document === "undefined" ? null : document.getElementById("cnn-chip-3d");
if (host) showWhenNear(host, show);
