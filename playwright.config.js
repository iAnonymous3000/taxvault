import { createHash } from "node:crypto";
import { defineConfig, devices } from "@playwright/test";

// One browser by default. CI, or ALL_BROWSERS=1, adds Firefox and Safari's engine.
const everywhere = Boolean(process.env.CI || process.env.ALL_BROWSERS);
// Lets a machine with its own Chromium run the tests without a download.
const launchOptions = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {};
// Every folder has a port of its own, and every run starts a server of its own, because one that already
// runs can show another folder. If the port is taken, the run stops. End that program, or choose a port
// with TEST_PORT. Do not turn on reuseExistingServer, although Playwright's message suggests it.
const port = Number(process.env.TEST_PORT || 20_000 + (createHash("sha256").update(import.meta.dirname).digest().readUInt32BE() % 10_000));
// The demo runs beside the app. With DEMO_SITE, it is the finished copy from scripts/demo.py, and that folder
// is served as GitHub Pages does it: under /taxvault/, and without the headers of scripts/serve.py.
const site = process.env.DEMO_SITE;
export const DEMO = `http://127.0.0.1:${port + 10_000}/${site ? "taxvault/" : ""}`;
const server = (command, own) => ({ command, port: own, reuseExistingServer: false });

export default defineConfig({
  testDir: "./tests/browser",
  timeout: 90_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  workers: 2,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${port}`, trace: "retain-on-failure", screenshot: "only-on-failure" },
  webServer: [
    server(`python3 scripts/serve.py --port ${port}`, port),
    server(site ? `python3 -m http.server ${port + 10_000} --bind 127.0.0.1 --directory "${site}"` : `python3 scripts/serve.py --demo --port ${port + 10_000}`, port + 10_000),
  ],
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1360, height: 900 }, launchOptions } },
    { name: "phone", use: { ...devices["Pixel 7"], launchOptions } },
    ...(everywhere
      ? [
          { name: "firefox", use: { ...devices["Desktop Firefox"] } },
          { name: "iphone", use: { ...devices["iPhone 15"] } },
        ]
      : []),
  ],
});
