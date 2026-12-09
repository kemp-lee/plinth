#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const stagesDir = path.join(repoRoot, "stages");
const schemaDistPath = path.join(
  repoRoot,
  "packages",
  "stage-runtime",
  "dist",
  "schema.js",
);

if (!fs.existsSync(schemaDistPath)) {
  console.error('Run "npm run build" before verifying stage budgets.');
  process.exit(1);
}

const {
  DEFAULT_MAX_TRANSFER_BYTES,
  validateRigModel,
  validateStageManifest,
  validateStageRegistry,
} = await import(pathToFileURL(schemaDistPath).href);

function parseArgs(argv) {
  let stageFilter = null;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--stage") {
      stageFilter = argv[i + 1] ?? null;
      i++;
    }
  }
  return { stageFilter };
}

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function collectReferencedFiles(manifest) {
  const files = new Set();
  files.add(manifest.assets.rig);
  const descriptors = [
    manifest.assets.studioPlate,
    manifest.assets.roomPlate,
    manifest.assets.irradiance,
    manifest.assets.unshadowedPlate,
    manifest.assets.receiverAtlas,
    manifest.assets.edgeAtlas,
    manifest.assets.glazeReflection,
  ];
  for (const desc of descriptors) {
    if (desc?.path) files.add(desc.path);
  }
  for (const slot of manifest.slots ?? []) {
    if (slot.defaultDemoPreset?.imagePath) {
      files.add(slot.defaultDemoPreset.imagePath);
    }
  }
  return [...files];
}

const { stageFilter } = parseArgs(process.argv.slice(2));
const registryPath = path.join(stagesDir, "registry.json");

if (!fs.existsSync(registryPath)) {
  console.error(`Missing stage registry: ${registryPath}`);
  process.exit(1);
}

let registryJson;
try {
  registryJson = JSON.parse(fs.readFileSync(registryPath, "utf8"));
} catch (err) {
  console.error(`Failed to parse ${registryPath}:`, err);
  process.exit(1);
}

const regCheck = validateStageRegistry(registryJson);
if (!regCheck.ok) {
  console.error("Invalid stages/registry.json:");
  for (const issue of regCheck.issues) {
    console.error(`  - ${issue.path}: ${issue.message}`);
  }
  process.exit(1);
}

const entries = stageFilter
  ? regCheck.value.stages.filter((s) => s.id === stageFilter)
  : regCheck.value.stages;

if (stageFilter && entries.length === 0) {
  console.error(`Unknown stage id "${stageFilter}" in stages/registry.json.`);
  process.exit(1);
}

let failed = false;
let checkedCount = 0;

for (const entry of entries) {
  if (entry.status === "planned" && !stageFilter) {
    console.log(`SKIP  ${entry.id} (planned)`);
    continue;
  }

  checkedCount++;
  const manifestPath = path.join(stagesDir, entry.manifest);
  const stageRoot = path.dirname(manifestPath);

  if (!fs.existsSync(manifestPath)) {
    console.error(`FAIL  ${entry.id}: missing manifest ${manifestPath}`);
    failed = true;
    continue;
  }

  let manifestJson;
  try {
    manifestJson = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (err) {
    console.error(`FAIL  ${entry.id}: invalid JSON in ${entry.manifest}:`, err);
    failed = true;
    continue;
  }

  const mCheck = validateStageManifest(manifestJson);
  if (!mCheck.ok) {
    console.error(`FAIL  ${entry.id}: manifest schema errors:`);
    for (const issue of mCheck.issues) {
      console.error(`  - ${issue.path}: ${issue.message}`);
    }
    failed = true;
    continue;
  }

  const manifest = mCheck.value;
  let totalBytes = fs.statSync(manifestPath).size;
  const breakdown = [["stage.json", totalBytes]];
  let missingAsset = false;

  for (const rel of collectReferencedFiles(manifest)) {
    const abs = path.join(stageRoot, rel);
    if (!fs.existsSync(abs)) {
      console.error(`FAIL  ${entry.id}: missing referenced asset ${rel}`);
      missingAsset = true;
      continue;
    }
    const size = fs.statSync(abs).size;
    totalBytes += size;
    breakdown.push([rel, size]);
  }

  if (missingAsset) {
    failed = true;
    continue;
  }

  const rigPath = path.join(stageRoot, manifest.assets.rig);
  let rigJson;
  try {
    rigJson = JSON.parse(fs.readFileSync(rigPath, "utf8"));
  } catch (err) {
    console.error(`FAIL  ${entry.id}: invalid JSON in ${manifest.assets.rig}:`, err);
    failed = true;
    continue;
  }

  const rigCheck = validateRigModel(rigJson, manifest.kind);
  if (!rigCheck.ok) {
    console.error(`FAIL  ${entry.id}: rig schema errors:`);
    for (const issue of rigCheck.issues) {
      console.error(`  - ${issue.path}: ${issue.message}`);
    }
    failed = true;
    continue;
  }

  const limit = Math.min(manifest.budget.maxTransferBytes, DEFAULT_MAX_TRANSFER_BYTES);
  const okBudget = totalBytes <= limit;
  const statusTag = okBudget ? "PASS " : "FAIL ";
  console.log(
    `${statusTag} ${entry.id}: ${formatKb(totalBytes)} / ${formatKb(limit)} (${totalBytes} B)`,
  );
  for (const [name, size] of breakdown) {
    console.log(`        ${name.padEnd(28)} ${formatKb(size)}`);
  }

  if (!okBudget) {
    console.error(
      `FAIL  ${entry.id}: transfer budget exceeded (${totalBytes} B > ${limit} B)`,
    );
    failed = true;
  }
}

if (failed) {
  process.exit(1);
}

console.log(
  `Stage registry & budget check PASSED (${checkedCount} active stages verified, ${entries.length - checkedCount} planned skipped).`,
);
