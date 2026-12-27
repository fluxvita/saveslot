// Makes the sample gone-row-sample.test.ts reads: rows a deletion took away whole and then written
// to by their ID (testing/gone-row.fixture.ts), by a release's own kernel, exported as it exports.
//
// Skipped unless SAVESLOT_GONE_ROW_OUT names the output directory. This file and the fixture are
// copied into a worktree of the release's tag and run there unchanged:
//
//   SAVESLOT_GONE_ROW_OUT=<dir> pnpm exec vitest run packages/store-pglite/src/gone-row-sample-make.test.ts
//
// It writes `log.ndjson.gz` (the export) and `rows.json` (the rows, and what the release showed) into
// `carried-out/`, the rows written to after the deletion was carried out, and into `pending/`, the
// revoked rows written to while it was pending.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { writeExport } from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { it } from "vitest";
import { PgliteBackend } from "./backend.ts";
import {
  clock,
  KINDS,
  tenantOf,
  writeAccepted,
  writeAcceptedPending,
} from "./testing/gone-row.fixture.ts";

const OUT = process.env["SAVESLOT_GONE_ROW_OUT"];

it.runIf(OUT !== undefined).each([
  { name: "carried-out", make: writeAccepted },
  { name: "pending", make: writeAcceptedPending },
])(
  "writes the sample $name",
  async ({ name, make }) => {
    const out = join(OUT as string, name);
    mkdirSync(out, { recursive: true });
    const root = mkdtempSync(join(tmpdir(), "saveslot-gone-row-make-"));
    const store = await new PgliteBackend().open(
      { kind: "pglite", dir: join(root, "tenant") },
      { create: true },
    );
    try {
      const now = clock("2026-11-10T08:00:00.000Z");
      const t = tenantOf(store, openFileAnchorStore(join(root, "anchor.json")), now);
      await t.setUp();
      const rows = await make(t);
      const shown: Record<string, unknown[]> = {};
      for (const kind of KINDS) shown[kind] = await t.shown(kind);
      const lines: string[] = [];
      await store.read((tx) =>
        writeExport(tx, { includePendingDeletion: true, exportedAt: now() as never }, async (l) => {
          lines.push(l.replace(/\n$/, ""));
        }),
      );
      writeFileSync(join(out, "log.ndjson.gz"), gzipSync(`${lines.join("\n")}\n`, { level: 9 }));
      writeFileSync(join(out, "rows.json"), `${JSON.stringify({ rows, shown }, null, 2)}\n`);
    } finally {
      await store.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
  600_000,
);
