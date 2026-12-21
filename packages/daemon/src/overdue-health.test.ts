// The deletions overdue for physical erasure, as the local service's `/health` gives them and
// `saveslot status` and `saveslot doctor` show them (02-architecture §7 «Physical erasure on time»;
// 06-cli `saveslot status`): read in the service process after each due-time run, not through a
// session and not recorded as a read; each its kind, its ID, its due time, how long past it; no slot
// name. Not in this version (07-scope-v1 §7): only while whole-slot deletion is open, which no
// surface sets yet. A whole slot's deletion past its due time stays pending in this version (its
// execution is not built), so it is the overdue deletion here. Fictional data.

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  authenticate,
  Credentials,
  CursorKeys,
  initLocalHome,
  kernelCall,
  localServedTenant,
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
import { health } from "./local-request.ts";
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
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
 * confirmed (through the service, as the step that opens it will call it): the deletion and when it
 * is due.
 */
async function withConfirmed(open: boolean, at: () => string, dueDeletionsMs = 100) {
  const home = await template.copy(join(root, String(n++)));
  const session = readFileSync(sessionFile(home), "utf8").trim();
  const s = await runService({
    home,
    version: "t",
    signals: false,
    readsFlushMs: 50,
    dueDeletionsMs,
    clock: at,
    ...(open ? { wholeSlotDeletion: true as const } : {}),
  });
  const call = httpDriver(() => home);
  await call(session, "schema_draft" as never, { document: LEDGER } as never);
  const t = s.tenant;
  if (t === undefined) throw new Error("no tenant");
  const credentials = await Credentials.load(home);
  const cursors = await CursorKeys.open(home);
  const user = await authenticate({ credentials, tenant: t, authorization: `Bearer ${session}` });
  if (!("kind" in user)) throw new Error(user.reason);
  const op = async (operation: string, body: unknown) =>
    (await runOperation({
      tenant: localServedTenant(t, credentials),
      cursors,
      operation: operation as never,
      call: kernelCall({
        principal: user,
        tenant: t,
        operation: operation as never,
        body,
        now: at(),
        windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
        cursors,
      }),
      warn: () => {},
      wholeSlotDeletion: true,
    })) as Record<string, unknown>;
  const slot = (
    await t.store.read((tx) =>
      tx.query<{ id: string }>("SELECT id FROM slots WHERE name = 'ledger'"),
    )
  ).rows[0]?.id as string;
  const preview = await op("deletion_preview", { kind: "slot", slot_id: slot });
  const receipt = await op("delete", { confirm: preview["confirm"] });
  const deletion = receipt["deletion"] as { id: string; expires_at: string };
  return { s, home, deletion };
}

describe("the deletions overdue, in /health (02-architecture §7)", () => {
  it("whole-slot deletion open: once past its due time, the deletion with its kind and due time, no slot name", async () => {
    let at = CONFIRMED;
    const { s, home, deletion } = await withConfirmed(true, () => iso(at));
    try {
      // Within the grace period: none.
      await sleep(400);
      expect((await health(socketFile(home)))?.overdue_deletions).toBeUndefined();
      at = Date.parse(deletion.expires_at) + DAY;
      let got: unknown;
      for (let i = 0; i < 100 && got === undefined; i++) {
        await sleep(50);
        got = (await health(socketFile(home)))?.overdue_deletions;
      }
      expect(got).toEqual([{ kind: "slot", deletion: deletion.id, due_at: deletion.expires_at }]);
      expect(JSON.stringify(got)).not.toContain("ledger");
    } finally {
      await s.stop();
    }
  });

  it("not open (this version): none, the same deletion past its due time all the same", async () => {
    let at = CONFIRMED;
    const { s, home, deletion } = await withConfirmed(false, () => iso(at));
    try {
      at = Date.parse(deletion.expires_at) + DAY;
      await sleep(600);
      const h = await health(socketFile(home));
      expect(h?.state).toBe("ready");
      expect(h?.overdue_deletions).toBeUndefined();
    } finally {
      await s.stop();
    }
  });
});

describe("as the service starts, before its first due-time run", () => {
  it("a deletion overdue when the service starts: in /health once it is ready, with no run of the timer yet", async () => {
    let at = CONFIRMED;
    const first = await withConfirmed(true, () => iso(at), 1_000_000_000);
    await first.s.stop();
    at = Date.parse(first.deletion.expires_at) + DAY;
    // The timer's first run a long way off: only the opening's own catching up has run.
    const s = await runService({
      home: first.home,
      version: "t",
      signals: false,
      readsFlushMs: 50,
      dueDeletionsMs: 1_000_000_000,
      clock: () => iso(at),
      wholeSlotDeletion: true,
    });
    try {
      let got: unknown;
      for (let i = 0; i < 60 && got === undefined; i++) {
        got = (await health(socketFile(first.home)))?.overdue_deletions;
        if (got === undefined) await sleep(50);
      }
      expect(got).toEqual([
        { kind: "slot", deletion: first.deletion.id, due_at: first.deletion.expires_at },
      ]);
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
      `whole-slot deletion ${D.deletion} overdue for physical erasure: due 2026-12-01T09:00:00.000Z, 42 min past it (tried again at each run, every minute)`,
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
