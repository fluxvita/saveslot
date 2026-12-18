// Where the storage format's samples are kept and which format this version writes. Nothing is
// imported from the packages here: scripts/make-format-sample.ts reads this file under plain Node.

import { resolve } from "node:path";

/**
 * The storage format this version writes (the kernel's CURRENT_FORMAT, which this package
 * does not import): what a sample made now is filed under. The genesis event read from the
 * sample's log says the same, and `expectedOf` checks it. Format 8 is not settled until the first
 * tag that writes it (kernel upgrade/format-8.ts): no sample of it is made before then.
 */
export const CURRENT_FORMAT = 8;

/**
 * The formats of the control database's groups of tables this version writes (the
 * service's, which this file does not import; format-sample-server.test.ts checks they agree).
 */
export const CURRENT_TABLE_FORMATS = {
  control: 5,
  oauth: 5,
  accounts: 1,
  external: 3,
  web: 1,
} as const;

/**
 * The directory name of a server sample, before any variant's suffix: the release it was made
 * from, as `server-<version>` (02-architecture §8 «The control database's upgrade»). One sample holds a format of
 * each group of the control database's tables made in it, recorded in its `expected.json`.
 */
export const serverSampleName = (version: string): string => `server-${version}`;

/** Where the samples are kept, from the repository root. */
export const SAMPLES_DIR = "packages/test-backend/fixtures/storage-format";
export const REPO = resolve(import.meta.dirname, "../../..");
