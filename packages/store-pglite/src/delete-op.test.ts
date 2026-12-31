// The `deletion_preview` and `delete` operations, the kernel's part (04-contract-types §4.7, §5.4;
// 03-deletion «What the preview and the receipt must state»; 02-architecture §8 the anchor store), on logs the write path
// makes. Fixed cases: the lunch of 09 §4.4 previewed, confirmed and read back; the order of the
// checks at confirmation (replayed, handle_expired, preview_outdated) and what outdates a preview;
// the registry entry as intent before the event and pending after; the shapes this version refuses.
// Each case that confirms ends with the log replayed into an empty storage. Fictional names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendOperation,
  CONFIRM_NOT_GIVEN,
  cancelDeletion as cancel$,
  confirmDeletion,
  createOpsContext,
  createTenant,
  type DeletionBinding,
  executeDeletion,
  history,
  type NewEvent,
  pending,
  policySet,
  previewDeletion,
  query,
  type ReadTx,
  readTail,
  reconcileLog,
  repreviewDeletion,
  resolve as resolve$,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { cancelDeletion } from "./testing/deletion.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"3".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;

const LUNCH = {
  name: "lunches",
  kind: "base",
  description: "one row per lunch",
  time: { type: "none" },
  fields: [{ name: "amount", type: "text", required: true, description: "what it cost" }],
};
/** A required field and an optional one: a row the optional one alone cannot hold up. */
const TABS = {
  name: "tabs",
  kind: "base",
  description: "one row per tab",
  time: { type: "none" },
  fields: [
    { name: "amount", type: "text", required: true, description: "what it came to" },
    { name: "note", type: "text", description: "how it was paid" },
  ],
};
const BUDGET = {
  name: "budget",
  kind: "base",
  description: "the monthly budget over time",
  time: { type: "state", granularity: "date" },
  fields: [{ name: "amount", type: "text", required: true, description: "how much" }],
};
/** Two required fields on a state table: a write giving only one cannot hold the entity up alone. */
const SHARES = {
  name: "shares",
  kind: "base",
  description: "who pays how much over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "amount", type: "text", required: true, description: "how much" },
    { name: "owner", type: "text", required: true, description: "who pays" },
  ],
};
const KEYED = {
  name: "imported",
  kind: "base",
  description: "rows from another system",
  time: { type: "none" },
  fields: [
    { name: "origin", type: "text", description: "the source system" },
    { name: "external_id", type: "text", description: "its ID there" },
    { name: "amount", type: "text", description: "what it cost" },
  ],
  external_key: ["origin", "external_id"],
};

const MEALS = {
  name: "meals",
  kind: "base",
  description: "a meal",
  time: { type: "none" },
  fields: [{ name: "name", type: "text", required: true, description: "what" }],
};
const DISHES = {
  name: "dishes",
  kind: "base",
  description: "a dish",
  time: { type: "none" },
  fields: [
    { name: "dish", type: "text", required: true, description: "what" },
    { name: "meal", type: "ref", description: "its meal", ref: { table: "meals", target: "row" } },
  ],
};
/** Rows the same by name: a second one opens a `flagged` item (04-contract §6 «flagged», `duplicate_keys`). */
const PAIRS = {
  name: "pairs",
  kind: "base",
  description: "two fields that go together",
  time: { type: "none" },
  together: [["a", "b"]],
  fields: [
    { name: "a", type: "text", required: true, description: "one" },
    { name: "b", type: "text", description: "the other" },
  ],
};
const DUPS = {
  name: "dups",
  kind: "base",
  description: "named rows",
  time: { type: "none" },
  duplicate_keys: [["name"]],
  fields: [{ name: "name", type: "text", required: true, description: "a name" }],
};

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const now = () => `2026-11-10T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const w = (ops: unknown[], evidence?: string): Promise<Any> =>
  write(s.store, ctx(), {
    sv: 1,
    ...(evidence !== undefined ? { evidence: [{ kind: "user_message", text: evidence }] } : {}),
    ops,
  });
const tail = async () => s.store.read(async (tx) => (await readTail(tx))?.seq ?? 0);
/** The external ID of the `source.recorded` whose text is `text`. */
const sourceId = (text: string) =>
  s.store.read(async (tx: ReadTx) => {
    const r = await tx.query<{ source_id: string }>(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${text}%`],
    );
    return r.rows[0]?.source_id as string;
  });
const sourceSeq = (text: string) =>
  s.store.read(async (tx: ReadTx) => {
    const r = await tx.query<{ seq: unknown }>(
      `SELECT c.seq FROM log_content c JOIN log_events e ON e.seq = c.seq
       WHERE e.type = 'source.recorded' AND c.path = 'text' AND c.body LIKE $1`,
      [`%${text}%`],
    );
    return Number(r.rows[0]?.seq);
  });
/** The open items, by ID. */
const openItems = () =>
  s.store.read(async (tx) =>
    (
      await tx.query<{ id: string }>(
        "SELECT id FROM pending_items WHERE state = 'open' ORDER BY id",
      )
    ).rows.map((x) => x.id),
  );
/** The events of operation `op` (from its head event): type, target block, `superseded_items`. */
const opEvents = (op: number) =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ seq: unknown; type: string }>(
      "SELECT seq, type FROM log_events WHERE seq = $1 OR op = $1 ORDER BY seq",
      [op],
    );
    const out: { type: string; target: unknown; superseded?: unknown }[] = [];
    for (const e of r.rows) {
      const b = await tx.query<{ path: string; body: string }>(
        "SELECT path, body FROM log_content WHERE seq = $1 AND path IN ('target', 'superseded_items') AND body IS NOT NULL",
        [Number(e.seq)],
      );
      const by = Object.fromEntries(b.rows.map((x) => [x.path, JSON.parse(x.body)]));
      out.push({
        type: e.type,
        target: by["target"],
        ...(by["superseded_items"] !== undefined ? { superseded: by["superseded_items"] } : {}),
      });
    }
    return out;
  });
const replaysTheSame = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
};
/** What a call threw, as the caller sees it. */
const thrown = async (f: () => Promise<unknown>): Promise<Any> => {
  try {
    await f();
  } catch (e) {
    return e;
  }
  return undefined;
};
const confirm = (binding: DeletionBinding, handle = "dc_test") =>
  confirmDeletion(s.store, anchor, ctx(), { binding, handle });

/** The lunch of 09 §4.4: 45, then corrected to 35. */
async function lunch() {
  const r1 = await w(
    [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
    "lunch was 45",
  );
  const row = r1.ops[0].target.row as string;
  const r2 = await w(
    [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
    "no, lunch was 35",
  );
  return { row, first: r1, second: r2 };
}

beforeAll(async () => {
  s = await openReusable("saveslot-delete-op-");
  scratch = await openReusable("saveslot-delete-op-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-delete-op-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [LUNCH, BUDGET, SHARES, KEYED, MEALS, DISHES, DUPS, PAIRS, TABS],
    },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("a preview given again by its handle: the same, or why not (04-contract «deletion_preview»)", () => {
  const thrownBy = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e as { code: string; detail: Record<string, unknown> };
    }
    return undefined;
  };

  it(
    "a preview names its slot by name, as the contract's results do",
    async () => {
      await lunch();
      const out = await previewDeletion(s.store, { sources: [await sourceId("no, lunch was 35")] });
      expect(out.preview.slot).toBe("home");
    },
    T,
  );

  it(
    "nothing changed since: the same preview and the same binding",
    async () => {
      await lunch();
      const first = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      const again = await repreviewDeletion(s.store, { binding: first.binding });
      expect(again.binding).toEqual(first.binding);
      expect(again.preview).toEqual(first.preview);
    },
    T,
  );

  it(
    "already confirmed: handle_expired (executed), with the deletion",
    async () => {
      await lunch();
      const first = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      await confirm(first.binding);
      const e = await thrownBy(repreviewDeletion(s.store, { binding: first.binding }));
      expect([e?.code, e?.detail["reason"], e?.detail["deletion"], e?.detail["param"]]).toEqual([
        "handle_expired",
        "executed",
        first.binding.deletion,
        "confirm",
      ]);
    },
    T,
  );

  it(
    "restored since the preview: handle_expired (restored)",
    async () => {
      await lunch();
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      const e = await thrownBy(
        repreviewDeletion(s.store, { binding: { ...binding, restoreCount: 1 } }),
      );
      expect([e?.code, e?.detail["reason"], e?.detail?.["param"]]).toEqual([
        "handle_expired",
        "restored",
        "confirm",
      ]);
    },
    T,
  );

  it(
    "restored and past its expiry: handle_expired (expired), the order the contract gives",
    async () => {
      await lunch();
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      const e = await thrownBy(
        repreviewDeletion(s.store, { binding: { ...binding, restoreCount: 1 }, expired: true }),
      );
      expect([e?.code, e?.detail["reason"], e?.detail?.["param"]]).toEqual([
        "handle_expired",
        "expired",
        "confirm",
      ]);
    },
    T,
  );

  it(
    "past its expiry: handle_expired (expired)",
    async () => {
      await lunch();
      const first = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      const e = await thrownBy(
        repreviewDeletion(s.store, { binding: first.binding, expired: true }),
      );
      expect([e?.code, e?.detail["reason"], e?.detail?.["param"]]).toEqual([
        "handle_expired",
        "expired",
        "confirm",
      ]);
    },
    T,
  );

  it(
    "a row it lists written since: preview_outdated, with the new preview",
    async () => {
      const { row, second } = await lunch();
      const first = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      await w(
        [
          {
            intent: "update",
            table: "lunches",
            row,
            ver: second.ops[0].ver,
            set: { amount: "36" },
          },
        ],
        "36 in fact",
      );
      const e = await thrownBy(repreviewDeletion(s.store, { binding: first.binding }));
      expect(e?.code).toBe("preview_outdated");
      expect((e?.detail["binding"] as Any)?.hash).not.toBe(first.binding.hash);
      expect(e?.detail["preview"]).toBeDefined();
    },
    T,
  );
});

describe("a preview's sources: not visible, not there or pending deletion: not_found, each with its state", () => {
  const thrownBy = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return e as { code: string; detail: Record<string, unknown> };
    }
    return undefined;
  };
  const UNKNOWN = `s_${"0".repeat(26)}`;

  it(
    "an ID no source has: unknown",
    async () => {
      await lunch();
      const e = await thrownBy(previewDeletion(s.store, { sources: [UNKNOWN] }));
      expect([e?.code, e?.detail["reason"], e?.detail["sources"]]).toEqual([
        "not_found",
        "source",
        [{ id: UNKNOWN, state: "unknown" }],
      ]);
    },
    T,
  );

  it(
    "a source in a slot the caller does not see: the same as one that is not there",
    async () => {
      await lunch();
      const id = await sourceId("no, lunch was 35");
      const scoped = {
        kind: "scoped" as const,
        slots: [{ slot: `sl_${"9".repeat(16)}` as never }],
      };
      const e = await thrownBy(previewDeletion(s.store, { sources: [id] }, { visibility: scoped }));
      expect([e?.code, e?.detail["reason"], e?.detail["sources"]]).toEqual([
        "not_found",
        "source",
        [{ id, state: "unknown" }],
      ]);
    },
    T,
  );

  it(
    "a caller that sees only some tables of the slot: the same as one that is not there",
    async () => {
      // The lunches table alone of the slot: the slot is not seen whole, and a deletion's targets
      // are wherever its sources reach in it.
      await lunch();
      const id = await sourceId("no, lunch was 35");
      const { slot, table } = await s.store.read(async (tx) => {
        const r = await tx.query<{ slot_id: string; body: string }>(
          `SELECT v.slot_id, c.body FROM schema_versions v
           JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
           WHERE v.state = 'current'`,
        );
        const x = r.rows[0] as { slot_id: string; body: string };
        const t = (JSON.parse(x.body) as { tables: { id: string; name: string }[] }).tables.find(
          (y) => y.name === "lunches",
        );
        return { slot: x.slot_id, table: t?.id as string };
      });
      const some = {
        kind: "scoped" as const,
        slots: [{ slot: slot as never, tables: [{ table: table as never }] }],
      };
      const e = await thrownBy(previewDeletion(s.store, { sources: [id] }, { visibility: some }));
      expect([e?.code, e?.detail["reason"], e?.detail["sources"]]).toEqual([
        "not_found",
        "source",
        [{ id, state: "unknown" }],
      ]);
    },
    T,
  );

  it(
    "a source a confirmed deletion still holds: pending_deletion, with the deletion",
    async () => {
      await lunch();
      const id = await sourceId("no, lunch was 35");
      const { binding } = await previewDeletion(s.store, { sources: [id] });
      const receipt = await confirm(binding);
      const e = await thrownBy(previewDeletion(s.store, { sources: [id] }));
      expect([e?.code, e?.detail["reason"], e?.detail["sources"]]).toEqual([
        "not_found",
        "source",
        [{ id, state: "pending_deletion", deletion: receipt.deletion.id }],
      ]);
    },
    T,
  );
});

describe("a slot with a derived table", () => {
  it(
    "a deletion on a table no derived table reads is previewed (the derived table has no time to read)",
    async () => {
      await schemaDraft(s.store, ctx(), {
        document: {
          slot: "sums",
          base_version: null,
          timezone: "UTC",
          tables: [
            { ...LUNCH, name: "spends" },
            { ...LUNCH, name: "asides" },
            {
              name: "spent",
              kind: "derived",
              description: "what was spent",
              rule: {
                sql: "SELECT amount AS a, count(*) AS n FROM spends GROUP BY 1",
                time_dependency: "none",
              },
              fields: [
                { name: "a", description: "the amount" },
                { name: "n", description: "how many" },
              ],
            },
          ],
        },
      });
      await w([{ intent: "insert", table: "sums.asides", set: { amount: "7" } }], "an aside of 7");
      const { preview } = await previewDeletion(s.store, {
        sources: [await sourceId("an aside of 7")],
      });
      expect(preview).toMatchObject({ slot: "sums", totals: { sources: 1, rows: 1 } });
    },
    T,
  );
});

describe("a handle a caller does not see all of: answered as one never given", () => {
  it(
    "a range naming some tables of the slot: not yet confirmed, replayed and executed alike",
    async () => {
      await lunch();
      const { slot, table } = await s.store.read(async (tx) => {
        const r = await tx.query<{ slot_id: string; body: string }>(
          `SELECT v.slot_id, c.body FROM schema_versions v
           JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
           WHERE v.state = 'current'`,
        );
        const x = r.rows[0] as { slot_id: string; body: string };
        const t = (JSON.parse(x.body) as { tables: { id: string; name: string }[] }).tables.find(
          (y) => y.name === "lunches",
        );
        return { slot: x.slot_id, table: t?.id as string };
      });
      const some = {
        kind: "scoped" as const,
        slots: [{ slot: slot as never, tables: [{ table: table as never }] }],
      };
      const notGiven = (e: Any) =>
        expect([e?.code, e?.message, e?.detail]).toEqual([
          "invalid_argument",
          CONFIRM_NOT_GIVEN,
          { reason: "malformed", param: "confirm" },
        ]);
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("lunch was 45")],
      });
      const bySome = () =>
        confirmDeletion(
          s.store,
          anchor,
          { ...ctx(), visibility: some },
          {
            binding,
            handle: "dc_some",
          },
        );
      const at = await tail();
      // Not yet confirmed: neither confirmed nor given again.
      notGiven(await thrown(bySome));
      notGiven(await thrown(() => repreviewDeletion(s.store, { binding, visibility: some })));
      expect(await tail()).toBe(at);
      // Confirmed by a caller that sees it all; then replayed, and executed, to the other.
      await confirm(binding, "dc_some");
      notGiven(await thrown(bySome));
      notGiven(await thrown(() => repreviewDeletion(s.store, { binding, visibility: some })));
    },
    T,
  );
});

describe("a deletion previewed and confirmed", () => {
  it(
    "the request key a confirmation records holds its task (04-contract «Idempotency»: caller, task, content)",
    async () => {
      const key = (seq: number) =>
        s.store.read(
          async (tx) =>
            (
              await tx.query<{ body: string }>(
                "SELECT body FROM log_content WHERE seq = $1 AND path = 'request_key'",
                [seq],
              )
            ).rows[0]?.body,
        );
      // Two deletions confirmed by the same caller with the same handle's text: only the task
      // tells their requests apart.
      await lunch();
      const one = await previewDeletion(s.store, { sources: [await sourceId("lunch was 45")] });
      const a = await confirmDeletion(
        s.store,
        anchor,
        { ...ctx(), task: "a" },
        {
          binding: one.binding,
          handle: "dc_same",
        },
      );
      const other = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      const b = await confirmDeletion(
        s.store,
        anchor,
        { ...ctx(), task: "b" },
        {
          binding: other.binding,
          handle: "dc_same",
        },
      );
      const [ka, kb] = [await key(a.seq), await key(b.seq)];
      expect(ka).toBeDefined();
      expect(kb).toBeDefined();
      expect(ka).not.toEqual(kb);
    },
    T,
  );

  it(
    "what it does not delete, the receipt's own fields, and the receipt's rows cut at 200",
    async () => {
      // A file the user sent, and 201 lunches read from it.
      await write(s.store, ctx(), {
        sv: 1,
        evidence: [
          {
            kind: "file_ref",
            name: "receipts.pdf",
            mime: "application/pdf",
            size: 10,
            sha256: "A".repeat(64),
          },
        ],
        ops: Array.from({ length: 201 }, (_, i) => ({
          intent: "insert",
          table: "lunches",
          set: { amount: String(i) },
        })),
      });
      const file = await s.store.read(
        async (tx) =>
          (
            await tx.query<{ source_id: string }>(
              "SELECT source_id FROM sources WHERE kind = 'file_ref'",
            )
          ).rows[0]?.source_id as string,
      );
      const notDeleted = [
        { kind: "external_file", sources: [file] },
        { kind: "schema_text" },
        { kind: "retained_metadata" },
        { kind: "connection_names" },
        { kind: "operation_labels" },
      ];
      const { preview, binding } = await previewDeletion(s.store, { sources: [file] });
      expect([preview.total, preview.rows.length]).toEqual([201, 201]);
      expect(preview.not_deleted).toEqual(notDeleted);
      const receipt = await confirm(binding);
      expect(receipt).toMatchObject({
        rows_total: 201,
        derived: [],
        derived_total: 0,
        retained_metadata: ["event_headers", "row_existence", "actors_and_intents"],
        not_deleted: notDeleted,
      });
      expect(receipt.rows).toHaveLength(200);
      expect("total" in receipt).toBe(false);
      // Replayed: the same, rebuilt from the event.
      const again = await confirm(binding);
      expect(again).toMatchObject({
        replayed: true,
        rows_total: 201,
        derived: [],
        derived_total: 0,
        retained_metadata: receipt.retained_metadata,
        not_deleted: notDeleted,
      });
      expect(again.rows).toHaveLength(200);
    },
    T,
  );

  it(
    "a preview of words alone: the kinds no deletion removes, no external file",
    async () => {
      await lunch();
      const { preview } = await previewDeletion(s.store, {
        sources: [await sourceId("lunch was 45")],
      });
      expect(preview.not_deleted).toEqual([
        { kind: "schema_text" },
        { kind: "retained_metadata" },
        { kind: "connection_names" },
        { kind: "operation_labels" },
      ]);
      expect(preview.total).toBe(preview.rows.length);
    },
    T,
  );

  it(
    "its task and explicit idempotency key are recorded on its event; the key used for another request is refused",
    async () => {
      const head = (seq: number) =>
        s.store.read(async (tx) => {
          const r = await tx.query<{ path: string; body: string }>(
            "SELECT path, body FROM log_content WHERE seq = $1 AND path IN ('task', 'idempotency', 'request_key')",
            [seq],
          );
          return Object.fromEntries(r.rows.map((x) => [x.path, JSON.parse(x.body)]));
        });
      await lunch();
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("lunch was 45")],
      });
      const by = (b: DeletionBinding, handle: string) =>
        confirmDeletion(
          s.store,
          anchor,
          { ...ctx(), task: "forget-lunch" },
          {
            binding: b,
            handle,
            idempotencyKey: "forget-1",
          },
        );
      const receipt = await by(binding, "dc_one");
      const blocks = await head(receipt.seq);
      expect(blocks["task"]).toBe("forget-lunch");
      expect(Object.keys(blocks).sort()).toEqual(["idempotency", "task"]);
      // The same request again: replayed.
      expect(await by(binding, "dc_one")).toMatchObject({ seq: receipt.seq, replayed: true });
      // The key for another request: refused, nothing appended.
      const other = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      const at = await tail();
      expect((await thrown(() => by(other.binding, "dc_two")))?.detail).toMatchObject({
        reason: "idempotency_key_reuse",
        param: "idempotency_key",
      });
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "a row listed whose cells the deletion leaves as they were: the receipt gives its ver as it is, and a write with it goes on",
    async () => {
      // 45, then corrected to 35; the 45's words deleted: the row is listed (the giver of its
      // existence changed), its value and its cell as they were, so no new version.
      const { row, second } = await lunch();
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("lunch was 45")],
      });
      const receipt = await confirm(binding);
      const listed = receipt.rows.find((r: Any) => r.target.row === row) as Any;
      expect(listed?.ver).toBe(second.ops[0].ver);
      const read = await query(s.store, ctx(), { table: "lunches" });
      expect(read.rows.map((x: Any) => x.ver)).toEqual([listed?.ver]);
      const r = await w(
        [{ intent: "update", table: "lunches", row, ver: listed?.ver, set: { amount: "40" } }],
        "lunch was 40",
      );
      expect(r.ops[0].fields.amount.result).toBe("applied");
    },
    T,
  );

  it(
    "the lunch of 09 §4.4: the correction's words deleted, the amount back to 45; read back as the preview said",
    async () => {
      const { row } = await lunch();
      // The first write's base event: what the amount still rests on.
      const said = await s.store.read(async (tx) => {
        const r = await tx.query<{ seq: unknown }>(
          "SELECT seq FROM log_events WHERE type = 'write.base' AND target_row = $1 ORDER BY seq LIMIT 1",
          [row],
        );
        return Number(r.rows[0]?.seq);
      });
      const { preview, binding } = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      expect(preview.totals).toEqual({ sources: 1, rows: 1, derived: 0 });
      expect(preview.rows).toEqual([
        {
          target: { table: "lunches", row },
          result: "fields_reverted",
          after: { values: { amount: "45" } },
          reverted_to: { amount: [{ value: "45", from_seq: said, reason: "later_write_removed" }] },
          basis: { amount: [said] },
        },
      ]);
      expect(binding.seq).toBe(await tail());
      const receipt = await confirm(binding);
      expect(receipt.seq).toBe(binding.seq + 1);
      expect(receipt.rows).toEqual([{ ...preview.rows[0], ver: `v${receipt.seq}.0` }]);
      expect(receipt.deletion.cancel_with).toEqual({
        op: "resolve",
        id: receipt.deletion.id,
        decision: "cancel",
      });
      // Due 24 hours after the confirmation.
      const at = await s.store.read(async (tx) => {
        const r = await tx.query<{ at: string }>("SELECT at FROM log_events WHERE seq = $1", [
          receipt.seq,
        ]);
        return r.rows[0]?.at as string;
      });
      expect(Date.parse(receipt.deletion.expires_at) - Date.parse(at)).toBe(24 * 60 * 60 * 1000);
      const read = await query(s.store, ctx(), { table: "lunches" });
      expect(read.rows.map((x: Any) => [x.row, x.values.amount, x.ver])).toEqual([
        [row, "45", `v${receipt.seq}.0`],
      ]);
      // The registry entry: pending, at the event's seq, with its sources and positions.
      const a = await anchor.read(TENANT as never);
      expect(a.deletions.map((d) => [d.deletion, d.state, d.confirmedSeq, d.sources])).toEqual([
        [receipt.deletion.id, "pending", receipt.seq, [await sourceSeq("no, lunch was 35")]],
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a state entity: the preview gives the spans after",
    async () => {
      const r1 = await w(
        [
          {
            intent: "insert",
            table: "budget",
            valid_from: "2026-10-01",
            set: { amount: "5000" },
          },
        ],
        "budget is 5000 from october",
      );
      const entity = r1.ops[0].target.entity as string;
      await w(
        [
          {
            intent: "update",
            table: "budget",
            entity,
            valid_from: "2026-11-10",
            valid_to: "2026-11-20",
            set: { amount: "4000" },
          },
        ],
        "4000 for ten days",
      );
      const { preview, binding } = await previewDeletion(s.store, {
        sources: [await sourceId("4000 for ten days")],
      });
      expect(preview.rows.map((r) => [r.result, r.after])).toEqual([
        // 5000 cut by the 4000 and whole again: re-segmented, one stretch from October.
        [
          "resegmented",
          { spans: [{ valid_from: "2026-10-01", valid_to: null, values: { amount: "5000" } }] },
        ],
      ]);
      const receipt = await confirm(binding);
      const read = await query(s.store, ctx(), { table: "budget" });
      expect(read.rows.map((x: Any) => x.ver)).toEqual([`v${receipt.seq}.0`]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a state entity on a date table: a bounded stretch after gives its last day, valid_to_inclusive",
    async () => {
      // 5000 from October, 4000 on [11-10, 11-20); deleting the 5000's words leaves only the
      // 4000, a stretch with an end: on a date table the span gives its last day too.
      const r1 = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "budget is 5000 from october",
      );
      const entity = r1.ops[0].target.entity as string;
      await w(
        [
          {
            intent: "update",
            table: "budget",
            entity,
            valid_from: "2026-11-10",
            valid_to: "2026-11-20",
            set: { amount: "4000" },
          },
        ],
        "4000 for ten days",
      );
      const { preview, binding } = await previewDeletion(s.store, {
        sources: [await sourceId("budget is 5000 from october")],
      });
      expect(preview.rows.map((r) => [r.result, r.after])).toEqual([
        [
          "resegmented",
          {
            spans: [
              {
                valid_from: "2026-11-10",
                valid_to: "2026-11-20",
                valid_to_inclusive: "2026-11-19",
                values: { amount: "4000" },
              },
            ],
          },
        ],
      ]);
      // The entity has no value before and after the 4000 any more: both stretches are listed,
      // with their cause (04-contract-types `DeletionRowResult.gaps_opened`), in the receipt too.
      const opened = [
        {
          valid: {
            valid_from: "2026-10-01",
            valid_to: "2026-11-10",
            valid_to_inclusive: "2026-11-09",
          },
          cause: "required_field_removed",
        },
        { valid: { valid_from: "2026-11-20", valid_to: null }, cause: "required_field_removed" },
      ];
      expect(preview.rows.map((r) => r.gaps_opened)).toEqual([opened]);
      const receipt = await confirm(binding);
      expect(receipt.rows.map((r) => r.gaps_opened)).toEqual([opened]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a state entity: a revoke whose end the deletion takes away extends, and the stretch it swallows is revocation_extended",
    async () => {
      // amount and owner both required. 4000 from 11-20 gives the revoke from 11-05 its end; 4500
      // from 11-20 gives only amount. Deleting the 4000's words extends the revoke for good, and
      // from 11-20 owner has nothing in effect: no value there
      // (03-deletion «Intervals that will go from having a value to having none»).
      const r1 = await w(
        [
          {
            intent: "insert",
            table: "shares",
            valid_from: "2026-10-01",
            set: { amount: "5000", owner: "Ann" },
          },
        ],
        "Ann pays 5000 from october",
      );
      const entity = r1.ops[0].target.entity as string;
      await w(
        [
          {
            intent: "update",
            table: "shares",
            entity,
            valid_from: "2026-11-20",
            set: { amount: "4000" },
          },
        ],
        "4000 from the 20th",
      );
      await w([{ intent: "revoke", table: "shares", entity, valid_from: "2026-11-05" }]);
      await w(
        [
          {
            intent: "update",
            table: "shares",
            entity,
            valid_from: "2026-11-20",
            set: { amount: "4500" },
          },
        ],
        "4500 from the 20th",
      );
      const { preview, binding } = await previewDeletion(s.store, {
        sources: [await sourceId("4000 from the 20th")],
      });
      const opened = [
        { valid: { valid_from: "2026-11-20", valid_to: null }, cause: "revocation_extended" },
      ];
      expect(preview.rows.map((r) => r.gaps_opened)).toEqual([opened]);
      const receipt = await confirm(binding);
      expect(receipt.rows.map((r) => r.gaps_opened)).toEqual([opened]);
      await replaysTheSame();
    },
    T,
  );
  it(
    "a state entity: a revoke given both ends, a write filling its hole deleted, is required_field_removed",
    async () => {
      // The revoke of 11-05..11-10 does not move: what goes is the write over that stretch, which
      // gave every required field. The revoke covered the stretch before the deletion too, so it is
      // not extended (03-deletion «Intervals that will go from having a value to having none»).
      const r1 = await w(
        [
          {
            intent: "insert",
            table: "shares",
            valid_from: "2026-10-01",
            set: { amount: "5000", owner: "Ann" },
          },
        ],
        "Ann pays 5000 from october",
      );
      const entity = r1.ops[0].target.entity as string;
      await w([
        {
          intent: "revoke",
          table: "shares",
          entity,
          valid_from: "2026-11-05",
          valid_to: "2026-11-10",
        },
      ]);
      await w(
        [
          {
            intent: "update",
            table: "shares",
            entity,
            valid_from: "2026-11-05",
            valid_to: "2026-11-10",
            set: { amount: "4500", owner: "Ann" },
          },
        ],
        "Ann pays 4500 from the 5th to the 10th",
      );
      const { preview, binding } = await previewDeletion(s.store, {
        sources: [await sourceId("Ann pays 4500 from the 5th to the 10th")],
      });
      const opened = [
        {
          valid: {
            valid_from: "2026-11-05",
            valid_to: "2026-11-10",
            valid_to_inclusive: "2026-11-09",
          },
          cause: "required_field_removed",
        },
      ];
      expect(preview.rows.map((r) => r.gaps_opened)).toEqual([opened]);
      const receipt = await confirm(binding);
      expect(receipt.rows.map((r) => r.gaps_opened)).toEqual([opened]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a revoke of the whole entity whose start came from the deleted words: the entity comes back, said in the preview and the receipt (absent_before)",
    async () => {
      const first = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "budget is 5000 from october",
      );
      const entity = (first.ops[0]?.target as { entity: string } | undefined)?.entity;
      await w(
        [
          {
            intent: "revoke",
            table: "budget",
            entity,
            ver: first.ops[0]?.ver,
            valid_from: "2026-10-01",
          },
        ],
        "no budget since october",
      );
      const { preview, binding } = await previewDeletion(s.store, {
        sources: [await sourceId("no budget since october")],
      });
      const back = [["fields_reverted", true]];
      expect(preview.rows.map((r) => [r.result, r.absent_before])).toEqual(back);
      const receipt = await confirm(binding);
      expect(receipt.rows.map((r) => [r.result, r.absent_before])).toEqual(back);
      await replaysTheSame();
    },
    T,
  );

  const october = { table: "budget", valid_from: "2026-10-01" } as const;
  /** A budget from october, then `revokes` of it, each with its own words. */
  const revokedBudget = async (revokes: readonly (readonly [Any, string])[]) => {
    const first = await w(
      [{ ...october, intent: "insert", set: { amount: "5000" } }],
      "budget is 5000 from october",
    );
    const entity = first.ops[0].target.entity as string;
    let ver = first.ops[0].ver;
    for (const [interval, words] of revokes) {
      const r = await w([{ intent: "revoke", table: "budget", entity, ver, ...interval }], words);
      ver = r.ops[0].ver;
    }
  };

  it(
    "an entity that comes back: a repeated receipt says so too (absent_before)",
    async () => {
      await revokedBudget([[{ valid_from: "2026-10-01" }, "no budget since october"]]);
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("no budget since october")],
      });
      await confirm(binding);
      const again = await confirm(binding);
      expect(again.replayed).toBe(true);
      expect(again.rows.map((r) => [r.result, r.absent_before])).toEqual([
        ["fields_reverted", true],
      ]);
    },
    T,
  );

  it.each([
    {
      name: "one of two revokes, the other still covering it",
      revokes: [
        [{ valid_from: "2026-11-01" }, "none since november"],
        [{ valid_from: "2026-10-01" }, "none since october"],
      ],
      deleted: ["none since november"],
    },
    {
      name: "the revoke together with the only value",
      revokes: [[{ valid_from: "2026-10-01" }, "none since october"]],
      deleted: ["none since october", "budget is 5000 from october"],
    },
    {
      name: "a revoke without an interval",
      revokes: [[{}, "that was not a budget"]],
      deleted: ["that was not a budget"],
    },
  ] as { name: string; revokes: [Any, string][]; deleted: string[] }[])(
    "an entity that does not come back: $name deleted: no absent_before",
    async ({ revokes, deleted }) => {
      await revokedBudget(revokes);
      const { preview, binding } = await previewDeletion(s.store, {
        sources: await Promise.all(deleted.map((x) => sourceId(x))),
      });
      expect(preview.rows.filter((r) => "absent_before" in r)).toEqual([]);
      const receipt = await confirm(binding);
      expect(receipt.rows.filter((r) => "absent_before" in r)).toEqual([]);
      const again = await confirm(binding);
      expect(again.rows.filter((r) => "absent_before" in r)).toEqual([]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "an entity there before the deletion whose value goes back to an earlier one: no absent_before",
    async () => {
      const first = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "budget is 5000 from october",
      );
      const entity = (first.ops[0]?.target as { entity: string } | undefined)?.entity;
      await w(
        [
          {
            intent: "correct",
            table: "budget",
            entity,
            valid_from: "2026-10-01",
            set: { amount: "4000" },
          },
        ],
        "it was 4000",
      );
      const { preview, binding } = await previewDeletion(s.store, {
        sources: [await sourceId("it was 4000")],
      });
      const kept = [["resegmented", false]];
      expect(preview.rows.map((r) => [r.result, "absent_before" in r])).toEqual(kept);
      const receipt = await confirm(binding);
      expect(receipt.rows.map((r) => [r.result, "absent_before" in r])).toEqual(kept);
    },
    T,
  );

  it(
    "a state entity deleted as a whole: no gaps_opened, its outcome says it",
    async () => {
      await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "budget is 5000 from october",
      );
      const { preview, binding } = await previewDeletion(s.store, {
        sources: [await sourceId("budget is 5000 from october")],
      });
      expect(preview.rows.map((r) => [r.result, "gaps_opened" in r])).toEqual([["deleted", false]]);
      const receipt = await confirm(binding);
      expect(receipt.rows.map((r) => [r.result, "gaps_opened" in r])).toEqual([["deleted", false]]);
    },
    T,
  );

  it(
    "a state entity an earlier, confirmed deletion already changed: what goes is worked out from the row as that deletion left it",
    async () => {
      // 5000 from October, 4000 on 11-10..11-20, 3000 on 12-01..12-10. The 5000's words deleted
      // and confirmed: only the 4000 and the 3000 are left. Deleting the 3000's words then opens
      // only its own stretch; the stretches the first deletion opened are not listed again. (A
      // row a deletion carried out has touched is refused, executed_deletion_on_row.)
      const r1 = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "budget is 5000 from october",
      );
      const entity = r1.ops[0].target.entity as string;
      for (const [from, to, amount, words] of [
        ["2026-11-10", "2026-11-20", "4000", "4000 for ten days"],
        ["2026-12-01", "2026-12-10", "3000", "3000 in early december"],
      ] as const) {
        await w(
          [
            {
              intent: "update",
              table: "budget",
              entity,
              valid_from: from,
              valid_to: to,
              set: { amount },
            },
          ],
          words,
        );
      }
      await confirm(
        (
          await previewDeletion(s.store, {
            sources: [await sourceId("budget is 5000 from october")],
          })
        ).binding,
      );
      const { preview, binding } = await previewDeletion(s.store, {
        sources: [await sourceId("3000 in early december")],
      });
      expect(preview.rows.map((r) => r.result)).toEqual(["resegmented"]);
      const opened = [
        {
          valid: {
            valid_from: "2026-12-01",
            valid_to: "2026-12-10",
            valid_to_inclusive: "2026-12-09",
          },
          cause: "required_field_removed",
        },
      ];
      expect(preview.rows.map((r) => r.gaps_opened)).toEqual([opened]);
      const receipt = await confirm(binding, "dc_second");
      expect(receipt.rows.map((r) => r.gaps_opened)).toEqual([opened]);
      await replaysTheSame();
    },
    T,
  );
});

describe("history changes of a deletion's operation (04-contract «The entries of changes»)", () => {
  it(
    "is given the intent the deletion wrote, deletion, when it only closes cells",
    async () => {
      // An entity whose whole existence rests on one source: revoked whole, then that source
      // deleted. The confirmation closes the entity's cells and opens none.
      const r1 = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "5000 a month from October",
      );
      const entity = r1.ops[0].target.entity as string;
      await w([{ intent: "revoke", table: "budget", entity }]);
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("5000 a month from October")],
      });
      const receipt = await confirm(binding);
      const r = (await history(s.store, ctx(), {
        mode: "changes",
        table: "budget",
        entity,
        since: 0,
      })) as Any;
      const entry = r.changes.find((c: Any) => c.seq === receipt.seq);
      expect(entry?.intent).toBe("deletion");
      // The deletion cancelled: the cells it closed come back, under deletion_cancelled.
      const { table, slot } = await compiledOf("budget");
      await cancelDeletion(s.store, {
        slot,
        table,
        row: entity,
        sources: [await sourceSeq("5000 a month from October")],
        id: receipt.deletion.id,
        actor: USER,
        now: now(),
      });
      const cancelled = await tail();
      const after = (await history(s.store, ctx(), {
        mode: "changes",
        table: "budget",
        entity,
        since: receipt.seq,
      })) as Any;
      expect(after.changes.map((c: Any) => [c.seq, c.intent])).toEqual([
        [cancelled, "deletion_cancelled"],
      ]);
    },
    T,
  );
});

describe("at confirmation: replayed, then handle_expired, then preview_outdated", () => {
  it(
    "the same handle again: known by the deletion ID it binds, the receipt again, replayed, nothing appended",
    async () => {
      await lunch();
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      const first = await confirm(binding, "dc_one");
      const at = await tail();
      const again = await confirm(binding, "dc_one");
      expect(await tail()).toBe(at);
      // The same receipt, rebuilt from the event: the rows' targets, outcomes and new `ver`; their
      // details omitted.
      const { replayed, omitted, rows, ...rest } = again;
      const {
        rows: firstRows,
        history_erased: _lost,
        history_erased_total: lost,
        history_erased_tables: _tables,
        ...firstRest
      } = first;
      // Nor the rows that lose a stretch of their history (`lists`).
      expect([replayed, omitted, lost]).toEqual([true, ["rows", "lists"], 1]);
      expect(rest).toEqual(firstRest);
      expect(rows).toEqual(
        firstRows.map((r) => ({ target: r.target, result: r.result, ver: r.ver })),
      );
      // Past the handle's expiry: still answered as a replay.
      const late = await confirmDeletion(s.store, anchor, ctx(), {
        binding,
        handle: "dc_one",
        expired: true,
      });
      expect(late.replayed).toBe(true);
      expect(late.deletion.id).toBe(first.deletion.id);
    },
    T,
  );

  it(
    "restored since the preview: handle_expired (restored), before the state is looked at",
    async () => {
      await lunch();
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      // Also outdated: the restore count is checked first.
      await w([{ intent: "insert", table: "lunches", set: { amount: "9" } }], "another lunch");
      const e = await thrown(() => confirm({ ...binding, restoreCount: 1 }));
      expect([e?.code, e?.detail?.reason, e?.detail?.["param"]]).toEqual([
        "handle_expired",
        "restored",
        "confirm",
      ]);
      expect((await anchor.read(TENANT as never)).deletions).toEqual([]);
    },
    T,
  );

  it(
    "expired and never confirmed: handle_expired (expired)",
    async () => {
      await lunch();
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      const e = await thrown(() =>
        confirmDeletion(s.store, anchor, ctx(), { binding, handle: "dc_x", expired: true }),
      );
      expect([e?.code, e?.detail?.reason, e?.detail?.["param"]]).toEqual([
        "handle_expired",
        "expired",
        "confirm",
      ]);
    },
    T,
  );

  it(
    "a source the preview lists made pending deletion by another deletion: preview_outdated, with the refusal",
    async () => {
      await lunch();
      const id = await sourceId("no, lunch was 35");
      const first = await previewDeletion(s.store, { sources: [id] });
      const second = await previewDeletion(s.store, { sources: [id] });
      await confirm(second.binding);
      const e = await thrown(() => confirm(first.binding));
      expect(e?.code).toBe("preview_outdated");
      expect(e?.detail?.preview_refused).toMatchObject({
        code: "not_found",
        reason: "source",
        sources: [{ id, state: "pending_deletion" }],
      });
    },
    T,
  );

  it(
    "a write to the listed row outdates the preview; the new preview comes with the error",
    async () => {
      const { row } = await lunch();
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      const at = await tail();
      await w(
        [{ intent: "correct", table: "lunches", row, set: { amount: "30" } }],
        "it was 30 after all",
      );
      const e = await thrown(() => confirm(binding));
      expect(e?.code).toBe("preview_outdated");
      expect(e?.detail?.binding?.hash).not.toBe(binding.hash);
      expect(e?.detail?.binding?.seq).toBeGreaterThan(at);
      expect((await anchor.read(TENANT as never)).deletions).toEqual([]);
      // The new binding confirms.
      const receipt = await confirm(e.detail.binding as DeletionBinding);
      expect(receipt.seq).toBe((e.detail.binding as DeletionBinding).seq + 1);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a write elsewhere does not outdate it",
    async () => {
      await lunch();
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      await w([{ intent: "insert", table: "lunches", set: { amount: "9" } }], "another lunch");
      const receipt = await confirm(binding);
      expect(receipt.seq).toBeGreaterThan(binding.seq + 1);
      await replaysTheSame();
    },
    T,
  );
});

describe("the registry entry", () => {
  it(
    "is written as intent before the event: when it cannot be, nothing is appended; then pending",
    async () => {
      await lunch();
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      const states: [string, number][] = [];
      const failing = (failOn: string): AnchorStore => ({
        read: (t) => anchor.read(t),
        removeDeletion: (t, d) => anchor.removeDeletion(t, d),
        putPrincipals: (t, e) => anchor.putPrincipals(t, e),
        advanceHighWater: (t, q) => anchor.advanceHighWater(t, q),
        beginRestore: (t, r) => anchor.beginRestore(t, r),
        endRestore: (t, r, h) => anchor.endRestore(t, r, h),
        beginImport: (...a) => anchor.beginImport(...a),
        endImport: (...a) => anchor.endImport(...a),
        abortImport: (...a) => anchor.abortImport(...a),
        putDeletion: async (t, entry) => {
          states.push([entry.state, entry.confirmedSeq]);
          if (entry.state === failOn) throw new Error("the anchor store is down");
          return anchor.putDeletion(t, entry);
        },
      });
      const at = await tail();
      const e = await thrown(() =>
        confirmDeletion(s.store, failing("intent"), ctx(), { binding, handle: "dc_a" }),
      );
      expect(e?.message).toBe("the anchor store is down");
      expect(await tail()).toBe(at);
      // Pending failing after the commit: the deletion stands; the entry stays intent for
      // reconciliation to settle.
      const receipt = await confirmDeletion(s.store, failing("pending"), ctx(), {
        binding,
        handle: "dc_b",
      });
      expect(states).toEqual([
        ["intent", at + 1],
        ["intent", receipt.seq],
        ["pending", receipt.seq],
      ]);
      expect((await anchor.read(TENANT as never)).deletions.map((d) => d.state)).toEqual([
        "intent",
      ]);
    },
    T,
  );
});

/** A table's compiled definition and the slot's ID, as the cancellation fixture takes them. */
const compiledOf = (name: string) =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ body: string; slot_id: string }>(
      `SELECT c.body, v.slot_id FROM schema_versions v
       JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled' WHERE v.state = 'current'`,
    );
    const tables = JSON.parse(r.rows[0]?.body as string).tables as Any[];
    return { table: tables.find((t) => t.name === name), slot: r.rows[0]?.slot_id as string };
  });

describe("a row earlier deletions touched", () => {
  it(
    "an awaiting item the pending deletion opened, superseded by the next when its write takes effect",
    async () => {
      // #1 5000 from 10-01; #2 4000 on [11-10, 11-20); #3 3000 on [09-01, 12-01), having seen #1:
      // a candidate against #2. A deletes #2's words: #3 awaits (it fills the stretch before
      // 10-01), in an item A opens. B, with A pending, deletes #1's words: no change point is left
      // for #3 to erase, it takes effect, and A's item is superseded.
      const r1 = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "budget is 5000 from october",
      );
      const entity = r1.ops[0].target.entity as string;
      const ver = r1.ops[0].ver;
      await w(
        [
          {
            intent: "update",
            table: "budget",
            entity,
            ver,
            valid_from: "2026-11-10",
            valid_to: "2026-11-20",
            set: { amount: "4000" },
          },
        ],
        "4000 for ten days",
      );
      await w(
        [
          {
            intent: "update",
            table: "budget",
            entity,
            ver,
            valid_from: "2026-09-01",
            valid_to: "2026-12-01",
            set: { amount: "3000" },
          },
        ],
        "3000 from september",
      );
      const a = await previewDeletion(s.store, { sources: [await sourceId("4000 for ten days")] });
      const first = await confirm(a.binding);
      const opened = first.now_awaiting[0]?.item.id as string;
      expect(await openItems()).toEqual([opened]);
      const b = await previewDeletion(s.store, {
        sources: [await sourceId("budget is 5000 from october")],
      });
      expect(b.preview.superseded.map((x) => x.item)).toEqual([opened]);
      expect(b.preview.now_effective.map((x) => [x.item, x.item_becomes])).toEqual([
        [opened, "superseded"],
      ]);
      await confirm(b.binding, "dc_b");
      expect(await openItems()).toEqual([]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "deleted, the deletion cancelled, deleted again: as if only the second",
    async () => {
      const { row } = await lunch();
      const second = await sourceId("lunch was 45");
      const only = await previewDeletion(s.store, { sources: [second] });
      const a = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      const first = await confirm(a.binding);
      const { table, slot } = await compiledOf("lunches");
      await cancelDeletion(s.store, {
        slot,
        table,
        row,
        sources: [await sourceSeq("no, lunch was 35")],
        id: first.deletion.id,
        actor: USER,
        now: now(),
      });
      const b = await previewDeletion(s.store, { sources: [second] });
      expect(b.preview.rows).toEqual(only.preview.rows);
      const receipt = await confirm(b.binding, "dc_b");
      const positions = await s.store.read(async (tx) => {
        const r = await tx.query<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'",
          [receipt.seq],
        );
        return JSON.parse(r.rows[0]?.body ?? "[]") as { seq: number }[];
      });
      // Of the earlier events, only what rests on the words deleted: the cancelled deletion's
      // result carrying #1's 45 (09 §3.5 rule 1), though its blocks count for nothing else.
      expect(
        positions
          .filter((p) => p.seq >= first.seq && p.seq < receipt.seq)
          .map((p) => [p.seq, (p as { path?: string }).path]),
      ).toEqual([[first.seq, "results/0/fields/f1/0"]]);
      const read = await query(s.store, ctx(), { table: "lunches" });
      expect(read.rows.map((x: Any) => x.values.amount)).toEqual(["35"]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a cancelled deletion's restatement as dropped does not count for the next deletion",
    async () => {
      // #1 45; #2 35; #3 45 again, having seen #2. A deletes #2's words: #3 a no-op, restated as
      // dropped; cancelled: #3 back, not restated (09 §5.9 rule 3 takes interval blocks only). B
      // deletes #1's words: #3 is as the log last gave it before A, not restated.
      const { row, second } = await lunch();
      const third = await w(
        [
          {
            intent: "correct",
            table: "lunches",
            row,
            ver: second.ops[0].ver,
            set: { amount: "45" },
          },
        ],
        "back to 45",
      );
      const a = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      const first = await confirm(a.binding);
      const thirdBase = await s.store.read(async (tx) => {
        const r = await tx.query<{ seq: unknown }>(
          "SELECT seq FROM log_events WHERE type = 'write.base' AND op = $1",
          [third.seq],
        );
        return Number(r.rows[0]?.seq);
      });
      const restatedIn = (seq: number) =>
        s.store.read(async (tx) =>
          (
            await tx.query<{ body: string }>(
              "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'restated/%' AND body IS NOT NULL",
              [seq],
            )
          ).rows.map((x) => JSON.parse(x.body) as { event: number; status: string }),
        );
      expect((await restatedIn(first.seq)).filter((x) => x.event === thirdBase)).toEqual([
        expect.objectContaining({ event: thirdBase, status: "dropped" }),
      ]);
      const { table, slot } = await compiledOf("lunches");
      await cancelDeletion(s.store, {
        slot,
        table,
        row,
        sources: [await sourceSeq("no, lunch was 35")],
        id: first.deletion.id,
        actor: USER,
        now: now(),
      });
      const b = await previewDeletion(s.store, { sources: [await sourceId("lunch was 45")] });
      const receipt = await confirm(b.binding, "dc_b");
      expect((await restatedIn(receipt.seq)).filter((x) => x.event === thirdBase)).toEqual([]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "another deletion of the row cancelled since the preview: preview_outdated",
    async () => {
      const { row } = await lunch();
      const a = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      const first = await confirm(a.binding);
      const b = await previewDeletion(s.store, { sources: [await sourceId("lunch was 45")] });
      const { table, slot } = await compiledOf("lunches");
      await cancelDeletion(s.store, {
        slot,
        table,
        row,
        sources: [await sourceSeq("no, lunch was 35")],
        id: first.deletion.id,
        actor: USER,
        now: now(),
      });
      const e = await thrown(() => confirm(b.binding, "dc_b"));
      expect(e?.code).toBe("preview_outdated");
    },
    T,
  );

  it(
    "deleted again while the first is pending: the event with it, the positions without it",
    async () => {
      // #1 45 (lunch was 45), #2 35 (no, lunch was 35). A deletes #2's words: 45. B, with A
      // pending, deletes #1's: nothing is left, the row deleted. B's event is worked out with A
      // pending; its list of positions is its own: not the blocks only A's words give.
      const { row } = await lunch();
      const a = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      const first = await confirm(a.binding);
      const b = await previewDeletion(s.store, { sources: [await sourceId("lunch was 45")] });
      expect(b.preview.rows.map((x) => [x.target, x.result])).toEqual([
        [{ table: "lunches", row }, "deleted"],
      ]);
      const second = await confirm(b.binding, "dc_b");
      const read = await query(s.store, ctx(), { table: "lunches" });
      expect(read.rows).toEqual([]);
      const positionsOf = (seq: number) =>
        s.store.read(async (tx) => {
          const r = await tx.query<{ body: string }>(
            "SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'",
            [seq],
          );
          return JSON.parse(r.rows[0]?.body ?? "[]") as { seq: number; path: string }[];
        });
      const aWords = await sourceSeq("no, lunch was 35");
      expect((await positionsOf(first.seq)).some((p) => p.seq === aWords)).toBe(true);
      expect((await positionsOf(second.seq)).some((p) => p.seq === aWords)).toBe(false);
      await replaysTheSame();
    },
    T,
  );
});

describe("the shapes this version refuses, before anything is appended", () => {
  const refusedAs = async (sources: string[], kind: string) => {
    const at = await tail();
    const e = await thrown(() => previewDeletion(s.store, { sources }));
    expect([e?.code, e?.detail?.reason, e?.detail?.kind]).toEqual([
      "internal",
      "not_implemented",
      kind,
    ]);
    expect(await tail()).toBe(at);
  };

  /** The lunch, its correction's words deleted (pending): the row at 45. */
  const lunchDeletedOnce = async () => {
    const l = await lunch();
    const { binding } = await previewDeletion(s.store, {
      sources: [await sourceId("no, lunch was 35")],
    });
    const first = await confirm(binding);
    const [read] = (await query(s.store, ctx(), { table: "lunches" })).rows as Any[];
    expect(read.values.amount).toBe("45");
    return { ...l, first, ver: read.ver };
  };

  /**
   * The budget's awaiting item a deletion opens: #1 5000 from 10-01; #2 4000 on [11-10, 11-20);
   * #3 3000 on [09-01, 12-01), having seen #1, a candidate against #2. Deleting #2's words leaves
   * #3 awaiting, in an item the deletion opens; the entity is affected by that pending deletion.
   */
  const budgetAwaiting = async () => {
    const r1 = await w(
      [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
      "budget is 5000 from october",
    );
    const entity = r1.ops[0].target.entity as string;
    const ver = r1.ops[0].ver;
    const span = (from: string, to: string, amount: string) => ({
      intent: "update",
      table: "budget",
      entity,
      ver,
      valid_from: from,
      valid_to: to,
      set: { amount },
    });
    await w([span("2026-11-10", "2026-11-20", "4000")], "4000 for ten days");
    await w([span("2026-09-01", "2026-12-01", "3000")], "3000 from september");
    const { binding } = await previewDeletion(s.store, {
      sources: [await sourceId("4000 for ten days")],
    });
    const receipt = await confirm(binding);
    const opened = receipt.now_awaiting[0]?.item as { id: string; item_ver: string };
    expect(await openItems()).toEqual([opened.id]);
    return { entity, span, receipt, opened };
  };

  it(
    "an awaiting item a deletion opened, in its grace period, with the source table holding the entity otherwise: a write on it is refused, the entity read on the replay held to that table",
    async () => {
      const { entity, span } = await budgetAwaiting();
      // The reading as given refuses this entity (an item the deletion opened), so it is read on
      // the pending deletion's replay; the store holds one of its items otherwise, as one an earlier
      // version wrote can: the row waits for the deletion (03-deletion «Cancelling a deletion and
      // the grace period»).
      await s.store.write((tx) =>
        tx.query(
          `UPDATE base_sources SET status = 'candidate' WHERE ctid = (
             SELECT ctid FROM base_sources WHERE row_id = $1 AND n = 0 AND status = 'applied'
             ORDER BY event_seq LIMIT 1)`,
          [entity] as never,
        ),
      );
      const [row]: Any = (await query(s.store, ctx(), { table: "budget" })).rows;
      const at = await tail();
      const e = await thrown(() =>
        w([{ ...span("2026-12-05", "2026-12-10", "1"), ver: row?.ver }], "one in december"),
      );
      expect({ code: e?.code, reason: e?.detail?.reason, message: e?.message }).toEqual({
        code: "invalid_argument",
        reason: "pending_deletion_target",
        message: expect.stringContaining("still in its grace period"),
      });
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "an awaiting item a deletion opened, in its grace period: no decision (pending_deletion_target), blocked in its detail and the list",
    async () => {
      const { entity, span, receipt, opened } = await budgetAwaiting();
      const pendingTarget = {
        code: "invalid_argument",
        reason: "pending_deletion_target",
        param: "id",
        target: { table: "home.budget", entity },
        deletions: [receipt.deletion.id],
        expires_at: receipt.deletion.expires_at,
      };
      const refusedAs = async (f: () => Promise<unknown>, want: Record<string, unknown>) => {
        const at = await tail();
        const e = await thrown(f);
        expect({ code: e?.code, ...e?.detail }).toEqual(want);
        expect(await tail()).toBe(at);
      };
      // Any decision, before the item version and the decision are checked (04-contract `resolve`
      // step 3): an old version, a decision the item does not take.
      for (const [decision, item_ver] of [
        ["confirm", opened.item_ver],
        ["reject", opened.item_ver],
        ["confirm", `iv_${opened.id.slice(3)}.1.0`],
        ["keep", opened.item_ver],
      ] as const) {
        await refusedAs(
          () => resolve$(s.store, ctx(), { id: opened.id, item_ver, decision }),
          pendingTarget,
        );
      }
      // Its detail: no decision, the reason and the latest due; the list marks it.
      const detail: Any = await pending(s.store, ctx(), { id: opened.id });
      expect([detail.decisions, detail.blocked]).toEqual([
        [],
        {
          reason: "pending_deletion",
          deletions: [receipt.deletion.id],
          expires_at: receipt.deletion.expires_at,
        },
      ]);
      const list: Any = await pending(s.store, ctx(), {});
      expect(list.items.map((x: Any) => [x.id, x.blocked])).toEqual(
        expect.arrayContaining([[opened.id, true]]),
      );
      // A write on the entity outside the item, at its current version: judged on the state the
      // deletion leaves, applied (as the reference evaluator has it); the item stays open.
      const [row]: Any = (await query(s.store, ctx(), { table: "budget" })).rows;
      const at = await tail();
      const r: Any = await w(
        [{ ...span("2026-12-05", "2026-12-10", "1"), ver: row?.ver }],
        "one in december",
      );
      expect(r.ops[0].fields.amount.map((x: Any) => x.result)).toEqual(["applied"]);
      expect(await tail()).toBeGreaterThan(at);
      expect(await openItems()).toEqual([opened.id]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "an undo on a row a pending deletion affects: pending_deletion_target, the whole request with it",
    async () => {
      const { row, ver, second, first } = await lunchDeletedOnce();
      const at = await tail();
      const e = await thrown(() =>
        w(
          [
            { intent: "insert", table: "lunches", set: { amount: "12" } },
            { table: "lunches", row, ver, revert: { undo: second.seq } },
          ],
          "another lunch, and undo the 35",
        ),
      );
      expect({ code: e?.code, ...e?.detail }).toEqual({
        code: "invalid_argument",
        reason: "pending_deletion_target",
        param: "ops/1",
        target: { table: "home.lunches", row },
        deletions: [first.deletion.id],
        expires_at: first.deletion.expires_at,
      });
      expect(await tail()).toBe(at);
      expect((await query(s.store, ctx(), { table: "lunches" })).rows).toHaveLength(1);
    },
    T,
  );

  it(
    "rows no pending deletion affects: an undo and a decision as usual, nothing blocked",
    async () => {
      await lunchDeletedOnce();
      // Another lunch: 20, corrected to 25, and to 30 by a writer who had seen only the 20 (a
      // candidate against the 25).
      const o1 = await w([{ intent: "insert", table: "lunches", set: { amount: "20" } }], "20");
      const other = o1.ops[0].target.row as string;
      const o2 = await w(
        [{ intent: "correct", table: "lunches", row: other, set: { amount: "25" } }],
        "25",
      );
      await w(
        [
          {
            intent: "correct",
            table: "lunches",
            row: other,
            ver: o1.ops[0].ver,
            set: { amount: "30" },
          },
        ],
        "30",
      );
      const [item] = await openItems();
      // The conflict, not blocked (the deletion's own item is listed too, by type `deletion`).
      const list: Any = await pending(s.store, ctx(), { type: "conflict" });
      expect(list.items.map((x: Any) => [x.id, x.blocked])).toEqual([[item, undefined]]);
      const detail: Any = await pending(s.store, ctx(), { id: item });
      expect([detail.blocked, detail.decisions.length > 0]).toEqual([undefined, true]);
      const took: Any = await resolve$(s.store, ctx(), {
        id: item,
        item_ver: detail.item_ver,
        decision: "take_candidate",
      });
      expect(took.replayed).not.toBe(true);
      const read: Any = await query(s.store, ctx(), { table: "lunches" });
      const ver = read.rows.find((x: Any) => x.row === other)?.ver;
      await w([{ table: "lunches", row: other, ver, revert: { undo: o2.seq } }], "undo the 25");
    },
    T,
  );

  it(
    "a deletion cancelled: its rows are no longer blocked, an undo goes through",
    async () => {
      const { row, ver, second, first } = await lunchDeletedOnce();
      const { table, slot } = await compiledOf("lunches");
      await cancelDeletion(s.store, {
        slot,
        table,
        row,
        sources: [await sourceSeq("no, lunch was 35")],
        id: first.deletion.id,
        actor: USER,
        now: now(),
      });
      const at = await tail();
      await w([{ table: "lunches", row, ver, revert: { undo: second.seq } }], "undo the 35");
      expect(await tail()).toBeGreaterThan(at);
    },
    T,
  );

  it(
    "the deletion's own item is not held by step 3",
    async () => {
      const { first } = await lunchDeletedOnce();
      const e = await thrown(() =>
        resolve$(s.store, ctx(), {
          id: first.deletion.id,
          item_ver: first.deletion.item_ver,
          decision: "cancel",
        }),
      );
      expect(e?.detail?.reason).not.toBe("pending_deletion_target");
    },
    T,
  );

  // Any operation on the row after its earliest deletion, whatever it changes: each kind of one.
  it(
    "a row corrected after an earlier deletion: ops_after_deletion",
    async () => {
      const { row } = await lunchDeletedOnce();
      await w([{ intent: "correct", table: "lunches", row, set: { amount: "40" } }], "it was 40");
      await refusedAs([await sourceId("lunch was 45")], "ops_after_deletion");
    },
    T,
  );

  it(
    "a row revoked after an earlier deletion: ops_after_deletion",
    async () => {
      const { row, ver } = await lunchDeletedOnce();
      await w([{ intent: "revoke", table: "lunches", row, ver }], "forget that lunch");
      await refusedAs([await sourceId("lunch was 45")], "ops_after_deletion");
    },
    T,
  );

  it(
    "a write in the grace period giving the value the row has after the deletion: a noop, and a second deletion on the row goes through",
    async () => {
      // 03-deletion: a write in the grace period is judged on the state after the deletion (45),
      // so a correction to 45 changes nothing and appends nothing on the row.
      const { row, ver } = await lunchDeletedOnce();
      const at = await tail();
      const r: Any = await w(
        [{ intent: "correct", table: "lunches", row, ver, set: { amount: "45" } }],
        "yes, 45",
      );
      expect(r.ops[0].fields.amount.result).toBe("noop");
      expect(
        (await query(s.store, ctx(), { table: "lunches" })).rows.map((x: Any) => x.values.amount),
      ).toEqual(["45"]);
      const bases = await s.store.read((tx) =>
        tx.query("SELECT 1 FROM log_events WHERE seq > $1 AND type = 'write.base'", [at]),
      );
      expect(bases.rows).toEqual([]);
      // No operation on the row since the earlier deletion: a second one is worked out.
      const first = await sourceId("lunch was 45");
      expect(await thrown(() => previewDeletion(s.store, { sources: [first] }))).toBeUndefined();
    },
    T,
  );

  it(
    "an undo on the row after an earlier deletion: ops_after_deletion",
    async () => {
      // While the deletion is pending the undo is refused (pending_deletion_target); once it is
      // cancelled the undo goes through, and is an operation after that earlier deletion.
      const { row, ver, second, first } = await lunchDeletedOnce();
      const { table, slot } = await compiledOf("lunches");
      await cancelDeletion(s.store, {
        slot,
        table,
        row,
        sources: [await sourceSeq("no, lunch was 35")],
        id: first.deletion.id,
        actor: USER,
        now: now(),
      });
      await w([{ table: "lunches", row, ver, revert: { undo: second.seq } }], "undo the 35");
      await refusedAs([await sourceId("lunch was 45")], "ops_after_deletion");
    },
    T,
  );

  it(
    "an item on the row resolved after an earlier deletion: the resolution refused (pending_deletion_target), nothing appended",
    async () => {
      // As in "an awaiting item the pending deletion opened": deleting #2's words leaves #3
      // awaiting, in an item that deletion opens. Its resolution would be an operation on the row
      // (refused as ops_after_deletion), but no decision is taken on a row a pending deletion
      // affects (pending_deletion_target): the resolution is refused itself, before anything is
      // appended, so the next deletion meets nothing written since.
      const r1 = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "budget is 5000 from october",
      );
      const entity = r1.ops[0].target.entity as string;
      const ver = r1.ops[0].ver;
      const span = (from: string, to: string, amount: string) => ({
        intent: "update",
        table: "budget",
        entity,
        ver,
        valid_from: from,
        valid_to: to,
        set: { amount },
      });
      await w([span("2026-11-10", "2026-11-20", "4000")], "4000 for ten days");
      await w([span("2026-09-01", "2026-12-01", "3000")], "3000 from september");
      const a = await previewDeletion(s.store, { sources: [await sourceId("4000 for ten days")] });
      const first = await confirm(a.binding);
      const item = first.now_awaiting[0]?.item.id as string;
      const iv = await s.store.read(async (tx) => {
        const r = await tx.query<{ v: unknown }>(
          "SELECT version_op AS v FROM pending_items WHERE id = $1",
          [item],
        );
        return `iv_${item.slice(3)}.${Number(r.rows[0]?.v)}.0`;
      });
      for (const decision of ["confirm", "reject"]) {
        const at = await tail();
        const e = await thrown(() =>
          resolve$(s.store, ctx(), { id: item, item_ver: iv, decision }),
        );
        expect([e?.code, e?.detail?.reason]).toEqual([
          "invalid_argument",
          "pending_deletion_target",
        ]);
        expect(await tail()).toBe(at);
      }
      expect(await openItems()).toEqual([item]);
      const b = await previewDeletion(s.store, {
        sources: [await sourceId("budget is 5000 from october")],
      });
      expect(b.preview.superseded.map((x) => x.item)).toEqual([item]);
    },
    T,
  );

  it(
    "a row a carried-out deletion touched: executed_deletion_on_row",
    async () => {
      // No operation carries a deletion out in this version, nor is `deletion.executed` applied:
      // the event is appended by hand, with the first deletion's positions (09 §5.9).
      const { first } = await lunchDeletedOnce();
      const positions = await s.store.read(async (tx) => {
        const r = await tx.query<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'",
          [first.seq],
        );
        return JSON.parse(r.rows[0]?.body ?? "[]") as unknown[];
      });
      expect(positions.length).toBeGreaterThan(0);
      const { slot } = await compiledOf("lunches");
      await s.store.write(async (tx) => {
        await appendOperation(tx, {
          actor: "system" as never,
          now: now() as never,
          events: [
            {
              type: "deletion.executed",
              trigger: "deletion_expiry",
              slot,
              blocks: { target: { deletion: first.deletion.id, reason: "expiry" }, positions },
            } as NewEvent,
          ],
        });
      });
      await refusedAs([await sourceId("lunch was 45")], "executed_deletion_on_row");
    },
    T,
  );

  it(
    "a conflict's cause deleted: the candidate takes effect, its item superseded (deleted)",
    async () => {
      // #1 45; #2 35 having seen #1; #3 30 having seen #1 too: a candidate against #2. Deleting
      // #2's words takes the conflict's cause away: #3 takes effect, the item is superseded.
      const { row, first } = await lunch();
      await w(
        [
          {
            intent: "correct",
            table: "lunches",
            row,
            ver: first.ops[0].ver,
            set: { amount: "30" },
          },
        ],
        "it was 30",
      );
      const item = (await openItems())[0] as string;
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      const receipt = await confirm(binding);
      expect(receipt.superseded).toEqual([{ item, type: "conflict", reason: "deleted" }]);
      expect(receipt.now_effective.map((x) => [x.item, x.item_becomes])).toEqual([
        [item, "superseded"],
      ]);
      expect(await openItems()).toEqual([]);
      const events = await opEvents(receipt.seq);
      expect(events.map((e) => [e.type, e.target])).toEqual([
        ["deletion.confirmed", expect.objectContaining({ deletion: receipt.deletion.id })],
        ["item.superseded", { item, reason: "deleted", by_event: receipt.seq }],
      ]);
      expect(events[0]?.superseded).toEqual([item]);
      const read = await query(s.store, ctx(), { table: "lunches" });
      expect(read.rows.map((x: Any) => x.values.amount)).toEqual(["30"]);
      await replaysTheSame();
      // The same handle again: the write put in effect is counted from the log; the list is not.
      const again = await confirm(binding);
      expect([again.now_effective, again.now_effective_total, again.omitted]).toEqual([
        [],
        1,
        ["rows", "lists"],
      ]);
      expect(again.superseded).toEqual(receipt.superseded);
    },
    T,
  );

  for (const [label, end, valid] of [
    [
      "bounded",
      { valid_to: "2026-11-15" },
      { valid_from: "2026-11-12", valid_to: "2026-11-15", valid_to_inclusive: "2026-11-14" },
    ],
    ["open-ended", {}, { valid_from: "2026-11-12", valid_to: null }],
  ] as const) {
    it(
      `a conflict's cause deleted on a state table: the stretch put in effect, ${label}, as the contract's interval`,
      async () => {
        // #1 5000 from 10-01; #2 (seen #1) 4000 on [11-10, 11-20); #3 (seen #1) 3000 from 11-12,
        // with or without an end: a candidate against #2. Deleting #2's words puts #3 in effect;
        // `now_effective` gives its stretch as `Interval` (04-contract-types §4.7), an open end null.
        const r1 = await w(
          [
            {
              intent: "insert",
              table: "budget",
              valid_from: "2026-10-01",
              set: { amount: "5000" },
            },
          ],
          "budget is 5000 from october",
        );
        const entity = r1.ops[0].target.entity as string;
        const ver = r1.ops[0].ver;
        await w(
          [
            {
              intent: "update",
              table: "budget",
              entity,
              ver,
              valid_from: "2026-11-10",
              valid_to: "2026-11-20",
              set: { amount: "4000" },
            },
          ],
          "4000 for ten days",
        );
        await w(
          [
            {
              intent: "update",
              table: "budget",
              entity,
              ver,
              valid_from: "2026-11-12",
              ...end,
              set: { amount: "3000" },
            },
          ],
          "3000 from the twelfth",
        );
        const { preview, binding } = await previewDeletion(s.store, {
          sources: [await sourceId("4000 for ten days")],
        });
        expect(preview.now_effective.map((x) => [x.fields, x.valid])).toEqual([
          [{ amount: "3000" }, valid],
        ]);
        const receipt = await confirm(binding);
        expect(receipt.now_effective.map((x) => [x.fields, x.valid])).toEqual([
          [{ amount: "3000" }, valid],
        ]);
      },
      T,
    );
  }

  it(
    "a conflict cleared, the write still of high impact: the item superseded, an awaiting item opened",
    async () => {
      // #1 5000 from 10-01; #2 (seen #1) 4000 on [11-10, 11-20); #3 (seen #1) 3000 from 09-01
      // to 12-01: a candidate against #2. Deleting #2's words clears the conflict, but #3 fills the
      // stretch before 10-01 that has no value (high impact): it awaits, in an item opened for it.
      const r1 = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "budget is 5000 from october",
      );
      const entity = r1.ops[0].target.entity as string;
      const ver = r1.ops[0].ver;
      await w(
        [
          {
            intent: "update",
            table: "budget",
            entity,
            ver,
            valid_from: "2026-11-10",
            valid_to: "2026-11-20",
            set: { amount: "4000" },
          },
        ],
        "4000 for ten days",
      );
      await w(
        [
          {
            intent: "update",
            table: "budget",
            entity,
            ver,
            valid_from: "2026-09-01",
            valid_to: "2026-12-01",
            set: { amount: "3000" },
          },
        ],
        "3000 from september",
      );
      const before = await openItems();
      expect(before).toHaveLength(1);
      const { preview, binding } = await previewDeletion(s.store, {
        sources: [await sourceId("4000 for ten days")],
      });
      // 04-contract-types §4.7: by field name, the interval on a state table, the item it
      // succeeds, and the impact as `AwaitingImpact`.
      expect(preview.now_awaiting.map((x) => Object.keys(x).sort())).toEqual([
        ["fields", "from_item", "impact", "seq", "target", "valid"],
      ]);
      expect(preview.now_awaiting[0]).toMatchObject({
        target: { table: "budget", entity },
        fields: { amount: "3000" },
        from_item: before[0],
      });
      // The stretch it would take, as the contract's interval: on a date table with its last day.
      expect(preview.now_awaiting[0]?.valid).toEqual({
        valid_from: "2026-09-01",
        valid_to: "2026-12-01",
        valid_to_inclusive: "2026-11-30",
      });
      const receipt = await confirm(binding);
      // §5.4: the item opened instead of the values; the impact as the item's details give it.
      expect(receipt.now_awaiting.map((x) => Object.keys(x).sort())).toEqual([
        ["impact", "item", "seq", "target"],
      ]);
      const opened = receipt.now_awaiting[0]?.item;
      const detail: Any = await pending(s.store, ctx(), { id: opened?.id });
      expect(detail.impact).toEqual(receipt.now_awaiting[0]?.impact);
      expect(preview.now_awaiting[0]?.impact).toEqual(detail.impact);
      expect(Object.keys(detail.impact).length).toBeGreaterThan(0);
      expect(opened?.item_ver).toBe(`iv_${opened?.id.slice(3)}.${receipt.seq}.0`);
      expect(receipt.superseded.map((x) => x.item)).toEqual(before);
      expect(await openItems()).toEqual([opened?.id]);
      const events = await opEvents(receipt.seq);
      expect(events.map((e) => [e.type, (e.target as Any).item])).toEqual([
        ["deletion.confirmed", undefined],
        ["item.created", opened?.id],
        ["item.superseded", before[0]],
      ]);
      expect(events[1]?.target).toMatchObject({
        type: "awaiting_confirmation",
        reason: "conflict_cleared_by_deletion",
        entity,
      });
      await replaysTheSame();
      // The same handle again: the item lists rebuilt from the deletion's operation; what the log
      // does not keep apart (the values put in effect) is listed as omitted.
      const again = await confirm(binding);
      expect(again.replayed).toBe(true);
      expect([again.superseded, again.superseded_total]).toEqual([receipt.superseded, 1]);
      expect([again.now_awaiting, again.now_awaiting_total]).toEqual([receipt.now_awaiting, 1]);
      expect(again.omitted).toEqual(["rows", "lists"]);
      expect(again.now_effective_total).toBe(receipt.now_effective_total);
    },
    T,
  );

  it(
    "an open item's entry the deletion lists, its members unchanged: refreshed (entries_deleted), still open",
    async () => {
      // As above; deleting #1's words: #2 still gives 35 and #3 is still a candidate against it,
      // but the item's entry of the merge base rests on #1's contribution and is listed.
      const { row, first } = await lunch();
      await w(
        [
          {
            intent: "correct",
            table: "lunches",
            row,
            ver: first.ops[0].ver,
            set: { amount: "30" },
          },
        ],
        "it was 30",
      );
      const item = (await openItems())[0] as string;
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("lunch was 45")],
      });
      const receipt = await confirm(binding);
      expect(receipt.superseded).toEqual([]);
      expect(await openItems()).toEqual([item]);
      const events = await opEvents(receipt.seq);
      expect(events.map((e) => [e.type, e.target])).toEqual([
        ["deletion.confirmed", expect.objectContaining({ deletion: receipt.deletion.id })],
        ["item.refreshed", { item, cause: "entries_deleted" }],
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "one of an item's candidates deleted, another still in conflict: refreshed with dropped_candidates, still open",
    async () => {
      // #1 45; #2 35 having seen #1; #3 30 and #4 25, each having seen #1: candidates against #2.
      // Deleting #3's words: #3 leaves the item, #4 is still a candidate in it.
      const { row, first } = await lunch();
      const stale = (amount: string, words: string) =>
        w(
          [{ intent: "correct", table: "lunches", row, ver: first.ops[0].ver, set: { amount } }],
          words,
        );
      await stale("30", "it was 30");
      await stale("25", "it was 25");
      const items = await openItems();
      expect(items).toHaveLength(1);
      const item = items[0] as string;
      const before = await s.store.read(async (tx) =>
        (
          await tx.query<{ path: string }>(
            "SELECT content_path AS path FROM pending_entries WHERE item_id = $1 AND content_path LIKE 'candidates/%'",
            [item],
          )
        ).rows
          .map((x) => Number(x.path.split("/")[1]))
          .sort((a, b) => a - b),
      );
      expect(before).toHaveLength(2);
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("it was 30")],
      });
      const receipt = await confirm(binding);
      expect(receipt.superseded).toEqual([]);
      expect(await openItems()).toEqual([item]);
      const events = await opEvents(receipt.seq);
      expect(events.map((e) => [e.type, e.target])).toEqual([
        ["deletion.confirmed", expect.objectContaining({ deletion: receipt.deletion.id })],
        // #3's candidate is the first the item was given.
        ["item.refreshed", { item, cause: "entries_deleted", dropped_candidates: [before[0]] }],
      ]);
      const read = await query(s.store, ctx(), { table: "lunches" });
      expect(read.rows.map((x: Any) => x.values.amount)).toEqual(["35"]);
      await replaysTheSame();
      // The candidate that left is no longer the item's: its entry is gone.
      expect(
        await s.store.read(async (tx) =>
          (
            await tx.query<{ path: string }>(
              "SELECT content_path AS path FROM pending_entries WHERE item_id = $1 AND content_path LIKE 'candidates/%' ORDER BY 1",
              [item],
            )
          ).rows.map((x) => x.path),
        ),
      ).toEqual([`candidates/${before[1]}`]);
      const iv = await s.store.read(async (tx) => {
        const r = await tx.query<{ v: unknown }>(
          "SELECT version_op AS v FROM pending_items WHERE id = $1",
          [item],
        );
        return `iv_${item.slice(3)}.${Number(r.rows[0]?.v)}.0`;
      });
      // The row is affected by the deletion still pending: no decision on the item in its grace
      // period (03-deletion «Cancelling a deletion and the grace period»), named candidate or not; nothing appended.
      for (const candidate of [before[0], before[1], undefined]) {
        const at = await tail();
        const e = await thrown(() =>
          resolve$(s.store, ctx(), {
            id: item,
            item_ver: iv,
            decision: "take_candidate",
            ...(candidate !== undefined ? { candidate } : {}),
          }),
        );
        expect([e?.code, e?.detail?.reason]).toEqual([
          "invalid_argument",
          "pending_deletion_target",
        ]);
        expect(await tail()).toBe(at);
      }
    },
    T,
  );

  it(
    "part of a candidate deleted, the rest still a candidate: given again at its index",
    async () => {
      // a and b go together (one conflict unit). #1 1/1; #2 2/2 having seen #1; #3 3/3 having
      // seen #1, each field on its own words: one candidate of both fields against #2. Deleting the
      // words of b takes #3's b away; its a is still a candidate, given again as candidates/0.
      const r1 = await w([{ intent: "insert", table: "pairs", set: { a: "1", b: "1" } }], "pair 1");
      const row = r1.ops[0].target.row as string;
      const ver = r1.ops[0].ver;
      await w([{ intent: "correct", table: "pairs", row, ver, set: { a: "2", b: "2" } }], "pair 2");
      await write(s.store, ctx(), {
        sv: 1,
        evidence: [
          { kind: "user_message", text: "a is 3" },
          { kind: "user_message", text: "b is 3" },
        ],
        ops: [
          {
            intent: "correct",
            table: "pairs",
            row,
            ver,
            set: { a: "3", b: "3" },
            evidence_by_field: { a: [0], b: [1] },
          },
        ],
      } as never);
      const item = (await openItems())[0] as string;
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("b is 3")],
      });
      const receipt = await confirm(binding);
      expect(await openItems()).toEqual([item]);
      const given = await s.store.read(async (tx) =>
        (
          await tx.query<{ path: string; body: string }>(
            `SELECT c.path, c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
             WHERE e.op = $1 AND e.type = 'item.refreshed' AND c.path LIKE 'candidates/%'`,
            [receipt.seq],
          )
        ).rows.map((x) => [x.path, JSON.parse(x.body)]),
      );
      // By field ID: a is the table's first field (f1), b its second.
      expect(given.map(([p, b]) => [p, b.items.map((x: Any) => [x.field, x.value])])).toEqual([
        ["candidates/0", [["f1", "3"]]],
      ]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "an item on the listed row resolved since the preview: preview_outdated",
    async () => {
      // #1 45; #2 35 having seen #1; #3 30 having seen #1: a candidate against #2. The preview of
      // deleting #2's words supersedes the item; a person keeps #2's value before the confirmation.
      const { row, first } = await lunch();
      await w(
        [
          {
            intent: "correct",
            table: "lunches",
            row,
            ver: first.ops[0].ver,
            set: { amount: "30" },
          },
        ],
        "it was 30",
      );
      const item = (await openItems())[0] as string;
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("no, lunch was 35")],
      });
      await resolve$(s.store, ctx(), { id: item, decision: "keep_effective" });
      expect(await openItems()).toEqual([]);
      const e = await thrown(() => confirm(binding));
      expect(e?.code).toBe("preview_outdated");
      expect(e?.detail?.binding?.hash).not.toBe(binding.hash);
      expect((await anchor.read(TENANT as never)).deletions).toEqual([]);
    },
    T,
  );

  for (const words of ["a is x", "b is x"]) {
    it(
      `a flagged item whose rows the deletion changes (${words}): pending_items_touched`,
      async () => {
        // B written with A's name: a flagged item on B lists A. Its supersession or refresh is not
        // made yet: refused whole, the item left as it is.
        await w([{ intent: "insert", table: "dups", set: { name: "x" } }], "a is x");
        await w([{ intent: "insert", table: "dups", set: { name: "x" } }], "b is x");
        const flagged = await s.store.read(async (tx) =>
          (
            await tx.query<{ id: string }>(
              "SELECT id FROM pending_items WHERE state = 'open' AND type = 'flagged'",
            )
          ).rows.map((x) => x.id),
        );
        expect(flagged).toHaveLength(1);
        await refusedAs([await sourceId(words)], "pending_items_touched");
      },
      T,
    );
  }

  describe("a row a premise declaration names", () => {
    const decls = () =>
      s.store.read(
        async (tx) => (await tx.query("SELECT state, reason, since::int FROM premise_decls")).rows,
      );
    /** The lunch at 35, and another resting on it by the write of `words`. */
    const resting = async () => {
      const l = await lunch();
      const other = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "12" } }],
        "a second lunch",
      );
      const on = other.ops[0].target.row as string;
      const declare = (row: string, ver: string, words: string) =>
        w(
          [
            {
              intent: "update",
              table: "lunches",
              row,
              ver,
              set: { amount: "13" },
              premises: [{ table: "lunches", row: l.row, ver: l.second.ops[0].ver }],
            },
          ],
          words,
        );
      const made = await declare(on, other.ops[0].ver, "13, as the first lunch still stands");
      return { ...l, on, made, declare };
    };
    const cancel = (id: string) =>
      cancel$(s.store, anchor, ctx(), {
        id,
        request: { content: JSON.stringify({ id, decision: "cancel" }) },
      } as never) as Promise<Any>;
    const previewOf = async (...words: string[]) => {
      const sources: string[] = [];
      for (const x of words) sources.push(await sourceId(x));
      return previewDeletion(s.store, { sources });
    };

    it(
      "its deletion says which rows it marks, in the preview as in the receipt; cancelled, which it takes the mark off",
      async () => {
        const { on, made } = await resting();
        const { preview, binding } = await previewOf("no, lunch was 35");
        // Worked out by a trial, of which nothing stays.
        expect(await decls()).toEqual([{ state: "current", reason: null, since: null }]);
        const affected = {
          count: 1,
          matched: 0,
          by_reason: { deleted: 1 },
          rows: [
            {
              target: { table: "home.lunches", row: on },
              fields: ["amount"],
              declared: { seq: made.seq, actor: expect.anything() },
            },
          ],
        };
        expect(preview.premise_affected).toEqual(affected);
        const receipt = await confirm(binding);
        expect(receipt.premise_affected).toEqual(preview.premise_affected);
        expect(await decls()).toEqual([
          { state: "changed", reason: "deleted", since: receipt.seq },
        ]);
        expect((await confirm(binding)).premise_affected).toEqual(affected);

        const back = await cancel(receipt.deletion.id);
        const matched = { count: 0, matched: 1, by_reason: {}, rows: [] };
        expect(back.cancelled.premise_affected).toEqual(matched);
        expect(await decls()).toEqual([{ state: "current", reason: null, since: null }]);
        const again = await cancel(receipt.deletion.id);
        expect(again.replayed).toBe(true);
        expect(again.cancelled.premise_affected).toEqual(matched);
      },
      T,
    );

    it(
      "the resting row deleted whole with it: marked, and told of neither then nor when both are back",
      async () => {
        await resting();
        const { preview, binding } = await previewOf(
          "no, lunch was 35",
          "a second lunch",
          "13, as the first lunch still stands",
        );
        expect(preview.rows.map((r) => r.result)).toContain("deleted");
        expect(preview.premise_affected).toBeUndefined();
        const receipt = await confirm(binding);
        expect(receipt.premise_affected).toBeUndefined();
        expect(await decls()).toMatchObject([{ state: "changed", reason: "deleted" }]);
        const back = await cancel(receipt.deletion.id);
        expect(back.cancelled.premise_affected).toBeUndefined();
        expect(await decls()).toEqual([{ state: "current", reason: null, since: null }]);
      },
      T,
    );

    it(
      "another row rested on it since the preview: preview_outdated, the new one naming both",
      async () => {
        const { declare } = await resting();
        const { binding } = await previewOf("no, lunch was 35");
        const third = await w(
          [{ intent: "insert", table: "lunches", set: { amount: "20" } }],
          "a third lunch",
        );
        await declare(third.ops[0].target.row, third.ops[0].ver, "13 too, for the same reason");
        const e = await thrown(() => confirm(binding));
        expect(e?.code).toBe("preview_outdated");
        expect(e?.detail.preview.premise_affected.count).toBe(2);
      },
      T,
    );
  });

  it(
    "a table a derived table depends on, a whole aggregate: not refused; the aggregate emptied, replayed the same",
    async () => {
      await schemaDraft(s.store, ctx(), {
        document: {
          slot: "ledger",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "spends",
              kind: "base",
              description: "one row per spend",
              time: { type: "none" },
              fields: [{ name: "amount", type: "text", required: true, description: "how much" }],
            },
            {
              name: "spend_count",
              kind: "derived",
              description: "how many spends",
              rule: { sql: "SELECT count(amount) AS n FROM spends", time_dependency: "none" },
              fields: [{ name: "n", description: "spends" }],
            },
          ],
        },
      });
      await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "spent 8" }],
        ops: [{ intent: "insert", table: "ledger.spends", set: { amount: "8" } }],
      });
      // Once refused (`derived`); now confirmed, the aggregate's one partition emptied
      // (03-deletion «How the result lands in the log»), as a replay from nothing gives it.
      const p = (await previewDeletion(s.store, { sources: [await sourceId("spent 8")] })) as Any;
      expect(p.preview.totals).toMatchObject({ sources: 1, rows: 1 });
      await confirm(p.binding);
      expect(
        ((await query(s.store, ctx(), { table: "ledger.spend_count" } as never)) as Any).rows,
      ).toEqual([]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a row referring to a row whose revoke awaits for its referrers (high impact ②): referenced_revoke_awaiting",
    async () => {
      const m = await w(
        [{ intent: "insert", table: "meals", set: { name: "lunch" } }],
        "had lunch",
      );
      const meal = m.ops[0].target.row as string;
      await w(
        [{ intent: "insert", table: "dishes", set: { dish: "soup", meal } }],
        "soup with lunch",
      );
      await w(
        [{ intent: "revoke", table: "meals", row: meal, ver: m.ops[0].ver }],
        "forget that lunch",
      );
      const open = await s.store.read((tx) =>
        tx.query<{ type: string; target_row: string }>(
          "SELECT type, target_row FROM pending_items WHERE state = 'open'",
        ),
      );
      expect(open.rows).toEqual([{ type: "awaiting_confirmation", target_row: meal }]);
      // Deleting the dish's words: the dish, the only referrer, goes; the revoke's item is on the
      // meal, another row.
      await refusedAs([await sourceId("soup with lunch")], "referenced_revoke_awaiting");
    },
    T,
  );

  it(
    "a revoke a candidate when written, its conflict cleared, on a table that may be referred to: revoke_conflict_cleared",
    async () => {
      // #1 lunch; #2 renamed, having seen #1; #3 revokes having seen #1: a candidate against #2.
      // Deleting #2's words clears the conflict; whether the revoke would then await for referrers
      // is other rows'.
      const m = await w(
        [{ intent: "insert", table: "meals", set: { name: "lunch" } }],
        "had lunch",
      );
      const meal = m.ops[0].target.row as string;
      await w(
        [{ intent: "correct", table: "meals", row: meal, set: { name: "brunch" } }],
        "it was brunch",
      );
      await w(
        [{ intent: "revoke", table: "meals", row: meal, ver: m.ops[0].ver }],
        "forget that lunch",
      );
      await refusedAs([await sourceId("it was brunch")], "revoke_conflict_cleared");
    },
    T,
  );

  it(
    "a table with an external key: external_key",
    async () => {
      await w(
        [
          {
            intent: "update",
            table: "imported",
            external_key: { origin: "band_app", external_id: "m-1" },
            set: { amount: "12" },
          },
        ],
        "an imported row",
      );
      await refusedAs([await sourceId("an imported row")], "external_key");
    },
    T,
  );

  it(
    "an unknown source, no source, sources of two slots, a source pending deletion",
    async () => {
      await lunch();
      const e1 = await thrown(() => previewDeletion(s.store, { sources: ["s_0000000000000000"] }));
      expect([e1?.code, e1?.detail?.reason]).toEqual(["not_found", "source"]);
      const e2 = await thrown(() => previewDeletion(s.store, { sources: [] }));
      expect([e2?.code, e2?.detail?.reason]).toEqual(["invalid_argument", "missing"]);
      // A source of another slot beside one of this slot.
      await schemaDraft(s.store, ctx(), {
        document: {
          slot: "other",
          base_version: null,
          timezone: "UTC",
          tables: [{ ...LUNCH, name: "snacks" }],
        },
      });
      await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "a snack" }],
        ops: [{ intent: "insert", table: "other.snacks", set: { amount: "2" } }],
      });
      const both = [await sourceId("no, lunch was 35"), await sourceId("a snack")];
      const e4 = await thrown(() => previewDeletion(s.store, { sources: both }));
      expect([e4?.code, e4?.detail?.reason]).toEqual(["invalid_argument", "cross_slot"]);
      const id = await sourceId("no, lunch was 35");
      await confirm((await previewDeletion(s.store, { sources: [id] })).binding);
      const e3 = await thrown(() => previewDeletion(s.store, { sources: [id] }));
      expect([e3?.code, e3?.detail?.reason, e3?.detail?.sources?.[0]?.state]).toEqual([
        "not_found",
        "source",
        "pending_deletion",
      ]);
    },
    T,
  );
});

describe("writes while a deletion is pending (03-deletion «Cancelling a deletion and the grace period»)", () => {
  it(
    "only an undo's evidence deleted: the replay is unchanged, the row is not affected, an undo of that undo goes ahead",
    async () => {
      const { row, second } = await lunch();
      const [r0] = (await query(s.store, ctx(), { table: "lunches" })).rows as Any[];
      const u = await w(
        [{ table: "lunches", row, ver: r0.ver, revert: { undo: second.seq } }],
        "undo the 35 please",
      );
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("undo the 35 please")],
      });
      await confirm(binding);
      const [r1] = (await query(s.store, ctx(), { table: "lunches" })).rows as Any[];
      expect(r1.values.amount).toBe("45");
      await w([{ table: "lunches", row, ver: r1.ver, revert: { undo: u.seq } }], "undo the undo");
      const [r2] = (await query(s.store, ctx(), { table: "lunches" })).rows as Any[];
      expect(r2.values.amount).toBe("35");
    },
    T,
  );

  it(
    "only a revocation's evidence deleted: an undo of the revocation goes ahead, the row is back",
    async () => {
      const { row } = await lunch();
      const [r0] = (await query(s.store, ctx(), { table: "lunches" })).rows as Any[];
      const rv = await w(
        [{ intent: "revoke", table: "lunches", row, ver: r0.ver }],
        "drop that lunch",
      );
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("drop that lunch")],
      });
      await confirm(binding);
      expect((await query(s.store, ctx(), { table: "lunches" })).rows).toHaveLength(0);
      await w([{ table: "lunches", row, revert: { undo: rv.seq } }], "bring it back");
      const rows = (await query(s.store, ctx(), { table: "lunches" })).rows as Any[];
      expect(rows.map((x) => x.values.amount)).toEqual(["35"]);
    },
    T,
  );

  it(
    "a row removed whole by a pending deletion: an undo and a write on it are not_found first, naming the deletion",
    async () => {
      const r1 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
        "lunch was 45 at the deli",
      );
      const row = r1.ops[0].target.row as string;
      const src = await sourceId("lunch was 45 at the deli");
      const r2 = (await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "source_ref", id: src }],
        ops: [{ intent: "correct", table: "lunches", row, set: { amount: "35" } }],
      } as never)) as Any;
      const { binding } = await previewDeletion(s.store, { sources: [src] });
      const d = await confirm(binding);
      expect((await query(s.store, ctx(), { table: "lunches" })).rows).toHaveLength(0);
      const at = await tail();
      const notFound = {
        code: "not_found",
        reason: "row",
        param: "ops/0",
        deletions: [d.deletion.id],
      };
      const undo = await thrown(() =>
        w([{ table: "lunches", row, revert: { undo: r2.seq } }], "undo the 35"),
      );
      expect({ code: undo?.code, ...undo?.detail }).toEqual(notFound);
      const again = await thrown(() =>
        w([{ intent: "correct", table: "lunches", row, set: { amount: "30" } }], "30 then"),
      );
      expect({ code: again?.code, ...again?.detail }).toEqual(notFound);
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "a row whose required value a pending deletion takes, its optional one left: absent now, there without it: not_found naming it (#231)",
    async () => {
      // 03-deletion «Cancelling a deletion and the grace period»: "已被整行删除" by existence under the deleted set, not by the
      // row's first creation (`row_origins`, which still holds it: its note is still a contribution).
      const r1 = await w(
        [{ intent: "insert", table: "tabs", set: { amount: "12" } }],
        "the tab came to 12",
      );
      const row = r1.ops[0].target.row as string;
      await w(
        [{ intent: "update", table: "tabs", row, ver: r1.ops[0].ver, set: { note: "by card" } }],
        "paid by card",
      );
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("the tab came to 12")],
      });
      const d = await confirm(binding);
      // No amount under the deleted set: the row does not exist; with the deletion taken out it does.
      expect((await query(s.store, ctx(), { table: "tabs" })).rows).toHaveLength(0);
      const at = await tail();
      const notFound = {
        code: "not_found",
        reason: "row",
        param: "ops/0",
        deletions: [d.deletion.id],
      };
      const again = await thrown(() =>
        w([{ intent: "correct", table: "tabs", row, set: { amount: "15" } }], "15 then"),
      );
      expect({ code: again?.code, ...again?.detail }).toEqual(notFound);
      const undo = await thrown(() =>
        w([{ table: "tabs", row, revert: { undo: r1.seq } }], "undo the 12"),
      );
      expect({ code: undo?.code, ...undo?.detail }).toEqual(notFound);
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "an entity whose only values a pending deletion takes: no value at any time now, there without it: not_found naming it (#231)",
    async () => {
      const a = await w(
        [
          {
            intent: "insert",
            table: "budget",
            valid_from: "2026-10-01",
            set: { amount: "5000" },
          },
        ],
        "5000 from october",
      );
      const entity = a.ops[0].target.entity as string;
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("5000 from october")],
      });
      const d = await confirm(binding);
      const at = await tail();
      const notFound = {
        code: "not_found",
        reason: "entity",
        param: "ops/0",
        deletions: [d.deletion.id],
      };
      const again = await thrown(() =>
        w(
          [
            {
              intent: "correct",
              table: "budget",
              entity,
              valid_from: "2026-10-01",
              set: { amount: "4000" },
            },
          ],
          "4000 then",
        ),
      );
      expect({ code: again?.code, ...again?.detail }).toEqual(notFound);
      const undo = await thrown(() =>
        w([{ table: "budget", entity, revert: { undo: a.seq } }], "undo the 5000"),
      );
      expect({ code: undo?.code, ...undo?.detail }).toEqual(notFound);
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "an entity whose only values a pending deletion takes, a revocation left: no value at any time now, there without it: not_found naming it (#231)",
    async () => {
      // The revocation from November stays a contribution: by its first creation (`row_origins`)
      // the entity is still there; by existence (03-deletion «Cancelling a deletion and the grace period»: no business time has a
      // value) it is not, and with the deletion taken out its October value is back.
      const a = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "5000 from october",
      );
      const entity = a.ops[0].target.entity as string;
      await w(
        [{ intent: "revoke", table: "budget", entity, valid_from: "2026-11-01" }],
        "no budget from november",
      );
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("5000 from october")],
      });
      const d = await confirm(binding);
      const at = await tail();
      const notFound = {
        code: "not_found",
        reason: "entity",
        param: "ops/0",
        deletions: [d.deletion.id],
      };
      const again = await thrown(() =>
        w(
          [
            {
              intent: "correct",
              table: "budget",
              entity,
              valid_from: "2026-10-01",
              set: { amount: "4000" },
            },
          ],
          "4000 then",
        ),
      );
      expect({ code: again?.code, ...again?.detail }).toEqual(notFound);
      const undo = await thrown(() =>
        w([{ table: "budget", entity, revert: { undo: a.seq } }], "undo the 5000"),
      );
      expect({ code: undo?.code, ...undo?.detail }).toEqual(notFound);
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "a row whose creating write keeps its note but loses its required amount to a pending deletion: not_found naming it, not written (#231)",
    async () => {
      // The insert still contributes (its note): it stays the row's first creation (`row_origins`).
      // By existence the row is gone (no amount, 03-deletion «Existence of a row or entity»); with the deletion
      // taken out it is there: 03-deletion «Cancelling a deletion and the grace period» gives not_found with the deletion.
      const r1 = (await write(s.store, ctx(), {
        sv: 1,
        evidence: [
          { kind: "user_message", text: "the tab came to 12" },
          { kind: "user_message", text: "paid it by card" },
        ],
        ops: [
          {
            intent: "insert",
            table: "tabs",
            set: { amount: "12", note: "by card" },
            evidence_by_field: { amount: [0], note: [1] },
          },
        ],
      } as never)) as Any;
      const row = r1.ops[0].target.row as string;
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("the tab came to 12")],
      });
      const d = await confirm(binding);
      expect((await query(s.store, ctx(), { table: "tabs" })).rows).toHaveLength(0);
      const at = await tail();
      const notFound = {
        code: "not_found",
        reason: "row",
        param: "ops/0",
        deletions: [d.deletion.id],
      };
      const again = await thrown(() =>
        w([{ intent: "correct", table: "tabs", row, set: { amount: "15" } }], "15 then"),
      );
      expect({ code: again?.code, ...again?.detail }).toEqual(notFound);
      const undo = await thrown(() =>
        w([{ table: "tabs", row, revert: { undo: r1.seq } }], "undo the tab"),
      );
      expect({ code: undo?.code, ...undo?.detail }).toEqual(notFound);
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "a row brought back by an undo of its revoke, the undo's words deleted: still there, written to as usual (#231)",
    async () => {
      // The undo is a decision kept as recorded (03-deletion «Definition of the result of a deletion» deviation one): its
      // evidence is the operation's source only, and deleting it does not take the row away again.
      // So no row is "removed whole" here: a write on it goes on.
      const r1 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
        "lunch was 45 at the deli",
      );
      const row = r1.ops[0].target.row as string;
      const r2 = await w(
        [{ intent: "revoke", table: "lunches", row, ver: r1.ops[0].ver }],
        "forget that lunch",
      );
      await w([{ table: "lunches", row, revert: { undo: r2.seq } }], "no, the lunch was real");
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("no, the lunch was real")],
      });
      await confirm(binding);
      expect((await query(s.store, ctx(), { table: "lunches" })).rows).toHaveLength(1);
      await w(
        [{ intent: "correct", table: "lunches", row, set: { amount: "40" } }],
        "40 in the end",
      );
      expect(
        ((await query(s.store, ctx(), { table: "lunches" })) as Any).rows.map(
          (r: Any) => r.values.amount,
        ),
      ).toEqual(["40"]);
    },
    T,
  );

  it(
    "a write to an entity whose span block a pending deletion lists: judged on the state after the deletion, applied",
    async () => {
      // #3 has no end: it ends at the next change, #2's start, so its span rests on #2. Deleting
      // #2's words lists that span block, left out of the entity's read; #3's value block stays.
      const a = await w(
        [
          {
            intent: "insert",
            table: "budget",
            valid_from: "2026-10-01",
            set: { amount: "5000" },
          },
        ],
        "5000 from october",
      );
      const entity = a.ops[0].target.entity as string;
      const b = await w(
        [
          {
            intent: "update",
            table: "budget",
            entity,
            ver: a.ops[0].ver,
            valid_from: "2026-11-20",
            set: { amount: "4100" },
          },
        ],
        "4100 from the 20th",
      );
      await w(
        [
          {
            intent: "update",
            table: "budget",
            entity,
            ver: b.ops[0].ver,
            valid_from: "2026-11-10",
            set: { amount: "3000" },
          },
        ],
        "3000 from the 10th",
      );
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("4100 from the 20th")],
      });
      await confirm(binding);
      const [cur] = (await query(s.store, ctx(), { table: "budget" })).rows as Any[];
      const at = await tail();
      const r: Any = await w(
        [
          {
            intent: "update",
            table: "budget",
            entity,
            ver: cur.ver,
            valid_from: "2026-12-01",
            set: { amount: "2000" },
          },
        ],
        "2000 from december",
      );
      // At the current version, nothing missed: applied, as the reference evaluator has it.
      expect(r.ops[0].fields.amount.map((x: Any) => x.result)).toEqual(["applied"]);
      expect(await tail()).toBeGreaterThan(at);
    },
    T,
  );
});

/** Carries out the deletion `id`, alone: the others stay pending. */
const carryOut = (id: string) =>
  executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: now() });

describe("not_found names the pending deletions only when taking them out brings the row back", () => {
  it(
    "the required field from one source, an optional one from another, each deleted: once the first is carried out, the ordinary not_found",
    async () => {
      const r1 = await w(
        [{ intent: "insert", table: "tabs", set: { amount: "45" } }],
        "the tab was 45",
      );
      const row = r1.ops[0].target.row as string;
      await w(
        [{ intent: "update", table: "tabs", row, ver: r1.ops[0].ver, set: { note: "by card" } }],
        "paid the tab by card",
      );
      const d1 = await confirm(
        (await previewDeletion(s.store, { sources: [await sourceId("the tab was 45")] })).binding,
      );
      // The amount gone, the note cannot hold the row up (03-deletion «Existence of a row or entity»).
      expect((await query(s.store, ctx(), { table: "tabs" })).rows).toHaveLength(0);
      const d2 = await confirm(
        (await previewDeletion(s.store, { sources: [await sourceId("paid the tab by card")] }))
          .binding,
        "dc_second",
      );
      const at = await tail();
      const update = () =>
        thrown(() =>
          w([{ intent: "update", table: "tabs", row, set: { note: "cash" } }], "cash then"),
        );
      // Both pending: without them the row is back, and both touch it.
      const both = await update();
      expect({ code: both?.code, ...both?.detail }).toEqual({
        code: "not_found",
        reason: "row",
        param: "ops/0",
        deletions: [d1.deletion.id, d2.deletion.id],
      });
      // The amount's deletion carried out: without the pending one the row is still gone.
      await carryOut(d1.deletion.id);
      const after = await update();
      expect({ code: after?.code, ...after?.detail }).toEqual({
        code: "not_found",
        reason: "row",
        param: "ops/0",
      });
      expect(await tail()).toBe(at + 1);
    },
    T,
  );

  it(
    "insert and correct from two sources, each deleted: once the insert's is carried out, the correct still holds the row up without the pending deletion, which is named",
    async () => {
      const { row } = await lunch();
      await confirm(
        (await previewDeletion(s.store, { sources: [await sourceId("lunch was 45")] })).binding,
      );
      const d2 = await confirm(
        (await previewDeletion(s.store, { sources: [await sourceId("no, lunch was 35")] })).binding,
        "dc_second",
      );
      const [d1] = (
        await s.store.read((tx) =>
          tx.query<{ id: string }>("SELECT id FROM deletions ORDER BY confirmed_seq LIMIT 1"),
        )
      ).rows;
      await carryOut(d1?.id as string);
      const e = await thrown(() =>
        w([{ intent: "correct", table: "lunches", row, set: { amount: "30" } }], "30 then"),
      );
      expect({ code: e?.code, ...e?.detail }).toEqual({
        code: "not_found",
        reason: "row",
        param: "ops/0",
        deletions: [d2.deletion.id],
      });
    },
    T,
  );
});

describe("existence without the pending deletions, resting on what a carried-out deletion restated", () => {
  it(
    "a candidate a carried-out deletion put in effect holds the row up without the pending one: not_found, naming that one",
    async () => {
      // #1 45 ("lunch was 45"), #2 35 ("no, lunch was 35"), #3 30 at #1's version ("it was 30"):
      // a candidate against #2. E deletes #1's and #2's words: #3 takes effect, restated as in
      // effect. P, confirmed while E is pending, deletes #3's words: the row is gone. E is carried
      // out (a deletion confirmed after it, on this row, is refused in this version). Taken out, P
      // leaves the row held up by #3 in effect, which only E's restatement says (#3 was a candidate
      // when written): by 03-deletion «Cancelling a deletion and the grace period» a write to it is `not_found` naming P. By
      // the judgements as written the row would not be there without P either, and P not be named.
      const { row, first } = await lunch();
      await w(
        [
          {
            intent: "correct",
            table: "lunches",
            row,
            ver: first.ops[0].ver,
            set: { amount: "30" },
          },
        ],
        "it was 30",
      );
      const e1 = await confirm(
        (
          await previewDeletion(s.store, {
            sources: [await sourceId("lunch was 45"), await sourceId("no, lunch was 35")],
          })
        ).binding,
      );
      expect(
        (await query(s.store, ctx(), { table: "lunches" })).rows.map((x: Any) => x.values.amount),
      ).toEqual(["30"]);
      const p = await confirm(
        (await previewDeletion(s.store, { sources: [await sourceId("it was 30")] })).binding,
        "dc_second",
      );
      expect((await query(s.store, ctx(), { table: "lunches" })).rows).toHaveLength(0);
      await carryOut(e1.deletion.id);
      const at = await tail();
      const e = await thrown(() =>
        w([{ intent: "correct", table: "lunches", row, set: { amount: "25" } }], "25 then"),
      );
      expect([e?.code, e?.detail?.reason, e?.detail?.deletions]).toEqual([
        "not_found",
        "row",
        [p.deletion.id],
      ]);
      expect(await tail()).toBe(at);
    },
    T,
  );
});

describe("a write to a row revoked whole, its creating write pending deletion, items of it left", () => {
  it(
    "state table: two whole revokes, the insert's words deleted, a write at the insert's version or the deletion's: not_found",
    async () => {
      // An insert from 10-01 (#10), two revokes of the whole entity at its version (#20, #30); a
      // deletion of #10's words, pending. With the revokes set aside the entity has no amount and
      // had one without the deletion: gone (03-deletion «Cancelling a deletion and the grace
      // period»), whatever the version and the interval of the write.
      const a = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "5000 from october",
      );
      const entity = a.ops[0].target.entity as string;
      const ver = a.ops[0].ver;
      await w([{ intent: "revoke", table: "budget", entity, ver }], "no budget at all");
      await w([{ intent: "revoke", table: "budget", entity, ver }], "really no budget");
      const d = await confirm(
        (await previewDeletion(s.store, { sources: [await sourceId("5000 from october")] }))
          .binding,
      );
      const at = await tail();
      const fill = (v: string) =>
        w(
          [
            {
              intent: "update",
              table: "budget",
              entity,
              ver: v,
              valid_from: "2026-09-01",
              valid_to: "2026-10-01",
              set: { amount: "1" },
            },
          ],
          "1 in september",
        );
      for (const v of [ver, `v${d.seq}.0`]) {
        const e = await thrown(() => fill(v));
        expect([e?.code, e?.detail?.reason, e?.detail?.deletions]).toEqual([
          "not_found",
          "entity",
          [d.deletion.id],
        ]);
      }
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "event table: a whole revoke and a candidate, the first write's words deleted, a write at its version not_found",
    async () => {
      // #10 45 ("lunch was 45"), a revoke of the whole row at its version (#20), #30 35 at #10's
      // version ("it was 35"): a candidate. A deletion of #10's words, pending. With the revoke set
      // aside no amount in effect is left: gone, a candidate left on it or not.
      const r1 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
        "lunch was 45",
      );
      const row = r1.ops[0].target.row as string;
      const ver = r1.ops[0].ver;
      await w([{ intent: "revoke", table: "lunches", row, ver }], "forget that lunch");
      await w(
        [{ intent: "correct", table: "lunches", row, ver, set: { amount: "35" } }],
        "it was 35",
      );
      await confirm(
        (await previewDeletion(s.store, { sources: [await sourceId("lunch was 45")] })).binding,
      );
      const at = await tail();
      const e = await thrown(() =>
        w([{ intent: "correct", table: "lunches", row, ver, set: { amount: "1" } }], "it was 1"),
      );
      expect([e?.code, e?.detail?.reason]).toEqual(["not_found", "row"]);
      expect(await tail()).toBe(at);
    },
    T,
  );
});

describe("writes while a deletion is pending: entities, withheld revocations, undo", () => {
  it(
    "a write to an entity whose interval revocation's span block a pending deletion lists: judged on the state after the deletion, applied",
    async () => {
      const a = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "5000 from october",
      );
      const entity = a.ops[0].target.entity as string;
      await w(
        [
          {
            intent: "revoke",
            table: "budget",
            entity,
            ver: a.ops[0].ver,
            valid_from: "2026-11-05",
            valid_to: "2026-11-10",
          },
        ],
        "no budget from the 5th to the 10th",
      );
      // The revocation's interval comes from that evidence: its span block is listed, the block
      // saying it is a revocation of an interval stays.
      await confirm(
        (
          await previewDeletion(s.store, {
            sources: [await sourceId("no budget from the 5th to the 10th")],
          })
        ).binding,
      );
      const [cur] = (await query(s.store, ctx(), { table: "budget" })).rows as Any[];
      const at = await tail();
      const r: Any = await w(
        [
          {
            intent: "update",
            table: "budget",
            entity,
            ver: cur.ver,
            valid_from: "2026-12-01",
            set: { amount: "2000" },
          },
        ],
        "2000 from december",
      );
      // At the current version, nothing missed: applied, as the reference evaluator has it.
      expect(r.ops[0].fields.amount.map((x: Any) => x.result)).toEqual(["applied"]);
      expect(await tail()).toBeGreaterThan(at);
    },
    T,
  );

  it(
    "an entity removed whole by a pending deletion: a write to it is not_found, naming the deletion",
    async () => {
      const a = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "4000" } }],
        "4000 from october",
      );
      const entity = a.ops[0].target.entity as string;
      const d = await confirm(
        (await previewDeletion(s.store, { sources: [await sourceId("4000 from october")] }))
          .binding,
      );
      expect((await query(s.store, ctx(), { table: "budget" })).rows).toHaveLength(0);
      const at = await tail();
      const e = await thrown(() =>
        w(
          [
            {
              intent: "update",
              table: "budget",
              entity,
              valid_from: "2026-12-01",
              set: { amount: "2000" },
            },
          ],
          "2000 from december",
        ),
      );
      expect({ code: e?.code, ...e?.detail }).toEqual({
        code: "not_found",
        reason: "entity",
        param: "ops/0",
        deletions: [d.deletion.id],
      });
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "an undo on a row absent even without the pending deletions: the ordinary not_found",
    async () => {
      const r1 = await w(
        [{ intent: "insert", table: "tabs", set: { amount: "45" } }],
        "the tab was 45",
      );
      const row = r1.ops[0].target.row as string;
      const r2 = await w(
        [{ intent: "update", table: "tabs", row, ver: r1.ops[0].ver, set: { note: "by card" } }],
        "paid the tab by card",
      );
      const d1 = await confirm(
        (await previewDeletion(s.store, { sources: [await sourceId("the tab was 45")] })).binding,
      );
      await confirm(
        (await previewDeletion(s.store, { sources: [await sourceId("paid the tab by card")] }))
          .binding,
        "dc_second",
      );
      await carryOut(d1.deletion.id);
      const e = await thrown(() =>
        w([{ table: "tabs", row, revert: { undo: r2.seq } }], "undo the card"),
      );
      expect({ code: e?.code, ...e?.detail }).toEqual({
        code: "not_found",
        reason: "row",
        param: "ops/0",
      });
    },
    T,
  );
});

describe("a deletion after the slot's policy changed", () => {
  it(
    "records the slot's policy version as it is now, in its ctx and in the item it opens",
    async () => {
      // The conflict cleared by a deletion above, after a change of the policy (version 2).
      await policySet(s.store, ctx(), { slot: "home", auto_apply: ["add_table"] });
      const r1 = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "budget is 5000 from october",
      );
      const entity = r1.ops[0].target.entity as string;
      const ver = r1.ops[0].ver;
      await w(
        [
          {
            intent: "update",
            table: "budget",
            entity,
            ver,
            valid_from: "2026-11-10",
            valid_to: "2026-11-20",
            set: { amount: "4000" },
          },
        ],
        "4000 for ten days",
      );
      await w(
        [
          {
            intent: "update",
            table: "budget",
            entity,
            ver,
            valid_from: "2026-09-01",
            valid_to: "2026-12-01",
            set: { amount: "3000" },
          },
        ],
        "3000 from september",
      );
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("4000 for ten days")],
      });
      const receipt = await confirm(binding);
      const blocks = await s.store.read(async (tx) =>
        (
          await tx.query<{ type: string; path: string; body: string }>(
            `SELECT e.type, c.path, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
             WHERE (e.seq = $1 OR e.op = $1) AND c.path IN ('ctx', 'target') ORDER BY e.seq, c.path`,
            [receipt.seq],
          )
        ).rows.map((r) => [r.type, r.path, JSON.parse(r.body).policy_version]),
      );
      expect(blocks).toEqual(
        expect.arrayContaining([
          ["deletion.confirmed", "ctx", 2],
          ["item.created", "target", 2],
        ]),
      );
    },
    T,
  );
});

describe("a deletion as a change of a row: the row its result names, and the fallback", () => {
  const C = `ci_${"3".repeat(26)}`;
  const ctxAs = (actor: string) =>
    createOpsContext({
      tenant: TENANT,
      actor,
      trigger: null,
      task: "w",
      visibility: { kind: "all" },
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: now(),
      confirmation: null,
    });
  /** The `ver` a write head recorded for its op `i`: whether it was current. */
  const verCurrent = async (seq: number) =>
    s.store.read(async (tx) => {
      const r = await tx.query<{ body: string }>(
        `SELECT body FROM log_content WHERE seq = $1 AND path = 'ops/0/target'`,
        [seq],
      );
      return (JSON.parse((r.rows[0] as { body: string }).body) as Any).ver?.current;
    });
  const outcomes = async (seq: number) =>
    s.store.read(async (tx) => {
      const r = await tx.query<{ body: string }>(
        `SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'results/%/target'`,
        [seq],
      );
      return Object.fromEntries(
        r.rows.map((x) => {
          const t = JSON.parse(x.body) as Any;
          return [t.row ?? t.entity, t.outcome];
        }),
      );
    });

  it(
    "one deletion listing two rows: a row it only swapped the giver of is not changed by the other's revert",
    async () => {
      const x = await w([{ intent: "insert", table: "lunches", set: { amount: "12" } }], "lunch X");
      const rx = x.ops[0].target.row as string;
      // One source on both rows: X's amount changed by it, Y added by it.
      const both = await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "X was 20 and Y was 9" }],
        ops: [
          { intent: "update", table: "lunches", row: rx, ver: x.ops[0].ver, set: { amount: "20" } },
          { intent: "insert", table: "lunches", set: { amount: "9" } },
        ],
      } as never);
      const ry = (both as Any).ops[1].target.row as string;
      const yVer = (both as Any).ops[1].ver as string;
      // Y's same value from another source: a corroboration, the ver as it was.
      await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "Y was 9 indeed" }],
        ops: [
          {
            intent: "update",
            table: "lunches",
            row: ry,
            ver: yVer,
            set: { amount: "9" },
            evidence_by_field: { amount: [0] },
          },
        ],
      } as never);
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("X was 20 and Y was 9")],
      });
      const made = await confirm(binding);
      expect(await outcomes(made.seq)).toEqual({
        [rx]: "fields_reverted",
        [ry]: "sources_changed",
      });
      // Y with its ver from before the deletion: current (X's revert is no change of Y).
      const r = await w(
        [{ intent: "update", table: "lunches", row: ry, ver: yVer, set: { amount: "10" } }],
        "Y was 10",
      );
      expect(r.ops[0].fields.amount.result).toBe("applied");
      expect(r.ops[0].fields.amount.merged).toBeUndefined();
      expect(await verCurrent(r.seq)).toBe(true);
    },
    T,
  );

  it(
    "a result target that cannot be read: a write to either row answers inconsistent",
    async () => {
      const x = await w([{ intent: "insert", table: "lunches", set: { amount: "12" } }], "lunch X");
      const rx = x.ops[0].target.row as string;
      const both = await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "X was 20 and Y was 9" }],
        ops: [
          { intent: "update", table: "lunches", row: rx, ver: x.ops[0].ver, set: { amount: "20" } },
          { intent: "insert", table: "lunches", set: { amount: "9" } },
        ],
      } as never);
      const xVer = (both as Any).ops[0].ver as string;
      const ry = (both as Any).ops[1].target.row as string;
      const yVer = (both as Any).ops[1].ver as string;
      // Y's same value from another source: Y stays, its giver swapped by the deletion.
      await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "Y was 9 indeed" }],
        ops: [
          {
            intent: "update",
            table: "lunches",
            row: ry,
            ver: yVer,
            set: { amount: "9" },
            evidence_by_field: { amount: [0] },
          },
        ],
      } as never);
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("X was 20 and Y was 9")],
      });
      const made = await confirm(binding);
      expect(await outcomes(made.seq)).toEqual({
        [rx]: "fields_reverted",
        [ry]: "sources_changed",
      });
      // A damaged log: X's result target has no body. It is metadata no deletion lists, so the
      // judgement cannot tell whether the deletion changed a row; it fails closed.
      await s.store.write(async (tx) => {
        await tx.query(
          `UPDATE log_content SET body = NULL, checksum = NULL
           WHERE seq = $1 AND path LIKE 'results/%/target' AND body::jsonb ->> 'row' = $2`,
          [made.seq, rx] as never,
        );
      });
      const answer = async (row: string, ver: string) => {
        try {
          await w([{ intent: "update", table: "lunches", row, ver, set: { amount: "30" } }], "30");
          return "written";
        } catch (e) {
          return (e as Any).detail?.reason as string;
        }
      };
      expect([await answer(rx, xVer), await answer(ry, yVer)]).toEqual([
        "inconsistent",
        "inconsistent",
      ]);
    },
    T,
  );

  it(
    "the fallback, a giver swapped by a deletion another caller confirmed: the caller's version is current",
    async () => {
      const O = `ci_${"4".repeat(26)}`;
      await registerActors(s.store, [C, O]);
      // O adds the pair from S; the caller changes b (a write of its own, its words kept) and
      // corroborates a from T; C deletes S: a's giver swapped to T, b as it was.
      const added = await write(s.store, ctxAs(O), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "the pair is 1 and 1, said by S" }],
        ops: [{ intent: "insert", table: "pairs", set: { a: "1", b: "1" } }],
      } as never);
      const row = (added as Any).ops[0].target.row as string;
      const mine = await w(
        [
          {
            intent: "update",
            table: "pairs",
            row,
            ver: (added as Any).ops[0].ver,
            set: { b: "2" },
          },
        ],
        "b is 2",
      );
      await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "a is 1 indeed" }],
        ops: [
          {
            intent: "update",
            table: "pairs",
            row,
            ver: mine.ops[0].ver,
            set: { a: "1" },
            evidence_by_field: { a: [0] },
          },
        ],
      } as never);
      const { binding } = await previewDeletion(s.store, {
        sources: [await sourceId("the pair is 1 and 1, said by S")],
      });
      const made = await confirmDeletion(s.store, anchor, ctxAs(C), { binding, handle: "dc_c" });
      expect(await outcomes(made.seq)).toEqual({ [row]: "sources_changed" });
      // No ver: the fallback takes the caller's own write of b (the confirmation is another's);
      // after it only the deletion, no change of the row: current.
      const r = await w([{ intent: "update", table: "pairs", row, set: { b: "3" } }], "b is 3");
      expect(r.ops[0].fields.b.result).toBe("applied");
      expect(r.ops[0].fields.b.merged).toBeUndefined();
      expect(await verCurrent(r.seq)).toBe(true);
    },
    T,
  );
});

describe("a write to an entity no write creates any longer, blocks of it unreadable", () => {
  // A (an insert from 10-01), B (a revoke of 11-01..11-15 at A's version), C (a whole revoke at
  // B's version); A's and B's words deleted in one deletion. No write creates the entity any
  // longer, and C remains. Decoding it needs B's interval block, which the deletion lists.
  const build = async () => {
    const a = await w(
      [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
      "5000 from october",
    );
    const entity = a.ops[0].target.entity as string;
    const ver = a.ops[0].ver;
    const b = await w(
      [
        {
          intent: "revoke",
          table: "budget",
          entity,
          ver,
          valid_from: "2026-11-01",
          valid_to: "2026-11-15",
        },
      ],
      "none in early november",
    );
    await w([{ intent: "revoke", table: "budget", entity, ver: b.ops[0].ver }], "no budget at all");
    const d: Any = await confirm(
      (
        await previewDeletion(s.store, {
          sources: [await sourceId("5000 from october"), await sourceId("none in early november")],
        })
      ).binding,
    );
    const write = () =>
      w(
        [
          {
            intent: "update",
            table: "budget",
            entity,
            ver,
            valid_from: "2026-09-01",
            valid_to: "2026-10-01",
            set: { amount: "1" },
          },
        ],
        "1 in september",
      );
    return { id: d.deletion.id as string, write };
  };

  it(
    "the deletion pending: not_found, naming it",
    async () => {
      // Its words and the interval of one revoke deleted: with the revokes set aside no amount is
      // left, which is told without the blocks this version cannot decode.
      const b = await build();
      const at = await tail();
      const e = await thrown(b.write);
      expect([e?.code, e?.detail?.reason, e?.detail?.deletions]).toEqual([
        "not_found",
        "entity",
        [b.id],
      ]);
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "the deletion carried out: not_found, nothing appended",
    async () => {
      // As while it was pending: no amount is left. Once carried out it names no deletion
      // (03-deletion «Writes after the deletion is carried out»).
      const b = await build();
      await carryOut(b.id);
      const at = await tail();
      const e = await thrown(b.write);
      expect([e?.code, e?.detail?.reason, e?.detail?.deletions]).toEqual([
        "not_found",
        "entity",
        undefined,
      ]);
      expect(await tail()).toBe(at);
    },
    T,
  );
});
