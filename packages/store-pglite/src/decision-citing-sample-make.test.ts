// Makes the sample delete-decision-citing.test.ts reads: decisions citing an older source, written
// by a release's own kernel and exported as the release exports.
//
// Skipped unless SAVESLOT_DECISION_CITING_OUT names the output directory. This file,
// testing/decision-citing.fixture.ts and testing/carried-value.fixture.ts are copied into a worktree
// of the release's tag and run there unchanged:
//
//   SAVESLOT_DECISION_CITING_OUT=<dir> pnpm exec vitest run packages/store-pglite/src/decision-citing-sample-make.test.ts
//
// It writes `decisions.ndjson.gz` and `heads.json`, the head of each decision.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { writeExport } from "@fluxvita/saveslot-kernel";
import { it } from "vitest";
import { now, restart, store, useStores } from "./testing/carried-value.fixture.ts";
import { decisionsCiting } from "./testing/decision-citing.fixture.ts";

const OUT = process.env["SAVESLOT_DECISION_CITING_OUT"];
useStores();

it.skipIf(OUT === undefined)(
  "make the sample",
  async () => {
    const out = OUT as string;
    mkdirSync(out, { recursive: true });
    await restart();
    const heads = await decisionsCiting();
    const lines: string[] = [];
    await store().read((tx) =>
      writeExport(tx, { includePendingDeletion: true, exportedAt: now() as never }, async (l) => {
        lines.push(l.replace(/\n$/, ""));
      }),
    );
    const body = gzipSync(`${lines.join("\n")}\n`, { level: 9 });
    writeFileSync(join(out, "decisions.ndjson.gz"), body);
    writeFileSync(join(out, "heads.json"), `${JSON.stringify(heads, null, 2)}\n`);
  },
  240_000,
);
