// The configuration of the runs `test-reads.test.ts` starts to see which test files fail: the cases
// beside this file, watched as the repository's own test files are.

import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["scripts/test-reads-cases/*.case.ts"],
    setupFiles: ["scripts/test-reads-setup.ts"],
    globalSetup: ["scripts/test-reads-global.ts"],
  },
});
