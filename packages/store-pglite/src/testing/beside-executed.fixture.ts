// Plays a history on one row, confirms two or more deletions of it, and ends it in a given order of
// carrying out and cancelling: what the row and its items are then, to compare one order with another
// (03-deletion «Cancelling a deletion and the grace period»). Fictional content.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  pending,
  previewDeletion,
  query,
  type ReadTx,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { openReusable, type ReusableStore } from "./reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const text = (name: string, more: Any = {}) => ({ name, type: "text", description: name, ...more });
const TABLES: Any[] = [
  {
    name: "plan",
    kind: "base",
    description: "a value over time",
    time: { type: "state", granularity: "date" },
    fields: [text("amount", { required: true }), text("note")],
  },
  {
    name: "line",
    kind: "base",
    description: "a value",
    time: { type: "none" },
    fields: [text("amount", { required: true }), text("note")],
  },
  {
    name: "meal",
    kind: "base",
    description: "a value on a day",
    time: { type: "event", field: "on" },
    fields: [
      text("amount", { required: true }),
      text("note"),
      { name: "on", type: "date", required: true, description: "the day" },
    ],
  },
];

/** One step of a history. Words (`w`, `as`) name what was said, and the value it gives. */
export type Step =
  | {
      readonly w: string;
      /** The pieces of evidence, by their words; `[w]` left out. */
      readonly ev?: readonly string[];
      readonly by?: Readonly<Record<string, readonly number[]>>;
      readonly set?: Readonly<Record<string, string | null>>;
      readonly intent?: "correct" | "revoke";
      readonly from?: string;
      readonly to?: string;
      /** The write whose version it had read; the last left out. */
      readonly seen?: string;
      readonly ack?: true;
    }
  | { readonly undo: string; readonly as: string; readonly later?: true }
  | {
      readonly decide: "keep_effective" | "take_candidate" | "take_previous";
      readonly candidate?: number;
      readonly as: string;
    }
  /** A schema change that no longer requires `amount`. */
  | { readonly change: "loosen" };

export interface Case {
  readonly table?: "plan" | "line" | "meal";
  readonly steps: readonly Step[];
  /** The words each deletion deletes, in the order they are confirmed. */
  readonly deletions: Readonly<Record<string, readonly string[]>>;
  /**
   * A history made at random: a step that is refused is left out, and the words a deletion names
   * that were not said; `void` where a deletion has none left, or is refused itself.
   */
  readonly random?: true;
}
/** `"x A"` carries A out, `"c B"` cancels B; with `|` between them, at once, started in that order. */
export type End = `x ${string}` | `c ${string}`;

export interface Ended {
  /** A random history that came to nothing (`Case.random`). */
  readonly void?: true;
  /** The row, the version table's stretches not replaced, and the items, operations after the confirmations named alike. */
  readonly state: unknown;
  /** The blocks carrying each deletion out cleared, each as `"<word> <type> <path>"`: whose operation. */
  readonly cleared: Readonly<Record<string, readonly string[]>>;
  /** The refusal of an end that was refused, by the end. */
  readonly refused: Readonly<Record<string, Any>>;
  /** Until when each deletion can be cancelled, as its item says: before the ends, and after them. */
  readonly told: readonly Readonly<Record<string, Any>>[];
  /** Where words a deletion carried out deleted are still found. */
  readonly left: readonly string[];
  /** The values in effect, by the words that gave them. */
  readonly effective: readonly string[];
}

/** A random history's step that is refused is left out; anything else thrown is a defect. */
const ofRandom = (e: unknown): undefined => {
  const x = e as Any;
  if (x.message === NO_CONFLICT || (x.code !== undefined && x.detail?.reason !== "inconsistent"))
    return undefined;
  throw e;
};
const NO_CONFLICT = "no conflict to decide on";
const VOID: Ended = {
  void: true,
  state: undefined,
  cleared: {},
  refused: {},
  told: [],
  left: [],
  effective: [],
};
const LIMIT = ["cancellable_until", "cancellable_until_by", "uncancellable"];

export async function besideExecuted() {
  const live: ReusableStore = await openReusable("beside-live-");
  const scratch: ReusableStore = await openReusable("beside-scratch-");
  const rows = async (q: string, p: unknown[] = []): Promise<Any[]> =>
    (await live.store.read((tx: ReadTx) => tx.query(q, p as never))).rows as Any[];
  const dir = mkdtempSync(join(tmpdir(), "beside-"));
  let plays = 0;
  let tick = 0;
  const now = () =>
    new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++tick * 60_000).toISOString();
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
    } as never);
  const said = (word: string) => `it was said: ${word} end`;
  const givenBy = (word: string) => `value-${word}-end`;
  const sourceOf = async (word: string): Promise<string> =>
    (
      await rows(
        `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
           WHERE c.path = 'text' AND c.body LIKE $1`,
        [`%${said(word)}%`],
      )
    )[0]?.id;

  /** The history and the confirmations of `c`, then `ends`. */
  async function play(c: Case, ends: readonly End[]): Promise<Ended> {
    await live.reset();
    tick = 0;
    const anchor = openFileAnchorStore(join(dir, `a-${++plays}.json`));
    await createTenant(live.store, ctx());
    const document = { slot: "home", base_version: null, timezone: "UTC", tables: TABLES };
    await schemaDraft(live.store, ctx(), { document } as never);
    const table = c.table ?? "plan";
    let sv = 1;
    let id = "";
    let last = "";
    const vers: Record<string, string> = {};
    const ops: Record<string, number> = {};
    const who = () => (table === "plan" ? { entity: id } : { row: id });
    const request = (ev: readonly string[], op: Any) =>
      write(live.store as never, ctx(), {
        sv,
        evidence: ev.map((x) => ({ kind: "user_message", text: said(x) })),
        ops: [{ table, ...op }],
      } as never) as Promise<Any>;
    const step = async (z: Step) => {
      if ("w" in z) {
        const values = Object.entries(z.set ?? { amount: z.w });
        const set = Object.fromEntries([
          ...values.map(([k, v]) => [k, v === null ? v : givenBy(v)]),
          ...(table === "meal" && id === "" ? [["on", "2026-11-01"]] : []),
        ]);
        const r = await request(z.ev ?? [z.w], {
          intent: z.intent ?? (id === "" ? "insert" : "update"),
          ...(id === "" ? {} : { ...who(), ver: z.seen === undefined ? last : vers[z.seen] }),
          ...(z.from === undefined ? {} : { valid_from: z.from }),
          ...(z.to === undefined ? {} : { valid_to: z.to }),
          ...(z.intent === "revoke" ? {} : { set }),
          ...(z.by === undefined ? {} : { evidence_by_field: z.by }),
          ...(z.ack === undefined ? {} : { acknowledge: ["overwrite"] }),
        });
        id = id === "" ? (r.ops[0].target.row ?? r.ops[0].target.entity) : id;
        last = r.ops[0].ver ?? last;
        vers[z.w] = last;
        ops[z.w] = r.seq;
      } else if ("undo" in z) {
        const r = await request([z.as], {
          ...who(),
          ver: last,
          revert: { undo: ops[z.undo], ...(z.later ? { include_later: true } : {}) },
        });
        last = r.ops[0].ver ?? last;
        vers[z.as] = last;
        ops[z.as] = r.seq;
      } else if ("decide" in z) {
        const [item] = await rows(
          `SELECT id, version_op::text AS v FROM pending_items
             WHERE state = 'open' AND type = 'conflict' AND target_row = $1`,
          [id],
        );
        if (item === undefined) throw new Error(NO_CONFLICT);
        await resolve(
          live.store as never,
          ctx(),
          {
            id: item.id,
            decision: z.decide,
            item_ver: `iv_${item.id.slice(3)}.${item.v}.0`,
            ...(z.decide === "take_candidate" ? { candidate: z.candidate ?? 0 } : {}),
            evidence: [{ kind: "user_message", text: said(z.as) }],
          } as never,
          { anchor } as never,
        );
        ops[z.as] = Number((await rows("SELECT max(COALESCE(op, seq)) AS m FROM log_events"))[0].m);
        const q: Any = await query(live.store as never, ctx(), { table, ...who() } as never);
        last = q.rows[0]?.ver ?? last;
      } else {
        const tables = JSON.parse(JSON.stringify(TABLES)) as Any[];
        for (const t of tables) if (t.name === table) t.fields[0].required = false;
        const d: Any = await schemaDraft(live.store, ctx(), {
          document: { ...document, base_version: sv, tables },
        } as never);
        if (d.outcome === "pending")
          await resolve(
            live.store as never,
            ctx(),
            { id: d.item.id, decision: "confirm", item_ver: d.item.item_ver } as never,
            { anchor } as never,
          );
        sv++;
      }
    };
    for (const z of c.steps) {
      if (c.random) await step(z).catch(ofRandom);
      else await step(z);
    }
    const byOp = new Map(Object.entries(ops).map(([word, op]) => [op, word]));
    const ids: Record<string, string> = {};
    for (const [name, words] of Object.entries(c.deletions)) {
      const found = await Promise.all(words.map(sourceOf));
      const sources = c.random ? found.filter((x) => x !== undefined) : found;
      if (sources.length === 0) return VOID;
      const confirmed = async () => {
        const { binding } = (await previewDeletion(live.store, { sources } as never)) as Any;
        return (await confirmDeletion(live.store, anchor, ctx(), {
          binding,
          handle: `dc_${name}`,
        } as never)) as Any;
      };
      const d = c.random ? await confirmed().catch(ofRandom) : await confirmed();
      if (d === undefined) return VOID;
      ids[name] = d.deletion.id;
    }
    const prefix = Number((await rows("SELECT max(seq) AS m FROM log_events"))[0].m);
    const told = async () => {
      const out: Record<string, Any> = {};
      for (const [name, x] of Object.entries(ids)) {
        const d: Any = await pending(live.store as never, ctx(), { id: x } as never);
        const due = new Map<string, string>();
        for (const [n, y] of Object.entries(ids)) due.set(y, n);
        const limit = Object.fromEntries(
          Object.entries(d).filter(([k]) => LIMIT.includes(k)),
        ) as Any;
        out[name] = {
          state: d.status,
          ...(limit.cancellable_until_by === undefined
            ? {}
            : { until: due.get(limit.cancellable_until_by) }),
          ...(limit.uncancellable === undefined
            ? {}
            : {
                not: `${limit.uncancellable.reason} ${due.get(limit.uncancellable.deletion) ?? ""}`.trim(),
              }),
        };
      }
      return out;
    };
    const before = await told();
    const refused: Record<string, Any> = {};
    const cleared: Record<string, string[]> = {};
    const run = async (end: string) => {
      const [what, name] = end.split(" ") as [string, string];
      const tail = async () => Number((await rows("SELECT max(seq) AS m FROM log_events"))[0].m);
      const was = await tail();
      try {
        if (what === "c")
          await resolve(
            live.store as never,
            ctx(),
            { id: ids[name], decision: "cancel" } as never,
            { anchor } as never,
          );
        else {
          await executeDeletion(live.store, anchor, {
            tenant: TENANT,
            id: ids[name],
            now: now(),
          } as never);
          cleared[name] = (
            await rows(
              `SELECT COALESCE(e.op, e.seq)::int AS op, e.type, c.path FROM log_content c JOIN log_events e ON e.seq = c.seq
                 WHERE c.removed_by = (SELECT max(seq) FROM log_events WHERE type = 'deletion.executed')
                 ORDER BY c.seq, c.path`,
            )
          ).map((x) => `${byOp.get(x.op) ?? "-"} ${x.type} ${x.path}`);
        }
      } catch (e) {
        const x = e as Any;
        refused[end] = {
          code: x.code,
          kind: x.detail?.kind,
          appended: (await tail()) - was,
        };
      }
    };
    for (const end of ends) await Promise.all(end.split("|").map(run));
    await scratch.reset();
    const r = await reconcileLog({ live: live.store, scratch: scratch.store } as never);
    if (r.mismatches.length > 0)
      throw new Error(`replayed otherwise: ${JSON.stringify(r.mismatches).slice(0, 800)}`);
    const tables = (
      await rows("SELECT tablename AS t FROM pg_tables WHERE schemaname = current_schema()")
    ).map((x) => x.t as string);
    const all: [string, string][] = [];
    for (const t of tables)
      for (const x of await rows(`SELECT to_jsonb(v)::text AS j FROM "${t}" v`)) all.push([t, x.j]);
    await live.store.read((tx: ReadTx) =>
      writeExport(
        tx,
        { exportedAt: now() } as never,
        (async (line: string) => {
          all.push(["export", line]);
        }) as never,
      ),
    );
    const gone = ends
      .flatMap((x) => x.split("|"))
      .filter((x) => x.startsWith("x "))
      .flatMap((x) => c.deletions[x.slice(2)] ?? []);
    const left = gone.flatMap((word) =>
      all
        .filter(([, j]) => j.includes(said(word)) || j.includes(givenBy(word)))
        .map(([t]) => `${word} in ${t}`),
    );
    const named = (x: string) =>
      x
        .replaceAll(id, "ROW")
        .replace(/("(?:event|src_event|by_event|op|seen)"\s*:\s*)(\d+)/g, (_, k, n) =>
          Number(n) > prefix ? `${k}"later"` : `${k}${n}`,
        );
    const current: string[] = [];
    for (const [t, j] of all.filter(([x]) => /^t_/.test(x))) {
      const row = JSON.parse(j);
      if (row.row_id !== id && row.entity_id !== id) continue;
      if (/__ver$/.test(t) && row.rec_to !== null) continue;
      for (const k of ["rec_from", "rec_to", "op", "intent", "last_ver"]) delete row[k];
      current.push(named(`${t} ${JSON.stringify(Object.fromEntries(Object.entries(row).sort()))}`));
    }
    const items: string[] = [];
    for (const x of await rows(
      `SELECT p.* FROM pending_items p
         WHERE p.type <> 'deletion' AND p.target_row = $1
         ORDER BY (SELECT min(c.seq) FROM log_content c
           WHERE c.path = 'target' AND c.body LIKE '%' || p.id || '%')`,
      [id],
    )) {
      const entries = await rows(
        `SELECT e.content_path AS p, c.body FROM pending_entries e
           LEFT JOIN log_content c ON c.seq = e.content_seq AND c.path = e.content_path
           WHERE e.item_id = $1 ORDER BY 1`,
        [x.id],
      );
      items.push(
        named(
          `${x.type} ${x.state} ${x.decision ?? ""} ${entries.map((e) => `${e.p}=${e.body}`).join(" ; ")}`,
        ),
      );
    }
    return {
      state: { current: current.sort(), items },
      cleared,
      refused,
      told: [before, await told()],
      left,
      effective: [
        ...new Set(
          current.flatMap((x) => [...x.matchAll(/value-(\w+)-end/g)].map((m) => m[1] as string)),
        ),
      ].sort(),
    };
  }
  return {
    play,
    close: async () => {
      await live.close();
      await scratch.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
