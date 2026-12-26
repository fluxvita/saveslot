// Where a value taken lands again when a deletion is replayed (03-data-model/03-deletion.md «Carried
// values»): not on what the taken write only repeated when it was written, as long as a write that
// stands states the line between that and its candidate. What somebody said there later stays, on
// the deletion, once it is carried out, and after it is cancelled. Checked by value. Fictional data.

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
  reconcileLog,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
let entity: string | undefined;
/** Each write's version, by its words. */
let vers: Map<string, string>;
const ctx = (who = "1") =>
  createOpsContext({
    tenant: TENANT,
    actor: `u_${who.repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++second * 1000).toISOString(),
    confirmation: null,
  });
beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "saveslot-taken-stretch-anchor-"));
  s = await openReusable("saveslot-taken-stretch-");
  scratch = await openReusable("saveslot-taken-stretch-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  rmSync(dir, { recursive: true, force: true });
}, T);

const rowsOf = async (sql: string, p: readonly unknown[] = []): Promise<Any[]> => [
  ...(await s.store.read((tx) => tx.query(sql, p as never))).rows,
];

/**
 * One write: its words, the write whose version it saw, the value, and from which day to which.
 * `other`: said by someone who has not read the open conflict, which their write leaves open.
 */
type Said = readonly [
  words: string,
  saw: string | null,
  value: string,
  from: string,
  to?: string | null,
  other?: "other",
];
/** The step that takes the write of these words from its open conflict. */
type Step = Said | { readonly take: string };

const day = (d: string) => `2026-${d}`;
async function history(steps: readonly Step[]) {
  await s.reset();
  second = 0;
  entity = undefined;
  vers = new Map();
  anchor = openFileAnchorStore(join(dir, `anchor-${++n}.json`));
  await createTenant(s.store, ctx());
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
  for (const x of steps) {
    if ("take" in x) {
      const [open] = await rowsOf("SELECT id FROM pending_items WHERE state = 'open'");
      const item = (await pending(s.store, ctx(), { id: open.id })) as Any;
      const candidate = item.candidates.findIndex(
        (c: Any) => String(c.seq) === vers.get(x.take)?.split(".").at(-1),
      );
      await resolve(s.store, ctx(), {
        id: open.id,
        item_ver: item.item_ver,
        decision: "take_candidate",
        candidate: Math.max(0, candidate),
      } as never);
      continue;
    }
    const [words, saw, value, from, to, other] = x;
    // The taken write saw an older version and acknowledges nothing: a candidate.
    const candidate = steps.some((y) => "take" in y && y.take === words);
    const r = (await write(s.store, ctx(other === undefined ? "1" : "2"), {
      sv: 1,
      evidence: [{ kind: "user_message", text: `${words}-WORDS` }],
      idempotency_key: `k-${++n}`,
      ops: [
        {
          table: "budget",
          ...(entity === undefined
            ? { intent: "insert" }
            : { entity, intent: "update", ver: vers.get(saw as string) }),
          valid_from: day(from),
          ...(to !== undefined && to !== null ? { valid_to: day(to) } : {}),
          set: { amount: value },
          evidence_by_field: { amount: [0] },
          ...(candidate || entity === undefined ? {} : { acknowledge: ["overwrite"] }),
        },
      ],
    } as never)) as Any;
    entity ??= r.ops[0].target.entity;
    vers.set(words, r.ops[0].ver);
  }
}

async function preview(words: string): Promise<Any> {
  const [x] = await rowsOf(
    `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
     WHERE c.path = 'text' AND c.body LIKE $1`,
    [`%"${words}-WORDS%`],
  );
  return previewDeletion(s.store, { sources: [x.source_id] } as never);
}
const confirm = async (words: string): Promise<string> =>
  (
    await confirmDeletion(s.store, anchor, ctx(), {
      binding: (await preview(words)).binding,
      handle: `dc_${++n}`,
    })
  ).deletion.id;
const cancel = (id: string) =>
  cancelDeletion(s.store, anchor, ctx() as never, { id, request: { content: "cancel" } });
const carryOut = (id: string) =>
  executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: ctx().now });
const sound = async () => {
  await scratch.reset();
  return (await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches;
};

/** The entity's amount now: from which day which value, cells saying the same joined. */
async function amounts(givers = false): Promise<string[]> {
  const [t] = await rowsOf(
    "SELECT table_name AS t FROM information_schema.tables WHERE table_name LIKE 't\\_%\\_\\_ver'",
  );
  const out: string[] = [];
  for (const c of await rowsOf(
    `SELECT valid_from::text AS a, f_f1 AS v, src_event AS e FROM "${t.t}"
     WHERE rec_to IS NULL AND field_id = 'f1' ORDER BY valid_from NULLS FIRST`,
  )) {
    const says = givers ? `${c.v} by ${c.e}` : `${c.v}`;
    if (out.at(-1)?.split(": ")[1] !== says) out.push(`${String(c.a).slice(5)}: ${says}`);
  }
  return out;
}

const CASES: readonly {
  name: string;
  steps: readonly Step[];
  before: readonly string[];
  /** The words deleted, and the values after. */
  gone: string;
  after: readonly string[];
  /** The stretches the preview says the choice covers only then: whose, from what to what. */
  overridden?: readonly string[];
}[] = [
  {
    // D repeats A before 06-01 and is a candidate from there; E covers a part of what it repeated.
    name: "a source with nothing to do with the line between them is deleted",
    steps: [
      ["A", null, "1", "01-01"],
      ["B", "A", "2", "06-01", "12-01"],
      ["D", "A", "1", "02-01", "12-01"],
      ["E", "D", "2", "04-01", "07-01"],
      { take: "D" },
      ["F", "E", "9", "12-10", "12-20"],
    ],
    before: ["01-01: 1", "04-01: 2", "06-01: 1", "12-10: 9", "12-20: 1"],
    gone: "F",
    after: ["01-01: 1", "04-01: 2", "06-01: 1"],
  },
  {
    // D is a candidate from 06-20 on; what it repeated before that is E's.
    name: "the far end of the taken stretch is deleted",
    steps: [
      ["A", null, "1", "01-01", "11-02"],
      ["X", "A", "1", "08-29"],
      ["Y", "X", "2", "08-04"],
      ["Z", "Y", "3", "06-20"],
      ["D", "A", "1", "01-11", "09-23"],
      ["E", "Z", "3", "02-10", "08-24", "other"],
      { take: "D" },
    ],
    before: ["01-01: 1", "02-10: 3", "06-20: 1"],
    gone: "X",
    // Y, said from 08-04 with no end given, stopped where X started: it runs on now, and is there
    // again from where the value taken ends.
    after: ["01-01: 1", "02-10: 3", "06-20: 1", "09-23: 2"],
  },
  {
    // B alone said 06-01, where what D repeated ends and its candidate begins. With B deleted
    // nobody does, and D's value lands on all of it, over what E said there after D: E met the
    // conflict from 06-01, and the choice was made against it.
    name: "the only write that states the line between them is deleted: each stretch it covers is listed",
    steps: [
      ["A", null, "1", "01-01"],
      ["B", "A", "2", "06-01", "12-01"],
      ["D", "A", "1", "02-01", "12-01"],
      ["E", "D", "2", "04-01", "07-01"],
      { take: "D" },
    ],
    before: ["01-01: 1", "04-01: 2", "06-01: 1"],
    gone: "B",
    after: ["01-01: 1"],
    overridden: ["E amount 04-01..06-01: 2 -> 1 (take_candidate)"],
  },
];

/** What the preview of deleting `words` says a choice covers only after it. */
async function overridden(words: string): Promise<string[]> {
  const p = (await preview(words)).preview as Any;
  // An entry names the event that wrote the values: the write's own is the last request before it.
  const said = [...vers].map(([w, v]) => [Number(v.split(".").at(-1)), w] as const);
  return (p.now_overridden ?? []).map(
    (x: Any) =>
      `${said.filter(([seq]) => seq <= x.seq).at(-1)?.[1]} ${x.field} ${x.valid.valid_from.slice(5)}..${x.valid.valid_to.slice(5)}: ${x.before} -> ${x.after} (${x.decision})`,
  );
}

describe("a value taken stays out of what the taken write only repeated", () => {
  it.each(CASES)(
    "$name",
    async ({ steps, before, gone, after, overridden: says = [] }) => {
      await history(steps);
      expect(await amounts()).toEqual(before);
      const givers = await amounts(true);
      expect(await overridden(gone)).toEqual(says);
      const id = await confirm(gone);
      expect(await amounts()).toEqual(after);
      expect(await sound()).toEqual([]);
      await cancel(id);
      expect(await amounts(true)).toEqual(givers);
      expect(await sound()).toEqual([]);
      await carryOut(await confirm(gone));
      expect(await amounts()).toEqual(after);
      expect(await sound()).toEqual([]);
    },
    T,
  );
});
