// `history` `as_of` across schema switches that rebuild a written table, with real drafts and
// confirmations (03-data-model/05-time «The return contract»; 08 «The physical approach»): a position in each version is
// answered from that version's physical table, with its names and its `sv`; and a caller seeing
// part of the slot sees no more of a version before the switch than of the current one
// (04-write-and-read «Visible scope»). Fictional data.

import {
  catalog,
  createOpsContext,
  createTenant,
  history,
  ReadError,
  readTail,
  resolve,
  schemaDraft,
  type Visibility,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"4".repeat(26)}`;

let s: ReusableStore;
let minute = 0;
const ctx = (visibility: Visibility = { kind: "all" }) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-06T06:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const text = (name: string) => ({ name, type: "text", description: name });
const notes = (...names: string[]) => ({
  name: "notes",
  kind: "base",
  description: "notes",
  time: { type: "none" },
  fields: names.map(text),
});
const SECRETS = {
  name: "secrets",
  kind: "base",
  description: "kept apart",
  time: { type: "none" },
  fields: [text("body")],
};
const tail = () => s.store.read(async (tx) => ((await readTail(tx))?.seq ?? 0) as number);
const physical = () =>
  s.store.read(async (tx) =>
    (
      await tx.query<{ t: string }>(
        "SELECT table_name AS t FROM information_schema.tables WHERE table_name LIKE 't\\_t1\\_v%' AND table_name NOT LIKE '%\\_\\_ver' ORDER BY table_name",
      )
    ).rows.map((r) => r.t),
  );

/** A draft of `tables` on version `base`, confirmed: the switch it made. */
async function switchTo(base: number, tables: unknown[]): Promise<Any> {
  const d = (await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: base, timezone: "UTC", tables },
  })) as Any;
  return resolve(s.store, ctx(), {
    id: d.item.id,
    decision: "confirm",
    item_ver: d.item.item_ver,
  } as never);
}

const asOf = (at: number, target: Record<string, unknown>, visibility?: Visibility) =>
  history(s.store, ctx(visibility), {
    ...target,
    mode: "as_of",
    as_of: at,
  } as never) as Promise<Any>;
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => "answered",
    (e: unknown) => {
      if (!(e instanceof ReadError)) throw e;
      return { code: e.code, detail: e.detail };
    },
  );

beforeAll(async () => {
  s = await openReusable("saveslot-as-of-across-switches-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
}, T);

describe("as_of across switches that rebuild the table", () => {
  it(
    "two rebuilds: a position in each of the three versions is read from that version's physical table, with its fields and sv 1, 2, 3",
    async () => {
      await schemaDraft(s.store, ctx(), {
        document: { slot: "home", base_version: null, timezone: "UTC", tables: [notes("text")] },
      });
      const w1 = (await write(s.store, ctx(), {
        sv: 1,
        ops: [{ intent: "insert", table: "notes", set: { text: "one" } }],
      })) as Any;
      const row = w1.ops[0].target.row as string;
      const atV1 = await tail();
      expect((await switchTo(1, [notes("text", "tag")])).schema).toEqual({ switched: true, sv: 2 });
      await write(s.store, ctx(), {
        sv: 2,
        ops: [{ intent: "update", table: "notes", row, ver: w1.ops[0].ver, set: { tag: "two" } }],
      });
      const atV2 = await tail();
      expect((await switchTo(2, [notes("text", "tag", "mood")])).schema).toEqual({
        switched: true,
        sv: 3,
      });
      const atV3 = await tail();
      // Three physical tables, two of them retired.
      expect(await physical()).toEqual(["t_t1_v1", "t_t1_v2", "t_t1_v3"]);
      const read = async (at: number) => {
        const r = await asOf(at, { table: "notes", row });
        return [r.sv, r.rows.map((x: Any) => x.values)];
      };
      expect(await read(atV1)).toEqual([1, [{ text: "one" }]]);
      expect(await read(atV2)).toEqual([2, [{ text: "one", tag: "two" }]]);
      expect(await read(atV3)).toEqual([3, [{ text: "one", tag: "two", mood: null }]]);
    },
    T,
  );

  it(
    "a caller seeing part of the slot reads a position before the switch: no table it does not see",
    async () => {
      const created = (await schemaDraft(s.store, ctx(), {
        document: {
          slot: "home",
          base_version: null,
          timezone: "UTC",
          tables: [notes("text", "aside"), SECRETS],
        },
      })) as Any;
      const w1 = (await write(s.store, ctx(), {
        sv: 1,
        ops: [
          { intent: "insert", table: "notes", set: { text: "one", aside: "hidden" } },
          { intent: "insert", table: "secrets", set: { body: "hush" } },
        ],
      })) as Any;
      const row = w1.ops[0].target.row as string;
      const secret = w1.ops[1].target.row as string;
      const before = await tail();
      expect((await switchTo(1, [notes("text", "aside", "tag"), SECRETS])).schema).toEqual({
        switched: true,
        sv: 2,
      });
      const c = (await catalog(s.store, ctx(), { level: "schema", slot: "home" })) as Any;
      const t = c.document.tables.find((x: Any) => x.name === "notes");
      const onlyNotes: Visibility = {
        kind: "scoped",
        slots: [{ slot: created.slot_id, tables: [{ table: t.id }] }],
      };
      // The table it sees: version 1's fields, from the retired table, as the user session reads it.
      const seen = await asOf(before, { table: "notes", row }, onlyNotes);
      expect(seen.sv).toBe(1);
      expect(seen.rows.map((x: Any) => x.values)).toEqual([{ text: "one", aside: "hidden" }]);
      expect(seen).toEqual(await asOf(before, { table: "notes", row }));
      expect(JSON.stringify(seen)).not.toContain("hush");
      // A table out of its range is not there for it, before the switch as after: the same
      // refusal as for a table no slot has, but for the name it says back; no candidate it does
      // not see.
      const unnamed = (r: Any) => ({ ...r, detail: { ...r.detail, name: undefined } });
      const hidden: Any = await refusal(asOf(before, { table: "secrets", row: secret }, onlyNotes));
      const none: Any = await refusal(asOf(before, { table: "nowhere", row: secret }, onlyNotes));
      expect(hidden.code).toBe("unknown_table");
      expect(unnamed(hidden)).toEqual(unnamed(none));
      expect(hidden.detail.nearest).toEqual(["notes"]);
    },
    T,
  );
});
