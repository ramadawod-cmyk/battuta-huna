import { defineConfig } from "vitest/config";

// Runs scripts/pregenerate-cities.run.ts, which calls the live AI and database functions and
// spends real money. Kept out of vitest.config.ts so `npm test` and the build never run it.
// See the header of that file for how to run it.
export default defineConfig({
  test: {
    environment: "node",
    include: ["scripts/pregenerate-cities.run.ts"],
    testTimeout: 6 * 60 * 60 * 1000,
    hookTimeout: 60 * 1000,
  },
});
