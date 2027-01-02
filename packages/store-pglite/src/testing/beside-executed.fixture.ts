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

interface Marks {
  /** What is recorded of each declaration, by the declaration. */
  readonly premises: Readonly<Record<string, string>>;
  /** The rows a read gives as `possibly_affected`. */
  readonly affected: readonly string[];
}
/**
 * The marks that `after`, a deletion cancelled once another was carried out on the row, has not as
 * `first`, cancelled before that, and may not: a mark may be there for nothing (03-deletion «After
 * deletion»), one that is needed is never missing, and a declaration marked both times may give
 * another reason. One marked only after is so for the cancellation: `deleted`.
 */
export function marksMissing(first: Marks, after: Marks): string[] {
  return [
    ...Object.entries(first.premises)
      .filter(([which, was]) => {
        const is = after.premises[which];
        if (is === was) return false;
        const x = JSON.parse(is ?? "{}");
        const marked = JSON.parse(was).state === "changed";
        return x.state !== "changed" || (!marked && x.reason !== "deleted");
      })
      .map(([which, was]) => `${which}: ${was}, then ${after.premises[which]}`),
    ...first.affected.filter((x) => !after.affected.includes(x)),
  ];
}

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
  {
    name: "deal",
    kind: "base",
    description: "a value over time, named",
    time: { type: "state", granularity: "date" },
    fields: [text("amount", { required: true }), text("note"), text("name", { required: true })],
    entity_key: ["name"],
  },
  {
    name: "pair",
    kind: "base",
    description: "two values",
    time: { type: "none" },
    fields: [text("amount", { required: true }), text("note"), text("owner", { required: true })],
  },
  {
    name: "trip",
    kind: "base",
    description: "what refers to a row",
    time: { type: "none" },
    fields: [
      text("what"),
      ...["plan", "deal"].map((x) => ({
        name: `${x}_of`,
        type: "ref",
        description: "the one it is of",
        ref: { table: x, target: "entity" },
      })),
      ...["line", "meal"].map((x) => ({
        name: `${x}_of`,
        type: "ref",
        description: "the one it is of",
        ref: { table: x, target: "row" },
      })),
    ],
  },
  {
    name: "memo",
    kind: "base",
    description: "what rests on a row",
    time: { type: "none" },
    fields: [text("what")],
  },
  ...["line", "meal"].map((x) => ({
    name: `${x}_counts`,
    kind: "derived",
    description: "how many of each",
    rule: {
      sql: `SELECT amount, count(*) AS n FROM ${x} GROUP BY amount`,
      time_dependency: "none",
    },
    fields: [
      { name: "amount", description: "the value" },
      { name: "n", description: "how many" },
    ],
  })),
];

/** One step of a history. Words (`w`, `as`) name what was said, and the value it gives. */
export type Step =
  /** The row read, by the task that writes unless told otherwise. */
  | { readonly read: true }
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
      /** By another task, which read none of the row's items. */
      readonly task?: string;
    }
  | { readonly undo: string; readonly as: string; readonly later?: true }
  | {
      readonly decide: "keep_effective" | "take_candidate" | "take_previous";
      readonly candidate?: number;
      readonly as: string;
    }
  /** A decision on the write awaiting confirmation. */
  | { readonly settle: "confirm" | "reject"; readonly as: string }
  /** A row of `trip` that refers to the row, or one of `memo` with the row as its premise. */
  | { readonly other: "refers" | "rests"; readonly as: string }
  /** A schema change: `amount` no longer required, or a required field with a constant for the rows there are. */
  | { readonly change: "loosen" | "fill" };

export interface Case {
  readonly table?: "plan" | "line" | "meal" | "deal" | "pair";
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
  /**
   * The rows of every table, the version tables' stretches not replaced, the items, the
   * rows' origins and keys, and what a read of the row gives: operations after the confirmations
   * named alike.
   */
  readonly state: unknown;
  /** What the operations left marked, apart: see `marksMissing`. */
  readonly marks: Marks;
  /** How many marks are stored of reads a change affected, shown by a read of the row or not. */
  readonly reads: number;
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
const NO_CONFLICT = "no item to decide on";
const VOID: Ended = {
  void: true,
  state: undefined,
  marks: { premises: {}, affected: [] },
  reads: 0,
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
  const ctx = (task = "w") =>
    createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task,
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
    const isState = table === "plan" || table === "deal";
    const who = () => (isState ? { entity: id } : { row: id });
    const request = (ev: readonly string[], op: Any, task?: string) =>
      write(live.store as never, ctx(task), {
        sv,
        evidence: ev.map((x) => ({ kind: "user_message", text: said(x) })),
        ops: [{ table, ...op }],
      } as never) as Promise<Any>;
    /** The open item of the row of this type decided on, by the words `as`. */
    const decide = async (type: string, decision: string, as: string, more: Any = {}) => {
      const [item] = await rows(
        `SELECT id, version_op::text AS v FROM pending_items
           WHERE state = 'open' AND type = $2 AND target_row = $1`,
        [id, type],
      );
      if (item === undefined) throw new Error(NO_CONFLICT);
      await resolve(
        live.store as never,
        ctx(),
        {
          id: item.id,
          decision,
          item_ver: `iv_${item.id.slice(3)}.${item.v}.0`,
          ...more,
          evidence: [{ kind: "user_message", text: said(as) }],
        } as never,
        { anchor } as never,
      );
      ops[as] = Number((await rows("SELECT max(COALESCE(op, seq)) AS m FROM log_events"))[0].m);
      const q: Any = await query(live.store as never, ctx(), { table, ...who() } as never);
      last = q.rows[0]?.ver ?? last;
      vers[as] = last;
    };
    const step = async (z: Step) => {
      if ("read" in z) {
        await query(live.store as never, ctx(), { table, ...who() } as never);
      } else if ("w" in z) {
        const values = Object.entries(z.set ?? { amount: z.w });
        const set = Object.fromEntries([
          ...values.map(([k, v]) => [k, v === null ? v : givenBy(v)]),
          ...(table === "meal" && id === "" ? [["on", "2026-11-01"]] : []),
          ...(table === "deal" && id === "" ? [["name", givenBy(z.w)]] : []),
        ]);
        const op = {
          intent: z.intent ?? (id === "" ? "insert" : "update"),
          ...(id === "" ? {} : { ...who(), ver: z.seen === undefined ? last : vers[z.seen] }),
          ...(z.from === undefined ? {} : { valid_from: z.from }),
          ...(z.to === undefined ? {} : { valid_to: z.to }),
          ...(z.intent === "revoke" ? {} : { set }),
          ...(z.by === undefined ? {} : { evidence_by_field: z.by }),
          ...(z.ack === undefined ? {} : { acknowledge: ["overwrite"] }),
        };
        const r = await request(z.ev ?? [z.w], op, z.task);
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
        await decide(
          "conflict",
          z.decide,
          z.as,
          z.decide === "take_candidate" ? { candidate: z.candidate ?? 0 } : {},
        );
      } else if ("settle" in z) await decide("awaiting_confirmation", z.settle, z.as);
      else if ("other" in z) {
        const what = { what: givenBy(z.as) };
        const r = await request([z.as], {
          intent: "insert",
          ...(z.other === "refers"
            ? { table: "trip", set: { ...what, [`${table}_of`]: id } }
            : { table: "memo", set: what, premises: [{ table, ...who(), ver: last }] }),
        });
        ops[z.as] = r.seq;
      } else {
        const tables = JSON.parse(JSON.stringify(TABLES)) as Any[];
        for (const t of tables)
          if (t.name === table) {
            if (z.change === "loosen") t.fields[0].required = false;
            else t.fields.push(text("unit", { required: true, backfill: { const: "none" } }));
          }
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
    // A value another write gave too, in words of its own, rightly stays.
    const again = new Set(
      c.steps.flatMap((z) =>
        "w" in z ? Object.values(z.set ?? {}).filter((v) => v !== null && v !== z.w) : [],
      ),
    );
    const left = gone.flatMap((word) =>
      all
        .filter(
          ([, j]) => j.includes(said(word)) || (!again.has(word) && j.includes(givenBy(word))),
        )
        .map(([t]) => `${word} in ${t}`),
    );
    const named = (x: string) =>
      x
        .replaceAll(id, "ROW")
        .replace(/\b[a-z]{1,3}_[0-9A-Z]{16,26}\b/g, "ID")
        .replace(
          /("(?:event|src_event|by_event|op|seen|since|origin_seq)"\s*:\s*)(\d+)/g,
          (_, k, n) => (Number(n) > prefix ? `${k}"later"` : `${k}${n}`),
        );
    const current: string[] = [];
    for (const [t, j] of all.filter(([x]) => /^t_/.test(x))) {
      const row = JSON.parse(j);
      if (/__ver$/.test(t) && row.rec_to !== null) continue;
      for (const k of ["rec_from", "rec_to", "op", "intent", "last_ver"]) delete row[k];
      current.push(named(`${t} ${JSON.stringify(Object.fromEntries(Object.entries(row).sort()))}`));
    }
    const items: string[] = [];
    for (const x of await rows(
      `SELECT p.* FROM pending_items p
         WHERE p.type <> 'deletion'
         ORDER BY (SELECT min(c.seq) FROM log_content c
           WHERE c.path = 'target' AND c.body LIKE '%' || p.id || '%')`,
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
    const stored = all
      .filter(([t]) => ["row_origins", "external_keys"].includes(t))
      .map(([t, j]) => named(`${t} ${j}`));
    const premises: Record<string, string> = {};
    for (const [, j] of all.filter(([t]) => t === "premise_decls")) {
      const { state, reason, since, ...which } = JSON.parse(named(j));
      premises[JSON.stringify(which)] = JSON.stringify({ state, reason, since });
    }
    const affected: string[] = [];
    const answer = await query(live.store as never, ctx(), { table, ...who() } as never).then(
      (q: Any) =>
        q.rows.map(({ ver: _, marks, ...x }: Any) => {
          const { possibly_affected, disputed, ...others } = marks ?? {};
          if (possibly_affected !== undefined) affected.push(named(JSON.stringify(x)));
          // In the order of the items' ids, which are random.
          const sorted = disputed?.map((y: Any) => JSON.stringify(y.fields)).sort();
          return named(JSON.stringify({ ...x, marks: { ...others, disputed: sorted } }));
        }),
      (e: Any) => e.code ?? Promise.reject(e),
    );
    return {
      state: { current: current.sort(), items, stored: stored.sort(), answer },
      marks: { premises, affected },
      reads: all.filter(([t]) => t === "affected_marks").length,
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
