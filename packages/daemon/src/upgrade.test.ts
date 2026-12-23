// The local service while the store's storage format is upgraded at its start (02-architecture §8
// «Format versions, export, import and restore»; 06-cli §6.2): `/health` says `starting` with the upgrade and its
// step, the log has each step, a failed upgrade is `upgrade_failed` with its step (kept for
// `status`), `start` waits on while it runs and says each step, and exits 5 when it failed.

import { chmodSync, cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HealthBody } from "@fluxvita/saveslot-server";
import { createLocalHome } from "@fluxvita/saveslot-service/testing";
import type { PgliteBackendOptions } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { failedStart, status, waitReady } from "./commands.ts";
import { health } from "./local-request.ts";
import { lastFailureFile, runService, socketFile } from "./service.ts";
import { TEXTS } from "./texts.ts";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/** An upgrade step as a test gives it (kernel `SqlUpgradeStep`; the daemon does not import the kernel). */
type UpgradeStep = NonNullable<PgliteBackendOptions["formatUpgrade"]>["steps"][number];

/** The kernel's storage format: the one the template home's store is made with. */
let F = 0;
const root = mkdtempSync(join(tmpdir(), "ssu-"));
const template = join(root, "t");
let n = 0;

beforeAll(async () => {
  await createLocalHome(template, testBackend());
  const s = await testBackend().open({ kind: "pglite", dir: join(template, "data") }, {});
  F = s.formatVersion;
  await s.close();
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A copy of the template home, its modes set back as init makes them. */
function home(): string {
  const h = join(root, String(n++));
  cpSync(template, h, { recursive: true });
  chmodSync(h, 0o700);
  chmodSync(join(h, "control"), 0o700);
  for (const f of ["credentials.json", "tenant.json"]) chmodSync(join(h, "control", f), 0o600);
  return h;
}

const step = (from: number, ...statements: string[]): UpgradeStep => ({
  from,
  statements,
});

/**
 * The service on home `h`, its store upgraded to `F + steps.length` by `steps`; `beforeStep`
 * awaited before each step (to hold one).
 */
function upgradingService(
  h: string,
  steps: readonly UpgradeStep[],
  lines: string[],
  beforeStep?: (from: number) => Promise<void>,
) {
  return runService({
    home: h,
    version: "t",
    signals: false,
    log: (l) => lines.push(l),
    testing: {
      backend: (o) =>
        testBackend({
          ...o,
          formatUpgrade: {
            format: F + steps.length,
            steps,
            ...(beforeStep !== undefined ? { beforeStep } : {}),
          },
        }),
    },
  });
}

/**
 * Waits until `seen` gives something, asking again every 25 ms, at most `limitMs` (a bound for a
 * test gone wrong, not a guess at how long the thing takes): what it gave, or undefined.
 */
async function until<T>(
  seen: () => Promise<T | undefined>,
  limitMs = 60_000,
): Promise<T | undefined> {
  const end = Date.now() + limitMs;
  for (;;) {
    const v = await seen();
    if (v !== undefined) return v;
    if (Date.now() > end) return undefined;
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe("the service", () => {
  it("while it upgrades: /health says starting, with the upgrade and its step; then ready, without", async () => {
    const h = home();
    const lines: string[] = [];
    // The second step held until /health has been seen at it.
    let release: () => void = () => {};
    const held = new Promise<void>((r) => {
      release = r;
    });
    const running = upgradingService(
      h,
      [step(F, "CREATE TABLE up_a (x int)"), step(F + 1, "CREATE TABLE up_b (x int)")],
      lines,
      async (from) => {
        if (from === F + 1) await held;
      },
    );
    const seen = await until(async () => {
      const b = await health(socketFile(h), 2000);
      return b?.upgrade?.step === `${F + 1}->${F + 2}` ? b : undefined;
    });
    release();
    expect(seen).toMatchObject({
      state: "starting",
      upgrade: { from: F, to: F + 2, step: `${F + 1}->${F + 2}` },
    });
    const s = await running;
    try {
      expect(s.state).toBe("ready");
      const after = await health(socketFile(h));
      expect(after?.state).toBe("ready");
      expect(after?.upgrade).toBeUndefined();
      const events = lines.map((l) => l.split(" ")[1]);
      expect(events.filter((e) => e?.startsWith("upgrad"))).toEqual([
        "upgrading",
        "upgrade_backup",
        "upgrade_backup_made",
        "upgrade_step",
        "upgrade_step",
        "upgraded",
      ]);
    } finally {
      await s.stop();
    }
  });

  it("an upgrade that fails: upgrade_failed, the step on /health, in the log (with SQLSTATE, not the message) and for status", async () => {
    const h = home();
    const lines: string[] = [];
    const s = await upgradingService(h, [step(F, "SELECT 1/0")], lines);
    expect([s.state, s.reason]).toEqual(["failed", "upgrade_failed"]);
    const b = await health(socketFile(h));
    expect(b).toMatchObject({
      state: "failed",
      reason: "upgrade_failed",
      upgrade: { from: F, to: F + 1, step: `${F}->${F + 1}` },
    });
    const failed = lines.find((l) => l.split(" ")[1] === "failed");
    expect(failed).toContain(`reason=upgrade_failed step=${F}->${F + 1} sql_state=22012`);
    expect(failed).not.toContain("division");
    await s.stop();
    expect(JSON.parse(readFileSync(lastFailureFile(h), "utf8"))).toMatchObject({
      reason: "upgrade_failed",
      step: `${F}->${F + 1}`,
    });
    const out: string[] = [];
    expect(await status(h, { out: (l) => out.push(l), err: () => {} })).toBe(7);
    expect(out.join("\n")).toContain(`upgrade_failed at step ${F}->${F + 1}`);
  });
});

describe("start", () => {
  it("a failed upgrade is 5, as a store of another format; another failure 7", () => {
    const h = (reason: string, upgrade?: HealthBody["upgrade"]): HealthBody => ({
      state: "failed",
      reason,
      version: "t",
      pid: 1,
      since: "2026-11-26T00:00:00Z",
      ...(upgrade !== undefined ? { upgrade } : {}),
    });
    expect(failedStart(h("upgrade_failed", { from: 5, to: 6, step: "5->6" }))).toEqual({
      text: TEXTS.startUpgradeFailed("5->6"),
      code: 5,
    });
    // The backup before the first step: not a step that failed in the database.
    const backup = h("upgrade_failed", { from: 7, to: 8, step: "backup" });
    expect(failedStart(backup)).toEqual({ text: TEXTS.startUpgradeBackupFailed(), code: 5 });
    const dir = "/home/ana/.saveslot.format-7-backup";
    const said = (why: string, code?: string) => {
      const f = failedStart(backup, { why, dir, ...(code !== undefined ? { code } : {}) });
      expect(f.code).toBe(5);
      expect(f.text).toContain("Nothing was upgraded, and your data was not changed.");
      expect(f.text).toContain("run saveslot start again");
      expect(f.text).not.toContain("cannot upgrade the store");
      return f.text;
    };
    expect(said("no_space")).toContain("There is not enough free disk space.");
    expect(said("copy_failed", "ENOSPC")).toContain("The disk filled up");
    for (const code of ["EACCES", "EPERM", "EROFS"])
      expect(said("copy_failed", code)).toContain(
        `no permission for it (${code}). The backup goes to ${dir}: check that you can write in /home/ana,`,
      );
    expect(said("copy_failed", "EIO")).toContain(`Copying the data to ${dir} failed (EIO).`);
    expect(said("backup_differs")).toContain(`There is a backup at ${dir} already`);
    expect(said("backup_differs")).toContain("Move it to another place (do not delete it");
    expect(said("link")).toContain("There is a symbolic link");
    // Without a backup the upgrade still needs its own space: said where space is the cause, or may be.
    const space = "it still needs about three times the size of the data directory free";
    for (const t of [
      said("no_space"),
      said("copy_failed", "ENOSPC"),
      said("copy_failed", "EDQUOT"),
      TEXTS.startUpgradeBackupFailed(),
    ])
      expect(t).toContain(space);
    for (const t of [said("backup_differs"), said("link"), said("copy_failed", "EACCES")]) {
      expect(t).toContain("--no-upgrade-backup");
      expect(t).not.toContain(space);
    }
    // A cause this version does not know: every cause, as the log names them.
    expect(said("other")).toBe(TEXTS.startUpgradeBackupFailed());
    expect(failedStart(h("format_too_old")).code).toBe(5);
    expect(failedStart(h("format_too_new")).code).toBe(5);
    expect(failedStart(h("anchor_too_new"))).toEqual({ text: TEXTS.startAnchorTooNew, code: 5 });
    expect(failedStart(h("internal")).code).toBe(7);
  });

  describe("the wait for ready, against a stand-in /health", () => {
    let server: Server;
    const socket = join(root, "w.sock");
    /** What /health answers. */
    let body: HealthBody = { state: "starting", version: "t", pid: 1, since: "x" };
    beforeAll(async () => {
      server = createServer((_req, res) => {
        res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
      });
      await new Promise<void>((r) => server.listen(socket, r));
    });
    afterAll(async () => {
      server.closeAllConnections();
      await new Promise((r) => server.close(r));
    });

    const starting: HealthBody = { state: "starting", version: "t", pid: 1, since: "x" };
    const upgrading = (s: string): HealthBody => ({
      ...starting,
      upgrade: { from: 5, to: 7, step: s },
    });

    it("upgrading for longer than the wait, the backup too: waited on, each step told once; ready after", async () => {
      body = upgrading("backup");
      const told: (string | undefined)[] = [];
      const begun = Date.now();
      const waited = waitReady(socket, () => false, undefined, {
        waitMs: 300,
        upgrading: (u) => told.push(u.step),
      });
      // Each step past the 300 ms wait, and told before the next: the wait goes on through it.
      const pastWait = (n: number) => async () =>
        told.length === n && Date.now() - begun > 300 * n + 300 ? true : undefined;
      expect(await until(pastWait(1))).toBe(true);
      body = upgrading("5->6");
      expect(await until(pastWait(2))).toBe(true);
      body = upgrading("6->7");
      expect(await until(pastWait(3))).toBe(true);
      body = { ...starting, state: "ready" };
      expect(await waited).toMatchObject({ state: "ready" });
      expect(told).toEqual(["backup", "5->6", "6->7"]);
    });

    it("starting without an upgrade for longer than the wait: the time is up", async () => {
      body = starting;
      expect(await waitReady(socket, () => false, undefined, { waitMs: 300 })).toBe("timeout");
    });

    it("untilUpgrading (the MCP bridge's start): it ends at the upgrade", async () => {
      for (const at of ["backup", "5->6"]) {
        body = upgrading(at);
        expect(
          await waitReady(socket, () => false, undefined, { waitMs: 300, untilUpgrading: true }),
        ).toBe("upgrading");
      }
    });
  });
});
