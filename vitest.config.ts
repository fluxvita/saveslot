import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";
import { ByTime } from "./scripts/shards.ts";

export default defineConfig({
  resolve: {
    // Resolve workspace packages to their TypeScript sources (the "source" export condition),
    // so tests do not depend on a prior build.
    conditions: ["source"],
  },
  // Tests run in the Node (SSR) environment, which has its own resolve conditions.
  ssr: {
    resolve: { conditions: ["source"], externalConditions: ["source"] },
    // External packages that publish a "source" condition of their own, pointing at TypeScript
    // that Node does not load from node_modules: inlined, so Vite transforms them.
    noExternal: ["@modelcontextprotocol/client", "eventsource"],
  },
  test: {
    // At most 5 workers, and as Vitest has it, one fewer than the CPUs: on 10 CPUs, 9 workers
    // (each with its PGlite DB Workers) kept the load past 20 for the time 5 took, and starved
    // the cases on Vitest's 5 s default; on the CI runner's 4 CPUs it stays 3. Not a percentage,
    // which would give the CI runner 2. VITEST_MAX_WORKERS still overrides it.
    maxWorkers: Math.min(5, Math.max(availableParallelism() - 1, 1)),
    // With --shard, the files are shared out by the time they took before (scripts/shards.ts).
    sequence: { sequencer: ByTime },
    // A case or a hook that takes longer than this fails as timed out. Vitest's defaults (5 s for
    // a case, 10 s for a hook) are a few times what many cases take on a quiet machine: a case
    // that derives an export's key with scrypt at the format's default work factor
    // (06-cli «The work factor») takes about 3 s alone, and on a busy machine, the load past the CPUs,
    // went past 5 s and failed though nothing in it was wrong. This bounds a case that hangs, not
    // how fast one must be; a case that sets a timeout of its own keeps it.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    include: ["packages/*/src/**/*.test.ts", "scripts/**/*.test.ts", "evals/tools/**/*.test.ts"],
    setupFiles: [
      // In CI, a property's time limit is held to what is left of the job.
      "scripts/prop-deadline.ts",
      // In CI, that a test file depends on no code but what it imports or says it reads.
      "scripts/test-reads-setup.ts",
      // The check, in store-pglite's tests, that every block keeping days names their sources.
      "packages/test-backend/src/interval-ends-setup.fixture.ts",
    ],
    // A temporary directory of the run's own, cleared when the run ends (scripts/test-tmp.ts).
    // Then, for a run with a PostgreSQL server: its test databases dropped when it ends.
    // Last, the import graph for scripts/test-reads-setup.ts.
    globalSetup: [
      "scripts/test-tmp.ts",
      "packages/test-backend/src/databases.fixture.ts",
      "scripts/test-reads-global.ts",
    ],
    // The run's end drops every test database of a run on PostgreSQL, a checkpoint for each group
    // of drops: on a server that syncs to disk that can take more than the 10 s Vitest gives by
    // default, after which it would exit and leave the rest for the next run without a word.
    teardownTimeout: 300_000,
    // Node 24's V8 (13.6) can free a WebAssembly import wrapper twice when an instance on one
    // thread dies while another thread tiers a wrapper up (nodejs/node#66366; fixed in V8
    // 9b8ca54d5a, not yet in 24.x). The test files open and close many PGlite instances, each on
    // its own worker thread, and the fork then aborts with "Check failed: end > addr" or
    // "jit_page_->allocations_.erase(addr) == 1". Without Wasm code GC nothing is freed, so
    // nothing is freed twice; a fork lives for one file, so the code it keeps is bounded.
    execArgv: ["--no-wasm-code-gc"],
  },
});
