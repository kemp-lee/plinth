import type { PoseSpaceConfig, ProxyLight } from "./schema.js";

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

/**
 * Analytical 2D finite-width hemisphere visibility + proxy-light directional
 * incident transfer, matching the folded-strip vertex shader identically.
 */
export function computeTransfer(
  px: number,
  py: number,
  pz: number,
  nx: number,
  ny: number,
  nz: number,
  q: number,
  rail: Float32Array,
  halfWidth: number,
  poseSpace: PoseSpaceConfig,
  proxyLights: readonly ProxyLight[],
): [number, number] {
  const { normalBiasM, minDistanceM, selfExcludeMarginQ, ambientFloor } = poseSpace.visibility;
  const normYZ = Math.hypot(ny + 1e-7, nz + 1e-7);
  const nY = (ny + 1e-7) / normYZ;
  const nZ = (nz + 1e-7) / normYZ;
  const y = py + nY * normalBiasM;
  const z = pz + nZ * normalBiasM;

  let open = 1;
  const foldCount = poseSpace.foldCount;
  for (let f = 0; f < foldCount; f++) {
    if (q > f - selfExcludeMarginQ && q < f + 1 + selfExcludeMarginQ) continue;
    let cover = 0;
    for (let k = 0; k < 2; k++) {
      const i = 2 * (f * 2 + k);
      const ay = rail[i]! - y;
      const az = rail[i + 1]! - z;
      const by = rail[i + 2]! - y;
      const bz = rail[i + 3]! - z;
      const ha = nY * ay + nZ * az;
      const hb = nY * by + nZ * bz;
      if (Math.max(ha, hb) <= 0) continue;

      const ey = by - ay;
      const ez = bz - az;
      const u = clamp01(-(ay * ey + az * ez) / Math.max(1e-10, ey * ey + ez * ez));
      const distance = Math.max(minDistanceM, Math.hypot(ay + u * ey, az + u * ez));
      const va = ay * nZ - az * nY;
      const vb = by * nZ - bz * nY;
      const sa = ha <= 0 ? Math.sign(va) : va / Math.max(1e-6, Math.hypot(ay, az));
      const sb = hb <= 0 ? Math.sign(vb) : vb / Math.max(1e-6, Math.hypot(by, bz));
      const left = Math.max(0, halfWidth - px);
      const right = Math.max(0, halfWidth + px);
      cover +=
        0.25 *
        Math.abs(sa - sb) *
        (left / Math.hypot(left, distance) + right / Math.hypot(right, distance));
    }
    open *= 1 - clamp01(Math.min(cover, 0.9999));
  }

  let inc = 0.39;
  for (const light of proxyLights) {
    const [lx, ly, lz] = light.direction;
    const len = Math.hypot(lx, ly, lz) || 1;
    const ndl = Math.max(0, (lx * nx + ly * ny + lz * nz) / len);
    inc += light.weight * ndl;
  }
  return [(ambientFloor + (1 - ambientFloor) * open) * inc, open];
}

export function buildReferenceAttributes(
  shapes: readonly Float32Array[],
  normals: readonly Float32Array[],
  uv: Float32Array,
  poseRails: readonly Float32Array[],
  halfWidth: number,
  poseSpace: PoseSpaceConfig,
  proxyLights: readonly ProxyLight[],
  isBed: boolean,
): { refA: Float32Array; refB: Float32Array } {
  const vertFloats = shapes[0]!.length;
  const vertCount = vertFloats / 3;
  const refA = new Float32Array(vertFloats);
  const refB = new Float32Array(vertFloats);
  const poseCount = Math.min(6, poseRails.length);

  for (let i = 0; i < vertCount; i++) {
    const k = i * 3;
    const q = isBed ? -2 : uv[i * 2 + 1]!;
    for (let j = 0; j < poseCount; j++) {
      const stateIdx = isBed ? 0 : j;
      const s = shapes[stateIdx]!;
      const n = normals[stateIdx]!;
      const [sheetVal, bedVal] = computeTransfer(
        s[k]!,
        s[k + 1]!,
        s[k + 2]!,
        n[k]!,
        n[k + 1]!,
        n[k + 2]!,
        q,
        poseRails[j]!,
        halfWidth,
        poseSpace,
        proxyLights,
      );
      const val = isBed ? bedVal : sheetVal;
      if (j < 3) refA[k + j] = val;
      else refB[k + (j - 3)] = val;
    }
  }
  return { refA, refB };
}

/**
 * Cyclic hysteresis-path projection & softmax pose blending over a vertical zone.
 */
export function computePoseWeights(
  liveRail: Float32Array,
  poseRails: readonly Float32Array[],
  startFloatIdx: number,
  endFloatIdx: number,
  minVarianceM2: number,
  relativeScale: number,
  outWeights: Float32Array,
): void {
  const count = poseRails.length;
  outWeights.fill(0);
  const spanCount = Math.max(1, endFloatIdx - startFloatIdx);
  let nearest = Infinity;

  const ts = new Float64Array(count);
  const errs = new Float64Array(count);

  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count;
    const a = poseRails[i]!;
    const b = poseRails[next]!;
    let dot = 0;
    let span = 0;
    for (let k = startFloatIdx; k < endFloatIdx; k++) {
      const d = b[k]! - a[k]!;
      dot += (liveRail[k]! - a[k]!) * d;
      span += d * d;
    }
    const t = clamp01(dot / Math.max(span, 1e-15));
    let err = 0;
    for (let k = startFloatIdx; k < endFloatIdx; k++) {
      const diff = liveRail[k]! - (a[k]! + (b[k]! - a[k]!) * t);
      err += diff * diff;
    }
    err /= spanCount;
    ts[i] = t;
    errs[i] = err;
    if (err < nearest) nearest = err;
  }

  const temp = Math.max(minVarianceM2, nearest * relativeScale);
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const next = (i + 1) % count;
    const w = Math.exp(-(errs[i]! - nearest) / temp);
    const t = ts[i]!;
    outWeights[i] = outWeights[i]! + w * (1 - t);
    outWeights[next] = outWeights[next]! + w * t;
    sum += w;
  }

  const invSum = sum > 0 ? 1 / sum : 1 / count;
  for (let i = 0; i < count; i++) {
    outWeights[i] = outWeights[i]! * invSum;
  }
}
