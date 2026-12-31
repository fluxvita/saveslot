// A constant a schema switch filled keeps no row by itself (03-deletion «Existence of a row or
// entity»): the only write of a row deleted, the row goes, also where the table has no required
// field but those filled. On an event table the day is required, and on a state table the constant's
// stretch goes with the days it rests on. Fictional data.

import { pending, policySet, query, resolve } from "@fluxvita/saveslot-kernel";
import { describe, expect, it } from "vitest";
import {
  A,
  AMOUNT,
  type Any,
  budget,
  confirm,
  ctx,
  draft,
  finish,
  HOW,
  type Kind,
  type Op,
  preview,
  rows,
  s,
  same,
  T,
  text,
  useFilledConstants,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const [amount, note, added] = [text("amount"), text("note"), text("more")];
const owner = text("owner", { required: true });
const filled = { ...owner, backfill: { const: "unset" } };
/** The definitions one after another: none required but the filled one, from the start or since. */
const DEFINITIONS: Record<string, readonly (readonly Op[])[]> = {
  "none required": [
    [amount, note],
    [amount, note, filled],
  ],
  "made optional, then filled": [
    [AMOUNT, note],
    [amount, note],
    [amount, note, filled],
  ],
  "filled, then made optional": [
    [AMOUNT, note],
    [AMOUNT, note, filled],
    [amount, note, owner],
  ],
};

describe.each(["none", "event", "state"] as const)("a table of kind %s", (kind) => {
  // Each request its own day: a day given again unchanged is no contribution.
  const on = (day: string): Op => (kind === "event" ? { on: day } : {});
  const from: Op = kind === "state" ? { valid_from: "2026-05-05" } : {};
  const say = async (words: string, target: Op, set: Op, day: string) =>
    (
      await w(words, [
        { table: "budget", intent: "update", ...target, ...from, set: { ...set, ...on(day) } },
      ])
    ).ops[0];
  const read = async () =>
    ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows as Any[];
  const now = async () => (await read()).map((r) => r.values);

  describe.each(Object.keys(DEFINITIONS))("%s", (which) => {
    const [first, ...since] = DEFINITIONS[which] as (typeof DEFINITIONS)[string];
    const begun = async () => {
      await draft([budget(first as Op[], kind as Kind)]);
      const r = await say("said one", { intent: "insert" }, { amount: "secret1" }, "2026-05-05");
      for (const fields of since) await draft([budget(fields, kind as Kind)]);
      expect(await now()).toMatchObject([{ amount: "secret1", owner: "unset" }]);
      return r;
    };

    it.each(HOW)(
      "its only write deleted, the row goes: %s",
      async (how) => {
        const r = await begun();
        const before = await now();
        const p = await preview("said one");
        expect(p.preview.rows).toMatchObject([{ result: "deleted" }]);
        const d = await confirm(p, "dc_1");
        expect(await now()).toEqual([]);
        // While the deletion is pending, a write to the row is refused, naming the deletion.
        await expect(
          say("said meanwhile", { ...r.target, ver: r.ver }, { note: "n1" }, "2026-05-07"),
        ).rejects.toMatchObject({ code: "not_found", detail: { deletions: [d.deletion.id] } });
        await finish(how, d.deletion.id, ["secret1"]);
        expect(await now()).toEqual(how === "cancelled" ? before : []);
        // The table goes on: a field added, and a write to the row where it is back.
        await draft([budget([amount, note, owner, added], kind as Kind)]);
        const [last] = await rows("SELECT type FROM log_events ORDER BY seq DESC LIMIT 1");
        expect(last.type).toBe("schema.switched");
        const ver = (await read())[0]?.ver ?? r.ver;
        const again = say("said again", { ...r.target, ver }, { note: "n2" }, "2026-05-06");
        if (how === "executed") await expect(again).rejects.toMatchObject({ code: "not_found" });
        else {
          await again;
          expect(await now()).toMatchObject([{ amount: "secret1", owner: "unset", note: "n2" }]);
        }
        await same();
      },
      T,
    );

    it.each(HOW)(
      "another write kept, the row stays with it: %s",
      async (how) => {
        const r = await begun();
        await say("said two", { ...r.target, ver: r.ver }, { note: "n2" }, "2026-05-06");
        const before = await now();
        const d = await confirm(await preview("said one"), "dc_1");
        // On a state table the constant's stretch rests on the day the deleted request stated.
        const owner = kind === "state" ? null : "unset";
        expect(await now()).toMatchObject([{ amount: null, owner, note: "n2" }]);
        await finish(how, d.deletion.id, ["secret1"]);
        if (how === "cancelled") expect(await now()).toEqual(before);
        else expect(await now()).toMatchObject([{ amount: null, owner, note: "n2" }]);
      },
      T,
    );
  });
});

it.each(HOW)(
  "a field another write only cleared keeps no row beside the constant: %s",
  async (how) => {
    await draft([budget([amount, note], "none")]);
    const write = async (words: string, target: Op, set: Op) =>
      (await w(words, [{ table: "budget", intent: "update", ...target, set }])).ops[0];
    const r = await write("said one", { intent: "insert" }, { amount: "secret1", note: "n1" });
    await draft([budget([amount, note, filled], "none")]);
    await write("said two", { ...r.target, ver: r.ver }, { note: null });
    const read = async () =>
      ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows.map(
        (x: Any) => x.values,
      );
    const before = await read();
    expect(before).toEqual([{ amount: "secret1", note: null, owner: "unset" }]);
    const p = await preview("said one");
    expect(p.preview.rows).toMatchObject([{ result: "deleted" }]);
    const d = await confirm(p, "dc_1");
    expect(await read()).toEqual([]);
    await finish(how, d.deletion.id, ["secret1"]);
    expect(await read()).toEqual(how === "cancelled" ? before : []);
    if (how === "executed")
      await expect(
        write("said three", { ...r.target, ver: r.ver }, { note: "n3" }),
      ).rejects.toMatchObject({ code: "not_found" });
  },
  T,
);

describe.each(["none", "event"] as const)("no deletion anywhere, a table of kind %s", (kind) => {
  const on: Op = kind === "event" ? { on: "2026-05-05" } : {};
  const read = async () =>
    ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows as Any[];
  const values = async () => (await read()).map((x) => x.values);
  const write = async (words: string, target: Op, set: Op) =>
    await w(words, [{ table: "budget", intent: "update", ...target, set }]);

  // What the row was written with is there still, though a later write cleared it.
  it(
    "a row whose only value a write cleared stays, is written, and the clearing is undone",
    async () => {
      await draft([budget([amount, note], kind)]);
      const { target } = (
        await write("said one", { intent: "insert" }, { amount: "first1", ...on })
      ).ops[0];
      await draft([budget([amount, note, filled], kind)]);
      const ver = async () => (await read())[0].ver;
      const cleared = await write("said two", { ...target, ver: await ver() }, { amount: null });
      const only = [{ amount: null, note: null, owner: "unset", ...on }];
      expect(await values()).toEqual(only);
      await same();
      await draft([budget([amount, note, owner, added], kind)]);
      expect(await values()).toMatchObject(only);
      await w("undo that", [{ table: "budget", ...target, revert: { undo: cleared.seq } }]);
      expect(await values()).toMatchObject([{ amount: "first1", owner: "unset" }]);
      await write("said three", { ...target, ver: await ver() }, { amount: null });
      await write("said four", { ...target, ver: await ver() }, { note: "n4" });
      expect(await values()).toMatchObject([{ amount: null, note: "n4", owner: "unset" }]);
      await same();
    },
    T,
  );

  it(
    "a row whose only field written was removed stays, and is written",
    async () => {
      await draft([budget([amount, note], kind)]);
      const { target } = (
        await write("said one", { intent: "insert" }, { amount: "first1", ...on })
      ).ops[0];
      await draft([{ ...budget([note, filled], kind), drop_fields: ["amount"] }]);
      expect(await values()).toEqual([{ note: null, owner: "unset", ...on }]);
      await same();
      await write("said two", { ...target, ver: (await read())[0].ver }, { note: "n2" });
      expect(await values()).toEqual([{ note: "n2", owner: "unset", ...on }]);
      await same();
    },
    T,
  );
});

// What gives the constant back says nothing new: it is still no value anybody gave. On a state table
// the constant's stretch, and so what was written back of it, goes with the days it rests on.
describe.each(["none", "event", "state"] as const)("a constant written back, kind %s", (kind) => {
  const on = (day: string): Op => (kind === "event" ? { on: day } : {});
  const from: Op = kind === "state" ? { valid_from: "2026-05-05" } : {};
  const read = async () =>
    ((await query(s.store, ctx(), { table: "budget" } as never)) as Any).rows as Any[];
  const values = async () => (await read()).map((r) => r.values);
  let target: Op = {};
  const say = async (words: string, set: Op, ver?: string) =>
    w(words, [
      {
        table: "budget",
        intent: "update",
        ...target,
        ver: ver ?? (await read())[0].ver,
        ...from,
        set,
      },
    ]);
  const undo = async (r: Any, actor?: string) =>
    w(
      "undo that",
      [{ table: "budget", ...target, ver: r.ops[0].ver, revert: { undo: r.seq } }],
      actor,
    );
  const decide = async (decision: string) => {
    const [o] = await rows("SELECT id FROM pending_items WHERE state = 'open'");
    const i: Any = await pending(s.store, ctx(), { id: o.id } as never);
    await resolve(s.store, ctx(), {
      id: o.id,
      item_ver: i.item_ver,
      decision,
      ...(decision === "take_candidate" ? { candidate: 0 } : {}),
    } as never);
  };
  /** `owner` written after the row was read, then `second` written on what was read. */
  const conflict = async (first: string | null, second: string) => {
    const seen = (await read())[0].ver;
    await say("said first", { owner: first });
    await say("said second", { owner: second }, seen);
  };

  const BACK: Record<string, () => Promise<void>> = {
    "by an undo": async () => {
      await undo(await say("said cleared", { owner: null }));
    },
    "by an undo, cleared again and written back again": async () => {
      await undo(await say("said cleared", { owner: null }));
      await undo(await say("said cleared again", { owner: null }));
    },
    // The undo is judged again when it is confirmed: what it writes back is recorded as the constant.
    "by an undo that awaited a confirmation": async () => {
      await policySet(s.store, ctx(), { slot: "home", undo_revoke_others: "user_confirms" });
      await undo(await say("said cleared", { owner: null }), A);
      await decide("confirm");
    },
    "by going back to the previous value": async () => {
      await conflict(null, "emil");
      await decide("take_previous");
    },
  };
  const begun = async () => {
    await draft([budget([amount, note], kind as Kind)]);
    const r = await w("said one", [
      {
        table: "budget",
        intent: "insert",
        ...from,
        set: { amount: "secret1", ...on("2026-05-05") },
      },
    ]);
    target = r.ops[0].target;
    await draft([budget([amount, note, filled], kind as Kind)]);
    await draft([budget([amount, note, text("owner")], kind as Kind)]);
  };

  describe.each(Object.keys(BACK))("%s", (how) => {
    it.each(HOW)(
      "the only write that gave the row a value deleted, the row goes: %s",
      async (end) => {
        await begun();
        await BACK[how]?.();
        const before = await values();
        expect(before).toMatchObject([{ amount: "secret1", owner: "unset" }]);
        const p = await preview("said one");
        expect(p.preview.rows).toMatchObject([{ result: "deleted" }]);
        const d = await confirm(p, "dc_1");
        expect(await values()).toEqual([]);
        await finish(end, d.deletion.id, ["secret1"]);
        expect(await values()).toEqual(end === "cancelled" ? before : []);
      },
      T,
    );
  });

  // Which of them the log says gave the value, not what is read of it (09-event-format §5.7).
  it(
    "each write-back is recorded as the constant's, also one of what was written back",
    async () => {
      await begun();
      await BACK["by an undo, cleared again and written back again"]?.();
      const given = await rows(
        `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE e.type = 'write.base' AND c.path LIKE 'sources/%'
         AND (c.body LIKE '%schema_const%' OR c.body LIKE '%carried%') ORDER BY c.seq`,
      );
      const one = { kind: "schema_const", sv: 2, field: expect.stringMatching(/^f\d+$/) };
      expect(given.map((x) => JSON.parse(x.body))).toEqual([[one], [one]]);
      await same();
    },
    T,
  );

  it.each(HOW)(
    "a deletion that does not concern the constant leaves its write-back as recorded: %s",
    async (end) => {
      await begun();
      await BACK["by an undo"]?.();
      await say("said a note", { note: "secret2" });
      const before = await values();
      const d = await confirm(await preview("said a note"), "dc_1");
      const [e] = await rows(
        "SELECT max(seq) AS seq FROM log_events WHERE type = 'deletion.confirmed'",
      );
      const blocks = await rows(
        `SELECT path, body FROM log_content WHERE seq = ${Number(e.seq)}
         AND (path LIKE 'results/%' OR path LIKE 'restated/%') ORDER BY path`,
      );
      expect(blocks.filter((x) => x.path.startsWith("restated/"))).toEqual([]);
      // The note, the second field but for an event table's day.
      const listed = blocks.flatMap((x) => /\/fields\/(f\d+)\//.exec(x.path)?.[1] ?? []);
      expect(listed).toEqual([kind === "event" ? "f3" : "f2"]);
      await finish(end, d.deletion.id, ["secret2"]);
      expect(await values()).toEqual(
        end === "cancelled" ? before : before.map((x) => ({ ...x, note: null })),
      );
      await same();
    },
    T,
  );

  // The same value, said by somebody. (On an event table the row goes with its day.)
  it.runIf(kind === "none").each(["written over another", "taken from a conflict"] as const)(
    "the constant's value %s: the row stays with it",
    async (said) => {
      await begun();
      const all = ["said one"];
      if (said === "written over another") {
        await say("said cleared", { owner: null });
        await say("said the same", { owner: "unset" });
      } else {
        await say("said cleared", { owner: null });
        await conflict("emil", "unset");
        await decide("take_candidate");
        // Of what gave a value, only the write taken is left.
        all.push("said first");
      }
      expect(await values()).toMatchObject([{ amount: "secret1", owner: "unset" }]);
      const p = await preview(...all);
      expect(p.preview.rows).toMatchObject([{ result: "kept_fields_cleared" }]);
      const d = await confirm(p, "dc_1");
      await finish("executed", d.deletion.id, ["secret1"]);
      expect(await values()).toMatchObject([{ amount: null, owner: "unset" }]);
    },
    T,
  );
});
