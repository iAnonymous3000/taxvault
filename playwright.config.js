import { defineConfig, devices } from "@playwright/test";

// One browser by default. CI, or ALL_BROWSERS=1, adds Firefox and Safari's engine.
const everywhere = Boolean(process.env.CI || process.env.ALL_BROWSERS);
// Lets a machine with its own Chromium run the tests without a download.
const launchOptions = process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {};

export default defineConfig({
  testDir: "./tests/browser",
  timeout: 90_000,
  expect: { timeout: 10_000 },
  retries: process.env.CI ? 1 : 0,
  workers: 2,
  reporter: [["list"]],
  use: { baseURL: "http://127.0.0.1:4173", trace: "retain-on-failure", screenshot: "only-on-failure" },
  webServer: { command: "python3 scripts/serve.py --port 4173", url: "http://127.0.0.1:4173/index.html", reuseExistingServer: !process.env.CI },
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
