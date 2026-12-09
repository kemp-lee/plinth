import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const studioDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(studioDir, "../..");
const stagesDir = path.join(repoRoot, "stages");

const MIME_TYPES: Record<string, string> = {
  ".json": "application/json; charset=utf-8",
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
};

function createStagesMiddleware() {
  return (
    req: { url?: string; method?: string },
    res: {
      statusCode: number;
      setHeader: (name: string, value: string) => void;
      end: (chunk?: unknown) => void;
    },
    next: () => void,
  ) => {
    const rawUrl = req.url ?? "";
    const pathname = rawUrl.split("?")[0] ?? "";
    if (!pathname.startsWith("/stages/")) {
      next();
      return;
    }

    const relPath = decodeURIComponent(pathname.slice("/stages/".length));
    const resolved = path.resolve(stagesDir, relPath);
    const normalizedBase = stagesDir.endsWith(path.sep) ? stagesDir : `${stagesDir}${path.sep}`;
    if (!resolved.startsWith(normalizedBase) || !fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
      res.statusCode = 404;
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      res.end("Stage asset not found");
      return;
    }

    const ext = path.extname(resolved).toLowerCase();
    res.statusCode = 200;
    res.setHeader("Content-Type", MIME_TYPES[ext] ?? "application/octet-stream");
    res.setHeader("Cache-Control", "no-cache");
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(resolved).pipe(res as unknown as NodeJS.WritableStream);
  };
}

function workspaceStagesPlugin(): Plugin {
  return {
    name: "plinth-workspace-stages",
    configureServer(server) {
      server.middlewares.use(createStagesMiddleware());
    },
    configurePreviewServer(server) {
      server.middlewares.use(createStagesMiddleware());
    },
    closeBundle() {
      const targetDir = path.join(studioDir, "dist", "stages");
      if (fs.existsSync(stagesDir)) {
        fs.cpSync(stagesDir, targetDir, { recursive: true, force: true });
      }
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [workspaceStagesPlugin()],
  resolve: {
    alias: {
      "@plinth/physics": path.join(repoRoot, "packages/physics/src/index.ts"),
      "@plinth/stage-runtime/schema": path.join(repoRoot, "packages/stage-runtime/src/schema.ts"),
      "@plinth/stage-runtime/embed": path.join(repoRoot, "packages/stage-runtime/src/embed.ts"),
      "@plinth/stage-runtime": path.join(repoRoot, "packages/stage-runtime/src/index.ts"),
    },
  },
  server: {
    port: 4173,
  },
  preview: {
    port: 4173,
  },
  build: {
    target: "es2022",
    outDir: "dist",
    emptyOutDir: true,
  },
});
