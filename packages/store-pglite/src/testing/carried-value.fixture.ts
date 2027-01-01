// One row whose field `word` goes away from a value and back to it, each time by a write that
// carries the value over (09-event-format §5.7 `carried`), and the search for a deleted word in the
// log and in the reads. For delete-carried-value.test.ts and its property test. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion,
  cancelSlotDeletion,
  confirmDeletion,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  history,
  issueConnection,
  pending,
  policySet,
  previewDeletion,
  previewSlotDeletion,
  query,
  reconcileLog,
  resolve,
  schemaDraft,
  sources,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { valuesLeftBehind } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, expect } from "vitest";
import { openReusable, type ReusableStore } from "./reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
export type Any = any;
const T = 180_000;
export const TENANT = `tn_${"6".repeat(26)}`;
export const USER = `u_${"1".repeat(26)}`;
export const KINDS = ["none", "event", "state"] as const;
export type Kind = (typeof KINDS)[number];
const TIME = {
  none: { type: "none" },
  event: { type: "event", field: "on" },
  state: { type: "state", granularity: "date" },
};

let s: ReusableStore;
let scratch: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let second = 0;
let n = 0;
let anchors = 0;
export const now = () =>
  new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++second * 1000).toISOString();
export const ctx = (actor = USER) =>
  createOpsContext({
    tenant: TENANT,
    actor,
    trigger: null,
    task: "t",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
const rows = async (sql: string, p: unknown[] = []): Promise<Any[]> =>
  s.store.read(async (tx) => (await tx.query(sql, p as never)).rows as Any[]);

/** Opens the store for the file's tests and empties it before each. */
export function useStores(): void {
  beforeAll(async () => {
    s = await openReusable("saveslot-carried-");
    scratch = await openReusable("saveslot-carried-scratch-");
  }, T);
  afterAll(async () => {
    await s?.close();
    await scratch?.close();
  }, T);
  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), "saveslot-carried-anchor-"));
    await restart();
    return () => rmSync(dir, { recursive: true, force: true });
  }, T);
}

/** The anchor of the history. */
export const anchorNow = (): AnchorStore => anchor;

/** The store the history is in. */
export const store = () => s.store;

/** Empties the store: a new history, the clock `after` seconds on (one imported goes on from there). */
export async function restart(after = 0): Promise<void> {
  await s.reset();
  second = after;
  n = 0;
  anchor = openFileAnchorStore(join(dir, `anchor-${++anchors}.json`));
}

const table = (name: string, kind: Kind, granularity: "date" | "instant" = "date") => ({
  name,
  kind: "base",
  description: name,
  time: kind === "state" ? { ...TIME.state, granularity } : TIME[kind],
  fields: [
    { name: "title", type: "text", required: true, description: "a title" },
    ...(kind === "event"
      ? [{ name: "on", type: "date", required: true, description: "the day" }]
      : []),
    { name: "word", type: "text", description: "a word" },
  ],
});

/**
 * One row with the field `word`; every request has a source of its own. With `beside`, another table
 * of that kind too, `other`, holding nothing. `granularity`: a state table's, by days unless given.
 */
export async function row(kind: Kind, beside?: Kind, granularity?: "date" | "instant") {
  await createTenant(s.store, ctx());
  const agent = (await issueConnection(s.store, ctx(), { name: "agent", via: "token" })).id;
  await schemaDraft(s.store, ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        table("t", kind, granularity),
        ...(beside === undefined ? [] : [table("other", beside)]),
      ],
    },
  } as never);
  await policySet(s.store, ctx(), { slot: "home", undo_revoke_others: "user_confirms" });
  const span =
    kind === "state"
      ? { valid_from: `2026-01-04${granularity === "instant" ? "T00:00:00Z" : ""}` }
      : {};
  const said = () => [{ kind: "user_message", text: `said ${++n}.` }];
  const send = async (op: Any, actor = USER): Promise<Any> =>
    write(s.store, ctx(actor), { sv: 1, evidence: said(), ops: [{ table: "t", ...op }] } as never);
  const first = await send({
    intent: "insert",
    ...span,
    set: { title: "kept", ...(kind === "event" ? { on: "2026-01-04" } : {}) },
  });
  const on = first.ops[0].target;
  let ver: string = first.ops[0].ver;
  const step = async (op: Any, actor = USER): Promise<Any> => {
    const r = await send({ ...on, ver, ...op }, actor);
    ver = r.ops[0].ver ?? ver;
    return r;
  };
  const settle = async (r: Any, decision: string, more: Any = {}) => {
    const item = r.pending?.[0];
    expect(item?.id, "an item to decide").toBeDefined();
    const by = { id: item.id, item_ver: item.item_ver, decision, evidence: said(), ...more };
    await resolve(s.store, ctx(), by as never);
    ver = (await read()).ver;
  };
  const read = async (): Promise<Any> =>
    ((await query(s.store, ctx(), { table: "t", ...on } as never)) as Any).rows[0];
  const words = new Map<number, string[]>();
  const set = (word: string, more: Any = {}) => {
    words.set(n + 1, [word]);
    return step({ intent: "correct", ...span, set: { word }, acknowledge: ["overwrite"], ...more });
  };
  return { words, agent, on, span, step, settle, read, set, ver: () => ver };
}
export type Row = Awaited<ReturnType<typeof row>>;

/** Ways the row comes to "quince", first; the source its value is from, by number. */
export const FIRST = {
  written: async (r: Row) => {
    await r.set("quince");
    return n;
  },
  "a candidate adopted": async (r: Row) => {
    const seen = r.ver();
    await r.set("beforex");
    const c = await r.set("quince", { ver: seen, acknowledge: [] });
    const from = n;
    await r.settle(c, "take_candidate", { candidate: 0 });
    return from;
  },
};
/** Ways it goes to another value and back, each writing an item that carries it. */
export const BACK = {
  undo: async (r: Row) => {
    const x = await r.set(`other${n}x`);
    await r.step({ revert: { undo: x.seq } });
  },
  "undo confirmed": async (r: Row) => {
    const x = await r.set(`other${n}x`);
    await r.settle(await r.step({ revert: { undo: x.seq } }, r.agent), "confirm");
  },
  "take previous": async (r: Row) => {
    const seen = r.ver();
    await r.set(`other${n}x`);
    await r.settle(await r.set(`late${n}x`, { ver: seen, acknowledge: [] }), "take_previous");
  },
  "revoke undone": async (r: Row) => {
    const x = await r.step({ intent: "revoke", ...r.span });
    await r.step({ revert: { undo: x.seq } });
  },
};

/** An item left open on the row with its field away and back: what is in effect stays so. */
export const OPEN = {
  "a conflict": async (r: Row) => {
    const seen = r.ver();
    await BACK.undo(r);
    await r.set(`stale${n}x`, { ver: seen, acknowledge: [] });
  },
  "an undo awaiting": async (r: Row) => {
    const x = await r.set(`other${n}x`);
    const back = await r.step({ revert: { undo: x.seq } });
    await r.step({ revert: { undo: back.seq } }, r.agent);
  },
};

/** The blocks of the log holding `text`. */
export const holding = (text: string) =>
  rows(
    `SELECT e.type || ' ' || c.path AS at FROM log_content c JOIN log_events e ON e.seq = c.seq
     WHERE c.body LIKE $1 ORDER BY c.seq, c.path`,
    [`%${text}%`],
  );
/** The reads that give `text`. */
export async function readsGiving(on: Any, text: string): Promise<string[]> {
  const out: string[] = [];
  const ask = async (name: string, p: Promise<unknown>) => {
    if (JSON.stringify(await p).includes(text)) out.push(name);
  };
  await ask("query", query(s.store, ctx(), { table: "t", ...on } as never));
  const past = (p: Any) => history(s.store, ctx(), { table: "t", ...on, ...p } as never);
  await ask("timeline", past({ mode: "timeline" }));
  await ask("changes", past({ mode: "changes", since: 0 }));
  for (const x of await rows("SELECT seq FROM log_events WHERE type = 'write.head' ORDER BY seq"))
    await ask(`as_of ${x.seq}`, past({ mode: "as_of", as_of: Number(x.seq) }));
  await ask("pending", pending(s.store, ctx(), {} as never));
  await ask("sources", sources(s.store, ctx(), { mode: "search", q: text }));
  return out;
}
/** Moves the clock on. */
export const wait = (seconds: number): void => {
  second += seconds;
};
/** Confirms the deletion of the sources of the requests `said`; its ID. */
export const remove = async (...said: number[]): Promise<string> => {
  const found: string[] = [];
  for (const i of said) {
    const [x] = await rows(
      `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%said ${i}.%`],
    );
    found.push(x.id);
  }
  const { binding } = await previewDeletion(s.store, { sources: found } as never);
  const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
    binding,
    handle: `dc_${++second}`,
  } as never);
  return d.deletion.id;
};
export const replaysTheSame = async () => {
  await scratch.reset();
  expect((await reconcileLog({ live: s.store, scratch: scratch.store })).mismatches).toEqual([]);
};
/** The words the request `said` gave the field, if any. */
export const wordsOf = (r: Row, said: number): string[] => r.words.get(said) ?? [];
export const cancel = async (id: string): Promise<void> => {
  await cancelDeletion(s.store, anchor, ctx(), {
    id,
    request: { content: JSON.stringify({ id, decision: "cancel" }) },
  } as never);
};
/**
 * Carries the deletion out, once its grace period is over, and checks nothing: what the makers of
 * samples use, which run on the code of an earlier release, without `valuesLeftBehind`.
 */
export const carryOutUnchecked = async (id: string): Promise<void> => {
  second += 2 * 86_400;
  await carryOutNow(id);
};
/** Carries the deletion out as the clock stands. */
export const carryOutNow = async (id: string): Promise<void> => {
  await executeDeletion(s.store, anchor, { tenant: TENANT, id, now: now() } as never);
};
/**
 * Carries the deletion out, once its grace period is over. It leaves no copy behind (04 §8.4), unless
 * an earlier release confirmed it (`earlier`): what it listed then is all it clears.
 */
export const carryOut = async (id: string, by?: "earlier"): Promise<void> => {
  await carryOutUnchecked(id);
  const { left, untold } = await s.store.read((tx) => valuesLeftBehind(tx));
  expect(untold).toEqual([]);
  if (by === undefined) expect(left).toEqual([]);
  else expect(left.length).toBeGreaterThan(0);
};
/** Confirms the deletion of the whole slot; its ID. */
export const removeSlot = async (): Promise<string> => {
  const [x] = await rows("SELECT id FROM slots");
  const { binding } = await previewSlotDeletion(s.store, ctx(), { slot_id: x.id } as never);
  const d: Any = await confirmSlotDeletion(s.store, anchor, ctx(), {
    binding,
    handle: `dc_${++second}`,
  } as never);
  return d.deletion.id;
};
export const cancelSlot = async (deletion: string): Promise<void> => {
  await cancelSlotDeletion(s.store, anchor, ctx(), { deletion } as never);
};
/** The one deletion pending. */
export const pendingDeletion = async (): Promise<string> => {
  const found = await rows("SELECT id FROM deletions WHERE state = 'pending'");
  expect(found).toHaveLength(1);
  return found[0].id;
};
/** How many requests with a source of their own were made. */
export const requests = (): number => n;
