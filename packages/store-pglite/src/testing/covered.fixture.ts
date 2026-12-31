// One entity of a state table by days with the field `amount`, its conflicts settled and its sources
// deleted, and what `log.verify` lists of it beside what each deletion's preview listed. For
// covered-periods.test.ts and its property test. Fictional data.

import {
  type AnchorStore,
  createTenant,
  issueConnection,
  logVerify,
  pending,
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { type Any, ctx, remove, store } from "./carried-value.fixture.ts";

export type { AnchorStore };

/** What a preview says a choice covers only after the deletion. */
export interface Foretold {
  readonly deletion: string;
  readonly by: number;
  readonly op: number;
  readonly from: string;
  readonly to: string | null;
  readonly before: unknown;
}

const rows = (sql: string, p: unknown[] = []): Promise<Any[]> =>
  store().read(async (tx) => (await tx.query(sql, p as never)).rows as Any[]);

/** Begins a history on an empty store. `type`: the field's. */
export async function entity(type: Any = { type: "integer" }) {
  await createTenant(store(), ctx());
  const agent = ((await issueConnection(store(), ctx(), { name: "agent", via: "token" })) as Any)
    .id;
  await schemaDraft(store(), ctx(), {
    document: {
      slot: "home",
      base_version: null,
      timezone: "UTC",
      tables: [
        {
          name: "t",
          kind: "base",
          description: "t",
          time: { type: "state", granularity: "date" },
          fields: [
            { name: "note", type: "text", description: "a note" },
            { name: "amount", description: "an amount", ...type },
          ],
        },
      ],
    },
  } as never);
  let n = 0;
  let on: Any = {};
  /** The entity's `ver` after each request. */
  const vers: (string | undefined)[] = [];
  /** The days each request stated. */
  const days = new Map<number, string[]>();
  const foretold: Foretold[] = [];
  const said = () => [{ kind: "user_message", text: `said ${++n}.` }];

  /** Says `amount` on the days given; `seen`: the request whose `ver` it carries (the last). */
  const put = async (amount: unknown, from: string, to?: string | null, seen?: number) => {
    const ver = seen === undefined ? vers.at(-1) : vers[seen - 1];
    const by = seen === undefined ? ctx(agent) : ctx();
    const r: Any = await write(store(), n === 0 ? ctx() : by, {
      sv: 1,
      evidence: said(),
      ops: [
        {
          table: "t",
          ...on,
          ...(ver === undefined ? { intent: "insert" } : { intent: "update", ver }),
          valid_from: from,
          ...(to === undefined ? {} : { valid_to: to ?? "open" }),
          set: { amount },
          evidence_by_field: { amount: [0] },
          acknowledge: seen === undefined ? ["overwrite"] : [],
        },
      ],
    } as never);
    if (ver === undefined) on = r.ops[0].target;
    days.set(n, [from, ...(typeof to === "string" ? [to] : [])]);
    vers[n - 1] = r.ops[0].ver ?? vers.at(-1);
    return { said: n, seq: r.seq as number, items: (r.pending ?? []) as Any[] };
  };
  const settle = async (id: string, decision: "take_candidate" | "take_previous") => {
    const open: Any = await pending(store(), ctx(), { id } as never);
    await resolve(store(), ctx(), {
      id,
      item_ver: open.item_ver,
      decision,
      ...(decision === "take_candidate" ? { candidate: 0 } : {}),
      evidence: said(),
    } as never);
    const q: Any = await query(store(), ctx(), { table: "t", ...on } as never);
    vers[n - 1] = q.rows[0]?.ver ?? vers.at(-1);
    return n;
  };
  const drop = async (...which: number[]): Promise<string> => {
    const found: string[] = [];
    for (const i of which)
      for (const x of await rows(
        `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
         WHERE c.path = 'text' AND c.body LIKE $1`,
        [`%said ${i}.%`],
      ))
        found.push(x.id);
    const { preview } = (await previewDeletion(store(), { sources: found } as never)) as Any;
    const id = await remove(...which);
    for (const x of (preview.now_overridden ?? []) as Any[]) {
      const [e] = await rows("SELECT op FROM log_events WHERE seq = $1", [x.seq]);
      foretold.push({
        deletion: id,
        by: Number(x.by),
        op: Number(e.op),
        from: x.valid.valid_from,
        to: x.valid.valid_to ?? null,
        before: x.before,
      });
    }
    return id;
  };
  const listed = async (): Promise<Any[]> =>
    ((await logVerify(store(), ctx(), { covered: true })) as Any).covered.periods;
  /** Runs what the command of a period runs. */
  const again = async (p: Any) =>
    write(store(), ctx(), {
      sv: p.sv,
      evidence: said(),
      ops: [
        {
          intent: "update",
          table: `${p.slot}.${p.table}`,
          entity: p.entity,
          ver: p.ver,
          valid_from: p.valid.from,
          valid_to: p.valid.to ?? "open",
          set: { [p.field]: p.covered.value },
        },
      ],
    } as never);
  const at = async (day: string): Promise<unknown> => {
    const q: Any = await query(store(), ctx(), { table: "t", valid_at: day } as never);
    return q.rows[0]?.values?.amount ?? null;
  };
  return { put, settle, drop, listed, again, at, days, foretold, requests: () => n, rows };
}
export type Entity = Awaited<ReturnType<typeof entity>>;
