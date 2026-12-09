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

const SANS = '"Helvetica Neue", "Inter", "Segoe UI", Arial, sans-serif';
const MONO = '"SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace';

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

function addSubtleGrain(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
  alpha = 0.028,
): void {
  const rng = mulberry32(seed + 7919);
  const count = Math.min(2600, Math.round((w * h) / 600));
  ctx.save();
  for (let i = 0; i < count; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const dark = rng() > 0.5;
    ctx.fillStyle = dark ? `rgba(20, 19, 17, ${alpha})` : `rgba(255, 253, 248, ${alpha})`;
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.restore();
}

function drawCrosshair(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, color: string): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, r * 0.14);
  ctx.beginPath();
  ctx.moveTo(x - r, y);
  ctx.lineTo(x + r, y);
  ctx.moveTo(x, y - r);
  ctx.lineTo(x, y + r);
  ctx.stroke();
  ctx.restore();
}

function drawSwissCoverPanel(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: DemoArtworkOptions,
): void {
  const pad = Math.round(Math.min(w, h) * 0.075);
  ctx.fillStyle = "#F6F5F0";
  ctx.fillRect(0, 0, w, h);

  // Subtle architectural grid hairlines
  ctx.strokeStyle = "rgba(22, 22, 20, 0.12)";
  ctx.lineWidth = Math.max(1, w * 0.0014);
  const midX = w * 0.52;
  ctx.beginPath();
  ctx.moveTo(pad, pad * 1.9);
  ctx.lineTo(w - pad, pad * 1.9);
  ctx.moveTo(midX, pad * 1.9);
  ctx.lineTo(midX, h - pad);
  ctx.moveTo(pad, h - pad * 1.85);
  ctx.lineTo(w - pad, h - pad * 1.85);
  ctx.stroke();

  // Top folio metadata
  ctx.fillStyle = "#181816";
  ctx.font = `600 ${Math.round(h * 0.032)}px ${MONO}`;
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillText("PLINTH / ED. 01", pad, pad * 0.85);
  ctx.textAlign = "right";
  ctx.fillStyle = "#5D5C57";
  ctx.fillText("ARCHIVAL MONOGRAPH", w - pad, pad * 0.85);

  // Sculptural headline left column
  ctx.textAlign = "left";
  ctx.fillStyle = "#151514";
  ctx.font = `700 ${Math.round(h * 0.145)}px ${SANS}`;
  ctx.fillText("FOLDED", pad, pad * 2.35);
  ctx.fillText("LIGHT", pad, pad * 2.35 + h * 0.145);

  // Stepped architectural plinth icon in bottom-left of upper block
  const ix = pad;
  const iy = h * 0.62;
  const iw = w * 0.16;
  ctx.fillStyle = "#181816";
  ctx.fillRect(ix, iy + iw * 0.42, iw, iw * 0.16);
  ctx.fillRect(ix + iw * 0.12, iy + iw * 0.24, iw * 0.76, iw * 0.14);
  ctx.fillRect(ix + iw * 0.26, iy, iw * 0.48, iw * 0.2);

  // Right column structured specimen notes
  const rx = midX + pad * 0.45;
  ctx.fillStyle = "#2A2A27";
  ctx.font = `500 ${Math.round(h * 0.031)}px ${SANS}`;
  const lines = [
    "Inextensible sheet mechanics",
    "coupled with pose-space Cycles",
    "irradiance in real time.",
    "",
    "01  Hanging Stand · 160 gsm",
    "02  Gallery Triptych · Glazed",
    "03  Developable Form · MIT",
  ];
  lines.forEach((line, idx) => {
    ctx.fillStyle = idx >= 4 ? "#181816" : "#52514C";
    ctx.font =
      idx >= 4
        ? `600 ${Math.round(h * 0.027)}px ${MONO}`
        : `400 ${Math.round(h * 0.03)}px ${SANS}`;
    ctx.fillText(line, rx, pad * 2.5 + idx * h * 0.058);
  });

  // Bottom bar
  ctx.fillStyle = "#5D5C57";
  ctx.font = `500 ${Math.round(h * 0.025)}px ${MONO}`;
  ctx.textAlign = "left";
  ctx.fillText("OPEN SOURCE · CC0 TEST PLATE", pad, h - pad * 1.45);
  ctx.textAlign = "right";
  ctx.fillText("SCALE 1:1", w - pad, h - pad * 1.45);
  drawCrosshair(ctx, w - pad * 0.5, pad * 0.5, pad * 0.22, "rgba(20,20,18,0.28)");
  addSubtleGrain(ctx, w, h, opts.seed, 0.02);
}

function drawBronzeColophonPanel(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: DemoArtworkOptions,
): void {
  const pad = Math.round(Math.min(w, h) * 0.08);
  ctx.fillStyle = "#483E35";
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = "rgba(244, 240, 231, 0.22)";
  ctx.lineWidth = Math.max(1, w * 0.0016);
  ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);

  // Bold cream title right-aligned vertical balance
  ctx.fillStyle = "#F4F0E7";
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.font = `700 ${Math.round(h * 0.13)}px ${SANS}`;
  ctx.fillText("SERIES", pad * 1.45, pad * 1.4);
  ctx.fillText("01 / 04", pad * 1.45, pad * 1.4 + h * 0.13);

  // Structured specification rows
  const specs: Array<[string, string]> = [
    ["STOCK", "160 GSM UNCOATED"],
    ["SOLVER", "CHOLESKY + XPBD"],
    ["LIGHTING", "CYCLES AGX 6-POSE"],
    ["LICENSE", "MIT OPEN SOURCE"],
  ];
  const rowY = h * 0.54;
  const rowH = h * 0.085;
  specs.forEach(([k, v], i) => {
    const y = rowY + i * rowH;
    ctx.strokeStyle = "rgba(244, 240, 231, 0.18)";
    ctx.beginPath();
    ctx.moveTo(pad * 1.45, y);
    ctx.lineTo(w - pad * 1.45, y);
    ctx.stroke();

    ctx.fillStyle = "rgba(244, 240, 231, 0.65)";
    ctx.font = `500 ${Math.round(h * 0.027)}px ${MONO}`;
    ctx.textAlign = "left";
    ctx.fillText(k, pad * 1.45, y + rowH * 0.26);

    ctx.fillStyle = "#F4F0E7";
    ctx.font = `600 ${Math.round(h * 0.028)}px ${MONO}`;
    ctx.textAlign = "right";
    ctx.fillText(v, w - pad * 1.45, y + rowH * 0.26);
  });
  addSubtleGrain(ctx, w, h, opts.seed, 0.026);
}

function drawPleatedRibbonPortrait(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: DemoArtworkOptions,
): void {
  ctx.fillStyle = "#F7F6F2";
  ctx.fillRect(0, 0, w, h);

  const pad = Math.round(Math.min(w, h) * 0.075);
  ctx.fillStyle = "#2A2A27";
  ctx.font = `500 ${Math.round(w * 0.021)}px ${MONO}`;
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillText("ARCHIVE 03", pad, pad);
  ctx.textAlign = "right";
  ctx.fillStyle = "#706E68";
  ctx.fillText("FOLD HARMONIC", w - pad, pad);

  // Parametric vertical ink-charcoal pleated ribbon study centered in generous negative space
  const cx = w * 0.5;
  const topY = h * 0.19;
  const botY = h * 0.82;
  const spanY = botY - topY;
  const strands = 54;

  ctx.save();
  for (let s = 0; s < strands; s++) {
    const f = s / (strands - 1);
    const offsetNorm = (f - 0.5) * 2; // -1..1
    const alpha = 0.24 + 0.66 * (1 - Math.abs(offsetNorm) * 0.65);
    ctx.strokeStyle = `rgba(22, 22, 20, ${alpha.toFixed(3)})`;
    ctx.lineWidth = Math.max(1.1, w * 0.0022);
    ctx.beginPath();
    const samples = 96;
    for (let i = 0; i <= samples; i++) {
      const t = i / samples;
      const y = topY + spanY * t;
      // Pinch near upper neck, flare softly downward like suspended architectural drapery
      const waist = 0.32 + 0.68 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.06)), 0.72);
      const sway = Math.sin(t * Math.PI * 2.2 + f * 1.4) * w * 0.018 * (0.3 + t);
      const halfSpan = w * (0.145 * waist + 0.03 * t);
      const x = cx + offsetNorm * halfSpan + sway;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }

  // Crisp subtle horizontal binding tie near upper neck
  const tieY = topY + spanY * 0.145;
  ctx.fillStyle = "#B89D7A";
  ctx.fillRect(cx - w * 0.068, tieY - h * 0.0055, w * 0.136, h * 0.011);
  ctx.restore();

  // Footer caption
  ctx.fillStyle = "#706E68";
  ctx.font = `500 ${Math.round(w * 0.019)}px ${MONO}`;
  ctx.textBaseline = "bottom";
  ctx.textAlign = "left";
  ctx.fillText("PLINTH EDITION", pad, h - pad);
  ctx.textAlign = "right";
  ctx.fillText("PLATE III", w - pad, h - pad);
  addSubtleGrain(ctx, w, h, opts.seed, 0.02);
}

function drawObsidianArchPanel(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: DemoArtworkOptions,
): void {
  const pad = Math.round(Math.min(w, h) * 0.075);
  ctx.fillStyle = "#161719";
  ctx.fillRect(0, 0, w, h);

  // Crisp warm-white concentric architectural arch / plinth contour lines
  const cx = w * 0.5;
  const cy = h * 0.58;
  ctx.save();
  const rings = 9;
  for (let i = 0; i < rings; i++) {
    const f = i / (rings - 1);
    const rw = w * (0.12 + f * 0.30);
    const rh = h * (0.16 + f * 0.34);
    ctx.strokeStyle = `rgba(244, 243, 238, ${(0.22 + (1 - f) * 0.72).toFixed(3)})`;
    ctx.lineWidth = Math.max(1.2, w * (0.0018 + (1 - f) * 0.0022));
    ctx.beginPath();
    ctx.arc(cx, cy - rh * 0.12, rw, Math.PI, 0, false);
    ctx.lineTo(cx + rw, cy + rh * 0.48);
    ctx.lineTo(cx - rw, cy + rh * 0.48);
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();

  ctx.fillStyle = "rgba(244, 243, 238, 0.82)";
  ctx.font = `500 ${Math.round(h * 0.028)}px ${MONO}`;
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillText("FIG. 02", pad, pad * 0.9);
  ctx.textAlign = "right";
  ctx.fillText("DEVELOPABLE FORM", w - pad, pad * 0.9);
  addSubtleGrain(ctx, w, h, opts.seed, 0.03);
}

function drawSculpturalMassPortrait(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: DemoArtworkOptions,
): void {
  ctx.fillStyle = "#F7F6F2";
  ctx.fillRect(0, 0, w, h);

  const pad = Math.round(Math.min(w, h) * 0.075);
  ctx.fillStyle = "#2A2A27";
  ctx.font = `500 ${Math.round(w * 0.021)}px ${MONO}`;
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillText("ARCHIVE 01", pad, pad);
  ctx.textAlign = "right";
  ctx.fillStyle = "#706E68";
  ctx.fillText("STUDY IN MASS", w - pad, pad);

  const cx = w * 0.5;
  const cy = h * 0.51;

  // Soft sculptural mineral monolith / organic stone-arch composition
  ctx.save();
  // Outer raw-linen architectural ellipse
  const grad1 = ctx.createRadialGradient(cx - w * 0.09, cy - h * 0.07, w * 0.04, cx, cy, w * 0.38);
  grad1.addColorStop(0, "#E5DDD0");
  grad1.addColorStop(0.65, "#C7BCB0");
  grad1.addColorStop(1, "#9B9287");
  ctx.fillStyle = grad1;
  ctx.beginPath();
  ctx.ellipse(cx, cy, w * 0.34, h * 0.21, -0.09, 0, Math.PI * 2);
  ctx.fill();

  // Inner warm terracotta sculptural relief core
  const grad2 = ctx.createRadialGradient(cx - w * 0.05, cy - h * 0.04, w * 0.02, cx + w * 0.02, cy + h * 0.02, w * 0.26);
  grad2.addColorStop(0, "#C97D63");
  grad2.addColorStop(0.55, "#A5563E");
  grad2.addColorStop(1, "#6A3628");
  ctx.fillStyle = grad2;
  ctx.beginPath();
  ctx.ellipse(cx + w * 0.02, cy + h * 0.015, w * 0.22, h * 0.135, -0.14, 0, Math.PI * 2);
  ctx.fill();

  // Crisp matte obsidian aperture offset cleanly
  ctx.fillStyle = "#1B1C1E";
  ctx.beginPath();
  ctx.ellipse(cx - w * 0.085, cy - h * 0.01, w * 0.085, h * 0.058, 0.08, 0, Math.PI * 2);
  ctx.fill();

  // Fine technical elevation contour arc
  ctx.strokeStyle = "rgba(24, 24, 22, 0.32)";
  ctx.lineWidth = Math.max(1.2, w * 0.0018);
  ctx.beginPath();
  ctx.ellipse(cx, cy, w * 0.38, h * 0.245, -0.09, 0.2, Math.PI * 1.45);
  ctx.stroke();
  ctx.restore();

  ctx.fillStyle = "#706E68";
  ctx.font = `500 ${Math.round(w * 0.019)}px ${MONO}`;
  ctx.textBaseline = "bottom";
  ctx.textAlign = "left";
  ctx.fillText("PLINTH EDITION", pad, h - pad);
  ctx.textAlign = "right";
  ctx.fillText("PLATE I", w - pad, h - pad);
  addSubtleGrain(ctx, w, h, opts.seed, 0.024);
}

function drawSpecimenGridPortrait(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: DemoArtworkOptions,
): void {
  ctx.fillStyle = "#F7F6F2";
  ctx.fillRect(0, 0, w, h);

  const pad = Math.round(Math.min(w, h) * 0.075);
  ctx.fillStyle = "#2A2A27";
  ctx.font = `500 ${Math.round(w * 0.021)}px ${MONO}`;
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillText("ARCHIVE 02", pad, pad);
  ctx.textAlign = "right";
  ctx.fillStyle = "#706E68";
  ctx.fillText("SPECIMEN INDEX", w - pad, pad);

  const cols = 3;
  const rows = 4;
  const gx0 = w * 0.13;
  const gy0 = h * 0.14;
  const gw = w - gx0 * 2;
  const gh = h - gy0 * 2;
  const cellW = gw / cols;
  const cellH = gh / rows;

  const drawGlyph = (idx: number, cx: number, cy: number, r: number): void => {
    ctx.save();
    switch (idx) {
      case 0: // Hollow obsidian torus
        ctx.strokeStyle = "#1E2022";
        ctx.lineWidth = r * 0.34;
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.62, 0, Math.PI * 2);
        ctx.stroke();
        break;
      case 1: // Stepped stone plinth
        ctx.fillStyle = "#C9C2B6";
        ctx.fillRect(cx - r * 0.72, cy + r * 0.18, r * 1.44, r * 0.42);
        ctx.fillStyle = "#9C9488";
        ctx.fillRect(cx - r * 0.5, cy - r * 0.25, r * 1.0, r * 0.43);
        ctx.fillStyle = "#282826";
        ctx.fillRect(cx - r * 0.28, cy - r * 0.62, r * 0.56, r * 0.37);
        break;
      case 2: // Warm vermilion & cobalt split bar
        ctx.fillStyle = "#BE4B36";
        ctx.fillRect(cx - r * 0.34, cy - r * 0.72, r * 0.68, r * 0.72);
        ctx.fillStyle = "#2E4E73";
        ctx.fillRect(cx - r * 0.34, cy, r * 0.68, r * 0.72);
        break;
      case 3: // Bauhaus ochre semicircle & bar
        ctx.fillStyle = "#C7983B";
        ctx.beginPath();
        ctx.arc(cx, cy + r * 0.15, r * 0.7, Math.PI, 0);
        ctx.fill();
        ctx.fillStyle = "#1D1E20";
        ctx.fillRect(cx - r * 0.7, cy + r * 0.28, r * 1.4, r * 0.16);
        break;
      case 4: // Concentric mineral discs
        ctx.fillStyle = "#5B7265";
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.74, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#F7F6F2";
        ctx.beginPath();
        ctx.arc(cx + r * 0.12, cy - r * 0.08, r * 0.34, 0, Math.PI * 2);
        ctx.fill();
        break;
      case 5: // Architectural cantilever L-stand silhouette
        ctx.fillStyle = "#191A1C";
        ctx.fillRect(cx - r * 0.65, cy + r * 0.52, r * 1.3, r * 0.2);
        ctx.fillRect(cx + r * 0.36, cy - r * 0.66, r * 0.16, r * 1.2);
        ctx.fillRect(cx - r * 0.48, cy - r * 0.66, r * 0.96, r * 0.16);
        break;
      case 6: // Raw umber twin trapezoids
        ctx.fillStyle = "#5C4D42";
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.65, cy - r * 0.62);
        ctx.lineTo(cx + r * 0.65, cy - r * 0.32);
        ctx.lineTo(cx + r * 0.65, cy + r * 0.62);
        ctx.lineTo(cx - r * 0.65, cy + r * 0.32);
        ctx.closePath();
        ctx.fill();
        break;
      case 7: // Precision hairline compass
        ctx.strokeStyle = "#222220";
        ctx.lineWidth = Math.max(1.5, r * 0.06);
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.68, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx - r * 0.85, cy);
        ctx.lineTo(cx + r * 0.85, cy);
        ctx.moveTo(cx, cy - r * 0.85);
        ctx.lineTo(cx, cy + r * 0.85);
        ctx.stroke();
        break;
      case 8: // Terracotta capsule
        ctx.fillStyle = "#B25841";
        ctx.beginPath();
        ctx.roundRect(cx - r * 0.34, cy - r * 0.72, r * 0.68, r * 1.44, r * 0.34);
        ctx.fill();
        break;
      case 9: // Slate wedge triangle
        ctx.fillStyle = "#3E5366";
        ctx.beginPath();
        ctx.moveTo(cx, cy - r * 0.72);
        ctx.lineTo(cx + r * 0.72, cy + r * 0.62);
        ctx.lineTo(cx - r * 0.72, cy + r * 0.62);
        ctx.closePath();
        ctx.fill();
        break;
      case 10: // 3x3 monochrome Swiss grid stamp
        ctx.fillStyle = "#1D1E20";
        for (let rr = 0; rr < 3; rr++) {
          for (let cc = 0; cc < 3; cc++) {
            if ((rr + cc) % 2 === 0) {
              ctx.fillRect(
                cx - r * 0.66 + cc * r * 0.46,
                cy - r * 0.66 + rr * r * 0.46,
                r * 0.38,
                r * 0.38,
              );
            }
          }
        }
        break;
      default: // Warm brass disc with vertical split
        ctx.fillStyle = "#B68F4A";
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.66, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#F7F6F2";
        ctx.fillRect(cx - r * 0.05, cy - r * 0.72, r * 0.1, r * 1.44);
        break;
    }
    ctx.restore();
  };

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const cx = gx0 + (c + 0.5) * cellW;
      const cy = gy0 + (r + 0.5) * cellH;
      drawGlyph(idx, cx, cy, Math.min(cellW, cellH) * 0.31);
    }
  }

  ctx.fillStyle = "#706E68";
  ctx.font = `500 ${Math.round(w * 0.019)}px ${MONO}`;
  ctx.textBaseline = "bottom";
  ctx.textAlign = "left";
  ctx.fillText("PLINTH EDITION", pad, h - pad);
  ctx.textAlign = "right";
  ctx.fillText("PLATE II", w - pad, h - pad);
  addSubtleGrain(ctx, w, h, opts.seed, 0.02);
}

function drawArchivalColorChart(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: DemoArtworkOptions,
): void {
  const pad = Math.round(Math.min(w, h) * 0.075);
  ctx.fillStyle = "#F5F3EC";
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = "#181816";
  ctx.font = `600 ${Math.round(h * 0.032)}px ${MONO}`;
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.fillText("INK CALIBRATION — LINEAR SRGB", pad, pad * 0.85);
  ctx.textAlign = "right";
  ctx.fillStyle = "#5D5C57";
  ctx.fillText(`PATCH 0${opts.variant}`, w - pad, pad * 0.85);

  const swatches: Array<[string, string]> = [
    ["CARBON", "#1B1C1E"],
    ["UMBER", "#5E5146"],
    ["TERRACOTTA", "#B4533A"],
    ["OCHRE", "#C5993E"],
    ["SAGE", "#5D7366"],
    ["COBALT", "#3A556D"],
  ];

  const gap = Math.round(w * 0.018);
  const availW = w - pad * 2 - gap * (swatches.length - 1);
  const sw = availW / swatches.length;
  const sy = pad * 2.0;
  const sh = h * 0.44;

  swatches.forEach(([label, hex], i) => {
    const x = pad + i * (sw + gap);
    ctx.fillStyle = hex;
    ctx.fillRect(x, sy, sw, sh);
    ctx.fillStyle = "#2A2A27";
    ctx.font = `500 ${Math.round(h * 0.022)}px ${MONO}`;
    ctx.textAlign = "left";
    ctx.fillText(label, x, sy + sh + h * 0.024);
  });

  // 8-step neutral reflectance wedge
  const steps = 8;
  const wy = h * 0.76;
  const wh = h * 0.12;
  const ww = (w - pad * 2) / steps;
  for (let i = 0; i < steps; i++) {
    const v = Math.round(24 + (i / (steps - 1)) * 212);
    ctx.fillStyle = `rgb(${v},${v},${Math.max(0, v - 3)})`;
    ctx.fillRect(pad + i * ww, wy, ww + 0.5, wh);
  }
  ctx.strokeStyle = "rgba(20,20,18,0.18)";
  ctx.lineWidth = 1;
  ctx.strokeRect(pad, wy, w - pad * 2, wh);
  addSubtleGrain(ctx, w, h, opts.seed, 0.02);
}

function drawOrientationCheck(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  opts: DemoArtworkOptions,
): void {
  const isBack = opts.face === "back";
  ctx.fillStyle = isBack ? "#EAE6DC" : "#F7F6F1";
  ctx.fillRect(0, 0, w, h);

  const pad = Math.round(Math.min(w, h) * 0.06);
  ctx.strokeStyle = isBack ? "#3A556D" : "#181816";
  ctx.lineWidth = Math.max(3, Math.min(w, h) * 0.008);
  ctx.strokeRect(pad, pad, w - pad * 2, h - pad * 2);

  // Big asymmetric "R" to make any mirror inversion immediately obvious
  ctx.fillStyle = isBack ? "#2B4660" : "#161719";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `800 ${Math.round(Math.min(w, h) * 0.46)}px ${SANS}`;
  ctx.fillText("R", w * 0.5, h * 0.52);

  ctx.font = `700 ${Math.round(Math.min(w, h) * 0.055)}px ${MONO}`;
  ctx.textBaseline = "top";
  ctx.fillText(`${opts.slotLabel.toUpperCase()} · ${opts.face.toUpperCase()}`, w * 0.5, pad * 1.45);

  ctx.font = `600 ${Math.round(Math.min(w, h) * 0.042)}px ${MONO}`;
  ctx.textBaseline = "bottom";
  ctx.fillText("LEFT  --->  RIGHT   |   TOP ^", w * 0.5, h - pad * 1.35);
}

export function renderDemoArtwork(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  opts: DemoArtworkOptions,
): void {
  ctx.save();
  ctx.clearRect(0, 0, width, height);

  if (opts.kind === "blank-stock") {
    ctx.fillStyle = opts.paperHex;
    ctx.fillRect(0, 0, width, height);
    addSubtleGrain(ctx, width, height, opts.seed, 0.014);
    ctx.restore();
    return;
  }

  if (opts.kind === "orientation-check") {
    drawOrientationCheck(ctx, width, height, opts);
    ctx.restore();
    return;
  }

  const isPortrait = height > width * 1.15;

  if (opts.kind === "swiss-grid") {
    if (isPortrait) {
      drawPleatedRibbonPortrait(ctx, width, height, opts);
    } else if (opts.variant === 4) {
      drawBronzeColophonPanel(ctx, width, height, opts);
    } else {
      drawSwissCoverPanel(ctx, width, height, opts);
    }
  } else if (opts.kind === "geo-poster") {
    if (isPortrait) {
      drawSculpturalMassPortrait(ctx, width, height, opts);
    } else {
      drawObsidianArchPanel(ctx, width, height, opts);
    }
  } else {
    if (isPortrait) {
      drawSpecimenGridPortrait(ctx, width, height, opts);
    } else {
      drawArchivalColorChart(ctx, width, height, opts);
    }
  }

  ctx.restore();
}
