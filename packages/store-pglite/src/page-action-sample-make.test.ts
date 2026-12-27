// Makes the sample page-action-sample.test.ts reads: an export holding writes a user made on the
// page of an Artifact (09-event-format «A write made on a page»), which this version reads and does
// not write (./testing/page-action-log.fixture.ts says how they are made).
//
// Skipped unless SAVESLOT_PAGE_ACTION_OUT names the output directory:
//
//   SAVESLOT_PAGE_ACTION_OUT=<dir> pnpm exec vitest run packages/store-pglite/src/page-action-sample-make.test.ts
//
// It writes `page.ndjson.gz` (the export) and `named.json` (the operation and the row of each write,
// by name). The sample is not made again once a release that reads it is out: the releases that
// write these events are held to it. Fictional data.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { importIntoStaging } from "@fluxvita/saveslot-kernel";
import { it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { pageHistory } from "./testing/page-action-log.fixture.ts";
import { openReusable } from "./testing/reusable-store.fixture.ts";

const OUT = process.env["SAVESLOT_PAGE_ACTION_OUT"];

it.runIf(OUT !== undefined)(
  "writes the sample",
  async () => {
    const out = OUT as string;
    const s = await openReusable("saveslot-page-action-make-");
    try {
      const log = await pageHistory(s.store);
      const file = await log.file();
      await s.reset();
      await importIntoStaging({ staging: s.store, body: bodyOf(file) });
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, "page.ndjson.gz"), gzipSync(`${file.join("\n")}\n`, { level: 9 }));
      writeFileSync(join(out, "named.json"), `${JSON.stringify(log.named, null, 2)}\n`);
    } finally {
      await s.close();
    }
  },
  240_000,
);
