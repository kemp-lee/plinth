import fs from "node:fs";
import { defineConfig } from "@playwright/test";

const SYSTEM_CHROME_WIN = "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const useSystemChrome = process.platform === "win32" && fs.existsSync(SYSTEM_CHROME_WIN);

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 90_000,
  expect: {
    timeout: 15_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  outputDir: "test-results",
  use: {
    baseURL: "http://127.0.0.1:4175",
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
    acceptDownloads: true,
    ...(useSystemChrome ? { channel: "chrome" as const } : {}),
    launchOptions: {
      args: [
        "--use-gl=angle",
        "--use-angle=swiftshader-webgl",
        "--enable-unsafe-swiftshader",
        "--ignore-gpu-blocklist",
      ],
    },
  },
  webServer: {
    command: "npm run preview --workspace=@plinth/studio -- --host 127.0.0.1 --port 4175 --strictPort",
    url: "http://127.0.0.1:4175",
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
