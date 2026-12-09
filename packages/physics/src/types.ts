export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

/**
 * 10-element cross-section row:
 * [q, lx, ly, lz, cx, cy, cz, rx, ry, rz]
 * Coordinates in metres (Z-up right-handed Blender gallery space).
 */
export type SectionRow = readonly number[];

export type BoundaryMode = "clamped-pinned" | "clamped-free" | "spine-free";

export interface ChainPhysicsConfig {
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
    /**
     * Optional vertical back-wall plane in Blender Z-up space blocking motion
     * into y > wallPlaneY (outward normal -Y).
     */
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

export interface ParallaxPhysicsConfig {
  solver: "rigid-parallax";
  dampingRatio: number;
  naturalFreqHz: number;
  sleepPosEps: number;
  sleepVelEps: number;
  settleDurationS: number;
}

export interface ChainGeometryInput {
  rows: readonly SectionRow[];
  bed?: readonly Vec2[];
}

export interface GripState {
  q: number;
  across: number;
  y: number;
  z: number;
}

export interface StepBatchResult {
  steps: number;
  moved: boolean;
  isSleeping: boolean;
}
