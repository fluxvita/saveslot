// `saveslot start` (06-cli §3 step 3, §6.2) where it meets another process starting at the same
// moment, and a home it cannot use: it waits for the other, and it never throws.

import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLocalHome, upgradeBackupDir } from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { init, start, status, stop } from "./commands.ts";
import { unpackLocalSample } from "./format-sample.fixture.ts";
import { CURRENT_FORMAT, REPO, SAMPLES_DIR } from "./format-sample-paths.fixture.ts";
import { homeTemplate } from "./home-copy.fixture.ts";
import { health } from "./local-request.ts";
import { daemonVersion } from "./main.ts";
import { lastFailureFile, lockDir, pidFile, runDir, runService, socketFile } from "./service.ts";
import { TEXTS } from "./texts.ts";

/** Running as root, whom the permission bits do not bind (see the case that uses it). */
const AS_ROOT = process.getuid?.() === 0;

const T = 120_000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const roots: string[] = [];
// Each home holds a store (some 40 MB in a thousand files) and the removal is synchronous: under the
// load of the whole suite it can take longer than the default hook timeout.
afterAll(() => {
  for (const r of roots) {
    try {
      chmodSync(join(r, "home", "control"), 0o700);
    } catch {}
    rmSync(r, { recursive: true, force: true });
  }
}, T);

/** A home as `saveslot init` makes it, made once; each case takes a copy (home-copy.fixture.ts). */
const templateRoot = mkdtempSync(join(tmpdir(), "saveslot-start-"));
roots.push(templateRoot);
const template = homeTemplate(join(templateRoot, "home"), (home) =>
  initLocalHome({
    home,
    backend: testBackend(),
    lock: osFileLock,
    now: new Date().toISOString(),
  }),
);

async function freshHome(): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), "saveslot-start-"));
  roots.push(root);
  return used(await template.copy(join(root, "home")));
}

/** The homes the case in progress used: a service still on one when the case ends is stopped. */
let homes: string[] = [];
const used = (home: string): string => {
  homes.push(home);
  return home;
};

/** Whether a process holds the home's lock: a service running, or still starting. */
async function lockHeld(home: string): Promise<boolean> {
  try {
    await (await osFileLock.acquire(lockDir(home))).release();
    return false;
  } catch (e) {
    // No lock to be had at all (`run/` a file, the home not a directory): nothing holds it.
    return (e as { code?: string }).code === "store_locked";
  }
}

/** The command line of process `pid`; empty when there is none (`ps` exits 1). */
function commandOf(pid: number): string {
  try {
    return execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

/**
 * However a case ended, no service it started outlives it. `stop` signals only a service that
 * answers on its socket; one still starting holds the home's lock without answering, and `stop`
 * leaves it alone (exit 7). A `start` that timed out leaves its service so, recovering
 * (02-architecture §8). That one is killed by the pid in the pid file, written once it holds the
 * lock and before it opens the tenant; only a process that is a service of this home, so that an
 * old pid file never names another process.
 */
afterEach(async () => {
  const left = homes;
  homes = [];
  for (const home of left) {
    if (!(await lockHeld(home))) continue;
    await stop(home, capture().io).catch(() => {});
    const until = Date.now() + 30_000;
    while (await lockHeld(home)) {
      if (Date.now() > until) throw new Error("a service of the case's home is still running");
      const pid = Number(existsSync(pidFile(home)) ? readFileSync(pidFile(home), "utf8") : "");
      if (Number.isInteger(pid) && pid > 0 && commandOf(pid).includes(`--home ${home} `)) {
        process.kill(pid, "SIGKILL");
      }
      await sleep(100);
    }
  }
}, T);

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l) } };
}

describe("start, while another process is starting the service", () => {
  it(
    "its own process loses the home's lock: it waits for the one that has it",
    async () => {
      const home = await freshHome();
      // The other process: holds the lock now, listens only later.
      const held = await osFileLock.acquire(lockDir(home));
      const c = capture();
      let onStarted = 0;
      const started = start(home, c.io, {
        onStarted: () => {
          onStarted += 1;
        },
      });
      // Its own process gives up on the lock (the service logs why) …
      const log = join(runDir(home), "saveslot.log");
      const until = Date.now() + 60_000;
      while (!(existsSync(log) && readFileSync(log, "utf8").includes("already_running"))) {
        if (Date.now() > until) throw new Error("the spawned service did not give up");
        await sleep(50);
      }
      await sleep(500);
      expect(await health(socketFile(home))).toBeUndefined();
      // … and only then does the other start listening.
      await held.release();
      const other = await runService({
        home,
        version: daemonVersion(),
        signals: false,
        log: () => {},
      });
      try {
        expect(await started).toBe(0);
        expect(c.out.join("\n")).toContain(`pid ${process.pid}`);
        // The service answering is the other's: this call did not start it.
        expect(onStarted).toBe(0);
        expect(c.err).toEqual([]);
      } finally {
        await other.stop();
      }
    },
    T,
  );
});

describe("start on a home it cannot use: a code and an exit, never a throw or a path", () => {
  it(
    "the home is a file",
    async () => {
      const root = mkdtempSync(join(tmpdir(), "saveslot-start-"));
      roots.push(root);
      const home = join(root, "home");
      writeFileSync(home, "not a directory");
      const c = capture();
      expect(await start(home, c.io)).toBe(7);
      expect(c.err).toEqual([TEXTS.startHomeUnusable("enotdir")]);
      expect(c.err[0]).not.toContain(root);
    },
    T,
  );

  // Root reads control/ whatever its mode: this case is of a user the bits bind, skipped as root.
  it.skipIf(AS_ROOT)(
    "control/ cannot be read",
    async () => {
      const home = await freshHome();
      chmodSync(join(home, "control"), 0o000);
      const c = capture();
      const code = await start(home, c.io);
      chmodSync(join(home, "control"), 0o700);
      expect(code).toBe(7);
      expect(c.err).toEqual([TEXTS.startHomeUnusable("eacces")]);
      expect(c.err[0]).not.toContain(home);
      expect(await health(socketFile(home))).toBeUndefined();
    },
    T,
  );

  it(
    "run/ is a file",
    async () => {
      const home = await freshHome();
      rmSync(runDir(home), { recursive: true, force: true });
      writeFileSync(runDir(home), "not a directory");
      const c = capture();
      expect(await start(home, c.io)).toBe(7);
      expect(c.err).toEqual([TEXTS.startHomeUnusable("eexist")]);
      expect(c.err[0]).not.toContain(home);
      await stop(home, { out: () => {}, err: () => {} }).catch(() => {});
    },
    T,
  );
});

describe("start on a store of another storage format: what to do, said and logged", () => {
  /**
   * The home's store with its storage format version set to `v` (02-architecture §8; `meta`'s
   * `storage_format`). 4 is older than any released version wrote (a development format), and the
   * one after this saveslot's format is newer.
   */
  async function withFormat(home: string, v: number) {
    const store = await testBackend().open({ kind: "pglite", dir: join(home, "data") }, {});
    try {
      await store.write((tx) =>
        tx.query("UPDATE meta SET value = $1 WHERE key = $2", [String(v), "storage_format"]),
      );
    } finally {
      await store.close();
    }
  }

  for (const [label, v, text, said] of [
    ["an older, development format", 4, TEXTS.startFormatTooOld, "initialize the store anew"],
    ["a newer format", CURRENT_FORMAT + 1, TEXTS.startFormatTooNew, "newer"],
  ] as const) {
    it(
      `a store of ${label}: exit 5, the text for it, and the backend's words in the log`,
      async () => {
        const home = await freshHome();
        await withFormat(home, v);
        const c = capture();
        expect(await start(home, c.io)).toBe(5);
        expect(c.err).toEqual([text]);
        const log = readFileSync(join(runDir(home), "saveslot.log"), "utf8");
        expect(log).toContain(said);
        await stop(home, { out: () => {}, err: () => {} }).catch(() => {});
      },
      T,
    );
  }
});

describe("start, the deletion register holding an entry a newer release wrote", () => {
  it(
    "exit 5, the text for it, and the anchor left as it was (02-architecture §8)",
    async () => {
      const home = await freshHome();
      // Run once, so that the anchor holds the tenant.
      const quiet = { out: () => {}, err: () => {} };
      expect(await start(home, quiet)).toBe(0);
      expect(await stop(home, quiet)).toBe(0);
      const path = join(home, "control", "anchor.json");
      const anchor = JSON.parse(readFileSync(path, "utf8")) as {
        tenants: Record<string, { deletions: unknown[] }>;
      };
      for (const t of Object.values(anchor.tenants)) {
        t.deletions.push({
          deletion: "pi_1",
          kind: "evidence",
          state: "pending",
          dueAt: "2026-12-08T10:00:00.000Z",
          confirmedSeq: 2,
          sources: [],
          positions: [],
          slot_id: "sl_1",
        });
      }
      const text = JSON.stringify(anchor);
      writeFileSync(path, text);
      const c = capture();
      expect(await start(home, c.io)).toBe(5);
      expect(c.err).toEqual([TEXTS.startAnchorTooNew]);
      expect(readFileSync(path, "utf8")).toBe(text);
      await stop(home, { out: () => {}, err: () => {} }).catch(() => {});
    },
    T,
  );
});

describe("start, the anchor file of a format a newer release wrote", () => {
  it(
    "exit 5, the text for it, the anchor left as it was; doctor says to upgrade (02-architecture §8)",
    async () => {
      const home = await freshHome();
      const quiet = { out: () => {}, err: () => {} };
      expect(await start(home, quiet)).toBe(0);
      expect(await stop(home, quiet)).toBe(0);
      const path = join(home, "control", "anchor.json");
      const anchor = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
      // A newer format may hold what this version does not know: a key of its own here.
      const text = JSON.stringify({ ...anchor, format: 3, sealed: true });
      writeFileSync(path, text);
      const c = capture();
      expect(await start(home, c.io)).toBe(5);
      expect(c.err).toEqual([TEXTS.startAnchorTooNew]);
      expect(readFileSync(path, "utf8")).toBe(text);
      // What doctor reads when the service is not running: the last start's reason. Its write is
      // not awaited before the process exits, so it is waited for here (a few seconds at most).
      const failure = lastFailureFile(home);
      for (let i = 0; i < 50 && !existsSync(failure); i++) await sleep(100);
      expect(JSON.parse(readFileSync(failure, "utf8"))).toMatchObject({ reason: "anchor_too_new" });
      await stop(home, quiet).catch(() => {});
    },
    T,
  );
});

describe("start, asked to stop while it waits (a signal to setup)", () => {
  it(
    "no longer waits for the service: 1; one it started is said once, one running already is not",
    async () => {
      const home = await freshHome();
      try {
        const asked = new AbortController();
        asked.abort();
        expect(await start(home, capture().io, { stop: asked.signal })).toBe(1);
        // The process it spawned is left to start; once ready, a start finds it running.
        const until = Date.now() + 60_000;
        while ((await health(socketFile(home)))?.state !== "ready") {
          if (Date.now() > until) throw new Error("the spawned service did not get ready");
          await sleep(100);
        }
        let onStarted = 0;
        expect(
          await start(home, capture().io, {
            onStarted: () => {
              onStarted += 1;
            },
          }),
        ).toBe(0);
        expect(onStarted).toBe(0);
        // Stopped, and started by this call: said once.
        expect(await stop(home, capture().io)).toBe(0);
        expect(
          await start(home, capture().io, {
            onStarted: () => {
              onStarted += 1;
            },
          }),
        ).toBe(0);
        expect(onStarted).toBe(1);
      } finally {
        await stop(home, capture().io);
      }
    },
    T,
  );
});

describe("status after a start that failed: why, until a start succeeds", () => {
  it(
    "the data directory gone: not running, the last start failed with its code and time; gone once one is ready",
    async () => {
      const home = await freshHome();
      renameSync(join(home, "data"), join(home, "data.away"));
      const c = capture();
      expect(await start(home, c.io)).toBe(7);
      const s = capture();
      expect(await status(home, s.io)).toBe(7);
      expect(s.out[0]).toBe(TEXTS.statusNotRunning);
      expect(s.out[1]).toMatch(
        /^ {2}the last start failed: store_not_found at \d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z\. The service log is in run\/saveslot\.log under the home\.$/,
      );
      expect(statSync(lastFailureFile(home)).mode & 0o777).toBe(0o600);
      // The failed service's exit is logged non-zero, though `start` stopped it.
      const log = readFileSync(join(runDir(home), "saveslot.log"), "utf8");
      expect(log).toMatch(/failed reason=store_not_found\n(.*\n)*.* stopped code=1\n/);
      expect(log).not.toMatch(/stopped code=0/);

      renameSync(join(home, "data.away"), join(home, "data"));
      try {
        expect(await start(home, capture().io)).toBe(0);
        expect(existsSync(lastFailureFile(home))).toBe(false);
      } finally {
        await stop(home, capture().io);
      }
      const after = capture();
      expect(await status(home, after.io)).toBe(7);
      expect(after.out).toEqual([TEXTS.statusNotRunning]);
    },
    T,
  );

  it(
    "another process holding the home is no failure of this start: nothing kept",
    async () => {
      const home = await freshHome();
      const running = await runService({ home, version: "t", signals: false, log: () => {} });
      try {
        expect(running.state).toBe("ready");
        const second = await runService({ home, version: "t", signals: false, log: () => {} });
        expect(second.reason).toBe("already_running");
        await new Promise((r) => setTimeout(r, 100));
        expect(existsSync(lastFailureFile(home))).toBe(false);
      } finally {
        await running.stop();
      }
    },
    T,
  );
});

describe("start right after the service was killed", () => {
  it(
    "kill -9, then start at once on a home as `saveslot init` makes it: the service is ready, not failed",
    async () => {
      // Made as `saveslot init` makes it: the real backend, with fsync passed to the host.
      const root = mkdtempSync(join(tmpdir(), "saveslot-killed-"));
      roots.push(root);
      const home = used(join(root, "home"));
      expect(await init(home, { rotate: false }, capture().io)).toBe(0);
      // From here on a service may be running: it is stopped however the case ends.
      try {
        expect(await start(home, capture().io)).toBe(0);
        const pid = Number(readFileSync(join(runDir(home), "saveslot.pid"), "utf8").trim());
        process.kill(pid, "SIGKILL");
        // Gone: the lock is the kernel's to release, at once.
        const until = Date.now() + 10_000;
        while (Date.now() < until) {
          try {
            process.kill(pid, 0);
          } catch {
            break;
          }
          await new Promise((r) => setTimeout(r, 20));
        }
        const began = Date.now();
        const c = capture();
        const code = await start(home, c.io);
        const took = Date.now() - began;
        expect({ code, err: c.err }).toEqual({ code: 0, err: [] });
        // With fsync passed to the host, the store's recovery after a kill takes its time (seconds
        // on macOS); what must not happen is a start that fails.
        expect(took).toBeLessThan(60_000);
        expect((await health(socketFile(home)))?.state).toBe("ready");
      } finally {
        await stop(home, capture().io);
      }
    },
    T,
  );
});

describe("start, on a home of an older format whose backup is not made (06-cli §3 step 3)", () => {
  /** A home of format 7, as 0.5 left it, in a directory of its own, and where its backup goes. */
  const oldHome = () => {
    const root = mkdtempSync(join(tmpdir(), "saveslot-start-"));
    roots.push(root);
    const home = used(join(root, "home"));
    unpackLocalSample(join(REPO, SAMPLES_DIR, "7/local"), home);
    return { root, home, backup: upgradeBackupDir(home, 7) };
  };
  const refused = async (home: string, f: { why: string; dir: string; code?: string }) => {
    const c = capture();
    expect(await start(home, c.io)).toBe(5);
    expect(c.out).toEqual([]);
    expect(c.err.at(-1)).toBe(TEXTS.startUpgradeBackupFailed(f));
    const s = capture();
    expect(await status(home, s.io)).toBe(7);
    expect(s.out.join("\n")).toContain(
      "upgrade_failed at step backup of the storage format upgrade",
    );
  };

  it(
    "a backup of other data in its place: 5, said with its path; moved away, the next start upgrades",
    async () => {
      const { root, home, backup } = oldHome();
      mkdirSync(backup);
      writeFileSync(join(backup, "backup.json"), "{}");
      await refused(home, { why: "backup_differs", dir: backup });
      expect(readFileSync(join(backup, "backup.json"), "utf8")).toBe("{}");
      renameSync(backup, join(root, "kept"));
      expect(await start(home, capture().io)).toBe(0);
      expect(existsSync(join(backup, "data"))).toBe(true);
    },
    T,
  );

  it.skipIf(process.getuid?.() === 0)(
    "no permission to write next to the home: 5, said with the error's code; given, it upgrades",
    async () => {
      const { root, home, backup } = oldHome();
      chmodSync(root, 0o500);
      try {
        await refused(home, { why: "copy_failed", dir: backup, code: "EACCES" });
      } finally {
        chmodSync(root, 0o700);
      }
      expect(await start(home, capture().io)).toBe(0);
    },
    T,
  );
});
