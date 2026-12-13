import { defineConfig } from "vitest/config";

// Runs scripts/locate-saved-places.run.ts, which calls the live lookup and database functions and
// spends Google lookups. Kept out of vitest.config.ts so `npm test` and the build never run it.
export default defineConfig({
  test: {
    environment: "node",
    include: ["scripts/locate-saved-places.run.ts"],
    testTimeout: 2 * 60 * 60 * 1000,
    hookTimeout: 60 * 1000,
  },
});
