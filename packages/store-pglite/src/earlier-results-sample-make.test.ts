// Makes the samples earlier-results-sample.test.ts reads: a value put back twice and an earlier
// deletion of another source on the row (delete-earlier-results.test.ts), by a release's own
// kernel, exported as it exports.
//
// Skipped unless SAVESLOT_EARLIER_RESULTS_OUT names the output directory. This file and
// testing/carried-value.fixture.ts are copied into a worktree of the release's tag and run there
// unchanged:
//
//   SAVESLOT_EARLIER_RESULTS_OUT=<dir> pnpm exec vitest run packages/store-pglite/src/earlier-results-sample-make.test.ts
//
// For each kind of table it writes `<kind>-pending.ndjson.gz`, the earlier deletion not yet carried
// out, and `<kind>-cancelled.ndjson.gz`, the same cancelled, each with a conflict open on the row;
// and `rows.json`, the row of each and the number of the request the value is from.
//
// `chain-<kind>.ndjson.gz`, on event and timeless tables: "quince", "plum", "quince" again, put back
// twice, then "medlar", put back once. "plum" and the later "quince" are deleted together, then
// "medlar", whose deletion makes the last write-back take the first "quince"; the first of the two
// is cancelled, the second is pending. With the later "quince" deleted alone the history does not
// show what the sample is for. The value is asked for at the first "quince".

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { writeExport } from "@fluxvita/saveslot-kernel";
import { expect, it } from "vitest";
import {
  BACK,
  cancel,
  KINDS,
  now,
  OPEN,
  type Row,
  remove,
  requests,
  restart,
  row,
  store,
  useStores,
} from "./testing/carried-value.fixture.ts";

const OUT = process.env["SAVESLOT_EARLIER_RESULTS_OUT"];
useStores();

it.runIf(OUT !== undefined)(
  "writes the samples",
  async () => {
    const out = OUT as string;
    mkdirSync(out, { recursive: true });
    const rows: Record<string, unknown> = {};
    const save = async (name: string, r: Row, from: number) => {
      const lines: string[] = [];
      await store().read((tx) =>
        writeExport(tx, { includePendingDeletion: true, exportedAt: now() as never }, async (l) => {
          lines.push(l.replace(/\n$/, ""));
        }),
      );
      writeFileSync(
        join(out, `${name}.ndjson.gz`),
        gzipSync(`${lines.join("\n")}\n`, { level: 9 }),
      );
      rows[name] = { on: r.on, from };
    };
    for (const kind of KINDS)
      for (const state of ["pending", "cancelled"]) {
        await restart();
        const r = await row(kind);
        await r.set("quince");
        const from = requests();
        await r.set("medlar");
        const other = requests();
        await BACK.undo(r);
        await BACK.undo(r);
        await OPEN["a conflict"](r);
        const earlier = await remove(other);
        expect((await r.read()).values.word).toBe("quince");
        if (state === "cancelled") await cancel(earlier);
        await save(`${kind}-${state}`, r, from);
      }
    for (const kind of ["none", "event"] as const) {
      await restart();
      const r = await row(kind);
      await r.set("quince");
      const from = requests();
      await r.set("plum");
      const between = requests();
      await r.set("quince");
      const again = requests();
      await BACK.undo(r);
      await BACK.undo(r);
      await r.set("medlar");
      const other = requests();
      await BACK.undo(r);
      const first = await remove(again, between);
      await remove(other);
      await cancel(first);
      await save(`chain-${kind}`, r, from);
    }
    writeFileSync(join(out, "rows.json"), `${JSON.stringify(rows, null, 2)}\n`);
  },
  600_000,
);
