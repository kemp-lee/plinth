import type { SectionRow } from "./types.js";

export function clamp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, x));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

/**
 * In-place lower-triangular Cholesky factorization of an n x n symmetric
 * positive-definite matrix stored in row-major order.
 */
export function factorCholesky(a: Float64Array, n: number): void {
  for (let i = 0; i < n; i++) {
    const rowI = i * n;
    for (let j = 0; j <= i; j++) {
      const rowJ = j * n;
      let sum = a[rowI + j]!;
      for (let k = 0; k < j; k++) {
        sum -= a[rowI + k]! * a[rowJ + k]!;
      }
      a[rowI + j] = i === j ? Math.sqrt(Math.max(1e-16, sum)) : sum / a[rowJ + j]!;
    }
  }
}

/**
 * Solve (L L^T) x = b using the lower-triangular factor produced by factorCholesky.
 */
export function solveCholesky(
  a: Float64Array,
  b: Float64Array,
  out: Float64Array,
  n: number,
): void {
  for (let i = 0; i < n; i++) {
    const rowI = i * n;
    let t = b[i]!;
    for (let j = 0; j < i; j++) {
      t -= a[rowI + j]! * out[j]!;
    }
    out[i] = t / a[rowI + i]!;
  }
  for (let i = n - 1; i >= 0; i--) {
    let t = out[i]!;
    for (let j = i + 1; j < n; j++) {
      t -= a[j * n + i]! * out[j]!;
    }
    out[i] = t / a[i * n + i]!;
  }
}

function findBracket(rows: readonly SectionRow[], q: number): [number, number, number] {
  const count = rows.length;
  if (count < 2) {
    throw new Error("sampleSection requires at least 2 cross-section rows.");
  }
  let lo = 0;
  let hi = count - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (rows[mid]![0]! <= q) lo = mid;
    else hi = mid;
  }
  const qLo = rows[lo]![0]!;
  const qHi = rows[hi]![0]!;
  const span = qHi - qLo;
  const t = span > 1e-15 ? clamp((q - qLo) / span, 0, 1) : 0;
  return [lo, hi, t];
}

/**
 * Binary-search interpolation of a 10-element cross-section row returning the
 * 9 spatial coordinates [lx, ly, lz, cx, cy, cz, rx, ry, rz].
 */
export function sampleSection(rows: readonly SectionRow[], q: number): number[] {
  const [lo, hi, t] = findBracket(rows, q);
  const a = rows[lo]!;
  const b = rows[hi]!;
  const res = new Array<number>(9);
  for (let i = 0; i < 9; i++) {
    res[i] = lerp(a[i + 1]!, b[i + 1]!, t);
  }
  return res;
}

/**
 * Zero-allocation binary-search interpolation writing centerline [cy, cz]
 * (row indices 5 and 6) into `out`.
 */
export function sampleSectionCenterInto(
  rows: readonly SectionRow[],
  q: number,
  out: [number, number],
): void {
  const [lo, hi, t] = findBracket(rows, q);
  const a = rows[lo]!;
  const b = rows[hi]!;
  out[0] = lerp(a[5]!, b[5]!, t);
  out[1] = lerp(a[6]!, b[6]!, t);
}
