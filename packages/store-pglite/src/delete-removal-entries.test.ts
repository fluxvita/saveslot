// What a revoke or an undo of another principal's values would remove is listed in its awaiting
// item's impact (`overwritten_segment`). Each entry's deps name the writer of the stretch and the
// contributions that cut it (09-event-format §5.8), so a deletion of a cutting write lists the entry
// (§3.5 rule 1) and no deleted end is left readable once the deletion is carried out. Entries an
// earlier version wrote name the writer only; a deletion lists them when a contribution giving one
// of their ends is one it takes away (#1119). Fictional IDs and values.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  pending,
  policySet,
  previewDeletion,
  type ReadTx,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors, removalOwnDepsOnlyForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { removalBlocksAsBefore } from "./testing/earlier-removal-blocks.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 120_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const A = `ci_${"2".repeat(26)}`;
const B = `ci_${"3".repeat(26)}`;
const C = `ci_${"4".repeat(26)}`;

const PLANS = {
  name: "plans",
  kind: "base",
  description: "a plan over time",
  time: { type: "state", granularity: "date" },
  fields: [
    { name: "title", type: "text", required: true, description: "what" },
    { name: "note", type: "text", description: "an aside" },
  ],
};

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const ctx = (actor: string = USER) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-11-10T0${Math.floor(++minute / 60) % 10}:${String(minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
const w = (actor: string, ops: unknown[], evidence: string): Promise<Any> =>
  write(s.store, ctx(actor), {
    sv: 1,
    evidence: [{ kind: "user_message", text: evidence }],
    ops,
  });
const sourceId = (text: string) =>
  s.store.read(async (tx: ReadTx) => {
    const r = await tx.query<{ source_id: string }>(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%${text}%`],
    );
    return r.rows[0]?.source_id as string;
  });
/** Unremoved `impact/<k>` blocks whose body holds `text`, as `<seq> <path>`. */
const impactHolding = (text: string) =>
  s.store.read(async (tx) =>
    (
      await tx.query(
        `SELECT seq, path FROM log_content
         WHERE removed_by IS NULL AND path ~ '^impact/[0-9]+$' AND body LIKE $1 ORDER BY seq, path`,
        [`%${text}%`],
      )
    ).rows.map((x: Any) => `${Number(x.seq)} ${x.path}`),
  );
/** Unremoved blocks anywhere holding `text`. */
const anyHolding = (text: string) =>
  s.store.read(async (tx) =>
    (
      await tx.query(
        "SELECT seq, path FROM log_content WHERE removed_by IS NULL AND body LIKE $1",
        [`%${text}%`],
      )
    ).rows.map((x: Any) => `${Number(x.seq)} ${x.path}`),
  );
const deleteAndListed = async (text: string) => {
  const p: Any = await previewDeletion(s.store, { sources: [await sourceId(text)] });
  const c: Any = await confirmDeletion(s.store, anchor, ctx(), {
    binding: p.binding,
    handle: "dc_test",
  });
  const positions = await s.store.read(async (tx) => {
    const r = await tx.query<{ body: string }>(
      "SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.type = 'deletion.confirmed' AND c.path = 'positions' ORDER BY c.seq DESC LIMIT 1",
    );
    return (JSON.parse(r.rows[0]?.body ?? "[]") as Any[]).map((x) => `${x.seq} ${x.path}`);
  });
  return { id: c.deletion.id as string, positions };
};
const execute = (id: string) =>
  executeDeletion(s.store, anchor, {
    tenant: TENANT as never,
    id,
    now: "2026-11-30T09:00:00.000Z" as never,
  });

beforeAll(async () => {
  s = await openReusable("saveslot-removal-entries-");
  scratch = await openReusable("saveslot-removal-entries-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-removal-entries-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(s.store, ctx());
  await registerActors(s.store, [A, B, C]);
  await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [PLANS] },
  });
  await policySet(s.store, ctx(), { slot: "home", undo_revoke_others: "user_confirms" });
}, T);
afterEach(() => {
  removalOwnDepsOnlyForTests(false);
  rmSync(dir, { recursive: true, force: true });
});

/**
 * A inserts `aval` from 09-01; B writes `bval` from 10-01; C writes `xval` on [09-05, 09-10),
 * cutting only A's stretch, and `tval` on [10-15, 10-20). A revokes [10-05, 11-01), or undoes B's
 * write: the item awaiting confirmation lists B's stretches either side of C's, ending and starting
 * at C's ends. With `after`, C's [10-15, 10-20) comes after the revoke or undo, not having seen it,
 * and the item's refresh gives those entries. With `old`, entries are written as releases before
 * 0.5.1 wrote them.
 */
async function history(remover: "revoke" | "undo", old: boolean, after = false, cutting = true) {
  const a = await w(
    A,
    [{ intent: "insert", table: "plans", valid_from: "2026-09-01", set: { title: "aval" } }],
    "A from september",
  );
  const entity = a.ops[0].target.entity as string;
  const on = { table: "plans", entity };
  const b = await w(
    B,
    [
      {
        intent: "update",
        ...on,
        ver: a.ops[0].ver,
        valid_from: "2026-10-01",
        set: { title: "bval" },
      },
    ],
    "B from october",
  );
  const x = await w(
    C,
    [
      {
        intent: "update",
        ...on,
        ver: b.ops[0].ver,
        valid_from: "2026-09-05",
        valid_to: "2026-09-10",
        set: { title: "xval" },
      },
    ],
    "C in early september",
  );
  const cut = (ver: string) =>
    w(
      C,
      [
        {
          intent: "update",
          ...on,
          ver,
          valid_from: "2026-10-15",
          valid_to: "2026-10-20",
          set: { title: "tval" },
        },
      ],
      "C for five days",
    );
  const c = after || !cutting ? undefined : await cut(x.ops[0].ver);
  const ver = c?.ops[0].ver ?? x.ops[0].ver;
  removalBlocksAsBefore(old);
  try {
    const r =
      remover === "revoke"
        ? await w(
            A,
            [{ intent: "revoke", ...on, ver, valid_from: "2026-10-05", valid_to: "2026-11-01" }],
            "A takes october back",
          )
        : await w(A, [{ ...on, ver, revert: { undo: b.seq } }], "A undoes B");
    expect(r.pending?.[0]?.id).toBeDefined();
    if (after) await cut(x.ops[0].ver);
  } finally {
    removalOwnDepsOnlyForTests(false);
  }
}

for (const remover of ["revoke", "undo"] as const)
  for (const old of [false, true])
    it(
      `${remover}, entries written ${old ? "by an earlier version" : "by this version"}: once C's write is deleted and the deletion carried out, no entry keeps its ends`,
      async () => {
        await history(remover, old);
        // Before: the item's impact lists B's stretches ending at C's start and starting at C's end.
        expect((await impactHolding("2026-10-15")).length).toBeGreaterThan(0);
        expect((await impactHolding("2026-10-20")).length).toBeGreaterThan(0);
        if (!old) {
          // This version's entries name C's write among the deps of each entry it cuts.
          const cSeq = await s.store.read(async (tx) =>
            Number(
              (
                await tx.query(
                  `SELECT e.seq FROM log_events e JOIN log_content c ON c.seq = e.seq
                   WHERE e.type = 'write.base' AND c.path = 'fields/f1/0' AND c.body LIKE '%tval%'`,
                )
              ).rows[0]?.["seq"],
            ),
          );
          for (const at of ["2026-10-15", "2026-10-20"])
            for (const b of await impactHolding(at)) {
              const [seq, path] = b.split(" ");
              const deps = await s.store.read(async (tx) =>
                (
                  await tx.query("SELECT dep_event FROM block_deps WHERE seq = $1 AND path = $2", [
                    Number(seq),
                    path as string,
                  ])
                ).rows.map((x: Any) => Number(x.dep_event)),
              );
              expect({ block: b, cut: deps.includes(cSeq) }).toEqual({ block: b, cut: true });
            }
        }
        const d = await deleteAndListed("C for five days");
        await execute(d.id);
        expect({
          start: await anyHolding("2026-10-15"),
          end: await anyHolding("2026-10-20"),
        }).toEqual({ start: [], end: [] });
        await scratch.reset();
        expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual(
          [],
        );
      },
      T,
    );

for (const remover of ["revoke", "undo"] as const)
  for (const old of [false, true])
    it(
      `${remover}, entries written ${old ? "by an earlier version" : "by this version"}: deleting a write that gives none of their ends lists no impact entry`,
      async () => {
        await history(remover, old);
        const impacts = await s.store.read(async (tx) =>
          (
            await tx.query(
              "SELECT seq, path FROM log_content WHERE removed_by IS NULL AND path ~ '^impact/[0-9]+$'",
            )
          ).rows.map((x: Any) => `${Number(x.seq)} ${x.path}`),
        );
        expect(impacts.length).toBeGreaterThan(0);
        const d = await deleteAndListed("C in early september");
        expect(d.positions.filter((p) => impacts.includes(p))).toEqual([]);
      },
      T,
    );

for (const remover of ["revoke", "undo"] as const)
  for (const old of [false, true])
    it(
      `${remover}, C's write after it and the item refreshed, entries written ${old ? "by an earlier version" : "by this version"}: once C's write is deleted and carried out, no entry keeps its ends`,
      async () => {
        await history(remover, old, true);
        expect((await impactHolding("2026-10-15")).length).toBeGreaterThan(0);
        if (!old) {
          // This version's blocks name C's write: the impact entries and an undo's range alike.
          const held = await s.store.read(
            async (tx) =>
              (
                await tx.query(
                  `SELECT c.seq, c.path,
                   (SELECT json_agg(d.dep_event) FROM block_deps d WHERE d.seq = c.seq AND d.path = c.path) AS deps
                 FROM log_content c
                 WHERE c.removed_by IS NULL AND c.body LIKE '%2026-10-15%'
                   AND (c.path = 'scope_valid' OR c.path ~ '^impact/[0-9]+$')`,
                )
              ).rows,
          );
          const cSeq = await s.store.read(async (tx) =>
            Number(
              (
                await tx.query(
                  `SELECT e.seq FROM log_events e JOIN log_content c ON c.seq = e.seq
                   WHERE e.type = 'write.base' AND c.path = 'fields/f1/0' AND c.body LIKE '%tval%'`,
                )
              ).rows[0]?.["seq"],
            ),
          );
          expect(held.length).toBeGreaterThan(0);
          for (const h of held as Any[])
            expect({
              block: `${h.seq} ${h.path}`,
              cut: (h.deps as number[]).map(Number).includes(cSeq),
            }).toEqual({
              block: `${h.seq} ${h.path}`,
              cut: true,
            });
        }
        expect((await impactHolding("2026-10-20")).length).toBeGreaterThan(0);
        const d = await deleteAndListed("C for five days");
        await execute(d.id);
        expect({
          start: await anyHolding("2026-10-15"),
          end: await anyHolding("2026-10-20"),
        }).toEqual({ start: [], end: [] });
        await scratch.reset();
        expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual(
          [],
        );
      },
      T,
    );

for (const old of [false, true])
  it(
    `the revoke's own source deleted, entries written ${old ? "by an earlier version" : "by this version"}: no entry keeps the ends of its range`,
    async () => {
      await history("revoke", old);
      expect((await impactHolding("2026-10-05")).length).toBeGreaterThan(0);
      const d = await deleteAndListed("A takes october back");
      await execute(d.id);
      expect({
        start: await anyHolding("2026-10-05"),
        end: await anyHolding("2026-11-01"),
      }).toEqual({
        start: [],
        end: [],
      });
      await scratch.reset();
      expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual(
        [],
      );
    },
    T,
  );

/**
 * A conflict item's scope: A inserts `aval` from 09-01, B writes `bval` from 10-01, C writes `xval`
 * on [09-05, 09-10), and A, not having seen B, writes `cval` from 10-01: a candidate whose scope
 * starts at 10-01, where B's write also starts. With `old`, the scope is written as releases before
 * 0.5.1 wrote it, naming the candidate only.
 */
async function conflict(old: boolean) {
  const a = await w(
    A,
    [{ intent: "insert", table: "plans", valid_from: "2026-09-01", set: { title: "aval" } }],
    "A from september",
  );
  const entity = a.ops[0].target.entity as string;
  const on = { table: "plans", entity };
  const b = await w(
    B,
    [
      {
        intent: "update",
        ...on,
        ver: a.ops[0].ver,
        valid_from: "2026-10-01",
        set: { title: "bval" },
      },
    ],
    "B from october",
  );
  await w(
    C,
    [
      {
        intent: "update",
        ...on,
        ver: b.ops[0].ver,
        valid_from: "2026-09-05",
        valid_to: "2026-09-10",
        set: { title: "xval" },
      },
    ],
    "C in early september",
  );
  removalBlocksAsBefore(old);
  try {
    const c = await w(
      A,
      [
        {
          intent: "update",
          ...on,
          ver: a.ops[0].ver,
          valid_from: "2026-10-01",
          set: { title: "cval" },
        },
      ],
      "A from october, not having seen B",
    );
    expect(c.pending?.[0]?.id).toBeDefined();
  } finally {
    removalOwnDepsOnlyForTests(false);
  }
}
const scopes = () =>
  s.store.read(async (tx) =>
    (
      await tx.query(
        "SELECT seq, path FROM log_content WHERE removed_by IS NULL AND path = 'scope_valid'",
      )
    ).rows.map((x: Any) => `${Number(x["seq"])} ${x["path"]}`),
  );

for (const old of [false, true]) {
  it(
    `a conflict's scope, written ${old ? "by an earlier version" : "by this version"}: deleting a write that gives none of its ends does not list it`,
    async () => {
      await conflict(old);
      const scope = await scopes();
      expect(scope.length).toBeGreaterThan(0);
      const d = await deleteAndListed("C in early september");
      expect(d.positions.filter((p) => scope.includes(p))).toEqual([]);
    },
    T,
  );
  it(
    `a conflict's scope, written ${old ? "by an earlier version" : "by this version"}: deleting the write that gives its start lists it`,
    async () => {
      await conflict(old);
      const scope = await scopes();
      expect(scope.length).toBeGreaterThan(0);
      const d = await deleteAndListed("B from october");
      expect(scope.filter((p) => d.positions.includes(p))).toEqual(scope);
    },
    T,
  );
}

/** The `seq path` of every unremoved block at `path` (a pattern). */
const blocksAt = (pattern: string) =>
  s.store.read(async (tx) =>
    (
      await tx.query("SELECT seq, path FROM log_content WHERE removed_by IS NULL AND path ~ $1", [
        pattern,
      ])
    ).rows.map((x: Any) => `${Number(x["seq"])} ${x["path"]}`),
  );
/** The row's entity and its current version, as the last write gave them. */
const entityNow = () =>
  s.store.read(async (tx) => {
    const r = await tx.query(
      "SELECT target_row FROM log_events WHERE type = 'write.base' ORDER BY seq DESC LIMIT 1",
    );
    return String((r.rows[0] as Any)?.["target_row"]);
  });

for (const remover of ["revoke", "undo"] as const)
  for (const old of [false, true])
    it(
      `${remover}, ${old ? "earlier-version" : "this version's"} entries: deleting a candidate next to the range, its end on an entry's end, does not list them`,
      async () => {
        await history(remover, old);
        const entity = await entityNow();
        // D, not having seen anything since A's insert, writes next to the item's range: a candidate.
        const first = await s.store.read(async (tx) =>
          (
            await tx.query(
              "SELECT body FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.type = 'write.base' AND c.path = 'target' ORDER BY c.seq LIMIT 1",
            )
          ).rows.map((x: Any) => JSON.parse(x["body"])),
        );
        const d = await w(
          C,
          [
            {
              intent: "update",
              table: "plans",
              entity,
              ver: first[0]?.ver,
              // Outside the range the item covers, its end on one of the entries' ends.
              ...(remover === "revoke"
                ? { valid_from: "2026-11-01", valid_to: "2026-11-05" }
                : { valid_from: "2026-09-20", valid_to: "2026-10-01" }),
              set: { title: "dval" },
            },
          ],
          "D, an older view",
        );
        expect(d.ops[0]?.fields?.title?.result ?? d.ops[0]?.result).not.toBe("applied");
        const impacts = await blocksAt("^impact/[0-9]+$");
        expect(impacts.length).toBeGreaterThan(0);
        const del = await deleteAndListed("D, an older view");
        expect(del.positions.filter((p) => impacts.includes(p))).toEqual([]);
      },
      T,
    );

for (const old of [false, true])
  it(
    `undo, ${old ? "earlier-version" : "this version's"} scope: deleting a write on another field that starts on one of its ends does not list it`,
    async () => {
      await history("undo", old, true);
      const entity = await entityNow();
      const ver = await s.store.read(
        async (tx) =>
          (
            await tx.query(
              "SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.type = 'write.base' AND c.path = 'target' ORDER BY c.seq DESC LIMIT 1",
            )
          ).rows.map((x: Any) => JSON.parse(x["body"]).ver)[0],
      );
      await w(
        C,
        [
          {
            intent: "update",
            table: "plans",
            entity,
            ver,
            valid_from: "2026-10-20",
            valid_to: "2026-10-28",
            set: { note: "nval" },
          },
        ],
        "a note from the twentieth",
      );
      const scope = await blocksAt("^scope_valid$");
      expect(scope.length).toBeGreaterThan(0);
      const del = await deleteAndListed("a note from the twentieth");
      expect(del.positions.filter((p) => scope.includes(p))).toEqual([]);
    },
    T,
  );

/** The `item.refreshed` events after `seq`, by cause. */
const refreshedAfter = (seq: number) =>
  s.store.read(async (tx) =>
    (
      await tx.query(
        `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
         WHERE e.type = 'item.refreshed' AND e.seq > $1`,
        [seq],
      )
    ).rows.map((x: Any) => JSON.parse(x["body"]).cause as string),
  );

for (const remover of ["revoke", "undo"] as const)
  it(
    `an earlier version's ${remover} item, no stretch of it cut, judged again on this version: ${remover === "undo" ? "its entries are the same and it is not refreshed" : "its entries now name the revoke at the range's ends, and it is refreshed once"}`,
    async () => {
      await history(remover, true, false, false);
      const entity = await entityNow();
      const before = await s.store.read(async (tx) =>
        Number(((await tx.query("SELECT max(seq) AS m FROM log_events")).rows[0] as Any)["m"]),
      );
      const ver = await s.store.read(
        async (tx) =>
          (
            await tx.query(
              "SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq WHERE e.type = 'write.base' AND c.path = 'target' ORDER BY c.seq DESC LIMIT 1",
            )
          ).rows.map((x: Any) => JSON.parse(x["body"]).ver)[0],
      );
      // A write on the row away from the item's range: the item is judged again.
      await w(
        C,
        [
          {
            intent: "update",
            table: "plans",
            entity,
            ver,
            valid_from: "2026-09-12",
            valid_to: "2026-09-14",
            set: { title: "yval" },
          },
        ],
        "C in mid september",
      );
      expect(await refreshedAfter(before)).toEqual(remover === "undo" ? [] : ["entries_changed"]);
    },
    T,
  );

/**
 * A value-only write under the undone one: A inserts `aval` from 09-01 and writes `a2val` from
 * 09-20; B writes `bval` from 10-01; C writes `tval` on [10-15, 10-20); A undoes B. The undo's
 * write-backs (`a2val`) are split around C's stretch, and the item's entries are B's [10-01, 10-15)
 * and [10-20, ∞): their inner ends are C's, not the undo's range.
 */
async function underUndone(old: boolean, twice = false): Promise<string> {
  const a = await w(
    A,
    [{ intent: "insert", table: "plans", valid_from: "2026-09-01", set: { title: "aval" } }],
    "A from september",
  );
  const entity = a.ops[0].target.entity as string;
  const on = { table: "plans", entity };
  const a2 = await w(
    A,
    [
      {
        intent: "update",
        ...on,
        ver: a.ops[0].ver,
        valid_from: "2026-09-20",
        set: { title: "a2val" },
      },
    ],
    "A again from the twentieth",
  );
  const b = await w(
    B,
    [
      {
        intent: "update",
        ...on,
        ver: a2.ops[0].ver,
        valid_from: "2026-10-01",
        set: { title: "bval" },
      },
    ],
    "B from october",
  );
  const c = await w(
    C,
    [
      {
        intent: "update",
        ...on,
        ver: b.ops[0].ver,
        valid_from: "2026-10-15",
        valid_to: "2026-10-20",
        set: { title: "tval" },
      },
    ],
    "C for five days",
  );
  const c2 = twice
    ? await w(
        C,
        [
          {
            intent: "update",
            ...on,
            ver: c.ops[0].ver,
            valid_from: "2026-10-25",
            valid_to: "2026-10-28",
            set: { title: "uval" },
          },
        ],
        "C again late october",
      )
    : c;
  removalBlocksAsBefore(old);
  try {
    const u = await w(A, [{ ...on, ver: c2.ops[0].ver, revert: { undo: b.seq } }], "A undoes B");
    expect(u.pending?.[0]?.id).toBeDefined();
    return u.pending[0].id as string;
  } finally {
    removalOwnDepsOnlyForTests(false);
  }
}

// Known behaviour (09 §3.5 rule 1, "whatever the restatement gives"; #1172): deleting the
// value-only write under the undone one restates the undo's write-backs (they now give `aval`)
// without moving the stretch its scope states, yet the scope names those write-backs and is
// listed. On a closed undo it is cleared for good: the item's detail loses its scope, a loss of
// that one piece of information, not of privacy. Pinned so that a change of it is a decision.
it(
  "known: a closed undo whose write-backs a deletion restates loses its scope, though the stretch would not change",
  async () => {
    const id = await underUndone(false);
    const ctxUser = ctx(USER);
    const det: Any = await pending(s.store, ctxUser, { id } as never);
    await resolve(
      s.store,
      ctxUser,
      { id, decision: "reject", item_ver: det.item_ver } as never,
      { anchor } as never,
    );
    const scope = await scopes();
    expect(scope.length).toBeGreaterThan(0);
    const d = await deleteAndListed("A again from the twentieth");
    expect(scope.filter((p) => d.positions.includes(p))).toEqual(scope);
    await execute(d.id);
    expect(await scopes()).toEqual([]);
  },
  T,
);
it(
  "known, the same history left open: the scope the refresh gives again states the same stretch",
  async () => {
    await underUndone(false);
    // The latest scope given after `after` (a seq).
    const spans = (after: number) =>
      s.store.read(async (tx) =>
        (
          await tx.query(
            "SELECT body FROM log_content WHERE seq > $1 AND body IS NOT NULL AND path = 'scope_valid' ORDER BY seq DESC LIMIT 1",
            [after],
          )
        ).rows.map((x: Any) => JSON.parse(x.body).spans),
      );
    const before = await spans(0);
    expect(before.length).toBe(1);
    await deleteAndListed("A again from the twentieth");
    const confirmed = await s.store.read(async (tx) =>
      Number(
        (
          await tx.query<{ seq: unknown }>(
            "SELECT max(seq) AS seq FROM log_events WHERE type = 'deletion.confirmed'",
          )
        ).rows[0]?.seq,
      ),
    );
    // The refresh after the deletion gives the scope again, with the same stretch.
    expect(await spans(confirmed)).toEqual(before);
  },
  T,
);

for (const old of [false, true]) {
  it(
    `undo split by a later write, ${old ? "earlier-version" : "this version's"} entries: deleting the value-only write under the undone one lists none of them`,
    async () => {
      await underUndone(old);
      const impacts = await blocksAt("^impact/[0-9]+$");
      expect(impacts.length).toBeGreaterThan(0);
      const d = await deleteAndListed("A again from the twentieth");
      expect(d.positions.filter((p) => impacts.includes(p))).toEqual([]);
    },
    T,
  );
  it(
    `undo split by a later write, ${old ? "earlier-version" : "this version's"} entries: deleting the splitting write lists those ending or starting at its dates`,
    async () => {
      await underUndone(old);
      const cut = [...(await impactHolding("2026-10-15")), ...(await impactHolding("2026-10-20"))];
      expect(cut.length).toBeGreaterThan(0);
      const d = await deleteAndListed("C for five days");
      expect(cut.filter((p) => !d.positions.includes(p))).toEqual([]);
    },
    T,
  );
}

for (const old of [false, true]) {
  it(
    `undo whose write-backs are cut on both sides, ${old ? "earlier-version" : "this version's"} entries: deleting the value-only write under the undone one lists none`,
    async () => {
      await underUndone(old, true);
      const impacts = await blocksAt("^impact/[0-9]+$");
      expect(impacts.length).toBeGreaterThan(0);
      const d = await deleteAndListed("A again from the twentieth");
      expect(d.positions.filter((p) => impacts.includes(p))).toEqual([]);
    },
    T,
  );
  it(
    `undo whose write-backs are cut on both sides, ${old ? "earlier-version" : "this version's"} entries: deleting the second cutting write lists those at its dates`,
    async () => {
      await underUndone(old, true);
      const cut = [...(await impactHolding("2026-10-25")), ...(await impactHolding("2026-10-28"))];
      expect(cut.length).toBeGreaterThan(0);
      const d = await deleteAndListed("C again late october");
      expect(cut.filter((p) => !d.positions.includes(p))).toEqual([]);
    },
    T,
  );
}

/**
 * Gaps: A inserts `aval` from 09-01; the user revokes [10-01, 11-01); C, not having seen the revoke,
 * writes `kval` on [10-03, 10-05), a candidate that fills nothing; A undoes the user's revoke. Its
 * item lists the gaps it would fill: this version, one per field, merged; an earlier version,
 * piece by piece, cut at the candidate's ends too.
 */
async function undoOfRevoke(old: boolean) {
  const a = await w(
    A,
    [{ intent: "insert", table: "plans", valid_from: "2026-09-01", set: { title: "aval" } }],
    "A from september",
  );
  const entity = a.ops[0].target.entity as string;
  const on = { table: "plans", entity };
  const r = await w(
    USER,
    [
      {
        intent: "revoke",
        ...on,
        ver: a.ops[0].ver,
        valid_from: "2026-10-01",
        valid_to: "2026-11-01",
      },
    ],
    "the user takes october away",
  );
  const k = await w(
    C,
    [
      {
        intent: "update",
        ...on,
        ver: a.ops[0].ver,
        valid_from: "2026-10-03",
        valid_to: "2026-10-05",
        set: { title: "kval" },
      },
    ],
    "C, before the revoke",
  );
  expect(k.ops[0]?.fields?.title?.result ?? k.ops[0]?.result).not.toBe("applied");
  removalBlocksAsBefore(old);
  try {
    const u = await w(A, [{ ...on, revert: { undo: r.seq } }], "A undoes the user's revoke");
    expect(u.pending?.[0]?.id).toBeDefined();
  } finally {
    removalOwnDepsOnlyForTests(false);
  }
}
const gaps = () =>
  s.store.read(async (tx) =>
    (
      await tx.query(
        `SELECT seq, path, body FROM log_content
         WHERE removed_by IS NULL AND path ~ '^impact/[0-9]+$' AND body LIKE '%"gap":true%'`,
      )
    ).rows.map((x: Any) => ({ at: `${Number(x["seq"])} ${x["path"]}`, b: JSON.parse(x["body"]) })),
  );

for (const old of [false, true])
  it(
    `undo of a revoke, ${old ? "earlier-version" : "this version's"} gaps: ${old ? "piece by piece, and deleting the candidate that cut them lists them" : "merged per field, and deleting the candidate lists none"}`,
    async () => {
      await undoOfRevoke(old);
      const gs = await gaps();
      const title = gs.filter((g) => g.b.field === "f1");
      if (old) expect(title.length).toBeGreaterThan(1);
      else expect(title.map((g) => g.b.valid)).toEqual([{ from: "2026-10-01", to: "2026-11-01" }]);
      const d = await deleteAndListed("C, before the revoke");
      const listed = gs.filter((g) => d.positions.includes(g.at)).map((g) => g.b.valid);
      if (old) expect(listed.length).toBeGreaterThan(0);
      else expect(listed).toEqual([]);
    },
    T,
  );

/**
 * By field: B's write has an item on `note` whose ends fall on the dates C cuts B's `title` at.
 * - "x1": B writes `title` from 10-01 and `note` on [10-15, 10-20) in one request, one source.
 * - "x1b": D wrote `note` from 10-15 before; B writes both fields from 10-01 to the next change, so
 *   B's `note` ends on 10-15 by default.
 * - "x7": as "x1", but each field from its own source.
 * C writes `title` on [10-15, 10-20); A undoes B. The `title` entries' ends 10-15 and 10-20 are C's,
 * whatever B's `note` does.
 */
async function byField(shape: "x1" | "x1b" | "x7", old: boolean) {
  const a = await w(
    A,
    [{ intent: "insert", table: "plans", valid_from: "2026-09-01", set: { title: "aval" } }],
    "A from september",
  );
  const entity = a.ops[0].target.entity as string;
  const on = { table: "plans", entity };
  let ver = a.ops[0].ver as string;
  if (shape === "x1b") {
    const d = await w(
      C,
      [{ intent: "update", ...on, ver, valid_from: "2026-10-15", set: { note: "dnote" } }],
      "D's note from the fifteenth",
    );
    ver = d.ops[0].ver;
  }
  const b =
    shape === "x1b"
      ? await w(
          B,
          [
            {
              intent: "update",
              ...on,
              ver,
              valid_from: "2026-10-01",
              valid_to: "next_change",
              set: { title: "bval", note: "bnote" },
            },
          ],
          "B from october",
        )
      : await write(s.store, ctx(B), {
          sv: 1,
          evidence: [
            { kind: "user_message", text: "B from october" },
            { kind: "user_message", text: "B's note for five days" },
          ],
          ops: [
            {
              intent: "update",
              ...on,
              ver,
              valid_from: "2026-10-01",
              set: { title: "bval" },
              ...(shape === "x7" ? { evidence_refs: [0] } : {}),
            },
            {
              intent: "update",
              ...on,
              ver,
              valid_from: "2026-10-15",
              valid_to: "2026-10-20",
              set: { note: "bnote" },
              ...(shape === "x7" ? { evidence_refs: [1] } : {}),
            },
          ],
        } as never);
  const bv = (b as Any).ops.at(-1).ver as string;
  const c = await w(
    C,
    [
      {
        intent: "update",
        ...on,
        ver: bv,
        valid_from: "2026-10-15",
        valid_to: "2026-10-20",
        set: { title: "tval" },
      },
    ],
    "C for five days",
  );
  removalBlocksAsBefore(old);
  try {
    const u = await w(
      A,
      [{ ...on, ver: c.ops[0].ver, revert: { undo: (b as Any).seq } }],
      "A undoes B",
    );
    expect(u.pending?.[0]?.id).toBeDefined();
  } finally {
    removalOwnDepsOnlyForTests(false);
  }
}
/** Unremoved `impact/<k>` blocks on `title` (f1) holding `text`. */
const titleImpactHolding = (text: string) =>
  s.store.read(async (tx) =>
    (
      await tx.query(
        `SELECT seq, path FROM log_content
         WHERE removed_by IS NULL AND path ~ '^impact/[0-9]+$' AND body LIKE '%"field":"f1"%' AND body LIKE $1`,
        [`%${text}%`],
      )
    ).rows.map((x: Any) => `${Number(x["seq"])} ${x["path"]}`),
  );

for (const shape of ["x1", "x1b"] as const)
  for (const old of [false, true])
    it(
      `by field (${shape}), ${old ? "earlier-version" : "this version's"} entries: once C's write is deleted and carried out, no title entry keeps C's dates`,
      async () => {
        await byField(shape, old);
        expect((await titleImpactHolding("2026-10-15")).length).toBeGreaterThan(0);
        const d = await deleteAndListed("C for five days");
        await execute(d.id);
        expect({
          start: await titleImpactHolding("2026-10-15"),
          end: await titleImpactHolding("2026-10-20"),
        }).toEqual({ start: [], end: [] });
        await scratch.reset();
        expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual(
          [],
        );
      },
      T,
    );

for (const old of [false, true])
  it(
    `by field (x7), ${old ? "earlier-version" : "this version's"} entries: deleting B's note source lists no title entry`,
    async () => {
      await byField("x7", old);
      const titles = [
        ...(await titleImpactHolding("2026-10-15")),
        ...(await titleImpactHolding("2026-10-20")),
      ];
      expect(titles.length).toBeGreaterThan(0);
      const d = await deleteAndListed("B's note for five days");
      expect(d.positions.filter((p) => titles.includes(p))).toEqual([]);
    },
    T,
  );

/**
 * The final review's X6: B writes, in one request, `title` from 10-01 and `note` on [09-25, 10-15);
 * A undoes B and it awaits; then C, not having seen the undo, writes `title` from 10-15, and the
 * item is refreshed. Its scope spans [09-25, 10-15): that end is C's for `title` and B's own for
 * `note`, and the refreshed `title` entry ends on it too.
 */
async function scopeByField(old: boolean) {
  const a = await w(
    A,
    [{ intent: "insert", table: "plans", valid_from: "2026-09-01", set: { title: "aval" } }],
    "A from september",
  );
  const entity = a.ops[0].target.entity as string;
  const on = { table: "plans", entity };
  const ver = a.ops[0].ver as string;
  const b = (await write(s.store, ctx(B), {
    sv: 1,
    evidence: [{ kind: "user_message", text: "B from october" }],
    ops: [
      { intent: "update", ...on, ver, valid_from: "2026-10-01", set: { title: "bval" } },
      {
        intent: "update",
        ...on,
        ver,
        valid_from: "2026-09-25",
        valid_to: "2026-10-15",
        set: { note: "bnote" },
      },
    ],
  } as never)) as Any;
  const bv = b.ops.at(-1).ver as string;
  removalBlocksAsBefore(old);
  try {
    const u = await w(A, [{ ...on, ver: bv, revert: { undo: b.seq } }], "A undoes B");
    expect(u.pending?.[0]?.id).toBeDefined();
    await w(
      C,
      [{ intent: "update", ...on, ver: bv, valid_from: "2026-10-15", set: { title: "tval" } }],
      "C from the fifteenth",
    );
  } finally {
    removalOwnDepsOnlyForTests(false);
  }
}
const scopeHolding = (text: string) =>
  s.store.read(async (tx) =>
    (
      await tx.query(
        "SELECT seq, path FROM log_content WHERE removed_by IS NULL AND path = 'scope_valid' AND body LIKE $1",
        [`%${text}%`],
      )
    ).rows.map((x: Any) => `${Number(x["seq"])} ${x["path"]}`),
  );

for (const old of [false, true])
  it(
    `by field (x6), ${old ? "earlier-version" : "this version's"} scope: once C's write is deleted and carried out, neither the scope nor a title entry keeps its start`,
    async () => {
      await scopeByField(old);
      expect((await scopeHolding("2026-10-15")).length).toBeGreaterThan(0);
      if (!old) {
        // This version's scope names C's write, which stops the title write-back at 10-15.
        const named = await s.store.read(async (tx) =>
          (
            await tx.query(
              `SELECT c.seq,
                 (SELECT json_agg(d.dep_event) FROM block_deps d WHERE d.seq = c.seq AND d.path = c.path) AS deps,
                 (SELECT e.seq FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'text'
                  WHERE (t.body::jsonb ->> 'text') = 'C from the fifteenth') AS src
               FROM log_content c WHERE c.removed_by IS NULL AND c.path = 'scope_valid' AND c.body LIKE '%2026-10-15%'`,
            )
          ).rows.map((x: Any) => ({
            deps: (x["deps"] as number[]).map(Number),
            src: Number(x["src"]),
          })),
        );
        // C's write.base follows its source event (source.recorded) in the same operation.
        for (const n of named) expect(n.deps.some((e) => e > n.src && e <= n.src + 2)).toBe(true);
      }
      const d = await deleteAndListed("C from the fifteenth");
      await execute(d.id);
      expect({
        scope: await scopeHolding("2026-10-15"),
        title: await titleImpactHolding("2026-10-15"),
      }).toEqual({ scope: [], title: [] });
      await scratch.reset();
      expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual(
        [],
      );
    },
    T,
  );

for (const old of [false, true])
  it(
    `a high-impact write's entries (#1146), ${old ? "earlier-version" : "this version's"}: deleting the write lists those ending on its edge`,
    async () => {
      // A from 09-01, B from 10-01; C writes [09-25, 10-05) across B's change point without
      // acknowledging it, so the write awaits confirmation and its item lists what it would
      // overwrite, A's stretch from C's start and B's up to C's end. Deleting C's source lists both
      // (delete-item-ends.test.ts has the rest of #1146).
      const a = await w(
        A,
        [{ intent: "insert", table: "plans", valid_from: "2026-09-01", set: { title: "aval" } }],
        "A from september",
      );
      const entity = a.ops[0].target.entity as string;
      const on = { table: "plans", entity };
      const b = await w(
        B,
        [
          {
            intent: "update",
            ...on,
            ver: a.ops[0].ver,
            valid_from: "2026-10-01",
            set: { title: "bval" },
          },
        ],
        "B from october",
      );
      removalBlocksAsBefore(old);
      try {
        const c = await w(
          C,
          [
            {
              intent: "update",
              ...on,
              ver: b.ops[0].ver,
              valid_from: "2026-09-25",
              valid_to: "2026-10-05",
              set: { title: "cval" },
            },
          ],
          "C across the change",
        );
        expect(c.pending?.[0]?.id).toBeDefined();
      } finally {
        removalOwnDepsOnlyForTests(false);
      }
      const edged = await s.store.read(async (tx) =>
        (
          await tx.query(
            `SELECT c.seq, c.path FROM log_content c
             WHERE c.removed_by IS NULL AND c.path ~ '^impact/[0-9]+$' AND c.body LIKE '%overwritten_segment%'
               AND (c.body LIKE '%2026-09-25%' OR c.body LIKE '%2026-10-05%')`,
          )
        ).rows.map((x: Any) => `${Number(x["seq"])} ${x["path"]}`),
      );
      expect(edged.length).toBe(2);
      const d = await deleteAndListed("C across the change");
      expect(d.positions.filter((p) => edged.includes(p))).toEqual(edged);
    },
    T,
  );
