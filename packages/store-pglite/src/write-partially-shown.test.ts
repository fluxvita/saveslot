// A write that replaces a text value the caller was shown only in part (04-contract «Replacing a
// text value the caller was shown only in part»): a surface that shows long text values cut passes
// its limit in the call context; a write giving a `text` field a value from the call over a stored
// value longer than that is refused whole with `partially_shown`, unless the op carries
// `acknowledge: ["discard_unseen"]` with the explicit current `ver`. Not covered: an undo,
// inserting a new row or entity. A context without the limit (HTTP, the CLI) is never refused.

import {
  createOpsContext,
  createTenant,
  pending,
  query,
  readTail,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"5".repeat(26)}`;
const USER = `u_${"3".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: receipts read loosely in a test
type Any = any;

/** The limit the surface of these cases shows: 10 characters. */
const SHOWN = 10;
const LONG = "abcdefghijklmnopqrstuvwxyz"; // 26 characters
const CUT = LONG.slice(0, SHOWN);

const DOCUMENT = {
  slot: "home",
  base_version: null,
  timezone: "Asia/Shanghai",
  tables: [
    {
      name: "notes",
      kind: "base",
      description: "notes",
      time: { type: "none" },
      fields: [
        { name: "title", type: "text", description: "title", required: true },
        { name: "note", type: "text", description: "note" },
        { name: "pages", type: "integer", description: "pages" },
      ],
    },
    {
      name: "meals",
      kind: "base",
      description: "meals",
      time: { type: "none" },
      fields: [
        { name: "origin", type: "text", description: "the source system" },
        { name: "external_id", type: "text", description: "its ID there" },
        { name: "note", type: "text", description: "note" },
      ],
      external_key: ["origin", "external_id"],
    },
    {
      name: "people",
      kind: "base",
      description: "people",
      time: { type: "state", granularity: "date" },
      fields: [
        { name: "name", type: "text", description: "name", required: true },
        { name: "bio", type: "text", description: "bio" },
      ],
      entity_key: ["name"],
    },
  ],
};

let s: ReusableStore;
let minute = 0;
/** A context: with the limit, as MCP passes it, or without, as HTTP and the CLI. */
const ctx = (shown: number | null = SHOWN) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-05T04:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
    ...(shown !== null ? { shown_chars: shown } : {}),
  });
const w = (ops: unknown[], shown: number | null = SHOWN): Promise<Any> =>
  write(s.store, ctx(shown), { sv: 1, ops } as never);
async function refused(ops: unknown[], shown: number | null = SHOWN) {
  try {
    await w(ops, shown);
  } catch (e) {
    const x = e as { code?: string; detail?: Record<string, unknown> };
    if (x.code === undefined) throw e;
    return { code: x.code, ...x.detail };
  }
  return "accepted";
}
const tail = async () => (await s.store.read(readTail))?.seq ?? 0;

beforeAll(async () => {
  s = await openReusable("saveslot-partially-shown-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx(null));
  await schemaDraft(s.store, ctx(null), { document: structuredClone(DOCUMENT) } as never);
}, T);

/** A note with a long `note`, written without the limit (over HTTP): its row and ver. */
async function longNote(note = LONG) {
  const r = await w([{ intent: "insert", table: "notes", set: { title: "dinner", note } }], null);
  return { row: r.ops[0].target.row as string, ver: r.ops[0].ver as string };
}

const refusal = (row: string, length = LONG.length) => ({
  code: "partially_shown",
  param: "ops/0/set/note",
  field: "note",
  target: { table: "home.notes", row },
  length,
  shown: SHOWN,
});

describe("a write replacing a text value shown in part", () => {
  it(
    "an update writing back the part shown is refused whole, nothing recorded",
    async () => {
      const { row, ver } = await longNote();
      const before = await tail();
      expect(
        await refused([{ intent: "update", table: "notes", row, ver, set: { note: CUT } }]),
      ).toEqual(refusal(row));
      expect(await tail()).toBe(before);
    },
    T,
  );

  it(
    "a correction too, and a write whose ver came from its own receipt",
    async () => {
      const { row, ver } = await longNote();
      expect(
        await refused([{ intent: "correct", table: "notes", row, ver, set: { note: CUT } }]),
      ).toEqual(refusal(row));
      // The title changed first: its receipt's ver is current, and the note is still long.
      const t = await w([{ intent: "update", table: "notes", row, ver, set: { title: "lunch" } }]);
      expect(
        await refused([
          { intent: "update", table: "notes", row, ver: t.ops[0].ver, set: { note: `${CUT}!` } },
        ]),
      ).toEqual(refusal(row));
      // Without ver, by the fallback to that receipt: the same.
      expect(
        await refused([{ intent: "update", table: "notes", row, set: { note: CUT } }]),
      ).toEqual(refusal(row));
    },
    T,
  );

  it(
    "without the limit in the context (HTTP, the CLI) the same write goes through",
    async () => {
      const { row, ver } = await longNote();
      const r = await w([{ intent: "update", table: "notes", row, ver, set: { note: CUT } }], null);
      expect(r.status).toBe("saved");
    },
    T,
  );

  it(
    "a value no longer than the limit, counted in code points, is not refused",
    async () => {
      // Ten code points, twenty UTF-16 units.
      const wide = "😀".repeat(SHOWN);
      const { row, ver } = await longNote(wide);
      const r = await w([{ intent: "update", table: "notes", row, ver, set: { note: "short" } }]);
      expect(r.status).toBe("saved");
      // Eleven code points: refused, the length in code points.
      const b = await longNote(`${wide}x`);
      expect(
        await refused([
          { intent: "update", table: "notes", row: b.row, ver: b.ver, set: { note: "x" } },
        ]),
      ).toEqual(refusal(b.row, SHOWN + 1));
    },
    T,
  );

  it(
    "acknowledge discard_unseen with the explicit current ver lets it through; not without it",
    async () => {
      const { row, ver } = await longNote();
      const ack = { acknowledge: ["discard_unseen"] };
      // No ver: the fallback is not explicit.
      expect(
        await refused([{ intent: "update", table: "notes", row, set: { note: CUT }, ...ack }]),
      ).toEqual(refusal(row));
      // A ver no longer current.
      const t = await w([{ intent: "update", table: "notes", row, ver, set: { title: "lunch" } }]);
      expect(
        await refused([{ intent: "update", table: "notes", row, ver, set: { note: CUT }, ...ack }]),
      ).toEqual(refusal(row));
      // `overwrite` is not this acknowledgement.
      expect(
        await refused([
          {
            intent: "update",
            table: "notes",
            row,
            ver: t.ops[0].ver,
            set: { note: CUT },
            acknowledge: ["overwrite"],
          },
        ]),
      ).toEqual(refusal(row));
      const r = await w([
        { intent: "update", table: "notes", row, ver: t.ops[0].ver, set: { note: CUT }, ...ack },
      ]);
      expect(r.status).toBe("saved");
      expect(r.ops[0].fields.note.result).toBe("applied");
    },
    T,
  );

  it(
    "the value as it stood before the request counts, not one an earlier op of it wrote",
    async () => {
      const { row, ver } = await longNote();
      expect(
        await refused([
          {
            intent: "update",
            table: "notes",
            row,
            ver,
            set: { note: "short" },
            acknowledge: ["discard_unseen"],
          },
          { intent: "update", table: "notes", row, ver, set: { note: "shorter" } },
        ]),
      ).toEqual({ ...refusal(row), param: "ops/1/set/note" });
    },
    T,
  );

  it(
    "other fields, the same value again, an insert, and an undo are not refused",
    async () => {
      const { row, ver } = await longNote();
      // Another field, a text field short and an integer.
      const a = await w([
        { intent: "update", table: "notes", row, ver, set: { title: "lunch", pages: 3 } },
      ]);
      expect(a.status).toBe("saved");
      // The stored value again: nothing of it is dropped.
      const b = await w([
        { intent: "update", table: "notes", row, ver: a.ops[0].ver, set: { note: LONG } },
      ]);
      expect(b.status).toBe("saved");
      // An insert replaces nothing.
      const c = await w([{ intent: "insert", table: "notes", set: { title: "x", note: LONG } }]);
      expect(c.status).toBe("saved");
      // Cut over HTTP, then undone with the limit: the undo carries no text of the caller's.
      const cut = await w(
        [{ intent: "update", table: "notes", row, ver: a.ops[0].ver, set: { note: "cut" } }],
        null,
      );
      const u = await w([{ table: "notes", row, revert: { undo: cut.seq }, ver: cut.ops[0].ver }]);
      expect(u.status).toBe("saved");
    },
    T,
  );

  it(
    "by external key: hitting a row with a long value is refused; creating one is not",
    async () => {
      const key = { origin: "band", external_id: "m-1" };
      const created = await w([
        { intent: "update", table: "meals", external_key: key, set: { note: LONG } },
      ]);
      expect(created.status).toBe("saved");
      const row = created.ops[0].target.row as string;
      expect(
        await refused([
          { intent: "update", table: "meals", external_key: key, set: { note: CUT } },
        ]),
      ).toEqual({ ...refusal(row), target: { table: "home.meals", row } });
      // An op by external key carries no ver: the acknowledgement is valid without one
      // (04-contract «Replacing a text value the caller was shown only in part»).
      const r = await w([
        {
          intent: "update",
          table: "meals",
          external_key: key,
          set: { note: CUT },
          acknowledge: ["discard_unseen"],
        },
      ]);
      expect(r.status).toBe("saved");
      expect(r.ops[0].target.row).toBe(row);
    },
    T,
  );

  it(
    "a state table: only a stretch the op covers counts",
    async () => {
      const e = await w(
        [
          {
            intent: "update",
            table: "people",
            entity_key: { name: "ann" },
            set: { bio: LONG },
            valid_from: "2026-11-01",
          },
        ],
        null,
      );
      const entity = e.ops[0].target.entity as string;
      // Before the entity had a value there: nothing is replaced.
      const before = await w([
        {
          intent: "update",
          table: "people",
          entity_key: { name: "ann" },
          set: { bio: "young" },
          valid_from: "2026-10-01",
          valid_to: "2026-10-15",
        },
      ]);
      expect(before.status).toBe("saved");
      // Over the long stretch, by entity_key: refused.
      expect(
        await refused([
          {
            intent: "update",
            table: "people",
            entity_key: { name: "ann" },
            set: { bio: CUT },
            valid_from: "2026-11-03",
          },
        ]),
      ).toEqual({
        code: "partially_shown",
        param: "ops/0/set/bio",
        field: "bio",
        target: { table: "home.people", entity },
        length: LONG.length,
        shown: SHOWN,
      });
    },
    T,
  );

  /**
   * An entity whose bio is `first` from 11-01 and `second` from 11-10 (written whole, over HTTP),
   * and an op by `entity` with its current ver over 11-05 to 11-15: two stretches.
   */
  async function twoStretches(first: string, second: string) {
    const e = await w(
      [
        {
          intent: "update",
          table: "people",
          entity_key: { name: "ann" },
          set: { bio: first },
          valid_from: "2026-11-01",
        },
      ],
      null,
    );
    const entity = e.ops[0].target.entity as string;
    const later = await w(
      [
        {
          intent: "update",
          table: "people",
          entity,
          ver: e.ops[0].ver,
          set: { bio: second },
          valid_from: "2026-11-10",
        },
      ],
      null,
    );
    const ver = later.ops[0].ver as string;
    const op = (from: string, to: string) => ({
      intent: "update",
      table: "people",
      entity,
      ver,
      set: { bio: CUT },
      valid_from: from,
      valid_to: to,
    });
    return { entity, op };
  }
  const stateRefusal = (entity: string) => ({
    code: "partially_shown",
    param: "ops/0/set/bio",
    field: "bio",
    target: { table: "home.people", entity },
    length: LONG.length,
    shown: SHOWN,
  });

  it(
    "a state table: an op over two stretches, the long value on the second, is refused",
    async () => {
      const { entity, op } = await twoStretches("young", LONG);
      const before = await tail();
      expect(await refused([op("2026-11-05", "2026-11-15")])).toEqual(stateRefusal(entity));
      expect(await tail()).toBe(before);
      // The first stretch alone holds only the short value: not refused.
      const r = await w([op("2026-11-05", "2026-11-08")]);
      expect(r.status).toBe("saved");
    },
    T,
  );

  it(
    "a state table: an op over two stretches, the long value on the first, is refused",
    async () => {
      const { entity, op } = await twoStretches(LONG, "young");
      const before = await tail();
      expect(await refused([op("2026-11-05", "2026-11-15")])).toEqual(stateRefusal(entity));
      expect(await tail()).toBe(before);
    },
    T,
  );

  it(
    "clearing with null is a value from the call: refused, and taken with the acknowledgement",
    async () => {
      const { row, ver } = await longNote();
      const before = await tail();
      expect(
        await refused([{ intent: "update", table: "notes", row, ver, set: { note: null } }]),
      ).toEqual(refusal(row));
      expect(await tail()).toBe(before);
      const r = await w([
        {
          intent: "update",
          table: "notes",
          row,
          ver,
          set: { note: null },
          acknowledge: ["discard_unseen"],
        },
      ]);
      expect(r.status).toBe("saved");
      expect(r.ops[0].fields.note.result).toBe("applied");
    },
    T,
  );

  it(
    "an op both replacing a cut value and high impact is refused before the high-impact step",
    async () => {
      // A long bio from 11-01, and a later recorded change from 11-20, written whole (HTTP).
      const e = await w(
        [
          {
            intent: "update",
            table: "people",
            entity_key: { name: "ann" },
            set: { bio: LONG },
            valid_from: "2026-11-01",
          },
        ],
        null,
      );
      const entity = e.ops[0].target.entity as string;
      const later = await w(
        [
          {
            intent: "update",
            table: "people",
            entity,
            ver: e.ops[0].ver,
            set: { bio: "later" },
            valid_from: "2026-11-20",
          },
        ],
        null,
      );
      // From 11-03 with no end: it replaces the long value and erases the 11-20 change.
      const op = {
        intent: "update",
        table: "people",
        entity,
        ver: later.ops[0].ver,
        set: { bio: CUT },
        valid_from: "2026-11-03",
        valid_to: "open",
      };
      const before = await tail();
      expect(await refused([op])).toEqual({
        code: "partially_shown",
        param: "ops/0/set/bio",
        field: "bio",
        target: { table: "home.people", entity },
        length: LONG.length,
        shown: SHOWN,
      });
      expect(await tail()).toBe(before);
      expect(((await pending(s.store, ctx(null), {})) as Any).items).toEqual([]);
      // The same op without the limit is high impact: it awaits confirmation.
      const control = await w([op], null);
      expect(control.status).toBe("pending");
      expect(control.pending?.[0]?.type).toBe("awaiting_confirmation");
    },
    T,
  );

  it(
    "a refused op rejects the whole request: the op before it is not applied",
    async () => {
      const { row, ver } = await longNote();
      const other = await longNote("short");
      const before = await tail();
      expect(
        await refused([
          {
            intent: "update",
            table: "notes",
            row: other.row,
            ver: other.ver,
            set: { title: "changed" },
          },
          { intent: "update", table: "notes", row, ver, set: { note: CUT } },
        ]),
      ).toEqual({ ...refusal(row), param: "ops/1/set/note" });
      expect(await tail()).toBe(before);
      // The first op's row as it was: its title and its ver.
      const read = (await query(s.store, ctx(null), { table: "home.notes" })) as Any;
      const first = read.rows.find((x: Any) => x.row === other.row);
      expect([first.values.title, first.ver]).toEqual(["dinner", other.ver]);
    },
    T,
  );

  it(
    "a ver not of the row is reported first",
    async () => {
      const { row } = await longNote();
      expect(
        await refused([
          { intent: "update", table: "notes", row, ver: "v999.0", set: { note: CUT } },
        ]),
      ).toMatchObject({ code: "invalid_argument", param: "ops/0/ver" });
    },
    T,
  );
});
