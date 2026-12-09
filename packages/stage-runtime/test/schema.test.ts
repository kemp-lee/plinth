import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAX_TRANSFER_BYTES,
  STAGE_SCHEMA_VERSION,
  assertRigModel,
  assertStageManifest,
  validateRigModel,
  validateStageManifest,
  validateStageRegistry,
  type RigModel,
  type StageManifest,
} from "../src/schema.js";

function makeHangingStandManifest(): StageManifest {
  return {
    schemaVersion: STAGE_SCHEMA_VERSION,
    id: "01-hanging-stand",
    seriesIndex: 1,
    title: "Hanging Stand",
    subtitle: "Concrete gallery corner with matte black steel stand & 6-panel accordion sheet",
    kind: "folded-strip",
    units: "meters",
    upAxis: "Z",
    handedness: "right",
    capabilities: {
      paperWeight: true,
      breeze: true,
      glassGlare: false,
      pointerDrag: true,
      pointerParallax: false,
      frontBackArtwork: true,
      batchUpload: true,
      stripSplit: true,
    },
    budget: {
      maxTransferBytes: DEFAULT_MAX_TRANSFER_BYTES,
      measuredBytes: 680_000,
      assetBreakdown: {
        "assets/studio.webp": 180_000,
        "assets/room.webp": 150_000,
        "assets/baked.webp": 85_000,
      },
    },
    assets: {
      rig: "rig/model.json",
      studioPlate: { path: "assets/studio.webp", width: 1920, height: 1080, colorSpace: "srgb" },
      roomPlate: { path: "assets/room.webp", width: 1920, height: 1080, colorSpace: "srgb" },
      unshadowedPlate: { path: "assets/unshadowed.webp", width: 512, height: 256, colorSpace: "srgb" },
      receiverAtlas: {
        path: "assets/receivers.webp",
        width: 1128,
        height: 320,
        colorSpace: "srgb",
        grid: [3, 2],
        tileSize: [360, 144],
        gutterPx: 8,
      },
      irradiance: {
        path: "assets/baked.webp",
        width: 768,
        height: 1536,
        colorSpace: "linear-sqrt",
        grid: [3, 2],
        tileSize: [256, 768],
        gutterPx: 4,
      },
      edgeAtlas: {
        path: "assets/edges.webp",
        width: 1056,
        height: 480,
        colorSpace: "srgb",
        grid: [2, 2],
        tileSize: [512, 224],
        gutterPx: 8,
      },
    },
    camera: {
      baseAspect: 16 / 9,
      heroFovDeg: 38.2,
      wideFovDeg: 61.9,
      position: [0.38, -0.96, 0.42],
      target: [0, 0.02, 0.19],
      clipNear: 0.05,
      clipFar: 25,
      sensorFit: "HORIZONTAL",
      defaultPreset: "hero",
      presets: {
        wide: { label: "Wide", zoom: 0.72, pan: [0, 0], plateSource: "room" },
        hero: {
          label: "Hero",
          zoom: 1,
          pan: [0, 0],
          plateSource: "studio",
          aspectOverrides: { "4:5": { zoom: 1.12, pan: [0, -0.02] } },
        },
        detail: { label: "Detail", zoom: 1.55, pan: [0, 0.04], plateSource: "studio" },
      },
    },
    lighting: {
      mode: "pose-space",
      irradianceScale: 1.85,
      viewTransform: "agx",
      exposureEV: 0,
      proxyLights: [
        { id: "key-left", direction: [-0.52, -0.35, 0.78], weight: 0.62 },
        { id: "fill-right", direction: [0.44, -0.52, 0.73], weight: 0.3 },
        { id: "kicker-top", direction: [0.08, 0.3, 0.95], weight: 0.24 },
      ],
      poseSpace: {
        poseCount: 6,
        foldCount: 6,
        railSampleQs: [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6],
        zones: [
          { rangeIndices: [0, 5], blendRangeQ: [0.5, 2.4] },
          { rangeIndices: [2, 7], blendRangeQ: [2.0, 3.8] },
          { rangeIndices: [5, 10], blendRangeQ: [3.6, 4.8] },
          { rangeIndices: [7, 12], blendRangeQ: [4.0, 5.2] },
        ],
        softmax: { minVarianceM2: 2.5e-8, relativeScale: 0.1 },
        visibility: {
          normalBiasM: 3.5e-5,
          minDistanceM: 4.5e-5,
          selfExcludeMarginQ: 0.018,
          ambientFloor: 0.035,
        },
        residualSheet: {
          expGain: 1.45,
          expMin: -0.55,
          expMax: 0.65,
          addGain: 0.032,
          minShade: 0.002,
        },
        residualReceiver: {
          expGain: 1.2,
          expMin: -0.5,
          expMax: 0.6,
          addGain: 0.055,
          maxOverFree: 1.05,
        },
        irradianceUvPadding: {
          frontRect: [0.0156, 0.0104, 0.4844, 0.9896],
          backRect: [0.5156, 0.0104, 0.9844, 0.9896],
        },
      },
    },
    receiver: {
      cleanRect: [0.35, 0.56, 0.3, 0.4],
      activeRect: [0.42, 0.69, 0.17, 0.12],
      bounds: [-0.041, 0.041, 0.024, 0.052],
      edgeAtlas: {
        strataCount: 30,
        nyquistStart: 0.23,
        nyquistEnd: 0.55,
        tilePx: [512, 224],
        gutterPx: 8,
      },
    },
    paper: {
      defaultGsm: 160,
      minGsm: 60,
      maxGsm: 300,
      thicknessAtDefaultGsmM: 0.0002,
      caliperExponent: 1,
      albedoLinear: [0.92, 0.915, 0.895],
      backfaceAlbedoLinear: [0.86, 0.855, 0.835],
      rimAlbedoLinear: [0.82, 0.81, 0.785],
      specBase: 0.0015,
      specShadeScale: 0.0045,
      specFresnelStrength: 0.045,
      specFresnelPower: 4,
    },
    physics: {
      solver: "inextensible-chain",
      boundaryMode: "clamped-pinned",
      fixedSubstepS: 1 / 120,
      gravityMps2: 9.81,
      sheetWidthM: 0.104,
      foldCount: 6,
      foldPitchM: 0.082,
      totalArcLengthM: 0.492,
      thicknessOffsetBias: { front: 0.25, back: -0.75 },
      nodesQ: [0.14, 0.55, 1, 1.48, 2, 2.48, 3, 3.4, 3.74, 4, 4.25, 4.56, 4.84, 5, 5.24, 5.5, 5.76, 6],
      creaseQs: [1, 2, 3, 4, 5],
      clampEndQ: 0.14,
      flexZone: { startQ: 0.14, endQ: 3.85, creaseRadiusM: 0.0011, panelRadiusM: 0.012 },
      stiffness: {
        refGsm: 160,
        exponent: 2.6,
        rootNmPerRad: 0.032,
        creaseNmPerRad: 0.0018,
        panelNmMPerRad: 0.00026,
        rootDamping: 0.00048,
        creaseDamping: 0.000045,
        panelDamping: 0.00013,
        linearAirDrag: 2.8,
        maxAngularVelRadS: 14,
      },
      torsionXpbd: {
        mode: "clamped-envelope",
        inertia: 0.0000036,
        stiffness: 0.027,
        damping: 0.00048,
        compliance: 0.00002,
        fadeInRange: [0.14, 1.35],
        fadeOutRange: [3.85, 0.92],
        gripTorqueScale: 0.016,
      },
      drag: {
        qRange: [0.38, 5.65],
        springStiffness: 9,
        springDamping: 0.055,
        maxForceN: 0.25,
        maxDeltaY: [-0.054, 0.025],
        maxDeltaZ: [-0.021, 0.047],
        pxToMeterClamp: [0.00042, 0.0011],
        screenAxes: [
          [0.84, 0.2],
          [0, -1],
        ],
      },
      breeze: {
        defaultEnabled: false,
        amplitudeN: 0.0011,
        frequenciesRadS: [1.83, 3.13],
        weights: [0.65, 0.35],
        phaseRad: 0.7,
        attenuationLinkCount: 10,
      },
      contact: {
        floorClearanceM: 0.00022,
        offBedFloorM: 0.00011,
        reliefBiasM: 0.000006,
        selfClearanceM: 0.000225,
        regionRangeQ: [3.65, 6],
        selfPairsQ: [
          [4.012, 4.992, 5.008, 5.988, 1],
          [5.008, 5.988, 4.012, 4.992, -1],
        ],
        minPairDeltaQ: 0.045,
        frictionMu: 0.34,
        triggerGapM: -0.000003,
        maxPushM: 0.0025,
        pushSlopM: 0.000012,
        maxIterations: 10,
        backtrackTriggerGapM: -0.000007,
        backtrackSteps: 8,
        wallPlaneY: null,
      },
      sleep: {
        angularVelEps: 0.0001,
        twistVelEps: 0.0001,
        cornerVelEps: 0.00001,
        positionDriftEpsM: 0.000002,
        settleDurationS: 0.35,
      },
    },
    slots: [
      {
        id: "front-1",
        label: "Front Panel 1",
        face: "front",
        aspectRatio: 1.2683,
        physicalSizeM: [0.104, 0.082],
        atlas: {
          group: "front",
          tileSizePx: [1024, 808],
          gutterPx: 16,
          gridPos: [0, 0],
          gridShape: [2, 3],
        },
        uvMapping: { qRange: [0, 1], flipU: false, flipV: false },
        defaultFit: "cover",
        defaultMargin: 0,
        defaultDemoPreset: { kind: "swiss-grid", variant: 1, seed: 101 },
      },
      {
        id: "back-1",
        label: "Back Panel 1",
        face: "back",
        aspectRatio: 1.2683,
        physicalSizeM: [0.104, 0.082],
        atlas: {
          group: "back",
          tileSizePx: [1024, 808],
          gutterPx: 16,
          gridPos: [0, 0],
          gridShape: [2, 3],
        },
        uvMapping: { qRange: [0, 1], flipU: true, flipV: false },
        defaultFit: "cover",
        defaultMargin: 0,
        defaultDemoPreset: { kind: "blank-stock", variant: 0, seed: 201 },
      },
    ],
    demoSequence: {
      durationS: 5.5,
      fps: 60,
      keyframes: [
        { t: 0, action: "rest" },
        { t: 1.8, action: "pull", q: 2.4, dy: -0.036, dz: 0.024 },
        { t: 5.5, action: "release" },
      ],
    },
    fallback2d: { mode: "strip-quads" },
  };
}

function makeTriptychManifest(): StageManifest {
  return {
    schemaVersion: STAGE_SCHEMA_VERSION,
    id: "02-gallery-triptych",
    seriesIndex: 2,
    title: "Gallery Triptych",
    subtitle: "Cast-in-place concrete wall with three matte black glazed frames",
    kind: "framed-gallery",
    units: "meters",
    upAxis: "Z",
    handedness: "right",
    capabilities: {
      paperWeight: false,
      breeze: false,
      glassGlare: true,
      pointerDrag: false,
      pointerParallax: true,
      frontBackArtwork: false,
      batchUpload: true,
      stripSplit: false,
    },
    budget: {
      maxTransferBytes: DEFAULT_MAX_TRANSFER_BYTES,
      measuredBytes: 510_000,
      assetBreakdown: {
        "assets/studio.webp": 240_000,
        "assets/room.webp": 190_000,
      },
    },
    assets: {
      rig: "rig/model.json",
      studioPlate: { path: "assets/studio.webp", width: 1920, height: 1080, colorSpace: "srgb" },
      roomPlate: { path: "assets/room.webp", width: 1920, height: 1080, colorSpace: "srgb" },
      irradiance: {
        path: "assets/irradiance.webp",
        width: 816,
        height: 376,
        colorSpace: "linear-sqrt",
        grid: [3, 1],
        tileSize: [256, 360],
        gutterPx: 8,
      },
      glazeReflection: { path: "assets/glaze-refl.webp", width: 1024, height: 512, colorSpace: "srgb" },
    },
    camera: {
      baseAspect: 16 / 9,
      heroFovDeg: 39.6,
      wideFovDeg: 55.8,
      position: [0, -2.55, 1.45],
      target: [0, 0, 1.45],
      clipNear: 0.1,
      clipFar: 25,
      sensorFit: "HORIZONTAL",
      defaultPreset: "hero",
      presets: {
        wide: { label: "Wide", zoom: 0.78, pan: [0, 0], plateSource: "room" },
        hero: { label: "Hero", zoom: 1, pan: [0, 0], plateSource: "studio" },
        detail: { label: "Detail", zoom: 1.45, pan: [0, 0], plateSource: "studio" },
      },
      parallax: {
        maxShiftX_m: 0.18,
        maxShiftZ_m: 0.08,
        maxYawDeg: 4.5,
        maxPitchDeg: 2.5,
        dampingRatio: 0.92,
        naturalFreqHz: 4.2,
      },
    },
    lighting: {
      mode: "static-irradiance",
      irradianceScale: 1.65,
      viewTransform: "agx",
      exposureEV: 0,
      proxyLights: [
        { id: "gallery-wash-left", direction: [-0.35, -0.78, 0.52], weight: 0.52 },
        { id: "gallery-wash-right", direction: [0.35, -0.78, 0.52], weight: 0.48 },
      ],
    },
    glazing: {
      ior: 1.52,
      defaultIntensity: 0.38,
      minIntensity: 0,
      maxIntensity: 0.85,
      recessDepthM: 0.016,
      frameDepthM: 0.028,
      parallaxGain: 0.45,
      tintLinear: [0.97, 0.99, 0.985],
      blurSpread: 0,
    },
    paper: {
      defaultGsm: 240,
      minGsm: 120,
      maxGsm: 300,
      thicknessAtDefaultGsmM: 0.00028,
      caliperExponent: 1,
      albedoLinear: [0.94, 0.935, 0.92],
      backfaceAlbedoLinear: [0.9, 0.9, 0.88],
      rimAlbedoLinear: [0.85, 0.85, 0.83],
      specBase: 0.001,
      specShadeScale: 0.003,
      specFresnelStrength: 0.02,
      specFresnelPower: 4,
    },
    physics: {
      solver: "rigid-parallax",
      dampingRatio: 0.92,
      naturalFreqHz: 4.2,
      sleepPosEps: 0.00005,
      sleepVelEps: 0.0002,
      settleDurationS: 0.25,
    },
    slots: [
      {
        id: "frame-left",
        label: "Left Frame",
        face: "front",
        aspectRatio: 0.6746,
        physicalSizeM: [0.456, 0.676],
        atlas: { group: "dedicated", tileSizePx: [1536, 2160], gutterPx: 0 },
        uvMapping: { quadId: "frame-left", flipU: false, flipV: false },
        defaultFit: "paper-margin",
        defaultMargin: 0.08,
        defaultDemoPreset: { kind: "geo-poster", variant: 1, seed: 301 },
      },
      {
        id: "frame-center",
        label: "Center Frame",
        face: "front",
        aspectRatio: 0.6746,
        physicalSizeM: [0.456, 0.676],
        atlas: { group: "dedicated", tileSizePx: [1536, 2160], gutterPx: 0 },
        uvMapping: { quadId: "frame-center", flipU: false, flipV: false },
        defaultFit: "paper-margin",
        defaultMargin: 0.08,
        defaultDemoPreset: { kind: "color-chart", variant: 2, seed: 302 },
      },
      {
        id: "frame-right",
        label: "Right Frame",
        face: "front",
        aspectRatio: 0.6746,
        physicalSizeM: [0.456, 0.676],
        atlas: { group: "dedicated", tileSizePx: [1536, 2160], gutterPx: 0 },
        uvMapping: { quadId: "frame-right", flipU: false, flipV: false },
        defaultFit: "paper-margin",
        defaultMargin: 0.08,
        defaultDemoPreset: { kind: "swiss-grid", variant: 3, seed: 303 },
      },
    ],
    demoSequence: {
      durationS: 5.5,
      fps: 60,
      keyframes: [
        { t: 0, shiftX: -0.15, shiftZ: 0 },
        { t: 2.75, shiftX: 0.15, shiftZ: 0.02 },
        { t: 5.5, shiftX: 0, shiftZ: 0 },
      ],
    },
    fallback2d: { mode: "homography-quads" },
  };
}

function makeIdentityMat4(): RigModel["projection"] {
  return [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ];
}

function makeFoldedStripRig(): RigModel {
  return {
    schemaVersion: STAGE_SCHEMA_VERSION,
    projection: makeIdentityMat4(),
    roomProjection: makeIdentityMat4(),
    cameraPos: [0.38, -0.96, 0.42],
    studioMeshes: [
      {
        id: "gallery-wall",
        role: "room",
        positions: [-2, 0.58, 0, 2, 0.58, 0, 0, 0.58, 2],
        indices: [0, 1, 2],
      },
    ],
    rows: [
      [0, -0.052, 0, 0.368, 0, 0, 0.368, 0.052, 0, 0.368],
      [6, -0.052, 0.04, 0.052, 0, 0.04, 0.052, 0.052, 0.04, 0.052],
    ],
    bed: [
      [-0.041, 0.052],
      [0.041, 0.052],
    ],
    stockTop: [
      [0.052, 0.052],
      [0.0523, 0.0523],
      [0.052, 0.052],
    ],
    poses: [
      [
        [-0.052, 0, 0.368, 0, 0, 0.368, 0.052, 0, 0.368],
        [-0.052, 0.04, 0.052, 0, 0.04, 0.052, 0.052, 0.04, 0.052],
      ],
      [
        [-0.052, 0, 0.368, 0, 0, 0.368, 0.052, 0, 0.368],
        [-0.052, 0.03, 0.052, 0, 0.03, 0.052, 0.052, 0.03, 0.052],
      ],
    ],
  };
}

function makeFramedGalleryRig(): RigModel {
  return {
    schemaVersion: STAGE_SCHEMA_VERSION,
    projection: makeIdentityMat4(),
    roomProjection: makeIdentityMat4(),
    cameraPos: [0, -2.55, 1.45],
    studioMeshes: [
      {
        id: "gallery-wall",
        role: "room",
        positions: [-2.4, 0, 0, 2.4, 0, 0, 0, 0, 2.8],
        indices: [0, 1, 2],
      },
    ],
    frames: [
      {
        slotId: "frame-center",
        printQuad: [
          [-0.228, -0.005, 1.112],
          [0.228, -0.005, 1.112],
          [0.228, -0.005, 1.788],
          [-0.228, -0.005, 1.788],
        ],
        printUv: [
          [0, 1],
          [1, 1],
          [1, 0],
          [0, 0],
        ],
        glazeQuad: [
          [-0.228, -0.021, 1.112],
          [0.228, -0.021, 1.112],
          [0.228, -0.021, 1.788],
          [-0.228, -0.021, 1.788],
        ],
        normal: [0, -1, 0],
        rabbetMesh: {
          positions: [-0.24, -0.028, 1.1, 0.24, -0.028, 1.1, 0.24, -0.028, 1.8],
          indices: [0, 1, 2],
        },
      },
    ],
  };
}

describe("StageManifest schema validator", () => {
  it("accepts valid 01-hanging-stand manifest", () => {
    const res = validateStageManifest(makeHangingStandManifest());
    expect(res.ok).toBe(true);
    expect(() => assertStageManifest(makeHangingStandManifest())).not.toThrow();
  });

  it("accepts valid 02-gallery-triptych manifest", () => {
    const res = validateStageManifest(makeTriptychManifest());
    expect(res.ok).toBe(true);
  });

  it("rejects wrong schemaVersion", () => {
    const bad = makeHangingStandManifest() as unknown as Record<string, unknown>;
    bad.schemaVersion = "2.0.0";
    const res = validateStageManifest(bad);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.issues.some((i) => i.path === "schemaVersion")).toBe(true);
    }
  });

  it("rejects path traversal in asset paths", () => {
    const bad = makeHangingStandManifest();
    bad.assets.studioPlate.path = "../secret.webp";
    const res = validateStageManifest(bad);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.issues.some((i) => i.path === "assets.studioPlate.path")).toBe(true);
    }
  });

  it("rejects mirrored back-face slots (flipU !== true)", () => {
    const bad = makeHangingStandManifest();
    bad.slots[1]!.uvMapping.flipU = false;
    const res = validateStageManifest(bad);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.issues.some((i) => i.path === "slots[1].uvMapping.flipU")).toBe(true);
    }
  });

  it("rejects duplicate slot IDs", () => {
    const bad = makeHangingStandManifest();
    bad.slots[1]!.id = "front-1";
    const res = validateStageManifest(bad);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.issues.some((i) => i.path === "slots[1].id")).toBe(true);
    }
  });

  it("rejects kind/solver mismatch and missing glazing on framed-gallery", () => {
    const bad = makeTriptychManifest();
    delete bad.glazing;
    (bad as unknown as { physics: unknown }).physics = makeHangingStandManifest().physics;
    const res = validateStageManifest(bad);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.issues.some((i) => i.path === "physics.solver")).toBe(true);
      expect(res.issues.some((i) => i.path === "glazing")).toBe(true);
    }
  });

  it("rejects missing poseSpace when lighting.mode is pose-space", () => {
    const bad = makeHangingStandManifest();
    delete bad.lighting.poseSpace;
    const res = validateStageManifest(bad);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.issues.some((i) => i.path === "lighting.poseSpace")).toBe(true);
    }
  });

  it("rejects non-monotonic nodesQ", () => {
    const bad = makeHangingStandManifest();
    if (bad.physics.solver === "inextensible-chain") {
      bad.physics.nodesQ[3] = bad.physics.nodesQ[2]!;
    }
    const res = validateStageManifest(bad);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.issues.some((i) => i.path === "physics.nodesQ[3]")).toBe(true);
    }
  });
});

describe("RigModel schema validator", () => {
  it("accepts valid folded-strip and framed-gallery rigs", () => {
    expect(validateRigModel(makeFoldedStripRig(), "folded-strip").ok).toBe(true);
    expect(validateRigModel(makeFramedGalleryRig(), "framed-gallery").ok).toBe(true);
    expect(() => assertRigModel(makeFoldedStripRig(), "folded-strip")).not.toThrow();
  });

  it("rejects out-of-bounds triangle index", () => {
    const bad = makeFoldedStripRig();
    bad.studioMeshes[0]!.indices = [0, 1, 99];
    const res = validateRigModel(bad, "folded-strip");
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.issues.some((i) => i.path === "studioMeshes[0].indices[2]")).toBe(true);
    }
  });
});

describe("stages/registry.json", () => {
  it("passes StageRegistry validation", () => {
    const registryPath = resolve(import.meta.dirname, "../../../stages/registry.json");
    const parsed: unknown = JSON.parse(readFileSync(registryPath, "utf8"));
    const res = validateStageRegistry(parsed);
    expect(res.ok).toBe(true);
  });
});
