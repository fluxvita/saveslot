// Rows release 0.5.4 stopped taking writes to for good (#1527), as that release wrote them
// (regiven-candidates-sample-make.test.ts made packages/test-backend/fixtures/regiven-candidates/):
// this version takes a write, a decision and a revoke of each, with nothing already in the log
// rewritten, and the log after them replays from empty, and exports and imports, to the same tables.
//
// The sample is the release's export, imported. A store that release left, upgraded in place, is
// checked the same way by hand: SAVESLOT_REGIVEN_STORE names a copy of the directory the maker
// left with the same variable, SAVESLOT_REGIVEN_ROWS its `rows.json`.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  appendImportEvent,
  createOpsContext,
  importIntoStaging,
  pending,
  query,
  type ReadTx,
  resolve as resolve$,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PgliteBackend, type PgliteTenantStore } from "./backend.ts";
import { expectAsGiven } from "./testing/as-given.fixture.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 240_000;
const SAMPLE = join(import.meta.dirname, "../../test-backend/fixtures/regiven-candidates/v0.5.4");
const STORE = process.env["SAVESLOT_REGIVEN_STORE"];
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
interface Row {
  readonly name: string;
  readonly table: string;
  readonly row?: string;
  readonly entity?: string;
}

let stores: ReusableStore[] = [];
beforeAll(async () => {
  for (const n of ["live", "scratch", "spare"])
    stores.push(await openReusable(`saveslot-regiven-sample-${n}-`));
}, T);
afterAll(async () => {
  for (const s of stores) await s.close();
  stores = [];
}, T);

let minute = 0;
const now = () =>
  new Date(Date.parse("2026-12-10T08:00:00.000Z") + ++minute * 60_000).toISOString();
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
  });

/** The log to `end`, block by block as stored. */
const logTo = (store: TenantStore, end: number) =>
  store.read(async (tx: ReadTx) => ({
    events: (
      await tx.query("SELECT seq, header FROM log_events WHERE seq <= $1 ORDER BY seq", [
        end,
      ] as never)
    ).rows,
    blocks: (
      await tx.query(
        "SELECT seq, path, body, removed_by FROM log_content WHERE seq <= $1 ORDER BY seq, path",
        [end] as never,
      )
    ).rows,
  }));

async function takesChangesAgain(store: PgliteTenantStore, rows: readonly Row[]) {
  const end = Number(
    (await store.read((tx: ReadTx) => tx.query<Any>("SELECT max(seq) AS s FROM log_events")))
      .rows[0]?.s,
  );
  const before = await logTo(store, end);
  const read = async (r: Row, valid_at = "2026-11-03"): Promise<Any> => {
    const q: Any = await query(store, ctx(), {
      table: r.table,
      ...(r.entity !== undefined ? { valid_at } : {}),
    } as never);
    return q.rows.find((x: Any) => (x.row ?? x.entity) === (r.row ?? r.entity));
  };
  const change = async (r: Row, op: Record<string, unknown>): Promise<Any> =>
    write(store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: `words ${minute}` }],
      ops: [
        {
          table: r.table,
          ...(r.row !== undefined ? { row: r.row } : { entity: r.entity }),
          ver: (await read(r)).ver,
          ...op,
        },
      ],
    });
  for (const r of rows) {
    const span = r.entity === undefined ? {} : { valid_from: "2026-10-01" };
    const w = await change(r, { intent: "update", ...span, set: { place: "cafe" } });
    const got = [w.ops[0].fields.place].flat().map((x: Any) => x.result);
    expect({ row: r.name, got }).toEqual({ row: r.name, got: ["applied"] });
    const items = (
      await store.read((tx: ReadTx) =>
        tx.query<{ id: string; type: string }>(
          "SELECT id, type FROM pending_items WHERE state = 'open' AND target_row = $1",
          [r.row ?? r.entity] as never,
        ),
      )
    ).rows;
    expect(items).toHaveLength(1);
    const item: Any = await pending(store, ctx(), { id: items[0]?.id as string });
    const taken: Any = await resolve$(store, ctx(), {
      id: item.id,
      item_ver: item.item_ver,
      ...(items[0]?.type === "conflict"
        ? { decision: "take_candidate", candidate: item.candidates[0].index }
        : { decision: "confirm" }),
    } as never);
    expect(taken.status).toBe("resolved");
    // The candidate of index 0, or the write confirmed: 30 on the row, 3 on an entity.
    expect((await read(r)).values.amount).toBe(r.row !== undefined ? "30" : "3");
    await change(r, { intent: "revoke" });
    expect(await read(r)).toBeUndefined();
  }
  expect(await logTo(store, end)).toEqual(before);
  await expectAsGiven(store, "regiven-candidates-sample");
  await replaysAsLive(store, stores[1] as ReusableStore, stores[2] as ReusableStore, {
    exportedAt: now(),
  });
}

describe("rows 0.5.4 stopped taking writes to, with this version", () => {
  it(
    "its export imported",
    async () => {
      const live = stores[0] as ReusableStore;
      await live.reset();
      const lines = gunzipSync(readFileSync(join(SAMPLE, "locked.ndjson.gz")))
        .toString("utf8")
        .split("\n")
        .filter((l) => l !== "");
      const s = await importIntoStaging({ staging: live.store, body: bodyOf(lines) });
      await appendImportEvent(live.store, {
        user: USER as never,
        tenant: TENANT as never,
        manifest: s.manifest,
        now: now() as never,
      });
      await takesChangesAgain(
        live.store,
        JSON.parse(readFileSync(join(SAMPLE, "rows.json"), "utf8")) as Row[],
      );
    },
    T,
  );

  it.runIf(STORE !== undefined)(
    "its store upgraded in place",
    async () => {
      const store = await new PgliteBackend().open({
        kind: "pglite",
        dir: join(STORE as string, "tenant"),
      });
      try {
        const rows = process.env["SAVESLOT_REGIVEN_ROWS"] as string;
        await takesChangesAgain(store, JSON.parse(readFileSync(rows, "utf8")) as Row[]);
      } finally {
        await store.close();
      }
    },
    T,
  );
});
