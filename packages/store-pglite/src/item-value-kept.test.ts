// What an open item shows of a row on which a deletion is pending (04-contract-types §4.8
// `ConflictDetail.effective`, `AwaitingDetail.current`): a value the deletion leaves in effect is
// shown, though the block that gave it is listed for an end of its interval. Fictional text.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  history,
  issueConnection,
  pending,
  policySet,
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"3".repeat(26)}`;
const USER = `u_${"4".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

let s: ReusableStore;
let clock = 0;
let anchors = 0;
let entity = "";
const dir = mkdtempSync(join(tmpdir(), "saveslot-item-value-kept-"));
beforeAll(async () => {
  s = await openReusable("saveslot-item-value-kept-");
}, T);
afterAll(async () => {
  await s?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

const ctx = (actor: string = USER) => {
  clock += 60_000;
  return createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_key_window: 86_400_000,
    idempotency_window: 600_000,
    now: new Date(clock).toISOString(),
    confirmation: null,
  } as never);
};
beforeEach(async () => {
  await s.reset();
  clock = Date.UTC(2026, 10, 5, 8);
  entity = "";
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "things",
          kind: "base",
          description: "things",
          time: { type: "state", granularity: "date" },
          fields: [
            { name: "word", type: "text", description: "word" },
            { name: "note", type: "text", description: "note" },
            {
              name: "about",
              type: "ref",
              ref: { table: "keyed", target: "entity" },
              description: "about",
            },
          ],
        },
        {
          name: "keyed",
          kind: "base",
          description: "things by name",
          time: { type: "state", granularity: "date" },
          entity_key: ["name"],
          fields: [
            { name: "name", type: "text", required: true, description: "name" },
            { name: "note", type: "text", description: "note" },
          ],
        },
      ],
    },
  } as never);
}, T);

const now = async (): Promise<Any> =>
  (
    (await query(s.store, ctx(), {
      table: "things",
      entity,
      valid_at: "2026-01-10",
    } as never)) as Any
  ).rows[0];
/** One write of a source of its own; an undo asked to be confirmed is, but the one left open. */
const send = async (
  op: Any,
  o: { ver?: string; open?: boolean; by?: string } = {},
): Promise<Any> => {
  const r: Any = await write(s.store, ctx(o.by), {
    sv: 1,
    evidence: [{ kind: "user_message", text: `said ${clock}` }],
    ops: [
      {
        table: "things",
        ...(entity === "" ? {} : { entity, ver: o.ver ?? (await now()).ver }),
        ...op,
      },
    ],
  } as never);
  entity = r.ops[0].target.entity;
  const [item] = r.pending ?? [];
  if (item !== undefined && o.open !== true)
    await resolve(s.store, ctx(), {
      id: item.id,
      decision: "confirm",
      item_ver: item.item_ver,
    } as never);
  return r;
};
const set = (word: string, from: string, to?: string, o = {}) =>
  send(
    {
      intent: entity === "" ? "insert" : "correct",
      set: { word },
      valid_from: from,
      ...(to === undefined ? {} : { valid_to: to }),
      ...(entity === "" ? {} : { acknowledge: ["overwrite"] }),
    },
    o,
  );
const agent = async (): Promise<string> =>
  (
    (await issueConnection(s.store, ctx(), {
      name: "Agent X",
      via: "token",
      scopes: ["saveslot.read", "saveslot.write"],
    } as never)) as Any
  ).id;
const undo = (r: Any, o = {}) => send({ intent: "correct", revert: { undo: r.seq } }, o);
const shown = (side: Any) =>
  side.spans.map((x: Any) => [x.valid_from, x.valid_to, x.values?.word ?? "left out"]);

/** Confirms the deletion of what the request `said`, or of that text; the operation it was confirmed at. */
const remove = async (said: number | string): Promise<number> => {
  const [source] = (
    await s.store.read((tx) =>
      tx.query<{ id: string }>(
        `SELECT s.source_id AS id FROM sources s JOIN log_events e ON e.seq = s.seq
         JOIN log_content c ON c.seq = s.seq AND c.path = 'text'
         WHERE ${typeof said === "number" ? "e.op = $1" : "c.body LIKE $1"}`,
        [typeof said === "number" ? said : `%${JSON.stringify(said)}%`],
      ),
    )
  ).rows;
  const { binding } = (await previewDeletion(s.store, {
    sources: [source?.id],
  } as never)) as Any;
  await confirmDeletion(s.store, openFileAnchorStore(join(dir, `${++anchors}.json`)), ctx(), {
    binding,
    handle: `dc_${anchors}`,
  } as never);
  const [last] = (
    await s.store.read((tx) =>
      tx.query<{ op: number }>("SELECT max(op)::int AS op FROM log_events"),
    )
  ).rows;
  return last?.op as number;
};
/** `history` as of operation `op`. */
const asOf = async (op: number): Promise<Any> =>
  history(s.store, ctx(), { table: "things", entity, mode: "as_of", as_of: op } as never);

it.each(["a conflict", "an undo awaiting confirmation"])(
  "%s: a stretch the deletion only cut anew keeps its value",
  async (which) => {
    await set("apple", "2026-01-04");
    const pear = await set("pear", "2026-02-01");
    await undo(await set("medlar", "2026-01-04", "2026-02-01"));
    const { ver } = await now();
    const plum = await set("plum", "2026-01-04", "2026-03-01");
    const back = await undo(plum);
    // An agent's undo of what the user did stays to be confirmed, whatever the deletion takes.
    await policySet(s.store, ctx(), { slot: "home", undo_revoke_others: "user_confirms" } as never);
    const open =
      which === "a conflict"
        ? await set("fig", "2026-01-04", "2026-03-01", { ver, open: true })
        : await undo(back, { open: true, by: await agent() });
    const id = JSON.stringify(open).match(/"item":"(pi_\w+)"/)?.[1];
    expect(id).toBeDefined();
    const side = async () => {
      const x: Any = await pending(s.store, ctx(), { id } as never);
      return which === "a conflict" ? x.effective : x.current;
    };
    expect(shown(await side())).toEqual([
      ["2026-01-04", "2026-02-01", "apple"],
      ["2026-02-01", "2026-03-01", "pear"],
    ]);

    const last = await remove(pear.seq);

    expect((await now()).values.word).toBe("apple");
    const after = await side();
    expect(shown(after)).toEqual([["2026-01-04", "2026-03-01", "apple"]]);
    expect(after.partially_deleted).toBeUndefined();

    // `history` as of a moment after the deletion gives it too; before it, the deleted value is left out.
    const later = await asOf(last);
    expect(later.rows).toMatchObject([
      { values: { word: "apple" }, valid_from: "2026-01-04", valid_to: null },
    ]);
    expect(JSON.stringify(later)).not.toContain("partially_deleted");
    const earlier = JSON.stringify(await asOf(pear.seq));
    expect(earlier).toContain("partially_deleted");
    expect(earlier).not.toContain("pear");
  },
  T,
);

it(
  "a stretch without a value, left by a revoke written back that the deletion only cut anew, is given",
  async () => {
    const apple = { intent: "insert", set: { word: "apple", note: "first" } };
    await send({ ...apple, valid_from: "2026-01-04" });
    const pear = await set("pear", "2026-02-01");
    const by = (r: Any) => ({ ver: r.ops[0].ver });
    const revoked = await send({ intent: "revoke", valid_from: "2026-01-10" }, by(pear));
    const given = await undo(revoked, by(revoked));
    const back = await undo(given, by(given));
    // The row is there again on these days, by a write that says nothing of `word`.
    const note = { set: { note: "back" }, valid_from: "2026-01-10", valid_to: "2026-01-20" };
    const kept = await send({ intent: "correct", ...note }, by(back));
    const last = await remove(pear.seq);

    const later = await asOf(last);
    expect(later.rows).toMatchObject([
      { values: { word: "apple", note: "first" }, valid_from: "2026-01-04" },
      { values: { note: "back" }, valid_from: "2026-01-10", valid_to: "2026-01-20" },
    ]);
    expect(JSON.stringify(later)).not.toContain("partially_deleted");
    // As of a moment before the deletion, the revoke's end was the day the deleted source gave.
    expect(JSON.stringify(await asOf(kept.seq))).toContain("partially_deleted");
  },
  T,
);

describe("a value one deletion put in effect, its interval listed by the next", () => {
  const day = { valid_from: "2026-01-10", valid_to: "2026-01-11" };
  let id: string;
  /** "third" was a candidate against "second", and is in effect once that is deleted. */
  const twoDeletions = async (): Promise<void> => {
    const first = await set("first", "2026-01-04");
    /** Said by one who saw only the first write; the days in a source of their own when `dated`. */
    const say = async (word: string, dated: boolean): Promise<Any> =>
      write(s.store, ctx(), {
        sv: 1,
        evidence: (dated ? [word, `the days of ${word}`] : [word]).map((text) => ({
          kind: "user_message",
          text,
        })),
        ops: [
          {
            table: "things",
            entity,
            ver: first.ops[0].ver,
            intent: "update",
            set: { word },
            ...day,
            evidence_by_field: { word: [0], valid: [dated ? 1 : 0] },
          },
        ],
      } as never);
    await say("second", true);
    const third = await say("third", true);
    await say("fourth", false);
    id = JSON.stringify(third).match(/"item":"(pi_\w+)"/)?.[1] as string;
    expect(id).toBeDefined();
    const { effective }: Any = await pending(s.store, ctx(), { id } as never);
    expect(shown(effective)).toEqual([["2026-01-10", "2026-01-11", "second"]]);
    // The second deletion, of a day "third" has too, lists its block.
    await remove("second");
    await remove("the days of second");
    expect((await now()).values.word).toBe("third");
  };

  it(
    "the item shows it",
    async () => {
      await twoDeletions();
      const { effective }: Any = await pending(s.store, ctx(), { id } as never);
      expect(shown(effective)).toEqual([["2026-01-10", "2026-01-11", "third"]]);
      expect(effective.partially_deleted).toBeUndefined();
    },
    T,
  );

  it(
    "a later page of a query gives it, the entity written since the first page",
    async () => {
      await twoDeletions();
      const one = entity;
      entity = "";
      await set("zebra", "2026-01-04");
      entity = one;
      const page = async (position?: string): Promise<Any> =>
        query(s.store, ctx(), {
          table: "things",
          valid_at: "2026-01-10",
          order: [{ field: "word", dir: "desc" }],
          limit: 1,
          ...(position === undefined ? {} : { position }),
        } as never);
      const first = await page();
      expect(first.rows[0].values.word).toBe("zebra");
      await set("later", "2027-01-01");
      const second = await page(first.next_position);
      expect(second.rows).toMatchObject([{ entity: one, values: { word: "third" } }]);
      expect(JSON.stringify(second)).not.toContain("partially_deleted");
    },
    T,
  );
});

it(
  "the timeline gives a value the deletion only cut anew as what the next write changed",
  async () => {
    await set("apple", "2026-01-04");
    const pear = await set("pear", "2026-02-01");
    await undo(await set("medlar", "2026-01-04", "2026-02-01"));
    await undo(await set("plum", "2026-01-04", "2026-03-01"));
    await remove(pear.seq);
    const fig = await set("fig", "2026-01-04", "2026-03-01");
    const { entries }: Any = await history(s.store, ctx(), {
      table: "things",
      entity,
      mode: "timeline",
    } as never);
    const entry = entries.find((x: Any) => x.seq === fig.seq);
    expect(entry.fields.word).toMatchObject({ before: "apple", after: "fig" });
  },
  T,
);

describe("an entity by its key, the block that gave the key listed for its interval alone", () => {
  const key = { table: "keyed", entity_key: { name: "apple" } };
  let held: string;
  const twoDeletions = async (): Promise<void> => {
    let ver: string | undefined;
    for (const note of ["one", "two"]) {
      const r: Any = await write(s.store, ctx(), {
        sv: 1,
        evidence: [note, `the days of ${note}`].map((text) => ({ kind: "user_message", text })),
        ops: [
          {
            ...key,
            intent: "update",
            set: { note },
            valid_from: "2026-01-04",
            ...(ver === undefined ? {} : { ver, acknowledge: ["overwrite"] }),
            evidence_by_field: { name: [0], note: [0], valid: [1] },
          },
        ],
      } as never);
      ver = r.ops[0].ver;
      held = r.ops[0].target.entity;
    }
    await remove("one");
    await remove("the days of one");
    const { rows }: Any = await query(s.store, ctx(), { table: "keyed" } as never);
    expect(rows).toMatchObject([{ entity: held, values: { name: "apple", note: "two" } }]);
  };

  it(
    "`history` finds it while it holds the key",
    async () => {
      await twoDeletions();
      const byKey = async (): Promise<string> => {
        const r: Any = await history(s.store, ctx(), { ...key, mode: "timeline" } as never);
        return r.target.entity;
      };
      expect(await byKey()).toBe(held);
      // Its last write deleted too, nobody holds the key: as one never held.
      await remove("two");
      await expect(byKey()).rejects.toThrow("no such entity_key");
    },
    T,
  );

  it(
    "the summary of it a referring row gives, as of a moment after, has its values",
    async () => {
      await twoDeletions();
      const { seq }: Any = await send({
        intent: "insert",
        set: { word: "about it", about: held },
        valid_from: "2026-01-04",
      });
      const r: Any = await history(s.store, ctx(), {
        table: "things",
        entity,
        mode: "as_of",
        as_of: seq,
        detail: "detailed",
      } as never);
      expect(r.rows[0].detail.fields.about.ref.values).toEqual({ name: "apple", note: "two" });
      expect(JSON.stringify(r)).not.toContain("partially_deleted");
    },
    T,
  );
});
