// An `internal` error that certainly changed nothing (`reason: "not_applied"`, 04-contract
// «Outer errors») against one whose outcome is not known, through the operations as a local user
// session calls them, with failures put into the tenant's store. Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inCommitCount, type StorageBackend, schemaDraft } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_BACKEND, testBackend } from "../../test-backend/src/index.fixture.ts";
import type { ServedTenant } from "./callers.ts";
import { ContractError } from "./contract-error.ts";
import { CursorKeys } from "./cursor.ts";
import { type HomeLock, initLocalHome } from "./local-init.ts";
import {
  closeLocalTenant,
  flushLocalReads,
  type LocalTenant,
  localUserContext,
  openLocalTenant,
} from "./local-tenant.ts";
import { COUNTED_OPERATIONS, READ_ONLY_OPERATIONS, runOperation } from "./operations.ts";

type Loose = ReturnType<typeof JSON.parse>;

const T = 120_000;
const NOW = "2026-12-18T09:00:00.000Z";
const root = mkdtempSync(join(tmpdir(), "saveslot-not-applied-"));
const backend: StorageBackend = testBackend();
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };

let t: LocalTenant;
let keys: CursorKeys;
let slotId = "";
const warned: { event: string; fields: Readonly<Record<string, string>> }[] = [];

const PAGES = {
  name: "pages",
  kind: "base",
  description: "one row per page",
  time: { type: "none" },
  fields: [{ name: "text", type: "text", description: "what is on it" }],
};

/** A database error with its SQLSTATE, as a driver gives it: a permission refused. */
const denied = () => Object.assign(new Error("permission denied for table"), { code: "42501" });
/** A COMMIT sent and not answered, as the PostgreSQL store reports it. */
const unanswered = () =>
  Object.assign(new Error("the connection ended under COMMIT"), { code: "commit_unknown" });
const boom = () => Object.assign(new Error("a failure of its own"), { code: "boom" });

/**
 * The tenant's store, its transactions failing as `o` says: `inWrite`, every statement of a write
 * transaction throwing (so it rolls back, or ends as its error says); `inRead`, every statement
 * of a read transaction; `afterWrite`, a write transaction that committed, then an error.
 */
function failing(o: {
  inWrite?: () => Error;
  inRead?: () => Error;
  afterWrite?: () => Error;
}): ServedTenant["store"] {
  const statements = (tx: object, error: () => Error) =>
    new Proxy(tx, {
      get(x, k) {
        const v = Reflect.get(x, k);
        if (k === "query") {
          return async () => {
            throw error();
          };
        }
        return typeof v === "function" ? v.bind(x) : v;
      },
    });
  return new Proxy(t.store, {
    get(st, k) {
      const v = Reflect.get(st, k);
      const call = v as (fn: (tx: object) => unknown) => Promise<unknown>;
      if (k === "write" && o.inWrite !== undefined) {
        const e = o.inWrite;
        return (fn: (tx: object) => unknown) =>
          call.call(st, (tx: object) => fn(statements(tx, e)));
      }
      if (k === "write" && o.afterWrite !== undefined) {
        const e = o.afterWrite;
        return async (fn: (tx: object) => unknown) => {
          await call.call(st, fn);
          throw e();
        };
      }
      if (k === "read" && o.inRead !== undefined) {
        const e = o.inRead;
        return (fn: (tx: object) => unknown) =>
          call.call(st, (tx: object) => fn(statements(tx, e)));
      }
      return typeof v === "function" ? v.bind(st) : v;
    },
  });
}

const served = (store?: ServedTenant["store"]): ServedTenant => ({
  tenant: t.tenant,
  store: store ?? t.store,
  anchor: t.anchor,
  connections: {} as never,
});

let tasks = 0;
const op = (
  operation: string,
  params: Record<string, unknown>,
  store?: ServedTenant["store"],
): Promise<Loose> =>
  runOperation({
    tenant: served(store),
    cursors: keys,
    operation: operation as never,
    call: {
      ctx: { ...localUserContext(t, { now: NOW }), task: `task-${++tasks}` },
      params,
      scopes: [],
    },
    warn: (event, fields) => warned.push({ event, fields }),
  });

/** The error a call ends with. */
const failure = (p: Promise<unknown>): Promise<ContractError> =>
  p.then(
    () => {
      throw new Error("the call did not fail");
    },
    (e: unknown) => e as ContractError,
  );

const page = (text: string) => ({
  sv: 1,
  evidence: [{ kind: "user_message", text: `the page reads ${text}` }],
  ops: [{ table: "notes.pages", intent: "insert", set: { text } }],
});
const rows = async (): Promise<Loose[]> => (await op("query", { table: "notes.pages" })).rows;

beforeAll(async () => {
  const home = join(root, "home");
  await initLocalHome({ home, backend, lock: noLock, now: NOW });
  const r = await openLocalTenant({ home, backend, now: () => NOW });
  if (!r.ok) throw new Error(r.failure);
  t = r.tenant;
  keys = await CursorKeys.open(home, NOW);
  const made = (await schemaDraft(
    t.store,
    { ...localUserContext(t, { now: NOW }), task: "setup" },
    {
      document: { slot: "notes", base_version: null, timezone: "UTC", tables: [PAGES] },
    } as never,
  )) as unknown as { slot_id: string };
  slotId = made.slot_id;
}, T);

afterAll(async () => {
  await closeLocalTenant(t).catch(() => {});
  rmSync(root, { recursive: true, force: true });
}, T);

describe("an internal error: changed nothing, or not known", () => {
  it(
    "a write whose transaction a database error rolled back: not_applied, and nothing is there",
    async () => {
      const e = await failure(op("write", page("one"), failing({ inWrite: denied })));
      expect(e).toBeInstanceOf(ContractError);
      expect([e.code, e.detail["reason"]]).toEqual(["internal", "not_applied"]);
      expect(e.detail["incident"]).toEqual(expect.any(String));
      expect(await rows()).toEqual([]);
    },
    T,
  );

  it(
    "a write whose COMMIT went unanswered: internal with no reason, its outcome not known",
    async () => {
      const e = await failure(op("write", page("two"), failing({ inWrite: unanswered })));
      expect(e.code).toBe("internal");
      expect(e.detail).not.toHaveProperty("reason");
    },
    T,
  );

  it(
    "a call that committed a write and then failed: internal with no reason",
    async () => {
      const e = await failure(op("write", page("three"), failing({ afterWrite: boom })));
      expect(e.code).toBe("internal");
      expect(e.detail).not.toHaveProperty("reason");
      // It did take effect.
      expect((await rows()).map((r: Loose) => r.values?.text ?? r.text)).toContain("three");
    },
    T,
  );

  it(
    "a read that fails: not_applied",
    async () => {
      const e = await failure(op("catalog", {}, failing({ inRead: boom })));
      expect([e.code, e.detail["reason"]]).toEqual(["internal", "not_applied"]);
    },
    T,
  );

  it(
    "an operation that also writes outside the tenant's store: no reason, though its store committed nothing",
    async () => {
      const e = await failure(
        op("slots.remove", { slot_id: slotId }, failing({ inWrite: denied, inRead: denied })),
      );
      expect(e.code).toBe("internal");
      expect(e.detail).not.toHaveProperty("reason");
    },
    T,
  );

  it(
    "a read's record, written with the read or flushed from the buffer, is not the call's write",
    async () => {
      // On PGlite a read buffers its record, and the flush before a write writes it; on PostgreSQL
      // the read writes it itself (`recordReads`), and there is nothing to flush.
      await op("query", { table: "notes.pages" });
      const seen = await inCommitCount(async (c) => {
        const flushed = await flushLocalReads(t, NOW);
        return { flushed, count: { ...c } };
      });
      if (TEST_BACKEND !== "postgres") expect(seen.flushed).toBeGreaterThan(0);
      expect(seen.count).toEqual({ committed: 0, unknown: false, inFlight: 0 });
    },
    T,
  );

  it("the operations an internal error can be not_applied for: the reads, write and schema_draft", () => {
    expect([...COUNTED_OPERATIONS].sort()).toEqual(
      [...READ_ONLY_OPERATIONS, "write", "schema_draft"].sort(),
    );
    // Each of these also writes outside its tenant's store: never among them.
    for (const o of [
      "resolve",
      "delete",
      "slots.remove",
      "policy.set",
      "connections.issue",
      "connections.update",
      "connections.revoke",
      "artifact.create",
      "artifact.update",
      "artifact.delete",
      "artifact.restore",
    ])
      expect(COUNTED_OPERATIONS.has(o as never), o).toBe(false);
  });

  it.skipIf(TEST_BACKEND === "postgres")(
    "PGlite: a COMMIT that went through, then an error back from it: not not_applied, and the row is there",
    async () => {
      // The DB Worker commits, and its answer comes back as an error that is not worker_failed (a
      // commit record written, the call told otherwise): the store marks it in doubt.
      // The read buffer flushed first: else the write's own flush would meet the error first, and
      // the write would not run at all.
      await flushLocalReads(t, NOW);
      const store = t.store as unknown as {
        _call: (request: { kind: string }) => Promise<unknown>;
      };
      const original = store._call;
      store._call = async function (this: unknown, request: { kind: string }) {
        const r = await original.call(this, request);
        if (request.kind === "commit") {
          throw Object.assign(new Error("an answer that did not come back"), {
            code: "query_failed",
          });
        }
        return r;
      };
      let e: ContractError;
      try {
        e = await failure(op("write", page("committed")));
      } finally {
        store._call = original;
      }
      expect(e.code).toBe("internal");
      expect(e.detail).not.toHaveProperty("reason");
      expect((await rows()).map((r: Loose) => r.values?.text ?? r.text)).toContain("committed");
    },
    T,
  );

  it(
    "only an internal error is given the reason: another refusal of a call that changed nothing keeps its own",
    async () => {
      // A refusal with no reason of its own, met by a read that committed nothing.
      const refusal = () =>
        new ContractError("insufficient_scope", "not this connection's", {
          required_scope: "saveslot.write",
        }) as unknown as Error;
      const e = await failure(op("catalog", {}, failing({ inRead: refusal })));
      expect(e.code).toBe("insufficient_scope");
      expect(e.detail).not.toHaveProperty("reason");
      // One with its own reason keeps it.
      const bad = await failure(op("write", { sv: 1, ops: "not a list" }));
      expect(bad.code).not.toBe("internal");
      expect(bad.detail["reason"]).not.toBe("not_applied");
    },
    T,
  );

  it(
    "a count refused as nested leaves nothing behind: the next call counts its own commit",
    async () => {
      // A call made inside another count is refused before it runs.
      const refused = await inCommitCount(async () => op("query", { table: "notes.pages" })).then(
        () => undefined,
        (e: unknown) => e,
      );
      expect(String(refused)).toContain("does not nest");
      // The next call commits, then fails: its commit is counted in a count of its own, so the
      // outcome is not said to be nothing. (The store wrapped, its read buffer apart: no flush.)
      const e = await failure(op("write", page("after a refusal"), failing({ afterWrite: boom })));
      expect(e.code).toBe("internal");
      expect(e.detail).not.toHaveProperty("reason");
      // And one that changes nothing is said so.
      const read = await failure(op("catalog", {}, failing({ inRead: boom })));
      expect([read.code, read.detail["reason"]]).toEqual(["internal", "not_applied"]);
    },
    T,
  );
});
