// `values.resettled` on logs 0.6.0 wrote (09-event-format §5.14): rows a deletion was pending on
// while their fields changed unit (kg to g) or precision, and that its cancellation left with the
// value of before the change. The event settles them again, a replay from empty gives the same
// tables, and every read agrees. In `restated`, the cancellation gives the row `undo` a value of its
// own, in the unit of before. Fictional data.

import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import {
  appendImportEvent,
  createOpsContext,
  history,
  importIntoStaging,
  query,
  reconcileLog,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { applyEvents, eventsOf } from "../../kernel/src/apply/index.ts";
import { appendOperation } from "../../kernel/src/log/index.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

vi.setConfig({ testTimeout: 180_000 });
const USER = `u_${"1".repeat(26)}`;
const TENANT = `tn_${"6".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const linesOf = (name: string) =>
  gunzipSync(
    readFileSync(
      new URL(`../../test-backend/fixtures/old-unit/v0.6.0/${name}.ndjson.gz`, import.meta.url),
    ),
  )
    .toString("utf8")
    .split("\n")
    .filter((l) => l !== "");

let s: ReusableStore;
let scratch: ReusableStore;
beforeAll(async () => {
  s = await openReusable("saveslot-resettled-");
  scratch = await openReusable("saveslot-resettled-scratch-");
}, 180_000);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
}, 180_000);

let minute = 0;
const nextNow = () =>
  new Date(Date.parse("2026-11-10T20:00:00.000Z") + ++minute * 60_000).toISOString();
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: nextNow(),
    confirmation: null,
  }) as never;
const sql = async (q: string, params: unknown[] = []): Promise<Any[]> =>
  (await s.store.read((tx) => tx.query(q, params as never))).rows as Any[];

async function load(name: string): Promise<void> {
  await s.reset();
  minute = 0;
  const staged = await importIntoStaging({ staging: s.store, body: bodyOf(linesOf(name)) });
  await appendImportEvent(s.store, {
    user: USER as never,
    tenant: TENANT as never,
    manifest: staged.manifest,
    placeholders: staged.placeholders,
    now: nextNow() as never,
  });
}

interface Row {
  readonly kind: "none" | "event" | "state";
  readonly title: string;
  readonly table: string;
  readonly id: string;
  readonly fields: Readonly<Record<string, string>>;
}
/** The rows of the three tables, by title, and their field IDs by name. */
async function rowsOf(): Promise<Row[]> {
  const c = (
    await sql(
      `SELECT c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
       WHERE v.state = 'current'`,
    )
  )[0].body;
  const out: Row[] = [];
  for (const t of JSON.parse(c).tables) {
    const fields = Object.fromEntries(t.fields.map((f: Any) => [f.name, f.id]));
    const r: Any = await query(s.store, ctx(), { table: t.name } as never);
    for (const x of r.rows)
      out.push({ kind: t.name, title: x.values.title, table: t.id, id: x.row ?? x.entity, fields });
  }
  return out;
}

/** What a restatement gave in the unit of before the change, as it is after it. */
const converted = (field: string, value: Any) =>
  field === "amount" ? { value: String(Number(value.value) * 1000), unit: "g" } : "2.3";

/** Appends and applies the event for `rows`, with the items a cancellation gave a value itself. */
async function resettle(rows: readonly Row[], restated: readonly Any[] = []): Promise<number> {
  return s.store.write(async (tx) => {
    const now = nextNow();
    const op = await appendOperation(tx, {
      actor: USER as never,
      now: now as never,
      events: [
        {
          type: "values.resettled",
          v: 5,
          slot: (await tx.query<{ id: string }>("SELECT id FROM slots")).rows[0]?.id as never,
          blocks: {
            ctx: { now, today: "2026-11-10", ruleset_version: 1, policy_version: 1 },
            target: {},
            ...Object.fromEntries(
              rows.map((r, k) => [
                `rows/${k}`,
                {
                  table: r.table,
                  [r.kind === "state" ? "entity" : "row"]: r.id,
                  fields: [r.fields["amount"], r.fields["rate"]],
                },
              ]),
            ),
            ...Object.fromEntries(restated.map((b, k) => [`restated/${k}`, b])),
          },
        } as never,
      ],
    });
    await applyEvents(tx, eventsOf(op));
    return op.op;
  });
}

/** The values a cancellation gave items of `rows`, converted: what the event restates. */
async function givenValues(rows: readonly Row[]): Promise<Any[]> {
  const out: Any[] = [];
  for (const r of rows) {
    const names = Object.fromEntries(Object.entries(r.fields).map(([n, f]) => [f, n]));
    for (const x of await sql(
      `SELECT DISTINCT b.event_seq, b.field_id, b.k, c.body FROM base_sources b
       JOIN log_content c ON c.seq = b.given_seq AND c.path = b.given_path
       WHERE b.row_id = $1 ORDER BY 1, 2, 3`,
      [r.id],
    )) {
      const b = JSON.parse(x.body);
      const name = names[x.field_id] as string;
      if ("value" in b && (name === "amount" || name === "rate"))
        out.push({ ...b, value: converted(name, b.value) });
    }
  }
  return out;
}

/** The amount and rate a row reads as: now, on a day, as of now, and the last of its timeline. */
async function reads(r: Row): Promise<string[]> {
  const target = r.kind === "state" ? { entity: r.id } : { row: r.id };
  const at = (v: Any) => `${v?.amount?.value} ${v?.rate}`;
  const one = async (p: Any) =>
    at(
      ((await query(s.store, ctx(), { table: r.kind, ...target, ...p } as never)) as Any).rows[0]
        .values,
    );
  const asOf: Any = await history(s.store, ctx(), {
    table: r.kind,
    ...target,
    mode: "as_of",
    as_of: new Date(Date.parse(nextNow()) + 1000).toISOString(),
  } as never);
  return [
    await one({}),
    ...(r.kind === "state" ? [await one({ valid_at: "2026-02-01" })] : []),
    at((asOf.rows?.[0] ?? asOf.row ?? asOf).values),
  ];
}

const replays = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
  expect(r.mismatches_total).toBe(0);
};

describe.each(["cancelled", "restated"])("the log %s", (name) => {
  let rows: Row[];
  beforeEach(async () => {
    await load(name);
    rows = await rowsOf();
  });

  it("settles the rows again: every read right, and the same from empty", async () => {
    const wrong = rows.filter((r) => r.title !== "other");
    expect(wrong).toHaveLength(9);
    for (const r of wrong)
      expect(await reads(r), `${r.kind} ${r.title}`).toContain(
        r.title === "both" ? "5 1.34" : "6 2.26",
      );
    const restated = await givenValues(wrong);
    expect(restated).toHaveLength(name === "restated" ? 6 : 0);
    const op = await resettle(wrong, restated);
    for (const r of wrong) {
      const want = r.title === "both" ? "5000 1.3" : "6000 2.3";
      const got = await reads(r);
      expect(got, `${r.kind} ${r.title}`).toEqual(got.map(() => want));
      const q: Any = await query(s.store, ctx(), {
        table: r.kind,
        ...(r.kind === "state" ? { entity: r.id } : { row: r.id }),
      } as never);
      expect(q.rows[0].ver).toContain(String(op));
    }
    await replays();
  });

  it("a later write goes by the values settled: the same is a noop, another field keeps them", async () => {
    const wrong = rows.filter((r) => r.title !== "other");
    await resettle(wrong, await givenValues(wrong));
    for (const r of wrong) {
      const target = r.kind === "state" ? { entity: r.id } : { row: r.id };
      const put = async (set: Any) => {
        const q: Any = await query(s.store, ctx(), { table: r.kind, ...target } as never);
        return (await write(s.store, ctx(), {
          sv: 2,
          evidence: [{ kind: "user_message", text: `${r.kind} ${r.title} ${JSON.stringify(set)}` }],
          ops: [
            {
              table: r.kind,
              intent: "correct",
              ...target,
              ver: q.rows[0].ver,
              ...(r.kind === "state" ? { valid_from: "2026-01-04" } : {}),
              set,
            },
          ],
        } as never)) as Any;
      };
      const right = r.title === "both" ? "5000" : "6000";
      const same = await put({ amount: { value: right, unit: "g" } });
      expect(JSON.stringify(same.ops[0]), `${r.kind} ${r.title}`).toContain("noop");
      await put({ note: "n" });
      expect((await reads(r))[0]).toBe(r.title === "both" ? "5000 1.3" : "6000 2.3");
      await put({ amount: { value: "6", unit: "g" } });
      expect((await reads(r))[0]).toBe(r.title === "both" ? "6 1.3" : "6 2.3");
    }
    await replays();
  });
});
