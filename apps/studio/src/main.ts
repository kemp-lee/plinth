import "./styles.css";
import {
  assertStageRegistry,
  createStage,
  type CameraPresetId,
  type DemoPresetMode,
  type FitMode,
  type FocusedFrameInfo,
  type PaperStockId,
  type StageController,
  type StageRegistry,
  type StageStats,
  type ToneStyle,
} from "@plinth/stage-runtime";

declare global {
  interface Window {
    __plinthStudio?: {
      getStats: () => StageStats | null;
      getStage: () => StageController | null;
      switchStage: (stageId: string) => Promise<void>;
      setDemoMode: (mode: DemoPresetMode) => void;
    };
  }
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function isImageFile(file: File): boolean {
  return /^image\/(png|jpe?g|webp|avif)$/i.test(file.type) || /\.(png|jpe?g|webp|avif)$/i.test(file.name);
}

function stageAssetUrl(relPath: string): string {
  const base = import.meta.env.BASE_URL.endsWith("/")
    ? import.meta.env.BASE_URL
    : `${import.meta.env.BASE_URL}/`;
  return `${base}stages/${relPath.replace(/^\/+/, "")}`;
}

async function bootStudio(): Promise<void> {
  const app = document.querySelector<HTMLDivElement>("#app");
  if (!app) return;

  const regRes = await fetch(stageAssetUrl("registry.json"));
  if (!regRes.ok) throw new Error(`Failed to load stages/registry.json (${regRes.status})`);
  const registry: StageRegistry = assertStageRegistry(await regRes.json());
  const readyStages = registry.stages.filter((s) => s.status === "ready");
  if (readyStages.length === 0) {
    app.textContent = "No baked stages found in stages/registry.json.";
    return;
  }

  // Root layout
  app.innerHTML = `
    <div class="stage-viewport" id="stage-viewport"></div>
    <div class="stage-loader" id="stage-loader" data-visible="true">
      <div class="stage-loader__pill" id="stage-loader-text">Loading Cycles stage…</div>
    </div>

    <header class="topbar">
      <div class="brand-pill">
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <rect x="2" y="11" width="12" height="3" fill="currentColor" />
          <rect x="3.5" y="7" width="9" height="3" fill="currentColor" opacity="0.78" />
          <rect x="5.5" y="2.5" width="5" height="3.5" fill="currentColor" opacity="0.52" />
        </svg>
        <span class="brand-pill__name">plinth</span>
        <span class="brand-pill__badge">MIT</span>
      </div>

      <nav class="stage-switcher" id="stage-switcher" aria-label="Mockup Stage Series"></nav>

      <div class="topbar-actions">
        <button type="button" class="btn" id="btn-inspector" aria-expanded="true">Controls</button>
        <button type="button" class="btn" id="btn-embed">Embed</button>
        <button type="button" class="btn btn--primary" id="btn-export-toggle" aria-expanded="false">Export</button>
        <div class="export-menu" id="export-menu" data-open="false" role="menu">
          <button type="button" class="export-menu__item" data-export="png-16-9">
            <span>Export 4K Still</span>
            <span class="export-menu__meta">16:9 PNG</span>
          </button>
          <button type="button" class="export-menu__item" data-export="png-4-5">
            <span>Export 4K Portrait</span>
            <span class="export-menu__meta">4:5 PNG</span>
          </button>
          <button type="button" class="export-menu__item" data-export="webm-16-9">
            <span>Record 60fps Demo</span>
            <span class="export-menu__meta">16:9 WebM</span>
          </button>
          <button type="button" class="export-menu__item" data-export="webm-4-5">
            <span>Record 60fps Portrait</span>
            <span class="export-menu__meta">4:5 WebM</span>
          </button>
        </div>
      </div>
    </header>

    <aside class="inspector" id="inspector" data-open="true" aria-label="Stage Controls">
      <div class="inspector__scroll" id="inspector-scroll"></div>
    </aside>

    <div class="bottombar" id="bottombar">
      <div class="framing-pills" id="framing-pills" role="group" aria-label="Camera Framing">
        <button type="button" class="framing-btn" data-preset="wide" aria-pressed="false">Wide</button>
        <button type="button" class="framing-btn" data-preset="hero" aria-pressed="true">Hero</button>
        <button type="button" class="framing-btn" data-preset="detail" aria-pressed="false">Detail</button>
      </div>
      <span class="bottombar__sep" aria-hidden="true"></span>
      <span class="bottombar__hint" id="interaction-hint">Drag sheet to flex · R to reset</span>
      <span class="bottombar__sep" aria-hidden="true"></span>
      <span class="status-chip" id="status-chip" data-awake="false">
        <span class="status-chip__dot" aria-hidden="true"></span>
        <span id="status-label">Idle · 0%</span>
      </span>
    </div>

    <div class="drop-overlay" id="drop-overlay" data-active="false">
      <div class="drop-overlay__card">
        <div class="drop-overlay__title">Drop artwork onto stage</div>
        <div class="drop-overlay__sub" id="drop-overlay-sub">PNG, JPG, or WebP — batch upload supported</div>
      </div>
    </div>

    <div class="rec-badge" id="rec-badge" data-active="false" role="status">
      <span id="rec-text">REC 0.0s / 5.5s</span>
      <div class="rec-badge__bar"><div class="rec-badge__fill" id="rec-fill"></div></div>
    </div>

    <div class="toast" id="toast" data-visible="false" role="status"></div>
    <div class="sr-only" id="aria-live" aria-live="polite"></div>

    <div class="frame-reader" id="frame-reader" data-open="false" role="dialog" aria-modal="true" aria-labelledby="frame-reader-title" aria-hidden="true">
      <div class="frame-reader__backdrop" id="frame-reader-backdrop"></div>
      <div class="frame-reader__stage">
        <button type="button" class="frame-reader__nav frame-reader__nav--prev" id="frame-reader-prev" aria-label="Previous frame">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <figure class="frame-reader__artwork">
          <div class="frame-reader__frame">
            <img class="frame-reader__img" id="frame-reader-img" alt="" draggable="false" />
          </div>
          <figcaption class="frame-reader__bar">
            <div class="frame-reader__meta">
              <span class="frame-reader__title" id="frame-reader-title">Left Frame</span>
              <span class="frame-reader__counter" id="frame-reader-counter">1 / 3</span>
            </div>
            <div class="frame-reader__actions">
              <button type="button" class="btn btn--sm btn--ghost" id="frame-reader-edition">Next Edition</button>
              <button type="button" class="btn btn--sm btn--ghost" id="frame-reader-replace">Replace Artwork</button>
              <button type="button" class="btn btn--sm btn--primary" id="frame-reader-close" aria-label="Close frame view">Close</button>
            </div>
          </figcaption>
        </figure>
        <button type="button" class="frame-reader__nav frame-reader__nav--next" id="frame-reader-next" aria-label="Next frame">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
        </button>
      </div>
    </div>

    <dialog class="embed-modal" id="embed-modal">
      <div class="embed-modal__body">
        <div class="embed-modal__head">
          <h2 class="embed-modal__title">Embed Stage Snippet</h2>
          <button type="button" class="btn btn--sm btn--ghost" id="embed-close">Close</button>
        </div>
        <pre class="embed-modal__code" id="embed-code"></pre>
        <div class="embed-modal__foot">
          <button type="button" class="btn btn--sm btn--primary" id="embed-copy">Copy Snippet</button>
        </div>
      </div>
    </dialog>
  `;

  const viewport = document.getElementById("stage-viewport") as HTMLDivElement;
  const loader = document.getElementById("stage-loader") as HTMLDivElement;
  const loaderText = document.getElementById("stage-loader-text") as HTMLDivElement;
  const switcher = document.getElementById("stage-switcher") as HTMLElement;
  const inspector = document.getElementById("inspector") as HTMLElement;
  const inspectorScroll = document.getElementById("inspector-scroll") as HTMLDivElement;
  const btnInspector = document.getElementById("btn-inspector") as HTMLButtonElement;
  const btnEmbed = document.getElementById("btn-embed") as HTMLButtonElement;
  const btnExportToggle = document.getElementById("btn-export-toggle") as HTMLButtonElement;
  const exportMenu = document.getElementById("export-menu") as HTMLDivElement;
  const framingPills = document.getElementById("framing-pills") as HTMLDivElement;
  const interactionHint = document.getElementById("interaction-hint") as HTMLSpanElement;
  const statusChip = document.getElementById("status-chip") as HTMLSpanElement;
  const statusLabel = document.getElementById("status-label") as HTMLSpanElement;
  const dropOverlay = document.getElementById("drop-overlay") as HTMLDivElement;
  const dropOverlaySub = document.getElementById("drop-overlay-sub") as HTMLDivElement;
  const recBadge = document.getElementById("rec-badge") as HTMLDivElement;
  const recText = document.getElementById("rec-text") as HTMLSpanElement;
  const recFill = document.getElementById("rec-fill") as HTMLDivElement;
  const toast = document.getElementById("toast") as HTMLDivElement;
  const ariaLive = document.getElementById("aria-live") as HTMLDivElement;
  const embedModal = document.getElementById("embed-modal") as HTMLDialogElement;
  const embedCode = document.getElementById("embed-code") as HTMLPreElement;
  const embedClose = document.getElementById("embed-close") as HTMLButtonElement;
  const embedCopy = document.getElementById("embed-copy") as HTMLButtonElement;
  const frameReader = document.getElementById("frame-reader") as HTMLDivElement;
  const frameReaderBackdrop = document.getElementById("frame-reader-backdrop") as HTMLDivElement;
  const frameReaderImg = document.getElementById("frame-reader-img") as HTMLImageElement;
  const frameReaderTitle = document.getElementById("frame-reader-title") as HTMLSpanElement;
  const frameReaderCounter = document.getElementById("frame-reader-counter") as HTMLSpanElement;
  const frameReaderPrev = document.getElementById("frame-reader-prev") as HTMLButtonElement;
  const frameReaderNext = document.getElementById("frame-reader-next") as HTMLButtonElement;
  const frameReaderEdition = document.getElementById("frame-reader-edition") as HTMLButtonElement;
  const frameReaderReplace = document.getElementById("frame-reader-replace") as HTMLButtonElement;
  const frameReaderClose = document.getElementById("frame-reader-close") as HTMLButtonElement;

  // Collapse inspector automatically on narrow screens
  let inspectorOpen = window.innerWidth > 900;
  const syncInspector = () => {
    inspector.dataset.open = String(inspectorOpen);
    btnInspector.setAttribute("aria-expanded", String(inspectorOpen));
  };
  syncInspector();

  let toastTimer = 0;
  const showToast = (msg: string) => {
    toast.textContent = msg;
    toast.dataset.visible = "true";
    ariaLive.textContent = msg;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toast.dataset.visible = "false";
    }, 2600);
  };

  let activeStage: StageController | null = null;
  let activeStageId = readyStages[0]!.id;
  let activeFace: "front" | "back" = "front";
  let activeFit: FitMode = "cover";
  let activeMargin = 0.08;
  let activeDemoMode: DemoPresetMode = "default";
  let activeGsm = 160;
  let activeStock: PaperStockId = "natural";
  let activeTone: ToneStyle = "agx";
  let activeBreeze = false;
  let activeUnfolded = false;
  let focusedFrame: FocusedFrameInfo | null = null;
  let unfoldBtnEl: HTMLButtonElement | null = null;
  let activeGlare = 0.38;
  let activePreset: CameraPresetId = "hero";
  let activeExportAspect: "16:9" | "4:5" = "16:9";
  let loadEpoch = 0;

  // Populate Stage Switcher
  const renderStageTabs = () => {
    switcher.replaceChildren();
    for (const entry of registry.stages) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "stage-tab";
      btn.disabled = entry.status !== "ready";
      btn.setAttribute("aria-pressed", String(entry.id === activeStageId));
      const idx = String(entry.seriesIndex).padStart(2, "0");
      btn.innerHTML = `<span class="stage-tab__idx">${idx}</span><span>${entry.title}</span>${
        entry.status === "planned" ? '<span class="stage-tab__soon">Soon</span>' : ""
      }`;
      if (entry.status === "ready") {
        btn.addEventListener("click", () => {
          if (entry.id !== activeStageId) void mountStage(entry.id);
        });
      }
      switcher.append(btn);
    }
  };

  const syncFramingButtons = () => {
    framingPills.querySelectorAll<HTMLButtonElement>(".framing-btn").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.preset === activePreset));
    });
  };

  const syncUnfoldButton = () => {
    if (!unfoldBtnEl) return;
    unfoldBtnEl.setAttribute("aria-pressed", String(activeUnfolded));
    unfoldBtnEl.textContent = activeUnfolded ? "Fold Back" : "Unfold Sheet";
    unfoldBtnEl.classList.toggle("btn--primary", activeUnfolded);
    unfoldBtnEl.classList.toggle("btn--ghost", !activeUnfolded);
  };

  const syncFrameReader = (frame: FocusedFrameInfo | null) => {
    const wasOpen = focusedFrame !== null;
    focusedFrame = frame;
    if (!frame) {
      frameReader.dataset.open = "false";
      frameReader.setAttribute("aria-hidden", "true");
      return;
    }
    frameReaderImg.src = frame.highResUrl;
    frameReaderImg.alt = frame.label;
    frameReaderTitle.textContent = frame.label;
    frameReaderCounter.textContent = `${frame.index + 1} / ${frame.totalFrames}`;
    frameReaderEdition.style.display = frame.hasCustomImage ? "none" : "";
    frameReader.dataset.open = "true";
    frameReader.setAttribute("aria-hidden", "false");
    if (!wasOpen) {
      frameReaderClose.focus();
    }
  };

  const renderSlotGrid = (container: HTMLElement) => {
    if (!activeStage) return;
    const allSlots = activeStage.getSlotSummaries();
    const hasFrontBack = activeStage.manifest.capabilities.frontBackArtwork;
    const visibleSlots = hasFrontBack
      ? allSlots.filter((s) => s.face === activeFace)
      : allSlots;
    const isPortrait = (visibleSlots[0]?.aspectRatio ?? 1) < 0.9;

    container.className = visibleSlots.length <= 3 ? "slot-grid" : "slot-grid slot-grid--2";
    container.replaceChildren();

    for (const slot of visibleSlots) {
      const card = document.createElement("div");
      card.className = "slot-card";
      card.dataset.slotId = slot.id;
      card.title = `Drop or click to replace ${slot.label}`;

      const img = document.createElement("img");
      img.className = `slot-card__thumb${isPortrait ? " slot-card__thumb--portrait" : ""}`;
      img.src = slot.previewUrl;
      img.alt = slot.label;
      img.draggable = false;

      const label = document.createElement("span");
      label.className = "slot-card__label";
      label.textContent = slot.label.replace(/^Front |^Back /, "");

      card.append(img, label);

      if (slot.hasCustomImage) {
        const clearBtn = document.createElement("button");
        clearBtn.type = "button";
        clearBtn.className = "slot-card__clear";
        clearBtn.setAttribute("aria-label", `Reset ${slot.label}`);
        clearBtn.textContent = "×";
        clearBtn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          activeStage?.clearArtwork(slot.id);
          showToast(`Reset ${slot.label}`);
        });
        card.append(clearBtn);
      }

      card.addEventListener("click", () => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "image/png,image/jpeg,image/webp,image/avif";
        input.onchange = async () => {
          const file = input.files?.[0];
          if (!file || !activeStage) return;
          await activeStage.setArtwork(slot.id, file, { fit: activeFit, margin: activeMargin });
          showToast(`Updated ${slot.label}`);
        };
        input.click();
      });

      card.addEventListener("dragover", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        card.dataset.dragover = "true";
      });
      card.addEventListener("dragleave", () => {
        card.dataset.dragover = "false";
      });
      card.addEventListener("drop", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        card.dataset.dragover = "false";
        dropOverlay.dataset.active = "false";
        const file = Array.from(ev.dataTransfer?.files ?? []).find(isImageFile);
        if (!file || !activeStage) return;
        await activeStage.setArtwork(slot.id, file, { fit: activeFit, margin: activeMargin });
        showToast(`Applied ${file.name} to ${slot.label}`);
      });

      container.append(card);
    }
  };

  let slotGridEl: HTMLDivElement | null = null;

  const renderInspector = () => {
    if (!activeStage) return;
    const m = activeStage.manifest;
    const cap = m.capabilities;
    inspectorScroll.replaceChildren();

    // 1. Artwork section
    const artSec = document.createElement("section");
    artSec.className = "inspector__section";
    artSec.innerHTML = `<div class="section-head"><span class="section-title">Artwork</span></div>`;

    if (cap.frontBackArtwork) {
      const faceSeg = document.createElement("div");
      faceSeg.className = "seg-control";
      for (const face of ["front", "back"] as const) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "seg-btn";
        b.textContent = face === "front" ? "Front (1–6)" : "Back (1–6)";
        b.setAttribute("aria-pressed", String(activeFace === face));
        b.addEventListener("click", () => {
          activeFace = face;
          faceSeg.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((el, idx) => {
            el.setAttribute("aria-pressed", String((idx === 0 ? "front" : "back") === activeFace));
          });
          if (slotGridEl) renderSlotGrid(slotGridEl);
        });
        faceSeg.append(b);
      }
      artSec.append(faceSeg);
    }

    const uploadRow = document.createElement("div");
    uploadRow.className = "row-actions";

    const batchBtn = document.createElement("button");
    batchBtn.type = "button";
    batchBtn.className = "btn btn--sm btn--ghost";
    batchBtn.textContent = "Batch Upload";
    batchBtn.addEventListener("click", () => {
      const input = document.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.accept = "image/png,image/jpeg,image/webp,image/avif";
      input.onchange = async () => {
        const files = Array.from(input.files ?? []).filter(isImageFile);
        if (files.length === 0 || !activeStage) return;
        await applyBatchFiles(files);
      };
      input.click();
    });
    uploadRow.append(batchBtn);

    if (cap.stripSplit) {
      const stripBtn = document.createElement("button");
      stripBtn.type = "button";
      stripBtn.className = "btn btn--sm btn--ghost";
      stripBtn.textContent = "Full Strip";
      stripBtn.title = "Slice one tall vertical image across all 6 panels";
      stripBtn.addEventListener("click", () => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "image/png,image/jpeg,image/webp,image/avif";
        input.onchange = async () => {
          const file = input.files?.[0];
          if (!file || !activeStage) return;
          await activeStage.applyStripArtwork(activeFace, file, {
            fit: activeFit,
            margin: activeMargin,
          });
          showToast(`Sliced strip onto ${activeFace} panels`);
        };
        input.click();
      });
      uploadRow.append(stripBtn);
    }
    artSec.append(uploadRow);

    slotGridEl = document.createElement("div");
    renderSlotGrid(slotGridEl);
    artSec.append(slotGridEl);

    // Fit mode segmented control
    const fitField = document.createElement("div");
    fitField.className = "field";
    fitField.innerHTML = `<div class="field__row"><span>Image Fit</span></div>`;
    const fitSeg = document.createElement("div");
    fitSeg.className = "seg-control";
    const marginField = document.createElement("div");
    marginField.className = "field";

    const updateMarginVisibility = () => {
      marginField.style.display = activeFit === "paper-margin" ? "flex" : "none";
    };

    for (const [fitVal, label] of [
      ["cover", "Cover"],
      ["contain", "Contain"],
      ["paper-margin", "Margin"],
    ] as const) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "seg-btn";
      b.textContent = label;
      b.setAttribute("aria-pressed", String(activeFit === fitVal));
      b.addEventListener("click", () => {
        activeFit = fitVal;
        fitSeg.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((el) => {
          el.setAttribute("aria-pressed", String(el === b));
        });
        updateMarginVisibility();
        activeStage?.setAllFit({ fit: activeFit, margin: activeMargin });
      });
      fitSeg.append(b);
    }
    fitField.append(fitSeg);
    artSec.append(fitField);

    const marginLabelVal = document.createElement("span");
    marginLabelVal.className = "field__value";
    marginLabelVal.textContent = `${Math.round(activeMargin * 100)}%`;
    const marginRow = document.createElement("div");
    marginRow.className = "field__row";
    marginRow.innerHTML = `<span>Paper Margin</span>`;
    marginRow.append(marginLabelVal);
    const marginSlider = document.createElement("input");
    marginSlider.type = "range";
    marginSlider.className = "slider";
    marginSlider.min = "0";
    marginSlider.max = "24";
    marginSlider.step = "1";
    marginSlider.value = String(Math.round(activeMargin * 100));
    marginSlider.addEventListener("input", () => {
      activeMargin = Number(marginSlider.value) / 100;
      marginLabelVal.textContent = `${marginSlider.value}%`;
      activeStage?.setAllFit({ fit: activeFit, margin: activeMargin });
    });
    marginField.append(marginRow, marginSlider);
    updateMarginVisibility();
    artSec.append(marginField);

    // Demo test-sheet preset selector
    const demoField = document.createElement("div");
    demoField.className = "field";
    demoField.innerHTML = `<div class="field__row"><label for="demo-select">CC0 Test Sheet</label></div>`;
    const demoSel = document.createElement("select");
    demoSel.id = "demo-select";
    demoSel.className = "select";
    const demoOptions: Array<[DemoPresetMode, string]> = [
      ["default", "Editorial Default"],
      ["swiss-grid", "Swiss Typographic Grid"],
      ["color-chart", "Archival Color Chart"],
      ["geo-poster", "Geometric Poster"],
      ["orientation-check", "UV / Orientation Check"],
    ];
    for (const [val, text] of demoOptions) {
      const opt = document.createElement("option");
      opt.value = val;
      opt.textContent = text;
      opt.selected = val === activeDemoMode;
      demoSel.append(opt);
    }
    demoSel.addEventListener("change", () => {
      activeDemoMode = demoSel.value as DemoPresetMode;
      activeStage?.setDemoMode(activeDemoMode);
    });
    demoField.append(demoSel);
    artSec.append(demoField);

    inspectorScroll.append(artSec);

    // 2. Material & Motion section
    const matSec = document.createElement("section");
    matSec.className = "inspector__section";
    matSec.innerHTML = `<div class="section-head"><span class="section-title">Material &amp; Motion</span></div>`;

    if (cap.paperWeight) {
      const gsmField = document.createElement("div");
      gsmField.className = "field";
      const gsmVal = document.createElement("span");
      gsmVal.className = "field__value";
      gsmVal.textContent = `${activeGsm} gsm`;
      const gsmRow = document.createElement("div");
      gsmRow.className = "field__row";
      gsmRow.innerHTML = `<span>Paper Weight</span>`;
      gsmRow.append(gsmVal);
      const gsmSlider = document.createElement("input");
      gsmSlider.type = "range";
      gsmSlider.className = "slider";
      gsmSlider.min = String(m.paper.minGsm);
      gsmSlider.max = String(m.paper.maxGsm);
      gsmSlider.step = "10";
      gsmSlider.value = String(activeGsm);
      gsmSlider.addEventListener("input", () => {
        activeGsm = Number(gsmSlider.value);
        gsmVal.textContent = `${activeGsm} gsm`;
        activeStage?.setPaperWeight(activeGsm);
      });
      gsmField.append(gsmRow, gsmSlider);
      matSec.append(gsmField);

      // Stock tint swatches
      const stockField = document.createElement("div");
      stockField.className = "field";
      stockField.innerHTML = `<div class="field__row"><span>Paper Stock</span></div>`;
      const swWrap = document.createElement("div");
      swWrap.className = "swatches";
      for (const [id, title, bg] of [
        ["natural", "Natural White", "#F5F4EE"],
        ["warm", "Warm Cotton", "#F5ECD7"],
        ["cool", "Cool Uncoated", "#EDF2F7"],
      ] as const) {
        const sw = document.createElement("button");
        sw.type = "button";
        sw.className = "swatch";
        sw.title = title;
        sw.setAttribute("aria-label", title);
        sw.setAttribute("aria-pressed", String(activeStock === id));
        sw.style.background = bg;
        sw.addEventListener("click", () => {
          activeStock = id;
          swWrap.querySelectorAll<HTMLButtonElement>(".swatch").forEach((el) => {
            el.setAttribute("aria-pressed", String(el === sw));
          });
          activeStage?.setPaperStock(id);
        });
        swWrap.append(sw);
      }
      stockField.append(swWrap);
      matSec.append(stockField);
    }

    if (cap.glassGlare && m.glazing) {
      const glField = document.createElement("div");
      glField.className = "field";
      const glVal = document.createElement("span");
      glVal.className = "field__value";
      glVal.textContent = `${Math.round(activeGlare * 100)}%`;
      const glRow = document.createElement("div");
      glRow.className = "field__row";
      glRow.innerHTML = `<span>Glass Glare</span>`;
      glRow.append(glVal);
      const glSlider = document.createElement("input");
      glSlider.type = "range";
      glSlider.className = "slider";
      glSlider.min = "0";
      glSlider.max = String(Math.round(m.glazing.maxIntensity * 100));
      glSlider.step = "1";
      glSlider.value = String(Math.round(activeGlare * 100));
      glSlider.addEventListener("input", () => {
        activeGlare = Number(glSlider.value) / 100;
        glVal.textContent = `${glSlider.value}%`;
        activeStage?.setGlassGlare(activeGlare);
      });
      glField.append(glRow, glSlider);
      matSec.append(glField);
    }

    // Tone response toggle (AgX vs Vivid)
    const toneField = document.createElement("div");
    toneField.className = "field";
    toneField.innerHTML = `<div class="field__row"><span>Tone Curve</span></div>`;
    const toneSeg = document.createElement("div");
    toneSeg.className = "seg-control";
    for (const [val, label] of [
      ["agx", "AgX Gallery"],
      ["vivid", "Vivid Ink"],
    ] as const) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "seg-btn";
      b.textContent = label;
      b.setAttribute("aria-pressed", String(activeTone === val));
      b.addEventListener("click", () => {
        activeTone = val;
        toneSeg.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((el) => {
          el.setAttribute("aria-pressed", String(el === b));
        });
        activeStage?.setToneStyle(val);
      });
      toneSeg.append(b);
    }
    toneField.append(toneSeg);
    matSec.append(toneField);

    if (cap.breeze) {
      const breezeRow = document.createElement("div");
      breezeRow.className = "toggle-row";
      breezeRow.innerHTML = `<span>Micro-Breeze</span>`;
      const sw = document.createElement("button");
      sw.type = "button";
      sw.className = "switch";
      sw.setAttribute("role", "switch");
      sw.setAttribute("aria-label", "Toggle Micro-Breeze");
      sw.setAttribute("aria-checked", String(activeBreeze));
      sw.addEventListener("click", () => {
        activeBreeze = !activeBreeze;
        sw.setAttribute("aria-checked", String(activeBreeze));
        activeStage?.setBreeze(activeBreeze);
      });
      breezeRow.append(sw);
      matSec.append(breezeRow);
    }

    const motionBtns = document.createElement("div");
    motionBtns.className = "row-actions";
    unfoldBtnEl = null;
    if (cap.pointerDrag) {
      const unfoldBtn = document.createElement("button");
      unfoldBtn.type = "button";
      unfoldBtn.id = "btn-unfold";
      unfoldBtn.className = "btn btn--sm btn--ghost";
      unfoldBtn.title = "Smoothly lift and unfold the lower stacked panels (U)";
      unfoldBtn.addEventListener("click", () => {
        if (!activeStage) return;
        activeStage.setUnfolded(!activeStage.isUnfolded());
      });
      unfoldBtnEl = unfoldBtn;
      syncUnfoldButton();
      motionBtns.append(unfoldBtn);

      const waveBtn = document.createElement("button");
      waveBtn.type = "button";
      waveBtn.className = "btn btn--sm btn--ghost";
      waveBtn.textContent = "Pulse Wave";
      waveBtn.addEventListener("click", () => activeStage?.pulseWave());
      motionBtns.append(waveBtn);
    }
    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "btn btn--sm btn--ghost";
    resetBtn.textContent = cap.pointerParallax ? "Center View" : "Reset Pose";
    resetBtn.addEventListener("click", () => {
      activeStage?.resetScene();
      activePreset = activeStage?.manifest.camera.defaultPreset ?? "hero";
      syncFramingButtons();
    });
    motionBtns.append(resetBtn);
    matSec.append(motionBtns);

    inspectorScroll.append(matSec);

    // 3. Export for X section
    const expSec = document.createElement("section");
    expSec.className = "inspector__section";
    expSec.innerHTML = `<div class="section-head"><span class="section-title">Export for X</span></div>`;

    const aspectSeg = document.createElement("div");
    aspectSeg.className = "seg-control";
    for (const asp of ["16:9", "4:5"] as const) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "seg-btn";
      b.textContent = asp === "16:9" ? "16:9 Wide" : "4:5 Portrait";
      b.setAttribute("aria-pressed", String(activeExportAspect === asp));
      b.addEventListener("click", () => {
        activeExportAspect = asp;
        aspectSeg.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((el) => {
          el.setAttribute("aria-pressed", String(el === b));
        });
      });
      aspectSeg.append(b);
    }
    expSec.append(aspectSeg);

    const expBtns = document.createElement("div");
    expBtns.className = "row-actions";
    const pngBtn = document.createElement("button");
    pngBtn.type = "button";
    pngBtn.className = "btn btn--sm btn--primary";
    pngBtn.textContent = "4K PNG";
    pngBtn.addEventListener("click", () => void runStillExport(activeExportAspect));

    const webmBtn = document.createElement("button");
    webmBtn.type = "button";
    webmBtn.className = "btn btn--sm btn--ghost";
    webmBtn.textContent = "60fps WebM";
    webmBtn.addEventListener("click", () => void runVideoExport(activeExportAspect));

    expBtns.append(pngBtn, webmBtn);
    expSec.append(expBtns);
    inspectorScroll.append(expSec);
  };

  const applyBatchFiles = async (files: File[]) => {
    if (!activeStage) return;
    const allSlots = activeStage.getSlotSummaries();
    const targetSlots = activeStage.manifest.capabilities.frontBackArtwork
      ? allSlots.filter((s) => s.face === activeFace)
      : allSlots;
    const count = Math.min(files.length, targetSlots.length);
    const entries = [];
    for (let i = 0; i < count; i++) {
      entries.push({
        slotId: targetSlots[i]!.id,
        source: files[i]!,
        opts: { fit: activeFit, margin: activeMargin },
      });
    }
    await activeStage.setBatchArtwork(entries);
    showToast(`Applied ${count} image${count > 1 ? "s" : ""}`);
  };

  const runStillExport = async (aspect: "16:9" | "4:5") => {
    if (!activeStage) return;
    exportMenu.dataset.open = "false";
    btnExportToggle.setAttribute("aria-expanded", "false");
    try {
      const blob = await activeStage.captureStill({ aspect, mimeType: "image/png" });
      const tag = aspect === "4:5" ? "4x5" : "4k";
      downloadBlob(blob, `plinth-${activeStage.manifest.id}-${tag}.png`);
      showToast(`Saved ${aspect} 4K PNG`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to export PNG");
    }
  };

  const runVideoExport = async (aspect: "16:9" | "4:5") => {
    if (!activeStage) return;
    exportMenu.dataset.open = "false";
    btnExportToggle.setAttribute("aria-expanded", "false");
    recBadge.dataset.active = "true";
    recFill.style.width = "0%";
    try {
      const blob = await activeStage.recordDemo({
        fps: 60,
        bitrateMbps: 16,
        aspect,
        onProgress: (p, elapsed, total) => {
          recText.textContent = `REC ${elapsed.toFixed(1)}s / ${total.toFixed(1)}s`;
          recFill.style.width = `${Math.round(p * 100)}%`;
        },
      });
      const tag = aspect === "4:5" ? "4x5" : "16x9";
      downloadBlob(blob, `plinth-${activeStage.manifest.id}-${tag}-60fps.webm`);
      showToast("Saved 60fps WebM demo");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "WebM recording failed");
    } finally {
      recBadge.dataset.active = "false";
    }
  };

  const buildEmbedSnippet = (): string => {
    const id = activeStage?.manifest.id ?? activeStageId;
    const cap = activeStage?.manifest.capabilities;
    const attrs = [
      `data-plinth-stage="${id}"`,
      `data-plinth-preset="${activePreset}"`,
    ];
    if (cap?.paperWeight) attrs.push(`data-plinth-gsm="${activeGsm}"`);
    if (cap?.breeze && activeBreeze) attrs.push(`data-plinth-breeze="true"`);
    if (cap?.glassGlare) attrs.push(`data-plinth-glare="${activeGlare.toFixed(2)}"`);
    return `<div\n  style="width:100%;aspect-ratio:16/9"\n  ${attrs.join("\n  ")}\n></div>\n<script type="module" src="https://unpkg.com/@plinth/stage-runtime/dist/embed.js"></script>`;
  };

  const updateStatusChip = (stats: StageStats) => {
    const awake = !stats.isSleeping;
    statusChip.dataset.awake = String(awake);
    if (stats.reducedMotion) {
      statusLabel.textContent = "Static · Reduced";
    } else if (awake) {
      statusLabel.textContent = "Live · 60fps";
    } else {
      statusLabel.textContent = "Idle · 0%";
    }
  };

  const mountStage = async (stageId: string) => {
    const entry = registry.stages.find((s) => s.id === stageId);
    if (!entry) return;
    const epoch = ++loadEpoch;
    activeStageId = stageId;
    renderStageTabs();

    loaderText.textContent = `Loading ${entry.title}…`;
    loader.dataset.visible = "true";

    activeStage?.dispose();
    activeStage = null;

    try {
      const controller = await createStage(viewport, stageAssetUrl(entry.manifest), {
        onStats: updateStatusChip,
        onSlotsChange: () => {
          if (slotGridEl) renderSlotGrid(slotGridEl);
          if (focusedFrame && activeStage) {
            syncFrameReader(activeStage.getFocusedFrame());
          }
        },
        onAnnounce: (msg) => {
          ariaLive.textContent = msg;
        },
        onFrameFocus: (frame) => {
          syncFrameReader(frame);
        },
        onUnfoldChange: (unfolded) => {
          activeUnfolded = unfolded;
          syncUnfoldButton();
        },
      });
      if (epoch !== loadEpoch) {
        controller.dispose();
        return;
      }

      activeStage = controller;
      activeFace = "front";
      activePreset = controller.manifest.camera.defaultPreset;
      activeFit = controller.manifest.slots[0]?.defaultFit ?? "cover";
      activeMargin = controller.manifest.slots[0]?.defaultMargin ?? 0.08;
      activeDemoMode = "default";
      activeGsm = controller.manifest.paper.defaultGsm;
      activeStock = "natural";
      activeTone = "agx";
      activeBreeze = false;
      activeUnfolded = false;
      syncFrameReader(null);
      activeGlare = controller.manifest.glazing?.defaultIntensity ?? 0.38;

      interactionHint.textContent = controller.manifest.capabilities.pointerDrag
        ? "Drag any panel to lift & unfold · U to unfold · R to reset"
        : "Click any frame to inspect · Move cursor for gentle glare · R to center";
      dropOverlaySub.textContent = controller.manifest.capabilities.frontBackArtwork
        ? "Drop 1–6 images for active side (PNG / JPG / WebP)"
        : "Drop 1–3 images for Left, Center, Right frames";

      syncFramingButtons();
      renderInspector();
      updateStatusChip(controller.getStats());
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to load stage");
    } finally {
      if (epoch === loadEpoch) {
        loader.dataset.visible = "false";
      }
    }
  };

  // Global UI events
  btnInspector.addEventListener("click", () => {
    inspectorOpen = !inspectorOpen;
    syncInspector();
  });

  btnExportToggle.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const next = exportMenu.dataset.open !== "true";
    exportMenu.dataset.open = String(next);
    btnExportToggle.setAttribute("aria-expanded", String(next));
  });

  document.addEventListener("click", (ev) => {
    if (!exportMenu.contains(ev.target as Node) && ev.target !== btnExportToggle) {
      exportMenu.dataset.open = "false";
      btnExportToggle.setAttribute("aria-expanded", "false");
    }
  });

  exportMenu.querySelectorAll<HTMLButtonElement>("[data-export]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const action = btn.dataset.export;
      if (action === "png-16-9") void runStillExport("16:9");
      else if (action === "png-4-5") void runStillExport("4:5");
      else if (action === "webm-16-9") void runVideoExport("16:9");
      else if (action === "webm-4-5") void runVideoExport("4:5");
    });
  });

  framingPills.querySelectorAll<HTMLButtonElement>(".framing-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const preset = btn.dataset.preset as CameraPresetId;
      activePreset = preset;
      syncFramingButtons();
      activeStage?.setCameraPreset(preset);
    });
  });

  btnEmbed.addEventListener("click", () => {
    embedCode.textContent = buildEmbedSnippet();
    embedModal.showModal();
  });
  embedClose.addEventListener("click", () => embedModal.close());
  embedModal.addEventListener("click", (ev) => {
    if (ev.target === embedModal) embedModal.close();
  });
  embedCopy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(embedCode.textContent ?? "");
      showToast("Embed snippet copied");
    } catch {
      showToast("Select and copy the snippet manually");
    }
  });

  // Frame detail / reader overlay controls
  frameReaderBackdrop.addEventListener("click", () => {
    activeStage?.focusFrame(null);
  });
  frameReaderClose.addEventListener("click", () => {
    activeStage?.focusFrame(null);
  });
  frameReaderPrev.addEventListener("click", () => {
    activeStage?.stepFocusedFrame(-1);
  });
  frameReaderNext.addEventListener("click", () => {
    activeStage?.stepFocusedFrame(1);
  });
  frameReaderEdition.addEventListener("click", () => {
    if (!focusedFrame || !activeStage) return;
    activeStage.cycleFrameEdition(focusedFrame.slotId);
    showToast(`Cycled ${focusedFrame.label} edition`);
  });
  frameReaderReplace.addEventListener("click", () => {
    if (!focusedFrame || !activeStage) return;
    const targetSlotId = focusedFrame.slotId;
    const targetLabel = focusedFrame.label;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/png,image/jpeg,image/webp,image/avif";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file || !activeStage) return;
      await activeStage.setArtwork(targetSlotId, file, { fit: activeFit, margin: activeMargin });
      showToast(`Updated ${targetLabel}`);
    };
    input.click();
  });

  window.addEventListener("keydown", (ev) => {
    if (ev.defaultPrevented || !focusedFrame || embedModal.open) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      activeStage?.focusFrame(null);
    } else if (ev.key === "ArrowLeft") {
      ev.preventDefault();
      activeStage?.stepFocusedFrame(-1);
    } else if (ev.key === "ArrowRight") {
      ev.preventDefault();
      activeStage?.stepFocusedFrame(1);
    }
  });

  // Full-window drag-and-drop
  let dragDepth = 0;
  window.addEventListener("dragenter", (ev) => {
    if (!ev.dataTransfer?.types.includes("Files")) return;
    ev.preventDefault();
    dragDepth++;
    dropOverlay.dataset.active = "true";
  });
  window.addEventListener("dragover", (ev) => {
    if (!ev.dataTransfer?.types.includes("Files")) return;
    ev.preventDefault();
  });
  window.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropOverlay.dataset.active = "false";
  });
  window.addEventListener("drop", async (ev) => {
    dragDepth = 0;
    dropOverlay.dataset.active = "false";
    const files = Array.from(ev.dataTransfer?.files ?? []).filter(isImageFile);
    if (files.length === 0) return;
    ev.preventDefault();
    await applyBatchFiles(files);
  });

  // Expose read-only & automation inspection hook
  window.__plinthStudio = {
    getStats: () => activeStage?.getStats() ?? null,
    getStage: () => activeStage,
    switchStage: mountStage,
    setDemoMode: (mode) => {
      activeDemoMode = mode;
      activeStage?.setDemoMode(mode);
    },
  };

  renderStageTabs();
  await mountStage(activeStageId);
}

void bootStudio();
