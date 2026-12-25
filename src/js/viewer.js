// Pans and zooms an SVG in the page, or expanded in a dialog, by changing its viewBox.
import { clamp, el } from "./dom.js";

export const ZOOM_STEP = 1.25;
const DRAG_THRESHOLD = 5;
const WHEEL_IDLE = 200; // milliseconds without a wheel event before the next one is a new gesture

// Whether the first event of a wheel gesture looks like it is from a trackpad. Browsers don't say.
function isTrackpad(e) {
  // Firefox only says that a mouse wheel is in lines if this is read before the deltas.
  if (e.deltaMode !== 0) return false;
  if (e.deltaX !== 0) return true;
  // Each notch of a mouse wheel is 120 here, even when deltaY is small. It is 3 for each pixel of some trackpads.
  const notches = e.wheelDeltaY ?? 0;
  if (notches && notches === -3 * e.deltaY) return true;
  if (notches && notches % 120 === 0) return false;
  return Math.abs(e.deltaY) < 40;
}

// Buttons shared by the flowcharts and the layout viewers
export function button(label, action, name) {
  const b = el("button", { type: "button", className: "viewer-btn", textContent: label });
  if (name) b.setAttribute("aria-label", name);
  b.addEventListener("click", action);
  return b;
}

// Modal dialog with shared zoom controls, backdrop dismissal, and close button.
export function createViewerDialog({
  label,
  title = "",
  extraActions = [],
  content = [],
  onZoomOut = () => {},
  onZoomIn = () => {},
  onActual = null,
  onFit = () => {},
}) {
  const percent = el("span", { className: "viewer-zoom" });
  percent.setAttribute("aria-live", "polite");
  const zoomOut = button("\u2212", onZoomOut, "Zoom out");
  const zoomIn = button("+", onZoomIn, "Zoom in");
  const actualBtn = onActual ? button("1:1", onActual) : null;
  const fit = button("fit", onFit);
  const close = button("close", () => dialog.close());
  const titleEl = el("span", { className: "viewer-dialog-title" }, title);
  const controls = el(
    "span",
    { className: "viewer-controls" },
    zoomOut,
    percent,
    zoomIn,
    ...(actualBtn ? [actualBtn] : []),
    fit
  );
  const dialog = el(
    "dialog",
    { className: "viewer-dialog" },
    el(
      "div",
      { className: "viewer-dialog-bar" },
      titleEl,
      el("span", { className: "viewer-dialog-actions" }, controls, ...extraActions, close)
    ),
    ...content
  );
  dialog.setAttribute("aria-label", label);

  let downOnBackdrop = false;
  dialog.addEventListener("pointerdown", (e) => { downOnBackdrop = e.target === dialog; });
  dialog.addEventListener("click", (e) => {
    if (downOnBackdrop && e.target === dialog) dialog.close();
    downOnBackdrop = false;
  });

  document.body.append(dialog);
  return { dialog, titleEl, percent, buttons: { zoomOut, zoomIn, actual: actualBtn, fit } };
}

// Move the parts of a figure (host) into the body of its dialog and back, and return what opens it.
//   root       what gets the focus in the dialog
//   parts      what moves, in order
//   expand     the button that gets the focus back
//   onExpand, onClose   called once the parts have moved
export function bindExpand(dialog, { host, body, root, parts = [root], expand, onExpand = () => {}, onClose = () => {} }) {
  dialog.addEventListener("close", () => {
    host.prepend(...parts);
    onClose();
    host.style.minHeight = "";
    expand.focus({ preventScroll: true });
  });
  return () => {
    if (dialog.open) return;
    host.style.minHeight = `${host.getBoundingClientRect().height}px`; // so that the page doesn't move
    body.prepend(...parts);
    onExpand();
    dialog.showModal();
    root.focus({ preventScroll: true });
  };
}

// Shared pointer drag, two-finger pinch, wheel zoom, and keyboard navigation.
export function bindPanZoom(target, {
  draggingClass = "dragging",
  dragButtons = [0],
  canDrag = () => true,
  onDrag = () => {},
  onPinch = () => {},
  onGestureEnd = () => {},
  wheelRequiresModifier = () => false,
  wheelClamp = 120,
  wheelSensitivity = 0.0025,
  onWheelZoom = () => {},
  onWheelPan = null,
  onWheelBlocked = null,
  panStep = 60,
  canKey = () => true,
  onKeyPan = () => {},
  onZoomStep = () => {},
  onFit = null,
  onActual = null,
  onExpand = null,
} = {}) {
  const pointers = new Map();
  let dragged = false;
  let dragging = false;
  let pinching = false;
  let dragButton = 0;
  let wheelPans = false;
  let wheeled = Number.NEGATIVE_INFINITY; // when the last wheel event was
  let origin = null;
  const spread = () => {
    const [a, b] = [...pointers.values()];
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, size: Math.hypot(a.x - b.x, a.y - b.y) || 1 };
  };

  const onPointerDown = (e) => {
    if (e.pointerType === "mouse" && !dragButtons.includes(e.button)) return;
    if (e.pointerType === "mouse" && e.button === 1) e.preventDefault();
    if (!pointers.size) {
      dragged = false;
      dragButton = e.pointerType === "mouse" ? e.button : 0;
    }
    origin = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, origin);
  };
  const onPointerMove = (e) => {
    const last = pointers.get(e.pointerId);
    if (!last) return;
    const now = { x: e.clientX, y: e.clientY };
    if (pointers.size === 1) {
      if (!dragging && Math.hypot(now.x - origin.x, now.y - origin.y) < DRAG_THRESHOLD) return;
      dragged = true;
      pointers.set(e.pointerId, now);
      if (!canDrag()) return;
      if (!dragging) {
        dragging = true;
        target.setPointerCapture(e.pointerId);
        target.classList.add(draggingClass);
      }
      onDrag(now.x - last.x, now.y - last.y, {
        button: dragButton,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
        clientX: now.x,
        clientY: now.y,
      });
    } else if (pointers.size === 2) {
      const before = spread();
      pointers.set(e.pointerId, now);
      const after = spread();
      dragged = true;
      dragging = false;
      pinching = true;
      target.classList.remove(draggingClass);
      onPinch({
        factor: after.size / before.size,
        dx: after.x - before.x,
        dy: after.y - before.y,
        clientX: after.x,
        clientY: after.y,
      });
    }
  };
  const release = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size === 1) {
      const [, pt] = [...pointers.entries()][0];
      origin = { x: pt.x, y: pt.y };
      dragging = false;
      target.classList.remove(draggingClass);
    } else if (!pointers.size) {
      const wasDragging = dragging;
      const wasPinching = pinching;
      dragging = false;
      pinching = false;
      target.classList.remove(draggingClass);
      // A touch is canceled when the page scrolls instead.
      onGestureEnd({ wasDragging, wasPinching, wasCanceled: e.type === "pointercancel" });
    }
  };
  const onPointerLeave = (e) => {
    if (!target.hasPointerCapture(e.pointerId)) release(e);
  };
  const onDragStart = (e) => e.preventDefault();
  const onContextMenu = (e) => {
    // Some browsers open the menu when the button goes down, before it could be a drag. The keyboard still opens it.
    if (e.button === 2 && dragButtons.includes(2)) e.preventDefault();
  };
  const onWheel = (e) => {
    if (wheelRequiresModifier() && !e.ctrlKey && !e.metaKey) {
      onWheelBlocked?.(e);
      return;
    }
    e.preventDefault();
    if (onWheelPan && !e.ctrlKey && !e.metaKey) {
      // Decide once for each gesture, since the size of its events changes with the speed.
      if (e.timeStamp - wheeled > WHEEL_IDLE) wheelPans = isTrackpad(e);
      wheeled = e.timeStamp;
      if (wheelPans && e.deltaMode === 0) {
        onWheelPan(-e.deltaX, -e.deltaY, e.clientX, e.clientY);
        return;
      }
    }
    const lines = e.deltaMode === 1 ? 16 : 1;
    const delta = clamp(e.deltaY * lines, -wheelClamp, wheelClamp);
    onWheelZoom(Math.exp(-delta * wheelSensitivity), e.clientX, e.clientY);
  };
  const onKeyDown = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || !canKey(e)) return;
    const step = {
      ArrowLeft: [panStep, 0],
      ArrowRight: [-panStep, 0],
      ArrowUp: [0, panStep],
      ArrowDown: [0, -panStep],
    }[e.key];
    if (step && canDrag()) onKeyPan(...step, { shiftKey: e.shiftKey });
    else if (e.key === "+" || e.key === "=") onZoomStep(ZOOM_STEP);
    else if (e.key === "-" || e.key === "_") onZoomStep(1 / ZOOM_STEP);
    else if (e.key === "0" && onFit) onFit();
    else if (e.key === "1" && onActual) onActual();
    else if ((e.key === "f" || e.key === "Enter") && onExpand) onExpand();
    else return;
    e.preventDefault();
  };

  target.addEventListener("pointerdown", onPointerDown);
  target.addEventListener("pointermove", onPointerMove);
  target.addEventListener("pointerup", release);
  target.addEventListener("pointercancel", release);
  target.addEventListener("pointerleave", onPointerLeave);
  target.addEventListener("dragstart", onDragStart);
  target.addEventListener("contextmenu", onContextMenu);
  target.addEventListener("wheel", onWheel, { passive: false });
  target.addEventListener("keydown", onKeyDown);

  return {
    get pressed() { return pointers.size > 0; },
    get dragged() { return dragged; },
    destroy() {
      target.removeEventListener("pointerdown", onPointerDown);
      target.removeEventListener("pointermove", onPointerMove);
      target.removeEventListener("pointerup", release);
      target.removeEventListener("pointercancel", release);
      target.removeEventListener("pointerleave", onPointerLeave);
      target.removeEventListener("dragstart", onDragStart);
      target.removeEventListener("contextmenu", onContextMenu);
      target.removeEventListener("wheel", onWheel);
      target.removeEventListener("keydown", onKeyDown);
    },
  };
}

// The figure (host) has buttons to expand and fit. Call showAll() once root is in the page.
//   drawing    the SVG in root that the view is for, if that isn't root itself
//   full       the box that holds everything, as x, y, width, height
//   minWidth   the width of the view when zoomed in all the way
//   body       the part of the dialog that root goes in
//   onView     called with the view, the zoom, and the layout units in a pixel when it changes
//   onReset    called before the view goes back to showing everything
//   onExpand   called to move the rest of the figure into the dialog
//   onClose    called to move it back
//   canZoomAt  whether a double click zooms in
export function createViewer({
  host, root, drawing = root, full, minWidth, title, label, body,
  onView = () => {}, onReset = () => {}, onExpand = () => {}, onClose = () => {}, canZoomAt = () => true,
}) {
  let frame = 0; // of the move to a box that is going on, or 0
  let goal = null; // the box that it is going to
  let view = full;
  let zoom = 1;

  root.classList.add("pannable");
  root.setAttribute("tabindex", "0");

  // The view always has the shape of the element, so one scale converts pixels to layout units.
  const unit = () => view[2] / root.clientWidth;

  function fitted([x, y, w, h]) {
    const ratio = root.clientWidth && root.clientHeight ? root.clientWidth / root.clientHeight : full[2] / full[3];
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
    drawing.setAttribute("viewBox", view.join(" "));
    root.classList.toggle("zoomed", zoom >= 1.01);
    percent.textContent = `${Math.round(zoom * 100)}%`;
    for (const b of [zoomOut, fit, fitHere]) b.disabled = zoom < 1.01;
    zoomIn.disabled = view[2] <= minWidth * 1.01;
    onView({ view, zoom, unit: unit() });
  }

  function stop() {
    cancelAnimationFrame(frame);
    frame = 0;
    goal = null;
  }

  // Keep the zoom and the center when the element changes shape. A move to a box goes on instead.
  function reshape() {
    if (frame) return;
    const [x, y, w, h] = view;
    const width = fitted(full)[2] / zoom;
    const height = (width * root.clientHeight) / root.clientWidth;
    setView(limited([x + (w - width) / 2, y + (h - height) / 2, width, height]));
  }

  function showAll() {
    stop();
    onReset();
    setView(fitted(full));
  }

  // Move to a box.
  function show(target) {
    stop();
    goal = target;
    const from = view;
    const start = performance.now();
    const ms = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 350;
    const step = (now) => {
      const t = ms ? Math.min(1, Math.max(0, now - start) / ms) : 1;
      const e = t * (2 - t);
      const to = limited(fitted(target)); // each time, since the element can change shape on the way
      if (t === 1) goal = null;
      frame = t < 1 ? requestAnimationFrame(step) : 0;
      setView(t < 1 ? fitted(from.map((v, i) => v + (to[i] - v) * e)) : to);
    };
    step(start);
  }

  // Zoom by a factor, keeping the point at a fraction of the way across in place.
  function zoomBy(factor, fx = 0.5, fy = 0.5) {
    stop();
    const [x, y, w, h] = view;
    const widest = fitted(full)[2];
    const width = clamp(w / factor, minWidth, widest);
    const height = (width * h) / w;
    if (width > 0.99 * widest) onReset();
    setView(limited([x + (w - width) * fx, y + (h - height) * fy, width, height]));
  }

  function panBy(dx, dy) {
    stop();
    setView(limited([view[0] - dx * unit(), view[1] - dy * unit(), view[2], view[3]]));
  }

  const { dialog, percent, buttons: { zoomOut, zoomIn, fit } } = createViewerDialog({
    label,
    title,
    content: [body],
    onZoomOut: () => zoomBy(1 / ZOOM_STEP),
    onZoomIn: () => zoomBy(ZOOM_STEP),
    onFit: showAll,
  });

  // The bar in the page is part of the document, so that nothing moves when this loads.
  const [expand, fitHere] = ["expand", "fit"].map((name) => host.querySelector(`[data-action="${name}"]`));
  fitHere.addEventListener("click", () => {
    showAll();
    expand.focus({ preventScroll: true });
  });
  const open = bindExpand(dialog, { host, body, root, expand, onExpand, onClose: () => { onClose(); reshape(); } });
  expand.addEventListener("click", () => { open(); reshape(); });

  const fraction = (x, y) => {
    const at = root.getBoundingClientRect();
    return [(x - at.left) / at.width, (y - at.top) / at.height];
  };

  const gestures = bindPanZoom(root, {
    canDrag: () => root.classList.contains("zoomed"),
    onDrag: (dx, dy) => panBy(dx, dy),
    onPinch: ({ factor, dx, dy, clientX, clientY }) => {
      panBy(dx, dy);
      zoomBy(factor, ...fraction(clientX, clientY));
    },
    wheelRequiresModifier: () => !dialog.open,
    onWheelZoom: (factor, clientX, clientY) => zoomBy(factor, ...fraction(clientX, clientY)),
    onKeyPan: (dx, dy) => panBy(dx, dy),
    onZoomStep: (factor) => zoomBy(factor),
    onFit: showAll,
  });

  root.addEventListener("dblclick", (e) => {
    if (canZoomAt(e)) zoomBy(2, ...fraction(e.clientX, e.clientY));
  });

  expand.disabled = false;
  const observer = new ResizeObserver(() => { if (root.clientWidth && root.clientHeight) reshape(); });
  observer.observe(root);

  return {
    dialog,
    show,
    showAll,
    refresh: () => setView(view),
    // The view, or where it is going while it moves
    get destination() { return goal ? limited(fitted(goal)) : view; },
    // Whether a pointer is down, and whether the last one that was down moved
    get pressed() { return gestures.pressed; },
    get dragged() { return gestures.dragged; },
    destroy() {
      stop();
      observer.disconnect();
      gestures.destroy();
      dialog.remove();
    },
  };
}
