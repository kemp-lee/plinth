import { renderDemoArtwork, type DemoPresetKind, type DemoPresetMode } from "./demo-artwork.js";
import { createTexture2D, updateTexture2D } from "./gl-utils.js";
import type { ArtworkSlotManifest, FitMode } from "./schema.js";

export type ArtworkSource = HTMLImageElement | ImageBitmap | HTMLCanvasElement;

export interface SlotFitOptions {
  fit?: FitMode;
  margin?: number;
  background?: string;
}

export interface SlotSummary {
  id: string;
  label: string;
  face: "front" | "back";
  hasCustomImage: boolean;
  fit: FitMode;
  margin: number;
  aspectRatio: number;
  previewUrl: string;
}

interface InternalSlotState {
  manifest: ArtworkSlotManifest;
  source: ArtworkSource | null;
  fit: FitMode;
  margin: number;
  background: string | null;
  editionStep: number;
  previewUrl: string;
  dirty: boolean;
}

interface PagedAtlasSurface {
  group: "front" | "back";
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  tileW: number;
  tileH: number;
  gutter: number;
  cols: number;
  rows: number;
  texture: WebGLTexture | null;
  dirty: boolean;
}

interface DedicatedSurface {
  slotId: string;
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  texture: WebGLTexture | null;
  dirty: boolean;
}

function sourceDimensions(src: ArtworkSource): [number, number] {
  if (src instanceof HTMLImageElement) {
    return [src.naturalWidth || src.width, src.naturalHeight || src.height];
  }
  return [src.width, src.height];
}

function drawFittedSource(
  ctx: CanvasRenderingContext2D,
  src: ArtworkSource,
  dx: number,
  dy: number,
  dw: number,
  dh: number,
  fit: FitMode,
  margin: number,
  bgHex: string,
): void {
  const [sw, sh] = sourceDimensions(src);
  if (sw <= 0 || sh <= 0) return;

  ctx.save();
  ctx.fillStyle = bgHex;
  ctx.fillRect(dx, dy, dw, dh);
  ctx.beginPath();
  ctx.rect(dx, dy, dw, dh);
  ctx.clip();

  if (fit === "cover") {
    const scale = Math.max(dw / sw, dh / sh);
    const rw = sw * scale;
    const rh = sh * scale;
    ctx.drawImage(src, dx + (dw - rw) * 0.5, dy + (dh - rh) * 0.5, rw, rh);
  } else {
    const m = fit === "paper-margin" ? Math.max(0, Math.min(0.35, margin)) : 0;
    const insetX = dw * m;
    const insetY = dh * m;
    const availW = Math.max(1, dw - insetX * 2);
    const availH = Math.max(1, dh - insetY * 2);
    const scale = Math.min(availW / sw, availH / sh);
    const rw = sw * scale;
    const rh = sh * scale;
    ctx.drawImage(
      src,
      dx + insetX + (availW - rw) * 0.5,
      dy + insetY + (availH - rh) * 0.5,
      rw,
      rh,
    );
  }
  ctx.restore();
}

function repeatClampGutter(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  x: number,
  y: number,
  w: number,
  h: number,
  g: number,
): void {
  if (g <= 0) return;
  // Top & bottom edge strips
  ctx.drawImage(canvas, x, y, w, 1, x, y - g, w, g);
  ctx.drawImage(canvas, x, y + h - 1, w, 1, x, y + h, w, g);
  // Left & right edge strips (including newly padded top/bottom corners)
  ctx.drawImage(canvas, x, y - g, 1, h + g * 2, x - g, y - g, g, h + g * 2);
  ctx.drawImage(canvas, x + w - 1, y - g, 1, h + g * 2, x + w, y - g, g, h + g * 2);
}

function makeCanvas(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Failed to acquire 2D canvas context for artwork atlas.");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  return [canvas, ctx];
}

export class ArtworkSlotManager {
  private readonly slots = new Map<string, InternalSlotState>();
  private readonly orderedIds: string[] = [];
  private readonly paged = new Map<"front" | "back", PagedAtlasSurface>();
  private readonly dedicated = new Map<string, DedicatedSurface>();
  private readonly thumbCanvas: HTMLCanvasElement;
  private readonly thumbCtx: CanvasRenderingContext2D;
  private readonly defaultImages: ReadonlyMap<string, ArtworkSource>;

  private demoMode: DemoPresetMode = "default";
  private frontPaperHex: string;
  private backPaperHex: string;

  constructor(
    slotManifests: readonly ArtworkSlotManifest[],
    maxTextureSize: number,
    frontPaperHex = "#F3F2EC",
    backPaperHex = "#E8E6DF",
    defaultImages: ReadonlyMap<string, ArtworkSource> = new Map(),
  ) {
    this.frontPaperHex = frontPaperHex;
    this.backPaperHex = backPaperHex;
    this.defaultImages = defaultImages;
    [this.thumbCanvas, this.thumbCtx] = makeCanvas(240, 240);

    for (const m of slotManifests) {
      this.orderedIds.push(m.id);
      this.slots.set(m.id, {
        manifest: m,
        source: null,
        fit: m.defaultFit,
        margin: m.defaultMargin,
        background: null,
        editionStep: 0,
        previewUrl: "",
        dirty: true,
      });

      if (m.atlas.group === "dedicated") {
        const [rawW, rawH] = m.atlas.tileSizePx;
        const scale = Math.min(1, maxTextureSize / Math.max(rawW, rawH));
        const w = Math.max(64, Math.round(rawW * scale));
        const h = Math.max(64, Math.round(rawH * scale));
        const [canvas, ctx] = makeCanvas(w, h);
        this.dedicated.set(m.id, {
          slotId: m.id,
          canvas,
          ctx,
          width: w,
          height: h,
          texture: null,
          dirty: true,
        });
      } else if (!this.paged.has(m.atlas.group)) {
        const [cols, rows] = m.atlas.gridShape ?? [2, 3];
        const [rawW, rawH] = m.atlas.tileSizePx;
        const rawG = m.atlas.gutterPx;
        const rawAtlasW = cols * (rawW + rawG * 2);
        const rawAtlasH = rows * (rawH + rawG * 2);
        const scale = Math.min(1, maxTextureSize / Math.max(rawAtlasW, rawAtlasH));
        const tileW = Math.max(64, Math.round(rawW * scale));
        const tileH = Math.max(64, Math.round(rawH * scale));
        const gutter = rawG > 0 ? Math.max(4, Math.round(rawG * scale)) : 0;
        const atlasW = cols * (tileW + gutter * 2);
        const atlasH = rows * (tileH + gutter * 2);
        const [canvas, ctx] = makeCanvas(atlasW, atlasH);
        this.paged.set(m.atlas.group, {
          group: m.atlas.group,
          canvas,
          ctx,
          tileW,
          tileH,
          gutter,
          cols,
          rows,
          texture: null,
          dirty: true,
        });
      }
    }

    this.rasterizeAll();
  }

  getSlotIds(): string[] {
    return [...this.orderedIds];
  }

  getSummaries(): SlotSummary[] {
    return this.orderedIds.map((id) => {
      const s = this.slots.get(id)!;
      return {
        id: s.manifest.id,
        label: s.manifest.label,
        face: s.manifest.face,
        hasCustomImage: s.source !== null,
        fit: s.fit,
        margin: s.margin,
        aspectRatio: s.manifest.aspectRatio,
        previewUrl: s.previewUrl,
      };
    });
  }

  getPagedAtlasParams(group: "front" | "back"): {
    tileW: number;
    tileH: number;
    gutter: number;
    cols: number;
    rows: number;
    atlasW: number;
    atlasH: number;
  } | null {
    const p = this.paged.get(group);
    if (!p) return null;
    return {
      tileW: p.tileW,
      tileH: p.tileH,
      gutter: p.gutter,
      cols: p.cols,
      rows: p.rows,
      atlasW: p.canvas.width,
      atlasH: p.canvas.height,
    };
  }

  getPagedTexture(group: "front" | "back"): WebGLTexture | null {
    return this.paged.get(group)?.texture ?? null;
  }

  getDedicatedTexture(slotId: string): WebGLTexture | null {
    return this.dedicated.get(slotId)?.texture ?? null;
  }

  getSlotTileCanvas(slotId: string): {
    canvas: HTMLCanvasElement;
    sx: number;
    sy: number;
    sw: number;
    sh: number;
  } | null {
    const state = this.slots.get(slotId);
    if (!state) return null;
    if (state.manifest.atlas.group === "dedicated") {
      const d = this.dedicated.get(slotId);
      if (!d) return null;
      return { canvas: d.canvas, sx: 0, sy: 0, sw: d.width, sh: d.height };
    }
    const p = this.paged.get(state.manifest.atlas.group);
    if (!p) return null;
    const [col, row] = state.manifest.atlas.gridPos ?? [0, 0];
    const cellW = p.tileW + p.gutter * 2;
    const cellH = p.tileH + p.gutter * 2;
    return {
      canvas: p.canvas,
      sx: col * cellW + p.gutter,
      sy: row * cellH + p.gutter,
      sw: p.tileW,
      sh: p.tileH,
    };
  }

  setPaperTintHex(frontHex: string, backHex: string): void {
    if (this.frontPaperHex === frontHex && this.backPaperHex === backHex) return;
    this.frontPaperHex = frontHex;
    this.backPaperHex = backHex;
    this.rasterizeAll();
  }

  setDemoMode(mode: DemoPresetMode): void {
    this.demoMode = mode;
    for (const state of this.slots.values()) {
      if (state.source === null) {
        this.rasterizeSlot(state);
      }
    }
  }

  setSlotSource(slotId: string, source: ArtworkSource, opts?: SlotFitOptions): void {
    const state = this.slots.get(slotId);
    if (!state) throw new Error(`Unknown artwork slot "${slotId}".`);
    state.source = source;
    if (opts?.fit !== undefined) state.fit = opts.fit;
    if (opts?.margin !== undefined) state.margin = opts.margin;
    if (opts?.background !== undefined) state.background = opts.background;
    this.rasterizeSlot(state);
  }

  setSlotFit(slotId: string, opts: SlotFitOptions): void {
    const state = this.slots.get(slotId);
    if (!state) return;
    if (opts.fit !== undefined) state.fit = opts.fit;
    if (opts.margin !== undefined) state.margin = opts.margin;
    if (opts.background !== undefined) state.background = opts.background;
    this.rasterizeSlot(state);
  }

  setAllFit(opts: SlotFitOptions): void {
    for (const state of this.slots.values()) {
      if (opts.fit !== undefined) state.fit = opts.fit;
      if (opts.margin !== undefined) state.margin = opts.margin;
      if (opts.background !== undefined) state.background = opts.background;
      this.rasterizeSlot(state);
    }
  }

  clearSlot(slotId: string): void {
    const state = this.slots.get(slotId);
    if (!state) return;
    state.source = null;
    state.background = null;
    state.editionStep = 0;
    this.rasterizeSlot(state);
  }

  cycleSlotDemoEdition(slotId: string): void {
    const state = this.slots.get(slotId);
    if (!state) return;
    state.source = null;
    state.editionStep = (state.editionStep + 1) % 6;
    this.rasterizeSlot(state);
  }

  getSlotHighResPreviewUrl(slotId: string, maxDim = 1080): string {
    const tile = this.getSlotTileCanvas(slotId);
    if (!tile) return this.slots.get(slotId)?.previewUrl ?? "";
    const scale = Math.min(1, maxDim / Math.max(tile.sw, tile.sh));
    const w = Math.max(64, Math.round(tile.sw * scale));
    const h = Math.max(64, Math.round(tile.sh * scale));
    const [tmp, ctx] = makeCanvas(w, h);
    ctx.drawImage(tile.canvas, tile.sx, tile.sy, tile.sw, tile.sh, 0, 0, w, h);
    return tmp.toDataURL("image/png");
  }

  applyStrip(face: "front" | "back", source: ArtworkSource, opts?: SlotFitOptions): void {
    const targetSlots = this.orderedIds
      .map((id) => this.slots.get(id)!)
      .filter((s) => s.manifest.face === face);
    if (targetSlots.length === 0) return;

    const [sw, sh] = sourceDimensions(source);
    if (sw <= 0 || sh <= 0) return;

    const bandH = sh / targetSlots.length;
    for (let i = 0; i < targetSlots.length; i++) {
      const [sliceCanvas, sliceCtx] = makeCanvas(Math.max(1, Math.round(sw)), Math.max(1, Math.round(bandH)));
      sliceCtx.drawImage(source, 0, i * bandH, sw, bandH, 0, 0, sliceCanvas.width, sliceCanvas.height);
      this.setSlotSource(targetSlots[i]!.manifest.id, sliceCanvas, opts);
    }
  }

  private resolveDemoKind(state: InternalSlotState): DemoPresetKind {
    if (this.demoMode === "orientation-check") {
      return "orientation-check";
    }
    if (state.editionStep > 0) {
      const cycle: DemoPresetKind[] = ["geo-poster", "color-chart", "swiss-grid"];
      const baseIdx = Math.max(0, cycle.indexOf(state.manifest.defaultDemoPreset.kind));
      return cycle[(baseIdx + state.editionStep) % cycle.length]!;
    }
    if (this.demoMode === "default") {
      return state.manifest.defaultDemoPreset.kind;
    }
    if (state.manifest.face === "back" && state.manifest.defaultDemoPreset.kind === "blank-stock") {
      return "blank-stock";
    }
    return this.demoMode;
  }

  private rasterizeAll(): void {
    for (const state of this.slots.values()) {
      this.rasterizeSlot(state);
    }
  }

  private rasterizeSlot(state: InternalSlotState): void {
    const paperHex = state.manifest.face === "back" ? this.backPaperHex : this.frontPaperHex;
    const bgHex = state.background ?? paperHex;
    const group = state.manifest.atlas.group;

    if (group === "dedicated") {
      const surface = this.dedicated.get(state.manifest.id)!;
      const defaultImg =
        !state.source && this.demoMode === "default" && state.editionStep === 0
          ? this.defaultImages.get(state.manifest.id)
          : undefined;
      if (state.source || defaultImg) {
        drawFittedSource(
          surface.ctx,
          (state.source ?? defaultImg)!,
          0,
          0,
          surface.width,
          surface.height,
          state.fit,
          state.margin,
          bgHex,
        );
      } else {
        const [tmpCanvas, tmpCtx] = makeCanvas(surface.width, surface.height);
        renderDemoArtwork(tmpCtx, surface.width, surface.height, {
          kind: this.resolveDemoKind(state),
          variant: state.manifest.defaultDemoPreset.variant + state.editionStep,
          seed: state.manifest.defaultDemoPreset.seed + state.editionStep * 37,
          slotId: state.manifest.id,
          slotLabel: state.manifest.label,
          face: state.manifest.face,
          paperHex,
        });
        drawFittedSource(
          surface.ctx,
          tmpCanvas,
          0,
          0,
          surface.width,
          surface.height,
          state.fit,
          state.margin,
          bgHex,
        );
      }
      surface.dirty = true;
      state.previewUrl = this.makePreview(surface.canvas, 0, 0, surface.width, surface.height);
    } else {
      const surface = this.paged.get(group)!;
      const [col, row] = state.manifest.atlas.gridPos ?? [0, 0];
      const cellW = surface.tileW + surface.gutter * 2;
      const cellH = surface.tileH + surface.gutter * 2;
      const x = col * cellW + surface.gutter;
      const y = row * cellH + surface.gutter;

      const defaultImg =
        !state.source && this.demoMode === "default" && state.editionStep === 0
          ? this.defaultImages.get(state.manifest.id)
          : undefined;
      if (state.source || defaultImg) {
        drawFittedSource(
          surface.ctx,
          (state.source ?? defaultImg)!,
          x,
          y,
          surface.tileW,
          surface.tileH,
          state.fit,
          state.margin,
          bgHex,
        );
      } else {
        const [tmpCanvas, tmpCtx] = makeCanvas(surface.tileW, surface.tileH);
        renderDemoArtwork(tmpCtx, surface.tileW, surface.tileH, {
          kind: this.resolveDemoKind(state),
          variant: state.manifest.defaultDemoPreset.variant,
          seed: state.manifest.defaultDemoPreset.seed,
          slotId: state.manifest.id,
          slotLabel: state.manifest.label,
          face: state.manifest.face,
          paperHex,
        });
        drawFittedSource(
          surface.ctx,
          tmpCanvas,
          x,
          y,
          surface.tileW,
          surface.tileH,
          state.fit,
          state.margin,
          bgHex,
        );
      }
      repeatClampGutter(surface.ctx, surface.canvas, x, y, surface.tileW, surface.tileH, surface.gutter);
      surface.dirty = true;
      state.previewUrl = this.makePreview(surface.canvas, x, y, surface.tileW, surface.tileH);
    }

    state.dirty = false;
  }

  private makePreview(
    canvas: HTMLCanvasElement,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
  ): string {
    const aspect = sw / Math.max(1, sh);
    const tw = aspect >= 1 ? 220 : Math.max(64, Math.round(220 * aspect));
    const th = aspect >= 1 ? Math.max(64, Math.round(220 / aspect)) : 220;
    this.thumbCanvas.width = tw;
    this.thumbCanvas.height = th;
    this.thumbCtx.drawImage(canvas, sx, sy, sw, sh, 0, 0, tw, th);
    return this.thumbCanvas.toDataURL("image/webp", 0.78);
  }

  rebuildGlTextures(
    gl: WebGL2RenderingContext,
    aniso: { ext: EXT_texture_filter_anisotropic | null; max: number },
  ): void {
    for (const p of this.paged.values()) {
      p.texture = createTexture2D(gl, p.canvas, { srgb: true, mipmap: true }, aniso);
      p.dirty = false;
    }
    for (const d of this.dedicated.values()) {
      d.texture = createTexture2D(gl, d.canvas, { srgb: true, mipmap: true }, aniso);
      d.dirty = false;
    }
  }

  uploadDirty(
    gl: WebGL2RenderingContext,
    aniso: { ext: EXT_texture_filter_anisotropic | null; max: number },
  ): void {
    for (const p of this.paged.values()) {
      if (!p.texture) {
        p.texture = createTexture2D(gl, p.canvas, { srgb: true, mipmap: true }, aniso);
        p.dirty = false;
      } else if (p.dirty) {
        updateTexture2D(gl, p.texture, p.canvas, { srgb: true, mipmap: true });
        p.dirty = false;
      }
    }
    for (const d of this.dedicated.values()) {
      if (!d.texture) {
        d.texture = createTexture2D(gl, d.canvas, { srgb: true, mipmap: true }, aniso);
        d.dirty = false;
      } else if (d.dirty) {
        updateTexture2D(gl, d.texture, d.canvas, { srgb: true, mipmap: true });
        d.dirty = false;
      }
    }
  }

  releaseGlTextures(gl: WebGL2RenderingContext | null): void {
    for (const p of this.paged.values()) {
      if (gl && p.texture) gl.deleteTexture(p.texture);
      p.texture = null;
      p.dirty = true;
    }
    for (const d of this.dedicated.values()) {
      if (gl && d.texture) gl.deleteTexture(d.texture);
      d.texture = null;
      d.dirty = true;
    }
  }
}
