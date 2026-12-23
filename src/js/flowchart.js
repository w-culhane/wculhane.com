(() => {
  "use strict";

  const STAGE_PAD = 6;
  const ZOOM_STEP = 1.25;
  const DRAG_THRESHOLD = 5;
  const LOD_CODE_MIN = 0.35;
  const LOD_FULL_MIN = 0.80;

  function clamp(val, min, max) {
    return Math.min(max, Math.max(min, val));
  }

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

      this.pointers = new Map();
      this.dragCandidate = null;
      this.dragging = false;
      this.suppressNextClick = false;
      this.pinchStart = null;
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
      this._onWheel = (e) => {
        const shouldZoom = !this.wheelRequiresModifier || e.ctrlKey || e.metaKey;
        if (!shouldZoom) return;
        e.preventDefault();
        const rect = this.stage.getBoundingClientRect();
        const cx = e.clientX - rect.left;
        const cy = e.clientY - rect.top;
        const delta = clamp(-e.deltaY, -180, 180);
        const factor = Math.exp(delta * 0.0045);
        this.zoomAt(this.scale * factor, cx, cy, { immediate: false });
      };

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

      this._onPointerDown = (e) => {
        if (e.button !== 0 && e.pointerType === "mouse") return;
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        if (this.pointers.size === 1) {
          this.dragCandidate = {
            pointerId: e.pointerId,
            x: e.clientX,
            y: e.clientY,
            tx: this.tx,
            ty: this.ty,
          };
          this.dragging = false;
          this.pinchStart = null;
        } else if (this.pointers.size === 2) {
          this.dragCandidate = null;
          this.dragging = false;
          this.stage.classList.remove("is-dragging");
          const pts = Array.from(this.pointers.values());
          const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          const rect = this.stage.getBoundingClientRect();
          this.pinchStart = {
            dist: Math.max(1, dist),
            scale: this.scale,
            tx: this.tx,
            ty: this.ty,
            midX: (pts[0].x + pts[1].x) / 2 - rect.left,
            midY: (pts[0].y + pts[1].y) / 2 - rect.top,
          };
        }
      };

      this._onPointerMove = (e) => {
        if (!this.pointers.has(e.pointerId)) return;
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

        if (this.pointers.size === 2 && this.pinchStart) {
          const pts = Array.from(this.pointers.values());
          const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          const rect = this.stage.getBoundingClientRect();
          const curMidX = (pts[0].x + pts[1].x) / 2 - rect.left;
          const curMidY = (pts[0].y + pts[1].y) / 2 - rect.top;
          const nextScale = clamp(
            this.pinchStart.scale * (dist / this.pinchStart.dist),
            this.minScale,
            this.maxScale
          );
          const ratio = nextScale / this.pinchStart.scale;
          this.scale = nextScale;
          this.tx = curMidX - (this.pinchStart.midX - this.pinchStart.tx) * ratio;
          this.ty = curMidY - (this.pinchStart.midY - this.pinchStart.ty) * ratio;
          this._scheduleRender(true);
          return;
        }

        if (this.pointers.size === 1 && this.dragCandidate) {
          const dx = e.clientX - this.dragCandidate.x;
          const dy = e.clientY - this.dragCandidate.y;
          if (!this.dragging) {
            if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
            this.dragging = true;
            this.stage.setPointerCapture(e.pointerId);
            this.stage.classList.add("is-dragging");
          }
          this.tx = this.dragCandidate.tx + dx;
          this.ty = this.dragCandidate.ty + dy;
          this._render(false);
        }
      };

      this._onPointerUp = (e) => {
        const wasDragging = this.dragging;
        const wasPinching = Boolean(this.pinchStart);
        if (wasDragging) {
          this.suppressNextClick = true;
          setTimeout(() => {
            this.suppressNextClick = false;
          }, 0);
        }
        this.pointers.delete(e.pointerId);
        if (this.pointers.size < 2) {
          this.pinchStart = null;
        }
        if (this.pointers.size === 0) {
          this.dragCandidate = null;
          this.dragging = false;
          this.stage.classList.remove("is-dragging");
        } else if (this.pointers.size === 1) {
          const [id, pt] = Array.from(this.pointers.entries())[0];
          this.dragCandidate = {
            pointerId: id,
            x: pt.x,
            y: pt.y,
            tx: this.tx,
            ty: this.ty,
          };
          this.dragging = false;
        }
        if (wasPinching || wasDragging) {
          this._render(true);
        }
      };

      this._onKeyDown = (e) => {
        if (e.target.closest("a") || e.ctrlKey || e.metaKey || e.altKey) return;
        const panStep = 64;
        if (e.key === "+" || e.key === "=") {
          e.preventDefault();
          this.zoomBy(ZOOM_STEP);
        } else if (e.key === "-" || e.key === "_") {
          e.preventDefault();
          this.zoomBy(1 / ZOOM_STEP);
        } else if (e.key === "1") {
          e.preventDefault();
          this.resetActual();
        } else if (e.key === "0") {
          e.preventDefault();
          this.fit();
        } else if (e.key === "ArrowLeft") {
          e.preventDefault();
          this.panBy(panStep, 0);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          this.panBy(-panStep, 0);
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          this.panBy(0, panStep);
        } else if (e.key === "ArrowDown") {
          e.preventDefault();
          this.panBy(0, -panStep);
        } else if ((e.key === "f" || e.key === "Enter") && this.onExpand) {
          e.preventDefault();
          this.onExpand();
        }
      };

      this.stage.addEventListener("wheel", this._onWheel, { passive: false });
      this.stage.addEventListener("dblclick", this._onDblClick);
      this.stage.addEventListener("click", this._onClickCapture, true);
      this.stage.addEventListener("pointerover", this._onPointerOver);
      this.stage.addEventListener("pointerout", this._onPointerOut);
      this.stage.addEventListener("pointerdown", this._onPointerDown);
      this.stage.addEventListener("pointermove", this._onPointerMove);
      this.stage.addEventListener("pointerup", this._onPointerUp);
      this.stage.addEventListener("pointercancel", this._onPointerUp);
      this.stage.addEventListener("keydown", this._onKeyDown);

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
      this.stage.removeEventListener("wheel", this._onWheel);
      this.stage.removeEventListener("dblclick", this._onDblClick);
      this.stage.removeEventListener("click", this._onClickCapture, true);
      this.stage.removeEventListener("pointerover", this._onPointerOver);
      this.stage.removeEventListener("pointerout", this._onPointerOut);
      this.stage.removeEventListener("pointerdown", this._onPointerDown);
      this.stage.removeEventListener("pointermove", this._onPointerMove);
      this.stage.removeEventListener("pointerup", this._onPointerUp);
      this.stage.removeEventListener("pointercancel", this._onPointerUp);
      this.stage.removeEventListener("keydown", this._onKeyDown);
      if (this._ro) {
        this._ro.disconnect();
      }
    }
  }

  function createLightbox() {
    const dialog = document.createElement("dialog");
    dialog.className = "flowchart-dialog";
    dialog.setAttribute("aria-label", "Expanded coursework flowchart");
    dialog.innerHTML = `
      <div class="flowchart-dialog-bar">
        <span class="flowchart-dialog-title"></span>
        <span class="flowchart-dialog-actions">
          <span class="flowchart-controls">
            <button type="button" class="flowchart-btn" data-action="zoom-out" aria-label="Zoom out">&minus;</button>
            <span class="flowchart-zoom" aria-live="polite">100%</span>
            <button type="button" class="flowchart-btn" data-action="zoom-in" aria-label="Zoom in">+</button>
            <button type="button" class="flowchart-btn" data-action="actual">1:1</button>
            <button type="button" class="flowchart-btn" data-action="fit">fit</button>
          </span>
          <span class="flowchart-links">
            <a data-link="svg">SVG</a> &middot; <a data-link="pdf">PDF</a> &middot; <a data-link="source">SRC</a>
          </span>
          <button type="button" class="flowchart-btn" data-action="close">close</button>
        </span>
      </div>
      <div class="flowchart-dialog-stage" tabindex="0"></div>
      <div class="flowchart-dialog-legend"></div>
    `;
    document.body.appendChild(dialog);

    const titleEl = dialog.querySelector(".flowchart-dialog-title");
    const zoomLabel = dialog.querySelector(".flowchart-zoom");
    const svgLink = dialog.querySelector('[data-link="svg"]');
    const pdfLink = dialog.querySelector('[data-link="pdf"]');
    const sourceLink = dialog.querySelector('[data-link="source"]');
    const stage = dialog.querySelector(".flowchart-dialog-stage");
    const legendSlot = dialog.querySelector(".flowchart-dialog-legend");

    let activeViewer = null;
    let activeScene = null;
    let pinnedGroup = null;
    let pointerDownOnBackdrop = false;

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

    function close() {
      if (dialog.open) {
        dialog.close();
      }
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

    dialog.addEventListener("pointerdown", (e) => {
      pointerDownOnBackdrop = e.target === dialog;
    });

    dialog.addEventListener("click", (e) => {
      if (pointerDownOnBackdrop && e.target === dialog) {
        close();
      }
      pointerDownOnBackdrop = false;
    });

    dialog.addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-action]");
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === "close") close();
      else if (action === "zoom-in" && activeViewer) activeViewer.zoomBy(ZOOM_STEP);
      else if (action === "zoom-out" && activeViewer) activeViewer.zoomBy(1 / ZOOM_STEP);
      else if (action === "actual" && activeViewer) activeViewer.resetActual();
      else if (action === "fit" && activeViewer) activeViewer.fit();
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
          buttons: {
            zoomIn: dialog.querySelector('[data-action="zoom-in"]'),
            zoomOut: dialog.querySelector('[data-action="zoom-out"]'),
            actual: dialog.querySelector('[data-action="actual"]'),
            fit: dialog.querySelector('[data-action="fit"]'),
          },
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
})();
