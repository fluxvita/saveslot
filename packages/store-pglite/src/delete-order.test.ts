// The state after deletions follows the set deleted, not the order it was reached in
// (03-data-model/03-deletion.md «Corollaries»): the same deletions pending, directly or with others
// made and cancelled in between, give the same rows, the same giver of every day and the same
// answer to the next operation. The store is compared with itself, so a rule the kernel and the
// reference evaluator both had wrong shows here. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  pending,
  previewDeletion,
  query,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 120_000;
const TENANT = `tn_${"4".repeat(26)}`;
let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let second = 0;
let n = 0;
let entity: string;
const ctx = (who = "1") =>
  createOpsContext({
    tenant: TENANT,
    actor: `${who === "1" ? "u" : "ci"}_${who.repeat(26)}`,
    trigger: null,
    task: `w${who}`,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++second * 1000).toISOString(),
    confirmation: null,
  });
beforeAll(async () => {
  s = await openReusable("saveslot-delete-order-");
  scratch = await openReusable("saveslot-delete-order-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, T);
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "saveslot-delete-order-anchor-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const rowsOf = async (sql: string, p: readonly unknown[] = []): Promise<Any[]> => [
  ...(await s.store.read((tx) => tx.query(sql, p as never))).rows,
];
const said = async (words: string, op: Record<string, unknown>, who = "1"): Promise<Any> =>
  write(s.store, ctx(who), {
    sv: 1,
    evidence: [{ kind: "user_message", text: `${words}-WORDS` }],
    idempotency_key: `k-${++n}`,
    ops: [{ table: "budget", ...op }],
  } as never);
/** The entity's current version. */
const verOf = async () => {
  const r: Any = await query(s.store, ctx(), {
    table: "budget",
    valid_during: ["2025-01-01", null],
  } as never);
  return r.rows[0]?.ver;
};

/**
 * A, then B and C over parts of it; D, written on A's version, says A's value again over a stretch
 * that B and C changed parts of: a candidate there, a corroboration of A in the rest. Taken.
 * `then`: F after it, from a day before, with no end given: it stops where D starts.
 */
let then = false;
/** Of the cases of a write between the candidate and its take. */
let covered = false;
/** Of the case of a write within the candidate, saying its value with no evidence pointed at. */
let within = false;
async function history() {
  await s.reset();
  second = 0;
  anchor = openFileAnchorStore(join(dir, `anchor-${++n}.json`));
  await createTenant(s.store, ctx());
  await registerActors(s.store, [`ci_${"2".repeat(26)}`]);
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "budget",
          kind: "base",
          description: "a budget over time",
          time: { type: "state", granularity: "date" },
          fields: [{ name: "amount", type: "text", required: true, description: "how much" }],
        },
      ],
    },
  } as never);
  const a = (await said("A", { intent: "insert", valid_from: "2026-01-01", set: { amount: "1" } }))
    .ops[0];
  entity = a.target.entity;
  const over = { entity, intent: "update", acknowledge: ["overwrite"], set: { amount: "2" } };
  if (then) {
    const x = (await said("B", { ...over, ver: a.ver, valid_from: "2026-04-26" })).ops[0];
    await said("C", { ...over, ver: x.ver, valid_from: "2026-05-16", set: { amount: "3" } });
    await said("D", {
      entity,
      intent: "update",
      ver: a.ver,
      valid_from: "2026-04-11",
      valid_to: "2026-05-31",
      set: { amount: "1" },
      evidence_by_field: { amount: [0] },
    });
    const [open] = await rowsOf("SELECT id FROM pending_items WHERE state = 'open'");
    await resolve(s.store, ctx(), {
      id: open.id,
      decision: "take_candidate",
      candidate: 0,
    } as never);
    await said("F", {
      ...over,
      ver: await verOf(),
      valid_from: "2026-03-17",
      set: { amount: "6" },
    });
    return;
  }
  if (within) {
    const b = (await said("B", { ...over, ver: a.ver, valid_from: "2026-01-11" })).ops[0];
    const c = (
      await said("C", {
        ...over,
        ver: b.ver,
        valid_from: "2026-09-08",
        valid_to: "2026-10-23",
        set: { amount: "1" },
      })
    ).ops[0];
    await said("D", {
      entity,
      intent: "update",
      ver: a.ver,
      valid_from: "2026-01-05",
      valid_to: "open",
      set: { amount: "1" },
      evidence_by_field: { amount: [0] },
    });
    // By someone who has not read the conflict: it stays open.
    await said(
      "E",
      {
        ...over,
        ver: c.ver,
        valid_from: "2026-09-01",
        valid_to: "2026-10-30",
        set: { amount: "5" },
      },
      "2",
    );
    const [open] = await rowsOf("SELECT id FROM pending_items WHERE state = 'open'");
    const { item_ver } = (await pending(s.store, ctx(), { id: open.id })) as Any;
    await resolve(s.store, ctx(), {
      id: open.id,
      item_ver,
      decision: "take_candidate",
      candidate: 0,
    } as never);
    return;
  }
  if (covered) {
    const b = (
      await said("B", { ...over, ver: a.ver, valid_from: "2026-02-25", valid_to: "2026-05-01" })
    ).ops[0];
    await said("D", {
      entity,
      intent: "update",
      ver: a.ver,
      valid_from: "2026-02-19",
      valid_to: "2026-04-20",
      set: { amount: "1" },
      evidence_by_field: { amount: [0] },
    });
    // By someone who has not read the conflict: it stays open.
    await said(
      "C",
      {
        ...over,
        ver: b.ver,
        valid_from: "2026-03-01",
        valid_to: "2026-05-05",
        set: { amount: "3" },
      },
      "2",
    );
    const [open] = await rowsOf("SELECT id FROM pending_items WHERE state = 'open'");
    const { item_ver } = (await pending(s.store, ctx(), { id: open.id })) as Any;
    await resolve(s.store, ctx(), {
      id: open.id,
      item_ver,
      decision: "take_candidate",
      candidate: 0,
    } as never);
    return;
  }
  const b = (
    await said("B", { ...over, ver: a.ver, valid_from: "2026-02-18", valid_to: "2026-03-14" })
  ).ops[0];
  await said("C", { ...over, ver: b.ver, valid_from: "2026-04-07", valid_to: "2026-05-01" });
  await said("D", {
    entity,
    intent: "update",
    ver: a.ver,
    valid_from: "2026-02-19",
    valid_to: "2026-05-02",
    set: { amount: "1" },
    evidence_by_field: { amount: [0] },
  });
  const [item] = await rowsOf("SELECT id FROM pending_items WHERE state = 'open'");
  await resolve(s.store, ctx(), { id: item.id, decision: "take_candidate", candidate: 0 } as never);
}

async function confirm(words: string): Promise<string> {
  const [x] = await rowsOf(
    `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
     WHERE c.path = 'text' AND c.body LIKE $1`,
    [`%${words}-WORDS%`],
  );
  const { binding } = await previewDeletion(s.store, { sources: [x.source_id] } as never);
  const r = await confirmDeletion(s.store, anchor, ctx(), { binding, handle: `dc_${++n}` });
  return r.deletion.id;
}
const cancel = (id: string) =>
  cancelDeletion(s.store, anchor, ctx() as never, { id, request: { content: "cancel" } });

/** `-B` deletes B's words, `+B` cancels that; what is pending after, by its words. */
async function go(steps: string): Promise<Map<string, string>> {
  await history();
  const ids = new Map<string, string>();
  for (const x of steps.split(" ")) {
    const words = x.slice(1);
    if (x[0] === "-") ids.set(words, await confirm(words));
    else {
      await cancel(ids.get(words) as string);
      ids.delete(words);
    }
  }
  return ids;
}

/** The entity now: each stretch's value and giver, cells saying the same joined. */
async function now() {
  const [t] = await rowsOf(
    "SELECT table_name AS t FROM information_schema.tables WHERE table_name LIKE 't\\_%\\_\\_ver'",
  );
  const cells = await rowsOf(
    `SELECT valid_from::text AS a, valid_to::text AS b, field_id AS f, f_f1 AS v, revoked,
       src_event AS e FROM "${t.t}" WHERE rec_to IS NULL ORDER BY field_id, valid_from NULLS FIRST`,
  );
  const out: string[][] = [];
  for (const c of cells) {
    const last = out.at(-1);
    const says = `${c.f} ${c.v} ${c.revoked} by ${c.e}`;
    if (last !== undefined && last[2] === says && last[1] === c.a) last[1] = c.b;
    else out.push([c.a, c.b, says]);
  }
  return out;
}

const sound = async () => {
  await scratch.reset();
  return (await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches;
};

// Every way to one pending deletion with another made and cancelled.
const ONE = ["A", "B", "C"].flatMap((x) =>
  ["A", "B", "C"].filter((y) => y !== x).flatMap((y) => [`-${x} -${y} +${y}`, `-${y} -${x} +${y}`]),
);
/** The entity's values now: from which day which, `null` where it has none. */
const values = async () => {
  const out: string[][] = [];
  for (const [from, , says] of (await now()) as [string, string, string][]) {
    const v = says.split(" ")[1] as string;
    if (says.startsWith("f1 ") && out.at(-1)?.[1] !== v) out.push([from, v]);
  }
  return out;
};
const START = [
  ["2026-01-01", "1"],
  ["2026-03-17", "6"],
  ["2026-04-11", "1"],
];
// Deleting B's words first is refused here (`item_numbered_anew`, 07-scope-v1), so these orders.
describe("a value taken, then a write with no end given that stops where it starts", () => {
  beforeAll(() => {
    then = true;
  });
  afterAll(() => {
    then = false;
  });
  it.each([
    ["-C", [...START, ["2026-05-31", "2"]]],
    ["-C -B", START],
    ["-C -B +B", [...START, ["2026-05-31", "2"]]],
  ])(
    "%s: the value taken stays, whatever the order, pending and carried out",
    async (steps, expected) => {
      const ids = await go(steps);
      expect(await values()).toEqual(expected);
      expect(await sound()).toEqual([]);
      for (const id of ids.values())
        await executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: ctx().now });
      expect(await values()).toEqual(expected);
      expect(await sound()).toEqual([]);
    },
    T,
  );
});

/** The days the words state, wherever the log still has one. */
async function left(days: Record<string, readonly string[]>, words: Iterable<string>) {
  const out: string[] = [];
  for (const w of words)
    for (const day of days[w] ?? [])
      for (const x of await rowsOf(
        `SELECT e.type, c.path, c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE c.body LIKE $1`,
        [`%${day}%`],
      ))
        out.push(`${w} ${day}: ${x.type} ${x.path} ${x.body}`);
  return out;
}

describe("a value taken where a write after it was said covers a part", () => {
  // B over A; D, on A's version, says A's value again: a candidate where B is. C over a part of
  // D's stretch, from inside B. D taken. With B gone, D repeats A, and the take is on C's part
  // only: it starts on a day C alone stated, and C's deletion alone does not move it.
  const DAYS = {
    A: ["2026-01-01"],
    B: ["2026-02-25", "2026-05-01"],
    C: ["2026-03-01", "2026-05-05"],
    D: ["2026-02-19", "2026-04-20"],
  };
  beforeAll(() => {
    covered = true;
  });
  afterAll(() => {
    covered = false;
  });
  it.each(["-B", "-B -C", "-C -B", "-B -C -A", "-A -B -C", "-C -A -B", "-B -C +B -B", "-B -D"])(
    "%s, carried out: no day only the deleted words state is left",
    async (steps) => {
      const ids = await go(steps);
      if (steps === "-B")
        expect(
          (
            await rowsOf(
              `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
             WHERE e.type = 'deletion.confirmed' AND c.path LIKE 'restated/%'`,
            )
          ).filter((x) => x.body.includes('"valid":{"from":"2026-03-01","to":"2026-04-20"}')),
        ).toHaveLength(1);
      for (const id of ids.values())
        await executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: ctx().now });
      expect(await left(DAYS, ids.keys())).toEqual([]);
      expect(await sound()).toEqual([]);
    },
    T,
  );
});

describe("a value taken stops where a write left with no item in the replay did", () => {
  // B over A; C says A's value again within B, with no evidence pointed at; D, on A's version, says
  // it too: a candidate where B is, outside C. E over a part of both. D taken. With B gone C says
  // what is there already and leaves no item, yet the take stops at the days C stated.
  const DAYS = {
    B: ["2026-01-11"],
    C: ["2026-09-08", "2026-10-23"],
    D: ["2026-01-05"],
    E: ["2026-09-01", "2026-10-30"],
  };
  beforeAll(() => {
    within = true;
  });
  afterAll(() => {
    within = false;
  });
  it.each(["-B", "-B -C", "-C -B", "-B -C +B -B", "-B -C -E"])(
    "%s, carried out: no day only the deleted words state is left",
    async (steps) => {
      const ids = await go(steps);
      const pendingNow = await values();
      if (steps === "-B")
        expect(pendingNow).toEqual([
          ["2026-01-01", "1"],
          ["2026-09-08", "5"],
          ["2026-10-23", "1"],
        ]);
      for (const id of ids.values())
        await executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: ctx().now });
      expect(await values()).toEqual(pendingNow);
      expect(await left(DAYS, ids.keys())).toEqual([]);
      expect(await sound()).toEqual([]);
    },
    T,
  );
});

describe("a taken candidate that partly repeated the value", () => {
  it.each(ONE)(
    "%s: as the one deletion alone",
    async (steps) => {
      const left = steps.split(" ").find((x) => x[0] === "-" && !steps.includes(`+${x.slice(1)}`));
      await go(left as string);
      const direct = await now();
      await go(steps);
      expect(await now()).toEqual(direct);
      expect(await sound()).toEqual([]);
      // The next operations: a write; the taken words deleted; the deletion left cancelled.
      await said("E", {
        entity,
        intent: "update",
        ver: await verOf(),
        valid_from: "2026-07-01",
        set: { amount: "5" },
      });
      const ids = await go(steps);
      const d = await confirm("D");
      await cancel(d);
      expect(await now()).toEqual(direct);
      await cancel(ids.get((left as string).slice(1)) as string);
      expect(await sound()).toEqual([]);
    },
    T,
  );

  it(
    "carried out after another order: the row takes writes",
    async () => {
      const ids = await go("-C -B +C");
      await executeDeletion(s.store, anchor, {
        tenant: TENANT as never,
        id: ids.get("B") as string,
        now: ctx().now,
      });
      await said("E", {
        entity,
        intent: "update",
        ver: await verOf(),
        valid_from: "2026-07-01",
        set: { amount: "5" },
      });
      expect(await sound()).toEqual([]);
    },
    T,
  );
});
