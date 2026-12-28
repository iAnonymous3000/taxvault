import { defineConfig } from "vitest/config";

// Some tests work out hundreds of returns, which takes a while on a slow or busy computer.
export default defineConfig({ test: { environment: "node", include: ["tests/unit/**/*.test.mjs"], testTimeout: 60_000 } });
