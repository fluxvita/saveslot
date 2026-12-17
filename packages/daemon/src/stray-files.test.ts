// Files in the data directory that belong to no relation (02-architecture §8 «本机模式崩溃或写满
// 留下的文件», «Space»; 06-cli §3 step 7): found at each open of the storage and written to
// run/stray-files.json; the upgrade's own room leaves them out, and a space check that fails with
// them there names them; `saveslot doctor` reports them from that file, with the way to reclaim
// them past 1% of the data directory or after a failure for want of space.

import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  STRAY_FILES_RECLAIM_SHARE,
  UPGRADE_ROOM_FACTOR,
  upgradeBackupDir,
} from "@fluxvita/saveslot-service";
import { createLocalHome } from "@fluxvita/saveslot-service/testing";
import { PGDATA_DIR, type PgliteBackendOptions } from "@fluxvita/saveslot-store-pglite";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import type { System } from "./autostart.ts";
import { type Finding, findings } from "./doctor.ts";
import { lastFailureFile, runService, strayFilesFile } from "./service.ts";
import { TEXTS } from "./texts.ts";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

type UpgradeStep = NonNullable<PgliteBackendOptions["formatUpgrade"]>["steps"][number];

let F = 0;
/** The database directory under a home's data directory (`base/<oid>`), the same in every copy. */
let DB = "";
const root = mkdtempSync(join(tmpdir(), "sss-"));
const template = join(root, "t");
let n = 0;

beforeAll(async () => {
  await createLocalHome(template, testBackend());
  const s = await testBackend().open({ kind: "pglite", dir: join(template, "data") }, {});
  F = s.formatVersion;
  const oid = await s.read(async (tx) => {
    const r = await tx.query<{ oid: string }>(
      "SELECT oid::text AS oid FROM pg_database WHERE datname = current_database()",
    );
    return r.rows[0]?.oid as string;
  });
  DB = join(PGDATA_DIR, "base", oid);
  await s.close();
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

function home(): string {
  const h = join(root, `h${n++}`);
  cpSync(template, h, { recursive: true });
  chmodSync(h, 0o700);
  chmodSync(join(h, "control"), 0o700);
  for (const f of ["credentials.json", "tenant.json"]) chmodSync(join(h, "control", f), 0o600);
  return h;
}

/** Puts a file of `bytes` bytes that no relation has in home `h`'s database directory. */
function stray(h: string, bytes: number, node = "987654"): void {
  writeFileSync(join(h, "data", DB, node), Buffer.alloc(bytes));
}

const STEP = () => ({ from: F, statements: ["CREATE TABLE up_s (x int)"] });

/** The service on home `h`, its store upgraded by `steps`, its log lines in `lines`. */
function service(
  h: string,
  steps: readonly UpgradeStep[],
  lines: string[],
  more: { freeBytes?: (path: string) => number } = {},
) {
  return runService({
    home: h,
    version: "t",
    signals: false,
    log: (l) => lines.push(l),
    testing: {
      backend: (o) => testBackend({ ...o, formatUpgrade: { format: F + steps.length, steps } }),
      backup: more,
    },
  });
}

function bytesOf(dir: string): number {
  let total = 0;
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const st = lstatSync(p);
      if (st.isDirectory()) walk(p);
      else total += st.size;
    }
  };
  walk(dir);
  return total;
}

const record = (h: string) => JSON.parse(readFileSync(strayFilesFile(h), "utf8"));
const lineOf = (lines: string[], event: string) => lines.find((l) => l.split(" ")[1] === event);
const system = (): System => ({
  platform: "darwin",
  userHome: join(root, `u${n++}`),
  uid: 501,
  env: {},
  run: async () => ({ code: 0 }),
});
const strayFinding = async (h: string): Promise<Finding | undefined> =>
  (await findings(h, system())).find((f) => f.item === "stray files");

describe("found at each open, in run/stray-files.json", () => {
  it("none: written all the same, 0600; doctor passes it", async () => {
    const h = home();
    const s = await service(h, [], []);
    try {
      expect(s.state).toBe("ready");
      expect(record(h)).toMatchObject({ count: 0, bytes: 0 });
      expect(Number.isNaN(Date.parse(record(h).at))).toBe(false);
      expect(lstatSync(strayFilesFile(h)).mode & 0o777).toBe(0o600);
    } finally {
      await s.stop();
    }
    expect((await strayFinding(h))?.verdict).toBe("pass");
  });

  it("a file no relation has: counted, a reminder from doctor with the service stopped, no way to reclaim at 1% or less", async () => {
    const h = home();
    stray(h, 8192);
    const s = await service(h, [], []);
    await s.stop();
    expect(record(h)).toMatchObject({ count: 1, bytes: 8192 });
    expect(8192).toBeLessThanOrEqual(STRAY_FILES_RECLAIM_SHARE * bytesOf(join(h, "data")));
    const f = await strayFinding(h);
    expect(f).toMatchObject({ verdict: "remind" });
    expect(f?.says).toContain("1 file in the data directory belongs");
    expect(f?.fix).toBeUndefined();
  });

  it("not compared at an open: reported in the log, the open goes on, and the last open's record is gone", async () => {
    const h = home();
    stray(h, 8192);
    await (await service(h, [], [])).stop();
    expect(record(h)).toMatchObject({ count: 1 });
    const lines: string[] = [];
    const s = await runService({
      home: h,
      version: "t",
      signals: false,
      log: (l) => lines.push(l),
      testing: {
        backend: (o) => {
          // As the backend does when the DB Worker could not compare: tells no files.
          const b = testBackend(o);
          const open = b.open.bind(b);
          b.open = (t, opts = {}) =>
            open(t, {
              ...opts,
              onStrayFiles: async (_x, owner) => opts.onStrayFiles?.(undefined, owner),
            });
          return b;
        },
      },
    });
    try {
      expect(s.state).toBe("ready");
    } finally {
      await s.stop();
    }
    expect(existsSync(strayFilesFile(h))).toBe(false);
    expect((await strayFinding(h))?.verdict).toBe("skipped");
  });

  it("no record yet: doctor skips the item and says why", async () => {
    const h = home();
    expect(existsSync(strayFilesFile(h))).toBe(false);
    expect(await strayFinding(h)).toEqual({
      verdict: "skipped",
      item: "stray files",
      says: TEXTS.doctorStrayUnread,
    });
  });
});

// Each case here makes a backup of a home's data directory (about 1,100 files, each copied and
// fsynced) and upgrades it: about 9 s here, but up to 55 s on a loaded CI runner, past the file's
// 60 s.
describe("the space before an upgrade", { timeout: 180_000 }, () => {
  it("the upgrade's own room leaves them out; too little names them, and doctor says export since no backup was made", async () => {
    const h = home();
    const size = 1024 * 1024;
    stray(h, size);
    const data = bytesOf(join(h, "data"));
    const backup = data + bytesOf(join(h, "control"));
    const own = UPGRADE_ROOM_FACTOR * (data - size);
    const lines: string[] = [];
    const s = await service(h, [STEP()], lines, { freeBytes: () => backup + own - 1 });
    expect([s.state, s.reason]).toEqual(["failed", "upgrade_failed"]);
    await s.stop();
    expect(lineOf(lines, "failed")).toContain(`backup=no_space stray_files=1 stray_bytes=${size}`);
    expect(JSON.parse(readFileSync(lastFailureFile(h), "utf8"))).toMatchObject({
      reason: "upgrade_failed",
      step: "backup",
      backup: "no_space",
    });
    expect(record(h)).toMatchObject({ count: 1, bytes: size, backup: { state: "none", from: F } });
    expect(await strayFinding(h)).toMatchObject({
      verdict: "remind",
      fix: TEXTS.doctorStrayFixExport,
    });
    // Exactly enough, the stray file left out: made, upgraded; ready, what was found of the backup
    // no longer kept.
    const t = await service(h, [STEP()], [], { freeBytes: () => backup + own });
    try {
      expect(t.state).toBe("ready");
      expect(record(h)).toMatchObject({ count: 1, bytes: size });
      expect(record(h).backup).toBeUndefined();
    } finally {
      await t.stop();
    }
  });

  it("under 1% after a failure for want of space: doctor gives the way to reclaim them", async () => {
    const h = home();
    stray(h, 8192);
    expect(8192).toBeLessThanOrEqual(STRAY_FILES_RECLAIM_SHARE * bytesOf(join(h, "data")));
    const s = await service(h, [STEP()], [], { freeBytes: () => 0 });
    expect([s.state, s.reason]).toEqual(["failed", "upgrade_failed"]);
    await s.stop();
    expect(await strayFinding(h)).toMatchObject({
      verdict: "remind",
      fix: TEXTS.doctorStrayFixExport,
    });
  });

  it("the no_space error names the stray files only for the data directory's file system", async () => {
    const h = home();
    stray(h, 8192);
    const lines: string[] = [];
    // Separate file systems in the test are not set up: the backup's need is the data directory's
    // here, so it names them; a backup elsewhere short of space is covered by local-backup's tests.
    const s = await service(h, [STEP()], lines, { freeBytes: () => 0 });
    await s.stop();
    expect(lineOf(lines, "failed")).toContain("stray_files=1");
  });

  /** A home whose first upgrade failed after its backup was made, with no stray file then. */
  async function failedAfterBackup(): Promise<string> {
    const h = home();
    const s = await service(h, [{ from: F, statements: ["SELECT 1/0"] }], []);
    expect([s.state, s.reason]).toEqual(["failed", "upgrade_failed"]);
    await s.stop();
    expect(
      JSON.parse(readFileSync(join(upgradeBackupDir(h, F), "backup.json"), "utf8")),
    ).toMatchObject({ stray: { count: 0, bytes: 0 } });
    // A step that crashed after the backup was made left files; the next start fails again.
    stray(h, 1024 * 1024);
    const t = await service(h, [{ from: F, statements: ["SELECT 1/0"] }], []);
    expect([t.state, t.reason]).toEqual(["failed", "upgrade_failed"]);
    await t.stop();
    expect(record(h)).toMatchObject({
      count: 1,
      backup: { state: "matches", from: F, stray: { count: 0, bytes: 0 } },
    });
    expect(1024 * 1024).toBeGreaterThan(STRAY_FILES_RECLAIM_SHARE * bytesOf(join(h, "data")));
    return h;
  }

  it("past 1%, left after the backup was made, the backup still matching: doctor says to put the backup back", async () => {
    const h = await failedAfterBackup();
    expect(await strayFinding(h)).toMatchObject({
      verdict: "remind",
      fix: TEXTS.doctorStrayFixBackup(upgradeBackupDir(h, F)),
    });
  });

  it("past 1%, but the backup holds the same files: doctor says export", async () => {
    const h = home();
    stray(h, 1024 * 1024);
    const s = await service(h, [{ from: F, statements: ["SELECT 1/0"] }], []);
    expect([s.state, s.reason]).toEqual(["failed", "upgrade_failed"]);
    await s.stop();
    expect(record(h)).toMatchObject({
      count: 1,
      backup: { state: "matches", from: F, stray: { count: 1, bytes: 1024 * 1024 } },
    });
    expect(existsSync(join(upgradeBackupDir(h, F), "data", DB, "987654"))).toBe(true);
    expect(await strayFinding(h)).toMatchObject({ fix: TEXTS.doctorStrayFixExport });
  });

  it("past 1%, the storage opened since by another version: doctor says export", async () => {
    const h = await failedAfterBackup();
    // An older version opening the storage after the failure names itself in saveslot.owner.
    const s = await testBackend().open({ kind: "pglite", dir: join(h, "data") }, {});
    await s.close();
    expect(await strayFinding(h)).toMatchObject({ fix: TEXTS.doctorStrayFixExport });
  });

  it("past 1%, control/ changed since: doctor says export", async () => {
    const h = await failedAfterBackup();
    writeFileSync(join(h, "control", "extra"), "x");
    expect(await strayFinding(h)).toMatchObject({ fix: TEXTS.doctorStrayFixExport });
  });

  it("past 1% with a backup of other data: doctor says export", async () => {
    const h = home();
    const first = await service(h, [{ from: F, statements: ["SELECT 1/0"] }], []);
    await first.stop();
    // Changed since by the version before the upgrade: the backup no longer matches.
    stray(h, 1024 * 1024);
    writeFileSync(join(h, "control", "extra"), "x");
    const lines: string[] = [];
    const t = await service(h, [STEP()], lines);
    expect([t.state, t.reason]).toEqual(["failed", "upgrade_failed"]);
    await t.stop();
    expect(lineOf(lines, "failed")).toContain("backup=backup_differs");
    expect(record(h)).toMatchObject({ backup: { state: "differs", from: F } });
    expect(await strayFinding(h)).toMatchObject({ fix: TEXTS.doctorStrayFixExport });
  });
});
