// Cancelling deletions on a field group whose fields cite sources of their own (03-deletion
// «Cancelling a deletion and the grace period»; 07-scope-v1 «Cancellations in this version»;
// #1534). Each sample: a row, one or two changes to it in effect, one to three stale writes, each
// giving one or both fields of the group, each field and (on the state table) the dates from words
// of their own or shared; then one to three deletions, each of some of the words, and all of them
// cancelled in a random order.
//
// - A cancellation goes through, or is refused naming the later deletions to cancel first; those
//   cancelled, in that order, it goes through. Refused without naming any, after an earlier one was
//   cancelled out of order, another of those left goes through, or all of them are refused for the
//   entries another lists, which this version does not lift (#711). Cancelled latest first, each
//   goes through, and whatever was deleted comes back.
// - What a person sees (the row, the open items and their candidates) is that of the deletions left:
//   the same as when the same ones were pending before, and with none left, as before the first.
// - The log replays from empty to the same tables after every step.
//
// Fictional data.

import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  pending,
  previewDeletion,
  query,
  type ReadTx,
  reconcileLog,
  schemaDraft,
  WriteError,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 600_000 });
const RUNS = propRuns(15);
const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : process.env["PROP_COVERAGE"] === undefined
      ? 20261224
      : undefined;
const TENANT = `tn_${"3".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const change = fc.record({
  fields: fc.constantFrom("both" as const, "both" as const, "amount" as const, "place" as const),
  /** Which words the dates are from: those of the first field, the last, or their own. */
  dates: fc.constantFrom("first" as const, "last" as const, "own" as const),
});
const sample = fc.record({
  seen: fc.array(change, { minLength: 1, maxLength: 2 }),
  stale: fc.array(change, { minLength: 1, maxLength: 3 }),
  /** Whether the first deletion takes one of the two fields of a candidate, or any words. */
  part: fc.boolean(),
  deletions: fc.array(fc.array(fc.nat(30), { minLength: 1, maxLength: 2 }), {
    minLength: 1,
    maxLength: 3,
  }),
  /** The order they are cancelled in; none: the latest first. */
  order: fc.option(fc.array(fc.nat(5), { minLength: 3, maxLength: 3 }), { nil: undefined }),
});
type Sample = typeof sample extends fc.Arbitrary<infer S> ? S : never;

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
beforeAll(async () => {
  s = await openReusable("saveslot-cancel-part-prop-");
  scratch = await openReusable("saveslot-cancel-part-prop-scratch-");
  dir = mkdtempSync(join(tmpdir(), "saveslot-cancel-part-prop-anchor-"));
}, 180_000);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  rmSync(dir, { recursive: true, force: true });
}, 180_000);

let anchors = 0;
describe.each([
  { name: "timeless", time: { type: "none" } },
  { name: "state", time: { type: "state", granularity: "date" } },
])("$name table", ({ name, time }) => {
  const isState = name === "state";
  const seen: Record<string, number> = {};
  const count = (k: string) => {
    seen[k] = (seen[k] ?? 0) + 1;
  };

  async function check(p: Sample): Promise<void> {
    await s.reset();
    const anchor: AnchorStore = openFileAnchorStore(join(dir, `anchor-${++anchors}.json`));
    let minute = 0;
    let n = 0;
    const ctx = () =>
      createOpsContext({
        tenant: TENANT,
        actor: USER,
        trigger: null,
        task: "w",
        visibility: { kind: "all" },
        idempotency_window: 600_000,
        idempotency_key_window: 86_400_000,
        now: new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++minute * 60_000).toISOString(),
        confirmation: null,
      });
    const rows = async (q: string, params: unknown[] = []): Promise<Any[]> =>
      (await s.store.read((tx: ReadTx) => tx.query(q, params as never))).rows as Any[];
    await createTenant(s.store, ctx());
    await schemaDraft(s.store, ctx(), {
      document: {
        slot: "home",
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "trips",
            kind: "base",
            description: "a price and what it is for, changed together",
            time,
            fields: [
              { name: "amount", type: "text", required: true, description: "what it cost" },
              { name: "place", type: "text", description: "where to" },
            ],
            together: [["amount", "place"]],
          },
        ],
      },
    } as never);

    /** Every words sent, but the first write's, which keep the row there. */
    const words: string[] = [];
    const send = async (op: Record<string, unknown>, evidence: string[]): Promise<Any> =>
      write(s.store, ctx(), {
        sv: 1,
        evidence: evidence.map((text) => ({ kind: "user_message", text })),
        ops: [{ table: "trips", ...op }],
      } as never);
    const first = await send(
      {
        intent: "insert",
        ...(isState ? { valid_from: "2026-10-01" } : {}),
        set: { amount: "0", place: "home" },
      },
      ["the first"],
    );
    const target = first.ops[0].target;
    /** The words of each field of the writes that give both. */
    const parts: string[][] = [];
    const update = async (c: Sample["seen"][number], ver: string) => {
      const k = ++n;
      const fields = c.fields === "both" ? ["amount", "place"] : [c.fields];
      const said = fields.map((f) => `${f} of ${k}`);
      const own = isState && c.dates === "own";
      const evidence = own ? [...said, `dates of ${k}`] : said;
      const r = await send(
        {
          intent: "update",
          ...(isState ? { entity: target.entity } : { row: target.row }),
          ver,
          ...(isState ? { valid_from: "2026-10-01", valid_to: "2026-12-01" } : {}),
          set: Object.fromEntries(fields.map((f) => [f, `${f} ${k}`])),
          evidence_by_field: {
            ...Object.fromEntries(fields.map((f, i) => [f, [i]])),
            ...(isState
              ? { valid: [own ? fields.length : c.dates === "first" ? 0 : fields.length - 1] }
              : {}),
          },
        },
        evidence,
      );
      words.push(...evidence);
      return { ver: r.ops[0].ver as string, said };
    };
    let ver = first.ops[0].ver as string;
    for (const c of p.seen) ver = (await update(c, ver)).ver ?? ver;
    for (const c of p.stale) {
      const { said } = await update(c, first.ops[0].ver);
      if (said.length === 2) parts.push(said);
    }

    const shown = async () => {
      const r: Any = await query(s.store, ctx(), {
        table: "trips",
        ...(isState ? { valid_at: "2026-10-15" } : {}),
      } as never);
      const items: Any[] = [];
      for (const { id } of await rows(
        "SELECT id FROM pending_items WHERE state = 'open' AND type <> 'deletion' ORDER BY id",
      )) {
        const i: Any = await pending(s.store, ctx(), { id });
        items.push({ id, type: i.type, candidates: i.candidates, previous: i.previous });
      }
      return JSON.stringify({ values: r.rows.map((x: Any) => x.values), items });
    };
    const sameFromEmpty = async (where: string) => {
      await scratch.reset();
      const r = await reconcileLog({ live: s.store, scratch: scratch.store });
      expect({ where, mismatches: r.mismatches }).toEqual({ where, mismatches: [] });
    };

    /** What is shown, by the words deleted. */
    const left: { id: string; words: readonly string[] }[] = [];
    const key = () => JSON.stringify([...new Set(left.flatMap((d) => d.words))].sort());
    const views = new Map([[key(), await shown()]]);
    const gone = new Set<string>();
    let took = false;
    for (const [k, picks] of p.deletions.entries()) {
      const free = words.filter((x) => !gone.has(x));
      if (free.length === 0) break;
      const some = parts[0];
      const chosen =
        k === 0 && p.part && some !== undefined
          ? [some[(picks[0] as number) % 2] as string]
          : [...new Set(picks.map((i) => free[i % free.length] as string))];
      const sources = [];
      for (const text of chosen)
        sources.push(
          (
            await rows(
              `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
               WHERE c.path = 'text' AND c.body LIKE $1`,
              [`%${JSON.stringify(text)}%`],
            )
          )[0].id,
        );
      try {
        const { binding } = await previewDeletion(s.store, { sources: sources as never });
        const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
          binding,
          handle: `dc_${++n}`,
        });
        left.push({ id: d.deletion.id, words: chosen });
      } catch (e) {
        // A shape this version does not delete: refused as such, nothing recorded.
        if (!(e instanceof WriteError) || e.detail.reason !== "not_implemented") throw e;
        count(`deletion refused: ${String(e.detail["kind"])}`);
        continue;
      }
      for (const x of chosen) gone.add(x);
      if (parts.some((ws) => ws.some((x) => gone.has(x)) && !ws.every((x) => gone.has(x))))
        took = true;
      const now = await shown();
      expect(views.get(key()) ?? now).toBe(now);
      views.set(key(), now);
      await sameFromEmpty(`deletion ${k}`);
    }
    const several = left.length > 1;
    /** Whether one was cancelled while a deletion confirmed after it was pending. */
    let outOfOrder = false;
    const cancel = async (id: string): Promise<string[] | undefined> => {
      try {
        await cancelDeletion(s.store, anchor, ctx(), {
          id,
          request: { content: JSON.stringify({ id, decision: "cancel" }) },
        });
        return undefined;
      } catch (e) {
        if (!(e instanceof WriteError) || e.detail.reason !== "not_implemented") throw e;
        const named = (e.detail["deletions"] as string[] | undefined) ?? [];
        // Refused with the later deletions to cancel first, still pending; without them only once
        // one was cancelled with a later one of the row pending (07-scope-v1 «Cancellations in this
        // version»), when the others are to be tried.
        expect({ kind: e.detail["kind"], named: named.length > 0 || outOfOrder }).toEqual({
          kind: e.detail["kind"],
          named: true,
        });
        expect(named.every((x) => left.some((d) => d.id === x))).toBe(true);
        count(`refused, ${named.length > 0 ? "the order named" : "no order named"}`);
        return named;
      }
    };
    const cancelled = async (id: string) => {
      const at = left.findIndex((d) => d.id === id);
      if (at < left.length - 1) outOfOrder = true;
      left.splice(at, 1);
      const now = await shown();
      expect(views.get(key()) ?? now).toBe(now);
      views.set(key(), now);
      await sameFromEmpty(`cancellation of ${id}`);
    };
    for (let k = 0; left.length > 0; k++) {
      const at = p.order === undefined ? left.length - 1 : (p.order[k % 3] as number) % left.length;
      const { id } = left[at] as { id: string };
      const named = await cancel(id);
      // The latest first, each goes through.
      if (p.order === undefined) expect(named).toBeUndefined();
      if (named === undefined) {
        await cancelled(id);
      } else if (named.length > 0) {
        for (const x of named) {
          expect(await cancel(x)).toBeUndefined();
          await cancelled(x);
        }
        expect(await cancel(id)).toBeUndefined();
        await cancelled(id);
      } else {
        // Another of those left goes through, or each is refused for the entries another lists
        // (#711): the sample ends there.
        let through: string | undefined;
        for (const { id: x } of left.filter((d) => d.id !== id))
          if (through === undefined && (await cancel(x)) === undefined) through = x;
        if (through === undefined) {
          count("each left refused for another (#711)");
          return;
        }
        await cancelled(through);
      }
    }
    expect(views.get("[]")).toBe(await shown());
    if (took) count("part of a write's fields taken, given back");
    if (took && several) count("part of a write's fields taken, several deletions");
    count("samples");
  }

  it("deletions of part of a write are cancelled, and what they took comes back", async () => {
    try {
      await fc.assert(
        fc.asyncProperty(sample, (p) => check(p)),
        {
          numRuns: RUNS,
          // Reports the counterexample found so far, rather than time out while shrinking it.
          interruptAfterTimeLimit: 480_000,
          markInterruptAsFailure: true,
          ...(SEED !== undefined ? { seed: SEED } : {}),
          ...(process.env["PROP_PATH"]
            ? { path: process.env["PROP_PATH"], endOnFailure: true }
            : {}),
        },
      );
    } finally {
      if (process.env["CANCEL_PART_STATS"])
        appendFileSync(
          process.env["CANCEL_PART_STATS"],
          `${name} ${SEED} ${JSON.stringify(seen)}\n`,
        );
    }
    // The generator still makes the shape; the fixed cases are in delete-cancel-part.test.ts.
    if (SEED === 20261224 && RUNS >= 15)
      expect(seen["part of a write's fields taken, given back"] ?? 0).toBeGreaterThan(1);
  });
});
