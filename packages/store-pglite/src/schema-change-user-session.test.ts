// A schema change only the user session confirms, by the slot policy's `user_session_only`
// (decision record schema-change-confirm-by-user-session.md §3, §5; 04-contract §6; 09 §5.4
// `slot.policy_set` at v = 4): once a user session sets it, a connection's `confirm` of a
// `schema_change` item is `insufficient_scope` whoever proposed it, the item's detail lists
// `confirm` in `user_session_only`, `reject` stays open; the default `[]` changes nothing. Through
// the real draft and resolve paths. Fictional IDs and names.

import {
  catalog,
  createOpsContext,
  createTenant,
  exportLog,
  type LinkedProvider,
  linkedProviders,
  pending,
  policyGet,
  policySet,
  resolve,
  schemaDraft,
} from "@fluxvita/saveslot-kernel";
import { registerActors, unsupportedProvider } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"9".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const A = `ci_${"2".repeat(26)}`;
const B = `ci_${"3".repeat(26)}`;
const ONLY = [{ type: "schema_change", decision: "confirm" }];

const table = (name: string) => ({
  name,
  kind: "base",
  description: `the ${name}`,
  time: { type: "none" },
  fields: [{ name: "b", type: "text", required: true, description: "the note" }],
});

/** A provider of one linked table, `watch/sleep`, for the drop of a linked table. */
const provider: LinkedProvider = {
  ...unsupportedProvider(),
  resolve: async ({ target }) =>
    target === "watch/sleep"
      ? {
          outcome: "resolved",
          resolution: {
            fields: [{ name: "minutes", type: "integer", description: "how long" }],
            time: { type: "none" },
            structure_version: "1",
          },
        }
      : { outcome: "not_found" },
};
const providers = linkedProviders({ channels: provider });

let s: ReusableStore;
let scratch: ReusableStore;
let spare: ReusableStore;
let minute = 0;
const NOW = () =>
  `2026-12-16T0${Math.floor(++minute / 60) % 10}:${String(minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = (actor: string = USER) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: NOW(),
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const thrown = async (f: () => Promise<unknown>): Promise<Any> => {
  try {
    await f();
  } catch (e) {
    const x = e as { code?: string; detail?: Record<string, unknown> };
    if (x.code === undefined) throw e;
    return { code: x.code, ...(x.detail ?? {}) };
  }
  return undefined;
};
const set = (params: Record<string, unknown>): Promise<Any> =>
  policySet(s.store, ctx(), { slot: "ledger", ...params });
/** A draft dropping `other`, by `actor`: pending as a `schema_change` item. */
async function dropOther(actor: string): Promise<{ id: string; item_ver: string }> {
  const now = ((await catalog(s.store, ctx(actor), { level: "schema", slot: "ledger" })) as Any)
    .document;
  const d = (await schemaDraft(s.store, ctx(actor), {
    document: {
      ...now,
      tables: now.tables.filter((t: Any) => t.name !== "other"),
      drop_tables: ["other"],
    },
  })) as Any;
  expect(d.outcome).toBe("pending");
  return d.item;
}
const confirm = (item: { id: string; item_ver: string }, actor: string) =>
  resolve(s.store, ctx(actor), { id: item.id, decision: "confirm", item_ver: item.item_ver });
/** The slot's tables now. */
const tables = async (): Promise<string[]> =>
  ((await catalog(s.store, ctx(), { level: "schema", slot: "ledger" })) as Any).document.tables.map(
    (t: Any) => t.name,
  );
const lastPolicyEvent = async (): Promise<{ v: number; policy: Any }> =>
  s.store.read(async (tx) => {
    const r = (
      await tx.query<{ header: string; body: string }>(
        `SELECT e.header, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'policy'
         WHERE e.type = 'slot.policy_set' ORDER BY e.seq DESC LIMIT 1`,
      )
    ).rows[0];
    return {
      v: (JSON.parse(r?.header as string) as { v: number }).v,
      policy: JSON.parse(r?.body as string),
    };
  });
const exportedFormat = async (): Promise<number> => {
  const lines: string[] = [];
  await exportLog(s.store, ctx(), {}, async (l) => {
    lines.push(l);
  });
  return (JSON.parse(lines[0] as string) as { event_format: number }).event_format;
};

beforeAll(async () => {
  s = await openReusable("saveslot-schema-user-session-");
  scratch = await openReusable("saveslot-schema-user-session-scratch-");
  spare = await openReusable("saveslot-schema-user-session-spare-");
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
  await createTenant(s.store, ctx());
  await registerActors(s.store, [A]);
  const d = (await schemaDraft(s.store, ctx(), {
    document: {
      slot: "ledger",
      base_version: null,
      timezone: "UTC",
      tables: [table("notes"), table("other")],
    },
  })) as Any;
  expect(d.outcome).toBe("applied");
}, T);

describe("policy.set user_session_only", () => {
  it(
    "set: slot.policy_set at v = 4, policy.get gives it; [] again: v = 2, the same bytes as before; the same set: nothing appended",
    async () => {
      const before = await lastPolicyEvent();
      expect(await set({ user_session_only: ONLY })).toMatchObject({ user_session_only: ONLY });
      expect(await lastPolicyEvent()).toMatchObject({ v: 4, policy: { user_session_only: ONLY } });
      expect(await policyGet(s.store, ctx(), { slot: "ledger" })).toMatchObject({
        user_session_only: ONLY,
        policy_version: 2,
      });
      expect(await exportedFormat()).toBe(3);
      // With undo_revoke_others too: still v = 4, both keys.
      await set({ undo_revoke_others: "user_confirms" });
      expect(await lastPolicyEvent()).toMatchObject({
        v: 4,
        policy: { user_session_only: ONLY, undo_revoke_others: "user_confirms" },
      });
      // Off again: v = 3 with undo_revoke_others, then v = 2 as the policy was.
      await set({ user_session_only: [] });
      expect(await lastPolicyEvent()).toMatchObject({ v: 3, policy: { user_session_only: [] } });
      await set({ undo_revoke_others: "apply" });
      const back = await lastPolicyEvent();
      expect(back.v).toBe(2);
      const { policy_version: _a, ...was } = before.policy;
      const { policy_version: _b, ...now } = back.policy;
      expect(JSON.stringify(now)).toBe(JSON.stringify(was));
      const seq = await s.store.read(
        async (tx) => (await tx.query<{ n: string }>("SELECT count(*) AS n FROM log_events")).rows,
      );
      // Empty is left out of the policy as given (04-contract-types SlotPolicy).
      expect(await set({ user_session_only: [] })).not.toHaveProperty("user_session_only");
      expect(
        await s.store.read(
          async (tx) =>
            (await tx.query<{ n: string }>("SELECT count(*) AS n FROM log_events")).rows,
        ),
      ).toEqual(seq);
      await replaysAsLive(s.store, scratch, spare, { exportedAt: NOW() });
    },
    T,
  );

  it(
    "refused: a well-formed pair this version does not offer is not_in_this_version; any other value invalid_argument",
    async () => {
      for (const later of [
        [{ type: "awaiting_confirmation", decision: "confirm" }],
        [{ type: "conflict", decision: "take_candidate" }],
        [{ type: "deletion", decision: "cancel" }],
        [...ONLY, { type: "flagged", decision: "revoke" }],
      ]) {
        expect(
          await thrown(() => set({ user_session_only: later })),
          JSON.stringify(later),
        ).toMatchObject({ code: "not_in_this_version", param: "user_session_only" });
      }
      for (const bad of [
        {},
        "schema_change",
        [{ type: "schema_change", decision: "reject" }],
        [{ type: "conflict", decision: "keep_effective" }],
        [{ type: "conflict", decision: "confirm" }],
        [{ type: "nothing", decision: "confirm" }],
        [{ type: "schema_change", decision: "confirm", note: "x" }],
        [{ type: "schema_change" }],
        [...ONLY, ...ONLY],
      ]) {
        expect(
          await thrown(() => set({ user_session_only: bad })),
          JSON.stringify(bad),
        ).toMatchObject({ code: "invalid_argument", param: "user_session_only" });
      }
    },
    T,
  );
});

describe("a schema change under user_session_only", () => {
  it(
    "by default a connection confirms the drop it proposed, as before",
    async () => {
      const item = await dropOther(A);
      expect((await pending(s.store, ctx(A), { id: item.id })) as Any).not.toHaveProperty(
        "user_session_only",
      );
      await confirm(item, A);
      expect(await tables()).toEqual(["notes"]);
    },
    T,
  );

  it(
    "the proposer and another connection are refused, the user session confirms; the detail lists confirm for every viewer",
    async () => {
      await set({ user_session_only: ONLY });
      const item = await dropOther(A);
      for (const who of [A, B]) {
        const d = (await pending(s.store, ctx(who), { id: item.id })) as Any;
        expect(d.user_session_only, who).toEqual(["confirm"]);
        expect(d.decisions, who).toEqual(["reject"]);
        expect(await thrown(() => confirm(item, who)), who).toMatchObject({
          code: "insufficient_scope",
          required_scope: "user_session",
        });
      }
      const mine = (await pending(s.store, ctx(), { id: item.id })) as Any;
      expect(mine.user_session_only).toEqual(["confirm"]);
      expect(mine.decisions).toEqual(["confirm", "reject"]);
      expect(await tables()).toEqual(["notes", "other"]);
      await confirm(item, USER);
      expect(await tables()).toEqual(["notes"]);
      await replaysAsLive(s.store, scratch, spare, { exportedAt: NOW() });
    },
    T,
  );

  it(
    "a change that only adds, awaiting confirmation, stays the connection's to confirm: not destructive",
    async () => {
      // Adding an optional field waits once add_optional_field is out of auto_apply.
      const all = ((await policyGet(s.store, ctx(), { slot: "ledger" })) as Any).auto_apply;
      await set({
        user_session_only: ONLY,
        auto_apply: all.filter((c: string) => c !== "add_optional_field"),
      });
      const now = ((await catalog(s.store, ctx(A), { level: "schema", slot: "ledger" })) as Any)
        .document;
      const d = (await schemaDraft(s.store, ctx(A), {
        document: {
          ...now,
          tables: now.tables.map((t: Any) =>
            t.name !== "notes"
              ? t
              : { ...t, fields: [...t.fields, { name: "c", type: "text", description: "more" }] },
          ),
        },
      })) as Any;
      expect(d.outcome).toBe("pending");
      expect(d.changes.every((c: Any) => c.destructive === false)).toBe(true);
      expect(d.item).not.toHaveProperty("user_session_only");
      const detail = (await pending(s.store, ctx(A), { id: d.item.id })) as Any;
      expect(detail).not.toHaveProperty("user_session_only");
      expect(detail.decisions).toEqual(["confirm", "reject"]);
      await confirm(d.item, A);
      expect(
        (
          (await catalog(s.store, ctx(), { level: "schema", slot: "ledger" })) as Any
        ).document.tables
          .find((t: Any) => t.name === "notes")
          .fields.map((f: Any) => f.name),
      ).toEqual(["b", "c"]);
      // A drop in the same slot still waits for the user's session.
      const drop = await dropOther(A);
      expect(await thrown(() => confirm(drop, A))).toMatchObject({ code: "insufficient_scope" });
    },
    T,
  );

  it(
    "dropping a derived or a linked table, not destructive by its marker, is the user's too",
    async () => {
      // Added by the user while the policy is off: a derived table and a linked one.
      const now = ((await catalog(s.store, ctx(), { level: "schema", slot: "ledger" })) as Any)
        .document;
      const added = (await schemaDraft(
        s.store,
        ctx(),
        {
          document: {
            ...now,
            tables: [
              ...now.tables,
              {
                name: "meals",
                kind: "base",
                description: "one row per meal",
                time: { type: "event", field: "date" },
                fields: [
                  { name: "date", type: "date", required: true, description: "the day" },
                  { name: "kcal", type: "integer", required: true, description: "energy" },
                ],
              },
              {
                name: "daily",
                kind: "derived",
                description: "energy per day",
                rule: {
                  sql: "SELECT date, sum(kcal) AS total FROM meals GROUP BY date",
                  time_dependency: "bucketed",
                },
                fields: [
                  { name: "date", description: "the day" },
                  { name: "total", description: "energy that day" },
                ],
              },
              {
                name: "sleep",
                kind: "linked",
                description: "nights, from the watch",
                link: { provider: "channels", target: "watch/sleep" },
              },
            ],
          },
        },
        { linked: providers },
      )) as Any;
      expect(added.outcome).toBe("applied");
      await set({ user_session_only: ONLY });
      for (const name of ["daily", "sleep"]) {
        const doc = ((await catalog(s.store, ctx(A), { level: "schema", slot: "ledger" })) as Any)
          .document;
        const d = (await schemaDraft(
          s.store,
          ctx(A),
          {
            document: {
              ...doc,
              tables: doc.tables.filter((t: Any) => t.name !== name),
              drop_tables: [name],
            },
          },
          { linked: providers },
        )) as Any;
        expect(d.outcome, name).toBe("pending");
        expect(d.changes.find((c: Any) => c.change === "drop_table").destructive, name).toBe(false);
        expect(d.item.user_session_only, name).toEqual(["confirm"]);
        expect(await thrown(() => confirm(d.item, A)), name).toMatchObject({
          code: "insufficient_scope",
          required_scope: "user_session",
        });
        await confirm(d.item, USER);
        expect(await tables(), name).not.toContain(name);
      }
    },
    T,
  );

  it(
    "on a table never written: dropping a field, changing its type, a derived rule losing an output column are the user's; a rule gaining one is not",
    async () => {
      // A field to drop and retype, and a derived table over notes, added by the user while the
      // policy is off; then the policy on, and restructure_unused out of auto_apply so that
      // structural changes on a table never written wait.
      const doc0 = ((await catalog(s.store, ctx(), { level: "schema", slot: "ledger" })) as Any)
        .document;
      const ready = (await schemaDraft(s.store, ctx(), {
        document: {
          ...doc0,
          tables: [
            ...doc0.tables.map((t: Any) =>
              t.name !== "notes"
                ? t
                : { ...t, fields: [...t.fields, { name: "c", type: "text", description: "more" }] },
            ),
            {
              name: "counts",
              kind: "derived",
              description: "notes by text",
              rule: {
                sql: "SELECT b, count(*) AS n FROM notes GROUP BY b",
                time_dependency: "none",
              },
              fields: [
                { name: "b", description: "the note" },
                { name: "n", description: "how many" },
              ],
            },
          ],
        },
      })) as Any;
      expect(ready.outcome).toBe("applied");
      const all = ((await policyGet(s.store, ctx(), { slot: "ledger" })) as Any).auto_apply;
      await set({
        user_session_only: ONLY,
        auto_apply: all.filter((c: string) => c !== "restructure_unused"),
      });
      const doc = async (): Promise<Any> =>
        ((await catalog(s.store, ctx(A), { level: "schema", slot: "ledger" })) as Any).document;
      const draftBy = async (edit: (d: Any) => Any): Promise<Any> =>
        (await schemaDraft(s.store, ctx(A), { document: edit(await doc()) })) as Any;
      const onTable = (name: string, f: (t: Any) => Any) => (d: Any) => ({
        ...d,
        tables: d.tables.map((t: Any) => (t.name === name ? f(t) : t)),
      });
      const refused = async (what: string, d: Any) => {
        expect(d.outcome, what).toBe("pending");
        expect(d.item.user_session_only, what).toEqual(["confirm"]);
        expect(await thrown(() => confirm(d.item, A)), what).toMatchObject({
          code: "insufficient_scope",
          required_scope: "user_session",
        });
        await resolve(s.store, ctx(A), {
          id: d.item.id,
          decision: "reject",
          item_ver: d.item.item_ver,
        });
      };
      await refused(
        "drop a field",
        await draftBy(
          onTable("notes", (t) => ({
            ...t,
            fields: t.fields.filter((f: Any) => f.name !== "c"),
            drop_fields: ["c"],
          })),
        ),
      );
      await refused(
        "change a type",
        await draftBy(
          onTable("notes", (t) => ({
            ...t,
            fields: t.fields.map((f: Any) => (f.name === "c" ? { ...f, type: "integer" } : f)),
          })),
        ),
      );
      await refused(
        "a rule losing an output column",
        await draftBy(
          onTable("counts", (t) => ({
            ...t,
            rule: { ...t.rule, sql: "SELECT b FROM notes GROUP BY b" },
            fields: t.fields.filter((f: Any) => f.name !== "n"),
          })),
        ),
      );
      // A rule gaining an output column takes nothing away: the connection's to confirm.
      const gains = await draftBy(
        onTable("counts", (t) => ({
          ...t,
          rule: { ...t.rule, sql: "SELECT b, count(*) AS n, max(c) AS m FROM notes GROUP BY b" },
          fields: [...t.fields, { name: "m", description: "the last more" }],
        })),
      );
      expect(gains.outcome).toBe("pending");
      expect(gains.item).not.toHaveProperty("user_session_only");
      await confirm(gains.item, A);
    },
    T,
  );

  it(
    "fails closed: an item whose changes cannot be read is the user's",
    async () => {
      const all = ((await policyGet(s.store, ctx(), { slot: "ledger" })) as Any).auto_apply;
      await set({
        user_session_only: ONLY,
        auto_apply: all.filter((c: string) => c !== "add_optional_field"),
      });
      const now = ((await catalog(s.store, ctx(A), { level: "schema", slot: "ledger" })) as Any)
        .document;
      const d = (await schemaDraft(s.store, ctx(A), {
        document: {
          ...now,
          tables: now.tables.map((t: Any) =>
            t.name !== "notes"
              ? t
              : { ...t, fields: [...t.fields, { name: "c", type: "text", description: "more" }] },
          ),
        },
      })) as Any;
      expect(d.outcome).toBe("pending");
      expect(d.item).not.toHaveProperty("user_session_only");
      // The draft's changes block, as a store that lost it would read it.
      await s.store.write(async (tx) => {
        await tx.query(
          `UPDATE log_content SET body = '"lost"' WHERE path = 'changes' AND seq = (
             SELECT v.compiled_seq FROM schema_versions v WHERE v.draft_id = $1)`,
          [d.draft],
        );
      });
      expect(await thrown(() => confirm(d.item, A))).toMatchObject({
        code: "insufficient_scope",
        required_scope: "user_session",
      });
    },
    T,
  );

  it(
    "a connection may reject it",
    async () => {
      await set({ user_session_only: ONLY });
      const item = await dropOther(A);
      await resolve(s.store, ctx(A), { id: item.id, decision: "reject", item_ver: item.item_ver });
      expect(await tables()).toEqual(["notes", "other"]);
    },
    T,
  );

  it(
    "judged at the resolve: an item open before the key is set is refused after; with the key off again, a connection confirms",
    async () => {
      const item = await dropOther(A);
      await set({ user_session_only: ONLY });
      expect(await thrown(() => confirm(item, A))).toMatchObject({
        code: "insufficient_scope",
        required_scope: "user_session",
      });
      await set({ user_session_only: [] });
      await confirm(item, A);
      expect(await tables()).toEqual(["notes"]);
    },
    T,
  );
});
