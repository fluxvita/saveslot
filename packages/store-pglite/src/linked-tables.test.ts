// Linked tables in a slot's schema (03-data-model/01-objects «行身份»; 07-schema-evolution
// «外部只读表的改动»; 09-event-format §5.5, §7; 02-architecture §4 «外部只读表的提供方»), through
// `schema_draft` with a provider standing in for one: added from the provider's resolution, the
// definition in the log with no physical table, `compiler` 3 and `v` 3; the document `catalog`
// gives, submitted again, no change and no provider asked; a field, its description included, the
// provider's; the table's description the author's; re-pointing keeping fields by name and in
// `add_table` only when every field stays; no `ref` to it. Fictional names.

import {
  catalog,
  createOpsContext,
  createTenant,
  type LinkedProvider,
  type LinkedResolution,
  type LinkedResolveAnswer,
  readTail,
  schemaDraft,
} from "@fluxvita/saveslot-kernel";
import { unsupportedProvider } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const SLEEP_V1: LinkedResolution = {
  fields: [
    { name: "start_at", type: "zoned_datetime", description: "when the night began" },
    { name: "minutes", type: "integer", description: "how long it lasted" },
    { name: "score", type: "decimal", scale: 1, description: "the device's score" },
  ],
  time: { type: "event", field: "start_at" },
  structure_version: "1",
  default_window_days: 14,
};
/** The same table in a newer layout: `score` gone, `deep_minutes` added. */
const SLEEP_V2: LinkedResolution = {
  ...SLEEP_V1,
  fields: [
    SLEEP_V1.fields[0] as LinkedResolution["fields"][number],
    SLEEP_V1.fields[1] as LinkedResolution["fields"][number],
    { name: "deep_minutes", type: "integer", description: "deep sleep" },
  ],
  structure_version: "2",
};

/** A provider answering by target, the targets asked kept. */
const asked: string[] = [];
const answers = new Map<string, LinkedResolveAnswer>();
const provider: LinkedProvider = {
  ...unsupportedProvider(),
  resolve: async ({ target }) => {
    asked.push(target);
    return answers.get(target) ?? { outcome: "not_found" };
  },
};
const providers = (name: string) => (name === "channels" ? provider : undefined);

let s: ReusableStore;
let minute = 0;
const ctx = (visibility: unknown = { kind: "all" }) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: visibility as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-12-07T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
const draft = (document: unknown, visibility?: unknown): Promise<Any> =>
  schemaDraft(s.store, ctx(visibility), { document }, { linked: providers });
const refused = (document: unknown, visibility?: unknown): Promise<Any> =>
  draft(document, visibility).then(
    () => {
      throw new Error("not refused");
    },
    (e: unknown) => e,
  );
const RUNS = {
  name: "runs",
  kind: "base",
  description: "one row per run",
  time: { type: "none" },
  fields: [{ name: "km", type: "decimal", description: "how far" }],
};
const SLEEP = {
  name: "sleep",
  kind: "linked",
  description: "nights, from the watch",
  link: { provider: "channels", target: "sleep-v1" },
};
/** The slot's whole document as `catalog` gives it now. */
const documentNow = async (): Promise<Any> =>
  ((await catalog(s.store, ctx(), { level: "schema", slot: "health" })) as Any).document;

beforeAll(async () => {
  s = await openReusable("saveslot-linked-tables-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  asked.length = 0;
  answers.clear();
  answers.set("sleep-v1", { outcome: "resolved", resolution: SLEEP_V1 });
  answers.set("sleep-v2", { outcome: "resolved", resolution: SLEEP_V2 });
  await createTenant(s.store, ctx());
}, T);

describe("a linked table added", () => {
  it(
    "from the provider's resolution: its fields and time filled in, no physical table, compiler 3 and v 3",
    async () => {
      await draft({ slot: "health", base_version: null, timezone: "UTC", tables: [RUNS, SLEEP] });
      expect(asked).toEqual(["sleep-v1"]);
      const last = await s.store.read(
        async (tx) =>
          (
            await tx.query<{ header: string; body: string }>(
              `SELECT e.header, c.body FROM events e JOIN content c ON c.seq = e.seq AND c.path = 'compiled'
               WHERE e.type = 'schema.compiled' ORDER BY e.seq DESC LIMIT 1`,
            )
          ).rows[0],
      );
      expect((JSON.parse(last?.header as string) as Any).v).toBe(3);
      const def = JSON.parse(last?.body as string) as Any;
      expect(def.compiler).toBe(3);
      const t = def.tables.find((x: Any) => x.name === "sleep");
      expect(t).toMatchObject({
        kind: "linked",
        link: {
          provider: "channels",
          target: "sleep-v1",
          structure_version: "1",
          default_window_days: 14,
        },
        time: { type: "event" },
      });
      expect(t).not.toHaveProperty("physical");
      expect(t.fields.map((f: Any) => [f.name, f.type])).toEqual([
        ["start_at", "zoned_datetime"],
        ["minutes", "integer"],
        ["score", "decimal"],
      ]);
      // No physical table of the kernel's for it.
      const tables = await s.store.read(
        async (tx) =>
          (
            await tx.query<{ n: unknown }>(
              `SELECT count(*) AS n FROM pg_tables WHERE tablename LIKE $1`,
              [`t_${t.id}_%`],
            )
          ).rows[0]?.n,
      );
      expect(Number(tables)).toBe(0);
    },
    T,
  );

  it(
    "an add writing time or fields: linked_structure at that key, nothing asked",
    async () => {
      for (const [key, extra] of [
        ["time", { time: { type: "none" } }],
        ["fields", { fields: [{ name: "minutes", type: "integer", description: "how long" }] }],
      ] as const) {
        asked.length = 0;
        const e = await refused({
          slot: "health",
          base_version: null,
          timezone: "UTC",
          tables: [RUNS, { ...SLEEP, ...extra }],
        });
        expect(e).toMatchObject({
          code: "validation_failed",
          detail: {
            details: [
              expect.objectContaining({ code: "linked_structure", path: `tables/1/${key}` }),
            ],
          },
        });
      }
    },
    T,
  );

  it(
    "the document catalog gives, submitted again: no change, and no provider asked",
    async () => {
      await draft({ slot: "health", base_version: null, timezone: "UTC", tables: [RUNS, SLEEP] });
      asked.length = 0;
      const doc = await documentNow();
      const before = await s.store.read((tx) => readTail(tx));
      const e = await refused(doc);
      expect(e).toMatchObject({ code: "invalid_argument", detail: { reason: "no_change" } });
      expect(asked).toEqual([]);
      expect(await s.store.read((tx) => readTail(tx))).toEqual(before);
    },
    T,
  );
});

describe("what may change on a linked table", () => {
  const withSleep = async () => {
    await draft({ slot: "health", base_version: null, timezone: "UTC", tables: [RUNS, SLEEP] });
    return documentNow();
  };
  const sleepOf = (doc: Any) => doc.tables.find((x: Any) => x.name === "sleep");

  it(
    "a field's description, or its time: linked_structure at that key; the table's description: applied",
    async () => {
      const doc = await withSleep();
      const field = structuredClone(doc);
      sleepOf(field).fields[1].description = "my own words";
      expect(await refused(field)).toMatchObject({
        code: "validation_failed",
        detail: { details: [expect.objectContaining({ code: "linked_structure" })] },
      });
      const time = structuredClone(doc);
      sleepOf(time).time = { type: "none" };
      expect(await refused(time)).toMatchObject({
        detail: { details: [expect.objectContaining({ code: "linked_structure" })] },
      });
      const described = structuredClone(doc);
      sleepOf(described).description = "nights, from the watch on my wrist";
      const r = await draft(described);
      expect(r.changes.map((c: Any) => [c.change, c.auto])).toEqual([["change_description", true]]);
    },
    T,
  );

  it(
    "re-pointed: fields kept by name with their IDs; one dropped: to be confirmed, whatever the policy",
    async () => {
      const doc = await withSleep();
      const ids = new Map(sleepOf(doc).fields.map((f: Any) => [f.name, f.id]));
      const moved = structuredClone(doc);
      sleepOf(moved).link = { provider: "channels", target: "sleep-v2" };
      const r = await draft(moved);
      expect(asked.at(-1)).toBe("sleep-v2");
      expect(r.changes).toEqual([
        expect.objectContaining({ change: "change_link_target", class: "metadata", auto: false }),
      ]);
      expect(r.outcome).toBe("pending");
      const kept = (await documentNow()) as Any;
      // Still the old version until confirmed; the draft's compiled fields keep start_at and
      // minutes by their IDs.
      expect(sleepOf(kept).fields.map((f: Any) => f.id)).toEqual([...ids.values()]);
    },
    T,
  );

  it(
    "re-pointed with every field kept: add_table, applied",
    async () => {
      answers.set("sleep-v1b", {
        outcome: "resolved",
        resolution: { ...SLEEP_V1, structure_version: "1b" },
      });
      const doc = await withSleep();
      const moved = structuredClone(doc);
      sleepOf(moved).link = { provider: "channels", target: "sleep-v1b" };
      const r = await draft(moved);
      expect(r.changes.map((c: Any) => [c.change, c.auto])).toEqual([["change_link_target", true]]);
    },
    T,
  );

  it(
    "a ref to it from another table: key_not_applicable at ref/table",
    async () => {
      const doc = await withSleep();
      const refd = structuredClone(doc);
      refd.tables[0].fields.push({
        name: "night",
        type: "ref",
        ref: { table: "sleep", target: "row" },
        description: "the night before",
      });
      expect(await refused(refd)).toMatchObject({
        code: "validation_failed",
        detail: {
          details: [expect.objectContaining({ code: "key_not_applicable" })],
        },
      });
    },
    T,
  );

  it(
    "added by a connection with a limited range: insufficient_scope, all_slots; nothing asked",
    async () => {
      const doc = await withSleep();
      asked.length = 0;
      const more = structuredClone(doc);
      more.tables.push({
        ...SLEEP,
        name: "nights_too",
        link: { provider: "channels", target: "sleep-v2" },
      });
      const slot = doc.slot_id ?? (await documentNow()).slot_id;
      expect(await refused(more, { kind: "scoped", slots: [{ slot }] })).toMatchObject({
        code: "insufficient_scope",
        detail: { required_scope: "all_slots" },
      });
      expect(asked).toEqual([]);
    },
    T,
  );
});
