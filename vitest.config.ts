import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "examples/*/test/**/*.test.ts", "tests/acceptance/**/*.test.ts"],
    // Replay determinism work is CPU-bound and stateful (the sandbox patches
    // globals); run single-threaded so patched globals never cross tests.
    pool: "threads",
    poolOptions: { threads: { singleThread: true } },
    testTimeout: 120_000,
  },
});
