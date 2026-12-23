(() => {
  "use strict";

  const PIXELS = 0.5; // in the picture for each unit of the figure, as in assets.py
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  function el(tag, props, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  }

  // Pointing at a part, in a layout or in the table, lights it up in both, and clicking keeps it
  // lit. The layouts can be panned and zoomed in the page or expanded.
  function build(host) {
    const root = host.querySelector(".chip");
    const covers = [...root.querySelectorAll(".cover")];
    const rows = [...host.querySelectorAll(".modules [data-part]")];

    let pinned = null;
    function light(part) {
      root.classList.toggle("focus", Boolean(part));
      for (const item of [...covers, ...rows]) item.classList.toggle("on", item.dataset.part === part);
    }
    function pin(part) {
      pinned = pinned === part ? null : part;
      for (const row of rows) row.querySelector("button").setAttribute("aria-pressed", row.dataset.part === pinned);
      light(pinned);
    }
    for (const row of rows) {
      row.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") light(row.dataset.part); });
      row.addEventListener("pointerleave", () => light(pinned));
      row.addEventListener("click", () => pin(row.dataset.part));
    }

    // The event's target is the whole figure while it is dragged.
    const partAt = (e) => document.elementFromPoint(e.clientX, e.clientY)?.dataset.part ?? null;
    root.addEventListener("pointermove", (e) => {
      if (e.pointerType === "mouse" && !root.classList.contains("dragging")) light(partAt(e) ?? pinned);
    });
    root.addEventListener("pointerleave", () => light(pinned));
    // Dragging ends with a click, which shouldn't select anything.
    let pressed = null;
    root.addEventListener("pointerdown", (e) => { pressed = [e.clientX, e.clientY]; });
    root.addEventListener("click", (e) => {
      if (pressed && Math.hypot(e.clientX - pressed[0], e.clientY - pressed[1]) < 5) pin(partAt(e));
    });

    const table = host.querySelector(".modules");
    const full = root.getAttribute("viewBox").split(" ").map(Number);
    const MIN_WIDTH = full[2] / 10;
    root.setAttribute("tabindex", "0");
    root.classList.add("pannable");
    let view = full;
    const unit = () => view[2] / root.clientWidth;

    // The view always has the shape of the element, so one scale converts pixels to layout units.
    function fitted([x, y, w, h]) {
      const ratio = root.clientWidth / root.clientHeight;
      const width = Math.max(w, h * ratio);
      return [x + (w - width) / 2, y + (h - width / ratio) / 2, width, width / ratio];
    }

    function limited([x, y, w, h]) {
      const width = clamp(w, MIN_WIDTH, fitted(full)[2]);
      const height = (width * h) / w;
      const inside = (at, size, span) => (size >= span ? (span - size) / 2 : clamp(at, 0, span - size));
      return [inside(x + (w - width) / 2, width, full[2]), inside(y + (h - height) / 2, height, full[3]), width, height];
    }

    function setView(next) {
      view = next;
      root.setAttribute("viewBox", view.join(" "));
      const zoom = fitted(full)[2] / view[2];
      percent.textContent = `${Math.round(zoom * 100)}%`;
      for (const b of [zoomOut, fit, fitHere]) b.disabled = zoom < 1.01;
      zoomIn.disabled = view[2] <= MIN_WIDTH * 1.01;
      root.classList.toggle("zoomed", zoom >= 1.01);
      // The picture has a pixel for each step of the grid that cells are on, so it only needs
      // sharp edges once those pixels are larger than the ones on the screen.
      root.classList.toggle("sharp", unit() * PIXELS < devicePixelRatio);
    }

    // Zoom by a factor, keeping the point at a fraction of the way across in place.
    function zoomBy(factor, fx = 0.5, fy = 0.5) {
      const [x, y, w, h] = view;
      const width = clamp(w / factor, MIN_WIDTH, fitted(full)[2]);
      const height = (width * h) / w;
      setView(limited([x + (w - width) * fx, y + (h - height) * fy, width, height]));
    }

    const panBy = (dx, dy) => setView(limited([view[0] - dx * unit(), view[1] - dy * unit(), view[2], view[3]]));
    const showAll = () => setView(fitted(full));

    // The same controls as the coursework flowcharts
    const tool = (text, action, name) => {
      const b = el("button", { type: "button", className: "flowchart-btn", textContent: text });
      if (name) b.setAttribute("aria-label", name);
      b.addEventListener("click", action);
      return b;
    };
    const percent = el("span", { className: "flowchart-zoom" });
    percent.setAttribute("aria-live", "polite");
    const zoomOut = tool("\u2212", () => zoomBy(1 / 1.25), "Zoom out");
    const zoomIn = tool("+", () => zoomBy(1.25), "Zoom in");
    const fit = tool("fit", showAll);
    const close = tool("close", () => dialog.close());
    const [expand, fitHere] = ["expand", "fit"].map((name) => host.querySelector(`[data-action="${name}"]`));
    const bar = expand.parentNode;
    const body = el("div", { className: "body cells" });
    const dialog = el("dialog", { className: "flowchart-dialog sram-dialog" },
      el("div", { className: "flowchart-dialog-bar" },
        el("span", { className: "flowchart-dialog-title" }, "Accelerator layouts"),
        el("span", { className: "flowchart-dialog-actions" },
          el("span", { className: "flowchart-controls" }, zoomOut, percent, zoomIn, fit), close)), body);
    dialog.setAttribute("aria-label", "Expanded view of the accelerator layouts");
    fitHere.addEventListener("click", () => {
      showAll();
      expand.focus({ preventScroll: true });
    });
    expand.addEventListener("click", () => {
      host.style.minHeight = `${host.getBoundingClientRect().height}px`;
      body.append(root, table);
      dialog.showModal();
      root.focus({ preventScroll: true });
      setView(limited(fitted(view)));
    });
    dialog.addEventListener("close", () => {
      host.prepend(root);
      bar.after(table);
      host.style.minHeight = "";
      setView(limited(fitted(view)));
      expand.focus({ preventScroll: true });
    });
    let downOnBackdrop = false;
    dialog.addEventListener("pointerdown", (e) => { downOnBackdrop = e.target === dialog; });
    dialog.addEventListener("click", (e) => { if (downOnBackdrop && e.target === dialog) dialog.close(); });

    const pointers = new Map();
    const spread = () => {
      const [a, b] = [...pointers.values()];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, size: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
    };
    const fraction = (x, y) => {
      const at = root.getBoundingClientRect();
      return [(x - at.left) / at.width, (y - at.top) / at.height];
    };
    root.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (root.classList.contains("zoomed")) root.setPointerCapture(e.pointerId);
    });
    root.addEventListener("pointermove", (e) => {
      const last = pointers.get(e.pointerId);
      if (!last) return;
      const before = pointers.size === 2 && spread();
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (before) {
        const after = spread();
        panBy(after.x - before.x, after.y - before.y);
        zoomBy(after.size / before.size, ...fraction(after.x, after.y));
      } else if (root.classList.contains("zoomed")) {
        root.classList.add("dragging");
        panBy(e.clientX - last.x, e.clientY - last.y);
      }
    });
    const release = (e) => {
      pointers.delete(e.pointerId);
      if (!pointers.size) root.classList.remove("dragging");
    };
    for (const type of ["pointerup", "pointercancel", "pointerleave"]) root.addEventListener(type, release);
    root.addEventListener("dblclick", (e) => zoomBy(2, ...fraction(e.clientX, e.clientY)));
    // Plain scrolling moves the page, unless the figure is expanded.
    root.addEventListener("wheel", (e) => {
      if (!dialog.open && !e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const lines = e.deltaMode === 1 ? 16 : 1;
      zoomBy(Math.exp(-clamp(e.deltaY * lines, -120, 120) * 0.0025), ...fraction(e.clientX, e.clientY));
    }, { passive: false });
    root.addEventListener("keydown", (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const step = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
      if (step && root.classList.contains("zoomed")) panBy(...step);
      else if (e.key === "+" || e.key === "=") zoomBy(1.25);
      else if (e.key === "-") zoomBy(1 / 1.25);
      else if (e.key === "0") showAll();
      else return;
      e.preventDefault();
    });

    document.body.append(dialog);
    expand.disabled = false;
    showAll();
    new ResizeObserver(() => {
      if (root.clientWidth) setView(fit.disabled ? fitted(full) : limited(fitted(view)));
    }).observe(root);
  }

  document.querySelectorAll(".cells").forEach(build);
})();
