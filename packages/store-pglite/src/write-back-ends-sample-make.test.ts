// Makes the sample write-back-ends-sample.test.ts reads: the histories of
// testing/write-back-ends.fixture.ts written by a release's own kernel and exported as it exports.
//
// Skipped unless SAVESLOT_WRITE_BACK_OUT names the output directory. This file and the fixture are
// copied into a worktree of the release's tag and run there unchanged:
//
//   SAVESLOT_WRITE_BACK_OUT=<dir> pnpm exec vitest run packages/store-pglite/src/write-back-ends-sample-make.test.ts
//
// It writes `log.ndjson.gz` (the export) and `entities.json` (each history's entity).

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { writeExport } from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { it } from "vitest";
import { PgliteBackend } from "./backend.ts";
import { clock, writeHistories } from "./testing/write-back-ends.fixture.ts";

const OUT = process.env["SAVESLOT_WRITE_BACK_OUT"];

it.runIf(OUT !== undefined)(
  "writes the sample",
  async () => {
    const out = OUT as string;
    mkdirSync(out, { recursive: true });
    const root = mkdtempSync(join(tmpdir(), "saveslot-write-back-make-"));
    const store = await new PgliteBackend().open(
      { kind: "pglite", dir: join(root, "tenant") },
      { create: true },
    );
    try {
      const now = clock("2026-11-10T08:00:00.000Z");
      const sent = await writeHistories(store, openFileAnchorStore(join(root, "anchor.json")), now);
      const lines: string[] = [];
      await store.read((tx) =>
        writeExport(tx, { includePendingDeletion: true, exportedAt: now() as never }, async (l) => {
          lines.push(l.replace(/\n$/, ""));
        }),
      );
      writeFileSync(join(out, "log.ndjson.gz"), gzipSync(`${lines.join("\n")}\n`, { level: 9 }));
      writeFileSync(join(out, "entities.json"), `${JSON.stringify(sent, null, 2)}\n`);
    } finally {
      await store.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
  600_000,
);
