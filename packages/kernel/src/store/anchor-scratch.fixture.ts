// A file anchor store in a new temporary directory, for tests whose calls take an anchor store
// they do not look into (a revocation, a change of range: 03-deletion «连接状态»).

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AnchorStore } from "./anchor.ts";
import { openFileAnchorStore } from "./anchor-file.ts";

/** A new, empty anchor store; its directory is left for the system's temporary files. */
export function scratchAnchorStore(): AnchorStore {
  return openFileAnchorStore(join(mkdtempSync(join(tmpdir(), "saveslot-anchor-")), "anchor.json"));
}
