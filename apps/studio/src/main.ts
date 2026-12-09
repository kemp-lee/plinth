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
  return (
    /^image\/(png|jpe?g|webp|avif)$/i.test(file.type) ||
    /\.(png|jpe?g|webp|avif)$/i.test(file.name)
  );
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
    app.textContent = "No mockup stages available.";
    return;
  }

  app.innerHTML = `
    <div class="stage-viewport" id="stage-viewport"></div>
    <div class="stage-loader" id="stage-loader" data-visible="true">
      <div class="stage-loader__pill" id="stage-loader-text">Loading…</div>
    </div>

    <header class="topbar">
      <span class="wordmark">plinth</span>

      <nav class="stage-switcher" id="stage-switcher" aria-label="Mockup stages"></nav>

      <div class="topbar-actions">
        <button type="button" class="btn" id="btn-inspector" aria-expanded="false">Edit</button>
        <button type="button" class="btn btn--primary" id="btn-export-toggle" aria-expanded="false">Export</button>
        <div class="export-menu" id="export-menu" data-open="false" role="menu">
          <button type="button" class="export-menu__item" data-export="png-16-9" role="menuitem">
            <span>4K Photo</span>
            <span class="export-menu__meta">16:9</span>
          </button>
          <button type="button" class="export-menu__item" data-export="png-4-5" role="menuitem">
            <span>4K Portrait</span>
            <span class="export-menu__meta">4:5</span>
          </button>
          <button type="button" class="export-menu__item" data-export="webm-16-9" role="menuitem">
            <span>Demo Video</span>
            <span class="export-menu__meta">16:9</span>
          </button>
          <button type="button" class="export-menu__item" data-export="webm-4-5" role="menuitem">
            <span>Demo Portrait</span>
            <span class="export-menu__meta">4:5</span>
          </button>
          <span class="export-menu__sep" aria-hidden="true"></span>
          <button type="button" class="export-menu__item" id="btn-embed" role="menuitem">
            <span>Embed code…</span>
            <span class="export-menu__meta">HTML</span>
          </button>
        </div>
      </div>
    </header>

    <aside class="inspector" id="inspector" data-open="false" aria-label="Edit mockup">
      <div class="inspector__scroll" id="inspector-scroll"></div>
    </aside>

    <span class="gesture-hint" id="interaction-hint" data-dismissed="false">Drag sheet to move</span>
    <div class="bottom-dock" id="bottom-dock">
      <div class="bottombar" id="bottombar">
        <div class="framing-pills" id="framing-pills" role="group" aria-label="Camera framing">
          <button type="button" class="framing-btn" data-preset="wide" aria-pressed="false">Wide</button>
          <button type="button" class="framing-btn" data-preset="hero" aria-pressed="true">Hero</button>
          <button type="button" class="framing-btn" data-preset="detail" aria-pressed="false">Detail</button>
        </div>
        <span class="bottombar__sep" id="dock-unfold-sep" aria-hidden="true"></span>
        <button type="button" class="dock-action" id="btn-unfold" aria-pressed="false">Unfold</button>
      </div>
    </div>

    <div class="drop-overlay" id="drop-overlay" data-active="false">
      <div class="drop-overlay__card">
        <div class="drop-overlay__title">Drop images to replace</div>
        <div class="drop-overlay__sub" id="drop-overlay-sub">PNG, JPG, or WebP</div>
      </div>
    </div>

    <div class="rec-badge" id="rec-badge" data-active="false" role="status">
      <span id="rec-text">0.0s / 5.5s</span>
      <div class="rec-badge__bar"><div class="rec-badge__fill" id="rec-fill"></div></div>
    </div>

    <div class="toast" id="toast" data-visible="false" role="status"></div>
    <span class="sr-only" id="status-label">Idle · 0%</span>
    <div class="sr-only" id="aria-live" aria-live="polite"></div>

    <div
      class="frame-reader"
      id="frame-reader"
      data-open="false"
      role="dialog"
      aria-modal="true"
      aria-labelledby="frame-reader-title"
      aria-hidden="true"
    >
      <div class="frame-reader__backdrop" id="frame-reader-backdrop"></div>
      <div class="frame-reader__stage">
        <button type="button" class="frame-reader__nav" id="frame-reader-prev" aria-label="Previous frame">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 18 9 12 15 6"/></svg>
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
              <button type="button" class="btn btn--soft btn--sm" id="frame-reader-replace">Replace</button>
              <button type="button" class="btn btn--primary btn--sm" id="frame-reader-close" aria-label="Close frame view">Close</button>
            </div>
          </figcaption>
        </figure>
        <button type="button" class="frame-reader__nav" id="frame-reader-next" aria-label="Next frame">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"/></svg>
        </button>
      </div>
    </div>

    <dialog class="embed-modal" id="embed-modal">
      <div class="embed-modal__body">
        <div class="embed-modal__head">
          <h2 class="embed-modal__title">Embed code</h2>
          <button type="button" class="icon-close" id="embed-close" aria-label="Close">×</button>
        </div>
        <pre class="embed-modal__code" id="embed-code"></pre>
        <div class="embed-modal__foot">
          <button type="button" class="btn btn--primary btn--sm" id="embed-copy">Copy</button>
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
  const dockUnfoldSep = document.getElementById("dock-unfold-sep") as HTMLSpanElement;
  const btnUnfold = document.getElementById("btn-unfold") as HTMLButtonElement;
  const interactionHint = document.getElementById("interaction-hint") as HTMLSpanElement;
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
  const frameReaderReplace = document.getElementById("frame-reader-replace") as HTMLButtonElement;
  const frameReaderClose = document.getElementById("frame-reader-close") as HTMLButtonElement;

  let inspectorOpen = false;
  const setInspectorOpen = (open: boolean) => {
    inspectorOpen = open;
    inspector.dataset.open = String(open);
    btnInspector.setAttribute("aria-expanded", String(open));
  };

  const setExportOpen = (open: boolean) => {
    exportMenu.dataset.open = String(open);
    btnExportToggle.setAttribute("aria-expanded", String(open));
  };

  const dismissHint = () => {
    interactionHint.dataset.dismissed = "true";
  };

  let toastTimer = 0;
  const showToast = (msg: string) => {
    toast.textContent = msg;
    toast.dataset.visible = "true";
    ariaLive.textContent = msg;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toast.dataset.visible = "false";
    }, 2400);
  };

  let activeStage: StageController | null = null;
  let activeStageId = readyStages[0]!.id;
  let activeFace: "front" | "back" = "front";
  let activeFit: FitMode = "cover";
  let activeMargin = 0.08;
  let activeGsm = 160;
  let activeStock: PaperStockId = "natural";
  let activeBreeze = false;
  let activeUnfolded = false;
  let focusedFrame: FocusedFrameInfo | null = null;
  let activeGlare = 0.38;
  let activePreset: CameraPresetId = "hero";
  let loadEpoch = 0;

  const renderStageTabs = () => {
    switcher.replaceChildren();
    for (const entry of readyStages) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "stage-tab";
      btn.setAttribute("aria-pressed", String(entry.id === activeStageId));
      btn.textContent = entry.title;
      btn.addEventListener("click", () => {
        if (entry.id !== activeStageId) void mountStage(entry.id);
      });
      switcher.append(btn);
    }
  };

  const syncFramingButtons = () => {
    framingPills.querySelectorAll<HTMLButtonElement>(".framing-btn").forEach((b) => {
      b.setAttribute("aria-pressed", String(b.dataset.preset === activePreset));
    });
  };

  const syncUnfoldButton = () => {
    const supported = Boolean(activeStage?.manifest.capabilities.pointerDrag);
    dockUnfoldSep.style.display = supported ? "" : "none";
    btnUnfold.style.display = supported ? "" : "none";
    btnUnfold.setAttribute("aria-pressed", String(activeUnfolded));
    btnUnfold.textContent = activeUnfolded ? "Fold" : "Unfold";
  };

  const syncFrameReader = (frame: FocusedFrameInfo | null) => {
    const wasOpen = focusedFrame !== null;
    focusedFrame = frame;
    if (!frame) {
      frameReader.dataset.open = "false";
      frameReader.setAttribute("aria-hidden", "true");
      return;
    }
    dismissHint();
    frameReaderImg.src = frame.highResUrl;
    frameReaderImg.alt = frame.label;
    frameReaderTitle.textContent = frame.label;
    frameReaderCounter.textContent = `${frame.index + 1} / ${frame.totalFrames}`;
    frameReader.dataset.open = "true";
    frameReader.setAttribute("aria-hidden", "false");
    if (!wasOpen) {
      frameReaderClose.focus();
    }
  };

  const shortSlotLabel = (label: string): string =>
    label
      .replace(/^Front Panel /, "")
      .replace(/^Back Panel /, "")
      .replace(/ Frame$/, "");

  const renderSlotGrid = (container: HTMLElement) => {
    if (!activeStage) return;
    const allSlots = activeStage.getSlotSummaries();
    const hasFrontBack = activeStage.manifest.capabilities.frontBackArtwork;
    const visibleSlots = hasFrontBack ? allSlots.filter((s) => s.face === activeFace) : allSlots;
    const isPortrait = (visibleSlots[0]?.aspectRatio ?? 1) < 0.9;

    container.className = visibleSlots.length <= 3 ? "slot-grid" : "slot-grid slot-grid--2";
    container.replaceChildren();

    for (const slot of visibleSlots) {
      const card = document.createElement("div");
      card.className = "slot-card";
      card.dataset.slotId = slot.id;
      card.title = `Replace ${slot.label}`;

      const img = document.createElement("img");
      img.className = `slot-card__thumb${isPortrait ? " slot-card__thumb--portrait" : ""}`;
      img.src = slot.previewUrl;
      img.alt = slot.label;
      img.draggable = false;

      const label = document.createElement("span");
      label.className = "slot-card__label";
      label.textContent = shortSlotLabel(slot.label);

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
          dismissHint();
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
        dismissHint();
        showToast(`Updated ${slot.label}`);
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

    const head = document.createElement("div");
    head.className = "sheet-head";
    head.innerHTML = `<span class="sheet-title">Artwork</span>`;
    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "icon-close";
    closeBtn.id = "btn-inspector-close";
    closeBtn.setAttribute("aria-label", "Close editor");
    closeBtn.textContent = "×";
    closeBtn.addEventListener("click", () => setInspectorOpen(false));
    head.append(closeBtn);
    inspectorScroll.append(head);

    if (cap.frontBackArtwork) {
      const faceSeg = document.createElement("div");
      faceSeg.className = "seg-control";
      for (const face of ["front", "back"] as const) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "seg-btn";
        b.textContent = face === "front" ? "Front" : "Back";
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
      inspectorScroll.append(faceSeg);
    }

    slotGridEl = document.createElement("div");
    renderSlotGrid(slotGridEl);
    inspectorScroll.append(slotGridEl);

    const uploadRow = document.createElement("div");
    uploadRow.className = "row-actions";

    const uploadBtn = document.createElement("button");
    uploadBtn.type = "button";
    uploadBtn.className = "btn btn--soft";
    uploadBtn.textContent = "Upload images";
    uploadBtn.addEventListener("click", () => {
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
    uploadRow.append(uploadBtn);

    if (cap.stripSplit) {
      const stripBtn = document.createElement("button");
      stripBtn.type = "button";
      stripBtn.className = "btn btn--soft";
      stripBtn.textContent = "Split strip";
      stripBtn.title = "Slice one vertical image across all 6 panels";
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
          dismissHint();
          showToast(`Applied strip to ${activeFace}`);
        };
        input.click();
      });
      uploadRow.append(stripBtn);
    }
    inspectorScroll.append(uploadRow);

    // Plain-language fit toggle: Fill / Fit / Border
    const fitField = document.createElement("div");
    fitField.className = "field";
    fitField.innerHTML = `<div class="field__row"><span>Fit</span></div>`;
    const fitSeg = document.createElement("div");
    fitSeg.className = "seg-control";
    const marginField = document.createElement("div");
    marginField.className = "field";

    const updateMarginVisibility = () => {
      marginField.style.display = activeFit === "paper-margin" ? "flex" : "none";
    };

    for (const [fitVal, label] of [
      ["cover", "Fill"],
      ["contain", "Fit"],
      ["paper-margin", "Border"],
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
    inspectorScroll.append(fitField);

    const marginLabelVal = document.createElement("span");
    marginLabelVal.className = "field__value";
    marginLabelVal.textContent = `${Math.round(activeMargin * 100)}%`;
    const marginRow = document.createElement("div");
    marginRow.className = "field__row";
    marginRow.innerHTML = `<span>Border size</span>`;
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
    inspectorScroll.append(marginField);

    // Progressive-disclosure fine-tune section (collapsed by default)
    const details = document.createElement("details");
    details.className = "fine-tune";
    details.id = "fine-tune";
    const summary = document.createElement("summary");
    summary.className = "fine-tune__summary";
    summary.innerHTML = `<span>Fine-tune</span><svg class="fine-tune__chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>`;
    details.append(summary);

    const body = document.createElement("div");
    body.className = "fine-tune__body";

    if (cap.paperWeight) {
      const gsmField = document.createElement("div");
      gsmField.className = "field";
      const gsmVal = document.createElement("span");
      gsmVal.className = "field__value";
      gsmVal.textContent = `${activeGsm} gsm`;
      const gsmRow = document.createElement("div");
      gsmRow.className = "field__row";
      gsmRow.innerHTML = `<span>Paper weight</span>`;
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
      body.append(gsmField);

      const stockField = document.createElement("div");
      stockField.className = "field";
      stockField.innerHTML = `<div class="field__row"><span>Paper tint</span></div>`;
      const swWrap = document.createElement("div");
      swWrap.className = "swatches";
      for (const [id, title, bg] of [
        ["natural", "Natural white", "#F4F3EE"],
        ["warm", "Warm cotton", "#F4EAD5"],
        ["cool", "Cool uncoated", "#ECF1F6"],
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
      body.append(stockField);
    }

    if (cap.glassGlare && m.glazing) {
      const glField = document.createElement("div");
      glField.className = "field";
      const glVal = document.createElement("span");
      glVal.className = "field__value";
      glVal.textContent = `${Math.round(activeGlare * 100)}%`;
      const glRow = document.createElement("div");
      glRow.className = "field__row";
      glRow.innerHTML = `<span>Glass reflection</span>`;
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
      body.append(glField);
    }

    if (cap.breeze) {
      const breezeRow = document.createElement("div");
      breezeRow.className = "toggle-row";
      breezeRow.innerHTML = `<span>Gentle breeze</span>`;
      const sw = document.createElement("button");
      sw.type = "button";
      sw.className = "switch";
      sw.setAttribute("role", "switch");
      sw.setAttribute("aria-label", "Toggle gentle breeze");
      sw.setAttribute("aria-checked", String(activeBreeze));
      sw.addEventListener("click", () => {
        activeBreeze = !activeBreeze;
        sw.setAttribute("aria-checked", String(activeBreeze));
        activeStage?.setBreeze(activeBreeze);
      });
      breezeRow.append(sw);
      body.append(breezeRow);
    }

    const utilRow = document.createElement("div");
    utilRow.className = "row-actions";
    if (cap.pointerDrag) {
      const rippleBtn = document.createElement("button");
      rippleBtn.type = "button";
      rippleBtn.className = "btn btn--soft";
      rippleBtn.textContent = "Ripple";
      rippleBtn.addEventListener("click", () => {
        dismissHint();
        activeStage?.pulseWave();
      });
      utilRow.append(rippleBtn);
    }
    const resetBtn = document.createElement("button");
    resetBtn.type = "button";
    resetBtn.className = "btn btn--soft";
    resetBtn.textContent = cap.pointerParallax ? "Center view" : "Reset";
    resetBtn.addEventListener("click", () => {
      activeStage?.resetScene();
      activePreset = activeStage?.manifest.camera.defaultPreset ?? "hero";
      syncFramingButtons();
    });
    utilRow.append(resetBtn);
    body.append(utilRow);

    details.append(body);
    inspectorScroll.append(details);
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
    dismissHint();
    showToast(`Updated ${count} ${count > 1 ? "images" : "image"}`);
  };

  const runStillExport = async (aspect: "16:9" | "4:5") => {
    if (!activeStage) return;
    setExportOpen(false);
    try {
      const blob = await activeStage.captureStill({ aspect, mimeType: "image/png" });
      const tag = aspect === "4:5" ? "4x5" : "4k";
      downloadBlob(blob, `plinth-${activeStage.manifest.id}-${tag}.png`);
      showToast(`Saved ${aspect} photo`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not save photo");
    }
  };

  const runVideoExport = async (aspect: "16:9" | "4:5") => {
    if (!activeStage) return;
    setExportOpen(false);
    recBadge.dataset.active = "true";
    recFill.style.width = "0%";
    try {
      const blob = await activeStage.recordDemo({
        fps: 60,
        bitrateMbps: 16,
        aspect,
        onProgress: (p, elapsed, total) => {
          recText.textContent = `${elapsed.toFixed(1)}s / ${total.toFixed(1)}s`;
          recFill.style.width = `${Math.round(p * 100)}%`;
        },
      });
      const tag = aspect === "4:5" ? "4x5" : "16x9";
      downloadBlob(blob, `plinth-${activeStage.manifest.id}-${tag}-60fps.webm`);
      showToast("Saved demo video");
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Could not record video");
    } finally {
      recBadge.dataset.active = "false";
    }
  };

  const buildEmbedSnippet = (): string => {
    const id = activeStage?.manifest.id ?? activeStageId;
    const cap = activeStage?.manifest.capabilities;
    const attrs = [`data-plinth-stage="${id}"`, `data-plinth-preset="${activePreset}"`];
    if (cap?.paperWeight) attrs.push(`data-plinth-gsm="${activeGsm}"`);
    if (cap?.breeze && activeBreeze) attrs.push(`data-plinth-breeze="true"`);
    if (cap?.glassGlare) attrs.push(`data-plinth-glare="${activeGlare.toFixed(2)}"`);
    return `<div\n  style="width:100%;aspect-ratio:16/9"\n  ${attrs.join("\n  ")}\n></div>\n<script type="module" src="https://unpkg.com/@plinth/stage-runtime/dist/embed.js"></script>`;
  };

  const updateStatusLabel = (stats: StageStats) => {
    if (stats.reducedMotion) {
      statusLabel.textContent = "Static · Reduced";
    } else if (!stats.isSleeping) {
      statusLabel.textContent = "Live · 60fps";
    } else {
      statusLabel.textContent = "Idle · 0%";
    }
  };

  const mountStage = async (stageId: string) => {
    const entry = readyStages.find((s) => s.id === stageId);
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
        onStats: updateStatusLabel,
        onSlotsChange: () => {
          if (slotGridEl) renderSlotGrid(slotGridEl);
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
      activeFit = controller.manifest.slots[0]?.defaultFit ?? "cover";
      activeMargin = controller.manifest.slots[0]?.defaultMargin ?? 0.08;
      activePreset = controller.manifest.camera.defaultPreset;
      activeGsm = controller.manifest.paper.defaultGsm;
      activeStock = "natural";
      activeBreeze = false;
      activeUnfolded = false;
      syncFrameReader(null);
      activeGlare = controller.manifest.glazing?.defaultIntensity ?? 0.38;

      interactionHint.textContent = controller.manifest.capabilities.pointerDrag
        ? "Drag sheet to move"
        : "Click a frame to view";
      interactionHint.dataset.dismissed = "false";
      dropOverlaySub.textContent = controller.manifest.capabilities.frontBackArtwork
        ? "Drop up to 6 images (PNG, JPG, WebP)"
        : "Drop up to 3 images for the frames";

      renderInspector();
      syncFramingButtons();
      syncUnfoldButton();
      updateStatusLabel(controller.getStats());
      loader.dataset.visible = "false";
    } catch (err) {
      loaderText.textContent = err instanceof Error ? err.message : "Failed to load stage";
    }
  };

  // Wire top & bottom bar controls
  btnInspector.addEventListener("click", () => {
    setExportOpen(false);
    setInspectorOpen(!inspectorOpen);
  });

  btnExportToggle.addEventListener("click", (ev) => {
    ev.stopPropagation();
    const isOpen = exportMenu.dataset.open === "true";
    setExportOpen(!isOpen);
  });

  exportMenu.querySelectorAll<HTMLButtonElement>("[data-export]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const mode = btn.dataset.export;
      if (mode === "png-16-9") void runStillExport("16:9");
      else if (mode === "png-4-5") void runStillExport("4:5");
      else if (mode === "webm-16-9") void runVideoExport("16:9");
      else if (mode === "webm-4-5") void runVideoExport("4:5");
    });
  });

  btnEmbed.addEventListener("click", () => {
    setExportOpen(false);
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
      showToast("Copied embed code");
    } catch {
      showToast("Select and copy the snippet");
    }
  });

  document.addEventListener("click", (ev) => {
    if (
      exportMenu.dataset.open === "true" &&
      !exportMenu.contains(ev.target as Node) &&
      ev.target !== btnExportToggle
    ) {
      setExportOpen(false);
    }
  });

  framingPills.querySelectorAll<HTMLButtonElement>(".framing-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const preset = btn.dataset.preset as CameraPresetId;
      activePreset = preset;
      syncFramingButtons();
      activeStage?.setCameraPreset(preset);
    });
  });

  btnUnfold.addEventListener("click", () => {
    if (!activeStage) return;
    dismissHint();
    activeStage.setUnfolded(!activeStage.isUnfolded());
  });

  viewport.addEventListener("pointerdown", dismissHint);

  // Frame focus reader actions
  frameReaderBackdrop.addEventListener("click", () => activeStage?.focusFrame(null));
  frameReaderClose.addEventListener("click", () => activeStage?.focusFrame(null));
  frameReaderPrev.addEventListener("click", () => activeStage?.stepFocusedFrame(-1));
  frameReaderNext.addEventListener("click", () => activeStage?.stepFocusedFrame(1));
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
    if (ev.defaultPrevented || embedModal.open) return;
    if (focusedFrame) {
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
      return;
    }
    if (ev.key === "Escape") {
      if (exportMenu.dataset.open === "true") {
        setExportOpen(false);
      } else if (inspectorOpen) {
        setInspectorOpen(false);
      }
      return;
    }
    const tag = (ev.target as HTMLElement | null)?.tagName;
    if ((ev.key === "e" || ev.key === "E") && tag !== "INPUT" && tag !== "TEXTAREA") {
      setInspectorOpen(!inspectorOpen);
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
    ev.preventDefault();
    dragDepth = 0;
    dropOverlay.dataset.active = "false";
    const files = Array.from(ev.dataTransfer?.files ?? []).filter(isImageFile);
    if (files.length === 0) return;
    await applyBatchFiles(files);
  });

  window.__plinthStudio = {
    getStats: () => activeStage?.getStats() ?? null,
    getStage: () => activeStage,
    switchStage: (stageId: string) => mountStage(stageId),
    setDemoMode: (mode: DemoPresetMode) => {
      activeStage?.setDemoMode(mode);
    },
  };

  renderStageTabs();
  await mountStage(activeStageId);
}

void bootStudio();
