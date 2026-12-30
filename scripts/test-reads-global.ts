// The import graph for scripts/test-reads-setup.ts, worked out once for the run (vitest.config.ts,
// `globalSetup`) and given to its workers as a file. In CI, scripts/doc-tests.ts works it out before
// it makes files unreadable, and gives it to every run of its own.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { codeFiles, importGraph } from "./test-reads.ts";

/** The variable that names the graph's file. */
export const GRAPH = "TEST_READS_GRAPH";

/** The import graph of the repository at `root`, in a file of its own. */
export function graphFile(root: string): { path: string; remove: () => void } {
  const graph = importGraph(codeFiles(root), (f) => readFileSync(join(root, f), "utf8"));
  if (graph.unresolved.length > 0)
    throw new Error(
      `imports that scripts/test-reads.ts cannot follow:\n${graph.unresolved.join("\n")}`,
    );
  const dir = mkdtempSync(join(tmpdir(), "test-reads-"));
  const path = join(dir, "graph.json");
  writeFileSync(path, JSON.stringify(graph));
  return { path, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

export default function setup(): (() => void) | undefined {
  if (process.env["CI"] === undefined && process.env["TEST_READS"] === undefined) return;
  if (process.env[GRAPH] !== undefined) return;
  const { path, remove } = graphFile(join(import.meta.dirname, ".."));
  process.env[GRAPH] = path;
  return () => {
    delete process.env[GRAPH];
    remove();
  };
}
