// A deletion that release 0.6.0 confirmed, still pending when a schema switch filled a constant
// `backfill` into the row it touches (07-scope-v1 «7. Deletion»): it is cancelled, or carried out.
// packages/test-backend/fixtures/filled-under-deletion/0.6.0.json.gz: for each kind of table, a log
// that release exported, its pending deletion with it: a row said twice, the second deleted by its
// source, then `owner` made required with a constant. Later releases refuse such a switch
// (`pending_deletion_target`). Fictional data.

import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  appendImportEvent,
  cancelDeletion,
  executeDeletion,
  importIntoStaging,
} from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import {
  anchor,
  clockFrom,
  ctx,
  holding,
  type Kind,
  now,
  rows,
  s,
  same,
  shown,
  T,
  TENANT,
  USER,
  useFilledConstants,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const SAMPLE = JSON.parse(
  gunzipSync(
    readFileSync(
      new URL("../../test-backend/fixtures/filled-under-deletion/0.6.0.json.gz", import.meta.url),
    ),
  ).toString("utf8"),
) as Record<Kind, { deletion: string; log: string[] }>;

describe.each(["state", "event", "none"] as const)("a table of kind %s", (kind) => {
  const loaded = async () => {
    const { deletion, log } = SAMPLE[kind];
    clockFrom("2026-11-10T12:00:00.000Z"); // it is due a day after its confirmation
    await s.reset();
    const { manifest } = await importIntoStaging({ staging: s.store, body: bodyOf(log) });
    await appendImportEvent(s.store, { user: USER, tenant: TENANT, manifest, now: now() } as never);
    await same();
    return { deletion, live: await shown() };
  };
  it(
    "is cancelled: what was said comes back, the constant stays",
    async () => {
      const { deletion, live } = await loaded();
      await cancelDeletion(
        s.store,
        anchor,
        ctx() as never,
        {
          id: deletion,
          request: { content: "cancel" },
        } as never,
      );
      expect(await rows("SELECT state FROM deletions")).toEqual([{ state: "cancelled" }]);
      expect(live).toEqual([kind === "state" ? "2026-01-03.. a1 unset" : "a1 unset"]);
      expect(await shown()).toEqual(
        kind === "state"
          ? ["2026-01-03..2026-03-04 a1 unset", "2026-03-04.. a2 unset"]
          : ["a2 unset"],
      );
      await same();
    },
    T,
  );
  it(
    "is carried out when due",
    async () => {
      const { deletion, live } = await loaded();
      await executeDeletion(s.store, anchor, {
        tenant: TENANT,
        id: deletion,
        now: "2026-11-12T00:00:00.000Z",
      } as never);
      expect(await rows("SELECT state FROM deletions")).toEqual([{ state: "executed" }]);
      expect(await holding(["secretword"])).toEqual([]);
      expect(await shown()).toEqual(live);
      await same();
    },
    T,
  );
});
