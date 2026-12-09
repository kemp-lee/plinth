import type { ArtworkSlotManager } from "./artwork-slots.js";
import type { CameraRig, OutputAspect } from "./camera-rig.js";
import type { Mat4, RigModel, StageManifest, Vec3 } from "./schema.js";

function projectWithPhoto(
  m: Mat4,
  photo: [number, number, number, number],
  p: Vec3,
  w: number,
  h: number,
): [number, number] {
  const cx = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12];
  const cy = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13];
  const cw = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
  const invW = Math.abs(cw) > 1e-8 ? 1 / cw : 1;
  const ndcX = photo[0] + (cx * invW) * photo[2];
  const ndcY = photo[1] + (cy * invW) * photo[3];
  return [(ndcX * 0.5 + 0.5) * w, (0.5 - ndcY * 0.5) * h];
}

function drawTexturedTriangle(
  ctx: CanvasRenderingContext2D,
  img: HTMLCanvasElement,
  sx0: number, sy0: number,
  sx1: number, sy1: number,
  sx2: number, sy2: number,
  dx0: number, dy0: number,
  dx1: number, dy1: number,
  dx2: number, dy2: number,
): void {
  const denom = sx0 * (sy1 - sy2) + sx1 * (sy2 - sy0) + sx2 * (sy0 - sy1);
  if (Math.abs(denom) < 1e-6) return;
  const inv = 1 / denom;

  const m11 = (dx0 * (sy1 - sy2) + dx1 * (sy2 - sy0) + dx2 * (sy0 - sy1)) * inv;
  const m12 = (dx0 * (sx2 - sx1) + dx1 * (sx0 - sx2) + dx2 * (sx1 - sx0)) * inv;
  const m13 = (dx0 * (sx1 * sy2 - sx2 * sy1) + dx1 * (sx2 * sy0 - sx0 * sy2) + dx2 * (sx0 * sy1 - sx1 * sy0)) * inv;

  const m21 = (dy0 * (sy1 - sy2) + dy1 * (sy2 - sy0) + dy2 * (sy0 - sy1)) * inv;
  const m22 = (dy0 * (sx2 - sx1) + dy1 * (sx0 - sx2) + dy2 * (sx1 - sx0)) * inv;
  const m23 = (dy0 * (sx1 * sy2 - sx2 * sy1) + dy1 * (sx2 * sy0 - sx0 * sy2) + dy2 * (sx0 * sy1 - sx1 * sy0)) * inv;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(dx0, dy0);
  ctx.lineTo(dx1, dy1);
  ctx.lineTo(dx2, dy2);
  ctx.closePath();
  ctx.clip();
  ctx.transform(m11, m21, m12, m22, m13, m23);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

function drawTexturedQuad(
  ctx: CanvasRenderingContext2D,
  src: HTMLCanvasElement,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
  tl: [number, number],
  tr: [number, number],
  br: [number, number],
  bl: [number, number],
): void {
  drawTexturedTriangle(
    ctx,
    src,
    sx, sy, sx + sw, sy, sx + sw, sy + sh,
    tl[0], tl[1], tr[0], tr[1], br[0], br[1],
  );
  drawTexturedTriangle(
    ctx,
    src,
    sx, sy, sx + sw, sy + sh, sx, sy + sh,
    tl[0], tl[1], br[0], br[1], bl[0], bl[1],
  );
}

/**
 * Lightweight HTML5 2D Canvas compositor used automatically when WebGL2 is
 * unavailable or during a lost WebGL context so user artwork remains visible
 * over the Cycles architectural photograph.
 */
export class Fallback2DRenderer {
  private readonly ctx: CanvasRenderingContext2D;

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Failed to acquire 2D fallback canvas context.");
    this.ctx = ctx;
  }

  render(
    canvas: HTMLCanvasElement,
    manifest: StageManifest,
    rig: RigModel,
    studioPlate: HTMLImageElement,
    slots: ArtworkSlotManager,
    cameraRig: CameraRig,
    aspectOverride: OutputAspect = "viewport",
  ): void {
    const w = canvas.width;
    const h = canvas.height;
    if (w <= 0 || h <= 0) return;

    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = "#aeafac";
    ctx.fillRect(0, 0, w, h);

    const photo = cameraRig.getPhotoUniform(w, h, aspectOverride);
    // Map studio plate full NDC [-1, 1] through uPhoto
    const plateLeft = ((photo[0] - photo[2]) * 0.5 + 0.5) * w;
    const plateRight = ((photo[0] + photo[2]) * 0.5 + 0.5) * w;
    const plateTop = (0.5 - (photo[1] + photo[3]) * 0.5) * h;
    const plateBottom = (0.5 - (photo[1] - photo[3]) * 0.5) * h;
    ctx.drawImage(
      studioPlate,
      plateLeft,
      plateTop,
      plateRight - plateLeft,
      plateBottom - plateTop,
    );

    if (manifest.fallback2d.mode === "homography-quads" && rig.frames) {
      ctx.save();
      ctx.globalCompositeOperation = "multiply";
      ctx.globalAlpha = 0.95;
      for (const frame of rig.frames) {
        const tile = slots.getSlotTileCanvas(frame.slotId);
        if (!tile) continue;
        // printQuad is [BL, BR, TR, TL]
        const bl = projectWithPhoto(rig.projection, photo, frame.printQuad[0], w, h);
        const br = projectWithPhoto(rig.projection, photo, frame.printQuad[1], w, h);
        const tr = projectWithPhoto(rig.projection, photo, frame.printQuad[2], w, h);
        const tl = projectWithPhoto(rig.projection, photo, frame.printQuad[3], w, h);
        drawTexturedQuad(ctx, tile.canvas, tile.sx, tile.sy, tile.sw, tile.sh, tl, tr, br, bl);
      }
      ctx.restore();
    } else if (manifest.fallback2d.mode === "strip-quads" && rig.rows) {
      const frontSlots = manifest.slots.filter((s) => s.face === "front" && s.uvMapping.qRange);
      const rows = rig.rows;
      for (const slot of frontSlots) {
        const [q0, q1] = slot.uvMapping.qRange!;
        if (q0 >= 4) continue; // Panels 0..3 are the visible upright front hanging panels
        const tile = slots.getSlotTileCanvas(slot.id);
        if (!tile) continue;

        let topRow = rows[0]!;
        let botRow = rows[rows.length - 1]!;
        let bestTop = Infinity;
        let bestBot = Infinity;
        for (const r of rows) {
          const dt = Math.abs(r[0]! - q0);
          if (dt < bestTop) {
            bestTop = dt;
            topRow = r;
          }
          const db = Math.abs(r[0]! - q1);
          if (db < bestBot) {
            bestBot = db;
            botRow = r;
          }
        }
        const tl = projectWithPhoto(rig.projection, photo, [topRow[1]!, topRow[2]!, topRow[3]!], w, h);
        const tr = projectWithPhoto(rig.projection, photo, [topRow[7]!, topRow[8]!, topRow[9]!], w, h);
        const bl = projectWithPhoto(rig.projection, photo, [botRow[1]!, botRow[2]!, botRow[3]!], w, h);
        const br = projectWithPhoto(rig.projection, photo, [botRow[7]!, botRow[8]!, botRow[9]!], w, h);
        drawTexturedQuad(ctx, tile.canvas, tile.sx, tile.sy, tile.sw, tile.sh, tl, tr, br, bl);
      }
    }

    ctx.restore();
  }
}
