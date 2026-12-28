// Makes the samples carried-value-sample.test.ts reads: a value taken back several times
// (testing/carried-value.fixture.ts), by a release's own kernel, exported as it exports.
//
// Skipped unless SAVESLOT_CARRIED_VALUE_OUT names the output directory. This file and the fixture
// are copied into a worktree of the release's tag and run there unchanged:
//
//   SAVESLOT_CARRIED_VALUE_OUT=<dir> pnpm exec vitest run packages/store-pglite/src/carried-value-sample-make.test.ts
//
// For each kind of table it writes `<kind>.ndjson.gz`, the export with nothing deleted, and
// `<kind>-pending.ndjson.gz`, the same with the value's source deleted and not yet carried out; and
// `rows.json`, the row of each and the number of the request the value is from.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { writeExport } from "@fluxvita/saveslot-kernel";
import { expect, it } from "vitest";
import {
  BACK,
  FIRST,
  KINDS,
  now,
  remove,
  restart,
  row,
  store,
  useStores,
} from "./testing/carried-value.fixture.ts";

const OUT = process.env["SAVESLOT_CARRIED_VALUE_OUT"];
useStores();

it.runIf(OUT !== undefined)(
  "writes the samples",
  async () => {
    const out = OUT as string;
    mkdirSync(out, { recursive: true });
    const rows: Record<string, unknown> = {};
    for (const kind of KINDS)
      for (const name of [kind, `${kind}-pending`]) {
        await restart();
        const r = await row(kind);
        const from = await FIRST.written(r);
        // Two undos in a row; the earlier value taken in a conflict, then one undo; one confirmed.
        for (const step of ["undo", "undo", "take previous", "undo", "undo confirmed"] as const)
          await BACK[step](r);
        expect((await r.read()).values.word).toBe("quince");
        if (name !== kind) await remove(from);
        const lines: string[] = [];
        await store().read((tx) =>
          writeExport(
            tx,
            { includePendingDeletion: true, exportedAt: now() as never },
            async (l) => {
              lines.push(l.replace(/\n$/, ""));
            },
          ),
        );
        writeFileSync(
          join(out, `${name}.ndjson.gz`),
          gzipSync(`${lines.join("\n")}\n`, { level: 9 }),
        );
        rows[name] = { on: r.on, from };
      }
    writeFileSync(join(out, "rows.json"), `${JSON.stringify(rows, null, 2)}\n`);
  },
  600_000,
);
