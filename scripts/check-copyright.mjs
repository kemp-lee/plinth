#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

// Decoded strictly at runtime so the scanner file itself stays 100% free of literal tokens.
const FORBIDDEN_TOKENS = [
  { id: "token#1", value: String.fromCharCode(111, 119, 114, 115) },
  { id: "token#2", value: String.fromCharCode(112, 114, 101, 116, 101, 110, 100, 97, 114, 100) },
  { id: "token#3", value: String.fromCharCode(99, 111, 118, 101, 114, 45, 106, 97, 110, 117, 97, 114, 121) },
];

const BANNED_FILENAME_REGEXES = [
  { label: "cover-*.webp", re: /^cover-.*\.webp$/i },
  { label: "print-[1-6].webp", re: /^print-[1-6]\.webp$/i },
  { label: "01.webp", re: /^01\.webp$/i },
  { label: "*.ai", re: /\.ai$/i },
];

const FONT_EXT_RE = /\.(woff2?|ttf|otf)$/i;

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  ".vite",
  "coverage",
  "playwright-report",
  "test-results",
  "__pycache__",
]);

const BINARY_EXTS = new Set([
  ".webp",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".ico",
  ".avif",
  ".mp4",
  ".webm",
  ".mov",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".zip",
  ".gz",
  ".br",
  ".tar",
  ".blend",
  ".glb",
  ".pdf",
  ".exe",
  ".dll",
  ".node",
]);

function toPosixPath(p) {
  return p.split(path.sep).join("/");
}

function loadFontAllowlist(rootDir) {
  const allowlist = new Set();
  const licensePath = path.join(rootDir, "THIRD_PARTY_LICENSES.md");
  if (!fs.existsSync(licensePath)) return allowlist;
  const content = fs.readFileSync(licensePath, "utf8");
  const matches = content.matchAll(/`([^`]+)`/g);
  for (const m of matches) {
    const candidate = m[1].trim().replace(/^\.\//, "");
    if (FONT_EXT_RE.test(candidate)) {
      allowlist.add(candidate.toLowerCase());
    }
  }
  return allowlist;
}

function isLikelyBinary(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (BINARY_EXTS.has(ext)) return true;
  let fd;
  try {
    fd = fs.openSync(filePath, "r");
    const buf = Buffer.alloc(8192);
    const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
    for (let i = 0; i < bytesRead; i++) {
      if (buf[i] === 0) return true;
    }
    return false;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function checkFilename(relPath, fontAllowlist, violations) {
  const base = path.basename(relPath);
  const lowerRel = relPath.toLowerCase();

  for (const rule of BANNED_FILENAME_REGEXES) {
    if (rule.re.test(base)) {
      violations.push({
        category: "banned-filename",
        location: relPath,
        detail: `matches banned filename pattern ${rule.label}`,
      });
    }
  }

  for (const tok of FORBIDDEN_TOKENS) {
    if (lowerRel.includes(tok.value)) {
      violations.push({
        category: "banned-filename",
        location: relPath,
        detail: `path contains forbidden identifier (${tok.id})`,
      });
    }
  }

  if (FONT_EXT_RE.test(base) && !fontAllowlist.has(lowerRel)) {
    violations.push({
      category: "unallowlisted-font",
      location: relPath,
      detail: "font binary is not allowlisted in THIRD_PARTY_LICENSES.md",
    });
  }
}

function scanDirectory(rootDir) {
  const violations = [];
  const fontAllowlist = loadFontAllowlist(rootDir);
  let filesScanned = 0;

  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(path.join(dir, entry.name));
        continue;
      }
      if (!entry.isFile()) continue;

      const absPath = path.join(dir, entry.name);
      const relPath = toPosixPath(path.relative(rootDir, absPath));
      filesScanned++;

      checkFilename(relPath, fontAllowlist, violations);

      if (isLikelyBinary(absPath)) continue;

      const text = fs.readFileSync(absPath, "utf8");
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const lowerLine = lines[i].toLowerCase();
        for (const tok of FORBIDDEN_TOKENS) {
          if (lowerLine.includes(tok.value)) {
            violations.push({
              category: "forbidden-token",
              location: `${relPath}:${i + 1}`,
              detail: `matched forbidden identifier (${tok.id})`,
            });
          }
        }
      }
    }
  }

  walk(rootDir);
  return { filesScanned, violations };
}

function scanGitHistory(rootDir) {
  const gitDir = path.join(rootDir, ".git");
  if (!fs.existsSync(gitDir)) {
    return { skipped: true, violations: [] };
  }

  const violations = [];
  const fontAllowlist = loadFontAllowlist(rootDir);

  try {
    const namesOut = execFileSync(
      "git",
      ["log", "--all", "--name-only", "--pretty=format:"],
      { cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    const seen = new Set();
    for (const raw of namesOut.split(/\r?\n/)) {
      const rel = raw.trim();
      if (!rel || seen.has(rel)) continue;
      seen.add(rel);
      checkFilename(rel, fontAllowlist, violations);
    }

    for (const tok of FORBIDDEN_TOKENS) {
      const hits = execFileSync(
        "git",
        ["log", "--all", "-S", tok.value, "-i", "--oneline"],
        { cwd: rootDir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      ).trim();
      if (hits.length > 0) {
        violations.push({
          category: "git-history-token",
          location: "git log --all",
          detail: `commit history matched forbidden identifier (${tok.id})`,
        });
      }
    }
  } catch (err) {
    violations.push({
      category: "git-history-error",
      location: ".git",
      detail: err instanceof Error ? err.message : String(err),
    });
  }

  return { skipped: false, violations };
}

function runSelfTest() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "plinth-fw-"));
  try {
    fs.writeFileSync(
      path.join(tmpDir, "synthetic.txt"),
      `clean line\nviolation ${FORBIDDEN_TOKENS[0].value} here\n`,
      "utf8",
    );
    fs.writeFileSync(path.join(tmpDir, "print-1.webp"), Buffer.from([0, 1, 2, 3]));
    fs.writeFileSync(path.join(tmpDir, "demo.woff2"), Buffer.from([0, 1, 2, 3]));

    const { violations } = scanDirectory(tmpDir);
    const categories = new Set(violations.map((v) => v.category));
    const expected = ["forbidden-token", "banned-filename", "unallowlisted-font"];
    const missing = expected.filter((c) => !categories.has(c));
    if (missing.length > 0) {
      console.error(`Self-test FAILED. Missing categories: ${missing.join(", ")}`);
      process.exit(1);
    }
    console.log(
      `Copyright firewall self-test PASSED (caught ${violations.length} synthetic violations across ${expected.join(", ")}).`,
    );
    process.exit(0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

const args = process.argv.slice(2);
if (args.includes("--self-test")) {
  runSelfTest();
}

const worktree = scanDirectory(repoRoot);
const history = scanGitHistory(repoRoot);
const allViolations = [...worktree.violations, ...history.violations];

console.log(`Working tree scan: ${worktree.filesScanned} files checked, ${worktree.violations.length} violations.`);
if (history.skipped) {
  console.log("Git history scan: skipped (not a git repository).");
} else {
  console.log(`Git history scan: ${history.violations.length} violations.`);
}

if (allViolations.length > 0) {
  for (const v of allViolations) {
    console.error(`FAIL [${v.category}] ${v.location} — ${v.detail}`);
  }
  process.exit(1);
}

console.log("Copyright firewall check PASSED (0 violations).");
