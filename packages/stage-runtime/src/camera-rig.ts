import type { CameraConfig, CameraPresetId, Vec3, Vec4 } from "./schema.js";

export type OutputAspect = "viewport" | "16:9" | "4:5";

function normalize3(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function multiplyMat4(a: Float32Array, b: Float32Array): Float32Array {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[c * 4 + r] =
        a[0 * 4 + r]! * b[c * 4 + 0]! +
        a[1 * 4 + r]! * b[c * 4 + 1]! +
        a[2 * 4 + r]! * b[c * 4 + 2]! +
        a[3 * 4 + r]! * b[c * 4 + 3]!;
    }
  }
  return out;
}

function lookAtColMajor(eye: Vec3, target: Vec3, up: Vec3): Float32Array {
  const zAxis = normalize3([eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]]);
  const xAxis = normalize3(cross3(up, zAxis));
  const yAxis = cross3(zAxis, xAxis);
  return new Float32Array([
    xAxis[0], yAxis[0], zAxis[0], 0,
    xAxis[1], yAxis[1], zAxis[1], 0,
    xAxis[2], yAxis[2], zAxis[2], 0,
    -dot3(xAxis, eye), -dot3(yAxis, eye), -dot3(zAxis, eye), 1,
  ]);
}

function perspectiveColMajor(
  fovYRad: number,
  aspect: number,
  near: number,
  far: number,
  panX: number,
  panY: number,
): Float32Array {
  const f = 1 / Math.tan(fovYRad * 0.5);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    -panX * 2, -panY * 2, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

export class CameraRig {
  private readonly cfg: CameraConfig;
  private presetId: CameraPresetId;

  private zoom: number;
  private panX: number;
  private panY: number;
  private roomBlend: number;

  private targetZoom: number;
  private targetPanX: number;
  private targetPanY: number;
  private targetRoomBlend: number;

  private _isSleeping = true;

  constructor(cfg: CameraConfig) {
    this.cfg = cfg;
    this.presetId = cfg.defaultPreset;
    const p = cfg.presets[this.presetId];
    this.zoom = p.zoom;
    this.panX = p.pan[0];
    this.panY = p.pan[1];
    this.roomBlend = p.plateSource === "room" ? 1 : p.plateSource === "blend" ? 0.5 : 0;
    this.targetZoom = this.zoom;
    this.targetPanX = this.panX;
    this.targetPanY = this.panY;
    this.targetRoomBlend = this.roomBlend;
  }

  get currentPreset(): CameraPresetId {
    return this.presetId;
  }

  get currentRoomBlend(): number {
    return this.roomBlend;
  }

  get isSleeping(): boolean {
    return this._isSleeping;
  }

  setPreset(presetId: CameraPresetId, instant = false): void {
    this.presetId = presetId;
    const p = this.cfg.presets[presetId];
    this.targetZoom = p.zoom;
    this.targetPanX = p.pan[0];
    this.targetPanY = p.pan[1];
    this.targetRoomBlend = p.plateSource === "room" ? 1 : p.plateSource === "blend" ? 0.5 : 0;
    if (instant) {
      this.zoom = this.targetZoom;
      this.panX = this.targetPanX;
      this.panY = this.targetPanY;
      this.roomBlend = this.targetRoomBlend;
      this._isSleeping = true;
    } else {
      this._isSleeping = false;
    }
  }

  setFocusFraming(zoom: number, panX: number, panY: number, instant = false): void {
    this.targetZoom = zoom;
    this.targetPanX = panX;
    this.targetPanY = panY;
    this.targetRoomBlend = 0;
    if (instant) {
      this.zoom = this.targetZoom;
      this.panX = this.targetPanX;
      this.panY = this.targetPanY;
      this.roomBlend = this.targetRoomBlend;
      this._isSleeping = true;
    } else {
      this._isSleeping = false;
    }
  }

  clearFocusFraming(instant = false): void {
    this.setPreset(this.presetId, instant);
  }

  reset(instant = false): void {
    this.setPreset(this.cfg.defaultPreset, instant);
  }

  step(dtS: number): boolean {
    if (this._isSleeping) return false;
    const alpha = 1 - Math.exp(-Math.min(0.1, Math.max(0.001, dtS)) * 10);
    this.zoom += (this.targetZoom - this.zoom) * alpha;
    this.panX += (this.targetPanX - this.panX) * alpha;
    this.panY += (this.targetPanY - this.panY) * alpha;
    this.roomBlend += (this.targetRoomBlend - this.roomBlend) * alpha;

    const err =
      Math.abs(this.targetZoom - this.zoom) +
      Math.abs(this.targetPanX - this.panX) +
      Math.abs(this.targetPanY - this.panY) +
      Math.abs(this.targetRoomBlend - this.roomBlend);
    if (err < 1e-4) {
      this.zoom = this.targetZoom;
      this.panX = this.targetPanX;
      this.panY = this.targetPanY;
      this.roomBlend = this.targetRoomBlend;
      this._isSleeping = true;
      return false;
    }
    return true;
  }

  private resolveFraming(aspectOverride: OutputAspect): {
    zoom: number;
    panX: number;
    panY: number;
  } {
    if (aspectOverride === "4:5") {
      const ov = this.cfg.presets[this.presetId].aspectOverrides?.["4:5"];
      if (ov) {
        return { zoom: ov.zoom, panX: ov.pan[0], panY: ov.pan[1] };
      }
    }
    return { zoom: this.zoom, panX: this.panX, panY: this.panY };
  }

  /**
   * Computes uPhoto = [offsetX, offsetY, scaleX, scaleY] so the 16:9 Cycles
   * studio frustum covers any viewport aspect edge-to-edge without distortion.
   */
  getPhotoUniform(
    viewportW: number,
    viewportH: number,
    aspectOverride: OutputAspect = "viewport",
  ): Vec4 {
    const vpAspect = Math.max(0.1, viewportW / Math.max(1, viewportH));
    const baseAspect = this.cfg.baseAspect;
    const { zoom, panX, panY } = this.resolveFraming(aspectOverride);

    let scaleX: number;
    let scaleY: number;
    if (vpAspect >= baseAspect) {
      scaleX = zoom;
      scaleY = zoom * (vpAspect / baseAspect);
    } else {
      scaleY = zoom;
      scaleX = zoom * (baseAspect / vpAspect);
    }
    return [panX * 2 * zoom, panY * 2 * zoom, scaleX, scaleY];
  }

  /**
   * Inverse of uPhoto transform: maps normalized DOM pointer coordinates
   * (0..1, 0..1 top-down) into Hero Cycles plate UV coordinates (0..1, 0..1 top-down).
   */
  pointerToPlateUv(
    normX: number,
    normY: number,
    viewportW: number,
    viewportH: number,
  ): [number, number] {
    const [ox, oy, sx, sy] = this.getPhotoUniform(viewportW, viewportH, "viewport");
    const ndcX = normX * 2 - 1;
    const ndcY = 1 - normY * 2;
    const plateNdcX = (ndcX - ox) / Math.max(1e-6, sx);
    const plateNdcY = (ndcY - oy) / Math.max(1e-6, sy);
    return [plateNdcX * 0.5 + 0.5, 0.5 - plateNdcY * 0.5];
  }

  /**
   * Live 3D view-projection matrix for framed-gallery stages with smooth
   * recessed-frame parallax eye shift.
   */
  getShiftedViewProj(
    viewportW: number,
    viewportH: number,
    shiftNormX: number,
    shiftNormZ: number,
    aspectOverride: OutputAspect = "viewport",
  ): { viewProj: Float32Array; eyePos: Vec3; roomBlend: number } {
    const vpAspect = Math.max(0.1, viewportW / Math.max(1, viewportH));
    const baseAspect = this.cfg.baseAspect;
    const { zoom, panX, panY } = this.resolveFraming(aspectOverride);

    const maxX = this.cfg.parallax?.maxShiftX_m ?? 0.042;
    const maxZ = this.cfg.parallax?.maxShiftZ_m ?? 0.018;
    const eyePos: Vec3 = [
      this.cfg.position[0] + shiftNormX * maxX,
      this.cfg.position[1],
      this.cfg.position[2] + shiftNormZ * maxZ,
    ];
    // Track target closely (0.58) so the concrete wall stays calm and grounded while subtle perspective shifts
    const target: Vec3 = [
      this.cfg.target[0] + shiftNormX * maxX * 0.58,
      this.cfg.target[1],
      this.cfg.target[2] + shiftNormZ * maxZ * 0.58,
    ];

    const heroFovXRad = (this.cfg.heroFovDeg * Math.PI) / 180;
    const baseTanHalfY = Math.tan(heroFovXRad * 0.5) / baseAspect;
    // Match cover scaling cleanly across wide and portrait (4:5) viewports
    const coverFactor = vpAspect >= baseAspect ? baseAspect / vpAspect : 1.0;
    const tanHalfY = (baseTanHalfY * coverFactor) / Math.max(0.15, zoom);
    const fovYRad = 2 * Math.atan(tanHalfY);

    const proj = perspectiveColMajor(
      fovYRad,
      vpAspect,
      this.cfg.clipNear,
      this.cfg.clipFar,
      panX,
      panY,
    );
    const view = lookAtColMajor(eyePos, target, [0, 0, 1]);
    const viewProj = multiplyMat4(proj, view);

    // Keep hero wall steady under gentle parallax; only crossfade to room plate when zooming out
    const parallaxEdge = Math.min(1, Math.hypot(shiftNormX, shiftNormZ) * 0.28);
    const roomBlend = Math.max(this.roomBlend, zoom < 0.98 ? 1 : parallaxEdge * 0.12);

    return { viewProj, eyePos, roomBlend };
  }
}
