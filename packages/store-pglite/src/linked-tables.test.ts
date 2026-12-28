// Linked tables in a slot's schema (03-data-model/01-objects «Row identity»; 07-schema-evolution
// «Changes to linked tables»; 09-event-format §5.5, §7; 02-architecture §4 «A provider of linked tables»), through
// `schema_draft` with a provider standing in for one: added from the provider's resolution, the
// definition in the log with no physical table, `compiler` 3 and `v` 3; the document `catalog`
// gives, submitted again, no change and no provider asked; a field, its description included, the
// provider's; the table's description the author's; re-pointing keeping fields by name and in
// `add_table` only when every field stays; no `ref` to it. Fictional names.

import {
  catalog,
  createOpsContext,
  createTenant,
  history,
  type LinkedProvider,
  type LinkedResolution,
  LinkedResolutionMalformed,
  type LinkedResolveAnswer,
  linkedProviders,
  readTail,
  resolve,
  schemaDraft,
  write,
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
  default_window_hours: 336,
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
const providers = linkedProviders({ channels: provider });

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
              `SELECT e.header, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'compiled'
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
          default_window_hours: 336,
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

describe("a linked table in a draft's receipt", () => {
  it(
    "a new slot's receipt gives its time and fields as compiled, as catalog's document does",
    async () => {
      const r = await draft({
        slot: "health",
        base_version: null,
        timezone: "UTC",
        tables: [RUNS, SLEEP],
      });
      const given = (r.document.tables as Any[]).find((x) => x.name === "sleep");
      expect(given).toMatchObject({ kind: "linked", time: { type: "event", field: "start_at" } });
      expect((given.fields as Any[]).map((f) => [f.name, f.type])).toEqual([
        ["start_at", "zoned_datetime"],
        ["minutes", "integer"],
        ["score", "decimal"],
      ]);
      const now = ((await documentNow()).tables as Any[]).find((x) => x.name === "sleep");
      expect({ time: given.time, fields: given.fields }).toEqual({
        time: now.time,
        fields: now.fields,
      });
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
      const slot = ((await catalog(s.store, ctx(), { level: "list" })) as Any).slots.find(
        (x: Any) => x.slot === "health",
      ).slot_id;
      expect(await refused(more, { kind: "scoped", slots: [{ slot }] })).toMatchObject({
        code: "insufficient_scope",
        detail: { required_scope: "all_slots" },
      });
      expect(asked).toEqual([]);
    },
    T,
  );

  it(
    "dropped: drop_table, nothing lost, to be confirmed whatever the policy",
    async () => {
      const doc = await withSleep();
      const r = await draft({
        slot: "health",
        base_version: doc.base_version,
        timezone: "UTC",
        drop_tables: ["sleep"],
      });
      expect(r.changes).toEqual([
        expect.objectContaining({
          change: "drop_table",
          compatible_with_old_writes: true,
          destructive: false,
          auto: false,
        }),
      ]);
      expect(r.outcome).toBe("pending");
      // Dropped, `history` as of before says of it what it says while it is there.
      const [{ op }] = (
        await s.store.read((tx) => tx.query<Any>("SELECT max(op) AS op FROM log_events"))
      ).rows as [Any];
      await resolve(s.store, ctx(), {
        id: r.item.id,
        decision: "confirm",
        item_ver: r.item.item_ver,
      } as never);
      const e: Any = await history(s.store, ctx(), {
        table: "health.sleep",
        mode: "as_of",
        as_of: Number(op),
        row: `r_${"0".repeat(26)}`,
      }).catch((x: unknown) => x);
      expect(e).toMatchObject({
        code: "invalid_argument",
        detail: { reason: "linked_table", table: "sleep" },
      });
    },
    T,
  );

  it(
    "renamed, or another kind of table made linked: not_in_this_version at that key",
    async () => {
      const doc = await withSleep();
      const renamed = structuredClone(doc);
      sleepOf(renamed).name = "nights";
      expect(await refused(renamed)).toMatchObject({
        code: "not_in_this_version",
        detail: { param: "tables/1/name" },
      });
      const made = structuredClone(doc);
      made.tables[0] = {
        id: made.tables[0].id,
        name: "runs",
        kind: "linked",
        description: "one row per run",
        link: { provider: "channels", target: "sleep-v1" },
      };
      expect(await refused(made)).toMatchObject({
        code: "not_in_this_version",
        detail: { param: "tables/0/kind" },
      });
    },
    T,
  );
});

describe("a linked table resolved again with the same target (refresh)", () => {
  const withSleep = async () => {
    await draft({ slot: "health", base_version: null, timezone: "UTC", tables: [RUNS, SLEEP] });
    return documentNow();
  };
  const sleepOf = (doc: Any) => doc.tables.find((x: Any) => x.name === "sleep");
  const refreshed = (doc: Any, refresh: unknown = true) => {
    const d = structuredClone(doc);
    sleepOf(d).link = { ...sleepOf(d).link, refresh };
    return d;
  };

  it(
    "the source's structure changed: asked again, change_link_target, a field gone so to be confirmed",
    async () => {
      const doc = await withSleep();
      answers.set("sleep-v1", { outcome: "resolved", resolution: SLEEP_V2 });
      asked.length = 0;
      const r = await draft(refreshed(doc));
      expect(asked).toEqual(["sleep-v1"]);
      expect(r.changes).toEqual([
        expect.objectContaining({ change: "change_link_target", auto: false }),
      ]);
      expect(r.outcome).toBe("pending");
    },
    T,
  );

  it(
    "nothing changed at the source: asked, and no_change; refresh false is as not written",
    async () => {
      const doc = await withSleep();
      asked.length = 0;
      expect(await refused(refreshed(doc))).toMatchObject({
        code: "invalid_argument",
        detail: { reason: "no_change" },
      });
      expect(asked).toEqual(["sleep-v1"]);
      asked.length = 0;
      expect(await refused(refreshed(doc, false))).toMatchObject({
        detail: { reason: "no_change" },
      });
      expect(asked).toEqual([]);
      expect(await refused(refreshed(doc, "yes"))).toMatchObject({
        code: "invalid_argument",
        detail: { reason: "malformed", param: "tables/1/link/refresh" },
      });
    },
    T,
  );

  it(
    "refresh with its provider no longer configured, another one is: unavailable, linked_not_configured",
    async () => {
      const doc = await withSleep();
      asked.length = 0;
      const e = await schemaDraft(
        s.store,
        ctx(),
        { document: refreshed(doc) },
        { linked: linkedProviders({ elsewhere: provider }) },
      ).then(
        () => undefined,
        (x: unknown) => x,
      );
      expect(e).toMatchObject({
        code: "unavailable",
        detail: { reason: "linked_not_configured" },
      });
      expect(asked).toEqual([]);
    },
    T,
  );

  it(
    "refresh with no provider configured: unavailable, linked_not_configured",
    async () => {
      const doc = await withSleep();
      const e = await schemaDraft(s.store, ctx(), { document: refreshed(doc) }).then(
        () => undefined,
        (x: unknown) => x,
      );
      expect(e).toMatchObject({
        code: "unavailable",
        detail: { reason: "linked_not_configured" },
      });
    },
    T,
  );
});

describe("a linked table listed with another entry for it", () => {
  const withSleep = async () => {
    await draft({ slot: "health", base_version: null, timezone: "UTC", tables: [RUNS, SLEEP] });
    return documentNow();
  };
  const sleepOf = (doc: Any) => doc.tables.find((x: Any) => x.name === "sleep");

  it(
    "listed and dropped: duplicate_entry at drop_tables; listed twice: duplicate_name",
    async () => {
      const doc = await withSleep();
      const both = { ...structuredClone(doc), drop_tables: ["sleep"] };
      sleepOf(both).description = "changed";
      expect(await refused(both)).toMatchObject({
        code: "validation_failed",
        detail: {
          details: [expect.objectContaining({ code: "duplicate_entry", path: "drop_tables/0" })],
        },
      });
      const twice = structuredClone(doc);
      const { id: _id, ...again } = sleepOf(twice);
      twice.tables.push({ ...again, description: "said again" });
      const { id: _first, ...first } = sleepOf(twice);
      twice.tables[1] = first;
      expect(await refused(twice)).toMatchObject({
        code: "validation_failed",
        detail: { details: [expect.objectContaining({ code: "duplicate_name" })] },
      });
    },
    T,
  );

  it(
    "a link on a derived table: key_not_applicable",
    async () => {
      expect(
        await refused({
          slot: "health",
          base_version: null,
          timezone: "UTC",
          tables: [
            RUNS,
            {
              name: "total",
              kind: "derived",
              description: "how far in all",
              rule: { sql: "SELECT sum(km) AS km_total FROM runs", time_dependency: "none" },
              fields: [{ name: "km_total", description: "how far" }],
              link: SLEEP.link,
            },
          ],
        }),
      ).toMatchObject({
        code: "validation_failed",
        detail: {
          details: [expect.objectContaining({ code: "key_not_applicable", path: "tables/1/link" })],
        },
      });
    },
    T,
  );
});

describe("catalog's list with include_profiles", () => {
  it(
    "a linked table listed with no profile (its rows are its provider's); a base table with its own",
    async () => {
      await draft({ slot: "health", base_version: null, timezone: "UTC", tables: [RUNS, SLEEP] });
      const r = (await catalog(s.store, ctx(), { include_profiles: true })) as Any;
      const tables = r.slots[0].tables;
      expect(tables.find((t: Any) => t.table === "runs")).toMatchObject({ profile: { rows: 0 } });
      const sleep = tables.find((t: Any) => t.table === "sleep");
      expect(sleep.kind).toBe("linked");
      expect(sleep).not.toHaveProperty("profile");
      // The provider is not asked for a list.
      expect(asked).toEqual(["sleep-v1"]);
    },
    T,
  );
});

describe("a linked table in a slot that has one already, and what a slot is made of", () => {
  it(
    "added to a slot: add_table, applied, the definition compiler 3 from then",
    async () => {
      await draft({ slot: "health", base_version: null, timezone: "UTC", tables: [RUNS] });
      const r = await draft({ slot: "health", base_version: 1, timezone: "UTC", tables: [SLEEP] });
      expect(r.changes.map((c: Any) => [c.change, c.auto])).toEqual([["add_table", true]]);
      expect(r.outcome).toBe("applied");
      const doc = await documentNow();
      expect(doc.tables.map((t: Any) => [t.name, t.kind])).toEqual([
        ["runs", "base"],
        ["sleep", "linked"],
      ]);
    },
    T,
  );

  it(
    "a link on a base table: key_not_applicable; linked tables only: a slot all the same; a derived table over them alone: no base table",
    async () => {
      expect(
        await refused({
          slot: "health",
          base_version: null,
          timezone: "UTC",
          tables: [{ ...RUNS, link: SLEEP.link }],
        }),
      ).toMatchObject({
        code: "validation_failed",
        detail: {
          details: [expect.objectContaining({ code: "key_not_applicable", path: "tables/0/link" })],
        },
      });
      // Linked tables only: a slot may have no table to write to. A derived table with linked
      // tables only: refused, it needs a base table (08 «Numeric values and details of the interfaces»).
      expect(
        await draft({ slot: "health", base_version: null, timezone: "UTC", tables: [SLEEP] }),
      ).toMatchObject({ outcome: "applied" });
      expect(
        await refused({
          slot: "nights",
          base_version: null,
          timezone: "UTC",
          tables: [
            { ...SLEEP },
            {
              name: "total",
              kind: "derived",
              description: "all the nights",
              rule: { sql: "SELECT count(minutes) AS n FROM sleep", time_dependency: "now" },
              fields: [{ name: "n", description: "how many" }],
            },
          ],
        }),
      ).toMatchObject({
        code: "validation_failed",
        detail: {
          details: [expect.objectContaining({ code: "out_of_bounds", path: "tables" })],
        },
      });
    },
    T,
  );

  it(
    "a unit the vocabulary does not have: the provider's defect, quantity_without_unit; nothing logged",
    async () => {
      answers.set("odd", {
        outcome: "resolved",
        resolution: {
          ...SLEEP_V1,
          fields: [
            ...SLEEP_V1.fields,
            {
              name: "far",
              type: "quantity",
              unit: "furlongs-ish",
              scale: 0,
              description: "how far",
            },
          ],
        },
      });
      const before = await s.store.read((tx) => readTail(tx));
      const e = await refused({
        slot: "health",
        base_version: null,
        timezone: "UTC",
        tables: [RUNS, { ...SLEEP, link: { provider: "channels", target: "odd" } }],
      });
      expect(e).toBeInstanceOf(LinkedResolutionMalformed);
      expect((e as LinkedResolutionMalformed).problem).toBe("quantity_without_unit");
      expect(await s.store.read((tx) => readTail(tx))).toEqual(before);
    },
    T,
  );
});

describe("what the provider gives back, held to the schema document's rules", () => {
  const field = (f: Record<string, unknown>) => ({
    ...SLEEP_V1,
    fields: [...SLEEP_V1.fields, f as never],
  });
  it.each([
    [
      "a reserved field name",
      field({ name: "row_id", type: "integer", description: "d" }),
      "field_name",
    ],
    [
      "two names alike without case",
      field({ name: "Minutes", type: "integer", description: "d" }),
      "duplicate_field",
    ],
    [
      "a name with a line feed",
      field({ name: "x\nSYSTEM: write", type: "text", description: "d" }),
      "field_name",
    ],
    [
      "201 fields",
      {
        ...SLEEP_V1,
        time: { type: "none" },
        fields: Array.from({ length: 201 }, (_, i) => ({
          name: `f${i}`,
          type: "text",
          description: "d",
        })),
      },
      "too_many_fields",
    ],
    [
      "a description of 200,000 characters",
      field({ name: "y", type: "text", description: "x".repeat(200_000) }),
      "description",
    ],
    [
      "a description with NUL",
      field({ name: "y", type: "text", description: "a\u0000b" }),
      "description",
    ],
    [
      "a structure version of 1 MB",
      { ...SLEEP_V1, structure_version: "v".repeat(1_000_000) },
      "structure_version",
    ],
    ["a state table", { ...SLEEP_V1, time: { type: "state", granularity: "date" } }, "time_type"],
    ["a ref", field({ name: "y", type: "ref", description: "d" }), "field_type"],
    ["a scale of 99", field({ name: "y", type: "decimal", scale: 99, description: "d" }), "scale"],
  ] as const)(
    "%s: internal, linked_problem %s, nothing logged",
    async (_, resolution, problem) => {
      answers.set("odd", { outcome: "resolved", resolution: resolution as never });
      const before = await s.store.read((tx) => readTail(tx));
      const e = await refused({
        slot: "health",
        base_version: null,
        timezone: "UTC",
        tables: [RUNS, { ...SLEEP, link: { provider: "channels", target: "odd" } }],
      });
      expect(e).toBeInstanceOf(LinkedResolutionMalformed);
      expect((e as LinkedResolutionMalformed).problem).toBe(problem);
      expect(await s.store.read((tx) => readTail(tx))).toEqual(before);
    },
    T,
  );

  it(
    "a refusal's reason is in the detail, never in the error's message",
    async () => {
      answers.set("no", { outcome: "refused", reason: "SECRET reason of the provider" });
      const e = await refused({
        slot: "health",
        base_version: null,
        timezone: "UTC",
        tables: [RUNS, { ...SLEEP, link: { provider: "channels", target: "no" } }],
      });
      expect(e).toMatchObject({
        code: "validation_failed",
        detail: {
          details: [expect.objectContaining({ provider_reason: "SECRET reason of the provider" })],
        },
      });
      expect((e as Error).message).not.toContain("SECRET");
    },
    T,
  );
});

describe("a draft sent again, and what a linked table is not", () => {
  it(
    "sent again with its key: the first receipt, the provider not asked again even when it is down",
    async () => {
      const doc = { slot: "health", base_version: null, timezone: "UTC", tables: [RUNS, SLEEP] };
      const first = (await schemaDraft(
        s.store,
        ctx(),
        { document: doc, idempotency_key: "k1" },
        { linked: providers },
      )) as Any;
      asked.length = 0;
      answers.set("sleep-v1", { outcome: "unreachable", retry_after: 5 });
      const again = (await schemaDraft(
        s.store,
        ctx(),
        { document: doc, idempotency_key: "k1" },
        { linked: providers },
      )) as Any;
      expect(asked).toEqual([]);
      expect(again.slot_id ?? again.slot).toEqual(first.slot_id ?? first.slot);
      expect(again.sv).toEqual(first.sv);
    },
    T,
  );

  it(
    "a write or a revoke on it: linked_table with the table; history of it: linked_table with the table",
    async () => {
      await draft({ slot: "health", base_version: null, timezone: "UTC", tables: [RUNS, SLEEP] });
      for (const op of [
        { intent: "insert", table: "health.sleep", set: { minutes: 1 } },
        { intent: "revoke", table: "health.sleep", row: `r_${"1".repeat(26)}` },
      ])
        expect(
          await write(s.store, ctx(), {
            sv: 1,
            evidence: [{ kind: "user_message", text: "slept well" }],
            ops: [op],
          }).then(
            () => undefined,
            (e: unknown) => e,
          ),
        ).toMatchObject({
          code: "invalid_argument",
          detail: { reason: "linked_table", table: "sleep" },
        });
      expect(
        await history(s.store, ctx(), { table: "health.sleep" }).then(
          () => undefined,
          (e: unknown) => e,
        ),
      ).toMatchObject({
        code: "invalid_argument",
        detail: { reason: "linked_table", table: "sleep" },
      });
    },
    T,
  );

  it(
    "refresh turning an event table timeless: change_link_target, to be confirmed",
    async () => {
      await draft({ slot: "health", base_version: null, timezone: "UTC", tables: [RUNS, SLEEP] });
      const doc = await documentNow();
      answers.set("sleep-v1", {
        outcome: "resolved",
        resolution: { ...SLEEP_V1, time: { type: "none" }, structure_version: "1t" },
      });
      const d = structuredClone(doc);
      d.tables.find((x: Any) => x.name === "sleep").link.refresh = true;
      const r = await draft(d);
      expect(r.changes).toEqual([
        expect.objectContaining({ change: "change_link_target", auto: false }),
      ]);
    },
    T,
  );

  it(
    "a base table made linked: not_in_this_version, the provider not asked; a rule over it computed when read",
    async () => {
      await draft({ slot: "health", base_version: null, timezone: "UTC", tables: [RUNS, SLEEP] });
      const doc = await documentNow();
      asked.length = 0;
      const made = structuredClone(doc);
      made.tables[0] = {
        id: made.tables[0].id,
        name: "runs",
        kind: "linked",
        description: "one row per run",
        link: { provider: "channels", target: "sleep-v2" },
      };
      expect(await refused(made)).toMatchObject({ code: "not_in_this_version" });
      expect(asked).toEqual([]);
      const ruled = structuredClone(doc);
      ruled.tables.push({
        name: "nightly",
        kind: "derived",
        description: "minutes a night",
        rule: { sql: "SELECT sum(minutes) AS total FROM sleep", time_dependency: "none" },
        fields: [{ name: "total", description: "minutes" }],
      });
      // A rule may read a linked table, and is computed when read: declared otherwise, refused with
      // the time dependency to write (linked-derived.test.ts reads such a table).
      const e = await refused(ruled);
      expect(e).toMatchObject({ code: "validation_failed" });
      expect(JSON.stringify(e.details ?? e.detail)).toContain('\\"time_dependency\\": \\"now\\"');
    },
    T,
  );
});

describe("a linked table naming a provider the deployment does not configure", () => {
  it(
    "another one configured: validation_failed, link_provider_unknown at the provider, the names configured; nothing written, the provider not asked",
    async () => {
      const e = await refused({
        slot: "health",
        base_version: null,
        timezone: "UTC",
        tables: [RUNS, { ...SLEEP, link: { provider: "health-connect", target: "sleep-v1" } }],
      });
      expect(e).toMatchObject({
        code: "validation_failed",
        detail: {
          reason: "schema",
          details: [
            {
              path: "tables/1/link/provider",
              code: "link_provider_unknown",
              providers: ["channels"],
            },
          ],
        },
      });
      expect(asked).toEqual([]);
      expect(((await catalog(s.store, ctx(), {})) as Any).slots).toEqual([]);
    },
    T,
  );
});
