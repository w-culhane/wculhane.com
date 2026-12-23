import { clamp, el } from "./dom.js";
import { ZOOM_STEP, bindPanZoom, createViewerDialog } from "./viewer.js";

const STAGE_PAD = 6;
const LOD_CODE_MIN = 0.35;
const LOD_FULL_MIN = 0.80;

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

  class HtmlPanZoomViewer {
    constructor({
      stage,
      scene,
      width,
      height,
      focus = [0, 0],
      zoomLabel = null,
      statusEl = null,
      buttons = {},
      wheelRequiresModifier = true,
      allowUpscaleFit = false,
      onExpand = null,
    }) {
      this.stage = stage;
      this.scene = scene;
      this.axis = scene.querySelector(".fc-axis");
      this.naturalWidth = width;
      this.naturalHeight = height;
      this.focus = focus;
      this.zoomLabel = zoomLabel;
      this.statusEl = statusEl;
      this.buttons = buttons;
      this.wheelRequiresModifier = wheelRequiresModifier;
      this.allowUpscaleFit = allowUpscaleFit;
      this.onExpand = onExpand;
      this.lod = "full";

      this.scale = 1;
      this.committedScale = null;
      this.fitScale = 1;
      this.minScale = 1;
      this.maxScale = 2.0;
      this.tx = 0;
      this.ty = 0;

      this.suppressNextClick = false;
      this._rafId = null;

      this._bindEvents();
      this.fit();
    }

    _stageSize() {
      const rect = this.stage.getBoundingClientRect();
      return { w: rect.width, h: rect.height };
    }

    _computeFitScale() {
      const { w, h } = this._stageSize();
      if (w <= 0 || h <= 0) return 1;
      const availW = Math.max(1, w - STAGE_PAD * 2);
      const availH = Math.max(1, h - STAGE_PAD * 2);
      const raw = Math.min(availW / this.naturalWidth, availH / this.naturalHeight);
      return this.allowUpscaleFit ? Math.min(raw, 2.5) : Math.min(raw, 1.0);
    }

    _updateBounds() {
      this.fitScale = this._computeFitScale();
      this.minScale = Math.min(this.fitScale, 1.0);
      this.maxScale = Math.max(2.0, this.fitScale * 1.5);
    }

    _clampTransform() {
      const { w, h } = this._stageSize();
      if (w <= 0 || h <= 0) return;

      const contentW = this.naturalWidth * this.scale;
      const contentH = this.naturalHeight * this.scale;

      if (contentW <= w - STAGE_PAD * 2) {
        this.tx = (w - contentW) / 2;
      } else {
        this.tx = clamp(this.tx, w - contentW - STAGE_PAD, STAGE_PAD);
      }

      if (contentH <= h - STAGE_PAD * 2) {
        this.ty = (h - contentH) / 2;
      } else {
        this.ty = clamp(this.ty, h - contentH - STAGE_PAD, STAGE_PAD);
      }
    }

    _scheduleRender(commit = true) {
      if (commit) this._pendingCommit = true;
      if (this._rafId !== null) return;
      this._rafId = requestAnimationFrame(() => {
        this._rafId = null;
        const shouldCommit = Boolean(this._pendingCommit);
        this._pendingCommit = false;
        this._render(shouldCommit);
      });
    }

    _render(commit = true) {
      this._clampTransform();

      const scaleChanged =
        this.committedScale === null || Math.abs(this.scale - this.committedScale) > 1e-4;
      const lod =
        this.scale < LOD_CODE_MIN
          ? "tile"
          : this.scale < LOD_FULL_MIN
            ? "code"
            : "full";

      if (commit || lod !== this.lod) {
        if (this._rafId !== null) {
          cancelAnimationFrame(this._rafId);
          this._rafId = null;
          this._pendingCommit = false;
        }
        if (scaleChanged) {
          this.committedScale = this.scale;
          this.scene.style.setProperty("--fc-scale", String(this.committedScale));
        }
        this.scene.style.left = `${Math.round(this.tx)}px`;
        this.scene.style.top = `${Math.round(this.ty)}px`;
        this.scene.style.transform = "none";
      } else {
        const dx = this.tx - parseFloat(this.scene.style.left || "0");
        const dy = this.ty - parseFloat(this.scene.style.top || "0");
        const rel = this.scale / this.committedScale;
        if (Math.abs(rel - 1) < 1e-4) {
          this.scene.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
        } else {
          this.scene.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${rel})`;
        }
      }

      // Keep the term labels at the top of the stage while the scene moves.
      if (this.axis) {
        const sceneTop = this.scene.style.transform === "none" ? Math.round(this.ty) : this.ty;
        this.axis.style.transform = `translateY(${-sceneTop}px)`;
      }

      const atFit = Math.abs(this.scale - this.fitScale) < 0.015;
      const atMin = this.scale <= this.minScale * 1.02;
      const atActual = Math.abs(this.scale - 1) < 0.015;
      const atMax = this.scale >= this.maxScale * 0.99;

      if (lod !== this.lod) {
        this.lod = lod;
        this.stage.dataset.lod = lod;
        if (lod === "full" && this.statusEl) {
          this.statusEl.classList.remove("is-visible");
        }
      } else if (this.stage.dataset.lod !== lod) {
        this.stage.dataset.lod = lod;
      }

      this.stage.classList.toggle("is-zoomed", this.scale > this.fitScale * 1.02);

      if (this.zoomLabel) {
        this.zoomLabel.textContent = `${Math.round(this.scale * 100)}%`;
      }
      if (this.buttons.zoomOut) this.buttons.zoomOut.disabled = atMin;
      if (this.buttons.zoomIn) this.buttons.zoomIn.disabled = atMax;
      if (this.buttons.fit) this.buttons.fit.disabled = atFit;
      if (this.buttons.actual) this.buttons.actual.disabled = atActual;
    }

    resetActual() {
      const { w, h } = this._stageSize();
      if (w <= 0 || h <= 0) return;
      this._updateBounds();
      this.scale = 1.0;

      const contentW = this.naturalWidth;
      const contentH = this.naturalHeight;
      const [fx, fy] = this.focus;

      if (contentW <= w - STAGE_PAD * 2) {
        this.tx = (w - contentW) / 2;
      } else {
        this.tx = w / 2 - contentW * fx;
        if (fx === 0) this.tx = STAGE_PAD;
      }

      if (contentH <= h - STAGE_PAD * 2) {
        this.ty = (h - contentH) / 2;
      } else {
        this.ty = h / 2 - contentH * fy;
        if (fy === 0) this.ty = STAGE_PAD;
      }

      this._render(true);
    }

    fit() {
      const { w, h } = this._stageSize();
      if (w <= 0 || h <= 0) return;
      this._updateBounds();
      this.scale = this.fitScale;
      this.tx = (w - this.naturalWidth * this.scale) / 2;
      this.ty = (h - this.naturalHeight * this.scale) / 2;
      this._render(true);
    }

    handleResize() {
      const wasAtFit = Math.abs(this.scale - this.fitScale) < 0.02;
      this._updateBounds();
      if (wasAtFit) {
        this.fit();
      } else {
        this.scale = clamp(this.scale, this.minScale, this.maxScale);
        this._render(true);
      }
    }

    zoomAt(nextScale, cx, cy, { immediate = true } = {}) {
      let clamped = clamp(nextScale, this.minScale, this.maxScale);
      if (Math.abs(clamped - 1) < 0.03) clamped = 1;
      const ratio = clamped / this.scale;
      this.tx = cx - (cx - this.tx) * ratio;
      this.ty = cy - (cy - this.ty) * ratio;
      this.scale = clamped;
      if (immediate) {
        this._render(true);
      } else {
        this._scheduleRender(true);
      }
    }

    zoomBy(factor) {
      const { w, h } = this._stageSize();
      this.zoomAt(this.scale * factor, w / 2, h / 2, { immediate: true });
    }

    panBy(dx, dy) {
      this.tx += dx;
      this.ty += dy;
      this._render(true);
    }

    _bindEvents() {
      this._gestures = bindPanZoom(this.stage, {
        draggingClass: "is-dragging",
        onDrag: (dx, dy) => {
          this.tx += dx;
          this.ty += dy;
          this._render(false);
        },
        onPinch: ({ factor, dx, dy, clientX, clientY }) => {
          const rect = this.stage.getBoundingClientRect();
          this.tx += dx;
          this.ty += dy;
          this.zoomAt(this.scale * factor, clientX - rect.left, clientY - rect.top, { immediate: false });
        },
        onGestureEnd: ({ wasDragging, wasPinching }) => {
          if (wasDragging) {
            this.suppressNextClick = true;
            setTimeout(() => {
              this.suppressNextClick = false;
            }, 0);
          }
          if (wasDragging || wasPinching) {
            this._render(true);
          }
        },
        wheelRequiresModifier: () => this.wheelRequiresModifier,
        wheelClamp: 180,
        wheelSensitivity: 0.0045,
        onWheelZoom: (factor, clientX, clientY) => {
          const rect = this.stage.getBoundingClientRect();
          this.zoomAt(this.scale * factor, clientX - rect.left, clientY - rect.top, { immediate: false });
        },
        panStep: 64,
        canKey: (e) => !e.target.closest("a"),
        onKeyPan: (dx, dy) => this.panBy(dx, dy),
        onZoomStep: (factor) => this.zoomBy(factor),
        onFit: () => this.fit(),
        onActual: () => this.resetActual(),
        onExpand: this.onExpand,
      });

      this._onDblClick = (e) => {
        if (e.target.closest("a")) return;
        e.preventDefault();
        const rect = this.stage.getBoundingClientRect();
        const cx = e.clientX - rect.left;
        const cy = e.clientY - rect.top;
        const atFit = Math.abs(this.scale - this.fitScale) < 0.04;
        if (!atFit) {
          this.fit();
        } else {
          const target = this.fitScale < 0.95 ? 1.0 : this.fitScale * 1.4;
          this.zoomAt(target, cx, cy, { immediate: true });
        }
      };

      this._onClickCapture = (e) => {
        if (this.suppressNextClick) {
          e.preventDefault();
          e.stopPropagation();
          this.suppressNextClick = false;
          return;
        }
        if (this.lod === "tile") {
          const card = e.target.closest(".fc-card");
          if (card) {
            e.preventDefault();
            e.stopPropagation();
            const rect = this.stage.getBoundingClientRect();
            const cx = e.clientX - rect.left;
            const cy = e.clientY - rect.top;
            this.zoomAt(1.0, cx, cy, { immediate: true });
          }
        }
      };

      this._onPointerOver = (e) => {
        if (!this.statusEl || this.lod === "full") return;
        const card = e.target.closest(".fc-card");
        if (card && card.dataset.summary) {
          this.statusEl.textContent = card.dataset.summary;
          this.statusEl.classList.add("is-visible");
        }
      };

      this._onPointerOut = (e) => {
        if (!this.statusEl) return;
        const card = e.target.closest(".fc-card");
        if (!card) return;
        const next = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest(".fc-card") : null;
        if (next !== card) {
          this.statusEl.classList.remove("is-visible");
        }
      };

      this.stage.addEventListener("dblclick", this._onDblClick);
      this.stage.addEventListener("click", this._onClickCapture, true);
      this.stage.addEventListener("pointerover", this._onPointerOver);
      this.stage.addEventListener("pointerout", this._onPointerOut);

      if (typeof ResizeObserver === "function") {
        this._ro = new ResizeObserver(() => this.handleResize());
        this._ro.observe(this.stage);
      }
    }

    destroy() {
      if (this._rafId !== null) {
        cancelAnimationFrame(this._rafId);
        this._rafId = null;
      }
      this._gestures.destroy();
      this.stage.removeEventListener("dblclick", this._onDblClick);
      this.stage.removeEventListener("click", this._onClickCapture, true);
      this.stage.removeEventListener("pointerover", this._onPointerOver);
      this.stage.removeEventListener("pointerout", this._onPointerOut);
      if (this._ro) {
        this._ro.disconnect();
      }
    }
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
      const next = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest(".fc-legend-group") : null;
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
          legendNode: legendTemplate && legendTemplate.content.firstElementChild,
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
