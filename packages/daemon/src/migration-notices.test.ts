// A failed migration through the service (04-contract §10 catalog, §13; 04-contract-types §7, §9):
// the list level of `catalog` gives it as the slot's `migration` and not as a notice; other calls on
// the slot carry the notice `migration_failed`, first among notices; a field only the failed
// migration's target version has is `unknown_field` with that `migration`, the kernel's table ID
// never given. Fictional names.

import { mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  advanceLocalMigrations,
  authenticate,
  ContractError,
  Credentials,
  CursorKeys,
  closeLocalTenant,
  initLocalHome,
  kernelCall,
  type LocalTenant,
  localServedTenant,
  type Operation,
  openLocalTenant,
  type Principal,
  runOperation,
  sessionFile,
} from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";

const T = 60_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-migration-notices-"));
const home = join(root, "home");
const NOW = "2026-11-16T12:00:00.000Z";
let t: LocalTenant;
let credentials: Credentials;
let cursors: CursorKeys;
let user: Principal;
let item: string;

// biome-ignore lint/suspicious/noExplicitAny: results as the contract gives them
type Any = any;

async function principal(token: string): Promise<Principal> {
  const p = await authenticate({ credentials, tenant: t, authorization: `Bearer ${token}` });
  if (!("kind" in p)) throw new Error(p.reason);
  return p;
}

async function call(operation: Operation, body: unknown): Promise<Any> {
  try {
    const c = kernelCall({
      principal: user,
      tenant: t,
      operation,
      body,
      now: NOW,
      windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
      cursors,
    });
    return await runOperation({
      tenant: localServedTenant(t, credentials),
      cursors,
      operation,
      call: c,
      warn: () => {},
    });
  } catch (e) {
    if (e instanceof ContractError) return { refused: e.code, ...e.detail };
    throw e;
  }
}

const RUNS = {
  name: "runs",
  kind: "base",
  description: "one row per run",
  time: { type: "none" },
  fields: [
    {
      name: "distance",
      type: "quantity",
      required: true,
      description: "how far",
      unit: "km",
      scale: 3,
    },
  ],
};
/** Version 2: the distance in metres, and a field `pace`. */
const RUNS_2 = {
  ...RUNS,
  fields: [
    { ...RUNS.fields[0], unit: "m" },
    { name: "pace", type: "text", description: "how fast it felt" },
  ],
};
let n = 0;
const write = (op: Record<string, unknown>) =>
  call("write", { evidence: [{ kind: "user_message", text: `said ${++n}` }], ops: [op] });

beforeAll(async () => {
  await initLocalHome({ home, backend: testBackend(), lock: osFileLock, now: NOW });
  const r = await openLocalTenant({ home, backend: testBackend() });
  if (!r.ok) throw new Error(r.failure);
  t = r.tenant;
  credentials = await Credentials.load(home);
  cursors = await CursorKeys.open(home);
  user = await principal(readFileSync(sessionFile(home), "utf8").trim());
  await call("schema_draft", {
    document: { slot: "home", base_version: null, timezone: "UTC", tables: [RUNS] },
  });
  await call("catalog", { level: "schema", slot: "home" });
  // A candidate value that does not fit metres (16 digits of km, 19 of m): the build fails on it.
  const w1 = await write({
    table: "runs",
    intent: "insert",
    set: { distance: { value: "5", unit: "km" } },
  });
  const { row, ver } = { row: w1.ops[0].target.row, ver: w1.ops[0].ver };
  await write({
    table: "runs",
    intent: "update",
    row,
    ver,
    set: { distance: { value: "6", unit: "km" } },
  });
  const c = await write({
    table: "runs",
    intent: "update",
    row,
    ver,
    set: { distance: { value: "1000000000000000", unit: "km" } },
  });
  expect(c.pending?.[0]?.id).toBeDefined();
  const d = await call("schema_draft", {
    document: { slot: "home", base_version: 1, timezone: "UTC", tables: [RUNS_2] },
  });
  item = d.item.id;
  await call("resolve", { id: item, decision: "confirm", item_ver: d.item.item_ver });
  // The build taken on until it ends, as the host's scheduler would.
  for (let i = 0; i < 20; i++) {
    const steps = await advanceLocalMigrations(t, NOW);
    if (steps.every((x) => x.outcome !== "building")) break;
  }
}, T);
afterAll(async () => {
  await closeLocalTenant(t);
  await rm(root, { recursive: true, force: true });
}, T);

describe("a failed migration through the service", () => {
  it(
    "catalog's list level: the slot's migration, no notice of it",
    async () => {
      const r = await call("catalog", { level: "list" });
      expect(r.slots[0].migration).toEqual({
        target_sv: 2,
        state: "failed",
        item,
        cause: "conversion",
      });
      expect((r.notices ?? []).map((x: Any) => x.code)).not.toContain("migration_failed");
    },
    T,
  );
  it(
    "a read of the slot: the notice migration_failed first",
    async () => {
      const r = await call("query", { table: "runs" });
      expect(r.notices[0]).toEqual({
        code: "migration_failed",
        slot: "home",
        target_sv: 2,
        cause: "conversion",
        item,
      });
    },
    T,
  );
  it(
    "a field only the target version has: unknown_field with the migration, no table ID",
    async () => {
      const r = await write({
        table: "runs",
        intent: "insert",
        set: { distance: "1", pace: "easy" },
      });
      expect(r.refused).toBe("unknown_field");
      expect(r.name).toBe("pace");
      expect(r.migration).toEqual({ target_sv: 2, state: "failed", item, cause: "conversion" });
      expect(r).not.toHaveProperty("table_id");
      const other = await write({
        table: "runs",
        intent: "insert",
        set: { distance: "1", speed: "x" },
      });
      expect(other.refused).toBe("unknown_field");
      expect(other).not.toHaveProperty("migration");
      expect(other).not.toHaveProperty("table_id");
    },
    T,
  );
});
