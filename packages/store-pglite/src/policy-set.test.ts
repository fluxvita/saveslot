// `policy.set` on PGlite (04-contract §17; 09 §5.4 `slot.policy_set` at v = 2; decision record
// change-slot-policy.md §9): which drafts apply at once after the policy changed, that nothing
// earlier is judged again, the same set appending nothing, the refusals, `policy.get` and the
// catalog reading the new policy, and the log replayed from empty giving the same state. Who may call
// it (a user session only) is the service's, tested with its wiring. Fictional IDs and names.

import { createHash } from "node:crypto";
import {
  applyEvents,
  catalog,
  createOpsContext,
  createTenant,
  ImportRejected,
  importIntoStaging,
  KERNEL_TABLES,
  policyGet,
  policySet,
  readEvents,
  readTail,
  removeSlot,
  schemaDraft,
  type Tx,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { bodyOf, exportLinesOf, segmentOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore, snapshot } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

const NOTES = {
  name: "notes",
  kind: "base",
  description: "timeless notes",
  time: { type: "none" },
  fields: [{ name: "b", type: "text", required: true, description: "the note" }],
};
/** Every class, in the order 09 §5.4 lists them. */
const ALL = [
  "add_table",
  "add_derived_table",
  "add_optional_field",
  "description",
  "rename_unused",
  "loosen_constraint",
  "duplicate_keys",
  "restructure_unused",
];
const WITHOUT_OPTIONAL = ALL.filter((c) => c !== "add_optional_field");

let s: ReusableStore;
let minute = 0;
const ctx = (task: string | null = null) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-30T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const rows = async (q: string, params: unknown[] = []) =>
  (await s.store.read((tx) => tx.query(q, params as never))).rows as Record<string, unknown>[];
const tail = async () => s.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
const set = (params: unknown): Promise<Any> => policySet(s.store, ctx(), params);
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

let slotId: string;
let tableId: string;
/** The slot's notes table with an optional field `c` added: an `add_optional_field` change. */
const withField = () => ({
  slot: "ledger",
  base_version: 1,
  timezone: "Asia/Shanghai",
  tables: [
    {
      ...NOTES,
      id: tableId,
      fields: [
        { ...NOTES.fields[0], id: "f1" },
        { name: "c", type: "text", description: "more" },
      ],
    },
  ],
});
/** `ctx.policy_version` of the latest draft's head event. */
const draftPolicyVersion = async () =>
  JSON.parse(
    (
      await rows(
        `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'ctx'
         WHERE e.type = 'schema.draft_submitted' ORDER BY e.seq DESC LIMIT 1`,
      )
    )[0]?.["body"] as string,
  ).policy_version;

beforeAll(async () => {
  s = await openReusable("saveslot-policy-set-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  const d = (await schemaDraft(s.store, ctx("schema"), {
    document: { slot: "ledger", base_version: null, timezone: "Asia/Shanghai", tables: [NOTES] },
  })) as Any;
  expect(d.outcome).toBe("applied");
  slotId = (await rows("SELECT id FROM slots"))[0]?.["id"] as string;
  tableId = (await rows("SELECT table_id FROM catalog"))[0]?.["table_id"] as string;
}, T);

describe("policy.set", () => {
  it(
    "add_optional_field taken out: such a draft waits for a confirmation, judged at version 2; put back: applied at once, at version 3",
    async () => {
      expect(await set({ slot: "ledger", auto_apply: WITHOUT_OPTIONAL })).toMatchObject({
        policy_version: 2,
        auto_apply: WITHOUT_OPTIONAL,
      });
      const pending = (await schemaDraft(s.store, ctx("schema"), { document: withField() })) as Any;
      expect(pending.outcome).toBe("pending");
      expect(await draftPolicyVersion()).toBe(2);
      // The item opened then stays pending, its policy version as recorded (not judged again).
      const item = pending.item.id as string;
      expect(await set({ slot: "ledger", auto_apply: ALL })).toMatchObject({ policy_version: 3 });
      expect(await rows("SELECT state FROM pending_items WHERE id = $1", [item])).toEqual([
        { state: "open" },
      ]);
      const created = JSON.parse(
        (
          await rows(
            `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
             WHERE e.type = 'item.created' ORDER BY e.seq DESC LIMIT 1`,
          )
        )[0]?.["body"] as string,
      );
      expect(created.policy_version).toBe(2);
      // The same draft submitted again (another task, so not a repeat of the same request, 04-contract
      // `schema_draft`): judged by the new policy, applied at once.
      const again = (await schemaDraft(s.store, ctx("schema again"), {
        document: withField(),
      })) as Any;
      expect(again.outcome).toBe("applied");
      expect(await draftPolicyVersion()).toBe(3);
    },
    T,
  );

  it(
    "the new policy is what policy.get and the catalog's schema level read; one head event at v = 2",
    async () => {
      const before = await tail();
      // The initial policy: every key but the two changed is written again as it is.
      const initial = JSON.parse(
        (
          await rows(
            `SELECT c.body FROM slots s JOIN log_content c ON c.seq = s.policy_seq AND c.path = 'policy'`,
          )
        )[0]?.["body"] as string,
      );
      await set({ slot: "ledger", auto_apply: ["description", "add_table"] });
      const expected = { policy_version: 2, auto_apply: ["add_table", "description"] };
      expect(await policyGet(s.store, ctx(), { slot: "ledger" })).toMatchObject(expected);
      const c = (await catalog(s.store, ctx(), { level: "schema", slot: "ledger" })) as Any;
      expect(c.policy).toMatchObject(expected);
      const appended = await rows(
        "SELECT seq, type, op, header FROM log_events WHERE seq > $1 ORDER BY seq",
        [before],
      );
      expect(appended.map((e) => [e["type"], Number(e["op"]) === Number(e["seq"])])).toEqual([
        ["slot.policy_set", true],
      ]);
      const header = JSON.parse(appended[0]?.["header"] as string);
      expect([header.v, header.actor, "op" in header]).toEqual([2, USER, false]);
      // The whole policy, the keys not changed copied over.
      const body = (
        await rows("SELECT path, body FROM log_content WHERE seq = $1 ORDER BY path", [
          Number(appended[0]?.["seq"]),
        ])
      ).map((r) => [r["path"], JSON.parse(r["body"] as string)]);
      expect(body).toEqual([
        ["ctx", { now: expect.any(String), ruleset_version: expect.any(Number) }],
        ["policy", { ...initial, policy_version: 2, auto_apply: ["add_table", "description"] }],
      ]);
    },
    T,
  );

  it(
    "undo_revoke_others: user_confirms is written at v = 3 with the key, apply at v = 2 without it, auto_apply copied",
    async () => {
      const policyEvents = async () =>
        (
          await rows(
            `SELECT e.header, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'policy'
             WHERE e.type = 'slot.policy_set' ORDER BY e.seq`,
          )
        ).map((r) => ({
          v: JSON.parse(r["header"] as string).v,
          policy: JSON.parse(r["body"] as string),
        }));
      expect(await policyGet(s.store, ctx(), { slot: "ledger" })).toMatchObject({
        undo_revoke_others: "apply",
      });
      expect(await set({ slot: "ledger", undo_revoke_others: "user_confirms" })).toMatchObject({
        policy_version: 2,
        auto_apply: ALL,
        undo_revoke_others: "user_confirms",
      });
      // Only auto_apply given: the key is copied as it is, still at v = 3.
      await set({ slot: "ledger", auto_apply: WITHOUT_OPTIONAL });
      expect(await set({ slot: "ledger", undo_revoke_others: "apply" })).toMatchObject({
        policy_version: 4,
        auto_apply: WITHOUT_OPTIONAL,
        undo_revoke_others: "apply",
      });
      const written = await policyEvents();
      expect(written.map((e) => [e.v, e.policy.undo_revoke_others])).toEqual([
        [1, undefined],
        [3, "user_confirms"],
        [3, "user_confirms"],
        [2, undefined],
      ]);
      // Back at apply, the same bytes as a policy that never had the key.
      expect(Object.keys(written[3]?.policy)).toEqual(Object.keys(written[0]?.policy));
    },
    T,
  );

  it(
    "undo_revoke_others: the same policy as now appends nothing; neither key, or a value not known, is refused",
    async () => {
      const before = await tail();
      expect(await set({ slot: "ledger", undo_revoke_others: "apply" })).toMatchObject({
        policy_version: 1,
      });
      expect(
        await set({ slot: "ledger", auto_apply: ALL, undo_revoke_others: "apply" }),
      ).toMatchObject({ policy_version: 1 });
      expect(await tail()).toBe(before);
      expect(await thrown(() => set({ slot: "ledger" }))).toMatchObject({
        code: "invalid_argument",
        reason: "missing",
      });
      for (const v of ["user-confirms", "ask", null, true])
        expect(await thrown(() => set({ slot: "ledger", undo_revoke_others: v }))).toMatchObject({
          code: "invalid_argument",
          param: "undo_revoke_others",
        });
      expect(await tail()).toBe(before);
    },
    T,
  );

  it(
    "the same set as now: nothing appended, the policy as it is",
    async () => {
      const before = await tail();
      expect(await set({ slot: "ledger", auto_apply: [...ALL].reverse() })).toMatchObject({
        policy_version: 1,
        auto_apply: ALL,
      });
      expect(await tail()).toBe(before);
    },
    T,
  );

  it(
    "refused: an unknown or repeated class, a key this version does not change, a slot not there",
    async () => {
      const before = await tail();
      expect(
        await thrown(() => set({ slot: "ledger", auto_apply: ["add_table", "x"] })),
      ).toMatchObject({
        code: "invalid_argument",
        param: "auto_apply",
      });
      expect(
        await thrown(() => set({ slot: "ledger", auto_apply: ["add_table", "add_table"] })),
      ).toMatchObject({ code: "invalid_argument", param: "auto_apply" });
      for (const k of ["rank", "effective_value_rule", "high_impact"]) {
        expect(await thrown(() => set({ slot: "ledger", auto_apply: [], [k]: {} }))).toMatchObject({
          code: "not_in_this_version",
          param: k,
        });
      }
      expect(await thrown(() => set({ slot: "nowhere", auto_apply: [] }))).toMatchObject({
        code: "not_found",
        reason: "slot",
        param: "slot",
      });
      // A slot is named, never given by its ID: the slot's own ID names no slot.
      expect(await thrown(() => set({ slot: slotId, auto_apply: [] }))).toMatchObject({
        code: "not_found",
        reason: "slot",
        param: "slot",
      });
      expect(await tail()).toBe(before);
    },
    T,
  );

  it(
    "a slot named like a slot ID is found by its name, by policy.get and policy.set alike; another slot's ID names no slot but the one named so",
    async () => {
      // Such a name can no longer be given (10 «Names»): a slot so named is one a store holds from
      // before, made here in the slot's row as such a store would have it. `policy.get` and
      // `policy.set` take a name only (04-contract «slot»), and still find it by that name.
      const named = async (slot: string, table: string) => {
        const d = (await schemaDraft(s.store, ctx(`create ${table}`), {
          document: {
            slot: table,
            base_version: null,
            timezone: "Asia/Shanghai",
            tables: [{ ...NOTES, name: table }],
          },
        })) as Any;
        expect(d.outcome).toBe("applied");
        await s.store.write((tx) =>
          tx.query("UPDATE slots SET name = $1 WHERE id = $2", [slot, d.slot_id]),
        );
        return d.slot_id as string;
      };
      const version = async (slot: string) =>
        ((await policyGet(s.store, ctx(), { slot })) as Any).policy_version;

      // Named in the form of a slot ID, no slot's ID: get and set reach that slot.
      const idShaped = `sl_${"0".repeat(16)}`;
      const first = await named(idShaped, "jottings");
      expect(first).not.toBe(idShaped);
      expect(await set({ slot: idShaped, auto_apply: [] })).toMatchObject({
        slot: idShaped,
        policy_version: 2,
        auto_apply: [],
      });
      expect(await policyGet(s.store, ctx(), { slot: idShaped })).toMatchObject({
        policy_version: 2,
        auto_apply: [],
      });

      // Named what the ledger's ID is: the string is that slot's name for get and set alike, and the
      // ledger is not changed.
      const second = await named(slotId, "scribbles");
      expect(second).not.toBe(slotId);
      expect(await version(slotId)).toBe(1);
      expect(await set({ slot: slotId, auto_apply: ["add_table"] })).toMatchObject({
        slot: slotId,
        policy_version: 2,
        auto_apply: ["add_table"],
      });
      expect(await policyGet(s.store, ctx(), { slot: slotId })).toMatchObject({
        policy_version: 2,
        auto_apply: ["add_table"],
      });
      expect(await policyGet(s.store, ctx(), { slot: "ledger" })).toMatchObject({
        policy_version: 1,
        auto_apply: ALL,
      });
      // The policy event of the second set is on the slot named so.
      const last = await rows(
        "SELECT slot FROM log_events WHERE type = 'slot.policy_set' ORDER BY seq DESC LIMIT 1",
      );
      expect(last).toEqual([{ slot: second }]);
    },
    T,
  );

  it(
    "a slot removed, or out of the caller's range: not_found, nothing appended",
    async () => {
      const scoped = createOpsContext({
        ...JSON.parse(JSON.stringify(ctx())),
        visibility: { kind: "scoped", slots: [] },
      });
      const before = await tail();
      expect(
        await thrown(() => policySet(s.store, scoped, { slot: "ledger", auto_apply: [] })),
      ).toMatchObject({ code: "not_found", reason: "slot", param: "slot" });
      expect(await tail()).toBe(before);
      await removeSlot(s.store, ctx(), { slot_id: slotId } as never);
      const removed = await tail();
      expect(await thrown(() => set({ slot: "ledger", auto_apply: [] }))).toMatchObject({
        code: "not_found",
        reason: "slot",
        param: "slot",
      });
      expect(await tail()).toBe(removed);
    },
    T,
  );

  it(
    "a slot whose policy only was changed is still empty: it can be removed",
    async () => {
      await set({ slot: "ledger", auto_apply: [] });
      expect(await removeSlot(s.store, ctx(), { slot_id: slotId } as never)).toMatchObject({
        slot_id: slotId,
      });
    },
    T,
  );
});

/** Sets the `policy_version` of the event at `seq`'s policy block, its checksum with it. */
async function setPolicyVersion(tx: Tx, seq: number, version: number): Promise<void> {
  const body = JSON.parse(
    (
      await tx.query<{ body: string }>(
        "SELECT body FROM log_content WHERE seq = $1 AND path = 'policy'",
        [seq],
      )
    ).rows[0]?.body as string,
  );
  body.policy_version = version;
  const text = JSON.stringify(body);
  await tx.query(
    "UPDATE log_content SET body = $2, checksum = decode($3, 'hex'), checksum_text = NULL WHERE seq = $1 AND path = 'policy'",
    [seq, text, createHash("sha256").update(text).digest("hex")],
  );
}

describe("the log replayed", () => {
  /** The log copied into an empty storage, `edit` applied to its content first, then applied. */
  /** The log copied into an empty storage, `edit` made to the copy, then applied there. */
  async function replayed(edit?: (tx: Tx) => Promise<void>) {
    const replica = await openReusable("saveslot-policy-set-replica-");
    try {
      const events = await s.store.read((tx) => tx.query("SELECT * FROM log_events ORDER BY seq"));
      const content = await s.store.read((tx) =>
        tx.query("SELECT * FROM log_content ORDER BY seq, path"),
      );
      const result = await replica.store
        .write(async (tx) => {
          const insert = async (table: string, rs: readonly Record<string, unknown>[]) => {
            for (const e of rs) {
              const cols = Object.keys(e);
              await tx.query(
                `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`,
                Object.values(e) as never,
              );
            }
          };
          await insert("log_events", events.rows as never);
          await insert("log_content", content.rows as never);
          await edit?.(tx);
          const end = Number(
            (await tx.query<{ n: unknown }>("SELECT max(seq) AS n FROM log_events")).rows[0]?.n,
          );
          await applyEvents(tx, await readEvents(tx, 1, end));
          return "applied";
        })
        .catch((e: { reason?: string }) => e.reason ?? String(e));
      const kept = new Set(
        KERNEL_TABLES.filter((t) => t.class !== "materialized").map((t) => t.name),
      );
      const state = async (store: typeof s.store) => {
        const all = await store.read(snapshot);
        return Object.fromEntries(Object.entries(all).filter(([name]) => !kept.has(name)));
      };
      return {
        result,
        same:
          result === "applied" &&
          JSON.stringify(await state(replica.store)) === JSON.stringify(await state(s.store)),
      };
    } finally {
      await replica.close();
    }
  }

  it(
    "from empty: the same state as live",
    async () => {
      await set({ slot: "ledger", auto_apply: WITHOUT_OPTIONAL });
      await set({ slot: "ledger", auto_apply: ALL });
      await set({ slot: "ledger", undo_revoke_others: "user_confirms" });
      await set({ slot: "ledger", undo_revoke_others: "apply" });
      expect(await replayed()).toEqual({ result: "applied", same: true });
    },
    T,
  );

  it(
    "a change whose version does not follow the slot's: apply stops (inconsistent)",
    async () => {
      await set({ slot: "ledger", auto_apply: WITHOUT_OPTIONAL });
      const at = await tail();
      expect((await replayed((tx) => setPolicyVersion(tx, at, 9))).result).toBe("inconsistent");
    },
    T,
  );

  it(
    "a change after the slot was removed: apply stops (inconsistent)",
    async () => {
      await set({ slot: "ledger", auto_apply: WITHOUT_OPTIONAL });
      const at = await tail();
      await removeSlot(s.store, ctx(), { slot_id: slotId } as never);
      // The same change again at the log's end, at the version after it: the slot is gone.
      const result = (
        await replayed(async (tx) => {
          const end = Number(
            (await tx.query<{ n: unknown }>("SELECT max(seq) AS n FROM log_events")).rows[0]?.n,
          );
          const e = (
            await tx.query<Record<string, unknown>>("SELECT * FROM log_events WHERE seq = $1", [at])
          ).rows[0] as Record<string, unknown>;
          const header = { ...JSON.parse(e["header"] as string), seq: end + 1 };
          await tx.query(
            `INSERT INTO log_events (seq, header, header_hash_text, type, actor, at, op, slot)
             VALUES ($1, $2, $3, $4, $5, $6, $1, $7)`,
            [
              end + 1,
              JSON.stringify(header),
              "h",
              e["type"],
              e["actor"],
              e["at"],
              e["slot"],
            ] as never,
          );
          await tx.query(
            `INSERT INTO log_content (seq, path, body, checksum, checksum_text)
             SELECT $1, path, body, checksum, checksum_text FROM log_content WHERE seq = $2`,
            [end + 1, at],
          );
          await setPolicyVersion(tx, end + 1, 3);
        })
      ).result;
      expect(result).toBe("inconsistent");
    },
    T,
  );
});

// An export holding a change of the policy goes into an empty storage: the import checks each line's
// header with the same table (`headerCheck`) before it replays the events with `parseEvent`; a `v`
// that FORMAT_VERSIONS does not list for the type is refused there, as a format it does not know.
describe("export and import", () => {
  async function imported(edit?: (h: Record<string, unknown>) => void, v = 2) {
    await set(
      v === 4
        ? { slot: "ledger", user_session_only: [{ type: "schema_change", decision: "confirm" }] }
        : v === 3
          ? { slot: "ledger", undo_revoke_others: "user_confirms" }
          : { slot: "ledger", auto_apply: WITHOUT_OPTIONAL },
    );
    const lines = await s.store.read((tx) => exportLinesOf(tx));
    const last = lines.at(-1) as { h: Record<string, unknown> };
    expect([last.h["type"], last.h["v"]]).toEqual(["slot.policy_set", v]);
    edit?.(last.h);
    const staging = await openReusable("saveslot-policy-set-staging-");
    try {
      return await importIntoStaging({
        staging: staging.store,
        body: bodyOf(segmentOf(lines, { tenant: TENANT }), 999),
      }).then(
        () => "imported",
        (e: unknown) => {
          if (!(e instanceof ImportRejected)) throw e;
          return { reason: e.reason, seq: e.seq, kind: e.kind };
        },
      );
    } finally {
      await staging.close();
    }
  }

  it(
    "a change of the policy (v = 2) is imported",
    async () => {
      expect(await imported()).toBe("imported");
    },
    T,
  );

  it(
    "a change to user_confirms (v = 3) is imported",
    async () => {
      expect(await imported(undefined, 3)).toBe("imported");
    },
    T,
  );

  it(
    "a change to user_session_only (v = 4) is imported",
    async () => {
      expect(await imported(undefined, 4)).toBe("imported");
    },
    T,
  );

  it(
    "the same event at v = 5 is refused where the line is read",
    async () => {
      const r = await imported((h) => {
        h["v"] = 5;
      });
      // The import checks each line's header first (`headerCheck`, the same table): a version above
      // the ones it knows is a file a newer saveslot wrote, refused before anything is replayed.
      expect(r).toEqual({ reason: "unsupported_format", seq: await tail(), kind: "newer_version" });
    },
    T,
  );
});
