import { createViewer } from "/js/viewer.js";

const PIXELS = 0.5; // in the picture for each unit of the figure, as in assets.py

// Pointing at a part, in a layout or in the table, lights it up in both, and clicking keeps it
// lit. The layouts can be panned and zoomed in the page or expanded.
function build(host) {
  const root = host.querySelector(".chip");
  const table = host.querySelector(".modules");
  const bar = host.querySelector(".flowchart-bar");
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

  const full = root.getAttribute("viewBox").split(" ").map(Number);
  const body = document.createElement("div");
  body.className = "body cells";
  const viewer = createViewer({
    host,
    root,
    full,
    minWidth: full[2] / 10,
    title: "Accelerator layouts",
    label: "Expanded view of the accelerator layouts",
    body,
    // The picture has a pixel for each step of the grid that cells are on, so it only needs
    // sharp edges once those pixels are larger than the ones on the screen.
    onView: ({ unit }) => root.classList.toggle("sharp", unit * PIXELS < devicePixelRatio),
    onExpand: () => body.append(table),
    onClose: () => bar.after(table),
  });

  // The event's target is the whole figure while it is dragged.
  const partAt = (e) => document.elementFromPoint(e.clientX, e.clientY)?.dataset.part ?? null;
  root.addEventListener("pointermove", (e) => {
    if (e.pointerType === "mouse" && !root.classList.contains("dragging")) light(partAt(e) ?? pinned);
  });
  root.addEventListener("pointerleave", () => light(pinned));
  // Dragging ends with a click, which shouldn't select anything.
  root.addEventListener("click", (e) => { if (!viewer.dragged) pin(partAt(e)); });

  viewer.showAll();
}

document.querySelectorAll(".cells").forEach(build);
