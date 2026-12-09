export type DemoPresetKind =
  | "swiss-grid"
  | "color-chart"
  | "geo-poster"
  | "orientation-check"
  | "blank-stock";

export type DemoPresetMode = "default" | DemoPresetKind;

export interface DemoArtworkOptions {
  kind: DemoPresetKind;
  variant: number;
  seed: number;
  slotId: string;
  slotLabel: string;
  face: "front" | "back";
  paperHex: string;
}

const SANS = '-apple-system, BlinkMacSystemFont, "Helvetica Neue", "Inter", Arial, sans-serif';
const SERIF = '"Iowan Old Style", "Georgia", "Times New Roman", serif';
const MONO = '"SF Mono", "SFMono-Regular", ui-monospace, Menlo, Consolas, monospace';

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function addPaperFiber(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
  alpha = 0.016,
): void {
  const rng = mulberry32(seed + 4099);
  const count = Math.min(2000, Math.round((w * h) / 720));
  ctx.save();
  for (let i = 0; i < count; i++) {
    const x = rng() * w;
    const y = rng() * h;
    ctx.fillStyle =
      rng() > 0.5 ? `rgba(24, 22, 19, ${alpha})` : `rgba(255, 254, 250, ${alpha})`;
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.restore();
}

function drawTrackedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  trackingPx: number,
  align: "left" | "center" | "right" = "left",
): void {
  if (Math.abs(trackingPx) < 0.05) {
    ctx.textAlign = align;
    ctx.fillText(text, x, y);
    return;
  }
  const chars = Array.from(text);
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + trackingPx * Math.max(0, chars.length - 1);
  let cursor = align === "center" ? x - total * 0.5 : align === "right" ? x - total : x;
  ctx.textAlign = "left";
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i]!, cursor, y);
    cursor += widths[i]! + trackingPx;
  }
}

function drawIntroEssayPanel(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: DemoArtworkOptions,
): void {
  const padX = Math.round(w * 0.088);
  const padY = Math.round(h * 0.148);
  ctx.fillStyle = opts.paperHex || "#F4F3EE";
  ctx.fillRect(0, 0, w, h);

  // Quiet top folio positioned comfortably below the steel hanger bar shadow
  ctx.fillStyle = "#5F5C55";
  ctx.font = `500 ${Math.round(h * 0.026)}px ${SANS}`;
  ctx.textBaseline = "top";
  drawTrackedText(ctx, "NO. 01", padX, padY, 2.2, "left");
  drawTrackedText(ctx, "QUIET MATTER", w - padX, padY, 2.2, "right");

  // Two crisp, calm editorial micro-columns mirroring gallery exhibition booklets
  const colGap = w * 0.068;
  const colW = (w - padX * 2 - colGap) * 0.5;
  const bodySize = Math.round(h * 0.035);
  const lineH = Math.round(bodySize * 1.56);
  const startY = Math.round(h * 0.285);

  ctx.fillStyle = "#1B1A18";
  ctx.font = `450 ${bodySize}px ${SANS}`;
  ctx.textAlign = "left";

  const leftCol = [
    "Every printed object begins",
    "in silence: raw mineral clay,",
    "poured concrete, and a sheet",
    "of uncoated cotton paper left",
    "to catch afternoon daylight.",
    "",
    "When folded along a crisp",
    "grain line, a flat surface",
    "takes on volume without force.",
  ];

  const rightCol = [
    "Quiet Matter gathers five",
    "studies in weight, proportion,",
    "and restrained tonal shift.",
    "",
    "Replace any panel directly",
    "with your own photography,",
    "poster, or editorial spread",
    "to inspect how ink settles",
    "under natural gallery light.",
  ];

  leftCol.forEach((line, i) => {
    if (line) ctx.fillText(line, padX, startY + i * lineH, colW);
  });
  const rx = padX + colW + colGap;
  rightCol.forEach((line, i) => {
    if (line) ctx.fillText(line, rx, startY + i * lineH, colW);
  });

  // Subtle bottom hairline signature
  ctx.fillStyle = "rgba(35, 34, 32, 0.14)";
  ctx.fillRect(padX, h - padY * 1.25, w - padX * 2, 1.5);
  ctx.fillStyle = "#77746D";
  ctx.font = `400 ${Math.round(h * 0.023)}px ${SANS}`;
  drawTrackedText(ctx, "SEOUL", padX, h - padY * 0.92, 2.0, "left");
  drawTrackedText(ctx, "2026", w - padX, h - padY * 0.92, 2.0, "right");

  addPaperFiber(ctx, w, h, opts.seed, 0.012);
}

function drawWordmarkPlate(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: DemoArtworkOptions,
): void {
  // Subtle generous white outer mat hugging a matte deep-charcoal inset field
  const marginX = Math.round(w * 0.055);
  const marginY = Math.round(h * 0.068);
  ctx.fillStyle = opts.paperHex || "#F4F3EE";
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = "#191917";
  ctx.fillRect(marginX, marginY, w - marginX * 2, h - marginY * 2);

  // Delicate architectural wordmark centered with calm negative space
  ctx.fillStyle = "#ECEAE3";
  ctx.font = `300 ${Math.round(h * 0.215)}px ${SANS}`;
  ctx.textBaseline = "middle";
  drawTrackedText(ctx, "plinth", w * 0.5, h * 0.505, -2.5, "center");

  addPaperFiber(ctx, w, h, opts.seed, 0.014);
}

function drawColophonPanel(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: DemoArtworkOptions,
): void {
  // Deep warm raw-umber editorial plate with clean museum edition credits
  const marginX = Math.round(w * 0.055);
  const marginY = Math.round(h * 0.068);
  ctx.fillStyle = opts.paperHex || "#F4F3EE";
  ctx.fillRect(0, 0, w, h);

  const bx = marginX;
  const by = marginY;
  const bw = w - marginX * 2;
  const bh = h - marginY * 2;
  ctx.fillStyle = "#3B3630";
  ctx.fillRect(bx, by, bw, bh);

  const padX = bx + Math.round(bw * 0.085);
  const padY = by + Math.round(bh * 0.11);

  // Exhibition title in crisp light grotesque
  ctx.fillStyle = "#F2EFE8";
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.font = `300 ${Math.round(bh * 0.125)}px ${SANS}`;
  ctx.fillText("Quiet Matter", padX, padY);

  ctx.fillStyle = "rgba(242, 239, 232, 0.62)";
  ctx.font = `400 ${Math.round(bh * 0.039)}px ${SANS}`;
  drawTrackedText(ctx, "EDITION 01", padX, padY + Math.round(bh * 0.165), 2.8, "left");

  // Quiet bottom metadata stack
  const rows: Array<[string, string]> = [
    ["Year", "2026"],
    ["Series", "Archive Plates I — V"],
    ["Paper", "Uncoated Cotton 160 g"],
    ["Format", "Six-Panel Accordion"],
  ];
  const rowH = Math.round(bh * 0.095);
  const baseY = by + bh - padY * 0.85 - rows.length * rowH;

  rows.forEach(([label, value], i) => {
    const ry = baseY + i * rowH;
    ctx.fillStyle = "rgba(242, 239, 232, 0.14)";
    ctx.fillRect(padX, ry, bw - (padX - bx) * 2, 1.5);
    ctx.font = `400 ${Math.round(bh * 0.036)}px ${SANS}`;
    ctx.textAlign = "left";
    ctx.fillStyle = "rgba(242, 239, 232, 0.56)";
    ctx.fillText(label, padX, ry + Math.round(rowH * 0.3));
    ctx.textAlign = "right";
    ctx.fillStyle = "#F2EFE8";
    ctx.fillText(value, bx + bw - (padX - bx), ry + Math.round(rowH * 0.3));
  });

  addPaperFiber(ctx, w, h, opts.seed, 0.014);
}

function drawPlateIndexPanel(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: DemoArtworkOptions,
): void {
  const padX = Math.round(w * 0.10);
  const padY = Math.round(h * 0.12);
  ctx.fillStyle = opts.paperHex || "#F4F3EE";
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = "#6F6C65";
  ctx.font = `400 ${Math.round(h * 0.025)}px ${SANS}`;
  ctx.textBaseline = "top";
  drawTrackedText(ctx, "INDEX OF PLATES", padX, padY, 2.4, "left");

  const entries: Array<[string, string, string]> = [
    ["I", "Stoneware Vessel", "Matte Clay"],
    ["II", "Material Study", "Twelve Specimens"],
    ["III", "Magnolia Branch", "Dried Flora"],
    ["IV", "Courtyard Light", "Cast Concrete"],
    ["V", "Honed Limestone", "Fluted Detail"],
  ];

  const startY = Math.round(h * 0.27);
  const rowH = Math.round(h * 0.112);

  entries.forEach(([num, title, note], i) => {
    const y = startY + i * rowH;
    ctx.fillStyle = "rgba(30, 29, 26, 0.13)";
    ctx.fillRect(padX, y, w - padX * 2, 1.5);

    const textY = y + Math.round(rowH * 0.34);
    ctx.font = `400 ${Math.round(h * 0.032)}px ${SERIF}`;
    ctx.textAlign = "left";
    ctx.fillStyle = "#76726A";
    ctx.fillText(num, padX, textY);

    ctx.font = `400 ${Math.round(h * 0.036)}px ${SANS}`;
    ctx.fillStyle = "#1E1D1B";
    ctx.fillText(title, padX + Math.round(w * 0.095), textY - 1);

    ctx.font = `400 ${Math.round(h * 0.029)}px ${SANS}`;
    ctx.textAlign = "right";
    ctx.fillStyle = "#6F6C65";
    ctx.fillText(note, w - padX, textY + 1);
  });

  ctx.fillStyle = "rgba(30, 29, 26, 0.13)";
  ctx.fillRect(padX, startY + entries.length * rowH, w - padX * 2, 1.5);

  addPaperFiber(ctx, w, h, opts.seed, 0.012);
}

function drawNeutralMonolithFallback(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: DemoArtworkOptions,
): void {
  const palettes = [
    { bg: "#F4F3EE", tone: "#D8D3C8", ink: "#242320", caption: "PLATE I" },
    { bg: "#F4F3EE", tone: "#C9C6BE", ink: "#242320", caption: "PLATE II" },
    { bg: "#F4F3EE", tone: "#CEC4B8", ink: "#242320", caption: "PLATE III" },
  ];
  const p = palettes[Math.abs(opts.variant - 1) % palettes.length]!;
  ctx.fillStyle = opts.paperHex || p.bg;
  ctx.fillRect(0, 0, w, h);

  const mw = Math.round(w * 0.56);
  const mh = Math.round(h * 0.52);
  const mx = Math.round((w - mw) * 0.5);
  const my = Math.round((h - mh) * 0.48);

  const grad = ctx.createLinearGradient(mx, my, mx + mw, my + mh);
  grad.addColorStop(0, p.tone);
  grad.addColorStop(1, "#ECE9E2");
  ctx.fillStyle = grad;
  ctx.fillRect(mx, my, mw, mh);

  ctx.fillStyle = "#76726A";
  ctx.font = `400 ${Math.round(Math.min(w, h) * 0.024)}px ${SANS}`;
  ctx.textBaseline = "top";
  drawTrackedText(ctx, p.caption, w * 0.5, my + mh + Math.round(h * 0.055), 3.0, "center");

  addPaperFiber(ctx, w, h, opts.seed, 0.014);
}

function drawArchivalSwatchesFallback(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: DemoArtworkOptions,
): void {
  ctx.fillStyle = opts.paperHex || "#F4F3EE";
  ctx.fillRect(0, 0, w, h);

  const tones = ["#E6E2D8", "#C8C1B4", "#9E9688", "#6B645B", "#3B3630", "#1E1D1B"];
  const padX = Math.round(w * 0.14);
  const gap = Math.round(w * 0.022);
  const cols = tones.length;
  const sw = (w - padX * 2 - gap * (cols - 1)) / cols;
  const sh = Math.round(h * 0.34);
  const sy = Math.round((h - sh) * 0.5);

  tones.forEach((hex, i) => {
    ctx.fillStyle = hex;
    ctx.fillRect(padX + i * (sw + gap), sy, sw, sh);
  });

  addPaperFiber(ctx, w, h, opts.seed, 0.012);
}

function drawBlankStock(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: DemoArtworkOptions,
): void {
  ctx.fillStyle = opts.paperHex || "#EEECE6";
  ctx.fillRect(0, 0, w, h);
  addPaperFiber(ctx, w, h, opts.seed, 0.011);

  // Subtle book folio number tucked quietly near the outer lower margin
  const padX = Math.round(w * 0.09);
  const padY = Math.round(h * 0.095);
  const folio = String(opts.variant).padStart(2, "0");
  ctx.fillStyle = "rgba(42, 40, 36, 0.24)";
  ctx.font = `400 ${Math.round(Math.min(w, h) * 0.026)}px ${SANS}`;
  ctx.textBaseline = "bottom";
  drawTrackedText(ctx, folio, w - padX, h - padY, 1.8, "right");
}

function drawOrientationCheck(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: DemoArtworkOptions,
): void {
  const isBack = opts.face === "back";
  ctx.fillStyle = isBack ? "#F1EFE9" : "#F6F5F0";
  ctx.fillRect(0, 0, w, h);

  const border = Math.max(8, Math.round(Math.min(w, h) * 0.032));
  ctx.strokeStyle = isBack ? "#5B6470" : "#1C1B19";
  ctx.lineWidth = border;
  ctx.strokeRect(border * 0.5, border * 0.5, w - border, h - border);

  ctx.fillStyle = isBack ? "#5B6470" : "#1C1B19";
  ctx.font = `600 ${Math.round(Math.min(w, h) * 0.04)}px ${MONO}`;
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillText("TL (0,0)", border * 1.6, border * 1.4);
  ctx.textAlign = "right";
  ctx.fillText("TR (1,0)", w - border * 1.6, border * 1.4);
  ctx.textBaseline = "bottom";
  ctx.textAlign = "left";
  ctx.fillText("BL (0,1)", border * 1.6, h - border * 1.4);
  ctx.textAlign = "right";
  ctx.fillText("BR (1,1)", w - border * 1.6, h - border * 1.4);

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${Math.round(Math.min(w, h) * 0.14)}px ${SANS}`;
  ctx.fillText(`${opts.face.toUpperCase()} ${opts.variant}`, w * 0.5, h * 0.46);
  ctx.font = `500 ${Math.round(Math.min(w, h) * 0.042)}px ${MONO}`;
  ctx.fillText("TOP ↑  READABLE  →", w * 0.5, h * 0.60);
}

/**
 * Render clean CC0 archival editorial typography for slots without a bundled photograph
 * or when an orientation/fallback mode is requested.
 */
export function renderDemoArtwork(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: DemoArtworkOptions,
): void {
  ctx.save();
  ctx.clearRect(0, 0, width, height);

  if (opts.kind === "orientation-check") {
    drawOrientationCheck(ctx, width, height, opts);
    ctx.restore();
    return;
  }

  if (opts.kind === "blank-stock") {
    drawBlankStock(ctx, width, height, opts);
    ctx.restore();
    return;
  }

  if (opts.slotId === "front-1") {
    drawIntroEssayPanel(ctx, width, height, opts);
  } else if (opts.slotId === "front-2") {
    drawWordmarkPlate(ctx, width, height, opts);
  } else if (opts.slotId === "front-4") {
    drawColophonPanel(ctx, width, height, opts);
  } else if (opts.slotId === "front-6") {
    drawPlateIndexPanel(ctx, width, height, opts);
  } else if (opts.kind === "color-chart") {
    drawArchivalSwatchesFallback(ctx, width, height, opts);
  } else if (opts.kind === "swiss-grid") {
    drawIntroEssayPanel(ctx, width, height, opts);
  } else {
    drawNeutralMonolithFallback(ctx, width, height, opts);
  }

  ctx.restore();
}
