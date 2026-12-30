// Histories of one amount over time in which a value is taken from a conflict, on a real store: said,
// deleted, cancelled, carried out, and read back by value and by giver. Fictional data.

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
import { registerActors } from "@fluxvita/saveslot-kernel/testing";
import { openReusable, type ReusableStore } from "./reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
export const T = 120_000;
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
/** The last event of the log once each write was made, by its words. */
let events: Map<string, number>;
/** The revokes made, in order: their words and days. */
let revokes: { words: string; from: string; to: string }[];
const ctx = (who = "1") =>
  createOpsContext({
    tenant: TENANT,
    actor: `${who === "1" ? "u" : "ci"}_${who.repeat(26)}`,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++second * 1000).toISOString(),
    confirmation: null,
  });
export async function open() {
  dir = mkdtempSync(join(tmpdir(), "saveslot-taken-stretch-anchor-"));
  s = await openReusable("saveslot-taken-stretch-");
  scratch = await openReusable("saveslot-taken-stretch-scratch-");
}
export async function close() {
  await s?.close();
  await scratch?.close();
  rmSync(dir, { recursive: true, force: true });
}

const rowsOf = async (sql: string, p: readonly unknown[] = []): Promise<Any[]> => [
  ...(await s.store.read((tx) => tx.query(sql, p as never))).rows,
];

/**
 * One write: its words, the write whose version it saw, the value (null: a revoke), and from which
 * day to which: `open`, for ever; none, to the next change.
 * `other`: said by someone who has not read the open conflict, which their write leaves open.
 */
export type Said = readonly [
  words: string,
  saw: string | null,
  value: string | null,
  from: string,
  to?: string | null,
  other?: "other",
];
/**
 * The step that takes the write of these words from its open conflict; `previous`: that puts back
 * the value from before the conflict instead.
 */
export type Step = Said | { readonly take: string; readonly previous?: true };

const day = (d: string) => `2026-${d}`;
/** Makes it. False, and nothing more is done, where no conflict is open to take from. */
export async function history(steps: readonly Step[]) {
  await s.reset();
  second = 0;
  entity = undefined;
  vers = new Map();
  events = new Map();
  revokes = [];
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
  for (const x of steps) {
    if ("take" in x) {
      const [open] = await rowsOf(
        // Not a write that waits for a person: it has no candidates.
        "SELECT id FROM pending_items WHERE state = 'open' AND type = 'conflict'",
      );
      if (open === undefined) return false;
      const item = (await pending(s.store, ctx(), { id: open.id })) as Any;
      const candidate = item.candidates.findIndex(
        (c: Any) => String(c.seq) === vers.get(x.take)?.split(".").at(-1),
      );
      await resolve(s.store, ctx(), {
        id: open.id,
        item_ver: item.item_ver,
        ...(x.previous
          ? { decision: "take_previous" }
          : { decision: "take_candidate", candidate: Math.max(0, candidate) }),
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
            : {
                entity,
                intent: value === null ? "revoke" : "update",
                ver: vers.get(saw as string),
              }),
          valid_from: day(from),
          ...(to !== undefined && to !== null ? { valid_to: to === "open" ? to : day(to) } : {}),
          ...(value === null ? {} : { set: { amount: value }, evidence_by_field: { amount: [0] } }),
          ...(candidate || entity === undefined ? {} : { acknowledge: ["overwrite"] }),
        },
      ],
    } as never)) as Any;
    entity ??= r.ops[0].target.entity;
    vers.set(words, r.ops[0].ver);
    // Not read from the version: a write kept out answers with the row's, an earlier event.
    const [last] = await rowsOf("SELECT max(seq)::int AS seq FROM log_events");
    events.set(words, last.seq);
    if (value === null) revokes.push({ words, from, to: to as string });
  }
  return true;
}

export async function preview(words: string): Promise<Any> {
  const [x] = await rowsOf(
    `SELECT so.source_id FROM sources so JOIN log_content c ON c.seq = so.seq
     WHERE c.path = 'text' AND c.body LIKE $1`,
    [`%"${words}-WORDS%`],
  );
  return previewDeletion(s.store, { sources: [x.source_id] } as never);
}
export const confirm = async (words: string): Promise<string> =>
  (
    await confirmDeletion(s.store, anchor, ctx(), {
      binding: (await preview(words)).binding,
      handle: `dc_${++n}`,
    })
  ).deletion.id;
export const cancel = (id: string) =>
  cancelDeletion(s.store, anchor, ctx() as never, { id, request: { content: "cancel" } });
export const carryOut = (id: string) =>
  executeDeletion(s.store, anchor, { tenant: TENANT as never, id, now: ctx().now });
export const sound = async () => {
  await scratch.reset();
  return (await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches;
};

/**
 * The entity's amount now: from which day which value, cells saying the same joined. Days with no
 * value read as null, those after the last cell's end too.
 */
export async function amounts(givers = false): Promise<string[]> {
  const [t] = await rowsOf(
    "SELECT table_name AS t FROM information_schema.tables WHERE table_name LIKE 't\\_%\\_\\_ver'",
  );
  const out: string[] = [];
  const add = (from: string, says: string) => {
    if (out.at(-1)?.split(": ")[1] !== says) out.push(`${from.slice(5)}: ${says}`);
  };
  const nothing = givers ? "null by 0" : "null";
  let end: string | null = null;
  for (const c of await rowsOf(
    `SELECT valid_from::text AS a, valid_to::text AS b, f_f1 AS v, src_event AS e FROM "${t.t}"
     WHERE rec_to IS NULL AND field_id = 'f1' ORDER BY valid_from NULLS FIRST`,
  )) {
    if (end !== null && end !== c.a) add(end, nothing);
    add(String(c.a), givers ? `${c.v} by ${c.e}` : `${c.v}`);
    end = c.b;
  }
  if (end !== null) add(end, nothing);
  return out;
}

/** The words of the write an event is of: an entry names the event that wrote the values. */
const wordsOf = (event: number): string =>
  [...events].find(([, last]) => event <= last)?.[0] as string;
const until = (d: string | null) => (d === null ? "" : d.slice(-5));

const endsOf = (x: { from: string; to: string }) => [x.from, x.to];

/** What the preview of deleting `words` says a choice covers only after it. */
export async function overridden(words: string): Promise<string[]> {
  const p = (await preview(words)).preview as Any;
  return (p.now_overridden ?? []).map(
    (x: Any) =>
      `${wordsOf(x.seq)} ${x.field} ${until(x.valid.valid_from)}..${until(x.valid.valid_to)}: ${x.before} -> ${x.after} (${x.decision})`,
  );
}

/**
 * The same list worked out from what the store held before and after deleting `words` (`amounts`
 * with givers), day by day: where a write that is not deleted gave the value, or a revoke took it
 * away, and a resolution gives another one now.
 */
export async function coveredBetween(
  before: readonly string[],
  after: readonly string[],
  words: string,
): Promise<string[]> {
  const taken = new Set(
    (await rowsOf("SELECT seq FROM log_content WHERE path = 'take'")).map((x) => Number(x.seq)),
  );
  const cells = (xs: readonly string[]) =>
    xs.map((x) => {
      const [, from, value, by] = /^(.*): (.*) by (.*)$/.exec(x) as unknown as string[];
      return { from: from as string, value: value as string, by: Number(by) };
    });
  const [was, now] = [cells(before), cells(after)];
  const days = [
    ...new Set([...was.map((c) => c.from), ...now.map((c) => c.from), ...revokes.flatMap(endsOf)]),
  ].sort();
  const at = (xs: typeof was, d: string) => xs.filter((c) => c.from <= d).at(-1);
  const out: { by: number; over: string; from: string; to: string; says: string }[] = [];
  days.forEach((d, i) => {
    const [a, b] = [at(was, d), at(now, d)];
    if (b === undefined || !taken.has(b.by)) return;
    let over: string | undefined;
    if (a === undefined || a.value === "null")
      over = revokes.findLast((x) => x.from <= d && d < x.to)?.words;
    else if (a.value !== b.value && !taken.has(a.by)) over = wordsOf(a.by);
    if (over === undefined || over === words) return;
    const to = days[i + 1] ?? "";
    const last = out.at(-1);
    if (last !== undefined && last.to === d && last.by === b.by && last.over === over) last.to = to;
    else out.push({ by: b.by, over, from: d, to, says: `${a?.value ?? "null"} -> ${b.value}` });
  });
  return out.map((x) => `${x.over} amount ${x.from}..${x.to}: ${x.says} (take_candidate)`);
}
