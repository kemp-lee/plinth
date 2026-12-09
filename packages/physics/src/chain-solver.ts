import {
  clamp,
  factorCholesky,
  lerp,
  sampleSectionCenterInto,
  smoothstep,
  solveCholesky,
} from "./cholesky.js";
import type {
  ChainGeometryInput,
  ChainPhysicsConfig,
  GripState,
  SectionRow,
  StepBatchResult,
  Vec2,
  Vec3,
} from "./types.js";

interface ContactProbe {
  q: number;
  seg: number;
  dy: number;
  dz: number;
  floorRelief: number;
  wallRelief: number;
  y: number;
  z: number;
}

interface SelfContactPair {
  pts: ContactProbe[];
  edges: ContactProbe[];
  sign: 1 | -1;
  normalOrient: 1 | -1;
}

function wrapAngle(rad: number): number {
  let a = rad;
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

interface ContactHit {
  gap: number;
  a: ContactProbe;
  b?: ContactProbe;
  c?: ContactProbe;
  f?: number;
  ny: number;
  nz: number;
}

function dot(a: Float64Array, b: Float64Array, n: number): number {
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += a[i]! * b[i]!;
  }
  return sum;
}

/**
 * Clean-room reduced-coordinate inextensible paper chain solver:
 * - Wolf et al. (2021): hybrid 2D centerline solver + 3D developable active sheet.
 * - Grinspun et al. (2003) / Bergou et al. (2006): Discrete Shells dihedral hinge
 *   restoring stiffness scaled by paper basis weight (GSM).
 * - Stein et al. (2018): transverse straight ruling extrusion + flexOffset fillet.
 * - Macklin et al. (2016): damped compliant XPBD transverse torsion & free-corner lift.
 * - Automatic zero-CPU sleep convergence (`isSleeping`).
 */
export class PaperChainSolver {
  private readonly rows: readonly SectionRow[];
  private readonly config: ChainPhysicsConfig;
  private readonly n: number;
  private readonly nodesQ: Float64Array;
  private readonly isCrease: Uint8Array;
  private readonly restY: Float64Array;
  private readonly restZ: Float64Array;
  private readonly len: Float64Array;
  private readonly base: Float64Array;
  private readonly restCos: Float64Array;
  private readonly restSin: Float64Array;

  private readonly ang: Float64Array;
  private readonly vel: Float64Array;
  private readonly prevVel: Float64Array;
  private readonly previous: Float64Array;
  private readonly proposed: Float64Array;
  private readonly k: Float64Array;
  private readonly damping: Float64Array;
  private readonly mass: Float64Array;
  private readonly distal: Float64Array;

  private readonly y: Float64Array;
  private readonly z: Float64Array;
  private readonly prevY: Float64Array;
  private readonly prevZ: Float64Array;
  private readonly dy: Float64Array;
  private readonly dz: Float64Array;

  private readonly a: Float64Array;
  private readonly b: Float64Array;
  private readonly jy: Float64Array;
  private readonly jz: Float64Array;
  private readonly iy: Float64Array;
  private readonly iz: Float64Array;
  private readonly test: Float64Array;
  private readonly imp: Float64Array;
  private readonly work: Float64Array;

  private readonly tmpCenter: [number, number] = [0, 0];
  private readonly tmpFlex: [number, number] = [0, 0];

  private readonly bed: Vec2[];
  private readonly contactProbes: ContactProbe[] = [];
  private readonly selfPairs: SelfContactPair[] = [];

  private gsm: number;
  private massScale = 1;
  private stiffScale = 1;
  private dampScale = 1;

  private time = 0;
  private twist = 0;
  private spin = 0;
  private cornerLift = 0;
  private cornerVel = 0;
  private grip: GripState | null = null;
  private readonly unfoldBias: Float64Array;
  private _unfolded = false;
  private _unfoldLevel = 0;
  private _breezeEnabled: boolean;
  private _isSleeping: boolean;
  private _settleTimer = 0;
  private _accumulator = 0;

  constructor(
    geometry: ChainGeometryInput,
    config: ChainPhysicsConfig,
    initialGsm?: number,
  ) {
    if (geometry.rows.length < 2) {
      throw new Error("PaperChainSolver requires at least 2 cross-section rows.");
    }
    if (config.nodesQ.length < 2) {
      throw new Error("PaperChainSolver requires at least 2 generalized nodesQ.");
    }

    this.rows = geometry.rows;
    this.config = config;
    const nodeCount = config.nodesQ.length;
    const n = nodeCount - 1;
    this.n = n;

    this.nodesQ = Float64Array.from(config.nodesQ);
    this.isCrease = new Uint8Array(nodeCount);
    for (let i = 0; i < nodeCount; i++) {
      const q = this.nodesQ[i]!;
      const isC = config.creaseQs.some((cq) => Math.abs(q - cq) < 1e-3);
      this.isCrease[i] = isC ? 1 : 0;
    }

    this.restY = new Float64Array(nodeCount);
    this.restZ = new Float64Array(nodeCount);
    for (let i = 0; i < nodeCount; i++) {
      sampleSectionCenterInto(this.rows, this.nodesQ[i]!, this.tmpCenter);
      this.restY[i] = this.tmpCenter[0];
      this.restZ[i] = this.tmpCenter[1];
    }

    this.len = new Float64Array(n);
    this.base = new Float64Array(n);
    this.restCos = new Float64Array(n);
    this.restSin = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const dy0 = this.restY[i + 1]! - this.restY[i]!;
      const dz0 = this.restZ[i + 1]! - this.restZ[i]!;
      const l = Math.hypot(dy0, dz0);
      if (l <= 1e-12) {
        throw new Error(`Degenerate zero-length link at index ${i}.`);
      }
      this.len[i] = l;
      const angle = Math.atan2(dz0, dy0);
      this.base[i] = angle;
      this.restCos[i] = dy0 / l;
      this.restSin[i] = dz0 / l;
    }

    this.ang = new Float64Array(n);
    this.vel = new Float64Array(n);
    this.prevVel = new Float64Array(n);
    this.previous = new Float64Array(n);
    this.proposed = new Float64Array(n);
    this.k = new Float64Array(n);
    this.damping = new Float64Array(n);
    this.mass = new Float64Array(n);
    this.distal = new Float64Array(n);

    this.y = new Float64Array(nodeCount);
    this.z = new Float64Array(nodeCount);
    this.prevY = new Float64Array(nodeCount);
    this.prevZ = new Float64Array(nodeCount);
    this.dy = new Float64Array(n);
    this.dz = new Float64Array(n);

    this.a = new Float64Array(n * n);
    this.b = new Float64Array(n);
    this.jy = new Float64Array(n);
    this.jz = new Float64Array(n);
    this.iy = new Float64Array(n);
    this.iz = new Float64Array(n);
    this.test = new Float64Array(n);
    this.imp = new Float64Array(n);
    this.work = new Float64Array(n);

    this.bed = geometry.bed ? geometry.bed.map(([by, bz]) => [by, bz]) : [];

    const { contact } = config;
    const [regMinQ, regMaxQ] = contact.regionRangeQ;
    for (const row of this.rows) {
      const q = row[0]!;
      if (q < regMinQ || q > regMaxQ) continue;
      const seg = this.locateSegment(q);
      const cy = row[5]!;
      const cz = row[6]!;
      const floorRelief =
        this.bed.length >= 2
          ? Math.max(0, this.floorAt(cy) - cz + contact.reliefBiasM)
          : 0;
      const wallRelief =
        contact.wallPlaneY !== null
          ? Math.max(
              0,
              cy - (contact.wallPlaneY - contact.floorClearanceM) + contact.reliefBiasM,
            )
          : 0;
      this.contactProbes.push({
        q,
        seg,
        dy: cy - this.restY[seg]!,
        dz: cz - this.restZ[seg]!,
        floorRelief,
        wallRelief,
        y: cy,
        z: cz,
      });
    }

    for (const [a0, a1, b0, b1, sign] of contact.selfPairsQ) {
      const pts = this.contactProbes.filter((p) => p.q > a0 && p.q < a1);
      const edges = this.contactProbes.filter((p) => p.q > b0 && p.q < b1);
      if (pts.length > 0 && edges.length > 1) {
        // Determine intrinsic 2D segment normal orientation at rest so contact stays
        // valid at any lift or unfold angle (0..180 deg) without vertical gimbal lock.
        const midPt = pts[pts.length >> 1]!;
        const eStart = edges[0]!;
        const eEnd = edges[edges.length - 1]!;
        const sdy = eEnd.y - eStart.y;
        const sdz = eEnd.z - eStart.z;
        const slen = Math.hypot(sdy, sdz);
        let normalOrient: 1 | -1 = sign;
        if (slen > 1e-9) {
          const ny0 = -sdz / slen;
          const nz0 = sdy / slen;
          const midEdgeY = 0.5 * (eStart.y + eEnd.y);
          const midEdgeZ = 0.5 * (eStart.z + eEnd.z);
          const sideDot = (midPt.y - midEdgeY) * ny0 + (midPt.z - midEdgeZ) * nz0;
          if (Math.abs(sideDot) > 1e-9) {
            normalOrient = sideDot >= 0 ? 1 : -1;
          }
        }
        this.selfPairs.push({ pts, edges, sign, normalOrient });
      }
    }

    // Precompute smooth unfold dihedral targets for folded creases
    // (opens lower accordion folds cleanly off the stack without snagging on the bed).
    this.unfoldBias = new Float64Array(n);
    for (let i = 1; i < n; i++) {
      if (this.isCrease[i] !== 1) continue;
      const rel = wrapAngle(this.base[i]! - this.base[i - 1]!);
      if (Math.abs(rel) > 2.4) {
        // Hairpin return fold (q=5): fan open gently so panels 5 & 6 lift cleanly while q=6 stays anchored
        this.unfoldBias[i] = -rel * 0.30;
      } else if (Math.abs(rel) > 1.2) {
        // Stack knee fold (q=4): open upward/forward off the paper stack
        this.unfoldBias[i] = -rel * 0.38;
      } else if (Math.abs(rel) > 0.18) {
        // Slightly relax upper hanging zigzag creases
        this.unfoldBias[i] = -rel * 0.24;
      }
    }

    this.gsm = initialGsm ?? config.stiffness.refGsm;
    this.applyPaperWeight(this.gsm);

    this._breezeEnabled = config.breeze.defaultEnabled;
    this._isSleeping = !this._breezeEnabled;
    this.forward();
  }

  get isSleeping(): boolean {
    return this._isSleeping;
  }

  get breezeEnabled(): boolean {
    return this._breezeEnabled;
  }

  get isUnfolded(): boolean {
    return this._unfolded;
  }

  get unfoldLevel(): number {
    return this._unfoldLevel;
  }

  get paperWeightGsm(): number {
    return this.gsm;
  }

  get linkCount(): number {
    return this.n;
  }

  get currentGrip(): GripState | null {
    return this.grip ? { ...this.grip } : null;
  }

  get twistAngle(): number {
    return this.twist;
  }

  get cornerLiftM(): number {
    return this.cornerLift;
  }

  get endpointErrorM(): number {
    return Math.hypot(
      this.restY[this.n]! - this.y[this.n]!,
      this.restZ[this.n]! - this.z[this.n]!,
    );
  }

  get jointY(): Float64Array {
    return this.y;
  }

  get jointZ(): Float64Array {
    return this.z;
  }

  get angles(): Float64Array {
    return this.ang;
  }

  get velocities(): Float64Array {
    return this.vel;
  }

  private applyPaperWeight(rawGsm: number): void {
    const gsm = Math.max(1, rawGsm);
    const { stiffness, sheetWidthM } = this.config;
    const arealDensity = gsm / 1000;
    const gsmRatio = gsm / stiffness.refGsm;
    const massScale = gsmRatio;
    const stiffScale = Math.pow(gsmRatio, stiffness.exponent);
    const dampScale = Math.sqrt(massScale * stiffScale);

    for (let i = 0; i < this.n; i++) {
      const l = this.len[i]!;
      this.mass[i] = l * sheetWidthM * arealDensity;
      const crease = this.isCrease[i] === 1;
      const baseK =
        i === 0
          ? stiffness.rootNmPerRad
          : crease
            ? stiffness.creaseNmPerRad
            : stiffness.panelNmMPerRad / l;
      const baseD =
        i === 0
          ? stiffness.rootDamping
          : crease
            ? stiffness.creaseDamping
            : stiffness.panelDamping;
      this.k[i] = baseK * stiffScale;
      this.damping[i] = baseD * dampScale;
    }

    let tail = 0;
    for (let i = this.n - 1; i >= 0; i--) {
      const m = this.mass[i]!;
      this.distal[i] = tail + 0.5 * m;
      tail += m;
    }

    this.gsm = gsm;
    this.massScale = massScale;
    this.stiffScale = stiffScale;
    this.dampScale = dampScale;
  }

  setPaperWeight(gsm: number): void {
    if (!Number.isFinite(gsm)) return;
    const clamped = Math.max(1, gsm);
    if (Math.abs(clamped - this.gsm) < 1e-9) return;
    this.applyPaperWeight(clamped);
    this.wake();
  }

  setBreeze(enabled: boolean): void {
    if (this._breezeEnabled === enabled) return;
    this._breezeEnabled = enabled;
    if (enabled) {
      this.wake();
    } else {
      this._settleTimer = 0;
    }
  }

  setUnfolded(enabled: boolean): void {
    if (this._unfolded === enabled) return;
    this._unfolded = enabled;
    this.wake();
  }

  wake(): void {
    this._isSleeping = false;
    this._settleTimer = 0;
  }

  reset(): void {
    this.ang.fill(0);
    this.vel.fill(0);
    this.prevVel.fill(0);
    this.previous.fill(0);
    this.proposed.fill(0);
    this.twist = 0;
    this.spin = 0;
    this.cornerLift = 0;
    this.cornerVel = 0;
    this.grip = null;
    this._unfolded = false;
    this._unfoldLevel = 0;
    this._settleTimer = 0;
    this._accumulator = 0;
    this._isSleeping = !this._breezeEnabled;
    this.forward();
  }

  forward(): void {
    let cy = this.restY[0]!;
    let cz = this.restZ[0]!;
    for (let i = 0; i < this.n; i++) {
      this.y[i] = cy;
      this.z[i] = cz;
      const angle = this.base[i]! + this.ang[i]!;
      const l = this.len[i]!;
      const dY = l * Math.cos(angle);
      const dZ = l * Math.sin(angle);
      this.dy[i] = dY;
      this.dz[i] = dZ;
      cy += dY;
      cz += dZ;
    }
    this.y[this.n] = cy;
    this.z[this.n] = cz;
  }

  locateSegment(q: number): number {
    let i = 0;
    const maxSeg = this.n - 1;
    while (i < maxSeg && this.nodesQ[i + 1]! < q) {
      i++;
    }
    return i;
  }

  locate(q: number): [number, number] {
    const i = this.locateSegment(q);
    const q0 = this.nodesQ[i]!;
    const q1 = this.nodesQ[i + 1]!;
    const span = q1 - q0;
    const t = span > 1e-15 ? clamp((q - q0) / span, 0, 1) : 0;
    return [i, t];
  }

  flexOffsetInto(q: number, seg: number, out: [number, number]): void {
    const { flexZone, foldPitchM } = this.config;
    if (q <= flexZone.startQ || q >= flexZone.endQ) {
      out[0] = 0;
      out[1] = 0;
      return;
    }
    const qA = this.nodesQ[seg]!;
    const qB = this.nodesQ[seg + 1]!;
    const j = Math.abs(q - qA) < Math.abs(q - qB) ? seg : seg + 1;
    if (j === 0 || j >= this.n) {
      out[0] = 0;
      out[1] = 0;
      return;
    }
    const radius =
      this.isCrease[j] === 1 ? flexZone.creaseRadiusM : flexZone.panelRadiusM;
    const distance = Math.abs(q - this.nodesQ[j]!) * foldPitchM;
    if (distance >= radius) {
      out[0] = 0;
      out[1] = 0;
      return;
    }
    const l = j - 1;
    const r = j;
    const u = 1 - distance / radius;
    const factor = 0.25 * radius * u * u;
    out[0] =
      factor *
      (this.dy[r]! / this.len[r]! -
        this.restCos[r]! -
        (this.dy[l]! / this.len[l]! - this.restCos[l]!));
    out[1] =
      factor *
      (this.dz[r]! / this.len[r]! -
        this.restSin[r]! -
        (this.dz[l]! / this.len[l]! - this.restSin[l]!));
  }

  sample(q: number): Vec3 {
    sampleSectionCenterInto(this.rows, q, this.tmpCenter);
    if (q <= this.config.clampEndQ) {
      return [this.tmpCenter[0], this.tmpCenter[1], 0];
    }
    const i = this.locateSegment(q);
    const ry = this.tmpCenter[0] - this.restY[i]!;
    const rz = this.tmpCenter[1] - this.restZ[i]!;
    const a = this.ang[i]!;
    const c = Math.cos(a);
    const s = Math.sin(a);
    this.flexOffsetInto(q, i, this.tmpFlex);
    return [
      this.y[i]! + c * ry - s * rz + this.tmpFlex[0],
      this.z[i]! + s * ry + c * rz + this.tmpFlex[1],
      a,
    ];
  }

  vertexInto(
    q: number,
    x: number,
    y: number,
    z: number,
    segment: number | undefined,
    out: Float32Array | number[],
    offset: number,
  ): void {
    if (q <= this.config.clampEndQ) {
      out[offset] = x;
      out[offset + 1] = y;
      out[offset + 2] = z;
      return;
    }
    const i = segment ?? this.locateSegment(q);
    const a = this.ang[i]!;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const ry = y - this.restY[i]!;
    const rz = z - this.restZ[i]!;

    const { torsionXpbd, sheetWidthM } = this.config;
    const fadeIn = smoothstep(
      (q - torsionXpbd.fadeInRange[0]) / torsionXpbd.fadeInRange[1],
    );
    let env: number;
    let lift: number;
    if (torsionXpbd.mode === "clamped-envelope") {
      const fadeOut = smoothstep(
        (torsionXpbd.fadeOutRange[0] - q) / torsionXpbd.fadeOutRange[1],
      );
      env = fadeIn * fadeOut;
      lift = 0;
    } else {
      env = fadeIn;
      lift = this.cornerLift * env * ((2 * x) / sheetWidthM);
    }

    const bend = this.twist * env;
    const invLen = 1 / this.len[i]!;
    const normalY = -this.dz[i]! * invLen;
    const normalZ = this.dy[i]! * invLen;
    this.flexOffsetInto(q, i, this.tmpFlex);

    const outOfPlane = x * Math.sin(bend) + lift;
    out[offset] = x * Math.cos(bend);
    out[offset + 1] =
      this.y[i]! + c * ry - s * rz + outOfPlane * normalY + this.tmpFlex[0];
    out[offset + 2] =
      this.z[i]! + s * ry + c * rz + outOfPlane * normalZ + this.tmpFlex[1];
  }

  vertex(q: number, x: number, y: number, z: number, segment?: number): Vec3 {
    const out: Vec3 = [0, 0, 0];
    this.vertexInto(q, x, y, z, segment, out, 0);
    return out;
  }

  grab(q: number, across = 0): Vec3 {
    const [minQ, maxQ] = this.config.drag.qRange;
    const clampedQ = clamp(q, minQ, maxQ);
    const clampedAcross = clamp(across, -1, 1);
    const p = this.sample(clampedQ);
    this.grip = { q: clampedQ, across: clampedAcross, y: p[0], z: p[1] };
    this.wake();
    return p;
  }

  target(y: number, z: number): void {
    if (!this.grip || !Number.isFinite(y) || !Number.isFinite(z)) return;
    this.grip.y = y;
    this.grip.z = z;
    this.wake();
  }

  release(): void {
    if (!this.grip) return;
    this.grip = null;
    this.wake();
  }

  private derivatives(seg: number, t: number): void {
    for (let j = 0; j < this.n; j++) {
      const w = j < seg ? 1 : j === seg ? t : 0;
      this.jy[j] = -w * this.dz[j]!;
      this.jz[j] = w * this.dy[j]!;
    }
  }

  private projectEndpoint(vec: Float64Array, ey: number, ez: number): void {
    if (this.config.boundaryMode !== "clamped-pinned") return;
    const n = this.n;
    this.derivatives(n, 0);
    solveCholesky(this.a, this.jy, this.iy, n);
    solveCholesky(this.a, this.jz, this.iz, n);
    const yy = dot(this.jy, this.iy, n);
    const yz = dot(this.jy, this.iz, n);
    const zz = dot(this.jz, this.iz, n);
    const det = yy * zz - yz * yz;
    if (det < 1e-16) return;
    const by = ey - dot(this.jy, vec, n);
    const bz = ez - dot(this.jz, vec, n);
    const ly = (zz * by - yz * bz) / det;
    const lz = (yy * bz - yz * by) / det;
    for (let i = 0; i < n; i++) {
      vec[i] = vec[i]! + this.iy[i]! * ly + this.iz[i]! * lz;
    }
  }

  private pin(): void {
    if (this.config.boundaryMode !== "clamped-pinned") return;
    for (let it = 0; it < 4; it++) {
      const ey = this.restY[this.n]! - this.y[this.n]!;
      const ez = this.restZ[this.n]! - this.z[this.n]!;
      if (Math.hypot(ey, ez) < 1e-11) break;
      this.test.fill(0);
      this.projectEndpoint(this.test, ey, ez);
      for (let i = 0; i < this.n; i++) {
        this.ang[i] = this.ang[i]! + this.test[i]!;
      }
      this.forward();
    }
  }

  private floorAt(y: number): number {
    const b = this.bed;
    if (b.length < 2) return -Infinity;
    const firstY = b[0]![0];
    const lastY = b[b.length - 1]![0];
    if (y < firstY - 0.001 || y > lastY + 0.001) {
      return this.config.contact.offBedFloorM;
    }
    let i = 1;
    while (i < b.length - 1 && b[i]![0] < y) {
      i++;
    }
    const prev = b[i - 1]!;
    const curr = b[i]!;
    const span = curr[0] - prev[0];
    const t = span > 1e-15 ? clamp((y - prev[0]) / span, 0, 1) : 0;
    return lerp(prev[1], curr[1], t) + this.config.contact.floorClearanceM;
  }

  private updateProbePosition(item: ContactProbe): void {
    const i = item.seg;
    const a = this.ang[i]!;
    const c = Math.cos(a);
    const s = Math.sin(a);
    item.y = this.y[i]! + c * item.dy - s * item.dz;
    item.z = this.z[i]! + s * item.dy + c * item.dz;
  }

  private addPointJacobian(
    item: ContactProbe,
    ny: number,
    nz: number,
    weight: number,
    out: Float64Array,
  ): void {
    for (let j = 0; j < item.seg; j++) {
      out[j] = out[j]! + weight * (-ny * this.dz[j]! + nz * this.dy[j]!);
    }
    const seg = item.seg;
    out[seg] =
      out[seg]! +
      weight *
        (-ny * (item.z - this.z[seg]!) + nz * (item.y - this.y[seg]!));
  }

  private findWorstContact(threshold: number): ContactHit | null {
    const { contact } = this.config;
    let worst = threshold;
    let found: ContactHit | null = null;
    const hasBed = this.bed.length >= 2;
    const wallY = contact.wallPlaneY;

    for (const item of this.contactProbes) {
      this.updateProbePosition(item);
      if (hasBed) {
        const floor = this.floorAt(item.y) - item.floorRelief;
        const gap = item.z - floor;
        if (gap < worst) {
          worst = gap;
          found = { gap, a: item, ny: 0, nz: 1 };
        }
      }
      if (wallY !== null) {
        const wallLimit = wallY - contact.floorClearanceM + item.wallRelief;
        const gap = wallLimit - item.y;
        if (gap < worst) {
          worst = gap;
          found = { gap, a: item, ny: -1, nz: 0 };
        }
      }
    }

    const selfCaptureBandM = 0.014;
    for (const pair of this.selfPairs) {
      const { pts, edges, normalOrient } = pair;
      for (const item of pts) {
        for (let j = 1; j < edges.length; j++) {
          const ea = edges[j - 1]!;
          const eb = edges[j]!;
          if (
            Math.abs(item.q - ea.q) < contact.minPairDeltaQ ||
            Math.abs(item.q - eb.q) < contact.minPairDeltaQ
          ) {
            continue;
          }
          const sdy = eb.y - ea.y;
          const sdz = eb.z - ea.z;
          const len2 = sdy * sdy + sdz * sdz;
          if (len2 < 1e-14) continue;
          const f = ((item.y - ea.y) * sdy + (item.z - ea.z) * sdz) / len2;
          if (f <= 0 || f >= 1) continue;
          const segLen = Math.sqrt(len2);
          const ny = normalOrient * (-sdz / segLen);
          const nz = normalOrient * (sdy / segLen);
          const py = ea.y + f * sdy;
          const pz = ea.z + f * sdz;
          const signedDist = (item.y - py) * ny + (item.z - pz) * nz;
          // Ignore points far on the back side when panels are unfolded wide apart
          if (signedDist < -selfCaptureBandM) continue;
          const gap = signedDist - contact.selfClearanceM;
          if (gap < worst) {
            worst = gap;
            found = {
              gap,
              a: item,
              b: ea,
              c: eb,
              f,
              ny,
              nz,
            };
          }
        }
      }
    }

    return found;
  }

  private fillContactJacobian(
    hit: ContactHit,
    ny: number,
    nz: number,
    out: Float64Array,
  ): void {
    out.fill(0);
    this.addPointJacobian(hit.a, ny, nz, 1, out);
    if (hit.b && hit.c && hit.f !== undefined) {
      this.addPointJacobian(hit.b, ny, nz, hit.f - 1, out);
      this.addPointJacobian(hit.c, ny, nz, -hit.f, out);
    }
  }

  private applyContactImpulse(hit: ContactHit, h: number): void {
    const n = this.n;
    const { contact } = this.config;
    this.fillContactJacobian(hit, hit.ny, hit.nz, this.work);
    solveCholesky(this.a, this.work, this.imp, n);
    this.projectEndpoint(this.imp, 0, 0);
    const w = dot(this.work, this.imp, n);
    if (w < 1e-12) return;

    const push = Math.min(-hit.gap + contact.pushSlopM, contact.maxPushM) / w;
    for (let j = 0; j < n; j++) {
      this.ang[j] = this.ang[j]! + push * this.imp[j]!;
    }
    const speed = dot(this.work, this.vel, n);
    const normalImpulse = Math.max(0, -speed / w);
    for (let j = 0; j < n; j++) {
      this.vel[j] = this.vel[j]! + normalImpulse * this.imp[j]!;
    }

    // Tangential Coulomb dry friction acts only while carrying a normal load.
    if (contact.frictionMu > 0) {
      this.fillContactJacobian(hit, hit.nz, -hit.ny, this.work);
      solveCholesky(this.a, this.work, this.imp, n);
      this.projectEndpoint(this.imp, 0, 0);
      const wt = dot(this.work, this.imp, n);
      const cap = contact.frictionMu * (normalImpulse + push / h);
      if (wt > 1e-12 && cap > 0) {
        const tangentImpulse = clamp(
          -dot(this.work, this.vel, n) / wt,
          -cap,
          cap,
        );
        for (let j = 0; j < n; j++) {
          this.vel[j] = this.vel[j]! + tangentImpulse * this.imp[j]!;
        }
      }
    }

    this.forward();
  }

  /**
   * Injects an instantaneous world-space impulse (N*s) at material coordinate q,
   * useful for keyboard nudges and gallery wave sweeps.
   */
  applyImpulse(
    q: number,
    impulseY: number,
    impulseZ: number,
    across = 0,
  ): void {
    if (
      !Number.isFinite(q) ||
      !Number.isFinite(impulseY) ||
      !Number.isFinite(impulseZ)
    ) {
      return;
    }
    this.wake();
    this.forward();

    const n = this.n;
    const A = this.a;
    const hReg = this.config.fixedSubstepS;
    for (let i = 0; i < n; i++) {
      const rowI = i * n;
      for (let j = 0; j < n; j++) {
        const kk = Math.max(i, j);
        const effMass =
          i === j
            ? this.distal[kk]! - this.mass[kk]! / 6
            : this.distal[kk]!;
        A[rowI + j] =
          effMass * (this.dy[i]! * this.dy[j]! + this.dz[i]! * this.dz[j]!);
      }
    }
    for (let i = 0; i < n; i++) {
      const prev = i - 1;
      const c = hReg * this.damping[i]! + hReg * hReg * this.k[i]!;
      A[i * n + i] = A[i * n + i]! + c;
      if (prev >= 0) {
        A[prev * n + prev] = A[prev * n + prev]! + c;
        A[prev * n + i] = A[prev * n + i]! - c;
        A[i * n + prev] = A[i * n + prev]! - c;
      }
    }
    factorCholesky(A, n);

    const [minQ, maxQ] = this.config.drag.qRange;
    const [seg, t] = this.locate(clamp(q, minQ, maxQ));
    this.derivatives(seg, t);
    for (let i = 0; i < n; i++) {
      this.work[i] = this.jy[i]! * impulseY + this.jz[i]! * impulseZ;
    }
    solveCholesky(A, this.work, this.imp, n);
    this.projectEndpoint(this.imp, 0, 0);

    const maxVel = this.config.stiffness.maxAngularVelRadS;
    for (let i = 0; i < n; i++) {
      this.vel[i] = clamp(this.vel[i]! + this.imp[i]!, -maxVel, maxVel);
    }

    const clampedAcross = clamp(across, -1, 1);
    if (Math.abs(clampedAcross) > 1e-6) {
      const normalImp =
        (impulseY * this.dz[seg]! - impulseZ * this.dy[seg]!) / this.len[seg]!;
      const angImp =
        clampedAcross * normalImp * this.config.torsionXpbd.gripTorqueScale;
      const effInertia = this.config.torsionXpbd.inertia * this.massScale;
      this.spin += angImp / Math.max(1e-12, effInertia);
      if (this.config.torsionXpbd.mode === "free-corner") {
        const halfW = 0.5 * this.config.sheetWidthM;
        this.cornerVel +=
          (clampedAcross * normalImp * 0.35 * halfW * halfW) /
          Math.max(1e-12, effInertia);
      }
    }
  }

  private stepXpbdScalar(
    pos: number,
    vel: number,
    extForce: number,
    invMass: number,
    alpha: number,
    beta: number,
    h: number,
  ): [number, number] {
    if (alpha <= 0) {
      const nextVel = (vel + h * invMass * extForce) / (1 + h * beta * invMass);
      return [pos + h * nextVel, nextVel];
    }
    const alphaTilde = alpha / (h * h);
    const gamma = (alpha * beta) / h;
    const pred = pos + h * vel + h * h * invMass * extForce;
    const denom = (1 + gamma) * invMass + alphaTilde;
    const dLambda = (-pred - gamma * (pred - pos)) / Math.max(1e-18, denom);
    const nextPos = pred + invMass * dLambda;
    const nextVel = (nextPos - pos) / h;
    return [nextPos, nextVel];
  }

  step(h: number): boolean {
    if (!Number.isFinite(h) || h <= 0) return false;
    if (this._isSleeping && this.grip === null && !this._breezeEnabled) {
      return false;
    }

    const n = this.n;
    const A = this.a;
    const b = this.b;
    const v = this.vel;
    const { gravityMps2, stiffness, breeze, drag, contact, torsionXpbd, sleep } =
      this.config;

    this.prevY.set(this.y);
    this.prevZ.set(this.z);
    this.prevVel.set(v);

    this.time += h;
    this.forward();

    const air = this._breezeEnabled
      ? breeze.amplitudeN *
        (breeze.weights[0] * Math.sin(this.time * breeze.frequenciesRadS[0]) +
          breeze.weights[1] *
            Math.sin(this.time * breeze.frequenciesRadS[1] + breeze.phaseRad))
      : 0;

    const dragFactor = 1 + h * stiffness.linearAirDrag;
    for (let i = 0; i < n; i++) {
      const rowI = i * n;
      const atten = Math.max(0, 1 - i / breeze.attenuationLinkCount);
      b[i] =
        h *
        (-gravityMps2 *
          this.distal[i]! *
          (this.dy[i]! - this.len[i]! * this.restCos[i]!) +
          air * this.dz[i]! * atten);

      for (let j = 0; j < n; j++) {
        const kk = Math.max(i, j);
        const effMass =
          i === j
            ? this.distal[kk]! - this.mass[kk]! / 6
            : this.distal[kk]!;
        const m =
          effMass * (this.dy[i]! * this.dy[j]! + this.dz[i]! * this.dz[j]!);
        A[rowI + j] = m * dragFactor;
        const vj = v[j]!;
        b[i] =
          b[i]! +
          m * vj +
          h *
            effMass *
            (-this.dz[i]! * this.dy[j]! + this.dy[i]! * this.dz[j]!) *
            vj *
            vj;
      }
    }

    // Smoothly ramp unfold state when toggled
    const targetUnfold = this._unfolded ? 1 : 0;
    if (Math.abs(targetUnfold - this._unfoldLevel) > 1e-5) {
      const rate = 1 - Math.exp(-h * 4.5);
      this._unfoldLevel += (targetUnfold - this._unfoldLevel) * rate;
    } else {
      this._unfoldLevel = targetUnfold;
    }

    // Discrete Shells dihedral hinge implicit stiffness & damping
    for (let i = 0; i < n; i++) {
      const prev = i - 1;
      const restShift = this._unfoldLevel * this.unfoldBias[i]!;
      const d = this.ang[i]! - (prev >= 0 ? this.ang[prev]! : 0) - restShift;
      const ki = this.k[i]!;
      const c = h * this.damping[i]! + h * h * ki;
      A[i * n + i] = A[i * n + i]! + c;
      b[i] = b[i]! - h * ki * d;
      if (prev >= 0) {
        A[prev * n + prev] = A[prev * n + prev]! + c;
        A[prev * n + i] = A[prev * n + i]! - c;
        A[i * n + prev] = A[i * n + prev]! - c;
        b[prev] = b[prev]! + h * ki * d;
      }
    }

    // Gentle compliant lift assist while unfolded.
    // In clamped-pinned mode, lift creases q=4 and q=5 upward/forward so panels 4–6
    // fan smoothly off the paper block while the lower seam q=6 remains physically anchored.
    if (this._unfoldLevel > 1e-4) {
      const level = this._unfoldLevel;
      const applyLift = (
        qTarget: number,
        dyOffset: number,
        dzOffset: number,
        kBase: number,
        dBase: number,
        maxBase: number,
      ) => {
        const qClamped = Math.min(this.nodesQ[n]!, qTarget);
        const [gi, gt] = this.locate(qClamped);
        const pLift = this.sample(qClamped);
        this.derivatives(gi, gt);
        const baseY = lerp(this.restY[gi]!, this.restY[gi + 1]!, gt);
        const baseZ = lerp(this.restZ[gi]!, this.restZ[gi + 1]!, gt);
        const kLift = kBase * level;
        const dLift = dBase * level;
        const maxLiftF = maxBase * level;
        const fy = clamp((baseY + dyOffset * level - pLift[0]) * kLift, -maxLiftF, maxLiftF);
        const fz = clamp((baseZ + dzOffset * level - pLift[1]) * kLift, -maxLiftF, maxLiftF);
        const liftTan = h * dLift + h * h * kLift;
        for (let j = 0; j < n; j++) {
          b[j] = b[j]! + h * (this.jy[j]! * fy + this.jz[j]! * fz);
          const rowJ = j * n;
          for (let kk = 0; kk < n; kk++) {
            A[rowJ + kk] =
              A[rowJ + kk]! +
              liftTan * (this.jy[j]! * this.jy[kk]! + this.jz[j]! * this.jz[kk]!);
          }
        }
      };

      if (this.config.boundaryMode === "clamped-pinned") {
        applyLift(4.0, -0.044, 0.074, 5.8, 0.095, 0.30);
        applyLift(5.0, -0.028, 0.052, 4.2, 0.082, 0.24);
      } else {
        applyLift(4.75, -0.065, 0.105, 4.2, 0.075, 0.22);
      }
    }

    let torque = 0;
    let gripNormal = 0;
    if (this.grip) {
      const g = this.grip;
      const [gi, gt] = this.locate(g.q);
      const p = this.sample(g.q);
      this.derivatives(gi, gt);
      const fy = clamp(
        (g.y - p[0]) * drag.springStiffness,
        -drag.maxForceN,
        drag.maxForceN,
      );
      const fz = clamp(
        (g.z - p[1]) * drag.springStiffness,
        -drag.maxForceN,
        drag.maxForceN,
      );
      const gripTan = h * drag.springDamping + h * h * drag.springStiffness;
      for (let j = 0; j < n; j++) {
        b[j] = b[j]! + h * (this.jy[j]! * fy + this.jz[j]! * fz);
        const rowJ = j * n;
        for (let kk = 0; kk < n; kk++) {
          A[rowJ + kk] =
            A[rowJ + kk]! +
            gripTan *
              (this.jy[j]! * this.jy[kk]! + this.jz[j]! * this.jz[kk]!);
        }
      }
      gripNormal = (fy * this.dz[gi]! - fz * this.dy[gi]!) / this.len[gi]!;
      torque = g.across * gripNormal * torsionXpbd.gripTorqueScale;
    }

    factorCholesky(A, n);
    solveCholesky(A, b, this.test, n);
    this.projectEndpoint(
      this.test,
      (this.restY[n]! - this.y[n]!) / h,
      (this.restZ[n]! - this.z[n]!) / h,
    );

    this.previous.set(this.ang);
    const maxVel = stiffness.maxAngularVelRadS;
    for (let i = 0; i < n; i++) {
      const vi = clamp(this.test[i]!, -maxVel, maxVel);
      v[i] = vi;
      this.ang[i] = this.ang[i]! + h * vi;
    }
    this.forward();
    this.pin();

    let hit = this.findWorstContact(contact.triggerGapM);
    for (let pass = 0; hit && pass < contact.maxIterations; pass++) {
      this.applyContactImpulse(hit, h);
      this.pin();
      hit = this.findWorstContact(contact.triggerGapM);
    }

    if (hit && hit.gap < contact.backtrackTriggerGapM && contact.backtrackSteps > 0) {
      this.proposed.set(this.ang);
      let lo = 0;
      let hi = 1;
      const safeGap = contact.backtrackTriggerGapM * 0.85;
      for (let pass = 0; pass < contact.backtrackSteps; pass++) {
        const mid = 0.5 * (lo + hi);
        for (let i = 0; i < n; i++) {
          this.ang[i] = lerp(this.previous[i]!, this.proposed[i]!, mid);
        }
        this.forward();
        this.pin();
        const invalid = this.findWorstContact(safeGap);
        if (invalid && invalid.gap < safeGap) hi = mid;
        else lo = mid;
      }
      for (let i = 0; i < n; i++) {
        this.ang[i] = lerp(this.previous[i]!, this.proposed[i]!, lo);
        v[i] = v[i]! * lo;
      }
      this.forward();
      this.pin();
    }

    // Damped XPBD transverse torsion (Macklin et al. 2016)
    const wT = 1 / Math.max(1e-12, torsionXpbd.inertia * this.massScale);
    const baseAlpha =
      torsionXpbd.stiffness > 0
        ? 1 / torsionXpbd.stiffness + torsionXpbd.compliance
        : torsionXpbd.compliance;
    const alpha = baseAlpha / this.stiffScale;
    const beta = torsionXpbd.damping * this.dampScale;

    const [nextTwist, nextSpin] = this.stepXpbdScalar(
      this.twist,
      this.spin,
      torque,
      wT,
      alpha,
      beta,
      h,
    );
    this.twist = nextTwist;
    this.spin = nextSpin;

    if (torsionXpbd.mode === "free-corner") {
      const halfW = 0.5 * this.config.sheetWidthM;
      const wC = halfW * halfW * wT;
      const cornerForce = this.grip ? this.grip.across * gripNormal * 0.35 : 0;
      const [nextLift, nextLiftVel] = this.stepXpbdScalar(
        this.cornerLift,
        this.cornerVel,
        cornerForce,
        wC,
        alpha,
        beta,
        h,
      );
      this.cornerLift = clamp(nextLift, -halfW, halfW);
      this.cornerVel = nextLiftVel;
    } else {
      this.cornerLift = 0;
      this.cornerVel = 0;
    }

    // Automatic sleep detection
    if (this.grip !== null || this._breezeEnabled) {
      this._settleTimer = 0;
      this._isSleeping = false;
      return true;
    }

    let maxAngVel = 0;
    let maxAngAccel = 0;
    for (let i = 0; i < n; i++) {
      const av = Math.abs(v[i]!);
      if (av > maxAngVel) maxAngVel = av;
      const aa = Math.abs(v[i]! - this.prevVel[i]!) / h;
      if (aa > maxAngAccel) maxAngAccel = aa;
    }
    let maxPosDrift = 0;
    for (let i = 0; i <= n; i++) {
      const d = Math.hypot(
        this.y[i]! - this.prevY[i]!,
        this.z[i]! - this.prevZ[i]!,
      );
      if (d > maxPosDrift) maxPosDrift = d;
    }

    const unfoldSettled = Math.abs(targetUnfold - this._unfoldLevel) <= 1e-4;
    const quiet =
      unfoldSettled &&
      maxAngVel <= sleep.angularVelEps &&
      maxAngAccel <= sleep.angularVelEps * 25 &&
      Math.abs(this.spin) <= sleep.twistVelEps &&
      Math.abs(this.cornerVel) <= sleep.cornerVelEps &&
      maxPosDrift <= sleep.positionDriftEpsM;

    if (quiet) {
      this._settleTimer += h;
      if (this._settleTimer >= sleep.settleDurationS) {
        this.vel.fill(0);
        this.spin = 0;
        this.cornerVel = 0;
        this._isSleeping = true;
        this._accumulator = 0;
        return false;
      }
    } else {
      this._settleTimer = 0;
    }

    return true;
  }

  stepBatch(dtS: number, maxSubsteps = 12): StepBatchResult {
    if (
      (this._isSleeping && this.grip === null && !this._breezeEnabled) ||
      !Number.isFinite(dtS) ||
      dtS <= 0
    ) {
      return { steps: 0, moved: false, isSleeping: this._isSleeping };
    }
    const fixedH = this.config.fixedSubstepS;
    const clampedDt = Math.min(dtS, fixedH * maxSubsteps);
    this._accumulator += clampedDt;
    let steps = 0;
    let moved = false;
    while (this._accumulator >= fixedH && steps < maxSubsteps) {
      const active = this.step(fixedH);
      this._accumulator -= fixedH;
      steps++;
      moved = true;
      if (!active) {
        this._accumulator = 0;
        break;
      }
    }
    return { steps, moved, isSleeping: this._isSleeping };
  }

  maxLinkLengthErrorM(): number {
    let worst = 0;
    for (let i = 0; i < this.n; i++) {
      const actual = Math.hypot(
        this.y[i + 1]! - this.y[i]!,
        this.z[i + 1]! - this.z[i]!,
      );
      const err = Math.abs(actual - this.len[i]!);
      if (err > worst) worst = err;
    }
    return worst;
  }

  maxPenetrationM(): number {
    const hit = this.findWorstContact(0);
    return hit && hit.gap < 0 ? -hit.gap : 0;
  }
}
