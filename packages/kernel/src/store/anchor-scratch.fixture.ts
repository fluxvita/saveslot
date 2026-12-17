// A file anchor store in a new temporary directory, for tests whose calls take an anchor store
// they do not look into (a revocation, a change of range: 03-deletion «Connection state»).

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, onTestFinished } from "vitest";
import type { AnchorStore } from "./anchor.ts";
import { openFileAnchorStore } from "./anchor-file.ts";

/**
 * A new, empty anchor store; its directory is removed when the test that made it finishes, or,
 * made outside a test, when its file's tests are done.
 */
export function scratchAnchorStore(): AnchorStore {
  const dir = mkdtempSync(join(tmpdir(), "saveslot-anchor-"));
  const remove = () => rmSync(dir, { recursive: true, force: true });
  try {
    onTestFinished(remove);
  } catch {
    afterAll(remove);
  }
  return openFileAnchorStore(join(dir, "anchor.json"));
}
