import { defineConfig } from "vitest/config";

// Only the toolkit's own tests. evals/fixtures/ holds a sample project with tests of its own,
// which the eval harness runs inside each case's copy.
export default defineConfig({
  test: { include: ["test/**/*.test.ts"] },
});
