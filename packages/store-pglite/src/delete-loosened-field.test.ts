// A field made optional changes whether a row or entity exists, and settles none (05-time «Intervals
// without a value», 07-schema-evolution «Kinds of change and means of migration»: metadata only). What
// settles the row next finds it existing where no cell says so: a switch that rebuilds the table, in
// a replay where the write of that field is already cleared, or live where it was undone; and a
// deletion. Each goes through, replays from empty and imports to the same; a cell that shows up
// anywhere else at a rebuild is refused still. Fictional data.

import { readdirSync, readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { appendImportEvent, importIntoStaging, pending, resolve } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import {
  AMOUNT,
  type Any,
  budget,
  ctx,
  draft,
  drop,
  finish,
  HOW,
  type Kind,
  now,
  type Op,
  rows,
  s,
  same,
  say,
  start,
  startOver,
  T,
  TENANT,
  text,
  USER,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const LOOSE = text("amount");
const [NOTE, MORE] = [text("note"), text("more")];
/** The two changes, in two switches or in one; `more` added rebuilds the table. */
const CHANGES: Record<string, (kind: Kind) => Promise<void>> = {
  "made optional, then a field added": async (kind) => {
    await draft([budget([LOOSE, NOTE], kind)]);
    await draft([budget([LOOSE, NOTE, MORE], kind)]);
  },
  "both in one switch": (kind) => draft([budget([LOOSE, NOTE, MORE], kind)]),
};
/** The rows of the table now. */
const table = async () => {
  const [t] = await rows<{ name: string }>(
    `SELECT table_name AS name FROM information_schema.tables
     WHERE table_schema = current_schema() AND table_name ~ '^t_t1_v[0-9]+$'
     ORDER BY length(table_name) DESC, table_name DESC LIMIT 1`,
  );
  return (await rows<{ r: Any }>(`SELECT to_jsonb(x) - 'last_ver' AS r FROM "${t?.name}" x`))
    .map((x) => (typeof x.r === "string" ? x.r : JSON.stringify(x.r)))
    .sort();
};
/** A state entity: amounts from 2026-03-25 and 2026-12-28, a note over the later one's beginning. */
const entityOf = async () => {
  await draft([budget([AMOUNT, NOTE])]);
  await start("said one", "2026-12-28", { amount: "a1" });
  await say("said two", { valid_from: "2026-03-25", set: { amount: "secret2" } });
  await say("said three", {
    valid_from: "2026-09-03",
    valid_to: "2027-02-11",
    set: { note: "n3" },
  });
};
/** A row of an event or timeless table: its amount from one request, its note from another. */
const rowOf = async (kind: Kind) => {
  await draft([budget([AMOUNT, NOTE], kind)]);
  const day = kind === "event" ? { on: "2026-05-05" } : {};
  const one = await w(
    "said two",
    [{ table: "budget", intent: "insert", set: { amount: "secret2" } }].map((op) =>
      kind === "event" ? { ...op, set: { ...op.set, ...day } } : op,
    ),
  );
  const { target, ver } = one.ops[0];
  // The day of an event comes from this one too, so that only the amount goes with the first.
  await w("said three", [
    {
      table: "budget",
      ...target,
      ver,
      intent: "update",
      set: { note: "n3", ...day },
      ...(kind === "event" ? { evidence_by_field: { on: [0], note: [0] } } : {}),
    },
  ]);
};
/** The request that said `words` undone, and confirmed where that waits. */
const undo = async (words: string) => {
  const [x] = await rows<{ seq: unknown }>(
    "SELECT e.op AS seq FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE c.path = 'text' AND c.body LIKE $1",
    [`%${words}%`],
  );
  await say("said undo", { intent: undefined, ver: undefined, revert: { undo: Number(x?.seq) } });
  for (const { id } of await rows("SELECT id FROM pending_items WHERE state = 'open'")) {
    const i: Any = await pending(s.store, ctx(), { id } as never);
    await resolve(s.store, ctx(), { id, item_ver: i.item_ver, decision: "confirm" } as never);
  }
};

const undoAmount = () => undo("said two");

// What the change of definition alone gives an entity is no result of a deletion (05-time «Intervals
// without a value»), on a table a switch rebuilt before as on one that never was.
it(
  "a deletion after one that took the field lists the same, the table rebuilt before or not",
  async () => {
    const listed = async (rebuilt: boolean) => {
      await draft([budget([AMOUNT, NOTE, MORE, text("unused")])]);
      await start("said one", "2026-12-28", { amount: "a1" });
      await say("said two", { valid_from: "2026-03-25", set: { amount: "secret2" } });
      await say("said three", { valid_from: "2026-09-03", set: { note: "n3" } });
      if (rebuilt) await draft([{ ...budget([AMOUNT, NOTE, MORE]), drop_fields: ["unused"] }]);
      await say("said four", { valid_from: "2027-02-11", set: { more: "m4" } });
      await drop("said two");
      await draft([budget([LOOSE, NOTE, MORE, ...(rebuilt ? [] : [text("unused")])])]);
      await drop("said four");
      await same();
      const blocks = await rows<{ path: string; body: string }>(
        `SELECT c.path, c.body FROM log_content c
         WHERE c.seq = (SELECT max(seq) FROM log_events WHERE type = 'deletion.confirmed')
           AND c.path LIKE 'results/%' ORDER BY c.path`,
      );
      return blocks.map((b) => {
        const { valid, value, outcome, gaps } = JSON.parse(b.body) ?? {};
        return { path: b.path, valid, value, outcome, gaps };
      });
    };
    const plain = await listed(false);
    await startOver();
    // The note is not what it took, and is not in it.
    expect(new Set(plain.flatMap((x) => /\/fields\/([^/]+)\//.exec(x.path)?.[1] ?? []))).toEqual(
      new Set(["f3"]),
    );
    expect(await listed(true)).toEqual(plain);
  },
  T,
);

describe.each(Object.keys(CHANGES))("%s", (name) => {
  const change = CHANGES[name] as (kind: Kind) => Promise<void>;
  it.each(HOW)(
    "a deletion of the write that gave it, %s: replays and imports the same",
    async (how) => {
      await entityOf();
      await change("state");
      const before = await table();
      const d = await drop("said two");
      // The entity has a value from the note on, though nothing gives it an amount there.
      expect((await table()).filter((x) => x.includes("2026-09-03"))).toHaveLength(1);
      await finish(how, d.id, ["secret2", "2026-03-25"]);
      if (how === "cancelled") expect(await table()).toEqual(before);
    },
    T,
  );

  it.each(["none", "event"] as const)(
    "a row of kind %s whose amount goes with a deletion: replays and imports the same",
    async (kind) => {
      await rowOf(kind);
      await change(kind);
      const before = await table();
      const cancelled = await drop("said two");
      await finish("cancelled", cancelled.id);
      expect(await table()).toEqual(before);
      const d = await drop("said two");
      expect((await table()).join()).toContain("n3");
      await finish("executed", d.id, ["secret2"]);
    },
    T,
  );

  it(
    "the write that gave it undone before: the switch goes through",
    async () => {
      await entityOf();
      await undoAmount();
      await change("state");
      expect((await rows("SELECT state FROM schema_versions ORDER BY sv")).at(-1)?.state).toBe(
        "current",
      );
      expect((await table()).filter((x) => x.includes("2026-09-03"))).toHaveLength(1);
      await same();
    },
    T,
  );
});

// The cells that say why the entity has no value lie on the fields that decide it: every field, once
// none is required. The undo of a note has one only by the new definition.
describe.each(["all", "a part"] as const)(
  "a note undone, then made optional and rebuilt",
  (which) => {
    it.each(HOW)(
      `the writes that gave the field on ${which} of the days deleted, %s: replays and imports the same`,
      async (how) => {
        await draft([budget([AMOUNT, NOTE])]);
        if (which === "a part") await start("said one", "2026-12-28", { amount: "a1" });
        const two = { amount: "secret2" };
        if (which === "a part") await say("said two", { valid_from: "2026-03-25", set: two });
        else await start("said two", "2026-03-25", two);
        await say("said three", {
          valid_from: "2026-05-03",
          valid_to: "2026-08-11",
          set: { note: "n3" },
        });
        await undo("said three");
        await draft([budget([LOOSE, NOTE])]);
        await draft([budget([LOOSE, NOTE, MORE])]);
        const before = await table();
        const d = await drop("said two");
        await finish(how, d.id, ["secret2", "2026-03-25"]);
        if (how === "cancelled") expect(await table()).toEqual(before);
      },
      T,
    );
  },
);

// On a state table: delete-filled-histories.prop.test.ts, the histories of seed 59.
describe.each(["event", "none"] as const)(
  "rebuilt, then a constant filled in, on a table of kind %s",
  (kind) => {
    it.each(HOW)(
      "the only write that gave the field deleted, %s: replays and imports the same",
      async (how) => {
        await rowOf(kind);
        await draft([budget([LOOSE, NOTE], kind)]);
        await draft([budget([LOOSE, NOTE, MORE], kind)]);
        await draft([
          budget([LOOSE, NOTE, { ...MORE, required: true, backfill: { const: "unset" } }], kind),
        ]);
        const before = await table();
        expect(before.join()).toContain("unset");
        const d = await drop("said two");
        expect((await table()).join()).toContain("n3");
        await finish(how, d.id, ["secret2"]);
        if (how === "cancelled") expect(await table()).toEqual(before);
      },
      T,
    );
  },
);

it.each(HOW)(
  "undone, then made optional only: a deletion goes through, %s",
  async (how) => {
    await entityOf();
    await undoAmount();
    await draft([budget([LOOSE, NOTE])]);
    const d = await drop("said two");
    await finish(how, d.id, ["secret2"]);
  },
  T,
);

it.each(HOW)(
  "an undo that waits for a person, the field made optional since: another request deleted, %s, does not put it in effect",
  async (how) => {
    await draft([budget([AMOUNT, NOTE])]);
    await start("said one", "2026-12-28", { amount: "a1" });
    await say("said two", { valid_from: "2026-03-25", set: { amount: "a2" } });
    await say("said three", { valid_from: "2026-03-25", set: { note: "n3" } });
    await say("said four", { valid_from: "2027-05-05", set: { note: "secret4" } });
    const [x] = await rows<{ seq: unknown }>(
      "SELECT e.op AS seq FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE c.path = 'text' AND c.body LIKE '%said two%'",
    );
    // It would leave the entity without a value, the amount being required: it waits.
    await say("said undo", { intent: undefined, ver: undefined, revert: { undo: Number(x?.seq) } });
    const open = () => rows("SELECT id, type FROM pending_items WHERE state = 'open'");
    const waiting = await open();
    expect(waiting).toMatchObject([{ type: "awaiting_confirmation" }]);
    // By this definition the note gives the entity a value there, and the undo is of no high impact.
    await draft([budget([LOOSE, NOTE])]);
    const before = await table();
    const shown = async () => (await table()).filter((r) => r.includes('"a2"')).length;
    expect(await shown()).toBe(1);
    const d = await drop("said four");
    expect([await shown(), await open()]).toEqual([1, waiting]);
    await finish(how, d.id, ["secret4", "2027-05-05"]);
    expect([await shown(), await open()]).toEqual([1, waiting]);
    if (how === "cancelled") expect(await table()).toEqual(before);
  },
  T,
);

describe("a cell that shows up at a rebuild with no change of definition behind it", () => {
  /** The note's open cells taken out by hand, then a switch that rebuilds. */
  const damaged = async (fields: readonly Op[], undone: boolean) => {
    await entityOf();
    if (undone) await undoAmount();
    const [t] = await rows(
      "SELECT table_name AS name FROM information_schema.tables WHERE table_name = 't_t1_v1__ver'",
    );
    expect(t?.name).toBe("t_t1_v1__ver");
    const gone = await s.store.write((tx) =>
      tx.query(
        "DELETE FROM t_t1_v1__ver WHERE rec_to IS NULL AND field_id = 'f2' AND src_event IS NOT NULL RETURNING 1",
      ),
    );
    expect(gone.rows.length).toBeGreaterThan(0);
    await draft([budget(fields)]).catch(() => {});
    return (await rows("SELECT type FROM log_events ORDER BY seq")).at(-1)?.type;
  };
  it(
    "is refused where every definition asked for the same fields",
    async () => {
      expect(await damaged([AMOUNT, NOTE, MORE], false)).toBe("schema.migration_failed");
    },
    T,
  );
  it(
    "is refused where the entity had a value by the definition before, too",
    async () => {
      // From 2026-12-28 on there is an amount: the field made optional gives the entity nothing there.
      expect(await damaged([LOOSE, NOTE, MORE], true)).toBe("schema.migration_failed");
    },
    T,
  );
});

// Logs a release wrote, deletions carried out or pending in them (loosened-field-sample-make.test.ts
// made packages/test-backend/fixtures/loosened-field/): the release that wrote them cannot import
// them. Their events are right, and they load as they are.
describe("a log of a release", () => {
  const DIR = new URL("../../test-backend/fixtures/loosened-field/", import.meta.url);
  const samples = readdirSync(DIR).flatMap((f) =>
    Object.entries(
      JSON.parse(gunzipSync(readFileSync(new URL(f, DIR))).toString("utf8")) as Record<
        string,
        { log: string[]; now: string[] }
      >,
    ).map(([name, x]) => [f.replace(".json.gz", ""), name, x] as const),
  );
  it.each(samples)(
    "%s: %s: imports to what the release read",
    async (_, __, x) => {
      // Into an empty store: the one of the other cases has a tenant.
      await s.reset();
      await importIntoStaging({ staging: s.store, body: bodyOf(x.log) });
      const got = (await table())
        .map((r) => {
          const { row_id: _r, entity_id: _e, ...values } = JSON.parse(r);
          return JSON.stringify(values);
        })
        .sort();
      expect(got).toEqual(x.now);
      expect(got.join()).toContain("n3");
    },
    T,
  );
});

// A release up to 0.7.0-rc.0 put such an undo in effect at the confirmation (the same maker, `undo-in-effect/`).
// It stays as recorded; the cancellation of that deletion gives the value back and has the undo wait again.
describe("a log of a release whose deletion of another request put a waiting undo in effect", () => {
  const FILE = new URL(
    "../../test-backend/fixtures/undo-in-effect/0.7.0-rc.0.json.gz",
    import.meta.url,
  );
  const samples = JSON.parse(gunzipSync(readFileSync(FILE)).toString("utf8")) as Record<
    "state, carried out" | "state, pending",
    { log: string[]; now: string[] }
  >;
  const values = async () =>
    (await table())
      .map((r) => {
        const { row_id: _r, entity_id: _e, ...v } = JSON.parse(r);
        return JSON.stringify(v);
      })
      .sort();
  const items = () => rows("SELECT type, state FROM pending_items");
  const load = async (x: { log: string[] }) => {
    await s.reset();
    const { manifest } = await importIntoStaging({ staging: s.store, body: bodyOf(x.log) });
    await appendImportEvent(s.store, { user: USER, tenant: TENANT, manifest, now: now() } as never);
  };
  const inEffect = [{ type: "awaiting_confirmation", state: "superseded" }];

  it(
    "carried out: imports to what the release read",
    async () => {
      const x = samples["state, carried out"];
      await load(x);
      expect(await values()).toEqual(x.now);
      expect(x.now.join()).not.toContain("a2");
      expect(await items()).toEqual(inEffect);
      await same();
    },
    T,
  );
  it.each(HOW)(
    "pending: imports to what the release read, then %s",
    async (how) => {
      const x = samples["state, pending"];
      await load(x);
      expect(await values()).toEqual(x.now);
      expect(x.now.join()).not.toContain("a2");
      expect(await items()).toEqual(inEffect);
      const [d] = await rows("SELECT id FROM deletions");
      await finish(how, d.id, ["secret4", "2027-05-05"]);
      if (how === "executed") {
        expect(await values()).toEqual(x.now);
        expect(await items()).toEqual(inEffect);
      } else {
        expect((await values()).filter((r) => r.includes('"a2"'))).toHaveLength(1);
        expect(await items()).toEqual([{ type: "awaiting_confirmation", state: "open" }]);
      }
    },
    T,
  );
});
