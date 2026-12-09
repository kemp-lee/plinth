import { describe, expect, it } from "vitest";
import {
  PaperChainSolver,
  RigidParallaxSolver,
  factorCholesky,
  solveCholesky,
  type ChainGeometryInput,
  type ChainPhysicsConfig,
  type ParallaxPhysicsConfig,
  type SectionRow,
  type Vec2,
} from "../src/index.js";

function buildPolylineRows(
  waypoints: readonly Vec2[],
  widthM: number,
  rowsPerFold: number,
): SectionRow[] {
  const halfW = widthM * 0.5;
  const rows: SectionRow[] = [];
  const foldCount = waypoints.length - 1;

  for (let f = 0; f < foldCount; f++) {
    const [y0, z0] = waypoints[f]!;
    const [y1, z1] = waypoints[f + 1]!;
    const startK = f === 0 ? 0 : 1;
    for (let k = startK; k <= rowsPerFold; k++) {
      // Narain et al. (2013): cosine-clustered spacing toward integer creases
      const u = k / rowsPerFold;
      const t = 0.5 * (1 - Math.cos(Math.PI * u));
      const q = f + t;
      const y = y0 + (y1 - y0) * t;
      const z = z0 + (z1 - z0) * t;
      rows.push([q, -halfW, y, z, 0, y, z, halfW, y, z]);
    }
  }
  return rows;
}

function makeHangingStandFixture(): {
  geometry: ChainGeometryInput;
  config: ChainPhysicsConfig;
} {
  const pitch = 0.082;
  const width = 0.104;
  // Panels 0..3 hang down in a gentle zigzag from z=0.371 to z=0.0532;
  // Panel 4..5 runs outgoing (+Y) at z=0.0532 above Panel 5..6 returning (-Y) at z=0.0524
  // with a finite-radius crease fold at q=5 (0.8 mm vertical separation > 0.225 mm selfClearanceM),
  // resting over a crowned bed at z=0.0520.
  const dzHang = (0.371 - 0.0532) / 4; // 0.07945 m per panel (< 0.082)
  const dyZig = Math.sqrt(pitch * pitch - dzHang * dzHang);

  const waypoints: Vec2[] = [
    [-0.025, 0.371],
    [-0.025 + dyZig, 0.371 - dzHang],
    [-0.025, 0.371 - 2 * dzHang],
    [-0.025 + dyZig, 0.371 - 3 * dzHang],
    [-0.025, 0.0532],
    [-0.025 + pitch, 0.0532],
    [-0.025, 0.0524],
  ];

  const rows = buildPolylineRows(waypoints, width, 24);
  // Give the returning panel (q in (5, 6]) a clean finite-radius crease drop at q=5
  // so outgoing (z=0.0532) and returning (z=0.0524) never interpenetrate at rest.
  for (const row of rows) {
    const q = row[0]!;
    if (q > 5.0) {
      const drop = Math.min(1, (q - 5.0) / 0.03);
      const z = 0.0532 - 0.0008 * drop;
      (row as number[])[3] = z;
      (row as number[])[6] = z;
      (row as number[])[9] = z;
    }
  }
  const bed: Vec2[] = [
    [-0.045, 0.05195],
    [0.016, 0.05205],
    [0.075, 0.05195],
  ];

  const config: ChainPhysicsConfig = {
    solver: "inextensible-chain",
    boundaryMode: "clamped-pinned",
    fixedSubstepS: 1 / 120,
    gravityMps2: 9.81,
    sheetWidthM: width,
    foldCount: 6,
    foldPitchM: pitch,
    totalArcLengthM: pitch * 6,
    thicknessOffsetBias: { front: 0.25, back: -0.75 },
    nodesQ: [
      0.14, 0.55, 1, 1.48, 2, 2.48, 3, 3.4, 3.74, 4, 4.25, 4.56, 4.84, 5, 5.24,
      5.5, 5.76, 6,
    ],
    creaseQs: [1, 2, 3, 4, 5],
    clampEndQ: 0.14,
    flexZone: {
      startQ: 0.14,
      endQ: 3.85,
      creaseRadiusM: 0.0011,
      panelRadiusM: 0.012,
    },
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
  };

  return { geometry: { rows, bed }, config };
}

describe("Cholesky SPD solver", () => {
  it("solves symmetric positive-definite linear system with residual < 1e-13", () => {
    const n = 4;
    const orig = new Float64Array([
      10, 2, 1, 0.5,
      2, 9, 1.5, 0.25,
      1, 1.5, 8, 1,
      0.5, 0.25, 1, 7,
    ]);
    const a = new Float64Array(orig);
    const b = new Float64Array([1, -2, 3, -0.5]);
    const x = new Float64Array(n);

    factorCholesky(a, n);
    solveCholesky(a, b, x, n);

    let maxErr = 0;
    for (let i = 0; i < n; i++) {
      let ax = 0;
      for (let j = 0; j < n; j++) {
        ax += orig[i * n + j]! * x[j]!;
      }
      maxErr = Math.max(maxErr, Math.abs(ax - b[i]!));
    }
    expect(maxErr).toBeLessThan(1e-13);
  });
});

describe("PaperChainSolver — 01-hanging-stand physics gates", () => {
  it("preserves inextensibility (< 1e-12 m) and endpoint pin (< 1e-9 m) under aggressive drag & reversal", () => {
    const { geometry, config } = makeHangingStandFixture();
    const sim = new PaperChainSolver(geometry, config);
    const h = config.fixedSubstepS;

    const p0 = sim.grab(2.3, 0.65);
    let maxLenErr = 0;
    let maxEndErr = 0;

    // Pull outward & upward
    for (let s = 0; s < 60; s++) {
      const f = s / 59;
      sim.target(p0[0] - 0.048 * f, p0[1] + 0.032 * f);
      sim.step(h);
      maxLenErr = Math.max(maxLenErr, sim.maxLinkLengthErrorM());
      maxEndErr = Math.max(maxEndErr, sim.endpointErrorM);
    }

    // Swift reversal inward & downward
    for (let s = 0; s < 50; s++) {
      const f = s / 49;
      sim.target(p0[0] - 0.048 + 0.068 * f, p0[1] + 0.032 - 0.05 * f);
      sim.step(h);
      maxLenErr = Math.max(maxLenErr, sim.maxLinkLengthErrorM());
      maxEndErr = Math.max(maxEndErr, sim.endpointErrorM);
    }

    sim.release();
    sim.applyImpulse(1.8, -0.006, 0.003, -0.5);
    for (let s = 0; s < 180; s++) {
      sim.step(h);
      maxLenErr = Math.max(maxLenErr, sim.maxLinkLengthErrorM());
      maxEndErr = Math.max(maxEndErr, sim.endpointErrorM);
    }

    expect(maxLenErr).toBeLessThan(1e-12);
    expect(maxEndErr).toBeLessThan(1e-9);
  });

  it("keeps floor and self-contact penetration strictly below 0.05 mm", () => {
    const { geometry, config } = makeHangingStandFixture();
    const sim = new PaperChainSolver(geometry, config);
    const h = config.fixedSubstepS;

    const p0 = sim.grab(4.4, 0.2);
    let worstPen = 0;

    // Press firmly downward into the folded stack bed
    for (let s = 0; s < 80; s++) {
      sim.target(p0[0] - 0.015, p0[1] - 0.035);
      sim.step(h);
      worstPen = Math.max(worstPen, sim.maxPenetrationM());
    }

    // Snap upward then release to trigger lower fold reversal
    for (let s = 0; s < 30; s++) {
      sim.target(p0[0] - 0.03, p0[1] + 0.03);
      sim.step(h);
      worstPen = Math.max(worstPen, sim.maxPenetrationM());
    }

    sim.release();
    for (let s = 0; s < 180; s++) {
      sim.step(h);
      worstPen = Math.max(worstPen, sim.maxPenetrationM());
    }

    expect(worstPen).toBeLessThan(5e-5);
  });

  it("manages isSleeping lifecycle cleanly (0-work idle, wake, post-release convergence, breeze toggle)", () => {
    const { geometry, config } = makeHangingStandFixture();
    const sim = new PaperChainSolver(geometry, config);
    const h = config.fixedSubstepS;

    // Starts asleep when breeze.defaultEnabled === false
    expect(sim.isSleeping).toBe(true);
    expect(sim.step(h)).toBe(false);
    expect(sim.stepBatch(1 / 60)).toEqual({ steps: 0, moved: false, isSleeping: true });

    // Grab wakes solver
    const p0 = sim.grab(2.2, 0.5);
    expect(sim.isSleeping).toBe(false);
    for (let s = 0; s < 40; s++) {
      sim.target(p0[0] - 0.032, p0[1] + 0.018);
      expect(sim.step(h)).toBe(true);
    }

    // Release and step until settled
    sim.release();
    let settledAt = -1;
    for (let s = 0; s < 2400; s++) {
      sim.step(h);
      if (sim.isSleeping) {
        settledAt = s;
        break;
      }
    }
    expect(settledAt).toBeGreaterThan(0);
    expect(settledAt).toBeLessThan(2400);
    expect(sim.isSleeping).toBe(true);
    expect(Number.isFinite(sim.twistAngle)).toBe(true);
    for (let i = 0; i < sim.linkCount; i++) {
      expect(sim.velocities[i]).toBe(0);
    }

    // Breeze keeps solver awake; disabling breeze lets it sleep again
    sim.setBreeze(true);
    expect(sim.isSleeping).toBe(false);
    for (let s = 0; s < 240; s++) {
      expect(sim.step(h)).toBe(true);
    }
    expect(sim.isSleeping).toBe(false);

    sim.setBreeze(false);
    let breezeSettled = false;
    for (let s = 0; s < 2400; s++) {
      sim.step(h);
      if (sim.isSleeping) {
        breezeSettled = true;
        break;
      }
    }
    expect(breezeSettled).toBe(true);
  });

  it("scales flexural stiffness monotonically across 60, 160, and 300 gsm", () => {
    const runAtGsm = (gsm: number): number => {
      const { geometry, config } = makeHangingStandFixture();
      config.drag.springStiffness = 1.2;
      const sim = new PaperChainSolver(geometry, config, gsm);
      const restMid = sim.sample(2.0);
      sim.grab(2.0, 0);
      sim.target(restMid[0] - 0.025, restMid[1]);
      let steadyDisp = 0;
      for (let s = 0; s < 180; s++) {
        sim.step(config.fixedSubstepS);
        const cur = sim.sample(2.0);
        const d = Math.hypot(cur[0] - restMid[0], cur[1] - restMid[1]);
        expect(Number.isFinite(d)).toBe(true);
        steadyDisp = d;
      }
      return steadyDisp;
    };

    const disp60 = runAtGsm(60);
    const disp160 = runAtGsm(160);
    const disp300 = runAtGsm(300);

    expect(disp60).toBeGreaterThan(disp160);
    expect(disp160).toBeGreaterThan(disp300);
    expect(disp300).toBeGreaterThan(0.0005);
  });

  it("demonstrates timestep-stable damped XPBD torsion convergence across h = 1/60, 1/120, 1/240", () => {
    const runTwist = (h: number): number => {
      const { geometry, config } = makeHangingStandFixture();
      const sim = new PaperChainSolver(geometry, config);
      const p0 = sim.grab(2.0, 0.8);
      const steps = Math.round(0.25 / h);
      let peakAbsTwist = 0;
      for (let s = 0; s < steps; s++) {
        sim.target(p0[0] - 0.03, p0[1] + 0.01);
        sim.step(h);
        expect(Number.isFinite(sim.twistAngle)).toBe(true);
        peakAbsTwist = Math.max(peakAbsTwist, Math.abs(sim.twistAngle));
      }
      return peakAbsTwist;
    };

    const t60 = runTwist(1 / 60);
    const t120 = runTwist(1 / 120);
    const t240 = runTwist(1 / 240);

    expect(t240).toBeGreaterThan(0.01);
    expect(t240).toBeLessThan(1.5);
    expect(Math.abs(t120 - t240)).toBeLessThan(Math.abs(t60 - t240));
  });

  it("matches vertexInto() bit-for-bit with vertex() and anchors q <= clampEndQ", () => {
    const { geometry, config } = makeHangingStandFixture();
    const sim = new PaperChainSolver(geometry, config);
    const p0 = sim.grab(2.1, 0.7);
    for (let s = 0; s < 30; s++) {
      sim.target(p0[0] - 0.025, p0[1] + 0.012);
      sim.step(config.fixedSubstepS);
    }

    const buf = new Float32Array(6);
    const clampedRow = geometry.rows[0]!;
    sim.vertexInto(clampedRow[0]!, clampedRow[1]!, clampedRow[2]!, clampedRow[3]!, 0, buf, 0);
    expect(buf[0]).toBeCloseTo(clampedRow[1]!, 6);
    expect(buf[1]).toBeCloseTo(clampedRow[2]!, 6);
    expect(buf[2]).toBeCloseTo(clampedRow[3]!, 6);

    const midRow = geometry.rows[60]!;
    const seg = sim.locateSegment(midRow[0]!);
    const vRef = sim.vertex(midRow[0]!, midRow[7]!, midRow[8]!, midRow[9]!, seg);
    const outArr = [0, 0, 0];
    sim.vertexInto(midRow[0]!, midRow[7]!, midRow[8]!, midRow[9]!, seg, outArr, 0);
    expect(outArr[0]).toBe(vRef[0]);
    expect(outArr[1]).toBe(vRef[1]);
    expect(outArr[2]).toBe(vRef[2]);
  });

  it("lifts lower stacked panels (4–6) in clamped-pinned mode while keeping bottom seam anchored to the stack", () => {
    const { geometry, config } = makeHangingStandFixture();
    config.boundaryMode = "clamped-pinned";
    config.flexZone.endQ = 5.95;
    config.torsionXpbd.fadeOutRange = [5.95, 1.15];
    config.drag.qRange = [0.35, 5.85];
    config.drag.springStiffness = 11.5;
    config.drag.springDamping = 0.08;
    config.drag.maxForceN = 0.42;

    const sim = new PaperChainSolver(geometry, config);
    const h = config.fixedSubstepS;
    const restQ4 = sim.sample(4.0);
    const restQ5 = sim.sample(5.0);
    const restQ6 = sim.sample(6.0);

    // Grab lower stacked panel region and pull upward/forward
    const p0 = sim.grab(4.35, 0.15);
    let maxPen = 0;
    let maxLenErr = 0;
    let maxPinErr = 0;
    let peakQ4Z = restQ4[1];
    let peakQ5Z = restQ5[1];

    for (let s = 0; s < 120; s++) {
      const f = s / 119;
      sim.target(p0[0] - 0.06 * f, p0[1] + 0.10 * f);
      sim.step(h);
      maxPen = Math.max(maxPen, sim.maxPenetrationM());
      maxLenErr = Math.max(maxLenErr, sim.maxLinkLengthErrorM());
      const curQ6 = sim.sample(6.0);
      maxPinErr = Math.max(maxPinErr, Math.hypot(curQ6[0] - restQ6[0], curQ6[1] - restQ6[1]));
      peakQ4Z = Math.max(peakQ4Z, sim.sample(4.0)[1]);
      peakQ5Z = Math.max(peakQ5Z, sim.sample(5.0)[1]);
    }

    // Lower stacked folds lift off the block while q=6 stays continuously attached
    expect(peakQ4Z - restQ4[1]).toBeGreaterThan(0.03);
    expect(peakQ5Z - restQ5[1]).toBeGreaterThan(0.015);
    expect(maxPinErr).toBeLessThan(1e-9);

    // Release and verify smooth settling back to sleep
    sim.release();
    let settled = false;
    for (let s = 0; s < 2400; s++) {
      sim.step(h);
      maxPen = Math.max(maxPen, sim.maxPenetrationM());
      maxLenErr = Math.max(maxLenErr, sim.maxLinkLengthErrorM());
      const curQ6 = sim.sample(6.0);
      maxPinErr = Math.max(maxPinErr, Math.hypot(curQ6[0] - restQ6[0], curQ6[1] - restQ6[1]));
      if (sim.isSleeping) {
        settled = true;
        break;
      }
    }

    expect(settled).toBe(true);
    expect(maxPen).toBeLessThan(5e-5);
    expect(maxLenErr).toBeLessThan(1e-12);
    expect(maxPinErr).toBeLessThan(1e-9);
  });

  it("unfolds and refolds smoothly via setUnfolded() in clamped-pinned mode without detaching from the stack", () => {
    const { geometry, config } = makeHangingStandFixture();
    config.boundaryMode = "clamped-pinned";
    config.flexZone.endQ = 5.95;
    config.torsionXpbd.fadeOutRange = [5.95, 1.15];

    const sim = new PaperChainSolver(geometry, config);
    const h = config.fixedSubstepS;
    const restQ4 = sim.sample(4.0);
    const restQ5 = sim.sample(5.0);
    const restQ6 = sim.sample(6.0);

    sim.setUnfolded(true);
    expect(sim.isUnfolded).toBe(true);
    expect(sim.isSleeping).toBe(false);

    let maxPen = 0;
    let maxLenErr = 0;
    let maxPinErr = 0;
    let unfoldSettled = false;
    for (let s = 0; s < 2400; s++) {
      sim.step(h);
      maxPen = Math.max(maxPen, sim.maxPenetrationM());
      maxLenErr = Math.max(maxLenErr, sim.maxLinkLengthErrorM());
      const curQ6 = sim.sample(6.0);
      maxPinErr = Math.max(maxPinErr, Math.hypot(curQ6[0] - restQ6[0], curQ6[1] - restQ6[1]));
      if (sim.isSleeping) {
        unfoldSettled = true;
        break;
      }
    }

    expect(unfoldSettled).toBe(true);
    expect(sim.unfoldLevel).toBeCloseTo(1, 3);
    expect(sim.sample(4.0)[1] - restQ4[1]).toBeGreaterThan(0.03);
    expect(sim.sample(5.0)[1] - restQ5[1]).toBeGreaterThan(0.02);
    expect(maxPinErr).toBeLessThan(1e-9);

    // Fold back to rest
    sim.setUnfolded(false);
    expect(sim.isUnfolded).toBe(false);
    expect(sim.isSleeping).toBe(false);

    let refoldSettled = false;
    for (let s = 0; s < 2400; s++) {
      sim.step(h);
      maxPen = Math.max(maxPen, sim.maxPenetrationM());
      maxLenErr = Math.max(maxLenErr, sim.maxLinkLengthErrorM());
      const curQ6 = sim.sample(6.0);
      maxPinErr = Math.max(maxPinErr, Math.hypot(curQ6[0] - restQ6[0], curQ6[1] - restQ6[1]));
      if (sim.isSleeping) {
        refoldSettled = true;
        break;
      }
    }

    expect(refoldSettled).toBe(true);
    expect(sim.unfoldLevel).toBeCloseTo(0, 3);
    expect(maxPen).toBeLessThan(5e-5);
    expect(maxLenErr).toBeLessThan(1e-12);
    expect(maxPinErr).toBeLessThan(1e-9);
    const refoldedQ5 = sim.sample(5.0);
    expect(Math.abs(refoldedQ5[1] - restQ5[1])).toBeLessThan(0.004);
  });
});

describe("PaperChainSolver — generalized boundary modes & scale independence", () => {
  it("supports clamped-free poster swinging against vertical wallPlaneY", () => {
    const pitch = 0.15;
    const width = 0.42;
    const wallY = 0.0;
    const waypoints: Vec2[] = [
      [-0.002, 0.6],
      [-0.002, 0.45],
      [-0.002, 0.3],
      [-0.002, 0.15],
      [-0.002, 0.0],
    ];
    const rows = buildPolylineRows(waypoints, width, 12);
    const { config: baseCfg } = makeHangingStandFixture();
    const config: ChainPhysicsConfig = {
      ...baseCfg,
      boundaryMode: "clamped-free",
      sheetWidthM: width,
      foldCount: 4,
      foldPitchM: pitch,
      totalArcLengthM: pitch * 4,
      nodesQ: [0.1, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4],
      creaseQs: [],
      clampEndQ: 0.1,
      flexZone: { startQ: 0.1, endQ: 3.9, creaseRadiusM: 0.002, panelRadiusM: 0.015 },
      drag: { ...baseCfg.drag, qRange: [0.3, 3.9], maxForceN: 0.6 },
      contact: {
        ...baseCfg.contact,
        regionRangeQ: [0.3, 4],
        selfPairsQ: [],
        wallPlaneY: wallY,
      },
    };

    const sim = new PaperChainSolver({ rows }, config);
    const h = config.fixedSubstepS;
    const restTipY = sim.jointY[sim.linkCount]!;

    // Pull bottom tip outward (-Y) — free endpoint must move significantly
    const p0 = sim.grab(3.8, 0);
    for (let s = 0; s < 50; s++) {
      sim.target(p0[0] - 0.08, p0[1] + 0.02);
      sim.step(h);
    }
    expect(sim.jointY[sim.linkCount]!).toBeLessThan(restTipY - 0.02);
    expect(sim.maxLinkLengthErrorM()).toBeLessThan(1e-12);

    // Push strongly toward wall (+Y) — wallPlaneY blocks penetration
    let worstPen = 0;
    for (let s = 0; s < 80; s++) {
      sim.target(wallY + 0.06, p0[1]);
      sim.step(h);
      worstPen = Math.max(worstPen, sim.maxPenetrationM());
    }
    expect(worstPen).toBeLessThan(5e-5);
    expect(sim.jointY[sim.linkCount]!).toBeLessThanOrEqual(wallY + 5e-5);
  });

  it("supports spine-free cover with XPBD free-corner lift settling onto bed", () => {
    const pitch = 0.07;
    const width = 0.21;
    const waypoints: Vec2[] = [
      [0, 0.0155],
      [0.07, 0.0155],
      [0.14, 0.0155],
      [0.21, 0.0155],
    ];
    const rows = buildPolylineRows(waypoints, width, 12);
    const bed: Vec2[] = [
      [-0.01, 0.015],
      [0.23, 0.015],
    ];
    const { config: baseCfg } = makeHangingStandFixture();
    const config: ChainPhysicsConfig = {
      ...baseCfg,
      boundaryMode: "spine-free",
      sheetWidthM: width,
      foldCount: 3,
      foldPitchM: pitch,
      totalArcLengthM: pitch * 3,
      nodesQ: [0.1, 0.6, 1, 1.5, 2, 2.5, 3],
      creaseQs: [],
      clampEndQ: 0.1,
      flexZone: { startQ: 0.1, endQ: 2.95, creaseRadiusM: 0.002, panelRadiusM: 0.015 },
      torsionXpbd: {
        ...baseCfg.torsionXpbd,
        mode: "free-corner",
        fadeInRange: [0.1, 0.8],
        fadeOutRange: [3.0, 0.5],
      },
      drag: { ...baseCfg.drag, qRange: [0.4, 2.95], maxForceN: 0.4 },
      contact: {
        ...baseCfg.contact,
        regionRangeQ: [0.3, 3],
        selfPairsQ: [],
        wallPlaneY: null,
      },
    };

    const sim = new PaperChainSolver({ rows, bed }, config);
    const h = config.fixedSubstepS;
    const p0 = sim.grab(2.8, 0.9);

    let peakCorner = 0;
    for (let s = 0; s < 50; s++) {
      sim.target(p0[0] - 0.02, p0[1] + 0.06);
      sim.step(h);
      peakCorner = Math.max(peakCorner, Math.abs(sim.cornerLiftM));
    }
    expect(peakCorner).toBeGreaterThan(1e-4);

    // Verify free-corner lift affects tip vertex at q = 3 without vanishing
    const tipRow = rows[rows.length - 1]!;
    const vLeft = sim.vertex(tipRow[0]!, tipRow[1]!, tipRow[2]!, tipRow[3]!);
    const vRight = sim.vertex(tipRow[0]!, tipRow[7]!, tipRow[8]!, tipRow[9]!);
    expect(Math.hypot(vLeft[1] - vRight[1], vLeft[2] - vRight[2])).toBeGreaterThan(1e-4);

    sim.release();
    let settled = false;
    for (let s = 0; s < 2400; s++) {
      sim.step(h);
      if (sim.isSleeping) {
        settled = true;
        break;
      }
    }
    expect(settled).toBe(true);
    expect(sim.maxPenetrationM()).toBeLessThan(5e-5);
    expect(sim.maxLinkLengthErrorM()).toBeLessThan(1e-12);
  });

  it("handles non-hardcoded 3-panel large poster geometry (W=0.50m, P=0.30m)", () => {
    const width = 0.5;
    const pitch = 0.3;
    const waypoints: Vec2[] = [
      [0, 0.9],
      [0.03, 0.6015],
      [0, 0.303],
      [0.03, 0.0045],
    ];
    const rows = buildPolylineRows(waypoints, width, 16);
    const { config: baseCfg } = makeHangingStandFixture();
    const config: ChainPhysicsConfig = {
      ...baseCfg,
      boundaryMode: "clamped-free",
      sheetWidthM: width,
      foldCount: 3,
      foldPitchM: pitch,
      totalArcLengthM: pitch * 3,
      nodesQ: [0.1, 0.5, 1, 1.5, 2, 2.5, 3],
      creaseQs: [1, 2],
      clampEndQ: 0.1,
      flexZone: { startQ: 0.1, endQ: 2.9, creaseRadiusM: 0.003, panelRadiusM: 0.025 },
      drag: { ...baseCfg.drag, qRange: [0.3, 2.9] },
      contact: { ...baseCfg.contact, regionRangeQ: [2.5, 3], selfPairsQ: [] },
    };

    const sim = new PaperChainSolver({ rows }, config);
    sim.applyImpulse(2.0, -0.02, 0.005, 0.4);
    for (let s = 0; s < 120; s++) {
      sim.step(config.fixedSubstepS);
      expect(sim.maxLinkLengthErrorM()).toBeLessThan(1e-12);
    }
  });
});

describe("RigidParallaxSolver", () => {
  const cfg: ParallaxPhysicsConfig = {
    solver: "rigid-parallax",
    dampingRatio: 0.92,
    naturalFreqHz: 4.2,
    sleepPosEps: 0.00005,
    sleepVelEps: 0.0002,
    settleDurationS: 0.25,
  };

  it("starts sleeping, converges smoothly without excessive overshoot, and snaps to sleep", () => {
    const p = new RigidParallaxSolver(cfg);
    expect(p.isSleeping).toBe(true);
    expect(p.step(1 / 120)).toBe(false);

    p.setTarget(0.8, -0.4);
    expect(p.isSleeping).toBe(false);

    let maxX = 0;
    let settled = false;
    for (let s = 0; s < 600; s++) {
      p.step(1 / 120);
      maxX = Math.max(maxX, p.x);
      if (p.isSleeping) {
        settled = true;
        break;
      }
    }

    expect(settled).toBe(true);
    expect(maxX).toBeLessThan(0.82); // dampingRatio 0.92 keeps overshoot tiny
    expect(p.x).toBe(0.8);
    expect(p.y).toBe(-0.4);
    expect(p.vx).toBe(0);
    expect(p.vy).toBe(0);

    p.nudge(0.5, -0.9, 1);
    expect(p.targetX).toBe(1);
    expect(p.targetY).toBe(-1);
    expect(p.isSleeping).toBe(false);

    const batch = p.stepBatch(1 / 60);
    expect(batch.steps).toBe(2);
    expect(batch.moved).toBe(true);

    p.reset();
    expect(p.x).toBe(0);
    expect(p.y).toBe(0);
    expect(p.isSleeping).toBe(true);
  });

  it("converges monotonically with zero overshoot under Stage 2 overdamped calm tuning", () => {
    const calmCfg: ParallaxPhysicsConfig = {
      solver: "rigid-parallax",
      dampingRatio: 1.05,
      naturalFreqHz: 1.35,
      sleepPosEps: 0.00005,
      sleepVelEps: 0.0002,
      settleDurationS: 0.25,
    };
    const p = new RigidParallaxSolver(calmCfg);
    p.setTarget(0.85, -0.5);

    let maxX = -Infinity;
    let minY = Infinity;
    let settled = false;
    for (let s = 0; s < 1500; s++) {
      p.step(1 / 120);
      maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y);
      if (p.isSleeping) {
        settled = true;
        break;
      }
    }

    expect(settled).toBe(true);
    expect(maxX).toBeLessThanOrEqual(0.85 + 1e-4);
    expect(minY).toBeGreaterThanOrEqual(-0.5 - 1e-4);
    expect(p.x).toBe(0.85);
    expect(p.y).toBe(-0.5);
  });
});
