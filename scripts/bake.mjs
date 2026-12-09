#!/usr/bin/env node
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const bakerScript = path.join(repoRoot, "blender", "bake_stage.py");

function parseVersionParts(name) {
  const match = name.match(/(\d+(?:\.\d+)*)/);
  if (!match) return [0];
  return match[1].split(".").map((n) => Number.parseInt(n, 10) || 0);
}

function compareVersionDesc(a, b) {
  const va = parseVersionParts(a);
  const vb = parseVersionParts(b);
  const len = Math.max(va.length, vb.length);
  for (let i = 0; i < len; i++) {
    const diff = (vb[i] ?? 0) - (va[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return b.localeCompare(a);
}

function findBlenderOnPath() {
  try {
    const cmd = process.platform === "win32" ? "where.exe" : "which";
    const out = execFileSync(cmd, ["blender"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    const first = out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean);
    if (first && fs.existsSync(first)) return first;
  } catch {
    // Fall through to platform default locations.
  }
  return null;
}

function findBlenderBinary() {
  const envBin = process.env.BLENDER_BIN?.trim();
  if (envBin) {
    if (fs.existsSync(envBin)) return envBin;
    throw new Error(`BLENDER_BIN points to a missing file: ${envBin}`);
  }

  const fromPath = findBlenderOnPath();
  if (fromPath) return fromPath;

  if (process.platform === "win32") {
    const baseDir = "C:\\Program Files\\Blender Foundation";
    if (fs.existsSync(baseDir)) {
      const dirs = fs
        .readdirSync(baseDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && /^Blender\b/i.test(d.name))
        .map((d) => d.name)
        .sort(compareVersionDesc);
      for (const dir of dirs) {
        const candidate = path.join(baseDir, dir, "blender.exe");
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  } else if (process.platform === "darwin") {
    const macBin = "/Applications/Blender.app/Contents/MacOS/Blender";
    if (fs.existsSync(macBin)) return macBin;
  } else {
    for (const candidate of ["/usr/bin/blender", "/usr/local/bin/blender", "/snap/bin/blender"]) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }

  return null;
}

function printUsage() {
  console.log(`Usage:
  node scripts/bake.mjs --check
  node scripts/bake.mjs <stage-id> [--quality draft|standard|production] [--device auto|optix|cuda|cpu] [--out <dir>] [--seed 42] [--allow-oversize]

Environment:
  BLENDER_BIN   Optional absolute path to the Blender executable.`);
}

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  printUsage();
  process.exit(0);
}

let blenderBin;
try {
  blenderBin = findBlenderBinary();
} catch (err) {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}

if (!blenderBin) {
  console.error(
    "Blender executable not found. Install Blender 5.2+ or set BLENDER_BIN to its full path.",
  );
  process.exit(1);
}

if (args.includes("--check")) {
  try {
    const versionOut = execFileSync(blenderBin, ["--version"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const firstLine = versionOut.split(/\r?\n/).find((l) => l.trim().length > 0) ?? "unknown";
    console.log(`Blender binary : ${blenderBin}`);
    console.log(`Blender version: ${firstLine.trim()}`);
    process.exit(0);
  } catch (err) {
    console.error(`Failed to execute Blender at ${blenderBin}:`, err);
    process.exit(1);
  }
}

const stageId = args[0];
if (!stageId || stageId.startsWith("-")) {
  console.error("Missing <stage-id> argument.");
  printUsage();
  process.exit(1);
}

if (!fs.existsSync(bakerScript)) {
  console.error(
    `Baker script not found at ${bakerScript}. It will be implemented in Stage 4.`,
  );
  process.exit(1);
}

const extraArgs = args.slice(1);
const child = spawn(
  blenderBin,
  ["--background", "--python", bakerScript, "--", "--stage", stageId, ...extraArgs],
  {
    cwd: repoRoot,
    stdio: "inherit",
    shell: false,
  },
);

child.on("error", (err) => {
  console.error("Failed to launch Blender:", err);
  process.exit(1);
});

child.on("exit", (code, signal) => {
  if (signal) {
    console.error(`Blender terminated by signal ${signal}`);
    process.exit(1);
  }
  process.exit(code ?? 1);
});
