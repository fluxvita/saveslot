// After a cancellation, what every open item of the row shows is worked out on the state after it
// (03-deletion «Cancelling a deletion and the grace period»; 09-event-format «item.refreshed»
// `entries_restored`): the items put back, and those open all along, whichever deletion or
// cancellation gave their entries before. Histories of writes, revokes and undos by one or two
// connections and the user, on tables of each kind of time, with fields apart or in one unit.
//
// - With every deletion cancelled, the row, the items and all they show are those before the first.
// - With some left, they are those of the same history where only these were confirmed and the
//   items then worked out again (by a deletion of a field of its own, confirmed and cancelled): a
//   confirmation alone does not give what it changes again.
// - An item then decided gives the same row and leaves the same items open.
// - No deletion left lists an entry an open item uses: carrying them out takes none away.
// - The log replays the same from empty, after the cancellations and at the end.
// - What `pending` shows of an open item beside its entries is the same: the values in effect where
//   it is, and those at a conflict's merge base, both read at the item's version.
//
// On a table without days, a candidate that repeats an earlier value of its field may name less in
// `deps` when given again: written, it names the write that changed the value since, or revoked the
// row, though there is no interval to cut (what a later deletion of that write finds is
// delete-cancel-sources-left-out.test.ts's). It may name nothing more, and all others name the same.
//
// Fictional data.

import { appendFileSync } from "node:fs";
import { pending, resolve } from "@fluxvita/saveslot-kernel";
import { propRuns } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CancelSuccessor, OTHER, openName, USER } from "./testing/cancel-successor.fixture.ts";
import { openReusable } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 1_200_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 700_000, markInterruptAsFailure: true });

const RUNS = propRuns(60);
const SEED =
  process.env["PROP_SEED"] !== undefined
    ? Number(process.env["PROP_SEED"])
    : process.env["PROP_COVERAGE"] === undefined
      ? 20261230
      : undefined;

let h: CancelSuccessor;
beforeAll(async () => {
  h = new CancelSuccessor(
    await openReusable("saveslot-cancel-recomputed-"),
    await openReusable("saveslot-cancel-recomputed-scratch-"),
  );
}, 120_000);
afterAll(async () => {
  h?.close();
  await h?.s.close();
  await h?.scratch.close();
}, 120_000);

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
type End = number | "next_change" | "open";
/** The first inserts the row; `seen`: the write whose version it was made at (default: the last). */
interface Write {
  /** `set` unless said: a revoke of its days, or without days of the row; an undo of write `of`. */
  readonly does?: "set" | "revoke" | "undo";
  readonly set?: Readonly<Record<string, string>>;
  readonly from?: number;
  readonly to?: End;
  readonly seen?: number;
  /** The interval cites words of its own, `dates of w<i>`. */
  readonly dates?: boolean;
  /** Each field cites words of its own, `<field> of w<i>`. */
  readonly apart?: boolean;
  readonly by?: "other" | "user";
  /** Overwrites what another wrote. */
  readonly overwrites?: boolean;
  readonly of?: number;
  readonly later?: boolean;
}
interface History {
  readonly time?: "state" | "event" | "none";
  readonly fields: readonly string[];
  readonly together?: readonly string[];
  readonly required?: readonly string[];
  readonly userConfirms?: boolean;
  readonly writes: readonly Write[];
}
type Decision = "take_candidate" | "keep_effective" | "take_previous" | "reject";
/** What is decided after the cancellations: of the open items by name, the `which`th. */
interface Decided {
  readonly how: Decision;
  readonly which: number;
}
interface Plan {
  /** What each deletion deletes, in order. */
  readonly words: readonly string[];
  /** The deletions cancelled, by index, in order. */
  readonly order: readonly number[];
}

/** A field of its own in every table: what is deleted to have the items worked out again. */
const FAR = "far";
const day = (n: number) => new Date(Date.UTC(2025, 1, 1 + n)).toISOString().slice(0, 10);
const does = (w: Write) => w.does ?? "set";
const hasDays = (x: History, w: Write) => (x.time ?? "state") === "state" && w.from !== undefined;

/** The words write `i` is said with, one source each, and what cites which. */
function wordsOf(x: History, i: number): { texts: string[]; by?: Record<string, number[]> } {
  const w = x.writes[i] as Write;
  const names = Object.keys(w.set ?? {});
  const dates = w.dates === true && hasDays(x, w);
  if (does(w) !== "set" || i === 0 || (w.apart !== true && !dates)) return { texts: [`w${i}`] };
  const texts = w.apart === true ? names.map((f) => `${f} of w${i}`) : [`w${i}`];
  const by = Object.fromEntries(names.map((f, j) => [f, [w.apart === true ? j : 0]]));
  if (dates) texts.push(`dates of w${i}`);
  return { texts, by: hasDays(x, w) ? { ...by, valid: [dates ? texts.length - 1 : 0] } : by };
}

/** Why an operation was refused; anything that is not a refusal is thrown on. */
function refusal(e: unknown): string {
  const { code, detail } = e as { code?: string; detail?: { reason?: string; kind?: string } };
  if (code === undefined || (code === "internal" && detail?.reason !== "not_implemented")) throw e;
  return detail?.kind ?? detail?.reason ?? code;
}

/** Makes the history, less the writes refused: those made, and why the others were not. */
async function make(x: History): Promise<{ made: number[]; refused: string[] }> {
  const { writes, userConfirms, ...table } = x;
  await h.reset({
    ...table,
    fields: [...table.fields, FAR],
    others: writes.some((w) => w.by === "other"),
    ...(userConfirms === true ? { userConfirms } : {}),
  });
  const state = (x.time ?? "state") === "state";
  let row: Record<string, string> = {};
  const versions: string[] = [];
  const seqs: number[] = [];
  const made: number[] = [];
  const refused: string[] = [];
  for (const [i, w] of writes.entries()) {
    const seen = w.seen === undefined ? versions.at(-1) : versions.slice(0, w.seen + 1).at(-1);
    const { texts, by } = wordsOf(x, i);
    const days =
      state && w.from !== undefined
        ? { valid_from: day(w.from), valid_to: typeof w.to === "number" ? day(w.to) : w.to }
        : {};
    const op =
      does(w) === "undo"
        ? {
            revert: { undo: seqs[w.of ?? 0], ...(w.later === true ? { include_later: true } : {}) },
          }
        : {
            intent: i === 0 ? "insert" : does(w) === "revoke" ? "revoke" : "update",
            ...(i > 0 ? { ver: seen } : {}),
            ...days,
            ...(w.overwrites === true ? { acknowledge: ["overwrite"] } : {}),
            ...(does(w) === "set"
              ? { set: { ...w.set, ...(i === 0 && x.time === "event" ? { date: day(0) } : {}) } }
              : {}),
          };
    const actor = w.by === "other" ? OTHER : w.by === "user" ? USER : undefined;
    let r: Any;
    try {
      r = await h.write({ ...row, ...op }, texts, by, actor);
    } catch (e) {
      if (i === 0) throw e;
      refused.push(refusal(e));
    }
    versions.push(r?.ops[0].ver ?? versions.at(-1));
    seqs.push(Number(r?.seq ?? seqs.at(-1)));
    if (r === undefined) continue;
    made.push(i);
    if (i > 0) continue;
    const { entity, row: id } = r.ops[0].target;
    row = state ? { entity } : { row: id };
    const far = await h.write(
      {
        ...row,
        intent: "update",
        ver: versions[0],
        ...(state ? { valid_from: day(700), valid_to: day(701) } : {}),
        set: { [FAR]: "far" },
      },
      [FAR],
    );
    versions[0] = far.ops[0].ver ?? versions[0];
  }
  return { made, refused };
}

const plain = async (): Promise<Record<string, Record<string, Any>>> =>
  Object.fromEntries(
    [...(await h.contents())].map(([item, entries]) => [
      item,
      Object.fromEntries(
        [...entries].map(([path, { body }]) => {
          const b = body === null ? null : JSON.parse(body);
          if (Array.isArray(b?.deps)) b.deps = b.deps.map((d: unknown) => JSON.stringify(d)).sort();
          return [path, b];
        }),
      ),
    ]),
  );
const listed = async () =>
  [...(await h.contents())].flatMap(([item, entries]) =>
    [...entries].filter(([, x]) => x.listed).map(([path]) => `${item}: ${path}`),
  );
/** The row's cells now: whole, or (`values`) their days and values only, not what gave them. */
async function cells(values: boolean): Promise<string[]> {
  const tables = await h.rows(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE '%\\_\\_ver'",
  );
  const out: string[] = [];
  for (const { tablename } of tables)
    for (const c of await h.rows(`SELECT * FROM "${tablename}" WHERE rec_to IS NULL`)) {
      const { rec_from: _f, rec_to: _t, row_id: _r, intent: _i, ...rest } = c;
      const kept = Object.entries(rest).filter(
        ([k]) => !values || /^(field_id|valid_from|valid_to|revoked|f_.*)$/.test(k),
      );
      out.push(JSON.stringify(Object.fromEntries(kept)));
    }
  return out.sort();
}

/** Decides one open item, as a user does: what was decided, or why it was refused. */
async function decide({ how, which }: Decided): Promise<string> {
  const open = [...(await h.items())]
    .filter(([, x]) => x.state === "open")
    .map(([id, x]) => ({ id, name: openName(x) }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const item = open[which % Math.max(1, open.length)];
  if (item === undefined) return "nothing open";
  const p = (await pending(h.s.store, h.ctx(), { id: item.id })) as Any;
  const conflict = item.name.startsWith("conflict");
  const decision = conflict
    ? how === "reject"
      ? "keep_effective"
      : how
    : how === "reject" || how === "keep_effective"
      ? "reject"
      : "confirm";
  const what = `${conflict ? "conflict" : "awaiting"} ${decision}`;
  try {
    await resolve(
      h.s.store,
      h.ctx(),
      {
        id: item.id,
        item_ver: p.item_ver,
        decision,
        ...(decision === "take_candidate" ? { candidate: p.candidates.at(-1).index } : {}),
      } as never,
      { anchor: h.anchor } as never,
    );
  } catch (e) {
    return `${what} refused: ${refusal(e)}`;
  }
  return what;
}

/**
 * What `pending` shows of each open item beside its entries: the values in effect where it is (a
 * conflict's `effective`, an awaiting item's `current`) and those at a conflict's merge base, with
 * the writes that gave them (an operation after the writes, `last`, is a deletion's).
 */
async function shown(last: number) {
  const out: Record<string, unknown> = {};
  const side = (x: Any): unknown =>
    x === undefined
      ? undefined
      : JSON.parse(
          JSON.stringify(x, (key, v) =>
            key === "actor" ? undefined : key === "seq" ? (v > last ? "after" : v) : v,
          ),
        );
  for (const [id, x] of await h.items()) {
    if (x.state !== "open") continue;
    const p = (await pending(h.s.store, h.ctx(), { id })) as Any;
    // An open item always has one of the two: without it nothing would be compared.
    expect(p.effective ?? p.current).toBeDefined();
    out[openName(x)] = {
      now: side(p.effective ?? p.current),
      previous: side(p.previous),
    };
  }
  return out;
}

/**
 * What the row and its items are, then after the decision (the items by name: its events are at
 * other places in a log with other deletions), then with the deletions `left` carried out.
 */
async function settle(
  left: readonly string[],
  decided: Decided | undefined,
  side: string,
  written: number,
) {
  const items = await plain();
  const row = await cells(false);
  const show = await shown(written);
  expect({ side, listed: await listed() }).toEqual({ side, listed: [] });
  expect({ side, replay: await h.replaysTheSame() }).toEqual({ side, replay: [] });
  const last = await h.tail();
  const named = async () =>
    [...(await h.items()).values()]
      .filter((x) => x.state === "open")
      .map((x) => openName(x).replace(/#(\d+)/g, (s, n) => (Number(n) > last ? "#after" : s)))
      .sort();
  const decision = decided === undefined ? undefined : await decide(decided);
  const after =
    decision === undefined ? undefined : { items: await named(), row: await cells(true) };
  for (const id of left) await h.carryOut(id);
  const out =
    decision === undefined
      ? { items: await plain(), row: await cells(false) }
      : { items: await named(), row: await cells(true) };
  if (decision === undefined)
    expect({ side, items: out.items }, "carried out").toEqual({ side, items });
  if (left.length > 0 || decision !== undefined)
    expect({ side, replay: await h.replaysTheSame() }).toEqual({ side, replay: [] });
  return { items, row, show, decision, after, out };
}

/**
 * `items`, with the `deps` a candidate may lack (above) put back from `want`: on a table without
 * days, those on a field whose value the candidate's write repeats from an earlier one, and with any
 * such field those on whether the row exists. Counted.
 */
function withDepsLeftOut(
  x: History,
  made: readonly number[],
  items: Awaited<ReturnType<typeof plain>>,
  want: Awaited<ReturnType<typeof plain>>,
  counted: () => void,
) {
  if ((x.time ?? "state") === "state") return items;
  const names = [...(x.time === "event" ? ["date"] : []), ...x.fields];
  const repeats = (event: number, dep: { field?: string; existence?: number }): boolean => {
    const i = Number(/w(\d+)$/.exec(h.said(event))?.[1]);
    const on = dep.existence === undefined ? [names[Number(dep.field?.slice(1)) - 1]] : x.fields;
    return on.some((name) => {
      const value = name === undefined ? undefined : x.writes[i]?.set?.[name];
      return (
        value !== undefined &&
        made.some((j) => j < i && x.writes[j]?.set?.[name as string] === value)
      );
    });
  };
  const out = structuredClone(items);
  for (const [name, entries] of Object.entries(out))
    for (const [path, b] of Object.entries(entries)) {
      const deps: string[] | undefined = want[name]?.[path]?.deps;
      if (!path.startsWith("candidates/") || deps === undefined) continue;
      const lacks = deps.filter((d) => !b.deps.includes(d));
      const left = lacks.filter((d) => repeats(b.event, JSON.parse(d)));
      if (left.length === 0) continue;
      counted();
      b.deps = [...b.deps, ...left].sort();
    }
  return out;
}

/** The open items that were given candidates after `seq`, by ID. */
const candidatesGivenSince = async (seq: number): Promise<Set<string>> =>
  new Set(
    (
      await h.rows(
        `SELECT t.body FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
         WHERE e.type = 'item.refreshed' AND e.seq > $1 AND EXISTS (
           SELECT 1 FROM log_content c WHERE c.seq = e.seq AND c.path LIKE 'candidates/%')`,
        [seq],
      )
    ).map((x) => JSON.parse(x.body).item as string),
  );

/** How far a sample went, what was refused on the way, and what it reached (`compared` ones). */
interface Reached {
  readonly end: "compared" | "nothing open" | "nothing cancelled" | "refused without the others";
  readonly refused: readonly string[];
  readonly reached: ReadonlySet<string>;
}

/** What the writes made are, by the kinds counted. */
function kindsOf(x: History, made: readonly number[]): string[] {
  const out = [`table: ${x.time ?? "state"}`];
  const before = new Set<string>();
  for (const i of made) {
    const w = x.writes[i] as Write;
    if (does(w) === "revoke") out.push(hasDays(x, w) ? "revoke of days" : "revoke of the row");
    if (does(w) === "undo") out.push(w.later === true ? "undo with later ones" : "undo");
    if (hasDays(x, w) && w.to === "next_change") out.push("end at the next change");
    if (hasDays(x, w) && w.dates === true && does(w) === "set") out.push("days said apart");
    const values = Object.entries(w.set ?? {}).map(([f, v]) => `${f} ${v}`);
    if (values.some((v) => before.has(v))) out.push("value written again");
    for (const v of values) before.add(v);
  }
  return out;
}

async function check(
  x: History & { readonly decided?: Decided },
  choose: (said: readonly string[]) => Plan,
): Promise<Reached> {
  const { made, refused: writesRefused } = await make(x);
  const refused = writesRefused.map((r) => `write: ${r}`);
  const reached = new Set(kindsOf(x, made));
  const first = await plain();
  const written = await h.tail();
  const end = (e: Reached["end"]): Reached => ({ end: e, refused, reached });
  if (Object.keys(first).length === 0) return end("nothing open");
  const itemsOf = new Map<number, number>();
  for (const [name, entries] of Object.entries(first)) {
    if (name.startsWith("awaiting")) reached.add("item awaiting the user");
    const events = Object.entries(entries).flatMap(([path, b]) =>
      path.startsWith("candidates/") ? [b.event as number] : [],
    );
    if (events.length > 1) reached.add("several candidates in an item");
    for (const e of events) itemsOf.set(e, (itemsOf.get(e) ?? 0) + 1);
  }
  if ([...itemsOf.values()].some((n) => n > 1)) reached.add("one write in several items");

  const { words, order } = choose(made.flatMap((i) => wordsOf(x, i).texts));
  const ids: (string | undefined)[] = [];
  for (const [i, w] of words.entries()) {
    try {
      ids.push((await h.deleteAll([w], `D${i}`)).id);
      const successors = [...(await h.items()).values()]
        .filter((y) => y.state === "open" && y.name.includes("opened by"))
        .map((y) => y.origin);
      if (new Set(successors).size < successors.length)
        reached.add("one write in several items, a successor for each");
    } catch (e) {
      refused.push(`deletion: ${refusal(e)}`);
      ids.push(undefined);
    }
  }
  const gone = new Set<number>();
  const states = async () => new Map([...(await h.items())].map(([id, i]) => [id, i.state]));
  for (const k of order) {
    const id = ids[k];
    if (id === undefined) continue;
    const before = await states();
    const last = await h.tail();
    try {
      await h.cancel(id);
    } catch (e) {
      const why = refusal(e);
      // The two these histories reach (07-scope-v1 «Cancellations in this version»).
      expect(["cancellation_opens_item", "item_numbered_anew"]).toContain(why);
      refused.push(`cancellation: ${why}`);
      continue;
    }
    gone.add(k);
    const given = await candidatesGivenSince(last);
    const later = ids.some((other, i) => i > k && other !== undefined && !gone.has(i));
    for (const [item, state] of await states()) {
      if (state !== "open") continue;
      if (before.get(item) === "open" && given.has(item))
        reached.add("open all along, a candidate given again");
      if (before.get(item) !== "superseded") continue;
      reached.add("item put back");
      if (later) reached.add("item put back, a later deletion pending");
    }
  }
  if (gone.size === 0) return end("nothing cancelled");
  const pendingOnes = ids.flatMap((id, i) => (id === undefined || gone.has(i) ? [] : [i]));
  const got = await settle(
    pendingOnes.map((i) => ids[i] as string),
    x.decided,
    "cancelled",
    written,
  );

  expect((await make(x)).made).toEqual(made);
  const left: string[] = [];
  if (pendingOnes.length > 0) {
    try {
      for (const i of pendingOnes) left.push((await h.deleteAll([words[i] as string], `L${i}`)).id);
      await h.cancel((await h.deleteAll([FAR], "again")).id);
    } catch (e) {
      refused.push(`without the others: ${refusal(e)}`);
      return end("refused without the others");
    }
  }
  const want = await settle(left, x.decided, "never confirmed", written);
  const less = () => reached.add("a candidate naming less than when written");
  const { items, out } = got;
  expect({
    ...got,
    items: withDepsLeftOut(x, made, items, want.items, less),
    out:
      Array.isArray(out.items) || Array.isArray(want.out.items)
        ? out
        : { ...out, items: withDepsLeftOut(x, made, out.items, want.out.items, less) },
  }).toEqual(want);
  if (want.decision !== undefined && want.decision !== "nothing open") {
    reached.add(`decided: ${want.decision}`);
    if (!want.decision.includes("refused")) reached.add("a decision after");
    if (left.length > 0 && !want.decision.includes("refused"))
      reached.add("decided, a deletion pending");
  }
  return end("compared");
}

/** A fixed case: nothing of it is refused, and it is compared to the end. */
async function holds(x: History & Plan & { readonly decided?: Decided }): Promise<Reached> {
  const { words, order, ...history } = x;
  const r = await check(history, () => ({ words, order }));
  expect({ end: r.end, refused: r.refused }).toEqual({ end: "compared", refused: [] });
  return r;
}

it("a cancellation leaving an undo more to put back is refused, naming the later deletion to cancel first", async () => {
  const x: History = {
    fields: ["amount", "place"],
    required: ["amount"],
    userConfirms: true,
    writes: [
      { set: { amount: "0", place: "0" }, from: 0, to: "open" },
      { set: { amount: "1", place: "1" }, from: 0, to: 1, by: "other", overwrites: true },
      { set: { amount: "0" }, from: 0, to: 1, by: "other", overwrites: true },
      { does: "undo", of: 1 },
    ],
  };
  expect(await make(x)).toEqual({ made: [0, 1, 2, 3], refused: [] });
  const [items, row] = [await plain(), await cells(false)];
  const first = (await h.deleteAll(["w1"], "D0")).id;
  const later = (await h.deleteAll(["w2"], "D1")).id;
  // With only w2 deleted, the undo would put back the amount too, which it did not when written.
  await expect(h.cancel(first)).rejects.toMatchObject({
    detail: { kind: "item_numbered_anew", deletions: [later] },
  });
  await h.cancel(later);
  await h.cancel(first);
  expect([await plain(), await cells(false)]).toEqual([items, row]);
});

describe("an item open all along", () => {
  const next: History = {
    fields: ["note"],
    writes: [
      { set: { note: "0" }, from: 0, to: "open" },
      { set: { note: "1" }, from: 40, to: "open" },
      { set: { note: "2" }, from: 30, to: "next_change" },
      { set: { note: "3" }, from: 10, to: 20 },
      { set: { note: "4" }, from: 11, to: "next_change", seen: 2 },
    ],
  };
  it.each([
    { words: ["w2", "w1"], order: [0] },
    { words: ["w1", "w2"], order: [0] },
    { words: ["w2", "w1"], order: [1, 0] },
    { words: ["w1", "w2"], order: [1, 0] },
    { words: ["w2", "w1"], order: [0, 1] },
  ])("its candidate ends where the state after has it: $words, cancelled $order", async (x) => {
    await holds({ ...next, ...x });
  });

  it.each<{ order: number[]; decided: Decided }>([
    { order: [1, 0], decided: { how: "take_candidate", which: 0 } },
    { order: [1, 0], decided: { how: "keep_effective", which: 0 } },
    { order: [1, 0], decided: { how: "take_previous", which: 0 } },
    { order: [0], decided: { how: "take_candidate", which: 0 } },
  ])("decided after, it gives what it shows: cancelled $order, $decided.how", async (x) => {
    await holds({ ...next, words: ["w2", "w1"], ...x });
  });

  it.each([{ order: [0] }, { order: [0, 1] }, { order: [1, 0] }])(
    "a candidate given back under another deletion, on a unit of two fields: cancelled $order",
    async ({ order }) => {
      const x: History = {
        fields: ["amount", "place"],
        together: ["amount", "place"],
        writes: [
          { set: { amount: "0", place: "0" }, from: 0, to: "open" },
          { set: { amount: "1" }, from: 26, to: "next_change", dates: true },
          { set: { place: "2" }, from: 5, to: 57 },
          { set: { amount: "3" }, from: 13, to: "next_change", seen: 1 },
        ],
      };
      await holds({ ...x, words: ["w3", "w1"], order });
    },
  );
});

describe("what an open item shows as in effect, read at its version", () => {
  it.each([{ order: [0] }, { order: [1] }, { order: [2] }, { order: [0, 1] }, { order: [2, 0] }])(
    "a value given back to a stretch another write covers: cancelled $order",
    async ({ order }) => {
      const x: History = {
        fields: ["amount", "place"],
        together: ["amount", "place"],
        required: ["amount"],
        writes: [
          { set: { amount: "0", place: "0" }, from: 0, to: "open" },
          {
            set: { amount: "1", place: "1" },
            from: 9,
            to: "next_change",
            apart: true,
            dates: true,
            overwrites: true,
          },
          {
            set: { amount: "2", place: "2" },
            from: 19,
            to: "next_change",
            apart: true,
            dates: true,
            overwrites: true,
          },
          { set: { amount: "3" }, from: 13, to: "next_change", overwrites: true },
          { does: "revoke", from: 40, to: 57, seen: 1 },
        ],
      };
      const words = ["place of w1", "dates of w2", "amount of w1"];
      await holds({ ...x, words, order });
    },
  );

  // Not a member of the item, and named by none of its entries: only what it shows says it changed.
  it("a write a deletion puts in effect over a candidate: shown at once, and not once cancelled", async () => {
    await make({
      fields: ["amount", "place", "note"],
      writes: [
        { set: { amount: "0", place: "0" }, from: 0, to: "open" },
        { set: { note: "1" }, from: 7, to: 18 },
        { set: { amount: "2", place: "2", note: "2" }, from: 10, to: "open", seen: 1 },
        { set: { amount: "3", place: "3" }, from: 51, to: "open", seen: 0 },
        { set: { amount: "4", place: "4" }, from: 5, to: "open", seen: 0 },
      ],
    });
    const conflict = async () => {
      for (const [id, x] of await h.items()) {
        if (x.state !== "open" || !openName(x).startsWith("conflict")) continue;
        const p = (await pending(h.s.store, h.ctx(), { id })) as Any;
        if (p.effective.spans?.[0]?.values?.amount === undefined) continue;
        return {
          item_ver: p.item_ver,
          amounts: p.effective.spans.map((y: Any) => [y.valid_from, y.values?.amount]),
        };
      }
      return undefined;
    };
    const before = await conflict();
    expect(before?.amounts).toEqual([
      [day(5), "0"],
      [day(51), "3"],
    ]);
    const deletion = await h.deleteAll(["w1"], "D");
    expect((await conflict())?.amounts).toEqual([
      [day(5), "0"],
      [day(10), "2"],
      [day(51), "3"],
    ]);
    await h.cancel(deletion.id);
    expect((await conflict())?.amounts).toEqual(before?.amounts);
    expect(await h.replaysTheSame()).toEqual([]);
  });

  /** The open item on `unit` as `pending` gives it. */
  const itemOn = async (unit: string): Promise<Any> => {
    for (const [id, x] of await h.items()) {
      if (x.state !== "open") continue;
      const p = (await pending(h.s.store, h.ctx(), { id })) as Any;
      if (p.target.unit.includes(unit)) return p;
    }
    throw new Error(`no open item on ${unit}`);
  };
  const decided = (p: Any, decision: string) =>
    resolve(
      h.s.store,
      h.ctx(),
      { id: p.id, item_ver: p.item_ver, decision } as never,
      { anchor: h.anchor } as never,
    );

  // What an item shows beside the row: here what taking a candidate or going back would change. An
  // item a deletion left behind is told by another on the row, confirmed and cancelled: that gives
  // every open item its contents of now, and changes nothing itself.
  it("leaves no item behind of which only the contents beside the row's values change", async () => {
    const set = (v: string) => ({ amount: v, place: v });
    await make({
      fields: ["amount", "place"],
      required: ["amount"],
      writes: [
        { set: set("0"), from: 10, to: "open" },
        { set: set("1"), from: 0, to: "open", overwrites: true },
        { set: set("2"), from: 0, to: 12, seen: 0 },
        { set: set("3"), from: 0, to: 12, dates: true, apart: true, seen: 0 },
      ],
    });
    const all = async () => {
      const out: Record<string, unknown> = {};
      for (const [id, x] of await h.items()) {
        if (x.state !== "open") continue;
        const { item_ver: _, ...shows } = (await pending(h.s.store, h.ctx(), { id })) as Any;
        out[id] = shows;
      }
      return out;
    };
    for (const words of ["w1", "amount of w3"]) {
      await h.deleteAll([words], `D of ${words}`);
      const left = await all();
      expect(Object.keys(left).length).toBeGreaterThan(0);
      await h.cancel((await h.deleteAll([FAR], `far after ${words}`)).id);
      expect(await all(), words).toEqual(left);
    }
  });

  // `take_previous` writes back what is at the merge base: decided on the older version, it would
  // leave the field empty and take the value in effect with it.
  it.each(["state", "event", "none"] as const)(
    "a value at the merge base deleted, on a table of kind %s: a new version, the old one refused",
    async (time) => {
      const set = (place: string) => ({ amount: "1", place });
      await make({
        time,
        fields: ["amount", "place"],
        required: ["amount"],
        writes: [
          { set: { amount: "1" }, from: 0, to: "open" },
          { set: set("1"), from: 0, to: "open", apart: true, dates: true },
          { set: { place: "2" }, from: 0, to: "open", dates: true, overwrites: true },
          { does: "revoke", from: 0, to: "open", seen: 1 },
        ],
      });
      const was = await itemOn("*");
      const d = await h.deleteAll(["place of w1"], "D");
      const now = await itemOn("*");
      expect(JSON.stringify(now.effective)).toBe(JSON.stringify(was.effective));
      expect(JSON.stringify(now.previous)).not.toBe(JSON.stringify(was.previous));
      expect(now.item_ver).not.toBe(was.item_ver);
      await h.carryOut(d.id);
      await expect(decided(was, "take_previous")).rejects.toMatchObject({
        code: "confirmation_mismatch",
      });
    },
  );

  // The row goes with its required value though no revoke is on it, and comes back with it.
  it.each(["event", "none"] as const)(
    "a row that a deletion takes away and its cancellation gives back, on a table of kind %s",
    async (time) => {
      await make({
        time,
        fields: ["amount", "place", "note"],
        required: ["amount"],
        writes: [
          { set: { amount: "0", place: "0" }, apart: true },
          { set: { note: "1" }, overwrites: true },
          { set: { note: "2" }, seen: 0 },
        ],
      });
      const was = await itemOn("note");
      expect(was.effective.exists).toBe(true);
      const d = await h.deleteAll(["w0"], "D");
      expect((await itemOn("note")).effective.exists).toBe(false);
      await h.cancel(d.id);
      expect((await itemOn("note")).effective).toEqual(was.effective);
      expect(await h.replaysTheSame()).toEqual([]);
    },
  );

  it("keeps its version while what it shows stays: a deletion on other days, and its cancellation", async () => {
    await make({
      fields: ["amount", "place"],
      writes: [
        { set: { amount: "0", place: "0" }, from: 0, to: "open" },
        { set: { amount: "1" }, from: 10, to: "open" },
        { set: { amount: "2" }, from: 20, to: "open", seen: 0 },
        { does: "revoke", from: 40, to: 57, seen: 0 },
      ],
    });
    const versions = async () => {
      const out: string[] = [];
      for (const [id, x] of await h.items())
        if (x.state === "open")
          out.push(((await pending(h.s.store, h.ctx(), { id })) as Any).item_ver);
      return out.sort();
    };
    const before = await versions();
    expect(before).toHaveLength(2);
    const deletion = await h.deleteAll([FAR], "D");
    expect(await versions()).toEqual(before);
    await h.cancel(deletion.id);
    expect(await versions()).toEqual(before);
  });

  // The day w1's words state is where w3 ends, by a block the deletion of w2 also lists.
  it("a stretch cut at a day a write kept states", async () => {
    await holds({
      fields: ["note", "amount", "place"],
      together: ["amount", "place"],
      required: ["amount"],
      writes: [
        { set: { note: "0", amount: "0", place: "0" }, from: 0, to: "open" },
        { set: { amount: "0" }, from: 27, to: 28, dates: true, seen: 0 },
        { set: { amount: "2", place: "2" }, from: 27, to: 28, by: "user", seen: 0 },
        {
          set: { amount: "3", place: "3" },
          from: 23,
          to: "next_change",
          apart: true,
          by: "user",
          seen: 2,
        },
        { does: "revoke", from: 57, to: 86, seen: 1 },
        { does: "revoke", seen: 2 },
      ],
      words: ["w1", "w2", "dates of w1"],
      order: [0, 2],
    });
  });
});

it("one write with candidates in several items: every item the deletion opened is closed", async () => {
  const x: History = {
    fields: ["note", "amount", "place"],
    writes: [
      { set: { note: "0" }, from: 10, to: 58 },
      { set: { amount: "1" }, from: 5, to: 56 },
      { set: { note: "2", amount: "2", place: "2" }, from: 4, to: 42, seen: 0 },
    ],
  };
  expect([...(await holds({ ...x, words: ["w1"], order: [0] })).reached]).toContain(
    "one write in several items",
  );
  // As one more than the state before: the items the deletion opened were there, one for each unit.
  expect((await make(x)).refused).toEqual([]);
  const before = Object.keys(await plain());
  expect(before.length).toBeGreaterThan(1);
  const { id } = await h.deleteAll(["w1"], "D");
  expect(Object.keys(await plain()).filter((n) => n.startsWith("awaiting")).length).toBe(
    before.length,
  );
  await h.cancel(id);
  expect(Object.keys(await plain())).toEqual(before);
});

it.each<{ time: "event" | "none" }>([{ time: "event" }, { time: "none" }])(
  "a candidate with the value of the write it saw, on a table of time $time",
  async ({ time }) => {
    const x: History = {
      time,
      fields: ["amount"],
      writes: [
        { set: { amount: "0" } },
        { set: { amount: "1" } },
        { set: { amount: "2" } },
        // Citing its words for the field: without, the value it saw said again is no write.
        { set: { amount: "1" }, seen: 1, apart: true },
      ],
    };
    await holds({ ...x, words: ["amount of w3"], order: [0] });
    await holds({ ...x, words: ["w2", "w1"], order: [0] });
  },
);

// Written, the candidate names the revoke too, though nothing of it comes from there: no value, and
// a table without days has no interval to cut (09-event-format «item.refreshed»).
it.each<{ time: "event" | "none" }>([{ time: "event" }, { time: "none" }])(
  "a candidate with the row's value, on a row revoked since, on a table of time $time",
  async ({ time }) => {
    const x: History = {
      time,
      fields: ["note"],
      writes: [
        { set: { note: "0" } },
        { does: "revoke", seen: 0 },
        { set: { note: "0" }, seen: 0, apart: true },
      ],
    };
    const given = { ...x, words: ["note of w2"], order: [0] };
    const r = await holds(given);
    expect([...r.reached]).toContain("a candidate naming less than when written");
    for (const how of ["take_candidate", "keep_effective", "take_previous"] as const)
      await holds({ ...given, decided: { how, which: 0 } });
  },
);

it("an undo of what another wrote, waiting for the user, is put back", async () => {
  const x: History = {
    time: "none",
    fields: ["amount"],
    userConfirms: true,
    writes: [
      { set: { amount: "0" } },
      { set: { amount: "1" }, by: "other", overwrites: true },
      { does: "undo", of: 1 },
    ],
  };
  const r = await holds({ ...x, words: ["w1"], order: [0] });
  expect([...r.reached]).toContain("item awaiting the user");
});

const TABLES = [
  { fields: ["note"] },
  { fields: ["amount", "place"], required: ["amount"] },
  { fields: ["amount", "place"], together: ["amount", "place"] },
  { fields: ["note", "amount", "place"], together: ["amount", "place"], required: ["amount"] },
  { fields: ["note", "amount", "place"] },
] as const;
const table = fc.constantFrom(...TABLES);
const time = fc.constantFrom("state", "state", "event", "none" as const);
const who = fc.constantFrom(undefined, undefined, "other", "user" as const);

/** Each field's value in write 0, over all the days. */
const insert = (fields: readonly string[]): Write => ({
  set: Object.fromEntries(fields.map((f) => [f, "0"])),
  from: 0,
  to: "open",
});

/** One write after the first, as drawn; `written` puts it into a history. */
const drawn = fc.record({
  fields: fc.nat(6),
  /** The write whose values it says again, if any. */
  again: fc.oneof({ weight: 3, arbitrary: fc.constant(null) }, { weight: 1, arbitrary: fc.nat(5) }),
  from: fc.nat(60),
  length: fc.integer({ min: 1, max: 50 }),
  to: fc.constantFrom("day", "next_change", "next_change", "open"),
  dates: fc.constantFrom(false, false, true),
  apart: fc.constantFrom(false, false, true),
  by: who,
});
type Drawn = typeof drawn extends fc.Arbitrary<infer T> ? T : never;
const days = (w: Drawn) => ({
  from: w.from,
  to: w.to === "day" ? w.from + w.length : (w.to as End),
});
/** Write `i` of `fields`, setting some of them. */
function sets(fields: readonly string[], w: Drawn, i: number, before: readonly Write[]): Write {
  const some = fields.filter((_, j) => ((w.fields + 1) >> j) & 1);
  const said = w.again === null ? undefined : before[w.again % before.length]?.set;
  return {
    set: Object.fromEntries(
      (some.length > 0 ? some : fields).map((f) => [f, said?.[f] ?? String(i)]),
    ),
    ...days(w),
    dates: w.dates,
    apart: w.apart,
    ...(w.by !== undefined ? { by: w.by } : {}),
  };
}

interface Sample {
  readonly history: History & { readonly decided?: Decided };
  readonly deletions: readonly number[];
  readonly cancel: readonly number[];
  /** What the first write was said with may be deleted too. */
  readonly first: boolean;
}
const plan = {
  deletions: fc.array(fc.nat(50), { minLength: 1, maxLength: 3 }),
  cancel: fc.array(fc.nat(50), { minLength: 1, maxLength: 3 }),
  first: fc.constantFrom(false, false, false, false, false, false, false, false, true),
  decided: fc.oneof(
    fc.constant(null),
    fc.record({
      how: fc.constantFrom<Decision>("take_candidate", "keep_effective", "take_previous", "reject"),
      which: fc.nat(3),
    }),
  ),
};
const sampleOf = (
  history: History,
  p: {
    readonly deletions: number[];
    readonly cancel: number[];
    readonly first: boolean;
    readonly decided: Decided | null;
  },
): Sample => ({
  history: { ...history, ...(p.decided !== null ? { decided: p.decided } : {}) },
  deletions: p.deletions,
  cancel: p.cancel,
  first: p.first,
});
/** The words deleted and the deletions cancelled, of what was said for the writes made. */
const chosen =
  ({ deletions, cancel, first }: Sample) =>
  (said: readonly string[]): Plan => {
    const pool = said.slice(first ? 0 : 1);
    const words = deletions.flatMap((d) =>
      pool.length === 0 ? [] : pool.splice(d % pool.length, 1),
    );
    const at = words.map((_, i) => i);
    return {
      words,
      order: cancel.flatMap((c) => (at.length === 0 ? [] : at.splice(c % at.length, 1))),
    };
  };

/** Any writes, revokes and undos, at any of the versions before. */
const anyHistory = fc
  .record({
    table,
    time,
    userConfirms: fc.constantFrom(false, false, true),
    writes: fc.array(
      fc.record({
        w: drawn,
        does: fc.constantFrom("set", "set", "set", "set", "set", "revoke", "undo" as const),
        behind: fc.constantFrom(0, 0, 1, 2, 3),
        overwrites: fc.boolean(),
        /** A revoke of the row; an undo with the later ones. */
        all: fc.boolean(),
        of: fc.nat(5),
      }),
      { minLength: 2, maxLength: 5 },
    ),
    ...plan,
  })
  .map(({ table, time, userConfirms, writes, ...p }) => {
    const made: Write[] = [insert(table.fields)];
    for (const { w, does, behind, overwrites, all, of } of writes) {
      const i = made.length;
      const by = w.by !== undefined ? { by: w.by } : {};
      const at = { seen: Math.max(0, i - 1 - behind), ...by };
      if (does === "undo")
        made.push({ does, of: i === 1 ? 0 : 1 + (of % (i - 1)), later: all, ...by });
      else if (does === "revoke") made.push({ does, ...(all ? {} : days(w)), ...at });
      else
        made.push({
          ...sets(table.fields, w, i, made),
          ...at,
          overwrites: behind === 0 && overwrites,
        });
    }
    return sampleOf({ ...table, time, userConfirms, writes: made }, p);
  });

/** Writes one after another, then some that saw only the first of them: several candidates in one item, one write's candidates in several. */
const severalBehind = fc
  .record({
    table,
    time,
    effective: fc.array(drawn, { minLength: 1, maxLength: 3 }),
    behind: fc.array(fc.record({ w: drawn, seen: fc.nat(2) }), { minLength: 1, maxLength: 3 }),
    /** All the others met is one write, deleted first and that cancelled first: items put back. */
    one: fc.boolean(),
    ...plan,
  })
  .map(({ table, time, effective, behind, one, ...p }) => {
    const made: Write[] = [insert(table.fields)];
    for (const w of one ? effective.slice(0, 1) : effective)
      made.push({
        ...sets(table.fields, w, made.length, made),
        overwrites: true,
        ...(one ? { to: "open", dates: false, apart: false } : {}),
      });
    for (const { w, seen } of behind)
      made.push({
        ...sets(table.fields, w, made.length, made),
        seen: one ? 0 : seen % effective.length,
      });
    const { deletions, cancel, first } = p;
    return sampleOf(
      { ...table, time, writes: made },
      one && !first ? { ...p, deletions: [0, ...deletions], cancel: [0, ...cancel.slice(1)] } : p,
    );
  });

/**
 * One write of every field, then some of every field that did not see it, on the same days: a
 * candidate of each in the item of each unit. The first is deleted, and that is cancelled first.
 * Where the row begins after these writes do (`later`), they take its beginning away: with the first
 * deleted they await confirmation, in a successor for each of the items.
 */
const inSeveralItems = fc
  .record({
    table: fc.constantFrom(TABLES[1], TABLES[3], TABLES[4]),
    /** `later`: on a table over time. */
    kind: fc.constantFrom("later", "later", "later", "state", "event", "none" as const),
    met: drawn,
    behind: fc.array(drawn, { minLength: 1, maxLength: 2 }),
    ...plan,
  })
  .map(({ table, kind, met, behind, ...p }) => {
    const later = kind === "later";
    const time = later ? "state" : kind;
    const every = { fields: 2 ** table.fields.length - 2 };
    const made: Write[] = [{ ...insert(table.fields), ...(later ? { from: 10 } : {}) }];
    const { from } = met;
    made.push({
      ...sets(table.fields, { ...met, ...every, again: null }, 1, made),
      ...{ from: from % 10, to: "open", dates: false, apart: false, overwrites: true },
    });
    for (const w of behind)
      made.push({
        ...sets(table.fields, { ...w, ...every }, made.length, made),
        ...(later ? { from: w.from % 10, to: 11 + w.length } : {}),
        seen: 0,
      });
    return {
      ...sampleOf({ ...table, time, writes: made }, p),
      deletions: [0, ...p.deletions],
      cancel: [0, ...p.cancel.slice(1)],
      first: false,
    };
  });

/** An undo or a revoke of what another wrote, which waits for the user. */
const awaitingTheUser = fc
  .record({
    table,
    time,
    others: fc.array(drawn, { minLength: 1, maxLength: 3 }),
    asked: fc.constantFrom("undo", "undo", "revoke" as const),
    all: fc.boolean(),
    of: fc.nat(2),
    w: drawn,
    ...plan,
  })
  .map(({ table, time, others, asked, all, of, w, ...p }) => {
    const made: Write[] = [insert(table.fields)];
    for (const o of others)
      made.push({
        ...sets(table.fields, o, made.length, made),
        by: o.by ?? "other",
        overwrites: true,
      });
    made.push(
      asked === "undo"
        ? { does: "undo", of: 1 + (of % others.length), later: all }
        : { does: "revoke", ...(all ? {} : days(w)) },
    );
    return sampleOf({ ...table, time, userConfirms: true, writes: made }, p);
  });

/**
 * A candidate that ends at the next change, where the writes that change next are what is deleted
 * and cancelled: its end moves with each, and an item open all along has it from another deletion
 * or an earlier cancellation. Random histories seldom meet all of that at once.
 */
const endsAtWhatIsDeleted = fc
  .record({
    table,
    /** The days the next changes start on, apart, each after the candidate's start. */
    next: fc.uniqueArray(fc.integer({ min: 21, max: 60 }), { minLength: 2, maxLength: 3 }),
    open: fc.boolean(),
    dates: fc.boolean(),
    from: fc.integer({ min: 5, max: 10 }),
    ...plan,
    deletions: fc.array(fc.nat(50), { minLength: 2, maxLength: 3 }),
  })
  .map(({ table, next, open, dates, from, ...p }) => {
    const f = table.fields[0];
    const writes: Write[] = [
      insert(table.fields),
      ...next.map(
        (day, i): Write => ({
          set: { [f]: `${i + 1}` },
          from: day,
          to: open && i === 0 ? "open" : "next_change",
          dates,
        }),
      ),
      // What the candidate has not seen, over its start.
      { set: { [f]: "8" }, from, to: 20 },
      { set: { [f]: "9" }, from: from + 1, to: "next_change", seen: next.length },
    ];
    // Of what the next changes were said with only.
    const words = dates ? 2 * next.length : next.length;
    return {
      ...sampleOf({ ...table, writes }, p),
      deletions: p.deletions.map((d, i) => d % Math.max(1, words - i)),
      first: false,
    };
  });

const sample = fc.oneof(
  { weight: 2, arbitrary: anyHistory },
  { weight: 3, arbitrary: severalBehind },
  { weight: 4, arbitrary: inSeveralItems },
  { weight: 2, arbitrary: awaitingTheUser },
  { weight: 2, arbitrary: endsAtWhatIsDeleted },
);

/** The least share of the samples compared that must reach each: against a generator that degrades. */
const AT_LEAST: Readonly<Record<string, number>> = {
  "table: state": 0.2,
  "table: event": 0.04,
  "table: none": 0.04,
  "one write in several items": 0.04,
  "one write in several items, a successor for each": 0.02,
  "item put back, a later deletion pending": 0.04,
  "a decision after": 0.1,
  "open all along, a candidate given again": 0.04,
};

it("the row and its open items are those of the history without the deletions cancelled", async () => {
  const counts = new Map<string, number>();
  const count = (what: string) => counts.set(what, (counts.get(what) ?? 0) + 1);
  let samples = 0;
  try {
    await fc.assert(
      fc.asyncProperty(sample, async (x) => {
        const r = await check(x.history, chosen(x));
        samples++;
        count(r.end);
        for (const why of new Set(r.refused)) count(`refused ${why}`);
        if (r.end === "compared") for (const what of r.reached) count(what);
      }),
      { numRuns: RUNS, ...(SEED !== undefined ? { seed: SEED } : {}) },
    );
  } finally {
    // One line for each count, as `Hits` writes them; the samples on the first only, not to have
    // them added up once for each.
    const out = process.env["PROP_COVERAGE"];
    if (out)
      for (const [i, [name, hits]] of [...counts].sort().entries())
        appendFileSync(
          out,
          `${JSON.stringify({ name, skipped: 0, samples: i === 0 ? samples : 0, hits })}\n`,
        );
  }
  const compared = counts.get("compared") ?? 0;
  expect(compared).toBeGreaterThan(RUNS / 4);
  const short = Object.entries(AT_LEAST)
    .map(([what, least]) => ({ what, share: (counts.get(what) ?? 0) / compared, least }))
    .filter(({ share, least }) => share < least);
  expect({ short, counts: Object.fromEntries([...counts].sort()) }).toMatchObject({ short: [] });
}, 1_200_000);
