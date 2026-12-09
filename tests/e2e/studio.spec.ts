import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { expect, test, type Page, type Response } from "@playwright/test";

const ARTIFACT_DIR = path.resolve("test-results", "artifacts");
const BUDGET_BYTES = 2_500_000;

interface StudioStats {
  stageId: string;
  isSleeping: boolean;
  rafActive: boolean;
  rafCount: number;
  drawCalls: number;
  transferBytes: number;
  maxPenetrationM: number;
  backend: "webgl2" | "canvas2d";
  reducedMotion: boolean;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function createSolidPngBuffer(
  width: number,
  height: number,
  bgRgb: [number, number, number],
  accentRgb: [number, number, number] = [250, 248, 240],
): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = 1 + width * 3;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0;
    for (let x = 0; x < width; x++) {
      const inBorder = x < 8 || x >= width - 8 || y < 8 || y >= height - 8;
      const inBand = Math.abs(x / width - y / height) < 0.14;
      const rgb = inBorder || inBand ? accentRgb : bgRgb;
      const p = rowOff + 1 + x * 3;
      raw[p] = rgb[0];
      raw[p + 1] = rgb[1];
      raw[p + 2] = rgb[2];
    }
  }

  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

function attachErrorCollector(page: Page): { assertClean: () => void } {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
  return {
    assertClean() {
      expect(errors, `Unexpected browser errors:\n${errors.join("\n")}`).toEqual([]);
    },
  };
}

async function waitForStageReady(page: Page, expectedStageId: string): Promise<StudioStats> {
  await expect(page.locator("#stage-loader")).toHaveAttribute("data-visible", "false", {
    timeout: 20_000,
  });
  await page.waitForFunction(
    (id) => window.__plinthStudio?.getStats()?.stageId === id,
    expectedStageId,
    { timeout: 20_000 },
  );
  return page.evaluate(() => window.__plinthStudio!.getStats()!);
}

async function getStats(page: Page): Promise<StudioStats> {
  return page.evaluate(() => window.__plinthStudio!.getStats()!);
}

async function openEditor(page: Page): Promise<void> {
  const open = await page.locator("#inspector").getAttribute("data-open");
  if (open !== "true") {
    await page.locator("#btn-inspector").click();
    await expect(page.locator("#inspector")).toHaveAttribute("data-open", "true");
    await page.waitForTimeout(260);
  }
}

async function openFineTune(page: Page): Promise<void> {
  await openEditor(page);
  const details = page.locator("#fine-tune");
  const isOpen = await details.getAttribute("open");
  if (isOpen === null) {
    await details.locator("summary").click();
    await expect(details).toHaveAttribute("open", "");
  }
}

test.beforeAll(() => {
  fs.mkdirSync(ARTIFACT_DIR, { recursive: true });
});

test.describe("plinth Studio E2E Verification", () => {
  test("1. 01-hanging-stand boots unobstructed, under 2.5 MB budget, with 0 idle rAF", async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    const responsePromises: Array<Promise<{ url: string; bytes: number }>> = [];

    page.on("response", (res: Response) => {
      if (res.status() >= 200 && res.status() < 300) {
        responsePromises.push(
          res
            .body()
            .then((b) => ({ url: res.url(), bytes: b.byteLength }))
            .catch(() => ({ url: res.url(), bytes: 0 })),
        );
      }
    });

    await page.goto("/", { waitUntil: "networkidle" });
    const stats = await waitForStageReady(page, "01-hanging-stand");
    const responses = await Promise.all(responsePromises);

    const stageBytes = responses
      .filter((r) => r.url.includes("/stages/01-hanging-stand/"))
      .reduce((sum, r) => sum + r.bytes, 0);
    const totalBytes = responses.reduce((sum, r) => sum + r.bytes, 0);

    expect(stageBytes).toBeGreaterThan(50_000);
    expect(stageBytes).toBeLessThan(BUDGET_BYTES);
    expect(totalBytes).toBeLessThan(BUDGET_BYTES);
    expect(stats.transferBytes).toBeGreaterThan(50_000);
    expect(stats.transferBytes).toBeLessThan(BUDGET_BYTES);

    // Editor starts collapsed and only ready stages appear in primary nav
    await expect(page.locator("#inspector")).toHaveAttribute("data-open", "false");
    await expect(page.locator(".stage-tab")).toHaveCount(2);

    expect(stats.backend).toBe("webgl2");
    expect(stats.isSleeping).toBe(true);
    expect(stats.rafActive).toBe(false);
    await expect(page.locator("#status-label")).toHaveText("Idle · 0%");

    const rafBefore = stats.rafCount;
    await page.waitForTimeout(1200);
    const statsAfter = await getStats(page);
    expect(statsAfter.rafCount - rafBefore).toBe(0);
    expect(statsAfter.rafActive).toBe(false);
    expect(statsAfter.isSleeping).toBe(true);

    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "01-hero-clean.png"),
    });

    errors.assertClean();
  });

  test("2. 01-hanging-stand artwork replacement, fit modes, and non-mirrored back UV", async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForStageReady(page, "01-hanging-stand");

    const viewport = page.locator("#stage-viewport");
    const beforeBuf = await viewport.screenshot();

    await openEditor(page);
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "01-edit-open.png"),
    });

    const vividRed = createSolidPngBuffer(256, 320, [218, 42, 32], [250, 240, 220]);
    const vividBlue = createSolidPngBuffer(256, 320, [22, 96, 214], [244, 248, 255]);
    const vividGreen = createSolidPngBuffer(256, 320, [20, 152, 92], [240, 252, 244]);
    const vividGold = createSolidPngBuffer(256, 320, [216, 152, 18], [28, 28, 28]);

    const [chooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.locator('.slot-card[data-slot-id="front-1"]').click(),
    ]);
    await chooser.setFiles({
      name: "test-front-1.png",
      mimeType: "image/png",
      buffer: vividRed,
    });

    const batchData = [
      { slotId: "front-2", bytes: Array.from(vividBlue) },
      { slotId: "front-3", bytes: Array.from(vividGreen) },
      { slotId: "front-4", bytes: Array.from(vividGold) },
    ];
    await page.evaluate(async (items) => {
      const stage = window.__plinthStudio!.getStage()!;
      const entries = items.map((item) => ({
        slotId: item.slotId,
        source: new File([new Uint8Array(item.bytes)], `${item.slotId}.png`, { type: "image/png" }),
      }));
      await stage.setBatchArtwork(entries);
    }, batchData);

    await page.waitForTimeout(200);
    expect((await getStats(page)).isSleeping).toBe(true);

    const afterBuf = await viewport.screenshot({
      path: path.join(ARTIFACT_DIR, "01-after-swap.png"),
    });
    expect(Buffer.compare(beforeBuf, afterBuf)).not.toBe(0);

    // Exercise Fit / Border / Fill segmented control
    await page.getByRole("button", { name: "Fit", exact: true }).click();
    await expect(page.getByRole("button", { name: "Fit", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.getByRole("button", { name: "Border", exact: true }).click();
    await expect(page.getByRole("button", { name: "Border", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.getByRole("button", { name: "Fill", exact: true }).click();

    await page.locator('.slot-card[data-slot-id="front-1"] .slot-card__clear').click();
    const front1Custom = await page.evaluate(() => {
      const s = window.__plinthStudio!.getStage()!.getSlotSummaries();
      return s.find((x) => x.id === "front-1")?.hasCustomImage ?? null;
    });
    expect(front1Custom).toBe(false);

    // Verify backface UV flipU === true on all back slots
    const backFlipCheck = await page.evaluate(() => {
      const manifest = window.__plinthStudio!.getStage()!.manifest;
      const backSlots = manifest.slots.filter((s) => s.face === "back");
      return {
        count: backSlots.length,
        allFlipped: backSlots.every((s) => s.uvMapping.flipU === true),
      };
    });
    expect(backFlipCheck.count).toBe(6);
    expect(backFlipCheck.allFlipped).toBe(true);

    await page.evaluate(() => window.__plinthStudio!.setDemoMode("orientation-check"));
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(page.locator(".slot-card")).toHaveCount(6);
    const backThumbsValid = await page.evaluate(() => {
      const imgs = Array.from(document.querySelectorAll<HTMLImageElement>(".slot-card__thumb"));
      return imgs.length === 6 && imgs.every((img) => img.src.startsWith("data:image/"));
    });
    expect(backThumbsValid).toBe(true);

    errors.assertClean();
  });

  test("3. 01-hanging-stand interactive motion wakes, stays penetration-free, and returns to 0% idle", async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    await page.goto("/", { waitUntil: "networkidle" });
    const initial = await waitForStageReady(page, "01-hanging-stand");
    const rafStart = initial.rafCount;

    await openFineTune(page);
    await page.getByRole("button", { name: "Ripple", exact: true }).click();

    await expect(page.locator("#status-label")).toContainText("Live", { timeout: 5_000 });
    await page.waitForTimeout(350);
    const liveStats = await getStats(page);
    expect(liveStats.rafCount).toBeGreaterThan(rafStart);
    expect(liveStats.maxPenetrationM).toBeLessThan(5e-5);

    await expect(page.locator("#status-label")).toHaveText("Idle · 0%", { timeout: 15_000 });
    const settledStats = await getStats(page);
    expect(settledStats.isSleeping).toBe(true);
    expect(settledStats.rafActive).toBe(false);

    const settledRaf = settledStats.rafCount;
    await page.waitForTimeout(1000);
    expect((await getStats(page)).rafCount - settledRaf).toBe(0);

    const gsmSlider = page
      .locator(".field", { hasText: "Paper weight" })
      .locator('input[type="range"]');
    await gsmSlider.fill("280");
    await gsmSlider.dispatchEvent("input");
    await expect(page.locator(".field", { hasText: "Paper weight" })).toContainText("280 gsm");

    await page.locator('.framing-btn[data-preset="wide"]').click();
    await expect(page.locator('.framing-btn[data-preset="wide"]')).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.locator('.framing-btn[data-preset="detail"]').click();
    await expect(page.locator('.framing-btn[data-preset="detail"]')).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await page.locator('.framing-btn[data-preset="hero"]').click();
    await expect(page.locator('.framing-btn[data-preset="hero"]')).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    await page.locator("#stage-viewport").focus();
    await page.keyboard.press("ArrowLeft");
    await page.waitForTimeout(150);
    await page.keyboard.press("r");
    await expect(page.locator("#status-label")).toHaveText("Idle · 0%", { timeout: 15_000 });

    errors.assertClean();
  });

  test("4. 02-gallery-triptych switches cleanly, swaps 3 frames, adjusts glare, and returns to idle", async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    const triptychResponses: Array<Promise<number>> = [];

    await page.goto("/", { waitUntil: "networkidle" });
    await waitForStageReady(page, "01-hanging-stand");

    page.on("response", (res: Response) => {
      if (
        res.url().includes("/stages/02-gallery-triptych/") &&
        res.status() >= 200 &&
        res.status() < 300
      ) {
        triptychResponses.push(
          res
            .body()
            .then((b) => b.byteLength)
            .catch(() => 0),
        );
      }
    });

    await page.locator(".stage-tab", { hasText: "Gallery Triptych" }).click();
    const stats = await waitForStageReady(page, "02-gallery-triptych");

    const httpStageBytes = (await Promise.all(triptychResponses)).reduce((a, b) => a + b, 0);
    expect(httpStageBytes).toBeGreaterThan(20_000);
    expect(httpStageBytes).toBeLessThan(BUDGET_BYTES);
    expect(stats.transferBytes).toBeGreaterThan(20_000);
    expect(stats.transferBytes).toBeLessThan(BUDGET_BYTES);
    expect(stats.backend).toBe("webgl2");
    expect(stats.isSleeping).toBe(true);

    await page.waitForTimeout(150);
    const idleRaf0 = (await getStats(page)).rafCount;
    await page.waitForTimeout(1000);
    expect((await getStats(page)).rafCount - idleRaf0).toBe(0);

    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "02-hero-clean.png"),
    });

    const viewport = page.locator("#stage-viewport");
    const beforeBuf = await viewport.screenshot();

    const framePngs = [
      {
        slotId: "frame-left",
        bytes: Array.from(createSolidPngBuffer(320, 440, [208, 52, 40], [248, 242, 230])),
      },
      {
        slotId: "frame-center",
        bytes: Array.from(createSolidPngBuffer(320, 440, [28, 74, 178], [242, 246, 255])),
      },
      {
        slotId: "frame-right",
        bytes: Array.from(createSolidPngBuffer(320, 440, [24, 134, 88], [244, 250, 240])),
      },
    ];
    await page.evaluate(async (items) => {
      const stage = window.__plinthStudio!.getStage()!;
      await stage.setBatchArtwork(
        items.map((item) => ({
          slotId: item.slotId,
          source: new File([new Uint8Array(item.bytes)], `${item.slotId}.png`, {
            type: "image/png",
          }),
        })),
      );
    }, framePngs);

    await page.waitForTimeout(200);
    const afterBuf = await viewport.screenshot({
      path: path.join(ARTIFACT_DIR, "02-after-swap.png"),
    });
    expect(Buffer.compare(beforeBuf, afterBuf)).not.toBe(0);

    await openFineTune(page);
    const glareSlider = page
      .locator(".field", { hasText: "Glass reflection" })
      .locator('input[type="range"]');
    await glareSlider.fill("65");
    await glareSlider.dispatchEvent("input");
    await expect(page.locator(".field", { hasText: "Glass reflection" })).toContainText("65%");

    await page.locator("#btn-inspector-close").click();
    const box = await viewport.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width * 0.25, box!.y + box!.height * 0.45);
    await page.mouse.move(box!.x + box!.width * 0.72, box!.y + box!.height * 0.52, { steps: 6 });
    await page.mouse.move(box!.x + box!.width * 0.5, box!.y + box!.height * 0.5, { steps: 4 });

    await expect(page.locator("#status-label")).toHaveText("Idle · 0%", { timeout: 15_000 });
    const settled = await getStats(page);
    expect(settled.isSleeping).toBe(true);
    const settledRaf = settled.rafCount;
    await page.waitForTimeout(1000);
    expect((await getStats(page)).rafCount - settledRaf).toBe(0);

    errors.assertClean();
  });

  test("5. Reduced motion, WebGL context loss/restore recovery, and Embed modal", async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/", { waitUntil: "networkidle" });
    const rmStats = await waitForStageReady(page, "01-hanging-stand");
    expect(rmStats.reducedMotion).toBe(true);
    expect(rmStats.rafCount).toBe(0);
    await expect(page.locator("#status-label")).toHaveText("Static · Reduced");

    await page.evaluate(() => window.__plinthStudio!.getStage()!.pulseWave());
    await page.waitForTimeout(400);
    expect((await getStats(page)).rafCount).toBe(0);

    const viewport = page.locator("#stage-viewport");
    const rmBefore = await viewport.screenshot();
    const vividMagenta = Array.from(createSolidPngBuffer(256, 320, [196, 28, 128], [255, 245, 250]));
    await page.evaluate(async (bytes) => {
      const stage = window.__plinthStudio!.getStage()!;
      await stage.setArtwork(
        "front-2",
        new File([new Uint8Array(bytes)], "rm-test.png", { type: "image/png" }),
      );
    }, vividMagenta);
    await page.waitForTimeout(150);
    const rmAfter = await viewport.screenshot();
    expect(Buffer.compare(rmBefore, rmAfter)).not.toBe(0);
    expect((await getStats(page)).rafCount).toBe(0);

    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.waitForTimeout(150);

    const vividTeal = Array.from(createSolidPngBuffer(256, 320, [14, 148, 168], [245, 252, 255]));
    await page.evaluate(async (bytes) => {
      const stage = window.__plinthStudio!.getStage()!;
      await stage.setArtwork(
        "front-1",
        new File([new Uint8Array(bytes)], "persist.png", { type: "image/png" }),
      );
    }, vividTeal);

    const lostOk = await page.evaluate(() => {
      const canvas = document.querySelector<HTMLCanvasElement>("#stage-viewport canvas");
      const gl = canvas?.getContext("webgl2");
      const ext = gl?.getExtension("WEBGL_lose_context");
      if (!ext) return false;
      (window as unknown as { __plinthLoseExt?: WEBGL_lose_context }).__plinthLoseExt = ext;
      ext.loseContext();
      return true;
    });
    expect(lostOk).toBe(true);

    await page.waitForFunction(
      () => window.__plinthStudio?.getStats()?.backend === "canvas2d",
      undefined,
      { timeout: 10_000 },
    );

    await page.evaluate(() => {
      (window as unknown as { __plinthLoseExt?: WEBGL_lose_context }).__plinthLoseExt?.restoreContext();
    });
    await page.waitForFunction(
      () => window.__plinthStudio?.getStats()?.backend === "webgl2",
      undefined,
      { timeout: 10_000 },
    );

    const restoredInfo = await page.evaluate(() => {
      const stage = window.__plinthStudio!.getStage()!;
      const front1 = stage.getSlotSummaries().find((s) => s.id === "front-1");
      return {
        backend: stage.getStats().backend,
        hasCustomImage: front1?.hasCustomImage ?? false,
      };
    });
    expect(restoredInfo.backend).toBe("webgl2");
    expect(restoredInfo.hasCustomImage).toBe(true);

    // Embed snippet modal inside Export menu
    await page.locator("#btn-export-toggle").click();
    await page.locator("#btn-embed").click();
    await expect(page.locator("#embed-modal")).toHaveAttribute("open", "");
    await expect(page.locator("#embed-code")).toContainText('data-plinth-stage="01-hanging-stand"');
    await page.keyboard.press("Escape");
    await expect(page.locator("#embed-modal")).not.toHaveAttribute("open", "");

    errors.assertClean();
  });

  test("6. 4K PNG exports (16:9 & 4:5), UI download, and WebM demo recording", async ({ page }) => {
    const errors = attachErrorCollector(page);
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForStageReady(page, "01-hanging-stand");

    const stillCheck = await page.evaluate(async () => {
      const stage = window.__plinthStudio!.getStage()!;
      const canvas = document.querySelector<HTMLCanvasElement>("#stage-viewport canvas");
      const gl = canvas?.getContext("webgl2");
      const maxBuf = gl
        ? Math.min(
            Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || 4096,
            Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 4096,
          )
        : 4096;

      async function inspect(aspect: "16:9" | "4:5") {
        const blob = await stage.captureStill({ aspect, mimeType: "image/png" });
        const buf = new Uint8Array(await blob.arrayBuffer());
        const magic = Array.from(buf.slice(0, 4));
        const bmp = await createImageBitmap(blob);
        const dims = { width: bmp.width, height: bmp.height };
        bmp.close();
        return { size: blob.size, magic, ...dims };
      }

      return {
        maxBuf,
        wide: await inspect("16:9"),
        portrait: await inspect("4:5"),
      };
    });

    expect(stillCheck.wide.magic).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(stillCheck.wide.size).toBeGreaterThan(20_000);
    expect(stillCheck.wide.width).toBe(Math.min(3840, stillCheck.maxBuf));
    expect(stillCheck.wide.height).toBe(Math.min(2160, stillCheck.maxBuf));

    expect(stillCheck.portrait.magic).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(stillCheck.portrait.size).toBeGreaterThan(20_000);
    expect(stillCheck.portrait.width).toBe(Math.min(2160, stillCheck.maxBuf));
    expect(stillCheck.portrait.height).toBe(Math.min(2700, stillCheck.maxBuf));

    await page.locator("#btn-export-toggle").click();
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.locator('[data-export="png-16-9"]').click(),
    ]);
    expect(download.suggestedFilename()).toBe("plinth-01-hanging-stand-4k.png");

    const webmCheck = await page.evaluate(async () => {
      const stage = window.__plinthStudio!.getStage()!;
      const blob = await stage.recordDemo({ fps: 12, bitrateMbps: 8, aspect: "16:9" });
      const buf = new Uint8Array(await blob.arrayBuffer());
      return {
        byteLength: buf.byteLength,
        header: Array.from(buf.slice(0, 4)),
        isSleepingAfter: stage.getStats().isSleeping,
      };
    });

    expect(webmCheck.header).toEqual([0x1a, 0x45, 0xdf, 0xa3]);
    expect(webmCheck.byteLength).toBeGreaterThan(5_000);
    expect(webmCheck.isSleepingAfter).toBe(true);

    errors.assertClean();
  });

  test("7. 01-hanging-stand lifts and unfolds continuously while staying anchored to the stack", async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForStageReady(page, "01-hanging-stand");

    const boundaryMode = await page.evaluate(
      () => {
        const p = window.__plinthStudio!.getStage()!.manifest.physics;
        return p.solver === "inextensible-chain" ? p.boundaryMode : null;
      },
    );
    expect(boundaryMode).toBe("clamped-pinned");

    const viewport = page.locator("#stage-viewport");
    const restBuf = await viewport.screenshot();

    const box = await viewport.boundingBox();
    expect(box).not.toBeNull();
    const startX = box!.x + box!.width * 0.5;
    const startY = box!.y + box!.height * 0.66;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - 45, startY - 100, { steps: 10 });
    await page.waitForTimeout(160);
    const draggedBuf = await viewport.screenshot();
    expect((await getStats(page)).maxPenetrationM).toBeLessThan(5e-5);
    await page.mouse.up();

    expect(Buffer.compare(restBuf, draggedBuf)).not.toBe(0);
    await expect(page.locator("#status-label")).toHaveText("Idle · 0%", { timeout: 25_000 });

    const unfoldBtn = page.locator("#btn-unfold");
    await expect(unfoldBtn).toHaveText("Unfold");
    await unfoldBtn.click();
    await expect(unfoldBtn).toHaveText("Fold");
    await expect(unfoldBtn).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("#status-label")).toHaveText("Idle · 0%", { timeout: 25_000 });

    const unfoldedStats = await getStats(page);
    expect(unfoldedStats.isSleeping).toBe(true);
    expect(unfoldedStats.maxPenetrationM).toBeLessThan(5e-5);

    const unfoldedBuf = await viewport.screenshot();
    expect(Buffer.compare(restBuf, unfoldedBuf)).not.toBe(0);
    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "01-unfolded.png"),
    });

    await unfoldBtn.click();
    await expect(unfoldBtn).toHaveText("Unfold");
    await expect(unfoldBtn).toHaveAttribute("aria-pressed", "false");
    await expect(page.locator("#status-label")).toHaveText("Idle · 0%", { timeout: 25_000 });
    const refoldedStats = await getStats(page);
    expect(refoldedStats.isSleeping).toBe(true);
    expect(refoldedStats.maxPenetrationM).toBeLessThan(5e-5);

    errors.assertClean();
  });

  test("8. 02-gallery-triptych frame-click reader, hover feedback, keyboard nav, and reduced-motion focus", async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForStageReady(page, "01-hanging-stand");

    await page.locator(".stage-tab", { hasText: "Gallery Triptych" }).click();
    await waitForStageReady(page, "02-gallery-triptych");

    const rects = await page.evaluate(() =>
      window.__plinthStudio!.getStage()!.getFrameScreenRects(),
    );
    expect(rects).toHaveLength(3);
    for (const r of rects) {
      expect(r.width).toBeGreaterThan(40);
      expect(r.height).toBeGreaterThan(60);
    }

    const leftRect = rects[0]!;
    const leftCx = leftRect.x + leftRect.width * 0.5;
    const leftCy = leftRect.y + leftRect.height * 0.5;

    await page.mouse.move(leftCx, leftCy);
    const cursorStyle = await page.evaluate(
      () => document.querySelector<HTMLCanvasElement>("#stage-viewport canvas")?.style.cursor ?? "",
    );
    expect(cursorStyle).toBe("pointer");

    await page.mouse.click(leftCx, leftCy);
    const reader = page.locator("#frame-reader");
    await expect(reader).toHaveAttribute("data-open", "true");
    await expect(page.locator("#frame-reader-title")).toHaveText("Left Frame");
    await expect(page.locator("#frame-reader-counter")).toHaveText("1 / 3");
    await page.waitForTimeout(350);

    await page.screenshot({
      path: path.join(ARTIFACT_DIR, "02-frame-reader.png"),
    });

    await page.locator("#frame-reader-next").click();
    await expect(page.locator("#frame-reader-title")).toHaveText("Center Frame");
    await expect(page.locator("#frame-reader-counter")).toHaveText("2 / 3");

    await page.keyboard.press("ArrowRight");
    await expect(page.locator("#frame-reader-title")).toHaveText("Right Frame");
    await expect(page.locator("#frame-reader-counter")).toHaveText("3 / 3");

    await page.keyboard.press("Escape");
    await expect(reader).toHaveAttribute("data-open", "false");
    await expect(page.locator("#status-label")).toHaveText("Idle · 0%", { timeout: 25_000 });

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForTimeout(150);
    const rmRaf0 = (await getStats(page)).rafCount;
    const centerRect = rects[1]!;
    await page.mouse.click(
      centerRect.x + centerRect.width * 0.5,
      centerRect.y + centerRect.height * 0.5,
    );
    await expect(reader).toHaveAttribute("data-open", "true");
    await expect(page.locator("#frame-reader-title")).toHaveText("Center Frame");
    await page.keyboard.press("Escape");
    await expect(reader).toHaveAttribute("data-open", "false");
    expect((await getStats(page)).rafCount - rmRaf0).toBe(0);

    errors.assertClean();
  });
});
