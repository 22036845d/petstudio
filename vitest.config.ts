import { defineConfig } from "vitest/config";
export default defineConfig({
  test: {
    maxWorkers: 2,
    testTimeout: 20000,
    environment: "edge-runtime",
    include: ["packages/**/*.test.ts"],
  },
});
