// Makes the samples write-back-sample.test.ts reads: three deletions pending on a row whose value
// was put back (cancel-write-back.test.ts), by a release's own kernel, exported as it exports.
//
// Skipped unless SAVESLOT_WRITE_BACK_OUT names the output directory. This file is copied into a
// worktree of the release's tag and run there with the release's own fixtures:
//
//   SAVESLOT_WRITE_BACK_OUT=<dir> pnpm exec vitest run packages/store-pglite/src/write-back-sample-make.test.ts
//
// For each kind of table it writes `<kind>.ndjson.gz`, and `rows.json`: the row of each, and the
// deletion to cancel.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { writeExport } from "@fluxvita/saveslot-kernel";
import { it } from "vitest";
import {
  BACK,
  KINDS,
  now,
  remove,
  requests,
  restart,
  row,
  store,
  useStores,
} from "./testing/carried-value.fixture.ts";

const OUT = process.env["SAVESLOT_WRITE_BACK_OUT"];
useStores();

it.runIf(OUT !== undefined)(
  "writes the samples",
  async () => {
    const out = OUT as string;
    mkdirSync(out, { recursive: true });
    const rows: Record<string, unknown> = {};
    for (const kind of KINDS) {
      await restart();
      const r = await row(kind);
      await r.set("quince");
      const first = requests();
      await r.set("medlar");
      const between = requests();
      await r.set("quince");
      const undone = requests() + 1;
      await BACK.undo(r);
      await remove(between);
      const cancelled = await remove(undone);
      await remove(first);
      const lines: string[] = [];
      await store().read((tx) =>
        writeExport(tx, { includePendingDeletion: true, exportedAt: now() as never }, async (l) => {
          lines.push(l.replace(/\n$/, ""));
        }),
      );
      writeFileSync(
        join(out, `${kind}.ndjson.gz`),
        gzipSync(`${lines.join("\n")}\n`, { level: 9 }),
      );
      rows[kind] = { on: r.on, cancelled };
    }
    writeFileSync(join(out, "rows.json"), `${JSON.stringify(rows, null, 2)}\n`);
  },
  600_000,
);
