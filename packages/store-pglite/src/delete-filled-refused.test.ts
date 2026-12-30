// A row a schema switch filled a constant `backfill` into (07-scope-v1 «7. Deletion», `schema_const`):
// this version neither previews nor confirms a deletion that touches it, and cancels none, and
// nothing changes. One an earlier release confirmed before the switch is carried out when it is due.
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
  AMOUNT,
  type Any,
  anchor,
  budget,
  clockFrom,
  confirm,
  ctx,
  draft,
  FILLED,
  holding,
  type Kind,
  now,
  preview,
  rows,
  s,
  same,
  shown,
  T,
  TENANT,
  text,
  USER,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants(false);

const KINDS = ["state", "event", "none"] as const;
const refused = (row: string) => ({
  detail: { reason: "not_implemented", kind: "schema_const", row },
});
const values = (kind: Kind, set: Any) => ({
  ...(kind === "state" ? { valid_from: "2026-01-03" } : {}),
  set: { ...set, ...(kind === "event" ? { on: "2026-01-03" } : {}) },
});
/** Every table of the store, each row as text. */
const everything = async () => {
  const out: Record<string, unknown[]> = {};
  for (const { t } of await rows(
    "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY 1",
  ))
    out[t] = (await rows(`SELECT x::text AS r FROM "${t}" x ORDER BY 1`)).map((x) => x.r);
  return out;
};
const cancel = (id: string) =>
  cancelDeletion(s.store, anchor, ctx() as never, { id, request: { content: "cancel" } } as never);

describe.each(KINDS)("a table of kind %s", (kind) => {
  /** Two rows filled by one switch, the first corrected after it, and one added after it. */
  const made = async () => {
    await draft([budget([AMOUNT, text("owner")], kind)]);
    const add = async (words: string, amount: string, more: Any = {}) => {
      const r = await w(words, [
        { table: "budget", intent: "insert", ...values(kind, { amount, ...more }) },
      ]);
      return r.ops[0];
    };
    const one = await add("said one", "a1");
    await add("said two", "b1");
    const old = await preview("said one");
    await draft([budget([AMOUNT, FILLED], kind)]);
    return { old, one, id: one.target.row ?? one.target.entity, add };
  };
  const correct = async (one: Any, set: Any) =>
    w("said over", [
      {
        table: "budget",
        ...one.target,
        ver: one.ver,
        intent: "correct",
        ...values(kind, set),
        ...(kind === "event"
          ? {
              evidence_by_field: {
                on: [0],
                ...Object.fromEntries(Object.keys(set).map((k) => [k, [0]])),
              },
            }
          : {}),
      },
    ]);

  it(
    "neither previewed nor confirmed, nothing changed; a row added since is deleted",
    async () => {
      const { id, add, old } = await made();
      const before = await everything();
      await expect(preview("said one")).rejects.toMatchObject(refused(id));
      expect(await everything()).toEqual(before);
      // Previewed before the switch and confirmed after it: as any preview the state has gone past.
      await expect(confirm(old)).rejects.toMatchObject({
        code: "preview_outdated",
        detail: { preview_refused: { reason: "not_implemented", kind: "schema_const", row: id } },
      });
      expect(await everything()).toEqual(before);
      await same();
      await add("said three", "c1", { owner: "o3" });
      await confirm(await preview("said three"), "dc_3");
      await same();
    },
    T,
  );

  it.each(["before the switch", "over the constant"])(
    "the constant covered since: what was said %s is refused all the same",
    async (which) => {
      const { one, id } = await made();
      await correct(one, { owner: "o1" });
      const before = await everything();
      const words = which === "over the constant" ? "said over" : "said one";
      await expect(preview(words)).rejects.toMatchObject(refused(id));
      expect(await everything()).toEqual(before);
    },
    T,
  );

  it(
    "the field filled removed, and the table then dropped: refused all the same",
    async () => {
      const { id } = await made();
      await draft([{ ...budget([AMOUNT], kind), drop_fields: ["owner"] }]);
      await expect(preview("said one")).rejects.toMatchObject(refused(id));
      await draft([{ ...budget([AMOUNT], "none"), name: "other" }], ["budget"]);
      await expect(preview("said one")).rejects.toMatchObject(refused(id));
    },
    T,
  );
});

const SAMPLE = JSON.parse(
  gunzipSync(
    readFileSync(
      new URL("../../test-backend/fixtures/filled-under-deletion/0.6.0.json.gz", import.meta.url),
    ),
  ).toString("utf8"),
) as Record<Kind, { deletion: string; log: string[] }>;

it.each(KINDS)(
  "kind %s: confirmed by 0.6.0 before the switch that filled its row: not cancelled, and carried out when due",
  async (kind) => {
    const { deletion, log } = SAMPLE[kind];
    clockFrom("2026-11-10T12:00:00.000Z"); // it is due a day after its confirmation
    await s.reset();
    const { manifest } = await importIntoStaging({ staging: s.store, body: bodyOf(log) });
    await appendImportEvent(s.store, { user: USER, tenant: TENANT, manifest, now: now() } as never);
    await same();
    const before = await everything();
    const live = await shown();
    await expect(cancel(deletion)).rejects.toMatchObject({
      detail: { reason: "not_implemented", kind: "schema_const" },
    });
    expect(await everything()).toEqual(before);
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
