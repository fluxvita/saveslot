// The deletions overdue for physical erasure (02-architecture §7 «Physical erasure on time»; 06-cli
// `saveslot status`, `saveslot doctor`): `deletions.overdue` (`GET /v1/deletions/overdue`), the user
// session's, read without a read record, each its kind, its ID, its due time and no slot name; not
// in `/health`, which anyone may read. Not in this version (07-scope-v1 §7): the service answers
// `not_in_this_version` until whole-slot deletion is open. A whole slot's deletion past its due time
// stays pending in this version (its execution is not built), so it is the overdue deletion here.
// Fictional data.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  authenticate,
  ContractError,
  Credentials,
  CursorKeys,
  initLocalHome,
  kernelCall,
  localServedTenant,
  type Principal,
  runOperation,
  sessionFile,
} from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { slotDeletionEntriesForTests } from "../../store-pglite/src/testing/slot-deletion-entries.fixture.ts";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { LEDGER } from "./contract-suite.fixture.ts";
import { overdueFindings } from "./doctor.ts";
import { homeTemplate } from "./home-copy.fixture.ts";
import { httpDriver } from "./http-driver.fixture.ts";
import { health, localRequest } from "./local-request.ts";
import { overdueDeletionsOf } from "./probes.ts";
import { runService, socketFile } from "./service.ts";
import { overdueLine, TEXTS } from "./texts.ts";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const root = mkdtempSync(join(tmpdir(), "ssd-overdue-"));
let n = 0;
let was = false;
beforeAll(() => {
  was = slotDeletionEntriesForTests(true);
});
afterAll(() => {
  slotDeletionEntriesForTests(was);
  rmSync(root, { recursive: true, force: true });
});

const CONFIRMED = Date.parse("2099-11-10T09:00:00.000Z");
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

const template = homeTemplate(join(root, "template"), (home) =>
  initLocalHome({
    home,
    backend: testBackend(),
    lock: osFileLock,
    now: "2026-11-01T00:00:00.000Z",
  }),
);

/**
 * A service on a home of its own, on the clock `at()`, with a slot whose whole deletion the user has
 * confirmed (through the service, as the step that opens it will call it); `op` calls an operation
 * as `who` (the user by default), the switch on or not.
 */
async function withConfirmed(at: () => string, confirm = true) {
  const home = await template.copy(join(root, String(n++)));
  const session = readFileSync(sessionFile(home), "utf8").trim();
  const s = await runService({ home, version: "t", signals: false, readsFlushMs: 50, clock: at });
  const call = httpDriver(() => home);
  await call(session, "schema_draft" as never, { document: LEDGER } as never);
  const t = s.tenant;
  if (t === undefined) throw new Error("no tenant");
  const credentials = await Credentials.load(home);
  const cursors = await CursorKeys.open(home);
  const principal = async (token: string) => {
    const p = await authenticate({ credentials, tenant: t, authorization: `Bearer ${token}` });
    if (!("kind" in p)) throw new Error(p.reason);
    return p;
  };
  const user = await principal(session);
  const op = async (
    operation: string,
    body: unknown,
    o: { who?: Principal; open?: boolean; only?: "deletion" } = {},
  ): Promise<Record<string, unknown>> => {
    try {
      return (await runOperation({
        tenant: localServedTenant(t, credentials),
        cursors,
        operation: operation as never,
        call: kernelCall({
          principal: o.who ?? user,
          tenant: t,
          operation: operation as never,
          body,
          now: at(),
          windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
          cursors,
        }),
        warn: () => {},
        ...(o.only !== undefined ? { onlyType: o.only } : {}),
        ...(o.open !== false ? { wholeSlotDeletion: true as const } : {}),
      })) as Record<string, unknown>;
    } catch (e) {
      if (e instanceof ContractError) return { refused: e.code, ...e.detail };
      throw e;
    }
  };
  const slot = (
    await t.store.read((tx) =>
      tx.query<{ id: string }>("SELECT id FROM slots WHERE name = 'ledger'"),
    )
  ).rows[0]?.id as string;
  if (!confirm)
    return { s, home, session, deletion: { id: "", expires_at: "" }, op, principal, call, slot };
  const preview = await op("deletion_preview", { kind: "slot", slot_id: slot });
  const receipt = await op("delete", { confirm: preview["confirm"] });
  const deletion = receipt["deletion"] as { id: string; expires_at: string };
  return { s, home, session, deletion, op, principal, call, slot };
}

describe("deletions.overdue (GET /v1/deletions/overdue)", () => {
  it("the user session, the switch on: none within the grace period; past it, the deletion with its kind and due time, no slot name", async () => {
    let at = CONFIRMED;
    const { s, deletion, op } = await withConfirmed(() => iso(at));
    try {
      expect(await op("deletions.overdue", {})).toEqual({ deletions: [] });
      at = Date.parse(deletion.expires_at) + DAY;
      const r = await op("deletions.overdue", {});
      expect(r).toEqual({
        deletions: [{ kind: "slot", deletion: deletion.id, due_at: deletion.expires_at }],
      });
      expect(JSON.stringify(r)).not.toContain("ledger");
      expect(await op("deletions.overdue", { slot: "ledger" })).toMatchObject({
        refused: "invalid_argument",
        param: "slot",
      });
    } finally {
      await s.stop();
    }
  });

  it("a connection: insufficient_scope (user_session); the switch off: not_in_this_version", async () => {
    let at = CONFIRMED;
    const { s, deletion, op, principal } = await withConfirmed(() => iso(at));
    try {
      at = Date.parse(deletion.expires_at) + DAY;
      const issued = await op("connections.issue", { name: "desk" });
      const desk = await principal(issued["token"] as string);
      expect(await op("deletions.overdue", {}, { who: desk })).toEqual({
        refused: "insufficient_scope",
        required_scope: "user_session",
      });
      expect(await op("deletions.overdue", {}, { open: false })).toEqual({
        refused: "not_in_this_version",
        reason: "operation",
      });
    } finally {
      await s.stop();
    }
  });

  it("over HTTP in this version: /health says nothing of it; the route answers not_in_this_version; status and doctor read none", async () => {
    let at = CONFIRMED;
    const { s, home, deletion, session } = await withConfirmed(() => iso(at));
    try {
      at = Date.parse(deletion.expires_at) + DAY;
      const h = await health(socketFile(home));
      expect(h?.state).toBe("ready");
      expect(JSON.stringify(h)).not.toContain(deletion.id);
      expect(JSON.stringify(h)).not.toContain("overdue");
      expect(await overdueDeletionsOf(home)).toBeUndefined();
      // The route itself, not a 404 or a 400 of the one taking a deletion's ID: 501, the code.
      const a = await localRequest({
        socketPath: socketFile(home),
        method: "GET",
        path: "/v1/deletions/overdue",
        headers: { authorization: `Bearer ${session}`, accept: "application/json" },
        timeoutMs: 10_000,
      });
      expect([a.status, JSON.parse(a.body.toString("utf8")).error]).toMatchObject([
        501,
        { code: "not_in_this_version", reason: "operation" },
      ]);
    } finally {
      await s.stop();
    }
  });
});

describe("no read record (02-architecture K10: the deletion register is no rows, versions or source text)", () => {
  it("deletions.overdue, slots.list_deletions, slots.deletion_status, log.end and connections.list: reads.list unchanged; a read of rows adds to it", async () => {
    const { s, op, slot } = await withConfirmed(() => iso(CONFIRMED), false);
    try {
      const count = async () => {
        // Past the read buffer's flush (readsFlushMs 50).
        await new Promise((r) => setTimeout(r, 200));
        return ((await op("reads.list", {}))["reads"] as unknown[]).length;
      };
      const before = await count();
      expect(await op("deletions.overdue", {})).toEqual({ deletions: [] });
      await op("log.end", {});
      await op("connections.list", {});
      expect(await count()).toBe(before);
      // The count does move: a read of rows is recorded.
      // A row there and read back: a read of rows, which is recorded (not a refusal, not an empty
      // answer that could come from anything).
      expect(
        await op("write", {
          sv: 1,
          evidence: [{ kind: "user_message", text: "lunch" }],
          ops: [
            {
              table: "ledger.expenses",
              intent: "insert",
              set: { date: "2026-11-01", note: "lunch" },
            },
          ],
        }),
      ).not.toHaveProperty("refused");
      const written = await count();
      const q = await op("query", { table: "ledger.expenses" });
      expect((q["rows"] as unknown[]).length).toBe(1);
      expect(await count()).toBeGreaterThan(written);
      // A whole slot's deletion confirmed, then listed and looked up by its ID (`GET
      // /v1/deletions/{id}`: `slots.deletion_status`): nothing recorded either.
      const preview = await op("deletion_preview", { kind: "slot", slot_id: slot });
      const id = (
        (await op("delete", { confirm: preview["confirm"] }))["deletion"] as { id: string }
      ).id;
      const confirmed = await count();
      expect(await op("slots.list_deletions", { kind: "slot" })).toMatchObject({
        deletions: [{ deletion: id, state: "pending" }],
      });
      expect(await op("pending", { id }, { only: "deletion" })).toMatchObject({
        kind: "slot",
        deletion: id,
      });
      expect(await count()).toBe(confirmed);
    } finally {
      await s.stop();
    }
  });
});

describe("how status and doctor show them", () => {
  const D = {
    kind: "slot" as const,
    deletion: `pi_${"8".repeat(16)}`,
    due_at: "2026-12-01T09:00:00.000Z",
  };

  it("a line each: its kind, its ID, its due time and how long past it", () => {
    expect(overdueLine(D, "2026-12-01T09:42:00.000Z")).toBe(
      `whole-slot deletion ${D.deletion} overdue for physical erasure: due 2026-12-01T09:00:00.000Z, 42 min past it (tried again)`,
    );
    expect(overdueLine({ ...D, kind: "privacy" }, "2026-12-02T12:00:00.000Z")).toMatch(
      /^deletion pi_8{16} overdue for physical erasure: due .*, 27 h past it/,
    );
    expect(overdueLine(D, "2026-12-10T09:00:00.000Z")).toContain("9 days past it");
  });

  it("doctor: a reminder each, not a failure; nothing when there are none", () => {
    expect(overdueFindings([D], "2026-12-01T09:42:00.000Z")).toEqual([
      { verdict: "remind", item: "overdue", says: overdueLine(D, "2026-12-01T09:42:00.000Z") },
    ]);
    expect(overdueFindings(undefined, "2026-12-01T09:42:00.000Z")).toEqual([]);
  });

  it("status: a line each, only when there are some", () => {
    const base = {
      state: "ready",
      reason: undefined,
      upgrade: undefined,
      version: "1.0.0",
      mine: "1.0.0",
      pid: 7,
      since: "2026-12-05T07:00:00.000Z",
      home: "/h",
      data: "/d",
      socket: "/s",
      pending: 0,
      lock: true,
      behindMs: undefined,
      logEnd: undefined,
    };
    const now = "2026-12-01T09:42:00.000Z";
    expect(TEXTS.status({ ...base, overdue: { deletions: [D], now } })).toContain(
      `  overdue   ${overdueLine(D, now)}`,
    );
    expect(TEXTS.status(base)).not.toContain("overdue");
  });
});
