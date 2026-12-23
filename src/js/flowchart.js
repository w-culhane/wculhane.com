import { clamp, el } from "./dom.js";
import { HtmlPanZoomViewer } from "./flowchart-viewer.js";
import { ZOOM_STEP, createViewerDialog } from "./viewer.js";

function parseFocus(raw) {
  if (!raw) return [0, 0];
  const parts = raw.split(",").map(Number);
  if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    return [clamp(parts[0], 0, 1), clamp(parts[1], 0, 1)];
  }
  return [0, 0];
}

function applyHighlight(scene, matchesCard, matchesEdge) {
  scene.querySelectorAll(".fc-card").forEach((c) => {
    const match = matchesCard(c.dataset);
    c.classList.toggle("is-match", match);
    c.classList.toggle("is-dim", !match);
  });
  scene.querySelectorAll(".fc-edge-group").forEach((e) => {
    e.classList.toggle("is-dim", !matchesEdge(e.dataset));
  });
}

function clearHighlight(scene) {
  scene.querySelectorAll(".fc-card, .fc-edge-group").forEach((el) => {
    el.classList.remove("is-dim", "is-match");
  });
}

function applyGroupHighlight(scene, group) {
  if (!group) {
    clearHighlight(scene);
    return;
  }
  applyHighlight(
    scene,
    (card) => card.group === group,
    (edge) => edge.fromGroup === group || edge.toGroup === group
  );
}

function applyCourseHighlight(scene, course) {
  applyHighlight(
    scene,
    (card) => card.course === course,
    (edge) => edge.from === course || edge.to === course
  );
}

// Highlight a course while its card is hovered or focused; restore() runs on leave.
function enableCardHighlight(scene, restore) {
  const enter = (e) => {
    if (e.pointerType === "touch") return;
    const card = e.target.closest(".fc-card");
    if (card && !card.contains(e.relatedTarget)) {
      applyCourseHighlight(scene, card.dataset.course);
    }
  };
  const leave = (e) => {
    if (e.pointerType === "touch") return;
    const card = e.target.closest(".fc-card");
    if (card && !card.contains(e.relatedTarget)) restore();
  };
  scene.addEventListener("pointerover", enter);
  scene.addEventListener("pointerout", leave);
  scene.addEventListener("focusin", enter);
  scene.addEventListener("focusout", leave);
}

function createLightbox() {
  const svgLink = el("a", { textContent: "SVG" });
  const pdfLink = el("a", { textContent: "PDF" });
  const sourceLink = el("a", { textContent: "SRC" });
  const linksEl = el("span", { className: "flowchart-links" }, svgLink, " \u00b7 ", pdfLink, " \u00b7 ", sourceLink);
  const stage = el("div", { className: "flowchart-dialog-stage", tabIndex: 0 });
  const legendSlot = el("div", { className: "flowchart-dialog-legend" });

  let activeViewer = null;
  let activeScene = null;
  let pinnedGroup = null;

  const { dialog, titleEl, percent: zoomLabel, buttons } = createViewerDialog({
    label: "Expanded coursework flowchart",
    actual: true,
    extraActions: [linksEl],
    content: [stage, legendSlot],
    onZoomOut: () => activeViewer?.zoomBy(1 / ZOOM_STEP),
    onZoomIn: () => activeViewer?.zoomBy(ZOOM_STEP),
    onActual: () => activeViewer?.resetActual(),
    onFit: () => activeViewer?.fit(),
  });
  zoomLabel.textContent = "100%";

  function syncLegendHighlight(previewGroup = null) {
    const target = previewGroup || pinnedGroup;
    if (activeScene) {
      applyGroupHighlight(activeScene, target);
    }
    legendSlot.querySelectorAll(".fc-legend-group").forEach((btn) => {
      const isPinned = pinnedGroup !== null && btn.dataset.group === pinnedGroup;
      btn.setAttribute("aria-pressed", isPinned ? "true" : "false");
      btn.classList.toggle("is-active", target !== null && btn.dataset.group === target);
    });
  }

  dialog.addEventListener("close", () => {
    if (activeViewer) {
      activeViewer.destroy();
      activeViewer = null;
    }
    activeScene = null;
    pinnedGroup = null;
    stage.textContent = "";
    legendSlot.textContent = "";
  });

  legendSlot.addEventListener("click", (e) => {
    const btn = e.target.closest(".fc-legend-group");
    if (!btn) return;
    const group = btn.dataset.group || null;
    pinnedGroup = pinnedGroup === group ? null : group;
    syncLegendHighlight();
  });

  legendSlot.addEventListener("pointerover", (e) => {
    const btn = e.target.closest(".fc-legend-group");
    if (!btn) return;
    syncLegendHighlight(btn.dataset.group || null);
  });

  legendSlot.addEventListener("pointerout", (e) => {
    const btn = e.target.closest(".fc-legend-group");
    if (!btn) return;
    const next = e.relatedTarget?.closest?.(".fc-legend-group") ?? null;
    if (next !== btn) {
      syncLegendHighlight();
    }
  });

  stage.addEventListener("click", (e) => {
    if (pinnedGroup && !e.target.closest(".fc-card")) {
      pinnedGroup = null;
      syncLegendHighlight();
    }
  });

  return {
    open({ title, svgUrl, pdfUrl, sourceUrl, width, height, focus, sceneNode, legendNode }) {
      if (activeViewer) {
        activeViewer.destroy();
        activeViewer = null;
      }
      titleEl.textContent = title;
      svgLink.href = svgUrl;
      pdfLink.href = pdfUrl;
      sourceLink.href = sourceUrl;

      const clonedScene = sceneNode.cloneNode(true);
      applyGroupHighlight(clonedScene, null);
      clonedScene.style.removeProperty("--fc-scale");
      clonedScene.style.left = "";
      clonedScene.style.top = "";
      clonedScene.style.transform = "";
      activeScene = clonedScene;
      enableCardHighlight(clonedScene, () => syncLegendHighlight());
      pinnedGroup = null;
      const dialogStatus = document.createElement("div");
      dialogStatus.className = "flowchart-status";
      dialogStatus.setAttribute("aria-live", "polite");
      stage.replaceChildren(clonedScene, dialogStatus);
      if (legendNode) {
        legendSlot.replaceChildren(legendNode.cloneNode(true));
      } else {
        legendSlot.textContent = "";
      }

      dialog.showModal();
      activeViewer = new HtmlPanZoomViewer({
        stage,
        scene: clonedScene,
        width,
        height,
        focus,
        zoomLabel,
        statusEl: dialogStatus,
        buttons,
        wheelRequiresModifier: false,
        allowUpscaleFit: true,
      });
      stage.focus({ preventScroll: true });
    },
  };
}

function initFlowcharts() {
  const figures = document.querySelectorAll('figure[data-flowchart="html"]');
  if (!figures.length) return;

  const lightbox = createLightbox();
  const scenesByChart = new Map();

  figures.forEach((figure) => {
    const stage = figure.querySelector(".flowchart-stage");
    const scene = figure.querySelector(".flowchart-scene");
    const legendTemplate = figure.querySelector(".flowchart-legend-template");
    if (!stage || !scene) return;
    if (figure.dataset.chart) {
      scenesByChart.set(figure.dataset.chart, scene);
    }

    const title = figure.dataset.title || "Coursework flowchart";
    const svgUrl = figure.dataset.svg || "";
    const pdfUrl = figure.dataset.pdf || "";
    const sourceUrl = figure.dataset.source || "";
    const width = Number(figure.dataset.width) || scene.offsetWidth;
    const height = Number(figure.dataset.height) || scene.offsetHeight;
    const focus = parseFocus(figure.dataset.focus);
    const statusEl = figure.querySelector(".flowchart-status");

    const openLightbox = () =>
      lightbox.open({
        title,
        svgUrl,
        pdfUrl,
        sourceUrl,
        width,
        height,
        focus,
        sceneNode: scene,
        legendNode: legendTemplate?.content.firstElementChild,
      });

    new HtmlPanZoomViewer({
      stage,
      scene,
      width,
      height,
      focus,
      statusEl,
      wheelRequiresModifier: true,
      onExpand: openLightbox,
    });

    enableCardHighlight(scene, () => clearHighlight(scene));

    figure.classList.add("is-enhanced");

    figure.addEventListener("click", (e) => {
      if (e.target.closest('button[data-action="expand"]')) openLightbox();
    });
  });

  document.querySelectorAll("[data-course-groups]").forEach((container) => {
    const scene = scenesByChart.get(container.dataset.chart);
    if (!scene) return;
    container.querySelectorAll("details.course-group[data-group]").forEach((el) => {
      const summary = el.querySelector("summary");
      if (!summary) return;
      const group = el.dataset.group;
      summary.addEventListener("pointerenter", () => applyGroupHighlight(scene, group));
      summary.addEventListener("pointerleave", () => applyGroupHighlight(scene, null));
      summary.addEventListener("focus", () => applyGroupHighlight(scene, group));
      summary.addEventListener("blur", () => applyGroupHighlight(scene, null));
      el.querySelectorAll("tr[data-course]").forEach((row) => {
        const course = row.dataset.course;
        row.addEventListener("pointerenter", () => applyCourseHighlight(scene, course));
        row.addEventListener("pointerleave", () => clearHighlight(scene));
        row.addEventListener("focusin", () => applyCourseHighlight(scene, course));
        row.addEventListener("focusout", () => clearHighlight(scene));
      });
    });
  });
}

initFlowcharts();
