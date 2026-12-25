// On wide screens a small map stays beside the RTL and HLS sections and marks the blocks
// being described.
import { observeActiveHeading } from "/js/scroll-spy.js";

const MAPS = {
  "cnn-map": {
    section: "rtl-version",
    blocks: {
      "Timing": "",
      "DRAM reader": "in reader",
      "Row buffers": "buffers sram",
      "Convolvers": "convolvers pool",
      "DRAM writer": "writer out",
      "State machines": "reader buffers convolvers writer",
    },
  },
  "cnn-hls-map": {
    section: "hls-version",
    blocks: {
      "Timing": "memory dma",
      "Image buffer": "image",
      "Convolvers": "convolvers",
      "ReLU and pooling": "relu pool",
      "Output buffer": "output",
      "State machine": "control",
    },
  },
};

const maps = Object.entries(MAPS).map(([id, { section, blocks }]) => {
  const side = document.getElementById(id);
  const parts = [...side.querySelectorAll("[data-block]")].map((g) => [g, g.dataset.block.split(" ")]);
  return { side, section, blocks, parts };
});

// Pair each heading with its enclosing h2 section id so duplicate h3 titles don't depend on slug numbering.
let sectionId = "";
const entries = [...document.querySelectorAll("main > h2, main > h3")].map((h) => {
  if (h.tagName === "H2") {
    sectionId = h.id;
    return { el: h, section: sectionId, title: null };
  }
  return { el: h, section: sectionId, title: h.textContent.trim() };
});

observeActiveHeading(
  entries,
  (entry) => entry.el,
  (index) => {
    const current = entries[index];
    for (const { side, section, blocks, parts } of maps) {
      const active = Boolean(current && current.section === section && current.title in blocks);
      side.classList.toggle("shown", active);
      // Keep the last highlight while the map fades out.
      if (!active) continue;
      const on = blocks[current.title].split(" ");
      parts.forEach(([g, names]) => g.classList.toggle("on", names.some((name) => on.includes(name))));
    }
  },
  { includeBottom: false },
);
