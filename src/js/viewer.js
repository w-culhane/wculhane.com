// Pans and zooms an SVG in the page, or expanded in a dialog, by changing its viewBox.
import { clamp, el } from "./dom.js";

const ZOOM_STEP = 1.25;
const DRAG_THRESHOLD = 5;

// The same buttons as the coursework flowcharts
export function button(label, action, name) {
  const b = el("button", { type: "button", className: "flowchart-btn", textContent: label });
  if (name) b.setAttribute("aria-label", name);
  b.addEventListener("click", action);
  return b;
}

// The figure (host) has buttons to expand and fit. Call showAll() once root is in the page.
//   full       the box that holds everything, as x, y, width, height
//   minWidth   the width of the view when zoomed in all the way
//   body       the part of the dialog that root goes in
//   onView     called with the zoom and the layout units in a pixel when the view changes
//   onReset    called before the view goes back to showing everything
//   onExpand   called to move the rest of the figure into the dialog
//   onClose    called to move it back
//   canZoomAt  whether a double click zooms in
export function createViewer({
  host, root, full, minWidth, title, label, body,
  onView = () => {}, onReset = () => {}, onExpand = () => {}, onClose = () => {}, canZoomAt = () => true,
}) {
  let frame = 0;
  let view = full;
  let zoom = 1;

  root.classList.add("pannable");
  root.setAttribute("tabindex", "0");

  // The view always has the shape of the element, so one scale converts pixels to layout units.
  const unit = () => view[2] / root.clientWidth;

  function fitted([x, y, w, h]) {
    const ratio = root.clientWidth / root.clientHeight;
    const width = Math.max(w, h * ratio);
    return [x + (w - width) / 2, y + (h - width / ratio) / 2, width, width / ratio];
  }

  function limited([x, y, w, h]) {
    const width = clamp(w, minWidth, fitted(full)[2]);
    const height = (width * h) / w;
    const inside = (at, size, from, span) => (size >= span
      ? from + (span - size) / 2
      : clamp(at, from, from + span - size));
    return [
      inside(x + (w - width) / 2, width, full[0], full[2]),
      inside(y + (h - height) / 2, height, full[1], full[3]),
      width,
      height,
    ];
  }

  function setView(next) {
    view = next;
    zoom = fitted(full)[2] / view[2];
    root.setAttribute("viewBox", view.join(" "));
    root.classList.toggle("zoomed", zoom >= 1.01);
    percent.textContent = `${Math.round(zoom * 100)}%`;
    for (const b of [zoomOut, fit, fitHere]) b.disabled = zoom < 1.01;
    zoomIn.disabled = view[2] <= minWidth * 1.01;
    onView({ zoom, unit: unit() });
  }

  // Keep the zoom and the center when the element changes shape.
  function reshape() {
    cancelAnimationFrame(frame);
    const [x, y, w, h] = view;
    const width = fitted(full)[2] / zoom;
    const height = (width * root.clientHeight) / root.clientWidth;
    setView(limited([x + (w - width) / 2, y + (h - height) / 2, width, height]));
  }

  function showAll() {
    cancelAnimationFrame(frame);
    onReset();
    setView(fitted(full));
  }

  // Move to a box.
  function show(target) {
    cancelAnimationFrame(frame);
    const from = view;
    const to = limited(fitted(target));
    const start = performance.now();
    const ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 350;
    const step = (now) => {
      const t = ms ? Math.min(1, Math.max(0, now - start) / ms) : 1;
      const e = t * (2 - t);
      setView(t < 1 ? from.map((v, i) => v + (to[i] - v) * e) : to);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    step(start);
  }

  // Zoom by a factor, keeping the point at a fraction of the way across in place.
  function zoomBy(factor, fx = 0.5, fy = 0.5) {
    cancelAnimationFrame(frame);
    const [x, y, w, h] = view;
    const widest = fitted(full)[2];
    const width = clamp(w / factor, minWidth, widest);
    const height = (width * h) / w;
    if (width > 0.99 * widest) onReset();
    setView(limited([x + (w - width) * fx, y + (h - height) * fy, width, height]));
  }

  function panBy(dx, dy) {
    cancelAnimationFrame(frame);
    setView(limited([view[0] - dx * unit(), view[1] - dy * unit(), view[2], view[3]]));
  }

  const percent = el("span", { className: "flowchart-zoom" });
  percent.setAttribute("aria-live", "polite");
  const zoomOut = button("\u2212", () => zoomBy(1 / ZOOM_STEP), "Zoom out");
  const zoomIn = button("+", () => zoomBy(ZOOM_STEP), "Zoom in");
  const fit = button("fit", showAll);
  const close = button("close", () => dialog.close());
  const dialog = el("dialog", { className: "flowchart-dialog viewer-dialog" },
    el("div", { className: "flowchart-dialog-bar" },
      el("span", { className: "flowchart-dialog-title" }, title),
      el("span", { className: "flowchart-dialog-actions" },
        el("span", { className: "flowchart-controls" }, zoomOut, percent, zoomIn, fit), close)), body);
  dialog.setAttribute("aria-label", label);

  // The bar in the page is part of the document, so that nothing moves when this loads.
  const [expand, fitHere] = ["expand", "fit"].map((name) => host.querySelector(`[data-action="${name}"]`));
  fitHere.addEventListener("click", () => {
    showAll();
    expand.focus({ preventScroll: true });
  });
  expand.addEventListener("click", () => {
    host.style.minHeight = `${host.getBoundingClientRect().height}px`;
    body.prepend(root);
    onExpand();
    dialog.showModal();
    root.focus({ preventScroll: true });
    reshape();
  });
  dialog.addEventListener("close", () => {
    host.prepend(root);
    onClose();
    host.style.minHeight = "";
    reshape();
    expand.focus({ preventScroll: true });
  });
  let downOnBackdrop = false;
  dialog.addEventListener("pointerdown", (e) => { downOnBackdrop = e.target === dialog; });
  dialog.addEventListener("click", (e) => { if (downOnBackdrop && e.target === dialog) dialog.close(); });

  const pointers = new Map();
  let dragged = false;
  let origin = null;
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
    if (!pointers.size) dragged = false;
    origin = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, origin);
  });
  root.addEventListener("pointermove", (e) => {
    const last = pointers.get(e.pointerId);
    if (!last) return;
    const now = { x: e.clientX, y: e.clientY };
    if (pointers.size === 1) {
      if (!dragged && Math.hypot(now.x - origin.x, now.y - origin.y) < DRAG_THRESHOLD) return;
      dragged = true;
      pointers.set(e.pointerId, now);
      if (!root.classList.contains("zoomed")) return;
      if (!root.classList.contains("dragging")) root.setPointerCapture(e.pointerId);
      root.classList.add("dragging");
      panBy(now.x - last.x, now.y - last.y);
    } else if (pointers.size === 2) {
      const before = spread();
      pointers.set(e.pointerId, now);
      const after = spread();
      dragged = true;
      panBy(after.x - before.x, after.y - before.y);
      zoomBy(after.size / before.size, ...fraction(after.x, after.y));
    }
  });
  const release = (e) => {
    pointers.delete(e.pointerId);
    if (!pointers.size) root.classList.remove("dragging");
  };
  root.addEventListener("pointerup", release);
  root.addEventListener("pointercancel", release);
  root.addEventListener("pointerleave", (e) => { if (!root.hasPointerCapture(e.pointerId)) release(e); });
  root.addEventListener("dragstart", (e) => e.preventDefault());

  root.addEventListener("dblclick", (e) => {
    if (canZoomAt(e)) zoomBy(2, ...fraction(e.clientX, e.clientY));
  });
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
    else if (e.key === "+" || e.key === "=") zoomBy(ZOOM_STEP);
    else if (e.key === "-") zoomBy(1 / ZOOM_STEP);
    else if (e.key === "0") showAll();
    else return;
    e.preventDefault();
  });

  document.body.append(dialog);
  expand.disabled = false;
  new ResizeObserver(() => { if (root.clientWidth) reshape(); }).observe(root);

  return {
    dialog,
    show,
    showAll,
    refresh: () => setView(view),
    // Whether a pointer is down, and whether the last one that was down moved
    get pressed() { return pointers.size > 0; },
    get dragged() { return dragged; },
  };
}
