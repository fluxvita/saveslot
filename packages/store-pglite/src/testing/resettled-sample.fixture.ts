// The logs 0.6.0 wrote with rows whose fields changed unit or precision while a deletion was pending
// on them (test-backend/fixtures/old-unit), loaded into a store, and what the tests of
// `values.resettled` do on them. One file of tests would run past what a shard of CI has: they are
// in resettled-old-unit, resettled-given-back and resettled-scale. Fictional data.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  appendImportEvent,
  appendOperation,
  applyEvents,
  cancelDeletion,
  createOpsContext,
  eventsOf,
  executeDeletion,
  history,
  importIntoStaging,
  pending,
  query,
  reconcileLog,
  resolve,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, expect, vi } from "vitest";
import { bodyOf, replicated } from "./export-file.fixture.ts";
import { replaysAsLive } from "./replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./reusable-store.fixture.ts";

export const USER = `u_${"1".repeat(26)}`;
export const TENANT = `tn_${"6".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
export type Any = any;

export const linesOf = (name: string) =>
  gunzipSync(
    readFileSync(
      new URL(`../../../test-backend/fixtures/old-unit/v0.6.0/${name}.ndjson.gz`, import.meta.url),
    ),
  )
    .toString("utf8")
    .split("\n")
    .filter((l) => l !== "");

/** In kg: 16 digits; 19 in g, past the 18 a number may have before the point. */
export const TOO_LARGE_IN_G = "9".repeat(16);

export let s: ReusableStore;
export let scratch: ReusableStore;
export let spare: ReusableStore;
let minute = 0;
/** The minute of the last moment given: what tells one handle of a case from another. */
export const minuteNow = (): number => minute;
/** Goes on past the grace period of every deletion confirmed so far. */
export const passGracePeriod = (): void => {
  minute += 400 * 24 * 60;
};
export const nextNow = () =>
  new Date(Date.parse("2026-11-10T20:00:00.000Z") + ++minute * 60_000).toISOString();
export const ctx = () =>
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
export const sql = async (q: string, params: unknown[] = []): Promise<Any[]> =>
  (await s.store.read((tx) => tx.query(q, params as never))).rows as Any[];

/** Why the log of a case does not replay to its tables, where the case itself made it so. */
let unsound: string | undefined;
/** Says that the log of the case at hand is not sound, and why: it is not checked after it. */
export const leavesUnsound = (why: string): void => {
  unsound = why;
};

export async function load(name: string): Promise<void> {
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

export interface Row {
  readonly kind: "none" | "event" | "state";
  readonly title: string;
  readonly table: string;
  /** Its version table, as the sample's current version names it. */
  readonly versions: string;
  readonly id: string;
  readonly fields: Readonly<Record<string, string>>;
}
/** The rows of the three tables, by title, and their field IDs by name. */
export async function rowsOf(): Promise<Row[]> {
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

export const targetOf = (r: Row) => (r.kind === "state" ? { entity: r.id } : { row: r.id });
export const rowNow = async (r: Row): Promise<Any> =>
  ((await query(s.store, ctx(), { table: r.kind, ...targetOf(r) } as never)) as Any).rows[0];

/** Corrects `r`, seen at `ver` (its version now, when absent). */
export async function put(r: Row, set: Any, ver?: string): Promise<Any> {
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

export const pendingNow = () => sql("SELECT id FROM deletions WHERE state = 'pending' ORDER BY id");

/**
 * Ends the deletions the sample leaves pending, as no row one of them affects is settled again.
 * Carried out, the rows keep the values of before the change; withdrawn, those it was pending on
 * read right, and can be deleted from again.
 */
export async function end(how: "carried out" | "withdrawn"): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), "saveslot-resettled-anchor-"));
  try {
    const anchor = openFileAnchorStore(join(dir, "anchor.json"));
    if (how === "carried out") passGracePeriod();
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
export async function backToKg(): Promise<void> {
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
export async function addDerived(rule: string | undefined, name = "worked"): Promise<void> {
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
export async function setStored(r: Row, name: string, value: string): Promise<void> {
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
export const converted = (field: string, value: Any) => {
  if (field === "rate") return Number(value).toFixed(1);
  return value.unit === "g" ? value : { value: String(Number(value.value) * 1000), unit: "g" };
};

/** Appends and applies the event for `rows`, with the items a cancellation gave a value itself. */
export async function resettle(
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
export async function append(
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
export async function givenValues(rows: readonly Row[]): Promise<Any[]> {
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
export async function reads(r: Row): Promise<string[]> {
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

export const replays = async () => {
  await scratch.reset();
  const r = await reconcileLog({ live: s.store, scratch: scratch.store });
  expect(r.mismatches).toEqual([]);
  expect(r.mismatches_total).toBe(0);
};

/** The log replayed, and exported and imported, without what a deletion holds and with it. */
export const sound = async () => {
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

/** Opens the stores of a file of tests, and checks after each case that its log is sound. */
export function useResettledSample(): void {
  vi.setConfig({ testTimeout: 180_000 });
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
  // Whatever a case is about: where it leaves a log that settled rows again, that log is sound.
  afterEach(async () => {
    if (unsound !== undefined) return;
    if ((await sql("SELECT 1 FROM log_events WHERE type = 'values.resettled' LIMIT 1")).length > 0)
      await sound();
  });
}
