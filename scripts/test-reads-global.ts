// The import graph for scripts/test-reads-setup.ts, worked out once for the run (vitest.config.ts,
// `globalSetup`) and given to its workers as a file.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codeFiles, importGraph } from "./test-reads.ts";

const ROOT = join(import.meta.dirname, "..");

export default function setup(): (() => void) | undefined {
  if (process.env["CI"] === undefined && process.env["TEST_READS"] === undefined) return;
  const graph = importGraph(codeFiles(ROOT), (f) => readFileSync(join(ROOT, f), "utf8"));
  if (graph.unresolved.length > 0)
    throw new Error(
      `imports that scripts/test-reads.ts cannot follow:\n${graph.unresolved.join("\n")}`,
    );
  const dir = mkdtempSync(join(tmpdir(), "test-reads-"));
  const file = join(dir, "graph.json");
  writeFileSync(file, JSON.stringify(graph));
  process.env["TEST_READS_GRAPH"] = file;
  return () => {
    delete process.env["TEST_READS_GRAPH"];
    rmSync(dir, { recursive: true, force: true });
  };
}
