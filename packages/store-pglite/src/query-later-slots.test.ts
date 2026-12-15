// A later page of `query` and what happened in the tenant since its first page (kernel
// read/query.ts `queryRowsLater`; process/decisions/table-indexes-format-6.md §3): a schema switch
// or a deletion carried out falls back to the whole read in the slot of the table paged only. A
// new slot, a switch of another slot and a deletion carried out in another slot leave its later
// page pushed down; a switch of its own slot and a deletion carried out there read it whole. Each
// later page is held to the whole read (`full`). Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  catalog,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  type ReadTx,
  resolve,
  schemaDraft,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { queryInTx } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"4".repeat(26)}` as never;
const USER = `u_${"1".repeat(26)}`;
const NOW = "2026-12-10T08:00:00.000Z";
/** When a deletion confirmed at NOW is carried out: past its grace period. */
const LATER = "2026-12-12T09:00:00.000Z";
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

let s: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let key = 0;
const ctx = (now = NOW) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now,
    confirmation: null,
  });
const svOf: Record<string, number> = { home: 1, work: 1 };

/** A slot of one event table and one timeless table. */
const slot = (name: string) => ({
  slot: name,
  base_version: null,
  timezone: "UTC",
  tables: [
    {
      name: `${name}_spend`,
      kind: "base",
      description: "one row per expense",
      time: { type: "event", field: "date" },
      fields: [
        { name: "date", type: "date", required: true, description: "the day" },
        { name: "note", type: "text", description: "what for" },
      ],
    },
    {
      name: `${name}_notes`,
      kind: "base",
      description: "notes with no time",
      time: { type: "none" },
      fields: [{ name: "title", type: "text", required: true, description: "what it is" }],
    },
  ],
});

/** A row in each table of `name`'s slot, each said by the user: the sources' IDs. */
async function rowsIn(name: string, n: number): Promise<string[]> {
  const sources: string[] = [];
  for (let i = 0; i < n; i++) {
    const r = (await write(s.store, ctx(), {
      sv: svOf[name] as number,
      idempotency_key: `k-${++key}`,
      evidence: [{ kind: "user_message", text: `${name} ${i} ${key}` }],
      ops: [
        {
          intent: "insert",
          table: `${name}_spend`,
          set: { date: `2026-12-0${1 + (i % 9)}`, note: `n${i}` },
        },
        { intent: "insert", table: `${name}_notes`, set: { title: `t${i}` } },
      ],
    })) as Any;
    void r;
  }
  // The sources of the slot, as the store keeps them.
  const id = ((await catalog(s.store, ctx(), {})) as Any).slots.find((x: Any) => x.slot === name)
    .slot_id as string;
  const r = await s.store.read((tx) =>
    tx.query<{ source_id: string }>(
      "SELECT source_id FROM sources WHERE slot_id = $1 ORDER BY seq",
      [id],
    ),
  );
  for (const x of r.rows) sources.push(x.source_id);
  expect(sources.length).toBe(n);
  return sources;
}

/**
 * A table added to `name`'s slot (confirmed if it waits): a schema switch there that leaves the
 * tables already in it as they are, so that a position on one of them stays good.
 */
async function switchIn(name: string) {
  const doc = ((await catalog(s.store, ctx(), { level: "schema", slot: name })) as Any).document;
  doc.tables.push({
    name: `${name}_more${++key}`,
    kind: "base",
    description: "a table added",
    time: { type: "none" },
    fields: [{ name: "x", type: "text", description: "a value" }],
  });
  const d = (await schemaDraft(s.store, ctx(), { document: doc })) as Any;
  if (d.item !== undefined)
    await resolve(s.store, ctx(), {
      id: d.item.id,
      decision: "confirm",
      item_ver: d.item.item_ver,
    });
  svOf[name] = (svOf[name] as number) + 1;
}

/**
 * A deletion of the first of `sources`, confirmed: what carries it out. Confirmed before the first
 * page (a confirmation since the first page expires its position, 04-contract §15), carried out
 * between the pages.
 */
async function confirmedIn(sources: readonly string[]): Promise<() => Promise<unknown>> {
  const { binding } = await previewDeletion(s.store, { sources: [sources[0] as string] });
  const r = (await confirmDeletion(s.store, anchor, ctx(), {
    binding,
    handle: `dc_${++key}`,
  })) as Any;
  return () => executeDeletion(s.store, anchor, { tenant: TENANT, id: r.deletion.id, now: LATER });
}

/** A read transaction that keeps the statements sent through it. */
function recording(tx: ReadTx, sent: string[]): ReadTx {
  return {
    query: (sql, params) => {
      sent.push(sql);
      return tx.query(sql, params);
    },
  };
}

/** The path a later page took, by its statements (as query-pages.prop reads them). */
function pathOf(sent: readonly string[]): "pushed" | "whole" {
  const whole = sent.some(
    (x) => /FROM "t_[^"]*__ver"/.test(x) && x.includes("rec_from <= $1") && !x.includes("ANY("),
  );
  const pushed = sent.some(
    (x) => /FROM "t_[^"]*"/.test(x) && !x.includes("__ver") && x.includes(" LIMIT "),
  );
  if (whole === pushed) throw new Error(`no single path: ${JSON.stringify(sent)}`);
  return whole ? "whole" : "pushed";
}

/** A page of `params` both ways: pushed (and the path its statements took) and whole, equal. */
async function page(params: Record<string, unknown>) {
  const sent: string[] = [];
  const input = (full: boolean) => ({
    actor: USER as never,
    task: null,
    now: LATER as never,
    visibility: { kind: "all" } as const,
    params,
    read: "rd_0000000000000000" as never,
    ...(full ? { full: true as const } : {}),
  });
  const pushed = await s.store.read((tx) => queryInTx(recording(tx, sent), input(false)));
  const full = await s.store.read((tx) => queryInTx(tx, input(true)));
  expect(pushed).toEqual(full);
  return { result: pushed.result, sent };
}

beforeAll(async () => {
  s = await openReusable("saveslot-query-later-slots-");
}, T);
afterAll(async () => {
  await s?.close();
}, T);

let homeSources: string[] = [];
let workSources: string[] = [];
beforeEach(async () => {
  await s.reset();
  dir = mkdtempSync(join(tmpdir(), "saveslot-query-later-slots-anchor-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  svOf["home"] = 1;
  svOf["work"] = 1;
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), { document: slot("home") });
  await schemaDraft(s.store, ctx(), { document: slot("work") });
  homeSources = await rowsIn("home", 5);
  workSources = await rowsIn("work", 5);
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const TABLES = ["home_spend", "home_notes"] as const;

describe("a later page after an event of the tenant's since its first page", () => {
  // Each: what is done before the first page, giving what happens between the pages.
  const between = (f: () => Promise<unknown>) => async () => f;
  it.each([
    {
      what: "a new slot",
      before: between(() => schemaDraft(s.store, ctx(), { document: slot("more") })),
      path: "pushed",
    },
    {
      what: "a schema switch in another slot",
      before: between(() => switchIn("work")),
      path: "pushed",
    },
    {
      what: "a deletion carried out in another slot",
      before: () => confirmedIn(workSources),
      path: "pushed",
    },
    {
      what: "a schema switch in its own slot",
      before: between(() => switchIn("home")),
      path: "whole",
    },
    {
      what: "a deletion carried out in its own slot",
      before: () => confirmedIn(homeSources),
      path: "whole",
    },
  ] as const)(
    "$what: the later page $path, as the whole read gives it",
    async ({ before, path }) => {
      const happen = await before();
      const firsts = [];
      for (const table of TABLES) {
        const first = await page({ table, limit: 2 });
        expect(first.result.next_position).toBeDefined();
        firsts.push({ table, position: first.result.next_position as string });
      }
      await happen();
      for (const { table, position } of firsts) {
        const later = await page({ table, limit: 2, position });
        expect({ table, path: pathOf(later.sent) }).toEqual({ table, path });
      }
    },
    T,
  );
});
