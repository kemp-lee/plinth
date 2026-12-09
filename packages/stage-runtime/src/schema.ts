export const STAGE_SCHEMA_VERSION = "1.0.0" as const;
export const DEFAULT_MAX_TRANSFER_BYTES = 2_500_000;

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];
export type Vec4 = [number, number, number, number];
export type Mat4 = [
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
  number, number, number, number,
];

export type StageKind =
  | "folded-strip"
  | "framed-gallery"
  | "softcover-book"
  | "pinned-poster";

export type FitMode = "cover" | "contain" | "paper-margin";
export type CameraPresetId = "wide" | "hero" | "detail";
export type TonemapMode = "agx" | "reinhard-soft" | "linear";
export type StudioMeshRole = "room" | "fixture" | "frame";
export type BoundaryMode = "clamped-pinned" | "clamped-free" | "spine-free";

export interface AssetDescriptor {
  path: string;
  width: number;
  height: number;
  colorSpace: "srgb" | "linear-sqrt";
  grid?: [cols: number, rows: number];
  tileSize?: [width: number, height: number];
  gutterPx?: number;
}

export interface CameraPreset {
  label: string;
  zoom: number;
  pan: Vec2;
  plateSource: "room" | "studio" | "blend";
  aspectOverrides?: {
    "4:5"?: { zoom: number; pan: Vec2 };
  };
}

export interface CameraConfig {
  baseAspect: number;
  heroFovDeg: number;
  wideFovDeg: number;
  position: Vec3;
  target: Vec3;
  clipNear: number;
  clipFar: number;
  sensorFit: "HORIZONTAL" | "VERTICAL";
  defaultPreset: CameraPresetId;
  presets: Record<CameraPresetId, CameraPreset>;
  parallax?: {
    maxShiftX_m: number;
    maxShiftZ_m: number;
    maxYawDeg: number;
    maxPitchDeg: number;
    dampingRatio: number;
    naturalFreqHz: number;
  };
}

export interface ProxyLight {
  id: string;
  direction: Vec3;
  weight: number;
}

export interface PoseSpaceConfig {
  poseCount: number;
  railSampleQs: number[];
  foldCount: number;
  zones: Array<{
    rangeIndices: [number, number];
    blendRangeQ: [number, number];
  }>;
  softmax: {
    minVarianceM2: number;
    relativeScale: number;
  };
  visibility: {
    normalBiasM: number;
    minDistanceM: number;
    selfExcludeMarginQ: number;
    ambientFloor: number;
  };
  residualSheet: {
    expGain: number;
    expMin: number;
    expMax: number;
    addGain: number;
    minShade: number;
  };
  residualReceiver: {
    expGain: number;
    expMin: number;
    expMax: number;
    addGain: number;
    maxOverFree: number;
  };
  irradianceUvPadding: {
    frontRect: Vec4;
    backRect: Vec4;
  };
}

export interface LightingConfig {
  mode: "pose-space" | "static-irradiance";
  irradianceScale: number;
  viewTransform: TonemapMode;
  exposureEV: number;
  proxyLights: ProxyLight[];
  poseSpace?: PoseSpaceConfig;
}

export interface ReceiverConfig {
  cleanRect: Vec4;
  activeRect: Vec4;
  bounds: [yMin: number, yMax: number, zMin: number, zMax: number];
  edgeAtlas?: {
    strataCount: number;
    nyquistStart: number;
    nyquistEnd: number;
    tilePx: [number, number];
    gutterPx: number;
  };
}

export interface GlazingConfig {
  ior: number;
  defaultIntensity: number;
  minIntensity: number;
  maxIntensity: number;
  recessDepthM: number;
  frameDepthM: number;
  parallaxGain: number;
  tintLinear: Vec3;
  blurSpread: number;
}

export interface PaperConfig {
  defaultGsm: number;
  minGsm: number;
  maxGsm: number;
  thicknessAtDefaultGsmM: number;
  caliperExponent: number;
  albedoLinear: Vec3;
  backfaceAlbedoLinear: Vec3;
  rimAlbedoLinear: Vec3;
  specBase: number;
  specShadeScale: number;
  specFresnelStrength: number;
  specFresnelPower: number;
}

export interface InextensibleChainPhysicsConfig {
  solver: "inextensible-chain";
  boundaryMode: BoundaryMode;
  fixedSubstepS: number;
  gravityMps2: number;
  sheetWidthM: number;
  foldCount: number;
  foldPitchM: number;
  totalArcLengthM: number;
  thicknessOffsetBias: {
    front: number;
    back: number;
  };
  nodesQ: number[];
  creaseQs: number[];
  clampEndQ: number;
  flexZone: {
    startQ: number;
    endQ: number;
    creaseRadiusM: number;
    panelRadiusM: number;
  };
  stiffness: {
    refGsm: number;
    exponent: number;
    rootNmPerRad: number;
    creaseNmPerRad: number;
    panelNmMPerRad: number;
    rootDamping: number;
    creaseDamping: number;
    panelDamping: number;
    linearAirDrag: number;
    maxAngularVelRadS: number;
  };
  torsionXpbd: {
    mode: "clamped-envelope" | "free-corner";
    inertia: number;
    stiffness: number;
    damping: number;
    compliance: number;
    fadeInRange: [q0: number, span: number];
    fadeOutRange: [q1: number, span: number];
    gripTorqueScale: number;
  };
  drag: {
    qRange: [number, number];
    springStiffness: number;
    springDamping: number;
    maxForceN: number;
    maxDeltaY: [number, number];
    maxDeltaZ: [number, number];
    pxToMeterClamp: [number, number];
    screenAxes: [Vec2, Vec2];
  };
  breeze: {
    defaultEnabled: boolean;
    amplitudeN: number;
    frequenciesRadS: [number, number];
    weights: [number, number];
    phaseRad: number;
    attenuationLinkCount: number;
  };
  contact: {
    floorClearanceM: number;
    offBedFloorM: number;
    reliefBiasM: number;
    selfClearanceM: number;
    regionRangeQ: [number, number];
    selfPairsQ: Array<[number, number, number, number, 1 | -1]>;
    minPairDeltaQ: number;
    frictionMu: number;
    triggerGapM: number;
    maxPushM: number;
    pushSlopM: number;
    maxIterations: number;
    backtrackTriggerGapM: number;
    backtrackSteps: number;
    wallPlaneY: number | null;
  };
  sleep: {
    angularVelEps: number;
    twistVelEps: number;
    cornerVelEps: number;
    positionDriftEpsM: number;
    settleDurationS: number;
  };
}

export interface RigidParallaxPhysicsConfig {
  solver: "rigid-parallax";
  dampingRatio: number;
  naturalFreqHz: number;
  sleepPosEps: number;
  sleepVelEps: number;
  settleDurationS: number;
}

export type PhysicsConfig =
  | InextensibleChainPhysicsConfig
  | RigidParallaxPhysicsConfig;

export interface ArtworkSlotManifest {
  id: string;
  label: string;
  face: "front" | "back";
  aspectRatio: number;
  physicalSizeM: [widthM: number, heightM: number];
  atlas: {
    group: "front" | "back" | "dedicated";
    tileSizePx: [number, number];
    gutterPx: number;
    gridPos?: [col: number, row: number];
    gridShape?: [cols: number, rows: number];
  };
  uvMapping: {
    qRange?: [number, number];
    quadId?: string;
    flipU: boolean;
    flipV: boolean;
  };
  defaultFit: FitMode;
  defaultMargin: number;
  defaultDemoPreset: {
    kind: "swiss-grid" | "color-chart" | "geo-poster" | "blank-stock";
    variant: number;
    seed: number;
    imagePath?: string;
  };
}

export interface DemoSequenceConfig {
  durationS: number;
  fps: 60;
  keyframes: Array<Record<string, number | string | boolean>>;
}

export interface Fallback2DConfig {
  mode: "strip-quads" | "homography-quads";
}

export interface StageManifest {
  schemaVersion: typeof STAGE_SCHEMA_VERSION;
  id: string;
  seriesIndex: number;
  title: string;
  subtitle: string;
  kind: StageKind;
  units: "meters";
  upAxis: "Z";
  handedness: "right";
  capabilities: {
    paperWeight: boolean;
    breeze: boolean;
    glassGlare: boolean;
    pointerDrag: boolean;
    pointerParallax: boolean;
    frontBackArtwork: boolean;
    batchUpload: boolean;
    stripSplit: boolean;
  };
  budget: {
    maxTransferBytes: number;
    measuredBytes: number;
    assetBreakdown: Record<string, number>;
  };
  assets: {
    rig: string;
    studioPlate: AssetDescriptor;
    roomPlate: AssetDescriptor;
    irradiance: AssetDescriptor;
    unshadowedPlate?: AssetDescriptor;
    receiverAtlas?: AssetDescriptor;
    edgeAtlas?: AssetDescriptor;
    glazeReflection?: AssetDescriptor;
  };
  camera: CameraConfig;
  lighting: LightingConfig;
  receiver?: ReceiverConfig;
  glazing?: GlazingConfig;
  paper: PaperConfig;
  physics: PhysicsConfig;
  slots: ArtworkSlotManifest[];
  demoSequence: DemoSequenceConfig;
  fallback2d: Fallback2DConfig;
}

export interface StudioProxyMesh {
  id: string;
  role: StudioMeshRole;
  positions: number[];
  indices: number[];
}

export interface FramedGalleryRigEntry {
  slotId: string;
  printQuad: [Vec3, Vec3, Vec3, Vec3];
  printUv: [Vec2, Vec2, Vec2, Vec2];
  glazeQuad: [Vec3, Vec3, Vec3, Vec3];
  normal: Vec3;
  rabbetMesh: {
    positions: number[];
    indices: number[];
  };
}

export interface RigModel {
  schemaVersion: typeof STAGE_SCHEMA_VERSION;
  projection: Mat4;
  roomProjection: Mat4;
  cameraPos: Vec3;
  studioMeshes: StudioProxyMesh[];
  rows?: number[][];
  bed?: Vec2[];
  stockTop?: [number[], number[], number[]];
  poses?: number[][][];
  frames?: FramedGalleryRigEntry[];
}

export interface StageRegistryEntry {
  id: string;
  seriesIndex: number;
  title: string;
  subtitle: string;
  kind: StageKind;
  manifest: string;
  status: "ready" | "planned";
}

export interface StageRegistry {
  schemaVersion: typeof STAGE_SCHEMA_VERSION;
  stages: StageRegistryEntry[];
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; issues: ValidationIssue[] };

const STAGE_KINDS = new Set<StageKind>([
  "folded-strip",
  "framed-gallery",
  "softcover-book",
  "pinned-poster",
]);
const FIT_MODES = new Set<FitMode>(["cover", "contain", "paper-margin"]);
const CAMERA_PRESETS: readonly CameraPresetId[] = ["wide", "hero", "detail"];
const TONEMAP_MODES = new Set<TonemapMode>(["agx", "reinhard-soft", "linear"]);
const MESH_ROLES = new Set<StudioMeshRole>(["room", "fixture", "frame"]);
const BOUNDARY_MODES = new Set<BoundaryMode>([
  "clamped-pinned",
  "clamped-free",
  "spine-free",
]);
const DEMO_KINDS = new Set([
  "swiss-grid",
  "color-chart",
  "geo-poster",
  "blank-stock",
]);
const STAGE_ID_RE = /^[0-9]{2}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isPositiveInt(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value) && value > 0;
}

function isNonNegativeInt(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value) && value >= 0;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function push(issues: ValidationIssue[], path: string, message: string): void {
  issues.push({ path, message });
}

function checkRelativePath(
  value: unknown,
  path: string,
  issues: ValidationIssue[],
): void {
  if (!isNonEmptyString(value)) {
    push(issues, path, "must be a non-empty relative path string");
    return;
  }
  if (value.startsWith("/") || value.includes("\\") || value.includes(":")) {
    push(issues, path, "must be a clean relative POSIX path without scheme or leading slash");
    return;
  }
  const parts = value.split("/");
  if (parts.some((segment) => segment === "" || segment === "." || segment === "..")) {
    push(issues, path, "must not contain empty, '.', or '..' path segments");
  }
}

function checkFiniteTuple(
  value: unknown,
  length: number,
  path: string,
  issues: ValidationIssue[],
): value is number[] {
  if (!Array.isArray(value) || value.length !== length) {
    push(issues, path, `must be an array of ${length} finite numbers`);
    return false;
  }
  for (let i = 0; i < length; i++) {
    if (!isFiniteNumber(value[i])) {
      push(issues, `${path}[${i}]`, "must be a finite number");
      return false;
    }
  }
  return true;
}

function checkRgbUnit(value: unknown, path: string, issues: ValidationIssue[]): void {
  if (!checkFiniteTuple(value, 3, path, issues)) return;
  for (let i = 0; i < 3; i++) {
    const c = value[i]!;
    if (c < 0 || c > 1) {
      push(issues, `${path}[${i}]`, "must be in [0, 1]");
    }
  }
}

function checkUnitRect(value: unknown, path: string, issues: ValidationIssue[]): void {
  if (!checkFiniteTuple(value, 4, path, issues)) return;
  const [u, v, w, h] = value as Vec4;
  if (u < 0 || u > 1 || v < 0 || v > 1 || w <= 0 || h <= 0 || u + w > 1.000001 || v + h > 1.000001) {
    push(issues, path, "must be [u, v, w, h] with positive size within [0, 1]");
  }
}

function checkUvBounds(value: unknown, path: string, issues: ValidationIssue[]): void {
  if (!checkFiniteTuple(value, 4, path, issues)) return;
  const [u0, v0, u1, v1] = value as Vec4;
  if (u0 < 0 || v0 < 0 || u1 > 1 || v1 > 1 || u0 >= u1 || v0 >= v1) {
    push(issues, path, "must be [u0, v0, u1, v1] within [0, 1] with u0 < u1 and v0 < v1");
  }
}

function checkPositive(value: unknown, path: string, issues: ValidationIssue[]): boolean {
  if (!isFiniteNumber(value) || value <= 0) {
    push(issues, path, "must be a finite number > 0");
    return false;
  }
  return true;
}

function checkNonNegative(value: unknown, path: string, issues: ValidationIssue[]): boolean {
  if (!isFiniteNumber(value) || value < 0) {
    push(issues, path, "must be a finite number >= 0");
    return false;
  }
  return true;
}

function checkAscendingNumbers(
  value: unknown,
  minLen: number,
  strict: boolean,
  path: string,
  issues: ValidationIssue[],
): value is number[] {
  if (!Array.isArray(value) || value.length < minLen) {
    push(issues, path, `must be an array of at least ${minLen} numbers`);
    return false;
  }
  let valid = true;
  for (let i = 0; i < value.length; i++) {
    const item = value[i];
    if (!isFiniteNumber(item)) {
      push(issues, `${path}[${i}]`, "must be a finite number");
      valid = false;
      continue;
    }
    if (i > 0 && isFiniteNumber(value[i - 1])) {
      const prev = value[i - 1] as number;
      if (strict ? item <= prev : item < prev) {
        push(
          issues,
          `${path}[${i}]`,
          strict ? "must be strictly ascending" : "must be non-decreasing",
        );
        valid = false;
      }
    }
  }
  return valid;
}

function checkAssetDescriptor(
  value: unknown,
  path: string,
  issues: ValidationIssue[],
): UnknownRecord | null {
  if (!isRecord(value)) {
    push(issues, path, "must be an object");
    return null;
  }
  checkRelativePath(value.path, `${path}.path`, issues);
  if (!isPositiveInt(value.width)) {
    push(issues, `${path}.width`, "must be a positive integer");
  }
  if (!isPositiveInt(value.height)) {
    push(issues, `${path}.height`, "must be a positive integer");
  }
  if (value.colorSpace !== "srgb" && value.colorSpace !== "linear-sqrt") {
    push(issues, `${path}.colorSpace`, 'must be "srgb" or "linear-sqrt"');
  }
  if (value.grid !== undefined) {
    if (!Array.isArray(value.grid) || value.grid.length !== 2 || !isPositiveInt(value.grid[0]) || !isPositiveInt(value.grid[1])) {
      push(issues, `${path}.grid`, "must be [cols, rows] of positive integers");
    }
  }
  if (value.tileSize !== undefined) {
    if (!Array.isArray(value.tileSize) || value.tileSize.length !== 2 || !isPositiveInt(value.tileSize[0]) || !isPositiveInt(value.tileSize[1])) {
      push(issues, `${path}.tileSize`, "must be [width, height] of positive integers");
    }
  }
  if (value.gutterPx !== undefined && !isNonNegativeInt(value.gutterPx)) {
    push(issues, `${path}.gutterPx`, "must be a non-negative integer");
  }
  return value;
}

function checkIndexedMesh(
  positions: unknown,
  indices: unknown,
  path: string,
  issues: ValidationIssue[],
): void {
  let vertexCount = 0;
  if (!Array.isArray(positions) || positions.length < 9 || positions.length % 3 !== 0) {
    push(issues, `${path}.positions`, "must be a flat array of >= 9 finite numbers divisible by 3");
  } else {
    vertexCount = positions.length / 3;
    for (let i = 0; i < positions.length; i++) {
      if (!isFiniteNumber(positions[i])) {
        push(issues, `${path}.positions[${i}]`, "must be a finite number");
        break;
      }
    }
  }

  if (!Array.isArray(indices) || indices.length < 3 || indices.length % 3 !== 0) {
    push(issues, `${path}.indices`, "must be a flat array of >= 3 triangle indices divisible by 3");
  } else {
    for (let i = 0; i < indices.length; i++) {
      const idx = indices[i];
      if (!isNonNegativeInt(idx)) {
        push(issues, `${path}.indices[${i}]`, "must be a non-negative integer");
        break;
      }
      if (vertexCount > 0 && idx >= vertexCount) {
        push(
          issues,
          `${path}.indices[${i}]`,
          `index ${idx} out of bounds for ${vertexCount} vertices`,
        );
        break;
      }
    }
  }
}

export function validateStageManifest(input: unknown): ValidationResult<StageManifest> {
  const issues: ValidationIssue[] = [];
  if (!isRecord(input)) {
    return { ok: false, issues: [{ path: "$", message: "manifest must be an object" }] };
  }

  if (input.schemaVersion !== STAGE_SCHEMA_VERSION) {
    push(issues, "schemaVersion", `must equal "${STAGE_SCHEMA_VERSION}"`);
  }
  if (typeof input.id !== "string" || !STAGE_ID_RE.test(input.id)) {
    push(issues, "id", 'must match kebab-case stage slug (e.g. "01-hanging-stand")');
  }
  if (!isPositiveInt(input.seriesIndex)) {
    push(issues, "seriesIndex", "must be a positive integer");
  }
  if (!isNonEmptyString(input.title)) {
    push(issues, "title", "must be a non-empty string");
  }
  if (!isNonEmptyString(input.subtitle)) {
    push(issues, "subtitle", "must be a non-empty string");
  }
  const kind = input.kind;
  if (typeof kind !== "string" || !STAGE_KINDS.has(kind as StageKind)) {
    push(issues, "kind", 'must be one of "folded-strip", "framed-gallery", "softcover-book", "pinned-poster"');
  }
  if (input.units !== "meters") {
    push(issues, "units", 'must equal "meters"');
  }
  if (input.upAxis !== "Z") {
    push(issues, "upAxis", 'must equal "Z"');
  }
  if (input.handedness !== "right") {
    push(issues, "handedness", 'must equal "right"');
  }

  // capabilities
  if (!isRecord(input.capabilities)) {
    push(issues, "capabilities", "must be an object");
  } else {
    const capKeys = [
      "paperWeight",
      "breeze",
      "glassGlare",
      "pointerDrag",
      "pointerParallax",
      "frontBackArtwork",
      "batchUpload",
      "stripSplit",
    ] as const;
    for (const key of capKeys) {
      if (typeof input.capabilities[key] !== "boolean") {
        push(issues, `capabilities.${key}`, "must be a boolean");
      }
    }
  }

  // budget
  if (!isRecord(input.budget)) {
    push(issues, "budget", "must be an object");
  } else {
    if (!isPositiveInt(input.budget.maxTransferBytes)) {
      push(issues, "budget.maxTransferBytes", "must be a positive integer");
    }
    if (!isNonNegativeInt(input.budget.measuredBytes)) {
      push(issues, "budget.measuredBytes", "must be a non-negative integer");
    }
    if (!isRecord(input.budget.assetBreakdown)) {
      push(issues, "budget.assetBreakdown", "must be an object mapping asset keys to byte counts");
    } else {
      for (const [k, v] of Object.entries(input.budget.assetBreakdown)) {
        if (!isNonNegativeInt(v)) {
          push(issues, `budget.assetBreakdown.${k}`, "must be a non-negative integer");
        }
      }
    }
  }

  // assets
  let irradianceAsset: UnknownRecord | null = null;
  if (!isRecord(input.assets)) {
    push(issues, "assets", "must be an object");
  } else {
    checkRelativePath(input.assets.rig, "assets.rig", issues);
    checkAssetDescriptor(input.assets.studioPlate, "assets.studioPlate", issues);
    checkAssetDescriptor(input.assets.roomPlate, "assets.roomPlate", issues);
    irradianceAsset = checkAssetDescriptor(input.assets.irradiance, "assets.irradiance", issues);
    if (input.assets.unshadowedPlate !== undefined) {
      checkAssetDescriptor(input.assets.unshadowedPlate, "assets.unshadowedPlate", issues);
    }
    if (input.assets.receiverAtlas !== undefined) {
      checkAssetDescriptor(input.assets.receiverAtlas, "assets.receiverAtlas", issues);
    }
    if (input.assets.edgeAtlas !== undefined) {
      checkAssetDescriptor(input.assets.edgeAtlas, "assets.edgeAtlas", issues);
    }
    if (input.assets.glazeReflection !== undefined) {
      checkAssetDescriptor(input.assets.glazeReflection, "assets.glazeReflection", issues);
    }
  }

  // camera
  if (!isRecord(input.camera)) {
    push(issues, "camera", "must be an object");
  } else {
    const cam = input.camera;
    checkPositive(cam.baseAspect, "camera.baseAspect", issues);
    if (!isFiniteNumber(cam.heroFovDeg) || cam.heroFovDeg <= 0 || cam.heroFovDeg >= 180) {
      push(issues, "camera.heroFovDeg", "must be in (0, 180)");
    }
    if (!isFiniteNumber(cam.wideFovDeg) || cam.wideFovDeg <= 0 || cam.wideFovDeg >= 180) {
      push(issues, "camera.wideFovDeg", "must be in (0, 180)");
    }
    checkFiniteTuple(cam.position, 3, "camera.position", issues);
    checkFiniteTuple(cam.target, 3, "camera.target", issues);
    const nearOk = checkPositive(cam.clipNear, "camera.clipNear", issues);
    const farOk = checkPositive(cam.clipFar, "camera.clipFar", issues);
    if (nearOk && farOk && (cam.clipNear as number) >= (cam.clipFar as number)) {
      push(issues, "camera.clipFar", "must be greater than camera.clipNear");
    }
    if (cam.sensorFit !== "HORIZONTAL" && cam.sensorFit !== "VERTICAL") {
      push(issues, "camera.sensorFit", 'must be "HORIZONTAL" or "VERTICAL"');
    }
    if (typeof cam.defaultPreset !== "string" || !CAMERA_PRESETS.includes(cam.defaultPreset as CameraPresetId)) {
      push(issues, "camera.defaultPreset", 'must be "wide", "hero", or "detail"');
    }
    if (!isRecord(cam.presets)) {
      push(issues, "camera.presets", "must be an object with wide, hero, detail presets");
    } else {
      for (const presetId of CAMERA_PRESETS) {
        const preset = cam.presets[presetId];
        const pPath = `camera.presets.${presetId}`;
        if (!isRecord(preset)) {
          push(issues, pPath, "must be an object");
          continue;
        }
        if (!isNonEmptyString(preset.label)) {
          push(issues, `${pPath}.label`, "must be a non-empty string");
        }
        checkPositive(preset.zoom, `${pPath}.zoom`, issues);
        checkFiniteTuple(preset.pan, 2, `${pPath}.pan`, issues);
        if (preset.plateSource !== "room" && preset.plateSource !== "studio" && preset.plateSource !== "blend") {
          push(issues, `${pPath}.plateSource`, 'must be "room", "studio", or "blend"');
        }
        if (preset.aspectOverrides !== undefined) {
          if (!isRecord(preset.aspectOverrides)) {
            push(issues, `${pPath}.aspectOverrides`, "must be an object");
          } else if (preset.aspectOverrides["4:5"] !== undefined) {
            const ov = preset.aspectOverrides["4:5"];
            if (!isRecord(ov)) {
              push(issues, `${pPath}.aspectOverrides["4:5"]`, "must be an object");
            } else {
              checkPositive(ov.zoom, `${pPath}.aspectOverrides["4:5"].zoom`, issues);
              checkFiniteTuple(ov.pan, 2, `${pPath}.aspectOverrides["4:5"].pan`, issues);
            }
          }
        }
      }
    }
    if (cam.parallax !== undefined) {
      if (!isRecord(cam.parallax)) {
        push(issues, "camera.parallax", "must be an object");
      } else {
        checkNonNegative(cam.parallax.maxShiftX_m, "camera.parallax.maxShiftX_m", issues);
        checkNonNegative(cam.parallax.maxShiftZ_m, "camera.parallax.maxShiftZ_m", issues);
        checkNonNegative(cam.parallax.maxYawDeg, "camera.parallax.maxYawDeg", issues);
        checkNonNegative(cam.parallax.maxPitchDeg, "camera.parallax.maxPitchDeg", issues);
        checkPositive(cam.parallax.dampingRatio, "camera.parallax.dampingRatio", issues);
        checkPositive(cam.parallax.naturalFreqHz, "camera.parallax.naturalFreqHz", issues);
      }
    }
  }

  // lighting
  if (!isRecord(input.lighting)) {
    push(issues, "lighting", "must be an object");
  } else {
    const lit = input.lighting;
    if (lit.mode !== "pose-space" && lit.mode !== "static-irradiance") {
      push(issues, "lighting.mode", 'must be "pose-space" or "static-irradiance"');
    }
    checkPositive(lit.irradianceScale, "lighting.irradianceScale", issues);
    if (typeof lit.viewTransform !== "string" || !TONEMAP_MODES.has(lit.viewTransform as TonemapMode)) {
      push(issues, "lighting.viewTransform", 'must be "agx", "reinhard-soft", or "linear"');
    }
    if (!isFiniteNumber(lit.exposureEV)) {
      push(issues, "lighting.exposureEV", "must be a finite number");
    }
    if (!Array.isArray(lit.proxyLights) || lit.proxyLights.length === 0) {
      push(issues, "lighting.proxyLights", "must be a non-empty array");
    } else {
      for (let i = 0; i < lit.proxyLights.length; i++) {
        const pl = lit.proxyLights[i];
        const pPath = `lighting.proxyLights[${i}]`;
        if (!isRecord(pl)) {
          push(issues, pPath, "must be an object");
          continue;
        }
        if (!isNonEmptyString(pl.id)) {
          push(issues, `${pPath}.id`, "must be a non-empty string");
        }
        if (checkFiniteTuple(pl.direction, 3, `${pPath}.direction`, issues)) {
          const [dx, dy, dz] = pl.direction as Vec3;
          if (Math.hypot(dx, dy, dz) < 1e-8) {
            push(issues, `${pPath}.direction`, "must be a non-zero vector");
          }
        }
        checkNonNegative(pl.weight, `${pPath}.weight`, issues);
      }
    }

    if (lit.mode === "pose-space") {
      if (!isRecord(lit.poseSpace)) {
        push(issues, "lighting.poseSpace", 'is required when lighting.mode === "pose-space"');
      } else {
        const ps = lit.poseSpace;
        const poseCountOk = isPositiveInt(ps.poseCount) && ps.poseCount >= 2;
        if (!poseCountOk) {
          push(issues, "lighting.poseSpace.poseCount", "must be an integer >= 2");
        }
        if (!isPositiveInt(ps.foldCount)) {
          push(issues, "lighting.poseSpace.foldCount", "must be an integer >= 1");
        }
        const railOk = checkAscendingNumbers(
          ps.railSampleQs,
          2,
          true,
          "lighting.poseSpace.railSampleQs",
          issues,
        );
        const railLen = railOk ? (ps.railSampleQs as number[]).length : 0;

        if (!Array.isArray(ps.zones) || ps.zones.length === 0) {
          push(issues, "lighting.poseSpace.zones", "must be a non-empty array");
        } else {
          for (let i = 0; i < ps.zones.length; i++) {
            const z = ps.zones[i];
            const zPath = `lighting.poseSpace.zones[${i}]`;
            if (!isRecord(z)) {
              push(issues, zPath, "must be an object");
              continue;
            }
            if (
              !Array.isArray(z.rangeIndices) ||
              z.rangeIndices.length !== 2 ||
              !isNonNegativeInt(z.rangeIndices[0]) ||
              !isNonNegativeInt(z.rangeIndices[1]) ||
              z.rangeIndices[0] >= z.rangeIndices[1] ||
              (railLen > 0 && z.rangeIndices[1] >= railLen)
            ) {
              push(issues, `${zPath}.rangeIndices`, "must be [start, end] within railSampleQs bounds");
            }
            if (checkFiniteTuple(z.blendRangeQ, 2, `${zPath}.blendRangeQ`, issues)) {
              if ((z.blendRangeQ as Vec2)[0] >= (z.blendRangeQ as Vec2)[1]) {
                push(issues, `${zPath}.blendRangeQ`, "must satisfy q0 < q1");
              }
            }
          }
        }

        if (!isRecord(ps.softmax)) {
          push(issues, "lighting.poseSpace.softmax", "must be an object");
        } else {
          checkPositive(ps.softmax.minVarianceM2, "lighting.poseSpace.softmax.minVarianceM2", issues);
          checkNonNegative(ps.softmax.relativeScale, "lighting.poseSpace.softmax.relativeScale", issues);
        }

        if (!isRecord(ps.visibility)) {
          push(issues, "lighting.poseSpace.visibility", "must be an object");
        } else {
          checkNonNegative(ps.visibility.normalBiasM, "lighting.poseSpace.visibility.normalBiasM", issues);
          checkPositive(ps.visibility.minDistanceM, "lighting.poseSpace.visibility.minDistanceM", issues);
          checkNonNegative(ps.visibility.selfExcludeMarginQ, "lighting.poseSpace.visibility.selfExcludeMarginQ", issues);
          if (!isFiniteNumber(ps.visibility.ambientFloor) || ps.visibility.ambientFloor < 0 || ps.visibility.ambientFloor > 1) {
            push(issues, "lighting.poseSpace.visibility.ambientFloor", "must be in [0, 1]");
          }
        }

        if (!isRecord(ps.residualSheet)) {
          push(issues, "lighting.poseSpace.residualSheet", "must be an object");
        } else {
          checkNonNegative(ps.residualSheet.expGain, "lighting.poseSpace.residualSheet.expGain", issues);
          if (!isFiniteNumber(ps.residualSheet.expMin) || !isFiniteNumber(ps.residualSheet.expMax) || ps.residualSheet.expMin >= ps.residualSheet.expMax) {
            push(issues, "lighting.poseSpace.residualSheet.expMin", "must satisfy expMin < expMax");
          }
          checkNonNegative(ps.residualSheet.addGain, "lighting.poseSpace.residualSheet.addGain", issues);
          checkPositive(ps.residualSheet.minShade, "lighting.poseSpace.residualSheet.minShade", issues);
        }

        if (!isRecord(ps.residualReceiver)) {
          push(issues, "lighting.poseSpace.residualReceiver", "must be an object");
        } else {
          checkNonNegative(ps.residualReceiver.expGain, "lighting.poseSpace.residualReceiver.expGain", issues);
          if (!isFiniteNumber(ps.residualReceiver.expMin) || !isFiniteNumber(ps.residualReceiver.expMax) || ps.residualReceiver.expMin >= ps.residualReceiver.expMax) {
            push(issues, "lighting.poseSpace.residualReceiver.expMin", "must satisfy expMin < expMax");
          }
          checkNonNegative(ps.residualReceiver.addGain, "lighting.poseSpace.residualReceiver.addGain", issues);
          checkPositive(ps.residualReceiver.maxOverFree, "lighting.poseSpace.residualReceiver.maxOverFree", issues);
        }

        if (!isRecord(ps.irradianceUvPadding)) {
          push(issues, "lighting.poseSpace.irradianceUvPadding", "must be an object");
        } else {
          checkUvBounds(ps.irradianceUvPadding.frontRect, "lighting.poseSpace.irradianceUvPadding.frontRect", issues);
          checkUvBounds(ps.irradianceUvPadding.backRect, "lighting.poseSpace.irradianceUvPadding.backRect", issues);
        }

        if (poseCountOk && irradianceAsset) {
          const grid = irradianceAsset.grid;
          if (!Array.isArray(grid) || grid.length !== 2 || !isPositiveInt(grid[0]) || !isPositiveInt(grid[1])) {
            push(issues, "assets.irradiance.grid", 'is required when lighting.mode === "pose-space"');
          } else if (grid[0] * grid[1] < (ps.poseCount as number)) {
            push(issues, "assets.irradiance.grid", "grid cells must be >= lighting.poseSpace.poseCount");
          }
        }
      }
    } else if (lit.mode === "static-irradiance" && lit.poseSpace !== undefined) {
      push(issues, "lighting.poseSpace", 'must be omitted when lighting.mode === "static-irradiance"');
    }
  }

  // receiver (optional)
  if (input.receiver !== undefined) {
    if (!isRecord(input.receiver)) {
      push(issues, "receiver", "must be an object");
    } else {
      checkUnitRect(input.receiver.cleanRect, "receiver.cleanRect", issues);
      checkUnitRect(input.receiver.activeRect, "receiver.activeRect", issues);
      if (checkFiniteTuple(input.receiver.bounds, 4, "receiver.bounds", issues)) {
        const [yMin, yMax, zMin, zMax] = input.receiver.bounds as Vec4;
        if (yMin >= yMax || zMin >= zMax) {
          push(issues, "receiver.bounds", "must satisfy yMin < yMax and zMin < zMax");
        }
      }
      if (input.receiver.edgeAtlas !== undefined) {
        const ea = input.receiver.edgeAtlas;
        if (!isRecord(ea)) {
          push(issues, "receiver.edgeAtlas", "must be an object");
        } else {
          if (!isPositiveInt(ea.strataCount)) {
            push(issues, "receiver.edgeAtlas.strataCount", "must be a positive integer");
          }
          const nsOk = checkPositive(ea.nyquistStart, "receiver.edgeAtlas.nyquistStart", issues);
          const neOk = checkPositive(ea.nyquistEnd, "receiver.edgeAtlas.nyquistEnd", issues);
          if (nsOk && neOk && (ea.nyquistStart as number) >= (ea.nyquistEnd as number)) {
            push(issues, "receiver.edgeAtlas.nyquistEnd", "must be greater than nyquistStart");
          }
          if (!Array.isArray(ea.tilePx) || ea.tilePx.length !== 2 || !isPositiveInt(ea.tilePx[0]) || !isPositiveInt(ea.tilePx[1])) {
            push(issues, "receiver.edgeAtlas.tilePx", "must be [w, h] of positive integers");
          }
          if (!isNonNegativeInt(ea.gutterPx)) {
            push(issues, "receiver.edgeAtlas.gutterPx", "must be a non-negative integer");
          }
        }
      }
    }
  }

  // glazing (optional, required for framed-gallery)
  if (input.glazing !== undefined) {
    if (!isRecord(input.glazing)) {
      push(issues, "glazing", "must be an object");
    } else {
      const g = input.glazing;
      if (!isFiniteNumber(g.ior) || g.ior < 1) {
        push(issues, "glazing.ior", "must be >= 1.0");
      }
      if (
        !isFiniteNumber(g.minIntensity) ||
        !isFiniteNumber(g.defaultIntensity) ||
        !isFiniteNumber(g.maxIntensity) ||
        g.minIntensity < 0 ||
        g.minIntensity > g.defaultIntensity ||
        g.defaultIntensity > g.maxIntensity ||
        g.maxIntensity > 1
      ) {
        push(issues, "glazing.defaultIntensity", "must satisfy 0 <= minIntensity <= defaultIntensity <= maxIntensity <= 1");
      }
      checkNonNegative(g.recessDepthM, "glazing.recessDepthM", issues);
      checkPositive(g.frameDepthM, "glazing.frameDepthM", issues);
      checkNonNegative(g.parallaxGain, "glazing.parallaxGain", issues);
      checkRgbUnit(g.tintLinear, "glazing.tintLinear", issues);
      checkNonNegative(g.blurSpread, "glazing.blurSpread", issues);
    }
  }

  // paper
  if (!isRecord(input.paper)) {
    push(issues, "paper", "must be an object");
  } else {
    const p = input.paper;
    if (
      !isFiniteNumber(p.minGsm) ||
      !isFiniteNumber(p.defaultGsm) ||
      !isFiniteNumber(p.maxGsm) ||
      p.minGsm <= 0 ||
      p.minGsm > p.defaultGsm ||
      p.defaultGsm > p.maxGsm
    ) {
      push(issues, "paper.defaultGsm", "must satisfy 0 < minGsm <= defaultGsm <= maxGsm");
    }
    checkPositive(p.thicknessAtDefaultGsmM, "paper.thicknessAtDefaultGsmM", issues);
    checkPositive(p.caliperExponent, "paper.caliperExponent", issues);
    checkRgbUnit(p.albedoLinear, "paper.albedoLinear", issues);
    checkRgbUnit(p.backfaceAlbedoLinear, "paper.backfaceAlbedoLinear", issues);
    checkRgbUnit(p.rimAlbedoLinear, "paper.rimAlbedoLinear", issues);
    checkNonNegative(p.specBase, "paper.specBase", issues);
    checkNonNegative(p.specShadeScale, "paper.specShadeScale", issues);
    checkNonNegative(p.specFresnelStrength, "paper.specFresnelStrength", issues);
    checkNonNegative(p.specFresnelPower, "paper.specFresnelPower", issues);
  }

  // physics
  let physicsSolver: string | null = null;
  if (!isRecord(input.physics)) {
    push(issues, "physics", "must be an object");
  } else {
    const ph = input.physics;
    if (ph.solver === "inextensible-chain") {
      physicsSolver = ph.solver;
      if (typeof ph.boundaryMode !== "string" || !BOUNDARY_MODES.has(ph.boundaryMode as BoundaryMode)) {
        push(issues, "physics.boundaryMode", 'must be "clamped-pinned", "clamped-free", or "spine-free"');
      }
      checkPositive(ph.fixedSubstepS, "physics.fixedSubstepS", issues);
      checkNonNegative(ph.gravityMps2, "physics.gravityMps2", issues);
      checkPositive(ph.sheetWidthM, "physics.sheetWidthM", issues);
      if (!isPositiveInt(ph.foldCount)) {
        push(issues, "physics.foldCount", "must be an integer >= 1");
      }
      checkPositive(ph.foldPitchM, "physics.foldPitchM", issues);
      checkPositive(ph.totalArcLengthM, "physics.totalArcLengthM", issues);
      if (!isRecord(ph.thicknessOffsetBias) || !isFiniteNumber(ph.thicknessOffsetBias.front) || !isFiniteNumber(ph.thicknessOffsetBias.back)) {
        push(issues, "physics.thicknessOffsetBias", "must have finite front and back offsets");
      }
      const nodesOk = checkAscendingNumbers(ph.nodesQ, 2, true, "physics.nodesQ", issues);
      const qFirst = nodesOk ? (ph.nodesQ as number[])[0]! : 0;
      const qLast = nodesOk ? (ph.nodesQ as number[])[(ph.nodesQ as number[]).length - 1]! : 0;
      if (!isFiniteNumber(ph.clampEndQ) || ph.clampEndQ < 0 || (nodesOk && ph.clampEndQ > qLast)) {
        push(issues, "physics.clampEndQ", "must be >= 0 and <= nodesQ[last]");
      }
      if (!Array.isArray(ph.creaseQs)) {
        push(issues, "physics.creaseQs", "must be an array of numbers");
      } else {
        for (let i = 0; i < ph.creaseQs.length; i++) {
          const cq = ph.creaseQs[i];
          if (!isFiniteNumber(cq) || (nodesOk && (cq < qFirst || cq > qLast))) {
            push(issues, `physics.creaseQs[${i}]`, "must be a finite number inside nodesQ range");
          }
        }
      }

      if (!isRecord(ph.flexZone)) {
        push(issues, "physics.flexZone", "must be an object");
      } else {
        if (!isFiniteNumber(ph.flexZone.startQ) || !isFiniteNumber(ph.flexZone.endQ) || ph.flexZone.startQ >= ph.flexZone.endQ) {
          push(issues, "physics.flexZone", "must satisfy startQ < endQ");
        }
        checkPositive(ph.flexZone.creaseRadiusM, "physics.flexZone.creaseRadiusM", issues);
        checkPositive(ph.flexZone.panelRadiusM, "physics.flexZone.panelRadiusM", issues);
      }

      if (!isRecord(ph.stiffness)) {
        push(issues, "physics.stiffness", "must be an object");
      } else {
        checkPositive(ph.stiffness.refGsm, "physics.stiffness.refGsm", issues);
        checkPositive(ph.stiffness.exponent, "physics.stiffness.exponent", issues);
        checkPositive(ph.stiffness.rootNmPerRad, "physics.stiffness.rootNmPerRad", issues);
        checkPositive(ph.stiffness.creaseNmPerRad, "physics.stiffness.creaseNmPerRad", issues);
        checkPositive(ph.stiffness.panelNmMPerRad, "physics.stiffness.panelNmMPerRad", issues);
        checkPositive(ph.stiffness.rootDamping, "physics.stiffness.rootDamping", issues);
        checkPositive(ph.stiffness.creaseDamping, "physics.stiffness.creaseDamping", issues);
        checkPositive(ph.stiffness.panelDamping, "physics.stiffness.panelDamping", issues);
        checkNonNegative(ph.stiffness.linearAirDrag, "physics.stiffness.linearAirDrag", issues);
        checkPositive(ph.stiffness.maxAngularVelRadS, "physics.stiffness.maxAngularVelRadS", issues);
      }

      if (!isRecord(ph.torsionXpbd)) {
        push(issues, "physics.torsionXpbd", "must be an object");
      } else {
        if (ph.torsionXpbd.mode !== "clamped-envelope" && ph.torsionXpbd.mode !== "free-corner") {
          push(issues, "physics.torsionXpbd.mode", 'must be "clamped-envelope" or "free-corner"');
        }
        checkPositive(ph.torsionXpbd.inertia, "physics.torsionXpbd.inertia", issues);
        checkNonNegative(ph.torsionXpbd.stiffness, "physics.torsionXpbd.stiffness", issues);
        checkNonNegative(ph.torsionXpbd.damping, "physics.torsionXpbd.damping", issues);
        checkNonNegative(ph.torsionXpbd.compliance, "physics.torsionXpbd.compliance", issues);
        if (checkFiniteTuple(ph.torsionXpbd.fadeInRange, 2, "physics.torsionXpbd.fadeInRange", issues)) {
          if ((ph.torsionXpbd.fadeInRange as Vec2)[1] <= 0) {
            push(issues, "physics.torsionXpbd.fadeInRange[1]", "fade span must be > 0");
          }
        }
        if (checkFiniteTuple(ph.torsionXpbd.fadeOutRange, 2, "physics.torsionXpbd.fadeOutRange", issues)) {
          if ((ph.torsionXpbd.fadeOutRange as Vec2)[1] <= 0) {
            push(issues, "physics.torsionXpbd.fadeOutRange[1]", "fade span must be > 0");
          }
        }
        if (!isFiniteNumber(ph.torsionXpbd.gripTorqueScale)) {
          push(issues, "physics.torsionXpbd.gripTorqueScale", "must be a finite number");
        }
      }

      if (!isRecord(ph.drag)) {
        push(issues, "physics.drag", "must be an object");
      } else {
        if (checkFiniteTuple(ph.drag.qRange, 2, "physics.drag.qRange", issues)) {
          if ((ph.drag.qRange as Vec2)[0] >= (ph.drag.qRange as Vec2)[1]) {
            push(issues, "physics.drag.qRange", "must satisfy minQ < maxQ");
          }
        }
        checkPositive(ph.drag.springStiffness, "physics.drag.springStiffness", issues);
        checkNonNegative(ph.drag.springDamping, "physics.drag.springDamping", issues);
        checkPositive(ph.drag.maxForceN, "physics.drag.maxForceN", issues);
        if (checkFiniteTuple(ph.drag.maxDeltaY, 2, "physics.drag.maxDeltaY", issues)) {
          if ((ph.drag.maxDeltaY as Vec2)[0] >= (ph.drag.maxDeltaY as Vec2)[1]) {
            push(issues, "physics.drag.maxDeltaY", "must satisfy min < max");
          }
        }
        if (checkFiniteTuple(ph.drag.maxDeltaZ, 2, "physics.drag.maxDeltaZ", issues)) {
          if ((ph.drag.maxDeltaZ as Vec2)[0] >= (ph.drag.maxDeltaZ as Vec2)[1]) {
            push(issues, "physics.drag.maxDeltaZ", "must satisfy min < max");
          }
        }
        if (checkFiniteTuple(ph.drag.pxToMeterClamp, 2, "physics.drag.pxToMeterClamp", issues)) {
          const [lo, hi] = ph.drag.pxToMeterClamp as Vec2;
          if (lo <= 0 || lo >= hi) {
            push(issues, "physics.drag.pxToMeterClamp", "must satisfy 0 < min < max");
          }
        }
        if (!Array.isArray(ph.drag.screenAxes) || ph.drag.screenAxes.length !== 2) {
          push(issues, "physics.drag.screenAxes", "must be a pair of 2D axis vectors");
        } else {
          checkFiniteTuple(ph.drag.screenAxes[0], 2, "physics.drag.screenAxes[0]", issues);
          checkFiniteTuple(ph.drag.screenAxes[1], 2, "physics.drag.screenAxes[1]", issues);
        }
      }

      if (!isRecord(ph.breeze)) {
        push(issues, "physics.breeze", "must be an object");
      } else {
        if (typeof ph.breeze.defaultEnabled !== "boolean") {
          push(issues, "physics.breeze.defaultEnabled", "must be a boolean");
        }
        checkNonNegative(ph.breeze.amplitudeN, "physics.breeze.amplitudeN", issues);
        checkFiniteTuple(ph.breeze.frequenciesRadS, 2, "physics.breeze.frequenciesRadS", issues);
        checkFiniteTuple(ph.breeze.weights, 2, "physics.breeze.weights", issues);
        if (!isFiniteNumber(ph.breeze.phaseRad)) {
          push(issues, "physics.breeze.phaseRad", "must be a finite number");
        }
        if (!isPositiveInt(ph.breeze.attenuationLinkCount)) {
          push(issues, "physics.breeze.attenuationLinkCount", "must be a positive integer");
        }
      }

      if (!isRecord(ph.contact)) {
        push(issues, "physics.contact", "must be an object");
      } else {
        const c = ph.contact;
        checkNonNegative(c.floorClearanceM, "physics.contact.floorClearanceM", issues);
        checkNonNegative(c.offBedFloorM, "physics.contact.offBedFloorM", issues);
        checkNonNegative(c.reliefBiasM, "physics.contact.reliefBiasM", issues);
        checkNonNegative(c.selfClearanceM, "physics.contact.selfClearanceM", issues);
        if (checkFiniteTuple(c.regionRangeQ, 2, "physics.contact.regionRangeQ", issues)) {
          if ((c.regionRangeQ as Vec2)[0] >= (c.regionRangeQ as Vec2)[1]) {
            push(issues, "physics.contact.regionRangeQ", "must satisfy minQ < maxQ");
          }
        }
        if (!Array.isArray(c.selfPairsQ)) {
          push(issues, "physics.contact.selfPairsQ", "must be an array of 5-tuples");
        } else {
          for (let i = 0; i < c.selfPairsQ.length; i++) {
            const pair = c.selfPairsQ[i];
            const pPath = `physics.contact.selfPairsQ[${i}]`;
            if (checkFiniteTuple(pair, 5, pPath, issues)) {
              const [a0, a1, b0, b1, sign] = pair as [number, number, number, number, number];
              if (a0 >= a1 || b0 >= b1 || (sign !== 1 && sign !== -1)) {
                push(issues, pPath, "must satisfy a0 < a1, b0 < b1, and sign in {-1, 1}");
              }
            }
          }
        }
        checkNonNegative(c.minPairDeltaQ, "physics.contact.minPairDeltaQ", issues);
        checkNonNegative(c.frictionMu, "physics.contact.frictionMu", issues);
        if (!isFiniteNumber(c.triggerGapM)) {
          push(issues, "physics.contact.triggerGapM", "must be a finite number");
        }
        checkPositive(c.maxPushM, "physics.contact.maxPushM", issues);
        checkNonNegative(c.pushSlopM, "physics.contact.pushSlopM", issues);
        if (!isPositiveInt(c.maxIterations)) {
          push(issues, "physics.contact.maxIterations", "must be an integer >= 1");
        }
        if (!isFiniteNumber(c.backtrackTriggerGapM)) {
          push(issues, "physics.contact.backtrackTriggerGapM", "must be a finite number");
        }
        if (!isNonNegativeInt(c.backtrackSteps)) {
          push(issues, "physics.contact.backtrackSteps", "must be a non-negative integer");
        }
        if (c.wallPlaneY !== null && !isFiniteNumber(c.wallPlaneY)) {
          push(issues, "physics.contact.wallPlaneY", "must be a finite number or null");
        }
      }

      if (!isRecord(ph.sleep)) {
        push(issues, "physics.sleep", "must be an object");
      } else {
        checkPositive(ph.sleep.angularVelEps, "physics.sleep.angularVelEps", issues);
        checkPositive(ph.sleep.twistVelEps, "physics.sleep.twistVelEps", issues);
        checkPositive(ph.sleep.cornerVelEps, "physics.sleep.cornerVelEps", issues);
        checkPositive(ph.sleep.positionDriftEpsM, "physics.sleep.positionDriftEpsM", issues);
        checkPositive(ph.sleep.settleDurationS, "physics.sleep.settleDurationS", issues);
      }
    } else if (ph.solver === "rigid-parallax") {
      physicsSolver = ph.solver;
      checkPositive(ph.dampingRatio, "physics.dampingRatio", issues);
      checkPositive(ph.naturalFreqHz, "physics.naturalFreqHz", issues);
      checkPositive(ph.sleepPosEps, "physics.sleepPosEps", issues);
      checkPositive(ph.sleepVelEps, "physics.sleepVelEps", issues);
      checkPositive(ph.settleDurationS, "physics.settleDurationS", issues);
    } else {
      push(issues, "physics.solver", 'must be "inextensible-chain" or "rigid-parallax"');
    }
  }

  // Cross-kind coherence
  if (kind === "framed-gallery") {
    if (physicsSolver !== null && physicsSolver !== "rigid-parallax") {
      push(issues, "physics.solver", 'must be "rigid-parallax" for kind "framed-gallery"');
    }
    if (input.glazing === undefined) {
      push(issues, "glazing", 'is required for kind "framed-gallery"');
    }
  } else if (
    kind === "folded-strip" ||
    kind === "softcover-book" ||
    kind === "pinned-poster"
  ) {
    if (physicsSolver !== null && physicsSolver !== "inextensible-chain") {
      push(issues, "physics.solver", `must be "inextensible-chain" for kind "${kind}"`);
    }
  }

  // slots
  if (!Array.isArray(input.slots) || input.slots.length === 0) {
    push(issues, "slots", "must be a non-empty array");
  } else {
    const seenIds = new Set<string>();
    for (let i = 0; i < input.slots.length; i++) {
      const slot = input.slots[i];
      const sPath = `slots[${i}]`;
      if (!isRecord(slot)) {
        push(issues, sPath, "must be an object");
        continue;
      }
      if (!isNonEmptyString(slot.id)) {
        push(issues, `${sPath}.id`, "must be a non-empty string");
      } else if (seenIds.has(slot.id)) {
        push(issues, `${sPath}.id`, `duplicate slot id "${slot.id}"`);
      } else {
        seenIds.add(slot.id);
      }
      if (!isNonEmptyString(slot.label)) {
        push(issues, `${sPath}.label`, "must be a non-empty string");
      }
      if (slot.face !== "front" && slot.face !== "back") {
        push(issues, `${sPath}.face`, 'must be "front" or "back"');
      }
      checkPositive(slot.aspectRatio, `${sPath}.aspectRatio`, issues);
      if (checkFiniteTuple(slot.physicalSizeM, 2, `${sPath}.physicalSizeM`, issues)) {
        if ((slot.physicalSizeM as Vec2)[0] <= 0 || (slot.physicalSizeM as Vec2)[1] <= 0) {
          push(issues, `${sPath}.physicalSizeM`, "dimensions must be > 0");
        }
      }
      if (!isRecord(slot.atlas)) {
        push(issues, `${sPath}.atlas`, "must be an object");
      } else {
        const a = slot.atlas;
        if (a.group !== "front" && a.group !== "back" && a.group !== "dedicated") {
          push(issues, `${sPath}.atlas.group`, 'must be "front", "back", or "dedicated"');
        }
        if (!Array.isArray(a.tileSizePx) || a.tileSizePx.length !== 2 || !isPositiveInt(a.tileSizePx[0]) || !isPositiveInt(a.tileSizePx[1])) {
          push(issues, `${sPath}.atlas.tileSizePx`, "must be [w, h] of positive integers");
        }
        if (!isNonNegativeInt(a.gutterPx)) {
          push(issues, `${sPath}.atlas.gutterPx`, "must be a non-negative integer");
        }
        if (a.group === "front" || a.group === "back") {
          const shapeOk =
            Array.isArray(a.gridShape) &&
            a.gridShape.length === 2 &&
            isPositiveInt(a.gridShape[0]) &&
            isPositiveInt(a.gridShape[1]);
          if (!shapeOk) {
            push(issues, `${sPath}.atlas.gridShape`, 'is required for paged atlas groups ("front"/"back")');
          }
          const posOk =
            Array.isArray(a.gridPos) &&
            a.gridPos.length === 2 &&
            isNonNegativeInt(a.gridPos[0]) &&
            isNonNegativeInt(a.gridPos[1]);
          if (!posOk) {
            push(issues, `${sPath}.atlas.gridPos`, 'is required for paged atlas groups ("front"/"back")');
          }
          if (shapeOk && posOk) {
            const [col, row] = a.gridPos as [number, number];
            const [cols, rows] = a.gridShape as [number, number];
            if (col >= cols || row >= rows) {
              push(issues, `${sPath}.atlas.gridPos`, "must be inside gridShape bounds");
            }
          }
        }
      }

      if (!isRecord(slot.uvMapping)) {
        push(issues, `${sPath}.uvMapping`, "must be an object");
      } else {
        const uv = slot.uvMapping;
        if (typeof uv.flipU !== "boolean") {
          push(issues, `${sPath}.uvMapping.flipU`, "must be a boolean");
        }
        if (typeof uv.flipV !== "boolean") {
          push(issues, `${sPath}.uvMapping.flipV`, "must be a boolean");
        }
        if (slot.face === "back" && uv.flipU !== true) {
          push(
            issues,
            `${sPath}.uvMapping.flipU`,
            'back-face slots must set flipU: true to prevent mirrored typography',
          );
        }
        const hasQ = uv.qRange !== undefined;
        const hasQuad = uv.quadId !== undefined;
        if (!hasQ && !hasQuad) {
          push(issues, `${sPath}.uvMapping`, "must define either qRange or quadId");
        }
        if (hasQ) {
          if (checkFiniteTuple(uv.qRange, 2, `${sPath}.uvMapping.qRange`, issues)) {
            if ((uv.qRange as Vec2)[0] >= (uv.qRange as Vec2)[1]) {
              push(issues, `${sPath}.uvMapping.qRange`, "must satisfy q0 < q1");
            }
          }
        }
        if (hasQuad && !isNonEmptyString(uv.quadId)) {
          push(issues, `${sPath}.uvMapping.quadId`, "must be a non-empty string");
        }
      }

      if (typeof slot.defaultFit !== "string" || !FIT_MODES.has(slot.defaultFit as FitMode)) {
        push(issues, `${sPath}.defaultFit`, 'must be "cover", "contain", or "paper-margin"');
      }
      if (!isFiniteNumber(slot.defaultMargin) || slot.defaultMargin < 0 || slot.defaultMargin >= 0.5) {
        push(issues, `${sPath}.defaultMargin`, "must be in [0, 0.5)");
      }
      if (!isRecord(slot.defaultDemoPreset)) {
        push(issues, `${sPath}.defaultDemoPreset`, "must be an object");
      } else {
        const dp = slot.defaultDemoPreset;
        if (typeof dp.kind !== "string" || !DEMO_KINDS.has(dp.kind)) {
          push(issues, `${sPath}.defaultDemoPreset.kind`, 'must be "swiss-grid", "color-chart", "geo-poster", or "blank-stock"');
        }
        if (!isNonNegativeInt(dp.variant)) {
          push(issues, `${sPath}.defaultDemoPreset.variant`, "must be a non-negative integer");
        }
        if (!isFiniteNumber(dp.seed) || !Number.isInteger(dp.seed)) {
          push(issues, `${sPath}.defaultDemoPreset.seed`, "must be an integer");
        }
        if (
          dp.imagePath !== undefined &&
          (typeof dp.imagePath !== "string" ||
            dp.imagePath.length === 0 ||
            dp.imagePath.startsWith("/") ||
            dp.imagePath.includes("..") ||
            /^[a-z]+:/i.test(dp.imagePath))
        ) {
          push(issues, `${sPath}.defaultDemoPreset.imagePath`, "must be a safe relative asset path");
        }
      }
    }
  }

  // demoSequence
  if (!isRecord(input.demoSequence)) {
    push(issues, "demoSequence", "must be an object");
  } else {
    checkPositive(input.demoSequence.durationS, "demoSequence.durationS", issues);
    if (input.demoSequence.fps !== 60) {
      push(issues, "demoSequence.fps", "must equal 60");
    }
    if (!Array.isArray(input.demoSequence.keyframes) || input.demoSequence.keyframes.length < 2) {
      push(issues, "demoSequence.keyframes", "must contain at least 2 keyframes");
    } else {
      for (let i = 0; i < input.demoSequence.keyframes.length; i++) {
        const kf = input.demoSequence.keyframes[i];
        if (!isRecord(kf)) {
          push(issues, `demoSequence.keyframes[${i}]`, "must be an object");
          continue;
        }
        for (const [k, v] of Object.entries(kf)) {
          const validVal =
            typeof v === "boolean" ||
            typeof v === "string" ||
            isFiniteNumber(v);
          if (!validVal) {
            push(
              issues,
              `demoSequence.keyframes[${i}].${k}`,
              "must be a finite number, string, or boolean",
            );
          }
        }
      }
    }
  }

  // fallback2d
  if (!isRecord(input.fallback2d)) {
    push(issues, "fallback2d", "must be an object");
  } else if (
    input.fallback2d.mode !== "strip-quads" &&
    input.fallback2d.mode !== "homography-quads"
  ) {
    push(issues, "fallback2d.mode", 'must be "strip-quads" or "homography-quads"');
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, value: input as unknown as StageManifest };
}

export function assertStageManifest(input: unknown): StageManifest {
  const result = validateStageManifest(input);
  if (!result.ok) {
    const details = result.issues.map((i) => `  - ${i.path}: ${i.message}`).join("\n");
    throw new Error(`Invalid StageManifest:\n${details}`);
  }
  return result.value;
}

export function validateRigModel(
  input: unknown,
  expectedKind?: StageKind,
): ValidationResult<RigModel> {
  const issues: ValidationIssue[] = [];
  if (!isRecord(input)) {
    return { ok: false, issues: [{ path: "$", message: "rig model must be an object" }] };
  }

  if (input.schemaVersion !== STAGE_SCHEMA_VERSION) {
    push(issues, "schemaVersion", `must equal "${STAGE_SCHEMA_VERSION}"`);
  }
  checkFiniteTuple(input.projection, 16, "projection", issues);
  checkFiniteTuple(input.roomProjection, 16, "roomProjection", issues);
  checkFiniteTuple(input.cameraPos, 3, "cameraPos", issues);

  if (!Array.isArray(input.studioMeshes) || input.studioMeshes.length === 0) {
    push(issues, "studioMeshes", "must be a non-empty array");
  } else {
    for (let i = 0; i < input.studioMeshes.length; i++) {
      const m = input.studioMeshes[i];
      const mPath = `studioMeshes[${i}]`;
      if (!isRecord(m)) {
        push(issues, mPath, "must be an object");
        continue;
      }
      if (!isNonEmptyString(m.id)) {
        push(issues, `${mPath}.id`, "must be a non-empty string");
      }
      if (typeof m.role !== "string" || !MESH_ROLES.has(m.role as StudioMeshRole)) {
        push(issues, `${mPath}.role`, 'must be "room", "fixture", or "frame"');
      }
      checkIndexedMesh(m.positions, m.indices, mPath, issues);
    }
  }

  const expectStrip =
    expectedKind === "folded-strip" ||
    expectedKind === "softcover-book" ||
    expectedKind === "pinned-poster" ||
    input.rows !== undefined;
  const expectGallery =
    expectedKind === "framed-gallery" || input.frames !== undefined;

  if (expectStrip) {
    let rowCount = 0;
    if (!Array.isArray(input.rows) || input.rows.length < 2) {
      push(issues, "rows", "must contain at least 2 cross-section rows");
    } else {
      rowCount = input.rows.length;
      let prevQ = -Infinity;
      for (let r = 0; r < input.rows.length; r++) {
        const row = input.rows[r];
        if (!checkFiniteTuple(row, 10, `rows[${r}]`, issues)) {
          break;
        }
        const q = (row as number[])[0]!;
        if (q <= prevQ) {
          push(issues, `rows[${r}][0]`, "q must be strictly ascending");
          break;
        }
        prevQ = q;
      }
    }

    if (!Array.isArray(input.bed) || input.bed.length < 2) {
      push(issues, "bed", "must contain at least 2 [y, z] support points");
    } else {
      let prevY = -Infinity;
      for (let i = 0; i < input.bed.length; i++) {
        const pt = input.bed[i];
        if (!checkFiniteTuple(pt, 2, `bed[${i}]`, issues)) break;
        const y = (pt as Vec2)[0];
        if (y < prevY) {
          push(issues, `bed[${i}][0]`, "bed y coordinates must be non-decreasing");
          break;
        }
        prevY = y;
      }
    }

    if (!Array.isArray(input.stockTop) || input.stockTop.length !== 3) {
      push(issues, "stockTop", "must be a 3-tuple of longitudinal crown height arrays");
    } else {
      let expectedLen = -1;
      for (let c = 0; c < 3; c++) {
        const col = input.stockTop[c];
        if (!Array.isArray(col) || col.length < 2) {
          push(issues, `stockTop[${c}]`, "must be an array of at least 2 finite numbers");
          continue;
        }
        if (expectedLen === -1) expectedLen = col.length;
        else if (col.length !== expectedLen) {
          push(issues, `stockTop[${c}]`, "all 3 stockTop profiles must have equal length");
        }
        for (let j = 0; j < col.length; j++) {
          if (!isFiniteNumber(col[j])) {
            push(issues, `stockTop[${c}][${j}]`, "must be a finite number");
            break;
          }
        }
      }
    }

    if (!Array.isArray(input.poses) || input.poses.length < 2) {
      push(issues, "poses", "must contain at least 2 baked poses");
    } else {
      for (let p = 0; p < input.poses.length; p++) {
        const pose = input.poses[p];
        if (!Array.isArray(pose) || (rowCount > 0 && pose.length !== rowCount)) {
          push(issues, `poses[${p}]`, `must be an array of ${rowCount || ">=2"} pose rows`);
          continue;
        }
        for (let r = 0; r < pose.length; r++) {
          if (!checkFiniteTuple(pose[r], 9, `poses[${p}][${r}]`, issues)) {
            break;
          }
        }
      }
    }
  }

  if (expectGallery) {
    if (!Array.isArray(input.frames) || input.frames.length === 0) {
      push(issues, "frames", "must be a non-empty array");
    } else {
      for (let i = 0; i < input.frames.length; i++) {
        const f = input.frames[i];
        const fPath = `frames[${i}]`;
        if (!isRecord(f)) {
          push(issues, fPath, "must be an object");
          continue;
        }
        if (!isNonEmptyString(f.slotId)) {
          push(issues, `${fPath}.slotId`, "must be a non-empty string");
        }
        if (!Array.isArray(f.printQuad) || f.printQuad.length !== 4) {
          push(issues, `${fPath}.printQuad`, "must be 4 Vec3 corners");
        } else {
          for (let k = 0; k < 4; k++) {
            checkFiniteTuple(f.printQuad[k], 3, `${fPath}.printQuad[${k}]`, issues);
          }
        }
        if (!Array.isArray(f.printUv) || f.printUv.length !== 4) {
          push(issues, `${fPath}.printUv`, "must be 4 Vec2 UV coordinates");
        } else {
          for (let k = 0; k < 4; k++) {
            checkFiniteTuple(f.printUv[k], 2, `${fPath}.printUv[${k}]`, issues);
          }
        }
        if (!Array.isArray(f.glazeQuad) || f.glazeQuad.length !== 4) {
          push(issues, `${fPath}.glazeQuad`, "must be 4 Vec3 corners");
        } else {
          for (let k = 0; k < 4; k++) {
            checkFiniteTuple(f.glazeQuad[k], 3, `${fPath}.glazeQuad[${k}]`, issues);
          }
        }
        if (checkFiniteTuple(f.normal, 3, `${fPath}.normal`, issues)) {
          const [nx, ny, nz] = f.normal as Vec3;
          if (Math.hypot(nx, ny, nz) < 1e-8) {
            push(issues, `${fPath}.normal`, "must be a non-zero normal vector");
          }
        }
        if (!isRecord(f.rabbetMesh)) {
          push(issues, `${fPath}.rabbetMesh`, "must be an object");
        } else {
          checkIndexedMesh(
            f.rabbetMesh.positions,
            f.rabbetMesh.indices,
            `${fPath}.rabbetMesh`,
            issues,
          );
        }
      }
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, value: input as unknown as RigModel };
}

export function assertRigModel(input: unknown, expectedKind?: StageKind): RigModel {
  const result = validateRigModel(input, expectedKind);
  if (!result.ok) {
    const details = result.issues.map((i) => `  - ${i.path}: ${i.message}`).join("\n");
    throw new Error(`Invalid RigModel:\n${details}`);
  }
  return result.value;
}

export function validateStageRegistry(input: unknown): ValidationResult<StageRegistry> {
  const issues: ValidationIssue[] = [];
  if (!isRecord(input)) {
    return { ok: false, issues: [{ path: "$", message: "registry must be an object" }] };
  }
  if (input.schemaVersion !== STAGE_SCHEMA_VERSION) {
    push(issues, "schemaVersion", `must equal "${STAGE_SCHEMA_VERSION}"`);
  }
  if (!Array.isArray(input.stages) || input.stages.length === 0) {
    push(issues, "stages", "must be a non-empty array");
  } else {
    const seenIds = new Set<string>();
    const seenIndices = new Set<number>();
    for (let i = 0; i < input.stages.length; i++) {
      const entry = input.stages[i];
      const ePath = `stages[${i}]`;
      if (!isRecord(entry)) {
        push(issues, ePath, "must be an object");
        continue;
      }
      if (typeof entry.id !== "string" || !STAGE_ID_RE.test(entry.id)) {
        push(issues, `${ePath}.id`, "must match kebab-case stage slug");
      } else if (seenIds.has(entry.id)) {
        push(issues, `${ePath}.id`, `duplicate stage id "${entry.id}"`);
      } else {
        seenIds.add(entry.id);
      }
      if (!isPositiveInt(entry.seriesIndex)) {
        push(issues, `${ePath}.seriesIndex`, "must be a positive integer");
      } else if (seenIndices.has(entry.seriesIndex)) {
        push(issues, `${ePath}.seriesIndex`, `duplicate seriesIndex ${entry.seriesIndex}`);
      } else {
        seenIndices.add(entry.seriesIndex);
      }
      if (!isNonEmptyString(entry.title)) {
        push(issues, `${ePath}.title`, "must be a non-empty string");
      }
      if (!isNonEmptyString(entry.subtitle)) {
        push(issues, `${ePath}.subtitle`, "must be a non-empty string");
      }
      if (typeof entry.kind !== "string" || !STAGE_KINDS.has(entry.kind as StageKind)) {
        push(issues, `${ePath}.kind`, "must be a valid StageKind");
      }
      checkRelativePath(entry.manifest, `${ePath}.manifest`, issues);
      if (entry.status !== "ready" && entry.status !== "planned") {
        push(issues, `${ePath}.status`, 'must be "ready" or "planned"');
      }
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, value: input as unknown as StageRegistry };
}

export function assertStageRegistry(input: unknown): StageRegistry {
  const result = validateStageRegistry(input);
  if (!result.ok) {
    const details = result.issues.map((i) => `  - ${i.path}: ${i.message}`).join("\n");
    throw new Error(`Invalid StageRegistry:\n${details}`);
  }
  return result.value;
}
