// The local service carries out the privacy deletions that fell due (02-architecture «Background tasks»,
// «Physical erasure on time», §4 `openTenant` step 5; 03-deletion «Cancelling a deletion and the grace period»): by its timer (option
// `dueDeletionsMs`) while it runs, and on opening, before it serves, for what fell due while it was
// not running. "Now" is the service's clock. A deletion carried out adds its tombstone to the log.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLocalHome, sessionFile } from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, describe, expect, it, vi } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { LEDGER } from "./contract-suite.fixture.ts";
import { homeTemplate } from "./home-copy.fixture.ts";
import { httpDriver } from "./http-driver.fixture.ts";
import { runService } from "./service.ts";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const root = mkdtempSync(join(tmpdir(), "ssd-due-"));
let n = 0;
afterAll(() => rmSync(root, { recursive: true, force: true }));

// Far ahead of the real clock: a service that read the real time instead of its clock finds nothing due.
const CONFIRMED = Date.parse("2099-11-10T09:00:00.000Z");
const HOUR = 3_600_000;
const iso = (ms: number) => new Date(ms).toISOString();

const template = homeTemplate(join(root, "template"), (home) =>
  initLocalHome({
    home,
    backend: testBackend(),
    lock: osFileLock,
    now: "2026-11-01T00:00:00.000Z",
  }),
);

/** A home of its own, as `saveslot init` makes it; with its user session. */
async function newHome(): Promise<{ home: string; session: string }> {
  const home = await template.copy(join(root, String(n++)));
  return { home, session: readFileSync(sessionFile(home), "utf8").trim() };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => Promise<boolean>): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (await ok()) return;
    await sleep(50);
  }
  expect(await ok()).toBe(true);
}

/** The service at `home` on the clock `at()`, its log lines kept. */
const start = (home: string, at: () => string, dueDeletionsMs: number, lines: string[] = []) =>
  runService({
    home,
    version: "t",
    signals: false,
    readsFlushMs: 50,
    dueDeletionsMs,
    clock: at,
    log: (l) => lines.push(l),
  });

/**
 * How far the residue clean-up got (02-architecture §7 «Physical erasure on time»): the last tombstone it
 * was done after, 0 when none was.
 */
async function residueProgress(s: Awaited<ReturnType<typeof start>>): Promise<number> {
  const r = await s.tenant?.store.read((tx) =>
    tx.query<{ seq: string | number }>(
      "SELECT tombstone_seq AS seq FROM residue_progress WHERE id = 1",
    ),
  );
  return r?.rows[0] === undefined ? 0 : Number(r.rows[0].seq);
}

/** One lunch-like row said and its words confirmed for deletion at the clock; returns the call driver. */
async function confirmDeletion(home: string, session: string) {
  const call = httpDriver(() => home);
  const result = async (op: string, params: unknown) =>
    ((await call(session, op as never, params as never)) as { result: Record<string, unknown> })
      .result;
  await result("schema_draft", { document: LEDGER });
  await result("write", {
    sv: 1,
    evidence: [{ kind: "user_message", text: "a taxi ride the user wants forgotten" }],
    ops: [{ intent: "insert", table: "ledger.expenses", set: { date: "2026-11-16" } }],
  });
  const source = ((await result("sources", { slot: "ledger" }))["sources"] as { id: string }[])[0]
    ?.id as string;
  const preview = await result("deletion_preview", { kind: "privacy", sources: [source] });
  await result("delete", { confirm: preview["confirm"] });
  /** The log's end: a tombstone appended moves it. */
  const end = async () => Number((await result("log.end", {}))["seq"]);
  return { end };
}

describe("the local service carries out the deletions that fell due", () => {
  it("the timer: a deletion confirmed, the clock moved past its due time, carried out while the service runs", async () => {
    const { home, session } = await newHome();
    let at = CONFIRMED;
    const lines: string[] = [];
    const s = await start(home, () => iso(at), 100, lines);
    try {
      const { end } = await confirmDeletion(home, session);
      const confirmedEnd = await end();
      // Within the grace period (one second before it ends): the timer runs and does nothing.
      at = CONFIRMED + 24 * HOUR - 1_000;
      await sleep(500);
      expect(await end()).toBe(confirmedEnd);
      at = CONFIRMED + 24 * HOUR;
      await until(async () => (await end()) > confirmedEnd);
      expect(await end()).toBe(confirmedEnd + 1);
      expect(lines.filter((l) => l.includes(" deletion_overdue"))).toEqual([]);
      // The residue clean-up after it, done up to its tombstone.
      await until(async () => (await residueProgress(s)) === confirmedEnd + 1);
      expect(lines.filter((l) => l.includes(" residue_cleanup_"))).toEqual([]);
    } finally {
      await s.stop();
    }
  });

  it("opening: a deletion that fell due while the service was not running is carried out before it serves", async () => {
    const { home, session } = await newHome();
    let at = CONFIRMED;
    // The timer is as good as off (an hour): only the opening can carry it out.
    const first = await start(home, () => iso(at), 3_600_000);
    let confirmedEnd: number;
    try {
      confirmedEnd = (await confirmDeletion(home, session).then((c) => c.end())) as number;
    } finally {
      await first.stop();
    }
    at = CONFIRMED + 30 * HOUR;
    const lines: string[] = [];
    const second = await start(home, () => iso(at), 3_600_000, lines);
    try {
      expect(second.state).toBe("ready");
      const call = httpDriver(() => home);
      const r = (await call(session, "log.end", {} as never)) as { result: { seq: number } };
      expect(r.result.seq).toBe(confirmedEnd + 1);
      expect(lines.filter((l) => l.includes(" deletion_overdue"))).toEqual([]);
      // The residue clean-up after the opening's tombstone.
      await until(async () => (await residueProgress(second)) === confirmedEnd + 1);
    } finally {
      await second.stop();
    }
  });

  // 03-deletion «A held deletion»: the key as a later release writes it, by hand into the file.
  it("a held deletion past its due time: the service opens, takes writes and leaves it alone, by the timer and on opening; carried out at heldUntil", async () => {
    const { home, session } = await newHome();
    let at = CONFIRMED;
    const first = await start(home, () => iso(at), 3_600_000);
    try {
      await confirmDeletion(home, session);
    } finally {
      await first.stop();
    }
    const file = join(home, "control", "anchor.json");
    type File = { tenants: Record<string, { deletions: Record<string, unknown>[] }> };
    const entry = (change?: (e: Record<string, unknown>) => void) => {
      const v = JSON.parse(readFileSync(file, "utf8")) as File;
      const e = Object.values(v.tenants)[0]?.deletions[0];
      if (e === undefined) throw new Error("no registry entry");
      if (change !== undefined) {
        change(e);
        writeFileSync(file, `${JSON.stringify(v)}\n`);
      }
      return e;
    };
    const held = CONFIRMED + 8 * 24 * HOUR;
    entry((e) => {
      e["heldUntil"] = iso(held);
    });
    at = CONFIRMED + 30 * HOUR;
    const lines: string[] = [];
    const call = httpDriver(() => home);
    for (const time of [CONFIRMED + 30 * HOUR, held - 1_000]) {
      at = time;
      const s = await start(home, () => iso(at), 100, lines);
      try {
        expect(s.state).toBe("ready");
        const w = (await call(session, "write", {
          sv: 1,
          evidence: [{ kind: "user_message", text: `a bus ride at ${iso(time)}` }],
          ops: [{ intent: "insert", table: "ledger.expenses", set: { date: "2026-11-17" } }],
        } as never)) as { result?: unknown };
        expect(w.result).toBeDefined();
        await sleep(500);
        expect(entry()).toMatchObject({ state: "pending", heldUntil: iso(held) });
      } finally {
        await s.stop();
      }
    }
    expect(lines.filter((l) => l.includes(" deletion_overdue"))).toEqual([]);
    at = held;
    const last = await start(home, () => iso(at), 3_600_000);
    try {
      expect(last.state).toBe("ready");
      expect(entry()["state"]).toBe("executed");
      expect(entry()).not.toHaveProperty("heldUntil");
    } finally {
      await last.stop();
    }
  });

  it("opening before the due time carries nothing out", async () => {
    const { home, session } = await newHome();
    let at = CONFIRMED;
    const first = await start(home, () => iso(at), 3_600_000);
    let confirmedEnd: number;
    try {
      confirmedEnd = (await confirmDeletion(home, session).then((c) => c.end())) as number;
    } finally {
      await first.stop();
    }
    at = CONFIRMED + 23 * HOUR;
    const second = await start(home, () => iso(at), 3_600_000);
    try {
      const call = httpDriver(() => home);
      const r = (await call(session, "log.end", {} as never)) as { result: { seq: number } };
      expect(r.result.seq).toBe(confirmedEnd);
    } finally {
      await second.stop();
    }
  });
});
