(() => {
  "use strict";

  const SIZE = 1024;
  const OUT_W = 512;
  const OUT_H = 511;
  const KERNELS = {
    "horizontal edges": [-1, -1, -1, -1, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0],
    "vertical edges": [-1, 0, 1, 0, -1, 0, 1, 0, -1, 0, 1, 0, -1, 0, 1, 0],
    sharpen: [0, -1, -1, 0, -1, 2, 2, -1, -1, 2, 3, -1, 0, -1, -1, 0],
    emboss: [-1, -1, 0, 0, -1, 0, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1],
  };

  // Same integer arithmetic as the RTL: signed 8-bit input, leaky ReLU with a
  // slope of 1/4, truncating average, saturation to 8 bits.
  function convolve(img, size, k) {
    const n = size - 3;
    const sums = new Int32Array(n * n);
    const act = new Int32Array(n * n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        let s = 0;
        for (let j = 0; j < 4; j++) {
          const row = (y + j) * size + x;
          const kj = j * 4;
          s += img[row] * k[kj] + img[row + 1] * k[kj + 1] +
               img[row + 2] * k[kj + 2] + img[row + 3] * k[kj + 3];
        }
        sums[y * n + x] = s;
        act[y * n + x] = s < 0 ? Math.trunc(s / 4) : s;
      }
    }
    return { sums, act, n };
  }

  function pool({ act, n }, x, y) {
    let s = 0;
    for (let v = 2 * y; v < 2 * y + 2; v++) {
      for (let u = 2 * x; u < 2 * x + 2; u++) {
        if (u < n && v < n) s += act[v * n + u];
      }
    }
    return Math.max(-128, Math.min(127, Math.trunc(s / 4)));
  }

  const host = document.getElementById("conv-demo");
  if (!host) return;
  // The projects page has only the images and the kernels.
  const steps = host.querySelector(".steps");

  function el(tag, props, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  function start(photo) {
    const src = el("canvas", { width: SIZE, height: SIZE });
    const dst = el("canvas", { width: OUT_W, height: OUT_H });
    const sctx = src.getContext("2d", { willReadFrequently: true });
    const dctx = dst.getContext("2d");
    sctx.drawImage(photo, 0, 0);
    const rgba = sctx.getImageData(0, 0, SIZE, SIZE).data;
    const img = new Int8Array(SIZE * SIZE);
    for (let i = 0; i < img.length; i++) img[i] = rgba[i * 4] - 128;

    // The page starts out showing the first kernel, so only the images are replaced.
    const [left, right] = host.querySelectorAll(".stage");
    const [leftBox, rightBox] = host.querySelectorAll(".cursor");
    const tables = [...host.querySelectorAll(".steps table")].map((table) => [...table.querySelectorAll("td")]);
    const [inputCells, kernelCells, sumCells, reluCells, averageCells] = tables;
    const windowBox = host.querySelector(".window");
    const buttons = [...host.querySelectorAll(".controls button")];
    let kernel;
    let result;
    let pos = [292, 82];
    const LAST = 509;

    function inspect(x, y) {
      if (!steps) return;
      pos = [x, y];
      const place = (box, px, py, size, w, h) => Object.assign(box.style, {
        left: `${(100 * px) / w}%`, top: `${(100 * py) / h}%`,
        width: `${(100 * size) / w}%`, height: `${(100 * size) / h}%`,
      });
      place(leftBox, 2 * x, 2 * y, 5, SIZE, SIZE);
      place(rightBox, x, y, 1, OUT_W, OUT_H);
      const { sums, act, n } = result;
      const four = [0, 1, n, n + 1].map((o) => 2 * y * n + 2 * x + o);
      const write = (cells, values) => cells.forEach((cell, i) => { cell.textContent = values[i]; });
      const pixels = inputCells.map((_, i) => img[(2 * y + Math.floor(i / 5)) * SIZE + 2 * x + (i % 5)]);
      const average = pool(result, x, y);
      write(inputCells, pixels);
      write(kernelCells, kernel);
      write(sumCells, four.map((i) => sums[i]));
      write(reluCells, four.map((i) => act[i]));
      write(averageCells, [average]);
      inputCells.forEach((cell, i) => shade(cell, pixels[i] + 128));
      shade(averageCells[0], 128 + 2 * average);
    }

    // The input and average cells have the same gray as in the images.
    function shade(cell, level) {
      const gray = Math.max(0, Math.min(255, level));
      cell.style.setProperty("--g", gray);
      cell.className = gray < 117 ? "dark" : "light";
    }

    // Outline the input pixels that one of the four sums uses.
    function trace(which) {
      windowBox.style.translate = `${25 * (which % 2)}% ${25 * Math.floor(which / 2)}%`;
      for (const cells of [sumCells, reluCells]) cells.forEach((cell, i) => cell.classList.toggle("on", i === which));
    }

    function run(name, button) {
      kernel = KERNELS[name];
      buttons.forEach((b) => b.setAttribute("aria-pressed", b === button));
      result = convolve(img, SIZE, kernel);
      const image = dctx.createImageData(OUT_W, OUT_H);
      for (let y = 0; y < OUT_H; y++) {
        for (let x = 0; x < OUT_W; x++) {
          const i = 4 * (y * OUT_W + x);
          image.data[i] = image.data[i + 1] = image.data[i + 2] = 128 + 2 * pool(result, x, y);
          image.data[i + 3] = 255;
        }
      }
      dctx.putImageData(image, 0, 0);
      inspect(...pos);
    }

    buttons.forEach((b) => b.addEventListener("click", () => run(b.textContent, b)));
    for (const cells of steps ? [sumCells, reluCells] : []) {
      cells.forEach((cell, i) => ["pointerenter", "click"].forEach((type) => cell.addEventListener(type, () => trace(i))));
    }
    const limit = (v) => Math.max(0, Math.min(LAST, v));
    const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    for (const stage of steps ? [left, right] : []) {
      const point = (e) => {
        const r = stage.getBoundingClientRect();
        // Center the five input pixels on the pointer.
        const shift = stage === left ? 1 : 0;
        inspect(limit(Math.floor(((e.clientX - r.left) / r.width) * OUT_W) - shift),
          limit(Math.floor(((e.clientY - r.top) / r.height) * OUT_H) - shift));
      };
      // A mouse can drag. On a touchscreen only taps count, so that swiping still scrolls the page.
      stage.addEventListener("pointerdown", (e) => {
        if (e.pointerType === "touch" || e.button !== 0) return;
        stage.setPointerCapture(e.pointerId);
        point(e);
      });
      stage.addEventListener("pointermove", (e) => { if (stage.hasPointerCapture(e.pointerId) && e.pointerType !== "touch") point(e); });
      stage.addEventListener("click", (e) => { if (e.pointerType === "touch") point(e); });
      stage.tabIndex = 0;
      stage.setAttribute("role", "group");
      stage.setAttribute("aria-label", `${stage === left ? "Input" : "Output"} image. The arrow keys move the chosen pixel.`);
      stage.addEventListener("keydown", (e) => {
        const step = ARROWS[e.key];
        if (!step || e.ctrlKey || e.metaKey || e.altKey) return;
        e.preventDefault();
        const by = e.shiftKey ? 10 : 1;
        inspect(limit(pos[0] + by * step[0]), limit(pos[1] + by * step[1]));
      });
    }
    run("horizontal edges", buttons[0]);
    for (const [stage, canvas] of [[left, src], [right, dst]]) {
      const img = stage.querySelector("img");
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", img.alt);
      img.replaceWith(canvas);
    }
  }

  const photo = new Image();
  photo.addEventListener("load", () => start(photo));
  // It's several times larger than the picture in the page, so wait until the demo is near.
  new IntersectionObserver((entries, observer) => {
    if (!entries.some((entry) => entry.isIntersecting)) return;
    observer.disconnect();
    photo.src = "/img/cnn-input-full.webp";
  }, { rootMargin: "600px" }).observe(host);
})();
