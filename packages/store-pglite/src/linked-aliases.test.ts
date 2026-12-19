// A linked table's field aliases (#979; 07-schema-evolution «Changes to linked tables»; 09-event-format
// §7 «Field of a linked table»; 02-architecture «The provider of linked tables»): the provider's
// resolution may give a field aliases, under a base field's rules; they are compiled into the
// definition the log keeps, shown where a base field's are, and replay and an export's import give
// the same tables. A resolution whose aliases break those rules is the provider's defect
// (`linked_problem` `aliases`). Fictional names.

import {
  catalog,
  createOpsContext,
  createTenant,
  exportLog,
  type LinkedProvider,
  type LinkedResolution,
  LinkedResolutionMalformed,
  type LinkedResolveAnswer,
  linkedProviders,
  schemaDraft,
} from "@fluxvita/saveslot-kernel";
import { unsupportedProvider } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const SLEEP: LinkedResolution = {
  fields: [
    {
      name: "start_at",
      type: "zoned_datetime",
      description: "when the night began",
      aliases: ["入睡时间", "Bedtime"],
    },
    { name: "minutes", type: "integer", description: "how long it lasted", aliases: ["时长"] },
    { name: "score", type: "decimal", scale: 1, description: "the device's score" },
  ],
  time: { type: "event", field: "start_at" },
  structure_version: "1",
};

const answers = new Map<string, LinkedResolveAnswer>();
const provider: LinkedProvider = {
  ...unsupportedProvider(),
  resolve: async ({ target }) => answers.get(target) ?? { outcome: "not_found" },
};
const providers = linkedProviders({ channels: provider });

let s: ReusableStore;
let scratch: ReusableStore;
let spare: ReusableStore;
let minute = 0;
const NOW = () => `2026-12-07T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: NOW(),
    confirmation: null,
  });
const doc = (target: string) => ({
  slot: "health",
  base_version: null,
  timezone: "UTC",
  tables: [
    {
      name: "sleep",
      kind: "linked",
      description: "nights, from the watch",
      link: { provider: "channels", target },
    },
  ],
});
/** The event v of the last schema.compiled, and the export manifest's event_format. */
const lastCompiledV = async (): Promise<number> =>
  (
    JSON.parse(
      (await s.store.read(
        async (tx) =>
          (
            await tx.query<{ header: string }>(
              "SELECT header FROM log_events WHERE type = 'schema.compiled' ORDER BY seq DESC LIMIT 1",
            )
          ).rows[0]?.header,
      )) as string,
    ) as { v: number }
  ).v;
const exportedFormat = async (): Promise<number> => {
  const lines: string[] = [];
  await exportLog(s.store, ctx(), {}, async (l) => {
    lines.push(l);
  });
  return (JSON.parse(lines[0] as string) as { event_format: number }).event_format;
};
/** The definition the last schema.compiled logged, as logged. */
const lastCompiled = async (): Promise<Any> =>
  JSON.parse(
    (await s.store.read(
      async (tx) =>
        (
          await tx.query<{ body: string }>(
            `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'compiled'
             WHERE e.type = 'schema.compiled' ORDER BY e.seq DESC LIMIT 1`,
          )
        ).rows[0]?.body,
    )) as string,
  );
const draft = (document: unknown): Promise<Any> =>
  schemaDraft(s.store, ctx(), { document }, { linked: providers });

beforeAll(async () => {
  s = await openReusable("saveslot-linked-aliases-");
  scratch = await openReusable("saveslot-linked-aliases-scratch-");
  spare = await openReusable("saveslot-linked-aliases-spare-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  await spare?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  await scratch.reset();
  await spare.reset();
  minute = 0;
  answers.clear();
  answers.set("sleep", { outcome: "resolved", resolution: SLEEP });
  await createTenant(s.store, ctx());
}, T);

describe("a linked table's field aliases", () => {
  it(
    "compiled from the provider's resolution into the logged definition, shown by catalog, and replayed as live",
    async () => {
      await draft(doc("sleep"));
      const def = JSON.parse(
        (await s.store.read(
          async (tx) =>
            (
              await tx.query<{ body: string; header: string }>(
                `SELECT c.body, e.header FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'compiled'
                 WHERE e.type = 'schema.compiled' ORDER BY e.seq DESC LIMIT 1`,
              )
            ).rows[0]?.body,
        )) as string,
      ) as Any;
      // Compiler 4, and the event at v = 4: event format version 3 (09 §1.7, §5.5), which an
      // export's manifest says.
      expect(def.compiler).toBe(4);
      expect(await lastCompiledV()).toBe(4);
      expect(await exportedFormat()).toBe(3);
      const fields = def.tables.find((t: Any) => t.name === "sleep").fields;
      expect(fields.map((f: Any) => [f.name, f.aliases])).toEqual([
        ["start_at", ["入睡时间", "Bedtime"]],
        ["minutes", ["时长"]],
        ["score", undefined],
      ]);
      // Shown where a base field's are.
      const described = (await catalog(s.store, ctx(), {
        level: "table",
        tables: ["sleep"],
      })) as Any;
      const shown = JSON.stringify(described);
      for (const a of ["入睡时间", "Bedtime", "时长"]) expect(shown).toContain(a);
      // Replayed from empty, and exported then imported: the same tables.
      await replaysAsLive(s.store, scratch, spare, { exportedAt: NOW() });
    },
    T,
  );

  it(
    "a linked table whose fields have no aliases: compiler 3, v = 3, an export at event format 2, as before",
    async () => {
      answers.set("plain", {
        outcome: "resolved",
        resolution: { ...SLEEP, fields: SLEEP.fields.map(({ aliases: _, ...f }) => f) },
      });
      await draft(doc("plain"));
      expect(await lastCompiledV()).toBe(3);
      expect(await exportedFormat()).toBe(2);
    },
    T,
  );

  it(
    "refresh with only aliases or descriptions changed: change_aliases / change_description on the field, no re-point; aliases gone: v = 3",
    async () => {
      await draft(doc("sleep"));
      const now = async (): Promise<Any> =>
        ((await catalog(s.store, ctx(), { level: "schema", slot: "health" })) as Any).document;
      const refreshed = async () => {
        const d = structuredClone(await now());
        const t = d.tables.find((x: Any) => x.name === "sleep");
        t.link = { ...t.link, refresh: true };
        return draft(d);
      };
      const fieldOf = async (name: string) =>
        (await now()).tables
          .find((x: Any) => x.name === "sleep")
          .fields.find((f: Any) => f.name === name);
      // One field's aliases changed, another's description: two field changes, nothing else.
      const changed = structuredClone(SLEEP) as Any;
      changed.fields[0].aliases = ["入睡时间"];
      changed.fields[1].description = "minutes asleep";
      answers.set("sleep", { outcome: "resolved", resolution: changed });
      const r = await refreshed();
      expect(r.outcome).toBe("applied");
      expect(r.changes.map((c: Any) => c.change).sort()).toEqual([
        "change_aliases",
        "change_description",
      ]);
      for (const c of r.changes)
        expect(c, c.change).toMatchObject({ auto: true, target: { field: expect.any(String) } });
      expect(await lastCompiledV()).toBe(4);
      expect((await fieldOf("start_at")).aliases).toEqual(["入睡时间"]);
      expect((await fieldOf("minutes")).description).toBe("minutes asleep");
      // Aliases gone, [] on one field as none: change_aliases, and the event back at v = 3.
      const bare = structuredClone(changed) as Any;
      bare.fields[0].aliases = [];
      delete bare.fields[1].aliases;
      answers.set("sleep", { outcome: "resolved", resolution: bare });
      const back = await refreshed();
      expect(back.changes.map((c: Any) => c.change)).toEqual(["change_aliases", "change_aliases"]);
      expect(await lastCompiledV()).toBe(3);
      expect((await fieldOf("start_at")).aliases).toBeUndefined();
      // [] from the provider leaves no aliases key in the logged definition (0.4 refuses the key).
      const logged = (await lastCompiled()).tables.find((x: Any) => x.name === "sleep");
      for (const f of logged.fields) expect(Object.keys(f), f.name).not.toContain("aliases");
      await replaysAsLive(s.store, scratch, spare, { exportedAt: NOW() });
    },
    T,
  );

  it(
    "without aliases anywhere: a refresh changing a field's description is change_description at v = 3",
    async () => {
      // The decision record: a linked field's change_description needs no new v; 0.4 takes it.
      const plain = structuredClone(SLEEP) as Any;
      for (const f of plain.fields) delete f.aliases;
      answers.set("sleep", { outcome: "resolved", resolution: plain });
      await draft(doc("sleep"));
      expect(await lastCompiledV()).toBe(3);
      const d = structuredClone(
        ((await catalog(s.store, ctx(), { level: "schema", slot: "health" })) as Any).document,
      );
      const t = d.tables.find((x: Any) => x.name === "sleep");
      t.link = { ...t.link, refresh: true };
      const changed = structuredClone(plain);
      changed.fields[1].description = "minutes asleep";
      answers.set("sleep", { outcome: "resolved", resolution: changed });
      const r = await draft(d);
      expect(r.changes.map((c: Any) => c.change)).toEqual(["change_description"]);
      expect(await lastCompiledV()).toBe(3);
      expect((await lastCompiled()).compiler).toBe(3);
      expect(await exportedFormat()).toBe(2);
      await replaysAsLive(s.store, scratch, spare, { exportedAt: NOW() });
    },
    T,
  );

  it(
    "refresh with only the structure version changed: re-pointed as before (change_link_target), the new version taken",
    async () => {
      await draft(doc("sleep"));
      const now = async (): Promise<Any> =>
        ((await catalog(s.store, ctx(), { level: "schema", slot: "health" })) as Any).document;
      const d = structuredClone(await now());
      const t = d.tables.find((x: Any) => x.name === "sleep");
      t.link = { ...t.link, refresh: true };
      answers.set("sleep", {
        outcome: "resolved",
        resolution: { ...SLEEP, structure_version: "2" },
      });
      const r = await draft(d);
      expect(r.outcome).toBe("applied");
      expect(r.changes.map((c: Any) => c.change)).toEqual(["change_link_target"]);
      const logged = (await lastCompiled()).tables.find((x: Any) => x.name === "sleep");
      expect(logged.link.structure_version).toBe("2");
    },
    T,
  );

  it(
    "a resolution whose aliases break a field's rules: the provider's defect, linked_problem aliases, nothing logged",
    async () => {
      const broken: unknown[][] = [
        Array.from({ length: 9 }, (_, i) => `a${i}`),
        [""],
        ["a\u0007b"],
        [" spaced"],
        ["Same", "same"],
        ["minutes"],
        ["x".repeat(65)],
        ["é"],
        [3],
      ];
      for (const aliases of broken) {
        const fields = SLEEP.fields.map((f, i) =>
          i === 0 ? { ...f, aliases: aliases as string[] } : f,
        );
        answers.set("bad", { outcome: "resolved", resolution: { ...SLEEP, fields } });
        const before = await s.store.read(
          async (tx) =>
            (await tx.query<{ n: unknown }>("SELECT count(*) AS n FROM log_events")).rows[0]?.n,
        );
        const e = await draft(doc("bad")).then(
          () => undefined,
          (x: unknown) => x,
        );
        expect(e, JSON.stringify(aliases)).toBeInstanceOf(LinkedResolutionMalformed);
        expect((e as LinkedResolutionMalformed).problem, JSON.stringify(aliases)).toBe("aliases");
        const after = await s.store.read(
          async (tx) =>
            (await tx.query<{ n: unknown }>("SELECT count(*) AS n FROM log_events")).rows[0]?.n,
        );
        expect(Number(after)).toBe(Number(before));
      }
    },
    T,
  );
});

describe("a linked table's display name (07 «Display names»)", () => {
  it(
    "on the table, by the draft: compiler 5, v = 5, an export at event format 4, replayed and imported as live",
    async () => {
      const labelled = doc("sleep") as Any;
      labelled.tables[0].label = { "zh-CN": "睡眠", en: "Sleep" };
      await draft(labelled);
      const def = await lastCompiled();
      expect(def.compiler).toBe(5);
      expect(def.tables[0].label).toEqual({ "zh-CN": "睡眠", en: "Sleep" });
      // Its fields' are the provider's, and this version has none.
      for (const f of def.tables[0].fields) expect(f).not.toHaveProperty("label");
      expect(await lastCompiledV()).toBe(5);
      expect(await exportedFormat()).toBe(4);
      await replaysAsLive(s.store, scratch, spare, { exportedAt: NOW() });
    },
    T,
  );

  it(
    "changed on the table: change_labels, automatic, no re-point; written on a field: linked_structure",
    async () => {
      await draft(doc("sleep"));
      const now = ((await catalog(s.store, ctx(), { level: "schema", slot: "health" })) as Any)
        .document;
      now.tables[0].label = { en: "Sleep" };
      const r = await draft(now);
      expect(r.changes.map((c: Any) => [c.change, c.auto])).toEqual([["change_labels", true]]);
      const next = ((await catalog(s.store, ctx(), { level: "schema", slot: "health" })) as Any)
        .document;
      next.tables[0].fields[0].label = { en: "Bedtime" };
      await expect(draft(next)).rejects.toMatchObject({
        code: "validation_failed",
        detail: { details: [{ path: "tables/0/fields", code: "linked_structure" }] },
      });
    },
    T,
  );
});
