import { PaperChainSolver, RigidParallaxSolver } from "@plinth/physics";
import {
  ArtworkSlotManager,
  type ArtworkSource,
  type SlotFitOptions,
  type SlotSummary,
} from "./artwork-slots.js";
import { CameraRig, type OutputAspect } from "./camera-rig.js";
import type { DemoPresetMode } from "./demo-artwork.js";
import { Fallback2DRenderer } from "./fallback-2d.js";
import {
  compileProgram,
  createIndexBuffer,
  createResourceBag,
  createTexture2D,
  createVertexBuffer,
  decodeImageBlob,
  destroyGlResources,
  fetchImageWithSize,
  fetchJsonWithSize,
  getMaxAnisotropy,
  type GlResourceBag,
} from "./gl-utils.js";
import { buildReferenceAttributes, computePoseWeights } from "./pose-weights.js";
import {
  assertRigModel,
  assertStageManifest,
  type CameraPresetId,
  type RigModel,
  type StageManifest,
  type Vec3,
} from "./schema.js";
import { FOLDED_STRIP_FS, FOLDED_STRIP_VS } from "./shaders/folded-strip.js";
import {
  GALLERY_GLAZE_FS,
  GALLERY_GLAZE_VS,
  GALLERY_PLATE_FS,
  GALLERY_PLATE_VS,
  GALLERY_PRINT_FS,
  GALLERY_PRINT_VS,
} from "./shaders/framed-gallery.js";

export type ToneStyle = "agx" | "vivid";
export type PaperStockId = "natural" | "warm" | "cool";

export interface StageStats {
  stageId: string;
  isSleeping: boolean;
  rafActive: boolean;
  rafCount: number;
  drawCalls: number;
  transferBytes: number;
  maxPenetrationM: number;
  backend: "webgl2" | "canvas2d";
  reducedMotion: boolean;
}

export interface FocusedFrameInfo {
  slotId: string;
  index: number;
  totalFrames: number;
  label: string;
  previewUrl: string;
  highResUrl: string;
  hasCustomImage: boolean;
  aspectRatio: number;
}

export interface FrameScreenRect {
  slotId: string;
  index: number;
  label: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CreateStageOptions {
  forceFallback2d?: boolean;
  onStats?: (stats: StageStats) => void;
  onSlotsChange?: (slots: SlotSummary[]) => void;
  onAnnounce?: (message: string) => void;
  onFrameFocus?: (frame: FocusedFrameInfo | null) => void;
  onUnfoldChange?: (unfolded: boolean) => void;
}

export interface StillExportOptions {
  width?: number;
  height?: number;
  aspect?: "16:9" | "4:5";
  mimeType?: "image/png" | "image/webp";
  quality?: number;
}

export interface DemoRecordOptions {
  fps?: number;
  bitrateMbps?: number;
  aspect?: "16:9" | "4:5";
  onProgress?: (progress: number, elapsedS: number, durationS: number) => void;
}

export interface StageController {
  readonly manifest: StageManifest;
  readonly rig: RigModel;
  setArtwork(
    slotId: string,
    source: ArtworkSource | Blob | File | string,
    opts?: SlotFitOptions,
  ): Promise<void>;
  setBatchArtwork(
    entries: Array<{
      slotId: string;
      source: ArtworkSource | Blob | File | string;
      opts?: SlotFitOptions;
    }>,
  ): Promise<void>;
  applyStripArtwork(
    face: "front" | "back",
    source: ArtworkSource | Blob | File | string,
    opts?: SlotFitOptions,
  ): Promise<void>;
  clearArtwork(slotId: string): void;
  setSlotFit(slotId: string, opts: SlotFitOptions): void;
  setAllFit(opts: SlotFitOptions): void;
  setDemoMode(mode: DemoPresetMode): void;
  setPaperWeight(gsm: number): void;
  setPaperStock(stock: PaperStockId): void;
  setToneStyle(tone: ToneStyle): void;
  setBreeze(enabled: boolean): void;
  setGlassGlare(intensity: number): void;
  setCameraPreset(preset: CameraPresetId): void;
  setUnfolded(enabled: boolean): void;
  isUnfolded(): boolean;
  focusFrame(slotId: string | null): void;
  stepFocusedFrame(delta: -1 | 1): void;
  cycleFrameEdition(slotId: string): void;
  getFocusedFrame(): FocusedFrameInfo | null;
  getFrameScreenRects(): FrameScreenRect[];
  pulseWave(): void;
  resetScene(): void;
  getSlotSummaries(): SlotSummary[];
  getStats(): StageStats;
  captureStill(opts?: StillExportOptions): Promise<Blob>;
  recordDemo(opts?: DemoRecordOptions): Promise<Blob>;
  dispose(): void;
}

interface StockPreset {
  frontHex: string;
  backHex: string;
  frontGain: Vec3;
  backGain: Vec3;
}

const STOCK_PRESETS: Record<PaperStockId, StockPreset> = {
  natural: {
    frontHex: "#F5F4EE",
    backHex: "#EAE8E1",
    frontGain: [1.0, 1.0, 1.0],
    backGain: [0.96, 0.96, 0.95],
  },
  warm: {
    frontHex: "#F7F1E3",
    backHex: "#ECE4D3",
    frontGain: [1.02, 0.99, 0.93],
    backGain: [0.98, 0.95, 0.89],
  },
  cool: {
    frontHex: "#F1F4F7",
    backHex: "#E5E9EE",
    frontGain: [0.96, 0.99, 1.03],
    backGain: [0.93, 0.96, 1.0],
  },
};

interface LoadedImages {
  studio: HTMLImageElement;
  room: HTMLImageElement;
  irradiance: HTMLImageElement;
  unshadowed?: HTMLImageElement;
  receivers?: HTMLImageElement;
  edges?: HTMLImageElement;
  glazeRefl?: HTMLImageElement;
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep01(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

async function resolveArtworkSource(
  input: ArtworkSource | Blob | File | string,
): Promise<ArtworkSource> {
  if (typeof input === "string") {
    const { image } = await fetchImageWithSize(input);
    return image;
  }
  if (input instanceof Blob) {
    return decodeImageBlob(input);
  }
  return input;
}

function buildGridIndices(rows: number, cols: number): number[] {
  const idx: number[] = [];
  for (let r = 0; r < rows - 1; r++) {
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      const b = a + cols;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  return idx;
}

interface IndexedVao {
  vao: WebGLVertexArrayObject;
  posBuffer: WebGLBuffer;
  count: number;
}

class FoldedStripRenderer {
  private readonly manifest: StageManifest;
  private readonly rig: RigModel;
  private readonly images: LoadedImages;
  private readonly solver: PaperChainSolver;
  private readonly slots: ArtworkSlotManager;

  private bag: GlResourceBag = createResourceBag();
  private program: WebGLProgram | null = null;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};

  private readonly channels = 7;
  private readonly rowCount: number;
  private readonly restMiddle: Float32Array;
  private readonly middle: Float32Array;
  private readonly thick: Float32Array;
  private readonly normals: Float32Array;
  private readonly segments: Int32Array;
  private readonly sampleIds: number[];
  private readonly poseRails: Float32Array[];
  private readonly liveRail: Float32Array;
  private readonly weightsA = new Float32Array(12);
  private readonly weightsB = new Float32Array(12);
  private readonly tmpWeights6 = new Float32Array(6);

  private studioObjs: Array<{ vao: IndexedVao; isRoom: boolean }> = [];
  private pileVao: IndexedVao | null = null;
  private sheetVao: IndexedVao | null = null;
  private sheetNormalBuf: WebGLBuffer | null = null;
  private skinCount = 0;
  private backCount = 0;
  private rimCount = 0;

  private studioTex: WebGLTexture | null = null;
  private roomTex: WebGLTexture | null = null;
  private unshadowedTex: WebGLTexture | null = null;
  private receiversTex: WebGLTexture | null = null;
  private irradTex: WebGLTexture | null = null;
  private edgesTex: WebGLTexture | null = null;
  private aniso: { ext: EXT_texture_filter_anisotropic | null; max: number } = {
    ext: null,
    max: 1,
  };

  private readonly shapeBuffers: Float32Array[] = [];
  private readonly shapeNormals: Float32Array[] = [];
  private readonly sheetUv: Float32Array;

  constructor(
    manifest: StageManifest,
    rig: RigModel,
    images: LoadedImages,
    solver: PaperChainSolver,
    slots: ArtworkSlotManager,
  ) {
    this.manifest = manifest;
    this.rig = rig;
    this.images = images;
    this.solver = solver;
    this.slots = slots;

    const rows = rig.rows!;
    const poses = rig.poses!;
    const poseSpace = manifest.lighting.poseSpace!;
    this.rowCount = rows.length;
    const ch = this.channels;

    this.restMiddle = new Float32Array(this.rowCount * ch * 3);
    this.middle = new Float32Array(this.restMiddle.length);
    this.thick = new Float32Array(this.restMiddle.length * 2);
    this.normals = new Float32Array(this.thick.length);
    this.segments = new Int32Array(this.rowCount);
    const uvSingle = new Float32Array(this.rowCount * ch * 2);

    const poseStates = poses.map(() => new Float32Array(this.restMiddle.length));

    for (let r = 0; r < this.rowCount; r++) {
      const row = rows[r]!;
      const q = row[0]!;
      this.segments[r] = solver.locateSegment(q);
      for (let c = 0; c < ch; c++) {
        const t = c / (ch - 1);
        const left = t <= 0.5 ? 1 : 4;
        const right = left + 3;
        const u = t <= 0.5 ? t * 2 : (t - 0.5) * 2;
        const baseIdx = (r * ch + c) * 3;
        const uvIdx = (r * ch + c) * 2;
        for (let a = 0; a < 3; a++) {
          this.restMiddle[baseIdx + a] = mix(row[left + a]!, row[right + a]!, u);
        }
        for (let p = 0; p < poses.length; p++) {
          const pRow = poses[p]![r]!;
          for (let a = 0; a < 3; a++) {
            poseStates[p]![baseIdx + a] = mix(
              pRow[left - 1 + a]!,
              pRow[right - 1 + a]!,
              u,
            );
          }
        }
        uvSingle[uvIdx] = t;
        uvSingle[uvIdx + 1] = q;
      }
    }

    this.sheetUv = new Float32Array(uvSingle.length * 2);
    this.sheetUv.set(uvSingle, 0);
    this.sheetUv.set(uvSingle, uvSingle.length);

    this.sampleIds = poseSpace.railSampleQs.map((qTarget) => {
      let best = 0;
      let bestDist = Infinity;
      for (let r = 0; r < rows.length; r++) {
        const d = Math.abs(rows[r]![0]! - qTarget);
        if (d < bestDist) {
          bestDist = d;
          best = r;
        }
      }
      return best;
    });

    this.poseRails = poses.map((pose) => {
      const rail = new Float32Array(this.sampleIds.length * 2);
      for (let i = 0; i < this.sampleIds.length; i++) {
        const r = this.sampleIds[i]!;
        rail[i * 2] = pose[r]![4]!;
        rail[i * 2 + 1] = pose[r]![5]!;
      }
      return rail;
    });
    this.liveRail = new Float32Array(this.sampleIds.length * 2);

    for (const state of poseStates) {
      this.computeShell(state);
      this.shapeBuffers.push(this.thick.slice());
      this.shapeNormals.push(this.normals.slice());
    }
    this.middle.set(this.restMiddle);
    this.computeShell(this.middle);
  }

  private computeShell(center: Float32Array): void {
    const ch = this.channels;
    const rows = this.rowCount;
    const halfLen = center.length;
    const phys = this.manifest.physics;
    const baseThick = this.manifest.paper.thicknessAtDefaultGsmM;
    const frontBias = phys.solver === "inextensible-chain" ? phys.thicknessOffsetBias.front : 0.25;
    const backBias = phys.solver === "inextensible-chain" ? phys.thicknessOffsetBias.back : -0.75;

    for (let r = 0; r < rows; r++) {
      const rUp = Math.max(0, r - 1);
      const rDn = Math.min(rows - 1, r + 1);
      for (let c = 0; c < ch; c++) {
        const cL = Math.max(0, c - 1);
        const cR = Math.min(ch - 1, c + 1);
        const k = 3 * (r * ch + c);
        const l = 3 * (r * ch + cL);
        const h = 3 * (r * ch + cR);
        const up = 3 * (rUp * ch + c);
        const dn = 3 * (rDn * ch + c);

        const ax = center[h]! - center[l]!;
        const ay = center[h + 1]! - center[l + 1]!;
        const az = center[h + 2]! - center[l + 2]!;
        const bx = center[dn]! - center[up]!;
        const by = center[dn + 1]! - center[up + 1]!;
        const bz = center[dn + 2]! - center[up + 2]!;

        const nx = ay * bz - az * by;
        const ny = az * bx - ax * bz;
        const nz = ax * by - ay * bx;
        const inv = -1 / (Math.hypot(nx, ny, nz) || 1);

        const ux = nx * inv;
        const uy = ny * inv;
        const uz = nz * inv;

        this.normals[k] = ux;
        this.normals[k + 1] = uy;
        this.normals[k + 2] = uz;
        this.normals[halfLen + k] = -ux;
        this.normals[halfLen + k + 1] = -uy;
        this.normals[halfLen + k + 2] = -uz;

        this.thick[k] = center[k]! + baseThick * frontBias * ux;
        this.thick[k + 1] = center[k + 1]! + baseThick * frontBias * uy;
        this.thick[k + 2] = center[k + 2]! + baseThick * frontBias * uz;
        this.thick[halfLen + k] = center[k]! + baseThick * backBias * ux;
        this.thick[halfLen + k + 1] = center[k + 1]! + baseThick * backBias * uy;
        this.thick[halfLen + k + 2] = center[k + 2]! + baseThick * backBias * uz;
      }
    }
  }

  private createSimpleMesh(
    gl: WebGL2RenderingContext,
    positions: Float32Array,
    indices: Uint32Array,
    uv?: Float32Array,
    dynamic = false,
  ): IndexedVao {
    const vao = gl.createVertexArray();
    if (!vao) throw new Error("Failed to create VAO.");
    this.bag.vaos.push(vao);
    const posBuffer = createVertexBuffer(gl, vao, 0, positions, 3, dynamic, this.bag);
    createVertexBuffer(gl, vao, 1, positions, 3, false, this.bag);
    createVertexBuffer(
      gl,
      vao,
      2,
      uv ?? new Float32Array((positions.length / 3) * 2),
      2,
      false,
      this.bag,
    );
    createIndexBuffer(gl, vao, indices, this.bag);
    return { vao, posBuffer, count: indices.length };
  }

  rebuild(gl: WebGL2RenderingContext): void {
    this.bag = createResourceBag();
    this.aniso = getMaxAnisotropy(gl);

    const poseSpace = this.manifest.lighting.poseSpace!;
    const frontAtlas = this.slots.getPagedAtlasParams("front")!;
    const backAtlas = this.slots.getPagedAtlasParams("back")!;
    const irradGrid = this.manifest.assets.irradiance.grid ?? [3, 2];
    const recGrid = this.manifest.assets.receiverAtlas?.grid ?? [3, 2];

    this.program = compileProgram(
      gl,
      FOLDED_STRIP_VS,
      FOLDED_STRIP_FS,
      {
        FOLD_COUNT: poseSpace.foldCount,
        RAIL_SAMPLE_COUNT: poseSpace.railSampleQs.length,
        PROXY_LIGHT_COUNT: this.manifest.lighting.proxyLights.length,
        ATLAS_COLS: irradGrid[0],
        ATLAS_ROWS: irradGrid[1],
        RECEIVER_COLS: recGrid[0],
        RECEIVER_ROWS: recGrid[1],
        FRONT_GRID_ROWS: frontAtlas.rows,
        BACK_GRID_ROWS: backAtlas.rows,
      },
      this.bag,
    );

    gl.useProgram(this.program);
    const uNames = [
      "uLens", "uRoomLens", "uPhoto", "uWeightA", "uWeightB", "uZoneBlend", "uRail",
      "uHalfWidth", "uVisParams", "uProxyDirs", "uProxyWeights", "uMaterial",
      "uStudio", "uRoom", "uUnshadowed", "uReceivers", "uIrradiance", "uEdges",
      "uInkFront", "uInkBack", "uCleanRect", "uActiveRect", "uStockBounds",
      "uFrontIrradRect", "uBackIrradRect", "uReceiverTile", "uEdgeTile",
      "uEdgeNyquist", "uFrontSlotAtlas", "uBackSlotAtlas", "uResSheet",
      "uResReceiver", "uResBounds", "uLastQ", "uIrradianceScale", "uSheetWidth",
      "uDisplayRatio", "uRoomBlend", "uVibrancy", "uBackFlipU", "uCameraPos",
      "uFrontTintGain", "uBackTintGain", "uRimAlbedo", "uPaperSpec",
    ];
    this.uniforms = {};
    for (const name of uNames) {
      this.uniforms[name] = gl.getUniformLocation(this.program, name);
    }

    // Upload static plates & linear irradiance atlas (mipmap: false on baked.webp!)
    this.studioTex = createTexture2D(gl, this.images.studio, { srgb: true, mipmap: true }, this.aniso, this.bag);
    this.roomTex = createTexture2D(gl, this.images.room, { srgb: true, mipmap: true }, this.aniso, this.bag);
    this.unshadowedTex = createTexture2D(
      gl,
      this.images.unshadowed ?? this.images.studio,
      { srgb: true, mipmap: true },
      this.aniso,
      this.bag,
    );
    this.receiversTex = createTexture2D(
      gl,
      this.images.receivers ?? this.images.studio,
      { srgb: true, mipmap: false },
      this.aniso,
      this.bag,
    );
    this.irradTex = createTexture2D(
      gl,
      this.images.irradiance,
      { srgb: false, mipmap: false },
      this.aniso,
      this.bag,
    );
    this.edgesTex = createTexture2D(
      gl,
      this.images.edges ?? this.images.studio,
      { srgb: true, mipmap: true },
      this.aniso,
      this.bag,
    );

    this.slots.rebuildGlTextures(gl, this.aniso);

    // Bind static sampler units
    gl.uniform1i(this.uniforms.uStudio!, 0);
    gl.uniform1i(this.uniforms.uRoom!, 1);
    gl.uniform1i(this.uniforms.uUnshadowed!, 2);
    gl.uniform1i(this.uniforms.uReceivers!, 3);
    gl.uniform1i(this.uniforms.uIrradiance!, 4);
    gl.uniform1i(this.uniforms.uEdges!, 5);
    gl.uniform1i(this.uniforms.uInkFront!, 6);
    gl.uniform1i(this.uniforms.uInkBack!, 7);

    // Static uniforms from stage.json + rig/model.json
    gl.uniformMatrix4fv(this.uniforms.uLens!, false, new Float32Array(this.rig.projection));
    gl.uniformMatrix4fv(this.uniforms.uRoomLens!, false, new Float32Array(this.rig.roomProjection));

    const phys = this.manifest.physics;
    const sheetWidth = phys.solver === "inextensible-chain" ? phys.sheetWidthM : 0.104;
    gl.uniform1f(this.uniforms.uHalfWidth!, sheetWidth * 0.5);
    gl.uniform1f(this.uniforms.uSheetWidth!, sheetWidth);
    gl.uniform1f(this.uniforms.uLastQ!, this.rig.rows![this.rowCount - 1]![0]!);
    gl.uniform1f(this.uniforms.uIrradianceScale!, this.manifest.lighting.irradianceScale);
    gl.uniform3fv(this.uniforms.uCameraPos!, new Float32Array(this.rig.cameraPos));

    const vis = poseSpace.visibility;
    gl.uniform4f(
      this.uniforms.uVisParams!,
      vis.normalBiasM,
      vis.minDistanceM,
      vis.selfExcludeMarginQ,
      vis.ambientFloor,
    );

    const zoneBlend = new Float32Array(8);
    for (let i = 0; i < 4; i++) {
      const z = poseSpace.zones[Math.min(i, poseSpace.zones.length - 1)]!;
      zoneBlend[i * 2] = z.blendRangeQ[0];
      zoneBlend[i * 2 + 1] = z.blendRangeQ[1];
    }
    gl.uniform2fv(this.uniforms.uZoneBlend!, zoneBlend);

    const pDirs = new Float32Array(this.manifest.lighting.proxyLights.length * 3);
    const pWeights = new Float32Array(this.manifest.lighting.proxyLights.length);
    this.manifest.lighting.proxyLights.forEach((pl, idx) => {
      pDirs[idx * 3] = pl.direction[0];
      pDirs[idx * 3 + 1] = pl.direction[1];
      pDirs[idx * 3 + 2] = pl.direction[2];
      pWeights[idx] = pl.weight;
    });
    gl.uniform3fv(this.uniforms.uProxyDirs!, pDirs);
    gl.uniform1fv(this.uniforms.uProxyWeights!, pWeights);

    gl.uniform4fv(this.uniforms.uFrontIrradRect!, new Float32Array(poseSpace.irradianceUvPadding.frontRect));
    gl.uniform4fv(this.uniforms.uBackIrradRect!, new Float32Array(poseSpace.irradianceUvPadding.backRect));

    const rec = this.manifest.receiver!;
    gl.uniform4fv(this.uniforms.uCleanRect!, new Float32Array(rec.cleanRect));
    gl.uniform4fv(this.uniforms.uActiveRect!, new Float32Array(rec.activeRect));
    gl.uniform4fv(this.uniforms.uStockBounds!, new Float32Array(rec.bounds));

    const recDesc = this.manifest.assets.receiverAtlas;
    gl.uniform4f(
      this.uniforms.uReceiverTile!,
      recDesc?.tileSize?.[0] ?? 360,
      recDesc?.tileSize?.[1] ?? 144,
      recDesc?.gutterPx ?? 8,
      0,
    );
    const ea = rec.edgeAtlas;
    gl.uniform4f(
      this.uniforms.uEdgeTile!,
      ea?.tilePx[0] ?? 512,
      ea?.tilePx[1] ?? 224,
      ea?.gutterPx ?? 8,
      ea?.strataCount ?? 30,
    );
    gl.uniform2f(this.uniforms.uEdgeNyquist!, ea?.nyquistStart ?? 0.23, ea?.nyquistEnd ?? 0.55);

    gl.uniform4f(
      this.uniforms.uFrontSlotAtlas!,
      frontAtlas.tileW,
      frontAtlas.tileH,
      frontAtlas.gutter,
      frontAtlas.cols,
    );
    gl.uniform4f(
      this.uniforms.uBackSlotAtlas!,
      backAtlas.tileW,
      backAtlas.tileH,
      backAtlas.gutter,
      backAtlas.cols,
    );
    const anyBackFlip = this.manifest.slots.some((s) => s.face === "back" && s.uvMapping.flipU);
    gl.uniform1f(this.uniforms.uBackFlipU!, anyBackFlip ? 1.0 : 0.0);

    const rs = poseSpace.residualSheet;
    const rr = poseSpace.residualReceiver;
    gl.uniform4f(this.uniforms.uResSheet!, rs.expGain, rs.expMin, rs.expMax, rs.addGain);
    gl.uniform4f(this.uniforms.uResReceiver!, rr.expGain, rr.expMin, rr.expMax, rr.addGain);
    gl.uniform2f(this.uniforms.uResBounds!, rs.minShade, rr.maxOverFree);

    const paper = this.manifest.paper;
    gl.uniform3fv(this.uniforms.uRimAlbedo!, new Float32Array(paper.rimAlbedoLinear));
    gl.uniform4f(
      this.uniforms.uPaperSpec!,
      paper.specBase,
      paper.specShadeScale,
      paper.specFresnelStrength,
      paper.specFresnelPower,
    );

    // Build studio proxy VAOs
    this.studioObjs = this.rig.studioMeshes.map((m) => ({
      vao: this.createSimpleMesh(
        gl,
        Float32Array.from(m.positions),
        Uint32Array.from(m.indices),
      ),
      isRoom: m.role === "room",
    }));

    // Build folded stack enclosure VAO (top shadow receiver + 4 edge strata faces)
    this.pileVao = this.buildPileEnclosure(gl, sheetWidth * 0.5);

    // Build dynamic double-sided accordion sheet VAO
    const vertCount = this.rowCount * this.channels;
    const skin = buildGridIndices(this.rowCount, this.channels);
    const back = skin.map((i) => i + vertCount);
    for (let i = 0; i < back.length; i += 3) {
      const tmp = back[i]!;
      back[i] = back[i + 2]!;
      back[i + 2] = tmp;
    }
    const rim: number[] = [];
    const addRim = (a: number, b: number) => {
      rim.push(a, b, a + vertCount, b + vertCount, a + vertCount, b);
    };
    for (let r = 0; r < this.rowCount - 1; r++) {
      addRim(r * this.channels, (r + 1) * this.channels);
      addRim((r + 2) * this.channels - 1, (r + 1) * this.channels - 1);
    }
    for (let c = 0; c < this.channels - 1; c++) {
      addRim(c + 1, c);
      addRim((this.rowCount - 1) * this.channels + c, (this.rowCount - 1) * this.channels + c + 1);
    }
    this.skinCount = skin.length;
    this.backCount = back.length;
    this.rimCount = rim.length;

    const allIdx = new Uint32Array(skin.length + back.length + rim.length);
    allIdx.set(skin, 0);
    allIdx.set(back, skin.length);
    allIdx.set(rim, skin.length + back.length);

    this.sheetVao = this.createSimpleMesh(gl, this.thick, allIdx, this.sheetUv, true);
    this.sheetNormalBuf = createVertexBuffer(gl, this.sheetVao.vao, 3, this.normals, 3, true, this.bag);
    const { refA, refB } = buildReferenceAttributes(
      this.shapeBuffers,
      this.shapeNormals,
      this.sheetUv,
      this.poseRails,
      sheetWidth * 0.5,
      poseSpace,
      this.manifest.lighting.proxyLights,
      false,
    );
    createVertexBuffer(gl, this.sheetVao.vao, 4, refA, 3, false, this.bag);
    createVertexBuffer(gl, this.sheetVao.vao, 5, refB, 3, false, this.bag);
  }

  private buildPileEnclosure(gl: WebGL2RenderingContext, halfW: number): IndexedVao {
    const [y0, y1, z0] = this.manifest.receiver!.bounds;
    const top = this.rig.stockTop!;
    const nx = 33;
    const ny = top[0]!.length;

    const heightAt = (cross: number, row: number): number => {
      const part = cross < 0.5 ? 0 : 1;
      const t = cross * 2 - part;
      return mix(top[part]![row]!, top[part + 1]![row]!, t);
    };

    const pts: number[] = [];
    const indices: number[] = [];
    const norms: number[] = [];
    const uv: number[] = [];

    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const u = i / (nx - 1);
        const v = j / (ny - 1);
        pts.push(mix(-halfW, halfW, u), mix(y0, y1, v), heightAt(u, j));
        norms.push(0, 0, 1);
        uv.push(1, 0);
      }
    }
    indices.push(...buildGridIndices(ny, nx));

    const addQuad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3, n: Vec3) => {
      const start = pts.length / 3;
      pts.push(...a, ...b, ...c, ...d);
      indices.push(start, start + 1, start + 2, start + 2, start + 1, start + 3);
      for (let k = 0; k < 4; k++) {
        norms.push(...n);
        uv.push(0, Math.abs(n[0]));
      }
    };

    for (const [row, y, n] of [
      [0, y0, [0, -1, 0] as Vec3],
      [ny - 1, y1, [0, 1, 0] as Vec3],
    ] as const) {
      for (let i = 0; i < 2; i++) {
        const ax = i * halfW - halfW;
        const bx = ax + halfW;
        addQuad([ax, y, z0], [bx, y, z0], [ax, y, heightAt(i / 2, row)], [bx, y, heightAt((i + 1) / 2, row)], n);
      }
    }

    for (const [cross, sideX, n] of [
      [0, -halfW, [-1, 0, 0] as Vec3],
      [1, halfW, [1, 0, 0] as Vec3],
    ] as const) {
      for (let j = 0; j < ny - 1; j++) {
        const ay = mix(y0, y1, j / (ny - 1));
        const by = mix(y0, y1, (j + 1) / (ny - 1));
        addQuad([sideX, ay, z0], [sideX, by, z0], [sideX, ay, heightAt(cross, j)], [sideX, by, heightAt(cross, j + 1)], n);
      }
    }

    const posArr = Float32Array.from(pts);
    const normArr = Float32Array.from(norms);
    const uvArr = Float32Array.from(uv);
    const obj = this.createSimpleMesh(gl, posArr, Uint32Array.from(indices), uvArr, false);
    createVertexBuffer(gl, obj.vao, 3, normArr, 3, false, this.bag);

    const { refA, refB } = buildReferenceAttributes(
      [posArr],
      [normArr],
      uvArr,
      this.poseRails,
      halfW,
      this.manifest.lighting.poseSpace!,
      this.manifest.lighting.proxyLights,
      true,
    );
    createVertexBuffer(gl, obj.vao, 4, refA, 3, false, this.bag);
    createVertexBuffer(gl, obj.vao, 5, refB, 3, false, this.bag);
    return obj;
  }

  projectHeroPoint(x: number, y: number, z: number): [number, number] {
    const M = this.rig.projection;
    const w = M[3] * x + M[7] * y + M[11] * z + M[15];
    return [
      ((M[0] * x + M[4] * y + M[8] * z + M[12]) / w + 1) * 0.5,
      (1 - (M[1] * x + M[5] * y + M[9] * z + M[13]) / w) * 0.5,
    ];
  }

  pickSheetAtPlateUv(u: number, v: number): { q: number; across: number; dist: number } | null {
    const rows = this.rig.rows!;
    const halfW = this.manifest.physics.solver === "inextensible-chain" ? this.manifest.physics.sheetWidthM * 0.5 : 0.052;
    const aspect = this.manifest.camera.baseAspect;
    let bestDist = Infinity;
    let best: { q: number; across: number; dist: number } | null = null;

    for (let r = 0; r < rows.length; r++) {
      const q = rows[r]![0]!;
      const p = this.solver.sample(q);
      const l = this.projectHeroPoint(-halfW, p[0], p[1]);
      const h = this.projectHeroPoint(halfW, p[0], p[1]);
      const dx = h[0] - l[0];
      const f = Math.abs(dx) > 1e-6 ? clamp((u - l[0]) / dx, 0, 1) : 0.5;
      const dist = Math.hypot((u - mix(l[0], h[0], f)) * aspect, v - mix(l[1], h[1], f));
      // When two folded panels overlap closely on the stack, prefer the upper visible layer
      const preferUpper = best !== null && Math.abs(dist - bestDist) < 0.006 && q < best.q;
      if (dist < bestDist - 0.006 || preferUpper || best === null) {
        if (dist < bestDist || preferUpper) {
          bestDist = Math.min(bestDist, dist);
          best = { q, across: f * 2 - 1, dist };
        }
      }
    }
    return best && best.dist < 0.085 ? best : null;
  }

  draw(
    gl: WebGL2RenderingContext,
    w: number,
    h: number,
    dprRatio: number,
    cameraRig: CameraRig,
    aspectOverride: OutputAspect,
    stock: StockPreset,
    vibrancy: number,
  ): number {
    if (!this.program || !this.sheetVao || !this.pileVao) return 0;

    this.slots.uploadDirty(gl, this.aniso);
    gl.useProgram(this.program);

    const textures = [
      this.studioTex,
      this.roomTex,
      this.unshadowedTex,
      this.receiversTex,
      this.irradTex,
      this.edgesTex,
      this.slots.getPagedTexture("front"),
      this.slots.getPagedTexture("back"),
    ];
    for (let i = 0; i < textures.length; i++) {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, textures[i]!);
    }

    const photo = cameraRig.getPhotoUniform(w, h, aspectOverride);
    gl.uniform4f(this.uniforms.uPhoto!, photo[0], photo[1], photo[2], photo[3]);
    gl.uniform1f(this.uniforms.uDisplayRatio!, dprRatio);
    gl.uniform1f(this.uniforms.uRoomBlend!, cameraRig.currentRoomBlend);
    gl.uniform1f(this.uniforms.uVibrancy!, vibrancy);
    gl.uniform3fv(this.uniforms.uFrontTintGain!, new Float32Array(stock.frontGain));
    gl.uniform3fv(this.uniforms.uBackTintGain!, new Float32Array(stock.backGain));

    // Evaluate developable ruling rails (left, center, right) then affine-interpolate across width
    const rows = this.rig.rows!;
    const ch = this.channels;
    const mid = (ch - 1) >> 1;
    for (let r = 0; r < this.rowCount; r++) {
      const q = rows[r]![0]!;
      const seg = this.segments[r]!;
      const base = r * ch * 3;
      for (const c of [0, mid, ch - 1]) {
        const k = base + c * 3;
        this.solver.vertexInto(
          q,
          this.restMiddle[k]!,
          this.restMiddle[k + 1]!,
          this.restMiddle[k + 2]!,
          seg,
          this.middle,
          k,
        );
      }
      for (let c = 1; c < ch - 1; c++) {
        if (c === mid) continue;
        const from = base + (c < mid ? 0 : mid) * 3;
        const t = (c % mid) / mid;
        for (let a = 0; a < 3; a++) {
          this.middle[base + c * 3 + a] = mix(
            this.middle[from + a]!,
            this.middle[from + mid * 3 + a]!,
            t,
          );
        }
      }
    }

    for (let i = 0; i < this.sampleIds.length; i++) {
      const k = (this.sampleIds[i]! * ch + mid) * 3;
      this.liveRail[i * 2] = this.middle[k + 1]!;
      this.liveRail[i * 2 + 1] = this.middle[k + 2]!;
    }

    const ps = this.manifest.lighting.poseSpace!;
    for (let z = 0; z < 4; z++) {
      const zone = ps.zones[Math.min(z, ps.zones.length - 1)]!;
      computePoseWeights(
        this.liveRail,
        this.poseRails,
        zone.rangeIndices[0] * 2,
        zone.rangeIndices[1] * 2 + 2,
        ps.softmax.minVarianceM2,
        ps.softmax.relativeScale,
        this.tmpWeights6,
      );
      this.weightsA[z * 3] = this.tmpWeights6[0]!;
      this.weightsA[z * 3 + 1] = this.tmpWeights6[1]!;
      this.weightsA[z * 3 + 2] = this.tmpWeights6[2]!;
      this.weightsB[z * 3] = this.tmpWeights6[3]!;
      this.weightsB[z * 3 + 1] = this.tmpWeights6[4]!;
      this.weightsB[z * 3 + 2] = this.tmpWeights6[5]!;
    }

    gl.uniform3fv(this.uniforms.uWeightA!, this.weightsA);
    gl.uniform3fv(this.uniforms.uWeightB!, this.weightsB);
    gl.uniform2fv(this.uniforms.uRail!, this.liveRail);

    gl.viewport(0, 0, w, h);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.clearColor(0.67, 0.673, 0.668, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    let drawCalls = 0;
    for (const obj of this.studioObjs) {
      gl.uniform1i(this.uniforms.uMaterial!, obj.isRoom ? 3 : 0);
      gl.bindVertexArray(obj.vao.vao);
      gl.drawElements(gl.TRIANGLES, obj.vao.count, gl.UNSIGNED_INT, 0);
      drawCalls++;
    }

    // Offset stack top slightly in depth to eliminate any Z-fighting under resting fold
    gl.enable(gl.POLYGON_OFFSET_FILL);
    gl.polygonOffset(1.0, 1.0);
    gl.uniform1i(this.uniforms.uMaterial!, 1);
    gl.bindVertexArray(this.pileVao.vao);
    gl.drawElements(gl.TRIANGLES, this.pileVao.count, gl.UNSIGNED_INT, 0);
    gl.disable(gl.POLYGON_OFFSET_FILL);
    drawCalls++;

    this.computeShell(this.middle);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sheetVao.posBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.thick);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sheetNormalBuf!);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.normals);

    gl.bindVertexArray(this.sheetVao.vao);
    gl.enable(gl.CULL_FACE);
    gl.cullFace(gl.BACK);

    gl.uniform1i(this.uniforms.uMaterial!, 2);
    gl.drawElements(gl.TRIANGLES, this.skinCount, gl.UNSIGNED_INT, 0);
    drawCalls++;

    gl.uniform1i(this.uniforms.uMaterial!, 5);
    gl.drawElements(gl.TRIANGLES, this.backCount, gl.UNSIGNED_INT, this.skinCount * 4);
    drawCalls++;

    gl.disable(gl.CULL_FACE);
    gl.uniform1i(this.uniforms.uMaterial!, 4);
    gl.drawElements(
      gl.TRIANGLES,
      this.rimCount,
      gl.UNSIGNED_INT,
      (this.skinCount + this.backCount) * 4,
    );
    drawCalls++;

    return drawCalls;
  }

  dispose(gl: WebGL2RenderingContext | null): void {
    if (gl) destroyGlResources(gl, this.bag);
    this.program = null;
    this.studioObjs = [];
    this.pileVao = null;
    this.sheetVao = null;
  }
}

class FramedGalleryRenderer {
  private readonly manifest: StageManifest;
  private readonly rig: RigModel;
  private readonly images: LoadedImages;
  private readonly parallax: RigidParallaxSolver;
  private readonly slots: ArtworkSlotManager;

  private bag: GlResourceBag = createResourceBag();
  private plateProg: WebGLProgram | null = null;
  private printProg: WebGLProgram | null = null;
  private glazeProg: WebGLProgram | null = null;

  private plateVaos: Array<{ vao: WebGLVertexArrayObject; count: number; isRabbet: boolean }> = [];
  private frameVaos: Array<{
    slotId: string;
    index: number;
    normal: Vec3;
    glazeQuad: [Vec3, Vec3, Vec3, Vec3];
    printVao: WebGLVertexArrayObject;
    glazeVao: WebGLVertexArrayObject;
  }> = [];
  private lastViewProj: Float32Array | null = null;

  private studioTex: WebGLTexture | null = null;
  private roomTex: WebGLTexture | null = null;
  private irradTex: WebGLTexture | null = null;
  private glazeTex: WebGLTexture | null = null;
  private aniso: { ext: EXT_texture_filter_anisotropic | null; max: number } = {
    ext: null,
    max: 1,
  };

  private worldSpan: [number, number, number, number] = [-0.85, 1.7, 1.05, 0.8];

  constructor(
    manifest: StageManifest,
    rig: RigModel,
    images: LoadedImages,
    parallax: RigidParallaxSolver,
    slots: ArtworkSlotManager,
  ) {
    this.manifest = manifest;
    this.rig = rig;
    this.images = images;
    this.parallax = parallax;
    this.slots = slots;

    if (rig.frames && rig.frames.length > 0) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const f of rig.frames) {
        for (const pt of f.glazeQuad) {
          if (pt[0] < minX) minX = pt[0];
          if (pt[0] > maxX) maxX = pt[0];
          if (pt[2] < minZ) minZ = pt[2];
          if (pt[2] > maxZ) maxZ = pt[2];
        }
      }
      this.worldSpan = [minX, Math.max(0.01, maxX - minX), minZ, Math.max(0.01, maxZ - minZ)];
    }
  }

  private buildQuadVao(
    gl: WebGL2RenderingContext,
    quad: [Vec3, Vec3, Vec3, Vec3],
    uvs: [[number, number], [number, number], [number, number], [number, number]],
  ): WebGLVertexArrayObject {
    const vao = gl.createVertexArray();
    if (!vao) throw new Error("Failed to create quad VAO.");
    this.bag.vaos.push(vao);
    const pos = new Float32Array([
      ...quad[0], ...quad[1], ...quad[2], ...quad[3],
    ]);
    const uv = new Float32Array([
      ...uvs[0], ...uvs[1], ...uvs[2], ...uvs[3],
    ]);
    createVertexBuffer(gl, vao, 0, pos, 3, false, this.bag);
    createVertexBuffer(gl, vao, 1, uv, 2, false, this.bag);
    createIndexBuffer(gl, vao, new Uint32Array([0, 1, 2, 0, 2, 3]), this.bag);
    return vao;
  }

  rebuild(gl: WebGL2RenderingContext): void {
    this.bag = createResourceBag();
    this.aniso = getMaxAnisotropy(gl);

    this.plateProg = compileProgram(gl, GALLERY_PLATE_VS, GALLERY_PLATE_FS, undefined, this.bag);
    this.printProg = compileProgram(gl, GALLERY_PRINT_VS, GALLERY_PRINT_FS, undefined, this.bag);
    this.glazeProg = compileProgram(gl, GALLERY_GLAZE_VS, GALLERY_GLAZE_FS, undefined, this.bag);

    this.studioTex = createTexture2D(gl, this.images.studio, { srgb: true, mipmap: true }, this.aniso, this.bag);
    this.roomTex = createTexture2D(gl, this.images.room, { srgb: true, mipmap: true }, this.aniso, this.bag);
    this.irradTex = createTexture2D(gl, this.images.irradiance, { srgb: false, mipmap: false }, this.aniso, this.bag);
    this.glazeTex = createTexture2D(
      gl,
      this.images.glazeRefl ?? this.images.room,
      { srgb: true, mipmap: true },
      this.aniso,
      this.bag,
    );

    this.slots.rebuildGlTextures(gl, this.aniso);

    this.plateVaos = [];
    for (const m of this.rig.studioMeshes) {
      const vao = gl.createVertexArray()!;
      this.bag.vaos.push(vao);
      createVertexBuffer(gl, vao, 0, Float32Array.from(m.positions), 3, false, this.bag);
      createIndexBuffer(gl, vao, Uint32Array.from(m.indices), this.bag);
      this.plateVaos.push({ vao, count: m.indices.length, isRabbet: false });
    }

    this.frameVaos = [];
    const frames = this.rig.frames ?? [];
    for (let i = 0; i < frames.length; i++) {
      const f = frames[i]!;
      const rVao = gl.createVertexArray()!;
      this.bag.vaos.push(rVao);
      createVertexBuffer(gl, rVao, 0, Float32Array.from(f.rabbetMesh.positions), 3, false, this.bag);
      createIndexBuffer(gl, rVao, Uint32Array.from(f.rabbetMesh.indices), this.bag);
      this.plateVaos.push({ vao: rVao, count: f.rabbetMesh.indices.length, isRabbet: true });

      this.frameVaos.push({
        slotId: f.slotId,
        index: i,
        normal: f.normal,
        glazeQuad: f.glazeQuad,
        printVao: this.buildQuadVao(gl, f.printQuad, f.printUv),
        glazeVao: this.buildQuadVao(gl, f.glazeQuad, f.printUv),
      });
    }
  }

  private projectToScreen(pt: Vec3, vp: Float32Array): [number, number] {
    const x = pt[0];
    const y = pt[1];
    const z = pt[2];
    const w = vp[3]! * x + vp[7]! * y + vp[11]! * z + vp[15]!;
    const invW = Math.abs(w) > 1e-6 ? 1 / w : 1;
    const ndcX = (vp[0]! * x + vp[4]! * y + vp[8]! * z + vp[12]!) * invW;
    const ndcY = (vp[1]! * x + vp[5]! * y + vp[9]! * z + vp[13]!) * invW;
    return [ndcX * 0.5 + 0.5, 0.5 - ndcY * 0.5];
  }

  private getActiveViewProj(w: number, h: number, cameraRig: CameraRig): Float32Array {
    if (this.lastViewProj) return this.lastViewProj;
    return cameraRig.getShiftedViewProj(w, h, this.parallax.x, this.parallax.y, "viewport").viewProj;
  }

  getFrameScreenRects(w: number, h: number, cameraRig: CameraRig): FrameScreenRect[] {
    const frames = this.rig.frames ?? [];
    const vp = this.getActiveViewProj(w, h, cameraRig);
    const summaries = this.slots.getSummaries();
    return frames.map((f, index) => {
      let minX = Infinity;
      let maxX = -Infinity;
      let minY = Infinity;
      let maxY = -Infinity;
      for (const pt of f.glazeQuad) {
        const [sx, sy] = this.projectToScreen(pt, vp);
        if (sx < minX) minX = sx;
        if (sx > maxX) maxX = sx;
        if (sy < minY) minY = sy;
        if (sy > maxY) maxY = sy;
      }
      const label = summaries.find((s) => s.id === f.slotId)?.label ?? f.slotId;
      return {
        slotId: f.slotId,
        index,
        label,
        x: minX * w,
        y: minY * h,
        width: Math.max(0, maxX - minX) * w,
        height: Math.max(0, maxY - minY) * h,
      };
    });
  }

  pickFrameAtScreen(
    normX: number,
    normY: number,
    w: number,
    h: number,
    cameraRig: CameraRig,
  ): { slotId: string; index: number } | null {
    const frames = this.rig.frames ?? [];
    const vp = this.getActiveViewProj(w, h, cameraRig);
    const pointInTri = (
      px: number,
      py: number,
      a: [number, number],
      b: [number, number],
      c: [number, number],
    ): boolean => {
      const d1 = (px - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (py - b[1]);
      const d2 = (px - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (py - c[1]);
      const d3 = (px - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (py - a[1]);
      const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
      const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
      return !(hasNeg && hasPos);
    };

    for (let i = 0; i < frames.length; i++) {
      const f = frames[i]!;
      const q = f.glazeQuad;
      const p0 = this.projectToScreen(q[0], vp);
      const p1 = this.projectToScreen(q[1], vp);
      const p2 = this.projectToScreen(q[2], vp);
      const p3 = this.projectToScreen(q[3], vp);
      if (pointInTri(normX, normY, p0, p1, p2) || pointInTri(normX, normY, p0, p2, p3)) {
        return { slotId: f.slotId, index: i };
      }
    }
    return null;
  }

  computeFocusPan(slotId: string, w: number, h: number, cameraRig: CameraRig): { zoom: number; panX: number; panY: number } {
    const frames = this.rig.frames ?? [];
    const frame = frames.find((f) => f.slotId === slotId);
    if (!frame) return { zoom: 1.55, panX: 0, panY: 0 };
    // Compute neutral hero projection of frame center to pan smoothly onto it
    const cx = (frame.glazeQuad[0][0] + frame.glazeQuad[1][0] + frame.glazeQuad[2][0] + frame.glazeQuad[3][0]) * 0.25;
    const cy = (frame.glazeQuad[0][1] + frame.glazeQuad[1][1] + frame.glazeQuad[2][1] + frame.glazeQuad[3][1]) * 0.25;
    const cz = (frame.glazeQuad[0][2] + frame.glazeQuad[1][2] + frame.glazeQuad[2][2] + frame.glazeQuad[3][2]) * 0.25;
    const tempRig = new CameraRig(this.manifest.camera);
    const { viewProj } = tempRig.getShiftedViewProj(w, h, 0, 0, "viewport");
    const [sx, sy] = this.projectToScreen([cx, cy, cz], viewProj);
    const ndcX = sx * 2 - 1;
    const ndcY = 1 - sy * 2;
    const zoom = 1.62;
    return {
      zoom,
      panX: clamp(ndcX * 0.5 * zoom, -0.68, 0.68),
      panY: clamp(ndcY * 0.5 * zoom, -0.35, 0.35),
    };
  }

  draw(
    gl: WebGL2RenderingContext,
    w: number,
    h: number,
    cameraRig: CameraRig,
    aspectOverride: OutputAspect,
    glazeIntensity: number,
    vibrancy: number,
    hoveredFrameIndex = -1,
  ): number {
    if (!this.plateProg || !this.printProg || !this.glazeProg) return 0;

    this.slots.uploadDirty(gl, this.aniso);

    const { viewProj, eyePos, roomBlend } = cameraRig.getShiftedViewProj(
      w,
      h,
      this.parallax.x,
      this.parallax.y,
      aspectOverride,
    );
    if (aspectOverride === "viewport") {
      this.lastViewProj = viewProj;
    }

    gl.viewport(0, 0, w, h);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    gl.clearColor(0.66, 0.663, 0.658, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    let drawCalls = 0;

    // 1. Concrete wall, matte-black aluminum frame bars, and recessed inner rabbets
    gl.useProgram(this.plateProg);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.studioTex!);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.roomTex!);
    gl.uniform1i(gl.getUniformLocation(this.plateProg, "uStudio"), 0);
    gl.uniform1i(gl.getUniformLocation(this.plateProg, "uRoom"), 1);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.plateProg, "uViewProj"), false, viewProj);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.plateProg, "uHeroLens"), false, new Float32Array(this.rig.projection));
    gl.uniformMatrix4fv(gl.getUniformLocation(this.plateProg, "uWideLens"), false, new Float32Array(this.rig.roomProjection));
    gl.uniform1f(gl.getUniformLocation(this.plateProg, "uRoomBlend"), roomBlend);
    gl.uniform1f(gl.getUniformLocation(this.plateProg, "uFrameDepth"), this.manifest.glazing?.frameDepthM ?? 0.028);

    const uIsRabbet = gl.getUniformLocation(this.plateProg, "uIsRabbet");
    for (const p of this.plateVaos) {
      gl.uniform1i(uIsRabbet, p.isRabbet ? 1 : 0);
      gl.bindVertexArray(p.vao);
      gl.drawElements(gl.TRIANGLES, p.count, gl.UNSIGNED_INT, 0);
      drawCalls++;
    }

    // 2. Recessed archival prints with inner-rabbet irradiance vignette
    gl.useProgram(this.printProg);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.irradTex!);
    gl.uniform1i(gl.getUniformLocation(this.printProg, "uArtwork"), 0);
    gl.uniform1i(gl.getUniformLocation(this.printProg, "uIrradiance"), 1);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.printProg, "uViewProj"), false, viewProj);

    const irradDesc = this.manifest.assets.irradiance;
    gl.uniform3f(
      gl.getUniformLocation(this.printProg, "uIrradTile"),
      irradDesc.tileSize?.[0] ?? 256,
      irradDesc.tileSize?.[1] ?? 360,
      irradDesc.gutterPx ?? 8,
    );
    gl.uniform1f(gl.getUniformLocation(this.printProg, "uFrameCount"), Math.max(1, this.frameVaos.length));
    gl.uniform1f(gl.getUniformLocation(this.printProg, "uIrradianceScale"), this.manifest.lighting.irradianceScale);
    gl.uniform3fv(gl.getUniformLocation(this.printProg, "uEyePos"), new Float32Array(eyePos));
    const paper = this.manifest.paper;
    gl.uniform4f(
      gl.getUniformLocation(this.printProg, "uPaperSpec"),
      paper.specBase,
      paper.specShadeScale,
      paper.specFresnelStrength,
      paper.specFresnelPower,
    );
    gl.uniform1f(gl.getUniformLocation(this.printProg, "uVibrancy"), vibrancy);

    const uFrameIdx = gl.getUniformLocation(this.printProg, "uFrameIndex");
    const uNormal = gl.getUniformLocation(this.printProg, "uNormal");
    for (const f of this.frameVaos) {
      const tex = this.slots.getDedicatedTexture(f.slotId);
      if (!tex) continue;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1f(uFrameIdx, f.index);
      gl.uniform3fv(uNormal, new Float32Array(f.normal));
      gl.bindVertexArray(f.printVao);
      gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_INT, 0);
      drawCalls++;
    }

    // 3. Recessed glazing panes with continuous Schlick-Fresnel reflection + hover highlight
    if ((glazeIntensity > 0.001 || hoveredFrameIndex >= 0) && this.manifest.glazing) {
      const gz = this.manifest.glazing;
      gl.useProgram(this.glazeProg);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.glazeTex!);
      gl.uniform1i(gl.getUniformLocation(this.glazeProg, "uGlazeRefl"), 0);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.glazeProg, "uViewProj"), false, viewProj);
      gl.uniform3fv(gl.getUniformLocation(this.glazeProg, "uEyePos"), new Float32Array(eyePos));
      gl.uniform1f(gl.getUniformLocation(this.glazeProg, "uGlazeIor"), gz.ior);
      gl.uniform1f(gl.getUniformLocation(this.glazeProg, "uGlazeIntensity"), glazeIntensity);
      gl.uniform1f(gl.getUniformLocation(this.glazeProg, "uParallaxGain"), gz.parallaxGain);
      gl.uniform3fv(gl.getUniformLocation(this.glazeProg, "uGlazeTint"), new Float32Array(gz.tintLinear));
      gl.uniform4fv(gl.getUniformLocation(this.glazeProg, "uWorldSpan"), new Float32Array(this.worldSpan));
      gl.uniform2f(gl.getUniformLocation(this.glazeProg, "uParallaxShift"), this.parallax.x, this.parallax.y);

      const uGNormal = gl.getUniformLocation(this.glazeProg, "uNormal");
      const uHoverBoost = gl.getUniformLocation(this.glazeProg, "uHoverBoost");
      for (const f of this.frameVaos) {
        gl.uniform3fv(uGNormal, new Float32Array(f.normal));
        gl.uniform1f(uHoverBoost, f.index === hoveredFrameIndex ? 1.0 : 0.0);
        gl.bindVertexArray(f.glazeVao);
        gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_INT, 0);
        drawCalls++;
      }

      gl.depthMask(true);
      gl.disable(gl.BLEND);
    }

    return drawCalls;
  }

  dispose(gl: WebGL2RenderingContext | null): void {
    if (gl) destroyGlResources(gl, this.bag);
    this.plateProg = null;
    this.printProg = null;
    this.glazeProg = null;
    this.plateVaos = [];
    this.frameVaos = [];
  }
}

export async function createStage(
  container: HTMLElement,
  stageUrl: string,
  options: CreateStageOptions = {},
): Promise<StageController> {
  const manifestUrl = new URL(stageUrl, window.location.href);
  let transferBytes = 0;

  const manifestRes = await fetchJsonWithSize<unknown>(manifestUrl.href);
  transferBytes += manifestRes.bytes;
  const manifest = assertStageManifest(manifestRes.data);

  const rigUrl = new URL(manifest.assets.rig, manifestUrl);
  const rigRes = await fetchJsonWithSize<unknown>(rigUrl.href);
  transferBytes += rigRes.bytes;
  const rig = assertRigModel(rigRes.data, manifest.kind);

  const loadOptional = async (rel?: string): Promise<HTMLImageElement | undefined> => {
    if (!rel) return undefined;
    const res = await fetchImageWithSize(new URL(rel, manifestUrl).href);
    transferBytes += res.bytes;
    return res.image;
  };

  const [studio, room, irradiance, unshadowed, receivers, edges, glazeRefl] = await Promise.all([
    fetchImageWithSize(new URL(manifest.assets.studioPlate.path, manifestUrl).href).then((r) => {
      transferBytes += r.bytes;
      return r.image;
    }),
    fetchImageWithSize(new URL(manifest.assets.roomPlate.path, manifestUrl).href).then((r) => {
      transferBytes += r.bytes;
      return r.image;
    }),
    fetchImageWithSize(new URL(manifest.assets.irradiance.path, manifestUrl).href).then((r) => {
      transferBytes += r.bytes;
      return r.image;
    }),
    loadOptional(manifest.assets.unshadowedPlate?.path),
    loadOptional(manifest.assets.receiverAtlas?.path),
    loadOptional(manifest.assets.edgeAtlas?.path),
    loadOptional(manifest.assets.glazeReflection?.path),
  ]);

  const uniqueDefaultPaths = Array.from(
    new Set(
      manifest.slots
        .map((s) => s.defaultDemoPreset.imagePath)
        .filter((p): p is string => typeof p === "string" && p.length > 0),
    ),
  );
  const loadedDefaultByPath = new Map<string, HTMLImageElement>();
  await Promise.all(
    uniqueDefaultPaths.map(async (relPath) => {
      const res = await fetchImageWithSize(new URL(relPath, manifestUrl).href);
      transferBytes += res.bytes;
      loadedDefaultByPath.set(relPath, res.image);
    }),
  );
  const defaultImages = new Map<string, HTMLImageElement>();
  for (const slot of manifest.slots) {
    const p = slot.defaultDemoPreset.imagePath;
    if (p) {
      const img = loadedDefaultByPath.get(p);
      if (img) defaultImages.set(slot.id, img);
    }
  }

  const images: LoadedImages = {
    studio,
    room,
    irradiance,
    unshadowed,
    receivers,
    edges,
    glazeRefl,
  };

  // Prepare DOM container + WebGL2 canvas + hidden 2D fallback canvas
  container.replaceChildren();
  container.style.position = "relative";
  container.style.overflow = "hidden";
  container.tabIndex = 0;
  container.setAttribute("role", "application");
  container.setAttribute(
    "aria-label",
    `${manifest.title} interactive 3D mockup stage. Use arrow keys to interact, R to reset.`,
  );

  const glCanvas = document.createElement("canvas");
  const fbCanvas = document.createElement("canvas");
  for (const c of [glCanvas, fbCanvas]) {
    c.style.position = "absolute";
    c.style.inset = "0";
    c.style.width = "100%";
    c.style.height = "100%";
    c.style.display = "block";
    c.style.touchAction = "none";
  }
  fbCanvas.style.visibility = "hidden";
  container.append(glCanvas, fbCanvas);

  let gl: WebGL2RenderingContext | null = options.forceFallback2d
    ? null
    : glCanvas.getContext("webgl2", {
        alpha: false,
        antialias: true,
        depth: true,
        powerPreference: "high-performance",
        preserveDrawingBuffer: false,
      });

  const maxTexSize = gl ? Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096 : 2048;
  let currentStock: PaperStockId = "natural";
  let currentTone: ToneStyle = "agx";
  let glazeIntensity = manifest.glazing?.defaultIntensity ?? 0.38;

  const slotManager = new ArtworkSlotManager(
    manifest.slots,
    Math.min(4096, maxTexSize),
    STOCK_PRESETS[currentStock].frontHex,
    STOCK_PRESETS[currentStock].backHex,
    defaultImages,
  );
  const cameraRig = new CameraRig(manifest.camera);
  const fallback2d = new Fallback2DRenderer(fbCanvas);

  let chainSolver: PaperChainSolver | null = null;
  let parallaxSolver: RigidParallaxSolver | null = null;
  let stripRenderer: FoldedStripRenderer | null = null;
  let galleryRenderer: FramedGalleryRenderer | null = null;

  if (manifest.physics.solver === "inextensible-chain") {
    chainSolver = new PaperChainSolver(
      { rows: rig.rows!, bed: rig.bed },
      manifest.physics,
      manifest.paper.defaultGsm,
    );
    stripRenderer = new FoldedStripRenderer(manifest, rig, images, chainSolver, slotManager);
  } else {
    parallaxSolver = new RigidParallaxSolver(manifest.physics);
    galleryRenderer = new FramedGalleryRenderer(manifest, rig, images, parallaxSolver, slotManager);
  }

  let backend: "webgl2" | "canvas2d" = gl ? "webgl2" : "canvas2d";
  let contextLost = false;
  if (gl) {
    try {
      stripRenderer?.rebuild(gl);
      galleryRenderer?.rebuild(gl);
    } catch {
      gl = null;
      backend = "canvas2d";
    }
  }

  const syncCanvasVisibility = () => {
    const use2d = backend === "canvas2d" || contextLost || !gl;
    glCanvas.style.visibility = use2d ? "hidden" : "visible";
    fbCanvas.style.visibility = use2d ? "visible" : "hidden";
  };
  syncCanvasVisibility();

  const reducedQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  let reducedMotion = reducedQuery.matches;
  let isIntersecting = true;
  let disposed = false;
  let isRecording = false;
  let rafId = 0;
  let rafCount = 0;
  let lastFrameMs = 0;
  let lastDrawCalls = 0;
  let dirtyPaint = false;
  let selectedFold = 3;
  let hoveredFrameIndex = -1;
  let focusedFrameSlotId: string | null = null;
  let galleryPointerDown: { id: number; x: number; y: number } | null = null;

  const isPhysicsSleeping = (): boolean => {
    if (chainSolver) return chainSolver.isSleeping;
    if (parallaxSolver) return parallaxSolver.isSleeping;
    return true;
  };

  const getStats = (): StageStats => ({
    stageId: manifest.id,
    isSleeping: isPhysicsSleeping() && cameraRig.isSleeping && !isRecording,
    rafActive: rafId !== 0,
    rafCount,
    drawCalls: lastDrawCalls,
    transferBytes,
    maxPenetrationM: chainSolver ? chainSolver.maxPenetrationM() : 0,
    backend: backend === "webgl2" && !contextLost && gl ? "webgl2" : "canvas2d",
    reducedMotion,
  });

  const emitStats = () => {
    options.onStats?.(getStats());
  };

  const emitSlots = () => {
    options.onSlotsChange?.(slotManager.getSummaries());
    if (focusedFrameSlotId) {
      emitFrameFocus();
    }
  };

  const announce = (msg: string) => {
    options.onAnnounce?.(msg);
  };

  const buildFocusedFrameInfo = (slotId: string | null): FocusedFrameInfo | null => {
    if (!slotId || !rig.frames || rig.frames.length === 0) return null;
    const index = rig.frames.findIndex((f) => f.slotId === slotId);
    if (index < 0) return null;
    const summary = slotManager.getSummaries().find((s) => s.id === slotId);
    if (!summary) return null;
    return {
      slotId: summary.id,
      index,
      totalFrames: rig.frames.length,
      label: summary.label,
      previewUrl: summary.previewUrl,
      highResUrl: slotManager.getSlotHighResPreviewUrl(summary.id, 1080),
      hasCustomImage: summary.hasCustomImage,
      aspectRatio: summary.aspectRatio,
    };
  };

  const emitFrameFocus = () => {
    options.onFrameFocus?.(buildFocusedFrameInfo(focusedFrameSlotId));
  };

  const renderFrame = (
    overrideWidth?: number,
    overrideHeight?: number,
    aspectOverride: OutputAspect = "viewport",
  ): void => {
    if (disposed) return;
    const rect = container.getBoundingClientRect();
    const cssW = Math.max(1, rect.width || container.clientWidth || 1280);
    const cssH = Math.max(1, rect.height || container.clientHeight || 720);
    const nativeDpr = window.devicePixelRatio || 1;
    const maxBuf = gl
      ? Math.min(
          Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || 4096,
          Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096,
        )
      : 4096;

    const targetW = overrideWidth
      ? Math.min(maxBuf, Math.max(1, Math.round(overrideWidth)))
      : Math.min(maxBuf, Math.max(1, Math.round(cssW * Math.min(nativeDpr, 2))));
    const targetH = overrideHeight
      ? Math.min(maxBuf, Math.max(1, Math.round(overrideHeight)))
      : Math.min(maxBuf, Math.max(1, Math.round(cssH * Math.min(nativeDpr, 2))));

    if (backend === "webgl2" && gl && !contextLost) {
      if (glCanvas.width !== targetW || glCanvas.height !== targetH) {
        glCanvas.width = targetW;
        glCanvas.height = targetH;
      }
      const vibrancy = currentTone === "vivid" ? 0.28 : 0.0;
      const dprRatio = (targetW / cssW) / nativeDpr;
      if (stripRenderer) {
        lastDrawCalls = stripRenderer.draw(
          gl,
          targetW,
          targetH,
          dprRatio,
          cameraRig,
          aspectOverride,
          STOCK_PRESETS[currentStock],
          vibrancy,
        );
      } else if (galleryRenderer) {
        lastDrawCalls = galleryRenderer.draw(
          gl,
          targetW,
          targetH,
          cameraRig,
          aspectOverride,
          glazeIntensity,
          vibrancy,
          aspectOverride === "viewport" && !isRecording ? hoveredFrameIndex : -1,
        );
      }
    } else {
      if (fbCanvas.width !== targetW || fbCanvas.height !== targetH) {
        fbCanvas.width = targetW;
        fbCanvas.height = targetH;
      }
      fallback2d.render(fbCanvas, manifest, rig, images.studio, slotManager, cameraRig, aspectOverride);
      lastDrawCalls = 1;
    }
  };

  const stopLoop = () => {
    if (rafId !== 0) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastFrameMs = 0;
  };

  const scheduleLoop = () => {
    if (disposed || document.hidden || !isIntersecting || isRecording) return;
    if (reducedMotion) {
      // Never run continuous rAF when prefers-reduced-motion is active; flush single paint directly
      if (dirtyPaint) {
        dirtyPaint = false;
        renderFrame();
        emitStats();
      }
      return;
    }
    const needTick = dirtyPaint || !isPhysicsSleeping() || !cameraRig.isSleeping;
    if (!needTick) {
      emitStats();
      return;
    }
    if (rafId === 0) {
      rafId = requestAnimationFrame(onTick);
      emitStats();
    }
  };

  const requestDirtyPaint = () => {
    dirtyPaint = true;
    if (reducedMotion) {
      dirtyPaint = false;
      renderFrame();
      emitStats();
      return;
    }
    scheduleLoop();
  };

  const onTick = (now: number) => {
    rafId = 0;
    if (disposed || document.hidden || !isIntersecting || isRecording) return;
    rafCount++;

    const dtS = lastFrameMs > 0 ? Math.min(0.1, (now - lastFrameMs) / 1000) : 1 / 60;
    lastFrameMs = now;

    if (chainSolver && !chainSolver.isSleeping) {
      chainSolver.stepBatch(dtS, 12);
    }
    if (parallaxSolver && !parallaxSolver.isSleeping) {
      parallaxSolver.stepBatch(dtS, 1 / 120, 12);
    }
    if (!cameraRig.isSleeping) {
      cameraRig.step(dtS);
    }

    dirtyPaint = false;
    renderFrame();

    const stillActive = !isPhysicsSleeping() || !cameraRig.isSleeping;
    if (stillActive && !reducedMotion) {
      rafId = requestAnimationFrame(onTick);
    } else {
      lastFrameMs = 0;
    }
    emitStats();
  };

  // Pointer interaction (drag on folded-strip, smooth parallax on framed-gallery)
  let activeDrag: {
    id: number;
    startX: number;
    startY: number;
    base: [number, number, number];
  } | null = null;

  const onPointerDown = (e: PointerEvent) => {
    if (disposed || isRecording) return;
    if (!e.isPrimary || e.button !== 0) return;

    if (galleryRenderer) {
      galleryPointerDown = { id: e.pointerId, x: e.clientX, y: e.clientY };
      return;
    }

    if (reducedMotion || !chainSolver || !stripRenderer) return;

    const r = container.getBoundingClientRect();
    const normX = (e.clientX - r.left) / Math.max(1, r.width);
    const normY = (e.clientY - r.top) / Math.max(1, r.height);
    const [pu, pv] = cameraRig.pointerToPlateUv(normX, normY, r.width, r.height);
    const hit = stripRenderer.pickSheetAtPlateUv(pu, pv);
    if (!hit) return;

    const base = chainSolver.grab(hit.q, hit.across);
    activeDrag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, base };
    glCanvas.setPointerCapture(e.pointerId);
    glCanvas.style.cursor = "grabbing";
    scheduleLoop();
  };

  const onPointerMove = (e: PointerEvent) => {
    if (disposed || isRecording) return;
    if (reducedMotion && !galleryRenderer) return;
    const r = container.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return;

    if (chainSolver && stripRenderer) {
      if (activeDrag && activeDrag.id === e.pointerId) {
        const drag = manifest.physics.solver === "inextensible-chain" ? manifest.physics.drag : null;
        if (!drag) return;
        const dx = e.clientX - activeDrag.startX;
        const dy = e.clientY - activeDrag.startY;
        const mmPerPx = clamp(0.8 / r.width, drag.pxToMeterClamp[0], drag.pxToMeterClamp[1]);
        const deltaY = clamp(
          (dx * drag.screenAxes[0][0] + dy * drag.screenAxes[0][1]) * mmPerPx,
          drag.maxDeltaY[0],
          drag.maxDeltaY[1],
        );
        const deltaZ = clamp(
          (dx * drag.screenAxes[1][0] + dy * drag.screenAxes[1][1]) * mmPerPx,
          drag.maxDeltaZ[0],
          drag.maxDeltaZ[1],
        );
        chainSolver.target(activeDrag.base[0] + deltaY, activeDrag.base[1] + deltaZ);
        scheduleLoop();
        return;
      }

      // Hover cursor feedback without waking physics
      if (e.pointerType !== "touch") {
        const normX = (e.clientX - r.left) / r.width;
        const normY = (e.clientY - r.top) / r.height;
        const [pu, pv] = cameraRig.pointerToPlateUv(normX, normY, r.width, r.height);
        const hit = stripRenderer.pickSheetAtPlateUv(pu, pv);
        glCanvas.style.cursor = hit ? "grab" : "default";
      }
      return;
    }

    if (galleryRenderer && parallaxSolver) {
      const normX = clamp((e.clientX - r.left) / r.width, 0, 1);
      const normY = clamp((e.clientY - r.top) / r.height, 0, 1);

      if (e.pointerType !== "touch") {
        const hit = galleryRenderer.pickFrameAtScreen(normX, normY, r.width, r.height, cameraRig);
        const nextHover = hit ? hit.index : -1;
        glCanvas.style.cursor = hit ? "pointer" : "default";
        if (nextHover !== hoveredFrameIndex) {
          hoveredFrameIndex = nextHover;
          requestDirtyPaint();
        }
      }

      if (manifest.capabilities.pointerParallax && !focusedFrameSlotId && !reducedMotion) {
        const nx = clamp(normX * 2 - 1, -1, 1);
        const ny = clamp(1 - normY * 2, -1, 1);
        parallaxSolver.setTarget(nx, ny);
        scheduleLoop();
      }
    }
  };

  const releasePointer = (e?: PointerEvent) => {
    if (galleryPointerDown && galleryRenderer && e && e.type === "pointerup" && e.pointerId === galleryPointerDown.id) {
      const dist = Math.hypot(e.clientX - galleryPointerDown.x, e.clientY - galleryPointerDown.y);
      galleryPointerDown = null;
      if (dist < 10 && !disposed && !isRecording) {
        const r = container.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          const normX = clamp((e.clientX - r.left) / r.width, 0, 1);
          const normY = clamp((e.clientY - r.top) / r.height, 0, 1);
          const hit = galleryRenderer.pickFrameAtScreen(normX, normY, r.width, r.height, cameraRig);
          if (hit) {
            controller.focusFrame(hit.slotId);
          } else if (focusedFrameSlotId) {
            controller.focusFrame(null);
          }
        }
      }
      return;
    }
    if (galleryPointerDown && (!e || e.pointerId === galleryPointerDown.id)) {
      galleryPointerDown = null;
    }
    if (!activeDrag) return;
    if (e && e.pointerId !== activeDrag.id) return;
    if (glCanvas.hasPointerCapture(activeDrag.id)) {
      glCanvas.releasePointerCapture(activeDrag.id);
    }
    activeDrag = null;
    glCanvas.style.cursor = "default";
    chainSolver?.release();
    scheduleLoop();
  };

  const onPointerLeave = () => {
    if (hoveredFrameIndex !== -1) {
      hoveredFrameIndex = -1;
      glCanvas.style.cursor = "default";
      requestDirtyPaint();
    }
    if (parallaxSolver && !isRecording && !reducedMotion) {
      parallaxSolver.setTarget(0, 0);
      scheduleLoop();
    }
  };

  // Keyboard accessibility
  const onKeyDown = (e: KeyboardEvent) => {
    if (disposed || isRecording) return;
    const targetEl = e.target as HTMLElement | null;
    if (
      targetEl &&
      (targetEl.tagName === "INPUT" ||
        targetEl.tagName === "TEXTAREA" ||
        targetEl.tagName === "SELECT" ||
        targetEl.closest("dialog"))
    ) {
      return;
    }

    const boost = e.shiftKey ? 1.8 : 1.0;
    if (chainSolver && !reducedMotion) {
      if (e.key >= "1" && e.key <= "6") {
        selectedFold = Number(e.key);
        announce(`Selected fold ${selectedFold}`);
        return;
      }
      if (e.key === "[") {
        selectedFold = Math.max(1, selectedFold - 1);
        announce(`Selected fold ${selectedFold}`);
        return;
      }
      if (e.key === "]") {
        selectedFold = Math.min(6, selectedFold + 1);
        announce(`Selected fold ${selectedFold}`);
        return;
      }
      const qTarget = clamp(selectedFold - 0.5, 0.5, 5.2);
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        chainSolver.applyImpulse(qTarget, -0.00055 * boost, 0.00018 * boost, -0.25);
        scheduleLoop();
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        chainSolver.applyImpulse(qTarget, 0.00055 * boost, -0.0001 * boost, 0.25);
        scheduleLoop();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        chainSolver.applyImpulse(qTarget, -0.00028 * boost, 0.00052 * boost, 0.1);
        scheduleLoop();
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        chainSolver.applyImpulse(qTarget, 0.00018 * boost, -0.00045 * boost, -0.1);
        scheduleLoop();
        return;
      }
      if (e.key === " ") {
        e.preventDefault();
        controller.pulseWave();
        return;
      }
      if (e.key === "b" || e.key === "B") {
        controller.setBreeze(!chainSolver.breezeEnabled);
        announce(`Micro-breeze ${chainSolver.breezeEnabled ? "enabled" : "disabled"}`);
        return;
      }
      if (e.key === "u" || e.key === "U") {
        const next = !chainSolver.isUnfolded;
        controller.setUnfolded(next);
        announce(next ? "Sheet unfolded" : "Sheet folded back");
        return;
      }
    } else if (galleryRenderer) {
      if (e.key === "Escape" && focusedFrameSlotId) {
        e.preventDefault();
        controller.focusFrame(null);
        return;
      }
      if (focusedFrameSlotId) {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          controller.stepFocusedFrame(-1);
          return;
        }
        if (e.key === "ArrowRight") {
          e.preventDefault();
          controller.stepFocusedFrame(1);
          return;
        }
      }
      const frames = rig.frames ?? [];
      if (e.key >= "1" && e.key <= String(frames.length)) {
        const idx = Number(e.key) - 1;
        const targetFrame = frames[idx];
        if (targetFrame) {
          e.preventDefault();
          controller.focusFrame(targetFrame.slotId);
          return;
        }
      }
      if (parallaxSolver && !reducedMotion) {
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        parallaxSolver.nudge(-0.22 * boost, 0, 1);
        scheduleLoop();
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        parallaxSolver.nudge(0.22 * boost, 0, 1);
        scheduleLoop();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        parallaxSolver.nudge(0, 0.22 * boost, 1);
        scheduleLoop();
        return;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        parallaxSolver.nudge(0, -0.22 * boost, 1);
        scheduleLoop();
        return;
      }
      }
    }

    if (e.key === "r" || e.key === "R") {
      controller.resetScene();
      announce("Stage reset");
    }
  };

  // Context loss & restore preserving custom artwork in JS memory
  const onContextLost = (e: Event) => {
    e.preventDefault();
    contextLost = true;
    stopLoop();
    slotManager.releaseGlTextures(null);
    syncCanvasVisibility();
    renderFrame();
    emitStats();
  };

  const onContextRestored = () => {
    if (disposed || !gl) return;
    contextLost = false;
    stripRenderer?.rebuild(gl);
    galleryRenderer?.rebuild(gl);
    syncCanvasVisibility();
    requestDirtyPaint();
  };

  const onReducedMotionChange = () => {
    reducedMotion = reducedQuery.matches;
    if (reducedMotion) {
      stopLoop();
      chainSolver?.reset();
      parallaxSolver?.reset();
      cameraRig.reset(true);
      renderFrame();
      emitStats();
    } else {
      requestDirtyPaint();
    }
  };

  const onVisibilityChange = () => {
    if (document.hidden) {
      stopLoop();
      emitStats();
    } else {
      scheduleLoop();
    }
  };

  glCanvas.addEventListener("pointerdown", onPointerDown);
  glCanvas.addEventListener("pointermove", onPointerMove);
  glCanvas.addEventListener("pointerup", releasePointer);
  glCanvas.addEventListener("pointercancel", releasePointer);
  glCanvas.addEventListener("lostpointercapture", releasePointer);
  glCanvas.addEventListener("pointerleave", onPointerLeave);
  glCanvas.addEventListener("webglcontextlost", onContextLost);
  glCanvas.addEventListener("webglcontextrestored", onContextRestored);
  container.addEventListener("keydown", onKeyDown);
  reducedQuery.addEventListener("change", onReducedMotionChange);
  document.addEventListener("visibilitychange", onVisibilityChange);

  const resizeObserver = new ResizeObserver(() => {
    if (!disposed && !isRecording) requestDirtyPaint();
  });
  resizeObserver.observe(container);

  const intersectionObserver = new IntersectionObserver(
    ([entry]) => {
      isIntersecting = entry?.isIntersecting ?? true;
      if (!isIntersecting) {
        stopLoop();
        emitStats();
      } else {
        scheduleLoop();
      }
    },
    { rootMargin: "120px 0px" },
  );
  intersectionObserver.observe(container);

  const controller: StageController = {
    manifest,
    rig,

    async setArtwork(slotId, source, opts) {
      const resolved = await resolveArtworkSource(source);
      slotManager.setSlotSource(slotId, resolved, opts);
      emitSlots();
      requestDirtyPaint();
    },

    async setBatchArtwork(entries) {
      for (const item of entries) {
        const resolved = await resolveArtworkSource(item.source);
        slotManager.setSlotSource(item.slotId, resolved, item.opts);
      }
      emitSlots();
      requestDirtyPaint();
    },

    async applyStripArtwork(face, source, opts) {
      const resolved = await resolveArtworkSource(source);
      slotManager.applyStrip(face, resolved, opts);
      emitSlots();
      requestDirtyPaint();
    },

    clearArtwork(slotId) {
      slotManager.clearSlot(slotId);
      emitSlots();
      requestDirtyPaint();
    },

    setSlotFit(slotId, opts) {
      slotManager.setSlotFit(slotId, opts);
      emitSlots();
      requestDirtyPaint();
    },

    setAllFit(opts) {
      slotManager.setAllFit(opts);
      emitSlots();
      requestDirtyPaint();
    },

    setDemoMode(mode) {
      slotManager.setDemoMode(mode);
      emitSlots();
      requestDirtyPaint();
    },

    setPaperWeight(gsm) {
      if (!chainSolver) return;
      chainSolver.setPaperWeight(clamp(gsm, manifest.paper.minGsm, manifest.paper.maxGsm));
      if (!reducedMotion) scheduleLoop();
      else requestDirtyPaint();
    },

    setPaperStock(stock) {
      currentStock = stock;
      const preset = STOCK_PRESETS[stock];
      slotManager.setPaperTintHex(preset.frontHex, preset.backHex);
      emitSlots();
      requestDirtyPaint();
    },

    setToneStyle(tone) {
      currentTone = tone;
      requestDirtyPaint();
    },

    setBreeze(enabled) {
      if (!chainSolver) return;
      chainSolver.setBreeze(enabled);
      if (!reducedMotion) scheduleLoop();
      else emitStats();
    },

    setGlassGlare(intensity) {
      const gz = manifest.glazing;
      glazeIntensity = clamp(intensity, gz?.minIntensity ?? 0, gz?.maxIntensity ?? 0.85);
      requestDirtyPaint();
    },

    setCameraPreset(preset) {
      if (focusedFrameSlotId) {
        focusedFrameSlotId = null;
        emitFrameFocus();
      }
      cameraRig.setPreset(preset, reducedMotion);
      if (reducedMotion) {
        renderFrame();
        emitStats();
      } else {
        scheduleLoop();
      }
    },

    setUnfolded(enabled) {
      if (!chainSolver) return;
      chainSolver.setUnfolded(enabled);
      options.onUnfoldChange?.(chainSolver.isUnfolded);
      if (reducedMotion) {
        // Under reduced motion, keep static pose-0 without waking continuous rAF
        chainSolver.reset();
        options.onUnfoldChange?.(false);
        renderFrame();
        emitStats();
      } else {
        scheduleLoop();
      }
    },

    isUnfolded() {
      return chainSolver?.isUnfolded ?? false;
    },

    focusFrame(slotId) {
      if (!galleryRenderer || !rig.frames || rig.frames.length === 0) return;
      if (slotId === null) {
        if (focusedFrameSlotId === null) return;
        focusedFrameSlotId = null;
        cameraRig.clearFocusFraming(reducedMotion);
        emitFrameFocus();
        announce("Returned to gallery triptych view");
        if (reducedMotion) {
          renderFrame();
          emitStats();
        } else {
          scheduleLoop();
        }
        return;
      }
      const frame = rig.frames.find((f) => f.slotId === slotId);
      if (!frame) return;
      focusedFrameSlotId = frame.slotId;
      if (parallaxSolver && !reducedMotion) {
        parallaxSolver.setTarget(0, 0);
      }
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, rect.width || container.clientWidth || 1280);
      const h = Math.max(1, rect.height || container.clientHeight || 720);
      const { zoom, panX, panY } = galleryRenderer.computeFocusPan(frame.slotId, w, h, cameraRig);
      cameraRig.setFocusFraming(zoom, panX, panY, reducedMotion);
      const info = buildFocusedFrameInfo(focusedFrameSlotId);
      emitFrameFocus();
      if (info) {
        announce(`Focused ${info.label} (${info.index + 1} of ${info.totalFrames})`);
      }
      if (reducedMotion) {
        renderFrame();
        emitStats();
      } else {
        scheduleLoop();
      }
    },

    stepFocusedFrame(delta) {
      const frames = rig.frames ?? [];
      if (frames.length === 0) return;
      const curIdx = focusedFrameSlotId
        ? frames.findIndex((f) => f.slotId === focusedFrameSlotId)
        : -1;
      const nextIdx = curIdx < 0
        ? (delta > 0 ? 0 : frames.length - 1)
        : (curIdx + delta + frames.length) % frames.length;
      controller.focusFrame(frames[nextIdx]!.slotId);
    },

    cycleFrameEdition(slotId) {
      slotManager.cycleSlotDemoEdition(slotId);
      emitSlots();
      if (focusedFrameSlotId === slotId) {
        emitFrameFocus();
      }
      requestDirtyPaint();
    },

    getFocusedFrame() {
      return buildFocusedFrameInfo(focusedFrameSlotId);
    },

    getFrameScreenRects() {
      if (!galleryRenderer) return [];
      const rect = container.getBoundingClientRect();
      const w = Math.max(1, rect.width || container.clientWidth || 1280);
      const h = Math.max(1, rect.height || container.clientHeight || 720);
      return galleryRenderer.getFrameScreenRects(w, h, cameraRig);
    },

    pulseWave() {
      if (chainSolver && !reducedMotion) {
        chainSolver.applyImpulse(2.2, -0.00075, 0.00035, 0.45);
        chainSolver.applyImpulse(3.2, -0.00045, 0.00028, -0.25);
        scheduleLoop();
      } else if (parallaxSolver && !reducedMotion) {
        parallaxSolver.setTarget(0.75, 0.15);
        scheduleLoop();
      }
    },

    resetScene() {
      activeDrag = null;
      hoveredFrameIndex = -1;
      if (focusedFrameSlotId !== null) {
        focusedFrameSlotId = null;
        emitFrameFocus();
      }
      const wasUnfolded = chainSolver?.isUnfolded ?? false;
      chainSolver?.reset();
      if (wasUnfolded) {
        options.onUnfoldChange?.(false);
      }
      parallaxSolver?.reset();
      cameraRig.reset(reducedMotion);
      requestDirtyPaint();
    },

    getSlotSummaries() {
      return slotManager.getSummaries();
    },

    getStats,

    async captureStill(opts = {}) {
      const aspect = opts.aspect ?? "16:9";
      const targetW = opts.width ?? (aspect === "4:5" ? 2160 : 3840);
      const targetH = opts.height ?? (aspect === "4:5" ? 2700 : 2160);
      const mimeType = opts.mimeType ?? "image/png";
      const activeCanvas = backend === "webgl2" && gl && !contextLost ? glCanvas : fbCanvas;

      renderFrame(targetW, targetH, aspect);
      const blob = await new Promise<Blob>((resolve, reject) => {
        activeCanvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("Failed to encode still image blob."))),
          mimeType,
          opts.quality,
        );
      });

      // Restore live viewport resolution immediately without waking sleeping physics
      renderFrame();
      emitStats();
      return blob;
    },

    async recordDemo(opts = {}) {
      if (typeof MediaRecorder === "undefined") {
        throw new Error("MediaRecorder API is not supported in this browser.");
      }
      const fps = opts.fps ?? manifest.demoSequence.fps ?? 60;
      const bitrate = Math.round((opts.bitrateMbps ?? 16) * 1_000_000);
      const aspect = opts.aspect ?? "16:9";
      const recW = aspect === "4:5" ? 1080 : 1920;
      const recH = aspect === "4:5" ? 1350 : 1080;
      const durationS = manifest.demoSequence.durationS;
      const totalFrames = Math.max(1, Math.round(durationS * fps));
      const activeCanvas = backend === "webgl2" && gl && !contextLost ? glCanvas : fbCanvas;

      const mimeCandidates = [
        "video/webm;codecs=vp9",
        "video/webm;codecs=vp8",
        "video/webm",
      ];
      const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";

      stopLoop();
      isRecording = true;
      const prevBreeze = chainSolver?.breezeEnabled ?? false;
      chainSolver?.setBreeze(false);
      chainSolver?.reset();
      parallaxSolver?.reset();
      cameraRig.setPreset(cameraRig.currentPreset, true);
      emitStats();

      // Pre-render frame 0 at recording resolution so captureStream sees exact dimensions
      renderFrame(recW, recH, aspect);

      const stream = activeCanvas.captureStream(0);
      const track = stream.getVideoTracks()[0] as
        | (MediaStreamTrack & { requestFrame?: () => void })
        | undefined;
      const hasRequestFrame = typeof track?.requestFrame === "function";
      const recordStream = hasRequestFrame ? stream : activeCanvas.captureStream(fps);

      const chunks: BlobPart[] = [];
      const recorder = new MediaRecorder(
        recordStream,
        mimeType ? { mimeType, videoBitsPerSecond: bitrate } : { videoBitsPerSecond: bitrate },
      );
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data);
      };

      const stopped = new Promise<Blob>((resolve, reject) => {
        recorder.onerror = () => reject(new Error("WebM recording failed."));
        recorder.onstop = () =>
          resolve(new Blob(chunks, { type: mimeType || "video/webm" }));
      });

      const substepsPerFrame = 2;
      const subH = 1 / (fps * substepsPerFrame);
      let grabBase: [number, number, number] | null = null;

      try {
        recorder.start();

        for (let frame = 0; frame < totalFrames; frame++) {
          if (disposed) break;
          const t = frame / fps;

          if (chainSolver) {
            // Deterministic choreography: grab -> smooth lift/sweep -> release -> settle
            if (t >= 0.3 && t < 2.65) {
              if (!grabBase) {
                grabBase = chainSolver.grab(2.4, 0.38);
              }
              const pullUp = smoothstep01((t - 0.3) / 1.25);
              const easeBack = smoothstep01((t - 1.75) / 0.85);
              const dy = mix(-0.042 * pullUp, -0.016, easeBack);
              const dz = mix(0.026 * pullUp, 0.010, easeBack);
              chainSolver.target(grabBase[0] + dy, grabBase[1] + dz);
            } else if (t >= 2.65 && grabBase) {
              chainSolver.release();
              grabBase = null;
            }
            for (let s = 0; s < substepsPerFrame; s++) {
              chainSolver.step(subH);
            }
          } else if (parallaxSolver) {
            // Deterministic smooth horizontal gallery walk showcasing sliding glaze reflection
            const p = t / durationS;
            const shiftX = Math.sin(p * Math.PI * 2) * 0.88;
            const shiftZ = Math.sin(p * Math.PI * 4) * 0.16;
            parallaxSolver.setTarget(shiftX, shiftZ);
            for (let s = 0; s < substepsPerFrame; s++) {
              parallaxSolver.step(subH);
            }
          }

          renderFrame(recW, recH, aspect);
          if (hasRequestFrame) {
            track!.requestFrame!();
          }
          opts.onProgress?.((frame + 1) / totalFrames, t, durationS);

          // Yield cleanly so browser MediaRecorder drains encoded frames smoothly
          await new Promise<void>((r) =>
            setTimeout(r, hasRequestFrame ? 4 : Math.max(8, Math.round(1000 / fps))),
          );
        }

        recorder.stop();
        return await stopped;
      } finally {
        for (const tr of recordStream.getTracks()) tr.stop();
        if (recordStream !== stream) {
          for (const tr of stream.getTracks()) tr.stop();
        }
        isRecording = false;
        chainSolver?.release();
        chainSolver?.setBreeze(prevBreeze);
        chainSolver?.reset();
        parallaxSolver?.reset();
        renderFrame();
        emitStats();
      }
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      stopLoop();
      resizeObserver.disconnect();
      intersectionObserver.disconnect();
      glCanvas.removeEventListener("pointerdown", onPointerDown);
      glCanvas.removeEventListener("pointermove", onPointerMove);
      glCanvas.removeEventListener("pointerup", releasePointer);
      glCanvas.removeEventListener("pointercancel", releasePointer);
      glCanvas.removeEventListener("lostpointercapture", releasePointer);
      glCanvas.removeEventListener("pointerleave", onPointerLeave);
      glCanvas.removeEventListener("webglcontextlost", onContextLost);
      glCanvas.removeEventListener("webglcontextrestored", onContextRestored);
      container.removeEventListener("keydown", onKeyDown);
      reducedQuery.removeEventListener("change", onReducedMotionChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      slotManager.releaseGlTextures(gl);
      stripRenderer?.dispose(gl);
      galleryRenderer?.dispose(gl);
      container.replaceChildren();
    },
  };

  // Initial synchronous first frame (0 rAF scheduled when idle!)
  renderFrame();
  emitSlots();
  emitStats();
  if (!isPhysicsSleeping() && !reducedMotion) {
    scheduleLoop();
  }

  return controller;
}
