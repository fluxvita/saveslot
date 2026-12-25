// Cancelling a privacy deletion in its grace period: `resolve` `{decision: "cancel"}` on a
// `deletion` item, the kernel's part (04-contract §6 «deletion · cancel», `resolve`;
// 04-contract-types `ResolveReceipt.cancelled`; 03-deletion «Cancelling a deletion and the grace period», «deletion register»; 09 §5.9
// `deletion.cancelled`), on logs the write path and the `delete` operation make. Fixed cases: the
// row back as before the deletion, its sources present again, the registry entry cancelled; the
// items the deletion superseded, opened or refreshed put back as they were; the order of the
// checks (not found, replayed, expired) and what the decision takes; the shapes this version
// refuses. Each case that cancels ends with the log replayed into an empty storage. Fictional
// names.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  type DeletionBinding,
  executeDeletion,
  pending,
  previewDeletion,
  query,
  type ReadTx,
  readTail,
  reconcileLog,
  resolve as resolve$,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { lastOpOf, stepGivesTheSame } from "./testing/activity-step.fixture.ts";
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
const BUDGET = {
  name: "budget",
  kind: "base",
  description: "the monthly budget over time",
  time: { type: "state", granularity: "date" },
  fields: [{ name: "amount", type: "text", required: true, description: "how much" }],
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

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const now = () => `2026-11-10T08:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = (o: { now?: string; visibility?: unknown } = {}) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: (o.visibility ?? { kind: "all" }) as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: o.now ?? now(),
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
const sourceState = (id: string) =>
  s.store.read(async (tx: ReadTx) => {
    const r = await tx.query<{ deletion_state: string }>(
      "SELECT deletion_state FROM sources WHERE source_id = $1",
      [id],
    );
    return r.rows[0]?.deletion_state;
  });
const openItems = () =>
  s.store.read(async (tx) =>
    (
      await tx.query<{ id: string }>(
        "SELECT id FROM pending_items WHERE state = 'open' ORDER BY id",
      )
    ).rows.map((x) => x.id),
  );
const itemState = (id: string) =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ state: string; v: unknown }>(
      "SELECT state, version_op AS v FROM pending_items WHERE id = $1",
      [id],
    );
    return { state: r.rows[0]?.state, version: Number(r.rows[0]?.v) };
  });
/** The events of operation `op` (from its head event): type and target block. */
const opEvents = (op: number) =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ seq: unknown; type: string }>(
      "SELECT seq, type FROM log_events WHERE seq = $1 OR op = $1 ORDER BY seq",
      [op],
    );
    const out: { type: string; target: unknown; restored?: unknown }[] = [];
    for (const e of r.rows) {
      const b = await tx.query<{ path: string; body: string }>(
        "SELECT path, body FROM log_content WHERE seq = $1 AND path IN ('target', 'restored_items') AND body IS NOT NULL",
        [Number(e.seq)],
      );
      const by = Object.fromEntries(b.rows.map((x) => [x.path, JSON.parse(x.body)]));
      out.push({
        type: e.type,
        target: by["target"],
        ...(by["restored_items"] !== undefined ? { restored: by["restored_items"] } : {}),
      });
    }
    return out;
  });
/** Every candidate entry of an item, by path. */
const candidateEntries = (item: string) =>
  s.store.read(async (tx) =>
    (
      await tx.query<{ path: string }>(
        "SELECT content_path AS path FROM pending_entries WHERE item_id = $1 AND content_path LIKE 'candidates/%' ORDER BY 1",
        [item],
      )
    ).rows.map((x) => x.path),
  );
const replaysTheSame = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
};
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
/** Previews and confirms the deletion of the sources whose texts are given. */
const deleteWords = async (...texts: string[]) => {
  const sources = await Promise.all(texts.map(sourceId));
  const { binding } = await previewDeletion(s.store, { sources });
  return confirm(binding, `dc_${texts.join("_").replace(/\W/g, "")}`);
};
const cancel = (id: string, extra: Record<string, unknown> = {}, o: { now?: string } = {}) =>
  resolve$(s.store, ctx(o), { id, decision: "cancel", ...extra }, { anchor }) as Promise<Any>;
const registryState = async (id: string) =>
  (await anchor.read(TENANT as never)).deletions.find((x) => x.deletion === id)?.state;
/** The cancellation's own event (its operation), from the receipt's item version. */
const headOf = (out: Any) => Number(String(out.item_ver).split(".")[1]);
/** The slot's ID and a table's, in the current version. */
const idsOf = (name: string) =>
  s.store.read(async (tx) => {
    const r = await tx.query<{ slot_id: string; body: string }>(
      `SELECT v.slot_id, c.body FROM schema_versions v
       JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
       WHERE v.state = 'current'`,
    );
    const x = r.rows[0] as { slot_id: string; body: string };
    const t = (JSON.parse(x.body) as { tables: { id: string; name: string }[] }).tables.find(
      (y) => y.name === name,
    );
    return { slot: x.slot_id, table: t?.id as string };
  });
const amounts = async (table = "lunches") =>
  (await query(s.store, ctx(), { table })).rows.map((x: Any) => x.values.amount);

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

/** #1 5000 from 10-01; #2 (seen #1) 4000 on [11-10, 11-20); #3 (seen #1) 3000 from 09-01 to 12-01. */
async function budget() {
  const r1 = await w(
    [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
    "budget is 5000 from october",
  );
  const entity = r1.ops[0].target.entity as string;
  const ver = r1.ops[0].ver;
  const upd = (from: string, to: string, amount: string, words: string) =>
    w(
      [
        {
          intent: "update",
          table: "budget",
          entity,
          ver,
          valid_from: from,
          valid_to: to,
          set: { amount },
        },
      ],
      words,
    );
  await upd("2026-11-10", "2026-11-20", "4000", "4000 for ten days");
  await upd("2026-09-01", "2026-12-01", "3000", "3000 from september");
  return { entity, ver };
}

beforeAll(async () => {
  s = await openReusable("saveslot-delete-cancel-");
  scratch = await openReusable("saveslot-delete-cancel-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-delete-cancel-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [LUNCH, BUDGET, KEYED],
    },
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const EXECUTED_AT = "2026-11-12T08:00:00.000Z";
/**
 * A stand-in for a deletion executed at its due time: its tombstone (09 §5.9 `deletion.executed`,
 * the `target` block only) appended, the registry entry `executed`. Returns the tombstone's seq.
 */
async function executeStandIn(id: string): Promise<number> {
  return s.store.write(async (tx) => {
    const t = Number(
      (await tx.query<{ n: unknown }>("SELECT max(seq) + 1 AS n FROM log_events")).rows[0]?.n,
    );
    await tx.query(
      `INSERT INTO log_events (seq, header, header_hash_text, type, actor, at, op)
       VALUES ($1, '{}', 'h', 'deletion.executed', 'system', $2, $1)`,
      [t, EXECUTED_AT],
    );
    await tx.query(
      "INSERT INTO log_content (seq, path, body, checksum_text) VALUES ($1, 'target', $2, 'x')",
      [t, JSON.stringify({ deletion: id, reason: "expiry" })],
    );
    await tx.query("UPDATE deletions SET state = 'executed' WHERE id = $1", [id]);
    return t;
  });
}

describe("a deletion cancelled", () => {
  it(
    "the row back as before, its sources present again, the registry entry cancelled; sent again: replayed",
    async () => {
      const { row } = await lunch();
      const words = await sourceId("no, lunch was 35");
      const receipt = await deleteWords("no, lunch was 35");
      expect(await amounts()).toEqual(["45"]);
      expect(await registryState(receipt.deletion.id)).toBe("pending");
      // The confirmation by sources touches the table its results land in (table_activity).
      const { table } = await idsOf("lunches");
      expect(await lastOpOf(s.store, table)).toBe(await tail());
      const out = await cancel(receipt.deletion.id);
      const seq = await tail();
      // So does its cancellation; the step from format 7 fills both from the log alike.
      expect(await lastOpOf(s.store, table)).toBe(seq);
      await stepGivesTheSame(s.store);
      expect(out).toMatchObject({
        id: receipt.deletion.id,
        type: "deletion",
        decision: "cancel",
        status: "resolved",
        item_ver: `iv_${receipt.deletion.id.slice(3)}.${seq}.0`,
      });
      expect(out.replayed).toBeUndefined();
      expect(out.cancelled).toEqual({
        rows: [{ target: { table: "lunches", row }, ver: `v${seq}.0` }],
        reverted: [],
        restored: [],
        kept_superseded: [],
        kept_effective: [],
        rejudged: [],
        derived: [],
      });
      expect(await amounts()).toEqual(["35"]);
      expect(await sourceState(words)).toBe("present");
      expect(await registryState(receipt.deletion.id)).toBe("cancelled");
      const events = await opEvents(seq);
      expect(events.map((e) => [e.type, e.target])).toEqual([
        ["deletion.cancelled", { deletion: receipt.deletion.id, origin: "request" }],
      ]);
      await replaysTheSame();
      // The same decision again: the receipt rebuilt from the event, nothing appended.
      const again = await cancel(receipt.deletion.id);
      expect(await tail()).toBe(seq);
      expect(again).toMatchObject({ replayed: true, item_ver: out.item_ver });
      expect(again.cancelled.rows).toEqual(out.cancelled.rows);
      expect(again.cancelled.restored).toEqual([]);
    },
    T,
  );

  it(
    "the version a row gets is the cancellation's; a write on it after, with that version, applies",
    async () => {
      const { row } = await lunch();
      const receipt = await deleteWords("no, lunch was 35");
      const out = await cancel(receipt.deletion.id);
      const ver = out.cancelled.rows[0].ver as string;
      const r = await w(
        [{ intent: "correct", table: "lunches", row, ver, set: { amount: "33" } }],
        "actually 33",
      );
      expect(r.ops[0].fields.amount.result).toBe("applied");
      expect(await amounts()).toEqual(["33"]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a row the deletion took away whole: back, with its version",
    async () => {
      const r1 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "12" } }],
        "a lunch of 12",
      );
      const row = r1.ops[0].target.row as string;
      const receipt = await deleteWords("a lunch of 12");
      expect(await amounts()).toEqual([]);
      const out = await cancel(receipt.deletion.id);
      expect(out.cancelled.rows).toEqual([
        { target: { table: "lunches", row }, ver: `v${await tail()}.0` },
      ]);
      expect(await amounts()).toEqual(["12"]);
      await replaysTheSame();
    },
    T,
  );
});

describe("a row's version in the receipt, first and sent again", () => {
  it(
    "an entity with no value at any time after the cancellation: no ver, the first time and replayed",
    async () => {
      const r1 = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "budget is 5000 from october",
      );
      const entity = r1.ops[0].target.entity as string;
      const ver = r1.ops[0].ver;
      for (const words of ["no budget", "still no budget"]) {
        await w(
          [{ intent: "revoke", table: "budget", entity, ver, valid_from: "2026-10-01" }],
          words,
        );
      }
      const receipt = await deleteWords("budget is 5000 from october");
      const out = await cancel(receipt.deletion.id);
      const row = out.cancelled.rows.find((r: Any) => r.target.entity === entity);
      expect(row).toEqual({ target: { table: "budget", entity } });
      const again = await cancel(receipt.deletion.id);
      expect(again.cancelled.rows).toEqual(out.cancelled.rows);
      await replaysTheSame();
    },
    T,
  );
});

describe("the items a deletion changed, as they were", () => {
  it(
    "a conflict the deletion superseded put back (restored_items); the write it put in effect reverted",
    async () => {
      // #1 45; #2 35; #3 30 having seen #1: a candidate against #2. Deleting #2's words puts #3
      // in effect and supersedes the item; cancelling puts both back.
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
      const receipt = await deleteWords("no, lunch was 35");
      expect(await openItems()).toEqual([]);
      const out = await cancel(receipt.deletion.id);
      const seq = headOf(out);
      expect(out.cancelled.restored).toEqual([item]);
      // The write the deletion put in effect (its `write.base`, as the receipt listed it).
      expect(out.cancelled.reverted).toEqual([
        { seq: receipt.now_effective[0]?.seq, target: { table: "lunches", row } },
      ]);
      expect(await openItems()).toEqual([item]);
      expect(await itemState(item)).toEqual({ state: "open", version: seq });
      // Its detail: open, and nothing superseded it (04-contract-types: `superseded` only when
      // `status` is superseded).
      const detail: Any = await pending(s.store, ctx(), { id: item });
      expect(detail.status).toBe("open");
      expect("superseded" in detail).toBe(false);
      expect(await amounts()).toEqual(["35"]);
      const events = await opEvents(seq);
      expect(events.map((e) => [e.type, e.restored])).toEqual([["deletion.cancelled", [item]]]);
      await replaysTheSame();
      const restated = await s.store.read(async (tx) =>
        Number(
          (
            await tx.query<{ n: unknown }>(
              "SELECT count(*) AS n FROM log_content WHERE seq = $1 AND path LIKE 'restated/%'",
              [seq],
            )
          ).rows[0]?.n,
        ),
      );
      expect(restated).toBeGreaterThan(0);
      // Sent again: rebuilt from the event, which restates; what the log does not keep apart (the
      // writes turned back, the derived values) is listed as omitted.
      const again = await cancel(receipt.deletion.id);
      expect(again).toMatchObject({ replayed: true, item_ver: out.item_ver });
      expect(again.cancelled).toMatchObject({
        rows: out.cancelled.rows,
        restored: [item],
        reverted: [],
        derived: [],
      });
      expect(again.omitted).toEqual(["lists", "derived_values"]);
      // The item takes a decision again, the row no longer affected by a pending deletion.
      const decided = await resolve$(s.store, ctx(), {
        id: item,
        item_ver: `iv_${item.slice(3)}.${seq}.0`,
        decision: "keep_effective",
      });
      expect(decided).toMatchObject({ status: "resolved" });
      await replaysTheSame();
    },
    T,
  );

  it(
    "an awaiting item the deletion opened superseded (deletion_cancelled), the conflict it succeeded put back",
    async () => {
      const { entity } = await budget();
      const before = await openItems();
      expect(before).toHaveLength(1);
      const receipt = await deleteWords("4000 for ten days");
      const opened = receipt.now_awaiting[0]?.item.id as string;
      expect(await openItems()).toEqual([opened]);
      const out = await cancel(receipt.deletion.id);
      const seq = headOf(out);
      expect(out.cancelled.restored).toEqual(before);
      expect(await openItems()).toEqual(before);
      expect((await itemState(opened)).state).toBe("superseded");
      const events = await opEvents(seq);
      expect(events.map((e) => [e.type, e.target])).toEqual([
        ["deletion.cancelled", { deletion: receipt.deletion.id, origin: "request" }],
        ["item.superseded", { item: opened, reason: "deletion_cancelled", by_event: seq }],
      ]);
      expect(out.cancelled.rows.map((r: Any) => r.target)).toEqual([{ table: "budget", entity }]);
      await replaysTheSame();
    },
    T,
  );

  it(
    "a candidate the deletion dropped from an open item put back (entries_restored, restored_candidates)",
    async () => {
      // #1 45; #2 35; #3 30 and #4 25 each having seen #1. Deleting #3's words drops its
      // candidate; cancelling puts it back at its index.
      const { row, first } = await lunch();
      const stale = (amount: string, words: string) =>
        w(
          [{ intent: "correct", table: "lunches", row, ver: first.ops[0].ver, set: { amount } }],
          words,
        );
      await stale("30", "it was 30");
      await stale("25", "it was 25");
      const item = (await openItems())[0] as string;
      const all = await candidateEntries(item);
      expect(all).toHaveLength(2);
      const receipt = await deleteWords("it was 30");
      expect(await candidateEntries(item)).toEqual([all[1]]);
      const out = await cancel(receipt.deletion.id);
      const seq = headOf(out);
      // The item stayed open; its candidate is put back: listed among the items restored.
      expect(out.cancelled.restored).toEqual([item]);
      expect((await cancel(receipt.deletion.id)).cancelled.restored).toEqual([item]);
      const k = Number(all[0]?.split("/")[1]);
      const events = await opEvents(seq);
      expect(events.map((e) => [e.type, e.target])).toEqual([
        ["deletion.cancelled", { deletion: receipt.deletion.id, origin: "request" }],
        ["item.refreshed", { item, cause: "entries_restored", restored_candidates: [k] }],
      ]);
      expect(await candidateEntries(item)).toEqual(all);
      const detail: Any = await pending(s.store, ctx(), { id: item });
      expect(detail.candidates.map((c: Any) => c.index).sort()).toEqual(
        all.map((p) => Number(p.split("/")[1])).sort(),
      );
      await replaysTheSame();
      // A decision on the item reads the row's log, which now holds refreshes re-giving candidate
      // blocks: judging such a row is not in this version (the write path does not read the
      // deletion phase's events yet). Refused as such, nothing appended.
      const at = await tail();
      const e = await thrown(() =>
        resolve$(s.store, ctx(), {
          id: item,
          item_ver: detail.item_ver,
          decision: "take_candidate",
          candidate: k,
        }),
      );
      expect([e?.code, e?.detail?.reason]).toEqual(["internal", "not_implemented"]);
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "an item the deletion refreshed only for a listed entry: given again on the state after (entries_restored)",
    async () => {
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
      const detailBefore: Any = await pending(s.store, ctx(), { id: item });
      const receipt = await deleteWords("lunch was 45");
      const out = await cancel(receipt.deletion.id);
      const seq = headOf(out);
      const events = await opEvents(seq);
      expect(events.map((e) => [e.type, e.target])).toEqual([
        ["deletion.cancelled", { deletion: receipt.deletion.id, origin: "request" }],
        ["item.refreshed", { item, cause: "entries_restored" }],
      ]);
      expect(out.cancelled.restored).toEqual([]);
      const detailAfter: Any = await pending(s.store, ctx(), { id: item });
      const { item_ver: _a, ...a } = detailBefore;
      const { item_ver: _b, ...b } = detailAfter;
      expect(b).toEqual(a);
      await replaysTheSame();
      // No candidate given again: the row is judged as before, and the item takes a decision.
      const decided = await resolve$(s.store, ctx(), {
        id: item,
        item_ver: detailAfter.item_ver,
        decision: "keep_effective",
      });
      expect(decided).toMatchObject({ status: "resolved" });
      await replaysTheSame();
    },
    T,
  );
});

describe("an item a cancellation put back, for the deletions and cancellations after it", () => {
  /** #1 45; #2 35 (seen #1); #3 30 (seen #1): a candidate against #2, in conflict item C. */
  async function conflict() {
    const { row, first } = await lunch();
    await w(
      [{ intent: "correct", table: "lunches", row, ver: first.ops[0].ver, set: { amount: "30" } }],
      "it was 30",
    );
    const item = (await openItems())[0] as string;
    return { row, item };
  }

  it(
    "a cancellation putting back an item whose previous value another pending deletion lists: refused, nothing written",
    async () => {
      const { item } = await conflict();
      // A: #2's words: #3 takes effect, C superseded. B, with A pending: #1's words, and B lists
      // C's previous value (#1's), C being closed then: no refresh gives it again.
      const a = await deleteWords("no, lunch was 35");
      const b = await deleteWords("lunch was 45");
      expect(await openItems()).toEqual([]);
      // Cancelling A would put C back open, and B, carried out, would clear its previous value,
      // leaving C open without it: refused in this version (07-scope «Cancellations in this
      // version»: `items_restored`), the item named.
      const at = await tail();
      const e = await thrown(() => cancel(a.deletion.id));
      expect([e?.code, e?.detail?.reason, e?.detail?.kind, e?.detail?.item]).toEqual([
        "internal",
        "not_implemented",
        "items_restored",
        item,
      ]);
      // B, still pending on the same row, is named to be cancelled first.
      expect(e?.detail?.deletions).toEqual([b.deletion.id]);
      expect(await tail()).toBe(at);
      expect(await registryState(a.deletion.id)).toBe("pending");
      expect(await openItems()).toEqual([]);
      // B cancelled first, its list no longer counts: A's cancellation puts C back.
      await cancel(b.deletion.id);
      const first = await cancel(a.deletion.id);
      expect(first.cancelled.restored).toEqual([item]);
      expect(await openItems()).toEqual([item]);
      expect(await amounts()).toEqual(["35"]);
      await replaysTheSame();
    },
    T,
  );

  // One deletion of two rows, each as `conflict` leaves it, with a later one on one of them or on
  // both; the rows are gone through in the order of their IDs, so each part is played by either.
  const twoRows = async () => {
    const out: { row: string; words: (n: string) => string }[] = [];
    for (const day of ["monday", "tuesday"]) {
      const words = (n: string) => `${day} lunch at ${n}`;
      const one = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "45" } }],
        words("45"),
      );
      const row = one.ops[0].target.row as string;
      const correct = (amount: string, ver?: string) =>
        w(
          [
            {
              intent: "correct",
              table: "lunches",
              row,
              ...(ver !== undefined ? { ver } : {}),
              set: { amount },
            },
          ],
          words(amount),
        );
      await correct("35");
      await correct("30", one.ops[0].ver);
      out.push({ row, words });
    }
    return out.sort((a, b) => (a.row < b.row ? -1 : 1));
  };

  it.each([0, 1])(
    "two rows, the one written on since at place %i by ID: refused for that write, no deletion named to cancel first",
    async (written) => {
      const rows = await twoRows();
      const other = rows[1 - written] as (typeof rows)[number];
      const b = rows[written] as (typeof rows)[number];
      const d1 = await deleteWords(other.words("35"), b.words("35"));
      await deleteWords(other.words("45"));
      const now: Any = await query(s.store, ctx(), { table: "lunches" });
      const ver = now.rows.find((x: Any) => x.row === b.row).ver;
      await w(
        [{ intent: "correct", table: "lunches", row: b.row, ver, set: { amount: "31" } }],
        "make it 31",
      );
      const e = await thrown(() => cancel(d1.deletion.id));
      expect([e?.detail?.kind, e?.detail?.deletions]).toEqual(["ops_after_deletion", undefined]);
    },
    T,
  );

  it.each([0, 1])(
    "two rows, each with a later deletion, the last one's at place %i by ID: both named, the last first, and that way goes through",
    async (last) => {
      const rows = await twoRows();
      const at = (i: number) => rows[i] as (typeof rows)[number];
      const d1 = await deleteWords(at(0).words("35"), at(1).words("35"));
      const d2 = await deleteWords(at(1 - last).words("45"));
      const d3 = await deleteWords(at(last).words("45"));
      const e = await thrown(() => cancel(d1.deletion.id));
      expect([e?.detail?.kind, e?.detail?.deletions]).toEqual([
        "items_restored",
        [d3.deletion.id, d2.deletion.id],
      ]);
      for (const x of [d3, d2, d1]) await cancel(x.deletion.id);
      expect((await openItems()).length).toBe(2);
      await replaysTheSame();
    },
    T,
  );

  it(
    "the row written after the refusal: refused for that write then, and no deletion named to cancel first",
    async () => {
      const { row } = await conflict();
      const a = await deleteWords("no, lunch was 35");
      await deleteWords("lunch was 45");
      expect((await thrown(() => cancel(a.deletion.id)))?.detail?.kind).toBe("items_restored");
      const now: Any = await query(s.store, ctx(), { table: "lunches" });
      await w(
        [{ intent: "correct", table: "lunches", row, ver: now.rows[0].ver, set: { amount: "31" } }],
        "make it 31",
      );
      const e = await thrown(() => cancel(a.deletion.id));
      expect(e?.detail?.kind).toBe("ops_after_deletion");
      expect(e?.detail?.deletions).toBeUndefined();
    },
    T,
  );

  it(
    "the competing write deleted again after the cancellation: the candidate takes effect, the item put back superseded",
    async () => {
      const { item } = await conflict();
      const a = await deleteWords("no, lunch was 35");
      await cancel(a.deletion.id);
      expect(await openItems()).toEqual([item]);
      // The same words again: as when first deleted.
      const again = await deleteWords("no, lunch was 35");
      expect(again.superseded).toEqual([{ item, type: "conflict", reason: "deleted" }]);
      expect(await openItems()).toEqual([]);
      expect(await amounts()).toEqual(["30"]);
      await replaysTheSame();
    },
    T,
  );

  /** On the budget: #1 5000 from 10-01; #2 4000 from 11-01 (seen #1); #3 3000 from 11-01 (seen #1). */
  async function budgetConflict() {
    const r1 = await w(
      [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
      "budget is 5000 from october",
    );
    const entity = r1.ops[0].target.entity as string;
    const ver = r1.ops[0].ver;
    const upd = (amount: string, words: string) =>
      w(
        [
          {
            intent: "update",
            table: "budget",
            entity,
            ver,
            valid_from: "2026-11-01",
            set: { amount },
          },
        ],
        words,
      );
    await upd("4000", "4000 from november");
    await upd("3000", "3000 from november");
    const item = (await openItems())[0] as string;
    return { entity, item };
  }
  const budgetNow = async () =>
    (await query(s.store, ctx(), { table: "budget" })).rows.map(
      (x: Any) => `${x.valid_from ?? x.valid?.from ?? ""}:${x.values.amount}`,
    );

  it(
    "a state table: a cancellation putting back an item whose previous value another pending deletion lists is refused; with that one cancelled first, the competing write deleted again",
    async () => {
      const { item } = await budgetConflict();
      expect(item).toBeDefined();
      const before = await budgetNow();
      const a = await deleteWords("4000 from november");
      const b = await deleteWords("budget is 5000 from october");
      // As on the row above: B lists the item's previous value (#1's), the item closed then.
      // Cancelling A would put it back open, and B, carried out, would clear that value:
      // refused, nothing written.
      const at = await tail();
      const e = await thrown(() => cancel(a.deletion.id));
      expect([e?.code, e?.detail?.reason, e?.detail?.kind, e?.detail?.item]).toEqual([
        "internal",
        "not_implemented",
        "items_restored",
        item,
      ]);
      // B, still pending on the same row, is named to be cancelled first.
      expect(e?.detail?.deletions).toEqual([b.deletion.id]);
      expect(await tail()).toBe(at);
      await cancel(b.deletion.id);
      const first = await cancel(a.deletion.id);
      expect(first.cancelled.restored).toEqual([item]);
      expect(await openItems()).toEqual([item]);
      expect(await budgetNow()).toEqual(before);
      await replaysTheSame();
      // The competing write deleted again: the item put back is superseded.
      const again = await deleteWords("4000 from november");
      expect(again.superseded.map((x: Any) => x.item)).toEqual([item]);
      expect(await openItems()).toEqual([]);
      await replaysTheSame();
    },
    T,
  );
});

describe("a cancellation on an entity another pending deletion reaches through a revoke", () => {
  it(
    "a revoke's interval source deleted, the written value's too, that second deletion cancelled",
    async () => {
      // #1 5000 from 10-01; #2 revokes [11-01, 11-05); #3 revokes the whole entity; #4 undoes #3.
      // D7 deletes #2's words, D8 #1's; D8 is cancelled, D7 still pending.
      const r1 = await w(
        [{ intent: "insert", table: "budget", valid_from: "2026-10-01", set: { amount: "5000" } }],
        "budget is 5000 from october",
      );
      const entity = r1.ops[0].target.entity as string;
      const r2 = await w(
        [
          {
            intent: "revoke",
            table: "budget",
            entity,
            ver: r1.ops[0].ver,
            valid_from: "2026-11-01",
            valid_to: "2026-11-05",
          },
        ],
        "no budget in the first days of november",
      );
      const r3 = await w(
        [{ intent: "revoke", table: "budget", entity, ver: r2.ops[0].ver }],
        "no budget at all",
      );
      const r4 = await w(
        [
          {
            table: "budget",
            entity,
            ver: r3.ops[0].ver,
            acknowledge: ["overwrite"],
            revert: { undo: r3.seq ?? r3.ops[0].seq },
          },
        ],
        "undo that",
      );
      expect(r4.ops[0]).toBeDefined();
      const spans = async () =>
        (await query(s.store, ctx(), { table: "budget" })).rows.map(
          (x: Any) => `${x.valid_from ?? ""}..${x.valid_to ?? ""} ${x.values.amount}`,
        );
      await deleteWords("no budget in the first days of november");
      // D7 pending: the November revoke's interval gone.
      const one = await spans();
      expect(one.length).toBeGreaterThan(0);
      const d8 = await deleteWords("budget is 5000 from october");
      expect(await spans()).toEqual([]);
      // D8 cancelled, D7 still pending: as with D7 alone. The undo's restore is still a
      // contribution: D7 listed its own interval block and gave the interval again.
      const out = await cancel(d8.deletion.id);
      expect(out.status).toBe("resolved");
      expect(await spans()).toEqual(one);
      await replaysTheSame();
    },
    T,
  );
});

describe("the order of the checks, and what the decision takes", () => {
  it(
    "not there, or in a slot not seen whole: not_found; another decision: invalid_argument with cancel",
    async () => {
      await lunch();
      const receipt = await deleteWords("no, lunch was 35");
      const at = await tail();
      const e1 = await thrown(() => cancel(`pi_${"9".repeat(16)}`));
      expect([e1?.code, e1?.detail?.reason]).toEqual(["not_found", "item"]);
      const { slot, table } = await idsOf("lunches");
      const some = { kind: "scoped", slots: [{ slot, tables: [{ table }] }] };
      const e2 = await thrown(() =>
        resolve$(
          s.store,
          ctx({ visibility: some }),
          { id: receipt.deletion.id, decision: "cancel" },
          { anchor },
        ),
      );
      expect([e2?.code, e2?.detail?.reason]).toEqual(["not_found", "item"]);
      // What the request carries does not tell an invisible deletion from one not there.
      const e2b = await thrown(() =>
        resolve$(
          s.store,
          ctx({ visibility: some }),
          { id: receipt.deletion.id, decision: "cancel", note: "x" },
          { anchor },
        ),
      );
      expect([e2b?.code, e2b?.detail?.reason]).toEqual(["not_found", "item"]);
      const e3 = await thrown(() =>
        resolve$(s.store, ctx(), { id: receipt.deletion.id, decision: "confirm" }, { anchor }),
      );
      expect([e3?.code, e3?.detail?.allowed_values]).toEqual(["invalid_argument", ["cancel"]]);
      const e4 = await thrown(() => cancel(receipt.deletion.id, { note: "changed my mind" }));
      expect([e4?.code, e4?.detail?.param]).toEqual(["invalid_argument", "note"]);
      expect(await tail()).toBe(at);
      expect(await registryState(receipt.deletion.id)).toBe("pending");
    },
    T,
  );

  it(
    "a deletion item's detail by its ID: the item the cancellation takes, open with `cancel`",
    async () => {
      await lunch();
      const receipt = await deleteWords("no, lunch was 35");
      const d: Any = await pending(s.store, ctx(), { id: receipt.deletion.id });
      expect([d.id, d.type, d.status, d.item_ver, d.decisions]).toEqual([
        receipt.deletion.id,
        "deletion",
        "open",
        receipt.deletion.item_ver,
        ["cancel"],
      ]);
    },
    T,
  );

  it(
    "an explicit idempotency key used for another request: refused, nothing appended (04-contract «Idempotency»)",
    async () => {
      const r1 = await w(
        [{ intent: "insert", table: "lunches", set: { amount: "12" } }],
        "a lunch of 12",
      );
      await w([{ intent: "insert", table: "lunches", set: { amount: "15" } }], "a lunch of 15");
      expect(r1.ops[0].target.row).toBeDefined();
      const a = await deleteWords("a lunch of 12");
      const b = await deleteWords("a lunch of 15");
      await cancel(a.deletion.id, { idempotency_key: "undo-1" });
      // The same key, another deletion's cancellation.
      const at = await tail();
      const e1 = await thrown(() => cancel(b.deletion.id, { idempotency_key: "undo-1" }));
      expect([e1?.code, e1?.detail?.reason]).toEqual(["invalid_argument", "idempotency_key_reuse"]);
      // The same key, a write.
      const e2 = await thrown(() =>
        write(s.store, ctx(), {
          sv: 1,
          idempotency_key: "undo-1",
          evidence: [{ kind: "user_message", text: "a lunch of 20" }],
          ops: [{ intent: "insert", table: "lunches", set: { amount: "20" } }],
        }),
      );
      expect([e2?.code, e2?.detail?.reason]).toEqual(["invalid_argument", "idempotency_key_reuse"]);
      expect(await tail()).toBe(at);
      expect(await registryState(b.deletion.id)).toBe("pending");
      // The same key, the same cancellation: replayed.
      expect((await cancel(a.deletion.id, { idempotency_key: "undo-1" })).replayed).toBe(true);
    },
    T,
  );

  it(
    "item_ver not checked: any one, or none, is taken",
    async () => {
      await lunch();
      const receipt = await deleteWords("no, lunch was 35");
      const out = await cancel(receipt.deletion.id, {
        item_ver: `iv_${receipt.deletion.id.slice(3)}.1.0`,
      });
      expect(out.status).toBe("resolved");
    },
    T,
  );

  it(
    "past its due time: item_closed (expired), with when it was due; nothing appended",
    async () => {
      await lunch();
      const receipt = await deleteWords("no, lunch was 35");
      const at = await tail();
      const e = await thrown(() =>
        cancel(receipt.deletion.id, {}, { now: "2026-11-12T08:00:00.000Z" }),
      );
      expect([e?.code, e?.detail?.reason, e?.detail?.expires_at]).toEqual([
        "item_closed",
        "expired",
        receipt.deletion.expires_at,
      ]);
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "executed: item_closed (expired), with the execute branch's resolution; nothing appended",
    async () => {
      await lunch();
      const receipt = await deleteWords("no, lunch was 35");
      // No deletion is executed in this version (07-scope-v1 §7): its tombstone and registry state
      // stand in by hand.
      const seq = await executeStandIn(receipt.deletion.id);
      const at = await tail();
      const e = await thrown(() => cancel(receipt.deletion.id));
      expect({ code: e?.code, ...e?.detail }).toEqual({
        code: "item_closed",
        reason: "expired",
        resolution: { executed: true, seq, at: EXECUTED_AT, reason: "expiry" },
      });
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "executed without its tombstone: internal (inconsistent), nothing appended",
    async () => {
      await lunch();
      const receipt = await deleteWords("no, lunch was 35");
      await s.store.write(async (tx) => {
        await tx.query("UPDATE deletions SET state = 'executed' WHERE id = $1", [
          receipt.deletion.id,
        ]);
      });
      const at = await tail();
      const e = await thrown(() => cancel(receipt.deletion.id));
      expect([e?.code, e?.detail?.reason]).toEqual(["internal", "inconsistent"]);
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "without the anchor store: internal, nothing appended",
    async () => {
      await lunch();
      const receipt = await deleteWords("no, lunch was 35");
      const at = await tail();
      const e = await thrown(() =>
        resolve$(s.store, ctx(), { id: receipt.deletion.id, decision: "cancel" }),
      );
      expect(e?.code).toBe("internal");
      expect(await tail()).toBe(at);
    },
    T,
  );

  it(
    "cancel on another item type: invalid_argument, the decisions it takes",
    async () => {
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
      const e = await thrown(() => resolve$(s.store, ctx(), { id: item, decision: "cancel" }));
      expect([e?.code, e?.detail?.reason]).toEqual(["invalid_argument", "malformed"]);
    },
    T,
  );
});

describe("two pending deletions on the same row", () => {
  for (const which of ["first", "second"] as const) {
    it(
      `the ${which} cancelled: as if only the other was confirmed`,
      async () => {
        await lunch();
        const a = await deleteWords("no, lunch was 35");
        const b = await deleteWords("lunch was 45");
        expect(await amounts()).toEqual([]);
        await cancel((which === "first" ? a : b).deletion.id);
        // Only the other's words deleted: the first's (35) or the second's (45) back.
        expect(await amounts()).toEqual(which === "first" ? ["35"] : ["45"]);
        await replaysTheSame();
        // The other cancelled too: as before both.
        await cancel((which === "first" ? b : a).deletion.id);
        expect(await amounts()).toEqual(["35"]);
        await replaysTheSame();
      },
      T,
    );
  }
});

describe("the shapes this version refuses", () => {
  it(
    "a write judged on a row no write creates any longer, in the grace period: the cancellation then refused, ops_after_deletion",
    async () => {
      // #10 45, a whole revoke at its version, 35 at #10's version (a candidate); #10's words
      // deleted. No write creates the row any longer and items of it remain, so a write at #10's
      // version is judged (03-deletion «Cancelling a deletion and the grace period»), not refused as gone. It is an operation on
      // the row after the deletion: a cancellation of the deletion is then refused (07-scope
      // «The grace period of 24 hours, cancelling (without checking the item version), writes and resends within the grace period»), the deletion still pending.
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
      const receipt = await deleteWords("lunch was 45");
      const before = await tail();
      await w(
        [{ intent: "correct", table: "lunches", row, ver, set: { amount: "1" } }],
        "it was 1",
      );
      expect(await tail()).toBeGreaterThan(before);
      const at = await tail();
      const e = await thrown(() => cancel(receipt.deletion.id));
      expect([e?.code, e?.detail?.reason, e?.detail?.kind]).toEqual([
        "internal",
        "not_implemented",
        "ops_after_deletion",
      ]);
      expect(await tail()).toBe(at);
      expect(await registryState(receipt.deletion.id)).toBe("pending");
    },
    T,
  );

  it(
    "a write on an affected row after the deletion: ops_after_deletion, nothing appended",
    async () => {
      const { row } = await lunch();
      const receipt = await deleteWords("no, lunch was 35");
      const ver = receipt.rows[0]?.ver as string;
      await w(
        [{ intent: "correct", table: "lunches", row, ver, set: { amount: "40" } }],
        "it was 40",
      );
      const at = await tail();
      const e = await thrown(() => cancel(receipt.deletion.id));
      expect([e?.code, e?.detail?.reason, e?.detail?.kind]).toEqual([
        "internal",
        "not_implemented",
        "ops_after_deletion",
      ]);
      // It says that the deletion goes on, and when.
      expect(e?.message).toContain("The deletion is still pending");
      expect(e?.message).toContain(receipt.deletion.expires_at);
      expect(await tail()).toBe(at);
      expect(await registryState(receipt.deletion.id)).toBe("pending");
    },
    T,
  );

  it(
    "an open item on the row the deletion changes: every decision refused in the grace period (pending_deletion_target), so none takes the cancellation away; it goes through",
    async () => {
      const { row, first } = await lunch();
      // From the first version: a candidate against the 35.
      await w(
        [{ intent: "update", table: "lunches", row, ver: first.ops[0].ver, set: { amount: "30" } }],
        "lunch was 30",
      );
      const item = async () =>
        ((await pending(s.store, ctx(), {})) as Any).items.find(
          (x: Any) => x.type === "conflict",
        ) as Any;
      expect(await item()).toBeDefined();
      const receipt = await deleteWords("lunch was 45");
      const open = await item();
      expect(open).toBeDefined();
      const at = await tail();
      for (const decision of [
        { decision: "keep_effective" },
        { decision: "take_candidate", candidate: 0 },
        { decision: "take_previous" },
      ]) {
        const e = await thrown(() =>
          resolve$(s.store, ctx(), { id: open.id, item_ver: open.item_ver, ...decision } as Any),
        );
        expect(e?.detail?.reason, decision.decision).toBe("pending_deletion_target");
      }
      expect(await tail()).toBe(at);
      expect((await cancel(receipt.deletion.id)).status).toBe("resolved");
    },
    T,
  );

  it(
    "cancelled first, then written to: a new deletion that touches the row is refused, ops_after_deletion, whichever words it is of",
    async () => {
      const { row } = await lunch();
      const receipt = await deleteWords("no, lunch was 35");
      const out = await cancel(receipt.deletion.id);
      const ver = out.cancelled.rows[0].ver as string;
      await w(
        [{ intent: "correct", table: "lunches", row, ver, set: { amount: "40" } }],
        "it was 40",
      );
      for (const words of ["no, lunch was 35", "lunch was 45", "it was 40"]) {
        const e = await thrown(() => deleteWords(words));
        expect(e?.detail?.kind, words).toBe("ops_after_deletion");
      }
      expect(await amounts()).toEqual(["40"]);
    },
    T,
  );

  // The budget (a state table): one write's words deleted and carried out, its tombstone clearing
  // blocks of the entity's own (a value, an interval); another's deletion then cancelled.
  const REVOKE = "no budget in the first week of november";
  const WORDS = ["budget is 5000 from october", "4000 for ten days", "3000 from september", REVOKE];
  for (const [done, undone] of WORDS.flatMap((a) =>
    WORDS.filter((b) => b !== a).map((b) => [a, b] as const),
  ))
    it(
      `another deletion carried out on the entity (${done}), then "${undone}" cancelled: executed_deletion_on_row, nothing appended`,
      async () => {
        const { entity, ver } = await budget();
        await w(
          [
            {
              intent: "revoke",
              table: "budget",
              entity,
              ver,
              valid_from: "2026-11-01",
              valid_to: "2026-11-07",
            },
          ],
          REVOKE,
        );
        const first = await deleteWords(done);
        const second = await deleteWords(undone);
        await executeDeletion(s.store, anchor, {
          tenant: TENANT as never,
          id: first.deletion.id,
          now: now() as never,
        });
        const at = await tail();
        const e = await thrown(() => cancel(second.deletion.id));
        expect([e?.code, e?.detail?.reason, e?.detail?.kind]).toEqual([
          "internal",
          "not_implemented",
          "executed_deletion_on_row",
        ]);
        expect(await tail()).toBe(at);
        expect(await registryState(second.deletion.id)).toBe("pending");
      },
      T,
    );
});
