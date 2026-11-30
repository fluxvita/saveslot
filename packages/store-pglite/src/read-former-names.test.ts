// Reads that name a table by parameter resolve a name the table had in the last 10 schema versions
// (07-schema-evolution «旧名字还认多久»; 04-contract «名字按版本解析»): `catalog` at the table
// level, `query`, `history`, and the table a call's `schema_updated` notices look at. The table it
// names now comes back, with a `renamed` warning; a current name comes first. Fictional names.

import {
  catalog,
  createOpsContext,
  createTenant,
  history,
  query,
  resolve,
  schemaDraft,
  schemaUpdatedNotices,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"3".repeat(26)}`;

const NOTES = {
  name: "notes",
  kind: "base",
  description: "short notes",
  time: { type: "none" },
  fields: [{ name: "text", type: "text", description: "the note" }],
};
const TAGS = {
  name: "tags",
  kind: "base",
  description: "labels",
  time: { type: "none" },
  fields: [{ name: "label", type: "text", description: "the label" }],
};

let s: ReusableStore;
let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-05T05:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  } as never);
// biome-ignore lint/suspicious/noExplicitAny: results as the kernel gives them
type Any = any;

/** Submits a version of `home` with these tables, confirming it when it waits. */
async function version(base: number, tables: Record<string, unknown>[]): Promise<void> {
  const d = (await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: base, timezone: "UTC", tables },
  } as never)) as Any;
  if (d.outcome === "applied") return;
  expect(d).toMatchObject({ outcome: "pending" });
  await resolve(s.store, ctx(), {
    id: d.item.id,
    decision: "confirm",
    item_ver: d.item.item_ver,
  } as never);
}
const notes = (name: string) => ({
  ...NOTES,
  id: "t1",
  name,
  fields: [{ ...NOTES.fields[0], id: "f1" }],
});
const tags = (name: string) => ({
  ...TAGS,
  id: "t2",
  name,
  fields: [{ ...TAGS.fields[0], id: "f1" }],
});
const renamed = (from: string, to: string) => [{ code: "renamed", from, to }];

beforeAll(async () => {
  s = await openReusable("saveslot-read-former-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [NOTES, TAGS] },
  } as never);
}, T);

describe("a table renamed: its former name", () => {
  it(
    "catalog at the table level gives the table it names now, with renamed",
    async () => {
      await version(1, [notes("purchases"), tags("tags")]);
      for (const [name, to] of [
        ["home.notes", "home.purchases"],
        ["notes", "purchases"],
      ]) {
        const r = (await catalog(s.store, ctx(), {
          level: "table",
          tables: [name],
        } as never)) as Any;
        expect(r.tables.map((t: Any) => t.table)).toEqual(["purchases"]);
        expect(r.warnings).toEqual(renamed(name as string, to as string));
      }
    },
    T,
  );

  it(
    "query reads the table it names now, with renamed",
    async () => {
      await version(1, [notes("purchases"), tags("tags")]);
      const r = (await query(s.store, ctx(), { table: "home.notes" } as never)) as Any;
      expect(r.table).toBe("home.purchases");
      expect(r.warnings).toEqual(renamed("home.notes", "home.purchases"));
    },
    T,
  );

  it(
    "history gives the changes of the table it names now, with renamed",
    async () => {
      await version(1, [notes("purchases"), tags("tags")]);
      const r = (await history(s.store, ctx(), {
        mode: "changes",
        table: "home.notes",
        since: 0,
      } as never)) as Any;
      expect(r.warnings).toEqual(renamed("home.notes", "home.purchases"));
    },
    T,
  );

  it(
    "the schema_updated notices of a call on it are those of its slot",
    async () => {
      await catalog(s.store, ctx(), { level: "schema", slot: "home" } as never);
      await version(1, [notes("purchases"), tags("tags")]);
      const n = await schemaUpdatedNotices(
        s.store,
        { kind: "all" },
        { actor: USER as never, task: null },
        { tables: ["home.notes"] },
      );
      expect(n.map((x) => [x.slot, x.from, x.to])).toEqual([["home", 1, 2]]);
    },
    T,
  );

  it(
    "taken by another table since: the name is that table's, with no warning",
    async () => {
      await version(1, [notes("purchases"), tags("tags")]);
      await version(2, [notes("purchases"), tags("notes")]);
      const r = (await catalog(s.store, ctx(), {
        level: "table",
        tables: ["home.notes"],
      } as never)) as Any;
      expect(r.tables.map((t: Any) => t.table)).toEqual(["notes"]);
      expect(r.tables[0].fields.map((f: Any) => f.name)).toEqual(["label"]);
      expect(r.warnings).toBeUndefined();
      const q = (await query(s.store, ctx(), { table: "home.notes" } as never)) as Any;
      expect(q.warnings).toBeUndefined();
      const h = (await history(s.store, ctx(), {
        mode: "changes",
        table: "home.notes",
        since: 0,
      } as never)) as Any;
      expect(h.warnings).toBeUndefined();
    },
    T,
  );
});
