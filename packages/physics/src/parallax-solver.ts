import { clamp } from "./cholesky.js";
import type { ParallaxPhysicsConfig, StepBatchResult } from "./types.js";

/**
 * Unconditionally stable implicit 2-DOF damped harmonic oscillator for
 * rigid-gallery viewer parallax with automatic zero-CPU sleep convergence.
 */
export class RigidParallaxSolver {
  private readonly config: ParallaxPhysicsConfig;
  private _x = 0;
  private _y = 0;
  private _vx = 0;
  private _vy = 0;
  private _targetX = 0;
  private _targetY = 0;
  private _isSleeping = true;
  private _settleTimer = 0;
  private _accumulator = 0;

  constructor(config: ParallaxPhysicsConfig) {
    this.config = config;
  }

  get x(): number {
    return this._x;
  }

  get y(): number {
    return this._y;
  }

  get vx(): number {
    return this._vx;
  }

  get vy(): number {
    return this._vy;
  }

  get targetX(): number {
    return this._targetX;
  }

  get targetY(): number {
    return this._targetY;
  }

  get isSleeping(): boolean {
    return this._isSleeping;
  }

  setTarget(x: number, y: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const changed = Math.hypot(x - this._targetX, y - this._targetY) > 1e-12;
    this._targetX = x;
    this._targetY = y;
    if (changed || !this._isSleeping) {
      this.wake();
    }
  }

  nudge(dx: number, dy: number, clampAbs = 1): void {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    const limit = Math.max(0, clampAbs);
    const nx = clamp(this._targetX + dx, -limit, limit);
    const ny = clamp(this._targetY + dy, -limit, limit);
    this.setTarget(nx, ny);
  }

  wake(): void {
    this._isSleeping = false;
    this._settleTimer = 0;
  }

  reset(): void {
    this._x = 0;
    this._y = 0;
    this._vx = 0;
    this._vy = 0;
    this._targetX = 0;
    this._targetY = 0;
    this._settleTimer = 0;
    this._accumulator = 0;
    this._isSleeping = true;
  }

  step(h: number): boolean {
    if (!Number.isFinite(h) || h <= 0) return false;
    if (this._isSleeping) return false;

    const omega = 2 * Math.PI * this.config.naturalFreqHz;
    const zeta = this.config.dampingRatio;
    const wh = omega * h;
    const denom = 1 + 2 * zeta * wh + wh * wh;
    const stiffH = omega * omega * h;

    this._vx = (this._vx + stiffH * (this._targetX - this._x)) / denom;
    this._vy = (this._vy + stiffH * (this._targetY - this._y)) / denom;
    this._x += h * this._vx;
    this._y += h * this._vy;

    const posErr = Math.hypot(this._targetX - this._x, this._targetY - this._y);
    const speed = Math.hypot(this._vx, this._vy);

    if (posErr <= this.config.sleepPosEps && speed <= this.config.sleepVelEps) {
      this._settleTimer += h;
      if (this._settleTimer >= this.config.settleDurationS) {
        this._x = this._targetX;
        this._y = this._targetY;
        this._vx = 0;
        this._vy = 0;
        this._isSleeping = true;
        this._accumulator = 0;
        return false;
      }
    } else {
      this._settleTimer = 0;
    }

    return true;
  }

  stepBatch(
    dtS: number,
    fixedSubstepS = 1 / 120,
    maxSubsteps = 12,
  ): StepBatchResult {
    if (this._isSleeping || !Number.isFinite(dtS) || dtS <= 0) {
      return { steps: 0, moved: false, isSleeping: this._isSleeping };
    }
    const clampedDt = Math.min(dtS, fixedSubstepS * maxSubsteps);
    this._accumulator += clampedDt;
    let steps = 0;
    let moved = false;
    while (this._accumulator >= fixedSubstepS && steps < maxSubsteps) {
      const active = this.step(fixedSubstepS);
      this._accumulator -= fixedSubstepS;
      steps++;
      moved = true;
      if (!active) {
        this._accumulator = 0;
        break;
      }
    }
    return { steps, moved, isSleeping: this._isSleeping };
  }
}
