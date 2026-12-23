// On wide screens a small map stays beside the RTL and HLS sections and marks the blocks
// being described.
(() => {
  "use strict";

  const MAPS = {
    "cnn-map": {
      "timing": "",
      "dram-reader": "in reader",
      "row-buffers": "buffers sram",
      "convolvers": "convolvers pool",
      "dram-writer": "writer out",
      "state-machines": "reader buffers convolvers writer",
    },
    "cnn-hls-map": {
      "timing-1": "memory dma",
      "image-buffer": "image",
      "convolvers-1": "convolvers",
      "relu-and-pooling": "relu pool",
      "output-buffer": "output",
      "state-machine": "control",
    },
  };
  const maps = Object.entries(MAPS).map(([id, blocks]) => {
    const side = document.getElementById(id);
    const parts = [...side.querySelectorAll("[data-block]")].map((g) => [g, g.dataset.block.split(" ")]);
    return { side, blocks, parts };
  });
  const headings = [...document.querySelectorAll("main > h2, main > h3")];
  let last = null;

  function follow() {
    // The same line as the table of contents, so that both change together.
    const current = headings.findLast((h) => h.getBoundingClientRect().top < innerHeight * 0.2)?.id;
    if (current === last) return;
    last = current;
    for (const { side, blocks, parts } of maps) {
      side.classList.toggle("shown", current in blocks);
      // Keep the last highlight while the map fades out.
      if (!(current in blocks)) continue;
      const on = blocks[current].split(" ");
      parts.forEach(([g, names]) => g.classList.toggle("on", names.some((name) => on.includes(name))));
    }
  }

  addEventListener("scroll", follow, { passive: true });
  addEventListener("resize", follow);
  follow();
})();
