// `values.resettled` on logs 0.6.0 wrote (09-event-format §5.14): rows a deletion was pending on
// while their fields changed unit (kg to g) or precision, and that its cancellation left with the
// value of before the change. The event settles them again, a replay from empty gives the same
// tables, and every read agrees. In `restated`, the cancellation gives the row `undo` a value of its
// own, in the unit of before. Fictional data.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  appendImportEvent,
  appendOperation,
  applyEvents,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  eventsOf,
  executeDeletion,
  history,
  importIntoStaging,
  logVerify,
  pending,
  previewDeletion,
  query,
  reconcileLog,
  repairValues,
  resolve,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { MARK_CAP, recordMarks } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type WrongRow, wrongRows } from "../../kernel/src/ops/wrong-rows.ts";
import { cellGiver } from "../../kernel/src/store/readable-content.ts";
import { bodyOf, replicated } from "./testing/export-file.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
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

/** In kg: 16 digits; 19 in g, past the 18 a number may have before the point. */
const TOO_LARGE_IN_G = "9".repeat(16);

let s: ReusableStore;
let scratch: ReusableStore;
let spare: ReusableStore;
beforeAll(async () => {
  s = await openReusable("saveslot-resettled-");
  scratch = await openReusable("saveslot-resettled-scratch-");
  spare = await openReusable("saveslot-resettled-spare-");
}, 180_000);
afterAll(async () => {
  await s?.close();
  await scratch?.close();
  await spare?.close();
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

/** Why the log of a case does not replay to its tables, where the case itself made it so. */
let unsound: string | undefined;

async function load(name: string): Promise<void> {
  await s.reset();
  unsound = undefined;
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
  /** Its version table, as the sample's current version names it. */
  readonly versions: string;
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
      out.push({
        kind: t.name,
        title: x.values.title,
        table: t.id,
        versions: `${t.physical.table}__ver`,
        id: x.row ?? x.entity,
        fields,
      });
  }
  return out;
}

const targetOf = (r: Row) => (r.kind === "state" ? { entity: r.id } : { row: r.id });
const rowNow = async (r: Row): Promise<Any> =>
  ((await query(s.store, ctx(), { table: r.kind, ...targetOf(r) } as never)) as Any).rows[0];

/** Corrects `r`, seen at `ver` (its version now, when absent). */
async function put(r: Row, set: Any, ver?: string): Promise<Any> {
  const now = await rowNow(r);
  return write(s.store, ctx(), {
    sv: Number((await sql("SELECT current_sv FROM slots"))[0].current_sv),
    evidence: [
      { kind: "user_message", text: `${r.kind} ${r.title} ${JSON.stringify(set)} ${minute}` },
    ],
    ops: [
      {
        table: r.kind,
        intent: "correct",
        ...targetOf(r),
        ver: ver ?? now.ver,
        ...(r.kind === "state" ? { valid_from: "2026-01-04" } : {}),
        set,
      },
    ],
  } as never);
}

const pendingNow = () => sql("SELECT id FROM deletions WHERE state = 'pending' ORDER BY id");

/**
 * Ends the deletions the sample leaves pending, as no row one of them affects is settled again.
 * Carried out, the rows keep the values of before the change; withdrawn, those it was pending on
 * read right, and can be deleted from again.
 */
async function end(how: "carried out" | "withdrawn"): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "saveslot-resettled-anchor-"));
  try {
    const anchor = openFileAnchorStore(join(dir, "anchor.json"));
    if (how === "carried out") minute += 400 * 24 * 60;
    for (const d of await pendingNow())
      if (how === "carried out")
        await executeDeletion(s.store, anchor, {
          tenant: TENANT,
          id: d.id,
          now: nextNow(),
        } as never);
      else
        await cancelDeletion(s.store, anchor, ctx(), {
          id: d.id,
          request: { content: "cancel" },
        } as never);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Changes the amounts' unit back to kg, and adds a field: a change that builds the tables anew. */
async function backToKg(): Promise<void> {
  const time = {
    none: { type: "none" },
    event: { type: "event", field: "on" },
    state: { type: "state", granularity: "date" },
  };
  const tables = (["none", "event", "state"] as const).map((kind) => ({
    name: kind,
    kind: "base",
    description: kind,
    time: time[kind],
    fields: [
      { name: "title", type: "text", required: true, description: "title" },
      ...(kind === "event"
        ? [{ name: "on", type: "date", required: true, description: "day" }]
        : []),
      {
        name: "amount",
        type: "quantity",
        scale: 3,
        rounding: "half_up",
        unit: "kg",
        description: "amount",
      },
      { name: "rate", type: "decimal", scale: 1, rounding: "half_up", description: "rate" },
      { name: "note", type: "text", description: "note" },
      { name: "more", type: "text", description: "one more" },
    ],
  }));
  const d: Any = await schemaDraft(s.store, ctx(), {
    document: { slot: "home", base_version: 2, timezone: "UTC", tables },
  } as never);
  if (d.item !== undefined) {
    const p: Any = await pending(s.store, ctx(), { id: d.item.id } as never);
    await resolve(s.store, ctx(), {
      id: d.item.id,
      decision: "confirm",
      item_ver: p.item_ver,
    } as never);
  }
  expect(Number((await sql("SELECT current_sv FROM slots"))[0].current_sv)).toBe(3);
}

/**
 * Adds the stored derived table `name`, or gives it another rule; no rule: drops it. A change that
 * builds no base table anew.
 */
async function addDerived(rule: string | undefined, name = "worked"): Promise<void> {
  const c = JSON.parse(
    (await sql("SELECT body FROM log_content WHERE path = 'draft' ORDER BY seq DESC LIMIT 1"))[0]
      .body,
  );
  const sv = Number((await sql("SELECT current_sv FROM slots"))[0].current_sv);
  const names = [...(rule ?? "").matchAll(/ AS (\w+)/g)].map((m) => m[1] as string);
  const d: Any = await schemaDraft(s.store, ctx(), {
    document: {
      ...c,
      base_version: sv,
      tables: [
        ...c.tables.filter((t: Any) => t.name !== name),
        ...(rule === undefined
          ? []
          : [
              {
                name,
                kind: "derived",
                description: "worked out",
                rule: { sql: rule, time_dependency: "none" },
                fields: names.map((x) => ({ name: x, description: x })),
              },
            ]),
      ],
      ...(rule === undefined ? { drop_tables: [name] } : {}),
    },
  } as never);
  if (d.item !== undefined) {
    const p: Any = await pending(s.store, ctx(), { id: d.item.id } as never);
    await resolve(s.store, ctx(), {
      id: d.item.id,
      decision: "confirm",
      item_ver: p.item_ver,
    } as never);
  }
  expect(Number((await sql("SELECT current_sv FROM slots"))[0].current_sv)).toBe(sv + 1);
}

/** Sets a field of a row, not of a state table, in its table and its open cell, and nothing in the log. */
async function setStored(r: Row, name: string, value: string): Promise<void> {
  unsound = "a value set in the tables alone";
  const field = r.fields[name] as string;
  const stored = r.versions.replace(/__ver$/, "");
  const [now] = await sql(`SELECT * FROM ${stored} WHERE row_id = $1`, [r.id]);
  const column = Object.keys(now).find((c) => c.endsWith(field)) as string;
  await s.store.write(async (tx) => {
    await tx.query(`UPDATE ${stored} SET ${column} = $2 WHERE row_id = $1`, [r.id, value] as never);
    await tx.query(
      `UPDATE ${r.versions} SET ${column} = $2 WHERE row_id = $1 AND field_id = $3 AND rec_to IS NULL`,
      [r.id, value, field] as never,
    );
  });
}

/** What a restatement gave, in the unit of before the change or of after it, as it is after it. */
const converted = (field: string, value: Any) => {
  if (field === "rate") return Number(value).toFixed(1);
  return value.unit === "g" ? value : { value: String(Number(value.value) * 1000), unit: "g" };
};

/** Appends and applies the event for `rows`, with the items a cancellation gave a value itself. */
async function resettle(
  rows: readonly Row[],
  restated: readonly Any[] = [],
  fields?: readonly string[],
): Promise<number> {
  return s.store.write(async (tx) => {
    const op = await append(tx, rows, restated, fields);
    await applyEvents(tx, eventsOf(op));
    return op.op;
  });
}

/** Appends the event alone. */
async function append(
  tx: Any,
  rows: readonly Row[],
  restated: readonly Any[],
  fields?: readonly string[],
) {
  const now = nextNow();
  return appendOperation(tx, {
    actor: USER as never,
    now: now as never,
    events: [
      {
        type: "values.resettled",
        v: 5,
        slot: (await tx.query("SELECT id FROM slots")).rows[0]?.id as never,
        blocks: {
          ctx: { now, today: "2026-11-10", ruleset_version: 1, policy_version: 1 },
          target: {},
          ...Object.fromEntries(
            rows.map((r, k) => [
              `rows/${k}`,
              {
                table: r.table,
                [r.kind === "state" ? "entity" : "row"]: r.id,
                fields: fields ?? [r.fields["amount"], r.fields["rate"]],
              },
            ]),
          ),
          ...Object.fromEntries(restated.map((b, k) => [`restated/${k}`, b])),
        },
      } as never,
    ],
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

/** The log replayed, and exported and imported, without what a deletion holds and with it. */
const sound = async () => {
  await replaysAsLive(s.store, scratch, spare, { exportedAt: nextNow() });
  if ((await pendingNow()).length === 0) return;
  const lines: string[] = [];
  await s.store.read((tx) =>
    writeExport(tx, { includePendingDeletion: true, exportedAt: nextNow() as never }, async (l) => {
      lines.push(l.replace(/\n$/, ""));
    }),
  );
  await spare.reset();
  await importIntoStaging({ staging: spare.store, body: bodyOf(lines) });
  const as = await spare.store.read(replicated);
  expect(as).toEqual(await s.store.read(replicated));
};

// Whatever a case is about: where it leaves a log that settled rows again, that log is sound.
afterEach(async () => {
  if (unsound !== undefined) return;
  if ((await sql("SELECT 1 FROM log_events WHERE type = 'values.resettled' LIMIT 1")).length > 0)
    await sound();
});

describe.each(["cancelled", "restated"])("the log %s", (name) => {
  let rows: Row[];
  beforeEach(async () => {
    await load(name);
    rows = await rowsOf();
  });

  it("settles the rows again: every read right, and the same from empty", async () => {
    await end("carried out");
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
  });

  it("stops on a row no write is on, and on a restatement that is not a copy of the one before it", async () => {
    await end("carried out");
    const wrong = rows.filter((r) => r.title !== "other");
    const absent = `${wrong[0]?.kind === "state" ? "e" : "r"}_${"7".repeat(26)}`;
    await expect(resettle([{ ...(wrong[0] as Row), id: absent }])).rejects.toThrow(
      "rows/0: no write before this event is on",
    );
    const given = await givenValues(wrong);
    if (given.length === 0) {
      // An item no earlier event gave a value: its own write did.
      const r = wrong.find((x) => x.title === "both") as Row;
      const x = (
        await sql(
          `SELECT b.event_seq, b.field_id, b.k, b.status, b.valid_from::text AS valid_from FROM base_sources b
           WHERE b.row_id = $1 AND b.field_id = $2 ORDER BY b.event_seq DESC LIMIT 1`,
          [r.id, r.fields["amount"]],
        )
      )[0];
      await expect(
        resettle(
          [r],
          [
            {
              event: Number(x.event_seq),
              field: x.field_id,
              k: x.k,
              status: x.status,
              ...(r.kind === "state" ? { valid: { from: x.valid_from } } : {}),
              value: { value: "5000", unit: "g" },
              sources: [{ kind: "value", carried: { event: 5, field: x.field_id, k: 0 } }],
              deps: [{ event: 5, field: x.field_id, k: 0 }],
            },
          ],
        ),
      ).rejects.toThrow("restated/0: no earlier event gave the item a value");
      return;
    }
    for (const r of wrong.filter((x) => x.title === "undo")) {
      const [b] = (await givenValues([r])) as [Any];
      const other = { event: Number(b.event) - 1, field: b.field, k: 0 };
      const listed = async (block: Any, only?: string) =>
        resettle([r], [block], only === undefined ? undefined : [only]);
      const not = r.fields[b.field === r.fields["amount"] ? "rate" : "amount"] as string;
      await expect(listed(b, not)).rejects.toThrow("is not in the fields of rows/0");
      await expect(listed({ ...b, deps: [...b.deps, other] })).rejects.toThrow(
        "restated/0: not the deps of the block that gave the item",
      );
      await expect(
        listed({ ...b, sources: [{ ...b.sources[0], carried: other }], deps: [other] }),
      ).rejects.toThrow("restated/0: not the sources of the block that gave the item");
    }
  });

  it("the check finds the rows, with what each reads and should; a pending deletion's are blocked", async () => {
    const find = async (): Promise<WrongRow[]> =>
      s.store.read(async (tx) =>
        wrongRows(
          tx,
          (await tx.query<{ id: string }>("SELECT id FROM slots")).rows[0]?.id as string,
        ),
      );
    const titled = (x: WrongRow) => {
      const r = rows.find((y) => y.id === x.id) as Row;
      return `${r.kind} ${r.title}`;
    };
    const wrong = rows.filter((r) => r.title !== "other").map((r) => `${r.kind} ${r.title}`);
    const held = wrong.filter(
      (t) => t.endsWith("apart") || (name === "restated" && t.endsWith("undo")),
    );
    const first = await find();
    expect(first.map(titled).sort()).toEqual([...wrong].sort());
    expect(
      first
        .filter((x) => x.blocked === "pending_deletion")
        .map(titled)
        .sort(),
    ).toEqual([...held].sort());
    for (const x of first) if (x.blocked) expect([x.values, x.restate]).toEqual([[], []]);

    // `log.verify` lists them by ID and name, never a value.
    const { values } = (await logVerify(s.store, ctx())) as Any;
    expect(values.wrong_total).toBe(9);
    expect(values.wrong).toHaveLength(9);
    for (const x of values.wrong) {
      const r = rows.find((y) => y.id === (x.row ?? x.entity)) as Row;
      expect(x).toEqual({
        slot: "home",
        table: r.kind,
        ...targetOf(r),
        fields: ["amount", "rate"],
        ...(held.includes(`${r.kind} ${r.title}`) ? { blocked: "pending_deletion" } : {}),
      });
    }

    // Once they are carried out nothing is blocked.
    await end("carried out");
    // A row another field of which was written since: its business row is right, its cells are not.
    const written = rows.find((r) => r.kind === "none" && r.title === "both") as Row;
    await put(written, { note: "n" });
    const found = await find();
    expect(found.map(titled).sort()).toEqual([...wrong].sort());
    const restated: Any[] = [];
    for (const x of found) {
      const r = rows.find((y) => y.id === x.id) as Row;
      const { amount, rate } = r.fields as { amount: string; rate: string };
      expect(x.blocked).toBeUndefined();
      expect([...x.fields].sort(), titled(x)).toEqual([amount, rate].sort());
      const both = r.title === "both";
      expect(
        x.values.map((v) => [v.field, v.before, v.after]),
        titled(x),
      ).toEqual(
        r === written
          ? []
          : [
              [
                amount,
                { value: both ? "5" : "6", unit: "g" },
                { value: both ? "5000" : "6000", unit: "g" },
              ],
              [rate, both ? "1.34" : "2.26", both ? "1.3" : "2.3"],
            ],
      );
      for (const y of x.restate) restated.push([y.event, y.target, y.k, (y.content as Any).value]);
    }
    const given = await givenValues(rows.filter((r) => r.title !== "other"));
    expect(restated).toHaveLength(given.length);
    expect(restated).toEqual(
      expect.arrayContaining(given.map((b) => [b.event, b.field, b.k, b.value])),
    );

    // Settled again, nothing is left to find.
    await resettle(
      rows.filter((r) => r.title !== "other"),
      given,
    );
    expect(await find()).toEqual([]);
  });

  it("`values.repair` puts right what is not blocked, once the list is confirmed", async () => {
    const end_ = async () => Number((await sql("SELECT max(seq) AS n FROM log_events"))[0].n);
    const tail = await end_();
    const first = await repairValues(s.store, ctx());
    expect(await end_()).toBe(tail);
    expect(first.wrong).toHaveLength(9);
    const held = first.wrong.filter((x) => x.blocked !== undefined);
    expect(held.length).toBe(name === "restated" ? 6 : 3);
    for (const x of held) expect([x.blocked, x.values]).toEqual(["pending_deletion", []]);
    for (const x of first.wrong.filter((y) => y.blocked === undefined))
      expect(x.values.map((v) => v.field)).toEqual(["amount", "rate"]);
    const one = await repairValues(s.store, ctx(), { confirm: first.confirm as string });
    expect(one.repaired).toHaveLength(1);
    // Those held are left as they were, and there is nothing to confirm.
    const left = await repairValues(s.store, ctx());
    expect(left.confirm).toBeUndefined();
    expect(left.wrong).toEqual(held);
    await replays();

    await end("carried out");
    const second = await repairValues(s.store, ctx());
    expect(second.wrong).toHaveLength(held.length);
    // The confirmation of the list before is not this one's.
    await expect(
      repairValues(s.store, ctx(), { confirm: first.confirm as string }),
    ).rejects.toMatchObject({ code: "confirmation_mismatch" });
    const two = await repairValues(s.store, ctx(), { confirm: second.confirm as string });
    const op = two.repaired?.[0]?.op as number;
    for (const r of rows.filter((x) => x.title !== "other")) {
      const got = await reads(r);
      const want = r.title === "both" ? "5000 1.3" : "6000 2.3";
      expect(got, `${r.kind} ${r.title}`).toEqual(got.map(() => want));
    }
    expect(await repairValues(s.store, ctx())).toEqual({ wrong: [] });
    await replays();

    // It is no write: undone, the wrong values would be back.
    const r = rows.find((x) => (second.wrong[0]?.row ?? second.wrong[0]?.entity) === x.id) as Row;
    await expect(
      write(s.store, ctx(), {
        sv: 2,
        ops: [{ table: r.kind, ...targetOf(r), revert: { undo: op } }],
      } as never),
    ).rejects.toMatchObject({ code: "invalid_argument", detail: { reason: "undo_target" } });
  });

  it("a row with a value that does not convert is listed, left as it is, and the rest put right", async () => {
    await end("carried out");
    const row = rows.find((r) => r.kind === "none" && r.title === "both") as Row;
    // Too large once in g. No version writes this; a row deleted at the switch can hold it.
    unsound = "a log no release writes";
    await s.store.write(async (tx) => {
      const r = await tx.query(
        `UPDATE log_content c SET body = jsonb_set(c.body::jsonb, '{value,value}', to_jsonb($3::text))::text
         FROM base_sources b
         WHERE b.row_id = $1 AND b.field_id = $2 AND b.given_seq IS NULL AND c.seq = b.event_seq
           AND c.path = 'fields/' || b.field_id || '/' || b.k RETURNING c.seq`,
        [row.id, row.fields["amount"], TOO_LARGE_IN_G] as never,
      );
      expect(r.rows.length).toBeGreaterThan(0);
    });
    const shown = await repairValues(s.store, ctx());
    const listed = { slot: "home", table: "none", row: row.id, fields: ["amount"] };
    expect(shown.wrong).toHaveLength(9);
    expect(shown.wrong.filter((x) => x.blocked !== undefined)).toEqual([
      { ...listed, values: [], blocked: "not_convertible" },
    ]);
    const before = await reads(row);
    await repairValues(s.store, ctx(), { confirm: shown.confirm as string });
    expect(await reads(row)).toEqual(before);
    expect((await repairValues(s.store, ctx())).wrong).toEqual([
      { ...listed, values: [], blocked: "not_convertible" },
    ]);
    const { values } = (await logVerify(s.store, ctx())) as Any;
    expect(values).toEqual({ wrong: [{ ...listed, blocked: "not_convertible" }], wrong_total: 1 });
  });

  it("`values.repair` refreshes an open item on a row and marks a premise it changed", async () => {
    await end("carried out");
    const wrong = rows.find((r) => r.kind === "none" && r.title === "both") as Row;
    const other = rows.find((r) => r.kind === "none" && r.title === "other") as Row;
    const seen = (await rowNow(wrong)).ver;
    // A candidate on the row: a write that saw it before another of the same field.
    await put(wrong, { note: "first" });
    const late = await put(wrong, { note: "second" }, seen);
    const item = late.ops[0].fields.note.item as string;
    expect(item).toMatch(/^pi_/);
    await write(s.store, ctx(), {
      sv: 2,
      evidence: [{ kind: "user_message", text: "it depends on that amount" }],
      ops: [
        {
          table: "none",
          intent: "correct",
          ...targetOf(other),
          ver: (await rowNow(other)).ver,
          set: { note: "depends" },
          premises: [
            {
              table: "none",
              ...targetOf(wrong),
              fields: ["amount"],
              ver: (await rowNow(wrong)).ver,
            },
          ],
        },
      ],
    } as never);
    expect((await rowNow(other)).marks?.premise_changed).toBeUndefined();
    const { confirm } = await repairValues(s.store, ctx());
    const done = await repairValues(s.store, ctx(), { confirm: confirm as string });
    const op = done.repaired?.[0]?.op as number;
    expect((await rowNow(other)).marks?.premise_changed).toMatchObject([
      { reason: "correct", since: op },
    ]);
    // Every event of the operation, in the order 09-event-format §4.7 gives; the item is still open.
    const types = (await sql("SELECT type FROM log_events WHERE op = $1 ORDER BY seq", [op])).map(
      (x) => x.type,
    );
    expect(types[0]).toBe("values.resettled");
    expect(types.at(-1)).toBe("premise.changed");
    expect(types.slice(1, -1).every((t) => t === "item.refreshed")).toBe(true);
    expect(((await pending(s.store, ctx(), { id: item } as never)) as Any).status).toBe("open");
  });

  it("`values.repair` marks the reads that saw a wrong value, and takes the mark off one that saw it right", async () => {
    await end("carried out");
    const both = rows.filter((r) => r.title === "both");
    expect(both).toHaveLength(3);
    const reason = async (r: Row) => (await rowNow(r)).marks?.possibly_affected?.reason;
    const marks = (r: Row) =>
      sql(
        "SELECT read_id, reason, since_op, lifted_by FROM affected_marks WHERE target = $1 ORDER BY 1",
        [r.id],
      );
    // One read of each before its deletion, when it read right: recorded as of that version, and
    // marked, as the cancellation left another value there.
    const right = new Map<string, string>();
    for (const r of both) {
      await rowNow(r);
      await put(rows.find((x) => x.kind === r.kind && x.title === "other") as Row, { note: r.id });
      const read = (
        await sql(
          `SELECT l.read_id, l.pos FROM read_log l JOIN read_log_rows x ON x.read_id = l.read_id
           WHERE x.target = $1 ORDER BY l.n DESC LIMIT 1`,
          [r.id],
        )
      )[0];
      const then = (
        await sql(
          `SELECT max(rec_from) AS op FROM ${r.versions}
           WHERE row_id = $1 AND intent = 'correct' AND field_id = $2`,
          [r.id, r.fields["amount"]],
        )
      )[0].op;
      await s.store.write(async (tx) => {
        await tx.query("UPDATE read_log_rows SET ver_op = $2 WHERE read_id = $1", [
          read.read_id,
          then,
        ] as never);
        await recordMarks(tx, Number(read.pos) as never, {
          marks: [
            {
              read: 0,
              readId: read.read_id,
              actor: USER,
              readAt: "",
              table: r.table as never,
              target: r.id,
              reason: "correct",
              possible: false,
              ...(r.kind === "state" ? { stretch: { from: "2026-01-04", to: null } } : {}),
            },
          ],
        });
      });
      right.set(r.id, read.read_id);
      expect(await reason(r), r.kind).toBe("correct");
    }
    // The reads just made saw the wrong values.
    const { confirm } = await repairValues(s.store, ctx());
    const done = await repairValues(s.store, ctx(), { confirm: confirm as string });
    const op = done.repaired?.[0]?.op as number;
    for (const r of both) {
      const left = await marks(r);
      expect(left.length, r.kind).toBeGreaterThan(0);
      expect(left.map((x) => x.read_id)).not.toContain(right.get(r.id));
      for (const x of left)
        expect([x.reason, Number(x.since_op), x.lifted_by]).toEqual(["correct", op, null]);
      expect(await reason(r), r.kind).toBe("correct");
    }
    // A row it did not put right gets no mark from it.
    for (const r of rows.filter((x) => x.title === "other"))
      expect((await marks(r)).filter((x) => Number(x.since_op) === op)).toEqual([]);
    // Run again there is nothing to put right, so no mark is added; nor by the same confirmation.
    const all = () => sql("SELECT id, since_op, lifted_by FROM affected_marks ORDER BY id");
    const were = await all();
    expect(await repairValues(s.store, ctx())).toEqual({ wrong: [] });
    await expect(
      repairValues(s.store, ctx(), { confirm: confirm as string }),
    ).rejects.toMatchObject({ code: "confirmation_mismatch" });
    expect(await all()).toEqual(were);
  });

  it("`values.repair` of many reads over all its rows: past the cap, one mark a connection and table", async () => {
    await end("carried out");
    const both = rows.filter((r) => r.title === "both");
    const each = Math.floor(MARK_CAP / both.length) + 1;
    for (const r of both) {
      const { ver } = await rowNow(r);
      const [, op, restores] = /^v([0-9]+)\.([0-9]+)$/.exec(ver) as unknown as string[];
      await s.store.write(async (tx) => {
        await tx.query(
          `INSERT INTO read_log (read_id, actor, at, pos, operation)
           SELECT 'rd_' || $1 || i, $2, '2026-11-10T21:00:00.000Z', $3::bigint, 'query'
           FROM generate_series(1, $4::int) AS i`,
          [r.kind, USER, op, each] as never,
        );
        await tx.query(
          `INSERT INTO read_log_rows (read_id, k, table_id, target, ver_op, ver_restore_count)
           SELECT 'rd_' || $1 || i, 0, $2, $3, $4::bigint, $5::int FROM generate_series(1, $6::int) AS i`,
          [r.kind, r.table, r.id, op, restores, each] as never,
        );
      });
    }
    const { confirm } = await repairValues(s.store, ctx());
    await repairValues(s.store, ctx(), { confirm: confirm as string });
    // Fewer than the cap on each table: it is counted over the whole operation.
    expect(each).toBeLessThan(MARK_CAP);
    expect(
      await sql("SELECT read_id, actor, table_id, target, reason FROM affected_marks ORDER BY 3"),
    ).toEqual(
      both
        .map((r) => r.table)
        .sort()
        .map((table_id) => ({
          read_id: null,
          actor: USER,
          table_id,
          target: null,
          reason: "correct",
        })),
    );
  });

  it("a row stored in two stretches that settle to one: each value as it reads now, no other field", async () => {
    await end("carried out");
    const r = rows.find((x) => x.kind === "state" && x.title === "both") as Row;
    const stored = r.versions.replace(/__ver$/, "");
    const rate = r.fields["rate"] as string;
    // As two values of before the change read that are one after it: 2.26 and 2.34, both 2.3.
    const [now] = await sql(`SELECT * FROM ${stored} WHERE entity_id = $1`, [r.id]);
    expect(now).toBeDefined();
    const column = Object.keys(now).find((c) => c.endsWith(rate)) as string;
    await s.store.write(async (tx) => {
      await tx.query(
        `INSERT INTO ${stored} SELECT (jsonb_populate_record(b, $2::jsonb)).* FROM ${stored} b WHERE entity_id = $1`,
        [r.id, JSON.stringify({ valid_from: "2026-02-01", [column]: "1.27" })] as never,
      );
      await tx.query(
        `UPDATE ${stored} SET valid_to = '2026-02-01' WHERE entity_id = $1 AND valid_from < '2026-02-01'`,
        [r.id] as never,
      );
    });
    const { wrong } = await repairValues(s.store, ctx());
    const listed = wrong.find((x) => x.entity === r.id);
    expect(listed?.fields).toEqual(["amount", "rate"]);
    const rates = listed?.values.filter((v) => v.field === "rate") ?? [];
    expect(rates.map((v) => [v.valid?.from, v.valid?.to, v.before, v.after])).toEqual([
      ["2026-01-04", "2026-02-01", "1.34", "1.3"],
      ["2026-02-01", null, "1.27", "1.3"],
    ]);
    // The amount is wrong the same way in both: one change over the whole.
    const amounts = listed?.values.filter((v) => v.field === "amount") ?? [];
    expect(amounts).toHaveLength(1);
    expect(amounts[0]?.before).not.toBeNull();
  });

  it("a derived table read from the rows: worked out again, the group left and the one entered", async () => {
    await end("carried out");
    await addDerived('SELECT amount AS k, count(title) AS n FROM "none" GROUP BY amount');
    const groups = async () =>
      ((await query(s.store, ctx(), { table: "worked" } as never)) as Any).rows
        .map((x: Any) => `${x.values.k.value}: ${x.values.n}`)
        .sort();
    const wrong = await groups();
    expect(wrong).toContain("5: 1");
    // Wrong by itself too, in a group none of the rows is in or enters: listed, and put right once.
    const other = rows.find((x) => x.kind === "none" && x.title === "other") as Row;
    const own = String((await rowNow(other)).values.amount.value);
    const [t] = await sql(
      "SELECT table_name FROM information_schema.tables WHERE table_name LIKE 'd\\_t%'",
    );
    const list = await repairValues(s.store, ctx());
    expect(list.wrong.every((x) => x.table !== "worked")).toBe(true);
    expect(list.unchecked).toBeUndefined();
    await s.store.write((tx) => tx.query(`UPDATE "${t.table_name}" SET f_f2 = 40`));
    const both = await repairValues(s.store, ctx());
    const listed = both.wrong.filter((x) => x.table === "worked");
    expect(listed.length).toBe(wrong.length);
    // Its rule reads rows put right with it: what each group comes to is worked out from them right.
    // The group of 5 has no row left then, where the rows as they are would give 1.
    const five = listed.find((x) => (x.group?.["k"] as Any)?.value === "5");
    expect(five?.whole).toBe("extra");
    expect(five?.values.find((v) => v.field === "n")).toEqual({
      field: "n",
      before: "40",
      after: null,
    });
    const comesTo = listed
      .filter((x) => x.whole !== "extra")
      .map((x) => `${(x.group as Any).k.value}: ${x.values.find((v) => v.field === "n")?.after}`);
    expect(comesTo.length).toBeGreaterThan(0);
    await repairValues(s.store, ctx(), { confirm: both.confirm as string });
    const counted = new Map<string, number>();
    for (const x of ((await query(s.store, ctx(), { table: "none" } as never)) as Any).rows) {
      const k = String(x.values.amount.value);
      counted.set(k, (counted.get(k) ?? 0) + 1);
    }
    expect([...counted.keys()]).toContain(own);
    expect([...counted.keys()]).toContain("5000");
    expect(await groups()).toEqual([...counted].map(([k, n]) => `${k}: ${n}`).sort());
    expect([...counted.keys()]).not.toContain("5");
    expect(await groups()).toEqual(expect.arrayContaining(comesTo));
    // One derived write a group.
    const twice = await sql(
      `SELECT t.body::jsonb ->> 'partition' AS p FROM log_events e
       JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
       WHERE e.type = 'write.derived' AND e.op = (SELECT max(op) FROM log_events)
       GROUP BY 1 HAVING count(*) > 1`,
    );
    expect(twice).toEqual([]);
    expect(await repairValues(s.store, ctx())).toEqual({ wrong: [] });
  });

  it("a derived group of a row put right has its write though its result is the same", async () => {
    await end("carried out");
    // By title: what is wrong of the rows, amount and rate, is not in it.
    await addDerived('SELECT title AS k, count(title) AS n FROM "none" GROUP BY title');
    const list = await repairValues(s.store, ctx());
    const done = await repairValues(s.store, ctx(), { confirm: list.confirm as string });
    const op = done.repaired?.[0]?.op;
    const given = async () =>
      ((await query(s.store, ctx(), { table: "worked" } as never)) as Any).rows
        .filter((x: Any) => String(x.ver).includes(String(op)))
        .map((x: Any) => x.values.k)
        .sort();
    const put = list.wrong.filter((x) => x.table === "none").map((x) => x.row);
    expect(put.length).toBeGreaterThan(0);
    const titles = rows.filter((x) => put.includes(x.id)).map((x) => x.title);
    expect(await given()).toEqual(expect.arrayContaining(titles));
  });

  it("a wrong row that makes a rule fail is put right, and the table worked out after", async () => {
    await end("carried out");
    const first = await repairValues(s.store, ctx());
    await repairValues(s.store, ctx(), { confirm: first.confirm as string });
    await addDerived('SELECT rate AS k, count(title) AS n FROM "none" GROUP BY rate');
    const worked = async () =>
      ((await query(s.store, ctx(), { table: "worked" } as never)) as Any).rows
        .map((x: Any) => [x.values.k, x.values.n])
        .sort();
    const right = await worked();
    // 1.34, as the cancellation left it: the database tells it from the 1.3 of another row, and both
    // keys read as 1.3.
    const r = rows.find((x) => x.kind === "none" && x.title === "both") as Row;
    const rate = r.fields["rate"] as string;
    await setStored(r, "rate", "1.34");
    const other = rows.find((x) => x.kind === "none" && x.title === "other") as Row;
    expect((await rowNow(other)).values.rate).toBe("1.3");
    // A table made now with such a rule: refused as one that fails on the data.
    await expect(
      addDerived('SELECT rate AS k, count(note) AS n FROM "none" GROUP BY rate', "made"),
    ).rejects.toMatchObject({
      code: "validation_failed",
      detail: { details: [{ code: "rule_sql_rejected", sql_reason: "runtime" }] },
    });

    const seen: Any = await logVerify(s.store, ctx());
    expect(seen.values).toMatchObject({
      wrong: [{ table: "none", row: r.id, fields: ["rate"] }],
      wrong_total: 1,
      unchecked: [{ slot: "home", table: "worked" }],
    });
    const list = await repairValues(s.store, ctx());
    // With the row right the rule does not fail: the table is worked out, and none of it changes.
    expect(list.unchecked).toBeUndefined();
    expect(list.wrong.map((x) => [x.row, x.fields])).toEqual([[r.id, ["rate"]]]);
    const done = await repairValues(s.store, ctx(), { confirm: list.confirm as string });
    expect(done.repaired).toHaveLength(1);
    expect((await rowNow(r)).values.rate).toBe("1.3");
    expect(await worked()).toEqual(right);
    expect(await repairValues(s.store, ctx())).toEqual({ wrong: [] });
    // The same from empty, but for the cell closed: its 1.34 was put there by this test, not the log.
    await scratch.reset();
    const again = await reconcileLog({ live: s.store, scratch: scratch.store });
    expect(again.mismatches).toEqual([
      { table: r.versions, row: r.id, field: rate, kind: "different" },
    ]);
  });

  /** Two rows of `kind` whose amounts add up past the digits a number may have, and their sum. */
  async function failingRule(kind: "none" | "event" = "none", name = "worked"): Promise<void> {
    for (const title of ["one", "two"])
      await write(s.store, ctx(), {
        sv: Number((await sql("SELECT current_sv FROM slots"))[0].current_sv),
        evidence: [{ kind: "user_message", text: `${kind} ${title}: 1 g on 2026-01-05` }],
        ops: [
          {
            table: kind,
            intent: "insert",
            set: {
              title,
              amount: { value: "1", unit: "g" },
              ...(kind === "event" ? { on: "2026-01-05" } : {}),
            },
          },
        ],
      } as never);
    await addDerived(`SELECT sum(amount) AS n FROM "${kind}"`, name);
    for (const x of (await rowsOf()).filter((r) => r.kind === kind))
      if (["one", "two"].includes(x.title)) await setStored(x, "amount", "9".repeat(18));
  }
  const lastSeq = async () => (await sql("SELECT max(seq) AS n FROM log_events"))[0].n;

  it("a rule that fails with the rows right too: the tables it reads are left, the others put right", async () => {
    await end("carried out");
    await failingRule();
    const list = await repairValues(s.store, ctx());
    expect(list.unchecked).toEqual([{ slot: "home", table: "worked" }]);
    const done = await repairValues(s.store, ctx(), { confirm: list.confirm as string });
    expect(done.repaired).toHaveLength(1);
    // What is left is said before it is confirmed, and is what was left.
    expect(done.wrong).toEqual(list.wrong);
    const none = list.wrong.filter((x) => x.table === "none");
    expect(none.length).toBeGreaterThan(0);
    for (const x of none)
      expect([x.blocked, x.rule_of, x.values]).toEqual(["rule_failed", "worked", []]);
    const others = done.wrong.filter((x) => x.table !== "none");
    expect(others.length).toBeGreaterThan(0);
    expect(others.every((x) => x.blocked === undefined)).toBe(true);
    // One operation in the log for all the tries; what was left is listed as before.
    const heads = await sql("SELECT count(*) AS n FROM log_events WHERE type = 'values.resettled'");
    expect(Number(heads[0].n)).toBe(1);
    const left = await repairValues(s.store, ctx());
    expect(left.wrong).toEqual(list.wrong.filter((x) => x.table === "none"));

    // Nothing else left to put right: nothing to confirm, and nothing written by looking.
    expect(left.confirm).toBeUndefined();
    const before = await lastSeq();
    await repairValues(s.store, ctx());
    expect(await lastSeq()).toBe(before);
  });

  it("two rules that fail: what either reads is left, each with its own; all left, nothing to confirm", async () => {
    await end("carried out");
    await failingRule();
    await failingRule("event", "days");
    const list = await repairValues(s.store, ctx());
    expect(list.unchecked?.map((x) => x.table)).toEqual(["worked", "days"]);
    const done = await repairValues(s.store, ctx(), { confirm: list.confirm as string });
    const why = (kind: string) => [
      ...new Set(done.wrong.filter((x) => x.table === kind).map((x) => x.rule_of)),
    ];
    expect([why("none"), why("event"), why("state")]).toEqual([["worked"], ["days"], [undefined]]);
    const left = await repairValues(s.store, ctx());
    expect([...new Set(left.wrong.map((x) => x.table))]).toEqual(["none", "event"]);
    expect(left.confirm).toBeUndefined();
    expect((await repairValues(s.store, ctx())).wrong).toEqual(left.wrong);
  });

  it.each(["changed", "dropped"])(
    "a rule that fails, %s while the rows are wrong: then they are put right",
    async (how) => {
      await end("carried out");
      await failingRule();
      if (how === "changed") await addDerived('SELECT count(title) AS n FROM "none"');
      else await addDerived(undefined);
      const list = await repairValues(s.store, ctx());
      expect(list.unchecked).toBeUndefined();
      const none = list.wrong.filter((x) => x.table === "none");
      expect(none.length).toBeGreaterThan(0);
      const done = await repairValues(s.store, ctx(), { confirm: list.confirm as string });
      expect(done.wrong.every((x) => x.blocked === undefined)).toBe(true);
      expect(await repairValues(s.store, ctx())).toEqual({ wrong: [] });
    },
  );

  it("a list worked out by a repair undone leaves every table as it was; past its time it has the rows alone, and is confirmed as such", async () => {
    await end("carried out");
    await addDerived('SELECT amount AS k, count(title) AS n FROM "none" GROUP BY amount');
    await failingRule("event", "days");
    const all = async () => {
      const tables = await sql(
        "SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1",
      );
      const out: Record<string, string> = {};
      for (const { t } of tables)
        out[t] = (
          await sql(
            `SELECT coalesce(string_agg(x::text, E'\\n' ORDER BY x::text), '') AS c FROM "${t}" x`,
          )
        )[0].c;
      return out;
    };
    const before = await all();
    for (const t of ["log_events", "log_content", "read_log", "affected_marks", "partitions"])
      expect(Object.keys(before)).toContain(t);
    let writes = 0;
    const counting = (enforced: boolean): Any => ({
      ...s.store,
      enforcesStatementTimeout: enforced,
      read: (f: Any) => s.store.read(f),
      write: (f: Any) => {
        writes++;
        return s.store.write(f);
      },
    });
    const list = await repairValues(counting(false), ctx());
    // Tried twice: the rule of `days` fails with the rows right, and holds back its table.
    expect(writes).toBe(2);
    expect(list.wrong.some((x) => x.blocked === "rule_failed")).toBe(true);
    expect(await all()).toEqual(before);

    // Asked again, the same list and the same confirmation.
    expect(await repairValues(s.store, ctx())).toEqual(list);

    const late = await repairValues(counting(true), ctx(), {}, { limitMs: 1 });
    expect(writes).toBe(3);
    expect(await all()).toEqual(before);
    expect(late.unchecked).toEqual([
      { slot: "home", table: "worked", reason: "took_too_long" },
      { slot: "home", table: "days", reason: "took_too_long" },
    ]);
    // The rows with their values, those of `days` too: that its rule fails is not known yet.
    expect(late.wrong.length).toBe(list.wrong.length);
    expect(late.wrong.every((x) => x.blocked === undefined && x.values.length > 0)).toBe(true);
    expect(late.confirm).toBeDefined();
    expect(late.confirm).not.toBe(list.confirm);
    // Confirmed: put right as the full list would have been, the rule that fails holding back its
    // table; the next operation number, as if no list had been asked for.
    const tail = Number(await lastSeq());
    const done = await repairValues(s.store, ctx(), { confirm: late.confirm as string });
    expect(done.repaired?.[0]?.op).toBe(tail + 1);
    expect(done.wrong).toEqual(list.wrong);
    const counted = new Map<string, number>();
    for (const x of ((await query(s.store, ctx(), { table: "none" } as never)) as Any).rows) {
      const k = String(x.values.amount.value);
      counted.set(k, (counted.get(k) ?? 0) + 1);
    }
    expect([...counted.keys()]).toContain("5000");
    const worked: Any = await query(s.store, ctx(), { table: "worked" } as never);
    expect(worked.rows.map((x: Any) => `${x.values.k.value}: ${x.values.n}`).sort()).toEqual(
      [...counted].map(([k, n]) => `${k}: ${n}`).sort(),
    );
  });

  it("two slots, the second failing: the first is as it was too; then both, an operation each", async () => {
    await end("carried out");
    const d: Any = await schemaDraft(s.store, ctx(), {
      document: {
        slot: "shed",
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name: "tools",
            kind: "base",
            description: "tools",
            time: { type: "none" },
            fields: [{ name: "title", type: "text", required: true, description: "title" }],
          },
          {
            name: "counted",
            kind: "derived",
            description: "how many",
            rule: { sql: 'SELECT count(title) AS n FROM "tools"', time_dependency: "none" },
            fields: [{ name: "n", description: "n" }],
          },
        ],
      },
    } as never);
    if (d.item !== undefined) {
      const p: Any = await pending(s.store, ctx(), { id: d.item.id } as never);
      await resolve(s.store, ctx(), {
        id: d.item.id,
        decision: "confirm",
        item_ver: p.item_ver,
      } as never);
    }
    await write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: "a saw" }],
      ops: [{ table: "shed.tools", intent: "insert", set: { title: "saw" } }],
    } as never);
    const [t] = await sql(
      "SELECT table_name FROM information_schema.tables WHERE table_name LIKE 'd\\_t%'",
    );
    await s.store.write((tx) => tx.query(`UPDATE "${t.table_name}" SET f_f1 = 40`));
    const list = await repairValues(s.store, ctx());
    expect([...new Set(list.wrong.map((x) => x.slot))].sort()).toEqual(["home", "shed"]);

    // The store fails as the second slot's operation is written.
    let heads = 0;
    const failing = {
      ...s.store,
      read: (f: Any) => s.store.read(f),
      write: (f: Any) =>
        s.store.write((tx) =>
          f({
            exec: (q: string) => tx.exec(q),
            query: (q: string, p: Any) => {
              if (
                /INSERT INTO log_events/.test(q) &&
                JSON.stringify(p).includes("values.resettled")
              )
                if (++heads === 2) throw new Error("the disk is full");
              return tx.query(q, p);
            },
          }),
        ),
    } as never;
    const tail = await lastSeq();
    await expect(repairValues(failing, ctx(), { confirm: list.confirm as string })).rejects.toThrow(
      "the disk is full",
    );
    expect(heads).toBe(2);
    expect(await lastSeq()).toBe(tail);
    expect(await repairValues(s.store, ctx())).toEqual(list);

    const done = await repairValues(s.store, ctx(), { confirm: list.confirm as string });
    expect(done.repaired?.map((x) => x.slot).sort()).toEqual(["home", "shed"]);
    expect(await repairValues(s.store, ctx())).toEqual({ wrong: [] });
  });

  it("a write between the list and its confirmation: of another row it stands, of a listed one it is looked at again", async () => {
    await end("carried out");
    const other = rows.find((x) => x.kind === "none" && x.title === "other") as Row;
    const listed = rows.find((x) => x.kind === "none" && x.title === "both") as Row;
    const list = await repairValues(s.store, ctx());
    await put(listed, { amount: { value: "6", unit: "g" } });
    await expect(
      repairValues(s.store, ctx(), { confirm: list.confirm as string }),
    ).rejects.toMatchObject({ code: "confirmation_mismatch", detail: { reason: "changed" } });
    const again = await repairValues(s.store, ctx());
    await put(other, { note: "in between" });
    const done = await repairValues(s.store, ctx(), { confirm: again.confirm as string });
    expect(done.repaired).toHaveLength(1);
    expect((await rowNow(other)).values.note).toBe("in between");
    expect((await reads(listed))[0]).toBe("6 1.3");
    expect(await repairValues(s.store, ctx())).toEqual({ wrong: [] });
  });

  it("a log that holds a repair is exported and imported: every read the same, nothing wrong", async () => {
    await end("carried out");
    const list = await repairValues(s.store, ctx());
    await repairValues(s.store, ctx(), { confirm: list.confirm as string });
    const before = [];
    for (const r of rows) before.push(await reads(r));
    const lines: string[] = [];
    await s.store.read((tx) =>
      writeExport(
        tx,
        { includePendingDeletion: true, exportedAt: nextNow() as never },
        async (l) => {
          lines.push(l.replace(/\n$/, ""));
        },
      ),
    );
    await s.reset();
    const staged = await importIntoStaging({ staging: s.store, body: bodyOf(lines) });
    await appendImportEvent(s.store, {
      user: USER as never,
      tenant: TENANT as never,
      manifest: staged.manifest,
      placeholders: staged.placeholders,
      now: nextNow() as never,
    });
    const after = [];
    for (const r of rows) after.push(await reads(r));
    expect(after).toEqual(before);
    expect(await repairValues(s.store, ctx())).toEqual({ wrong: [] });
  });

  it("a later write goes by the values settled: the same is a noop, another field keeps them", async () => {
    await end("carried out");
    const wrong = rows.filter((r) => r.title !== "other");
    await resettle(wrong, await givenValues(wrong));
    for (const r of wrong) {
      const right = r.title === "both" ? "5000" : "6000";
      const same = await put(r, { amount: { value: right, unit: "g" } });
      expect(JSON.stringify(same.ops[0]), `${r.kind} ${r.title}`).toContain("noop");
      await put(r, { note: "n" });
      expect((await reads(r))[0]).toBe(r.title === "both" ? "5000 1.3" : "6000 2.3");
      await put(r, { amount: { value: "6", unit: "g" } });
      expect((await reads(r))[0]).toBe(r.title === "both" ? "6 1.3" : "6 2.3");
    }
  });

  it("a value is converted once at the next change of unit, which a row written before it no longer stops", async () => {
    await end("carried out");
    const wrong = rows.filter((r) => r.title !== "other");
    // A row whose other field was written before: its table's row reads right, its version cell not.
    const early = wrong.find((r) => r.kind === "none" && r.title === "both") as Row;
    await put(early, { note: "early" });
    await resettle(wrong, await givenValues(wrong));
    await backToKg();
    for (const r of wrong)
      expect(await reads(r), `${r.kind} ${r.title}`).toEqual(
        (await reads(r)).map(() => (r.title === "both" ? "5 1.3" : "6 2.3")),
      );
    for (const r of wrong) {
      const same = await put(r, { amount: { value: r.title === "both" ? "5" : "6", unit: "kg" } });
      expect(JSON.stringify(same.ops[0]), `${r.kind} ${r.title}`).toContain("noop");
    }
  });

  it("a write that saw the row before it meets what it settled, and only that", async () => {
    await end("carried out");
    const wrong = rows.filter((r) => r.title !== "other");
    const seen = new Map<string, string>();
    for (const r of wrong) seen.set(r.id, (await rowNow(r)).ver);
    await resettle(wrong, await givenValues(wrong));
    for (const r of wrong) {
      const right = (await reads(r))[0];
      await put(r, { note: "n" }, seen.get(r.id));
      expect((await rowNow(r)).values.note, `${r.kind} ${r.title}`).toBe("n");
      const late = await put(r, { amount: { value: "7", unit: "g" } }, seen.get(r.id));
      expect(late.ops[0].fields.amount, `${r.kind} ${r.title}`).toMatchObject(
        r.kind === "state" ? [{ result: "candidate" }] : { result: "candidate" },
      );
      expect((await reads(r))[0]).toBe(right);
    }
  });

  // The rows were written before the switch that changed the unit, and the event after it: what it
  // gave is in g, what the writes and the sample's cancellations gave is in kg.
  it.each(["both", "undo", "apart"])(
    "settled again, then deleted by source, then given back: the row %s",
    async (title) => {
      await end("withdrawn");
      const wrong = rows.filter((r) => r.title !== "other");
      await resettle(wrong, await givenValues(wrong));
      const dir = mkdtempSync(join(tmpdir(), "saveslot-resettled-anchor-"));
      try {
        const anchor = openFileAnchorStore(join(dir, "anchor.json"));
        const remove = async (words: string): Promise<string> => {
          const [x] = await sql(
            `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
             WHERE c.path = 'text' AND c.body LIKE $1`,
            [`%"${words}"%`],
          );
          const { binding } = await previewDeletion(s.store, { sources: [x.id] } as never);
          const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
            binding,
            handle: `dc_${words.replaceAll(" ", "_")}_${minute}`,
          } as never);
          return d.deletion.id;
        };
        const cancel = (id: string) =>
          cancelDeletion(s.store, anchor, ctx(), { id, request: { content: "cancel" } } as never);
        const sound = () => replaysAsLive(s.store, scratch, spare, { exportedAt: nextNow() });
        // In `restated`, the undo gives the value of "mid" back, which is there again.
        const undone = name === "restated" ? "7000 3.4" : "6000 2.3";
        const settled = title === "undo" ? undone : "5000 1.3";
        for (const r of rows.filter((x) => x.title === title)) {
          const at = `${r.kind} ${title}`;
          const all = async (want: string, step: string) => {
            const got = await reads(r);
            expect(got, `${at}: ${step}`).toEqual(got.map(() => want));
          };
          await all(settled, "settled");
          // The writes' own values, converted: the first write's is 6 kg and 2.26 on every row.
          const words = title === "apart" ? `${at} one` : `${at} two`;
          for (const time of ["once", "again"]) {
            const d = await remove(words);
            if (title === "apart")
              expect(await rowNow(r), `${at}: deleted ${time}`).toBeUndefined();
            else await all(title === "undo" ? settled : "6000 2.3", `deleted ${time}`);
            await sound();
            await cancel(d);
            await all(settled, `given back ${time}`);
            await sound();
          }
          // Judged on what was given back, in its own unit.
          const [amount, rate] = settled.split(" ");
          const same = await put(r, { amount: { value: amount, unit: "g" }, rate });
          const given = Object.values(same.ops[0].fields as Record<string, Any>).flat();
          expect(
            given.map((x: Any) => x.result),
            `${at}: the same value`,
          ).toEqual(["noop", "noop"]);
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    600_000,
  );

  it("what a conflict would go back to is the value put right, on its field and on the whole row", async () => {
    await end("carried out");
    const wrong = rows.filter((r) => r.title !== "other");
    const seen = new Map<string, Any>();
    for (const r of wrong) seen.set(r.id, await rowNow(r));
    await resettle(wrong, await givenValues(wrong));
    const opened = async (receipt: Any): Promise<Any> => {
      const id = JSON.stringify(receipt).match(/"item":"(pi_\w+)"/)?.[1];
      expect(id).toBeDefined();
      return pending(s.store, ctx(), { id } as never);
    };
    for (const r of wrong) {
      const name = `${r.kind} ${r.title}`;
      const before = seen.get(r.id);
      const right = (await rowNow(r)).values;
      expect(right.amount, name).not.toEqual(before.values.amount);
      const item = await opened(await put(r, { amount: { value: "7", unit: "g" } }, before.ver));
      const previous = item.previous.values ?? item.previous.spans[0].values;
      expect(previous.amount, name).toEqual(right.amount);
      await resolve(s.store, ctx(), {
        id: item.id,
        decision: "take_previous",
        item_ver: item.item_ver,
      } as never);
      expect((await rowNow(r)).values.amount, name).toEqual(right.amount);
      if (r.kind === "state") continue;
      // A revoke that missed it: the item is on the row's existence, `previous` the whole row.
      const whole = await opened(
        await write(s.store, ctx(), {
          sv: Number((await sql("SELECT current_sv FROM slots"))[0].current_sv),
          evidence: [{ kind: "user_message", text: `drop ${name}` }],
          ops: [{ table: r.kind, intent: "revoke", ...targetOf(r), ver: before.ver }],
        } as never),
      );
      expect(whole.previous.values.amount, name).toEqual(right.amount);
      expect(whole.previous.values.rate, name).toEqual(right.rate);
    }
    await replays();
  });

  it("the change it made stays in `history` while the value's source is being deleted", async () => {
    await end("withdrawn");
    const wrong = rows.filter((r) => r.title === "both" || r.title === "undo");
    // With nothing pending the undo reads right in `restated`: given another value, it changes too.
    const other = (await givenValues(wrong)).map((b) => ({
      ...b,
      value: typeof b.value === "string" ? "4.4" : { value: "8000", unit: "g" },
    }));
    expect(other).toHaveLength(name === "restated" ? 6 : 0);
    const before = Number((await sql("SELECT max(op) AS n FROM log_events"))[0].n);
    const op = await resettle(wrong, other);
    const dir = mkdtempSync(join(tmpdir(), "saveslot-resettled-anchor-"));
    try {
      const anchor = openFileAnchorStore(join(dir, "anchor.json"));
      for (const r of wrong) {
        const change = async (): Promise<Any> => {
          const h: Any = await history(s.store, ctx(), {
            mode: "changes",
            table: r.kind,
            ...targetOf(r),
            since: before,
            until: op,
          } as never);
          return h.changes.map((c: Any) => ({
            seq: c.seq,
            fields: Object.keys(c.fields).sort(),
            partial: c.partially_deleted ?? false,
          }));
        };
        const at = `${r.kind} ${r.title}`;
        const listed = [{ seq: op, fields: ["amount", "rate"], partial: false }];
        expect(await change(), at).toEqual(listed);
        const undone = name === "restated" ? "mid" : "one";
        const words = `${at} ${r.title === "both" ? "two" : undone}`;
        const [x] = await sql(
          `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
           WHERE c.path = 'text' AND c.body LIKE $1`,
          [`%"${words}"%`],
        );
        const { binding } = await previewDeletion(s.store, { sources: [x.id] } as never);
        const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
          binding,
          handle: `dc_${words.replaceAll(" ", "_")}`,
        } as never);
        expect(await change(), `${at}, deleted`).toEqual([{ ...listed[0], partial: true }]);
        await cancelDeletion(s.store, anchor, ctx(), {
          id: d.deletion.id,
          request: { content: "cancel" },
        } as never);
        expect(await change(), `${at}, given back`).toEqual(listed);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // (Only this log has a block for the event to copy.)
  it.runIf(name === "restated")(
    "a deletion that lists the block it copied lists its copy",
    async () => {
      await end("withdrawn");
      const undone = rows.filter((r) => r.title === "undo");
      const dir = mkdtempSync(join(tmpdir(), "saveslot-resettled-anchor-"));
      try {
        const anchor = openFileAnchorStore(join(dir, "anchor.json"));
        const withdraw = (id: string) =>
          cancelDeletion(s.store, anchor, ctx(), { id, request: { content: "cancel" } } as never);
        const confirm = async (words: string): Promise<{ id: string; listed: Set<string> }> => {
          const [x] = await sql(
            `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
             WHERE c.path = 'text' AND c.body LIKE $1`,
            [`%"${words}"%`],
          );
          const { binding } = await previewDeletion(s.store, { sources: [x.id] } as never);
          const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
            binding,
            handle: `dc_${words.replaceAll(" ", "_")}_${minute}`,
          } as never);
          const listed = await sql(
            `SELECT p.seq, p.path FROM pending_blocks p JOIN deletions d ON d.confirmed_seq = p.deletion_seq
             WHERE d.id = $1`,
            [d.deletion.id],
          );
          return { id: d.deletion.id, listed: new Set(listed.map((p) => `${p.seq} ${p.path}`)) };
        };
        const givers = async () =>
          new Map(
            (
              await sql(
                `SELECT DISTINCT event_seq, field_id, k, given_seq, given_path FROM base_sources
                 WHERE given_seq IS NOT NULL AND row_id = ANY($1)`,
                [undone.map((r) => r.id)],
              )
            ).map((x) => [`${x.event_seq}/${x.field_id}/${x.k}`, `${x.given_seq} ${x.given_path}`]),
          );
        const first = await givers();
        const given = await givenValues(undone);
        const op = await resettle(undone, given);
        const copies = [...(await givers())].filter(([, at]) => at.startsWith(`${op} `));
        expect(copies).toHaveLength(given.length);
        let both = 0;
        for (const r of undone)
          for (const words of ["one", "mid", "two", "three"]) {
            const d = await confirm(`${r.kind} undo ${words}`);
            for (const [item, copy] of copies)
              if (d.listed.has(first.get(item) as string)) {
                expect(d.listed, `${r.kind} ${words}: ${item}`).toContain(copy);
                both++;
              }
            await withdraw(d.id);
          }
        // Each copy was compared, by one deletion or more.
        expect(both).toBeGreaterThanOrEqual(given.length);
        await replaysAsLive(s.store, scratch, spare, { exportedAt: nextNow() });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    600_000,
  );

  it("stops on a row a pending deletion affects, past its grace period too, and so do a replay and an import", async () => {
    // By row: the deletions pending on it. No other row of the sample has one.
    const on = new Map<string, string[]>();
    for (const x of await sql(
      `SELECT DISTINCT e.target_row AS row, d.id FROM deletions d
       JOIN pending_blocks p ON p.deletion_seq = d.confirmed_seq JOIN log_events e ON e.seq = p.seq
       WHERE d.state = 'pending' AND e.type = 'write.base'`,
    ))
      on.set(x.row, [...(on.get(x.row) ?? []), x.id]);
    const wrong = rows.filter((r) => r.title !== "other");
    const held = wrong.filter((r) => on.has(r.id));
    expect(new Set(held.map((r) => r.title))).toEqual(
      new Set(name === "restated" ? ["apart", "undo"] : ["apart"]),
    );
    expect(held).toHaveLength(on.size);
    const refused = async (at: string) => {
      for (const r of held)
        await expect(
          resettle([r], await givenValues([r])),
          `${r.kind} ${r.title}, ${at}`,
        ).rejects.toThrow(
          `rows/0: ${r.id} is touched by a pending deletion (${on.get(r.id)?.join(", ")})`,
        );
    };
    await refused("in the grace period");
    const free = wrong.filter((r) => !on.has(r.id));
    await resettle(free, await givenValues(free));
    await replays();
    // Due and not carried out is pending still: the log says so, not the clock.
    minute += 400 * 24 * 60;
    await refused("past the grace period");

    // A log that has such an event all the same stops where it is replayed.
    unsound = "an event that stops";
    const bad = held[0] as Row;
    await s.store.write((tx) => append(tx, [bad], []));
    const [{ seq }] = await sql("SELECT max(seq) AS seq FROM log_events");
    const message = `apply stopped at seq ${seq}: rows/0: ${bad.id} is touched`;
    await scratch.reset();
    await expect(reconcileLog({ live: s.store, scratch: scratch.store })).rejects.toThrow(message);
    const lines: string[] = [];
    await s.store.read((tx) =>
      writeExport(
        tx,
        { includePendingDeletion: true, exportedAt: nextNow() as never },
        async (l) => {
          lines.push(l.replace(/\n$/, ""));
        },
      ),
    );
    await scratch.reset();
    await expect(
      importIntoStaging({ staging: scratch.store, body: bodyOf(lines) }),
    ).rejects.toMatchObject({ reason: "replay_failed", seq: Number(seq) });
  });

  it("stops where a field it does not list would change", async () => {
    for (const r of rows.filter((x) => x.title === "both"))
      for (const only of ["amount", "rate"])
        await expect(
          resettle([r], [], [r.fields[only] as string]),
          `${r.kind} ${only}`,
        ).rejects.toThrow(
          `rows/0: ${r.fields[only === "amount" ? "rate" : "amount"]} changes and is not in its fields`,
        );
  });

  it("the block a cell's value came from is the event's own where it gives one", async () => {
    await end("carried out");
    const wrong = rows.filter((r) => r.title !== "other");
    const op = await resettle(wrong, await givenValues(wrong));
    let own = 0;
    for (const r of wrong) {
      const cells = await sql(
        `SELECT v.rec_from, ${cellGiver("v", true)} AS giver FROM "${r.versions}" v
         WHERE v.row_id = $1 AND v.rec_to IS NULL AND v.field_id IN ('${r.fields["amount"]}', '${r.fields["rate"]}')`,
        [r.id],
      );
      expect(cells.length).toBeGreaterThan(0);
      for (const c of cells) {
        expect(Number(c.rec_from)).toBe(op);
        if (String(c.giver).startsWith(`${op}/restated/`)) own++;
      }
    }
    expect(own).toBe(name === "restated" ? 6 : 0);
  });
});

// `narrow`: a rate of 1.34 corrected to 1.3 (`same`) or 1.36 (`differs`), or 1.3 corrected to 1.34 and
// that undone (`undone`), then one decimal. In the first and the last the rate reads right, and a
// value that does not comes back once what is over it, or what took it back, is deleted.
describe.each(["none", "event", "state"] as const)("the log narrow, a row of %s", (kind) => {
  const dir = mkdtempSync(join(tmpdir(), "saveslot-resettled-narrow-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  /** Deletes what `text` said, of the kind's row `title`: confirmed, then carried out. */
  const deleted = async (title: string, last: string, between: () => Promise<void>) => {
    const [source] = await sql(
      `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE $1`,
      [`%"${kind} ${title} ${last}"%`],
    );
    const anchor = openFileAnchorStore(join(dir, `${++anchors}.json`));
    const { binding } = await previewDeletion(s.store, { sources: [source.id] } as never);
    const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
      binding,
      handle: "dc_narrow",
    } as never);
    await between();
    minute += 400 * 24 * 60;
    await executeDeletion(s.store, anchor, {
      tenant: TENANT,
      id: d.deletion.id,
      now: nextNow(),
    } as never);
  };
  let anchors = 0;
  const rowOf = async (title: string) =>
    (await rowsOf()).find((x) => x.kind === kind && x.title === title) as Row;
  /** The fields the repairs in the log list for `r`. */
  const listedOf = async (r: Row) =>
    (
      await sql("SELECT body FROM log_content WHERE path LIKE 'rows/%' AND body LIKE $1", [
        `%${r.id}%`,
      ])
    ).map((x) => JSON.parse(x.body).fields);
  const both = (r: Row) => [[r.fields["amount"], r.fields["rate"]].sort()];

  it.each([
    { title: "same", last: "two", shown: ["amount"], right: "5000 1.3", after: "5000 1.3" },
    {
      title: "differs",
      last: "two",
      shown: ["amount", "rate"],
      right: "5000 1.4",
      after: "5000 1.3",
    },
    { title: "undone", last: "three", shown: ["amount"], right: "5000 1.3", after: "5000 1.3" },
  ])(
    "put right, then its last word deleted: $title, replayed and imported while pending and after",
    async ({ title, last, shown, right, after }) => {
      await load("narrow");
      const r = await rowOf(title);
      const list = await repairValues(s.store, ctx());
      // Shown are the fields that read wrong, now or as of earlier.
      expect(list.wrong.find((x) => (x.row ?? x.entity) === r.id)?.fields).toEqual(shown);
      await repairValues(s.store, ctx(), { confirm: list.confirm as string });
      expect(await listedOf(r)).toEqual(both(r));
      for (const x of await reads(r)) expect(x).toBe(right);
      await sound();
      await deleted(title, last, async () => {
        for (const x of await reads(r)) expect(x).toBe(after);
        await sound();
      });
      for (const x of await reads(r)) expect(x).toBe(after);
      expect(await repairValues(s.store, ctx())).toEqual({ wrong: [] });
    },
  );

  const DELETED = [
    { title: "same", last: "two" },
    { title: "differs", last: "two" },
  ];
  /** The row's open cells of the two amounts: the operation that opened each, and its value. */
  const open = async (r: Row) =>
    (
      await sql(
        `SELECT rec_from, to_jsonb(v) ->> ('f_' || field_id) AS value FROM "${r.versions}" v
         WHERE row_id = $1 AND rec_to IS NULL AND field_id IN ($2, $3) ORDER BY field_id`,
        [r.id, r.fields["amount"], r.fields["rate"]],
      )
    ).map((c) => [Number(c.rec_from), Number(c.value)]);

  it.each(DELETED.flatMap((x) => ["carried out", "cancelled"].map((how) => ({ ...x, how }))))(
    "a deletion puts the row it lists right, and says so: $title, $how",
    async ({ title, last, how }) => {
      await load("narrow");
      const r = await rowOf(title);
      const saw = (await rowNow(r)).ver;
      const [source] = await sql(
        `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
         WHERE c.path = 'text' AND c.body LIKE $1`,
        [`%"${kind} ${title} ${last}"%`],
      );
      const anchor = openFileAnchorStore(join(dir, `${++anchors}.json`));
      const p: Any = await previewDeletion(s.store, { sources: [source.id] } as never);
      const d: Any = await confirmDeletion(s.store, anchor, ctx(), {
        binding: p.binding,
        handle: "dc_narrow",
      } as never);
      // The amount read 5 g: its value changes, whatever becomes of the rate.
      const result = kind === "state" ? "resegmented" : "fields_reverted";
      for (const row of [p.preview.rows[0], d.rows[0]]) {
        expect(row.result).toBe(result);
        const after = kind === "state" ? row.after.spans.at(-1).values : row.after.values;
        expect([after.amount, after.rate]).toEqual([{ value: "5000", unit: "g" }, "1.3"]);
      }
      expect(d.rows[0].ver).not.toBe(saw);
      const listed = await sql(
        "SELECT path, body FROM log_content WHERE seq = $1 AND path LIKE 'results/0/%'",
        [d.seq],
      );
      const paths = listed.map((x) => x.path.split("/").slice(2, 4).join("/"));
      expect(paths).toEqual(
        expect.arrayContaining([`fields/${r.fields["amount"]}`, `fields/${r.fields["rate"]}`]),
      );
      for (const x of await reads(r)) expect(x).toBe("5000 1.3");
      expect(await open(r)).toEqual([
        [d.seq, 5000],
        [d.seq, 1.3],
      ]);
      await sound();
      if (how === "cancelled")
        await cancelDeletion(s.store, anchor, ctx(), {
          id: d.deletion.id,
          request: { content: "cancel" },
        } as never);
      else {
        minute += 400 * 24 * 60;
        await executeDeletion(s.store, anchor, {
          tenant: TENANT,
          id: d.deletion.id,
          now: nextNow(),
        } as never);
      }
      const rate = how === "cancelled" && title === "differs" ? "1.4" : "1.3";
      for (const x of await reads(r)) expect(x).toBe(`5000 ${rate}`);
      await sound();
      // Nothing is left to put right on the row, and the others are.
      const list = await repairValues(s.store, ctx());
      expect(list.wrong.filter((x) => (x.row ?? x.entity) === r.id)).toEqual([]);
      await repairValues(s.store, ctx(), { confirm: list.confirm as string });
      expect(await repairValues(s.store, ctx())).toEqual({ wrong: [] });
    },
  );

  it("a deletion that lists no row puts none right: the row waits for the repair", async () => {
    await load("narrow");
    const r = await rowOf("undone");
    const before = await open(r);
    // What the undo says is deleted; the write it takes back stays taken back.
    await deleted("undone", "three", async () => {
      expect(await open(r)).toEqual(before);
      await sound();
    });
    expect(await open(r)).toEqual(before);
    await sound();
    const list = await repairValues(s.store, ctx());
    expect(list.wrong.find((x) => (x.row ?? x.entity) === r.id)?.fields).toEqual(["amount"]);
    await repairValues(s.store, ctx(), { confirm: list.confirm as string });
    for (const x of await reads(r)) expect(x).toBe("5000 1.3");
  });

  it.each(DELETED)(
    "a deletion on a row that reads right opens no cell but those whose giver changed: $title",
    async ({ title, last }) => {
      await load("narrow");
      const r = await rowOf(title);
      const list = await repairValues(s.store, ctx());
      await repairValues(s.store, ctx(), { confirm: list.confirm as string });
      const [amount] = await open(r);
      await deleted(title, last, async () => {
        const [now, rate] = await open(r);
        expect(now).toEqual(amount);
        expect(rate?.[0]).toBeGreaterThan(amount?.[0] as number);
        const [t] = await sql(
          `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE e.type = 'deletion.confirmed' AND c.path = 'results/0/target' ORDER BY c.seq DESC LIMIT 1`,
        );
        const changed = title === "differs";
        expect(JSON.parse(t.body).outcome).toBe(
          !changed ? "sources_changed" : kind === "state" ? "resegmented" : "fields_reverted",
        );
      });
    },
  );

  it("the amount written again in the new unit, then put right: what it is over is settled too", async () => {
    await load("narrow");
    const r = await rowOf("differs");
    await put(r, { amount: { value: "7", unit: "g" } });
    const list = await repairValues(s.store, ctx());
    expect(list.wrong.find((x) => (x.row ?? x.entity) === r.id)?.fields).toEqual(["rate"]);
    await repairValues(s.store, ctx(), { confirm: list.confirm as string });
    expect(await listedOf(r)).toEqual(both(r));
    for (const x of await reads(r)) expect(x).toBe("7 1.4");
  });
});
