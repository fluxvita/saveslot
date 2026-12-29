// `saveslot doctor` (06-cli §3 step 7, §4.1): each check passes, fails with its fix, or reminds;
// 9 only for a failure. On homes made here, a start-at-login job of a system the test makes (no
// launchctl, no systemctl), and a service run in this process.

import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLocalHome, sessionFile } from "@fluxvita/saveslot-service";
import { osFileLock } from "@fluxvita/saveslot-store-pglite";
import { afterAll, describe, expect, it, vi } from "vitest";
import { testBackend } from "../../store-pglite/src/testing/test-backend.fixture.ts";
import { installAutostart, type System } from "./autostart.ts";
import {
  doctor,
  type Finding,
  findings,
  leftInEntriesFinding,
  leftValuesFinding,
  notReadyFix,
  notRunning,
} from "./doctor.ts";
import { homeTemplate } from "./home-copy.fixture.ts";
import { httpRequest } from "./http-driver.fixture.ts";
import { daemonVersion } from "./main.ts";
import { withSession } from "./probes.ts";
import { NODE_FLOOR_TEXT, nodeSupported } from "./runtime.ts";
import { runService } from "./service.ts";
import { TEXTS } from "./texts.ts";

// Each home holds a store (some 40 MB in a thousand files), removed synchronously at the end:
// under the load of other runs that takes more than the default 10 seconds, as in start.test.ts.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 120_000 });

const root = mkdtempSync(join(tmpdir(), "saveslot-doctor-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let n = 0;

function system(platform: NodeJS.Platform = "darwin"): System {
  const userHome = join(root, `u${++n}`);
  mkdirSync(userHome);
  return { platform, userHome, uid: 501, env: {}, run: async () => ({ code: 0 }) };
}

/** A home as `saveslot init` makes it, made once; each case takes a copy (home-copy.fixture.ts). */
const template = homeTemplate(join(root, "template"), (home) =>
  initLocalHome({ home, backend: testBackend(), lock: osFileLock, now: new Date().toISOString() }),
);

/** An initialized home of the case's own: a copy of the template. */
function initialized(): Promise<string> {
  return template.copy(join(root, `h${++n}`));
}

/**
 * One initialized home for the cases that only read it (no service started, nothing changed in
 * it): made once, on first use.
 */
let sharedHome: Promise<string> | undefined;
const shared = (): Promise<string> => {
  sharedHome ??= initialized();
  return sharedHome;
};

const by = (all: readonly Finding[], item: string) => all.filter((f) => f.item === item);
const verdicts = (all: readonly Finding[]) =>
  Object.fromEntries(all.map((f) => [f.item, f.verdict]));

describe("doctor without a service", () => {
  it("a home that is not there: that one failure, to init; 9", async () => {
    const out: string[] = [];
    const home = join(root, "none");
    expect(await doctor(home, { out: (l) => out.push(l), err: () => {} }, system())).toBe(9);
    expect(out[0]).toBe(
      TEXTS.doctorLine("fail", "home", `${home} is not initialized. Run: saveslot init`),
    );
    expect(out[1]).toBe(TEXTS.doctorFix("saveslot init"));
    expect(out).toHaveLength(3);
  });

  it("a home that is not there: the hosts' lines all the same (an older skill, as status says it)", async () => {
    const out: string[] = [];
    const home = join(root, "none-hosts");
    const ready: boolean[] = [];
    const code = await doctor(home, { out: (l) => out.push(l), err: () => {} }, system(), {
      hosts: async (_, r) => {
        ready.push(r);
        return [{ verdict: "remind", item: "host Codex", says: "older skill", fix: "y" }];
      },
    });
    expect(code).toBe(9);
    expect(ready).toEqual([false]);
    expect(out).toContain(TEXTS.doctorLine("remind", "host Codex", "older skill"));
  });

  it("initialized, not started: the files pass, run/ not there yet is fine; the service fails; reminders skipped", async () => {
    const home = await initialized();
    const all = await findings(home, system());
    expect(verdicts(all)).toEqual({
      home: "pass",
      credentials: "pass",
      "run directory": "pass",
      "data directory": "pass",
      // No start opened the storage yet: nothing recorded of its files.
      "stray files": "skipped",
      runtime: nodeSupported(process.versions.node) ? "pass" : "fail",
      service: "fail",
      "start at login": "skipped",
      // Files of the home, read without the service.
      "application-layer storage": "pass",
      "restricted SQL": "pass",
      "Artifact deletion register": "pass",
      "clock, data scale, slot names": "skipped",
    });
    expect(by(all, "service")[0]?.fix).toBe("saveslot start");
  }, 60_000);

  it("the session file open to others, run/ 0755, the home 0750: each fails with its fix", async () => {
    const home = await initialized();
    chmodSync(sessionFile(home), 0o644);
    mkdirSync(join(home, "run"), { recursive: true });
    chmodSync(join(home, "run"), 0o755);
    chmodSync(home, 0o750);
    try {
      const all = await findings(home, system());
      expect(by(all, "home")[0]).toMatchObject({
        verdict: "fail",
        fix: TEXTS.doctorChmod(home, "700"),
      });
      expect(by(all, "credentials")[0]?.verdict).toBe("fail");
      expect(by(all, "credentials")[0]?.says).toContain("644");
      expect(by(all, "run directory")[0]).toMatchObject({
        verdict: "fail",
        fix: TEXTS.doctorChmod(join(home, "run"), "700"),
      });
    } finally {
      chmodSync(home, 0o700);
    }
  }, 60_000);

  it("the Artifact deletion register: passes when there is none; fails, with its fix, when not of its form, newer, or a directory", async () => {
    const register = join(await initialized(), "control", "artifact-register.json");
    const home = join(register, "..", "..");
    const item = "Artifact deletion register";
    expect(by(await findings(home, system()), item)[0]?.verdict).toBe("pass");
    const cases: [string, () => void][] = [
      ["register_corrupt", () => writeFileSync(register, "{}\n", { mode: 0o600 })],
      [
        "register_too_new",
        () => writeFileSync(register, '{"format":99,"tenants":{}}\n', { mode: 0o600 }),
      ],
      [
        "register_unreadable",
        () => {
          rmSync(register, { force: true });
          mkdirSync(register);
        },
      ],
    ];
    for (const [reason, spoil] of cases) {
      spoil();
      expect(by(await findings(home, system()), item)[0]).toMatchObject({
        verdict: "fail",
        says: TEXTS.doctorArtifactRegisterBad(register, reason as never),
        fix: TEXTS.doctorArtifactRegisterFix,
      });
    }
  }, 60_000);

  it("the data directory moved away, or in a synced folder: fails", async () => {
    const moved = await initialized();
    renameSync(join(moved, "data"), join(moved, "data-moved"));
    expect(by(await findings(moved, system()), "data directory")[0]).toMatchObject({
      verdict: "fail",
      fix: TEXTS.doctorDataMissingFix,
    });
    const box = join(root, `s${++n}`, "Dropbox");
    mkdirSync(box, { recursive: true });
    const synced = join(box, "saveslot-data");
    const home = await initialized();
    // As `saveslot init --data-dir` records a data directory elsewhere (local-tenant.ts).
    renameSync(join(home, "data"), synced);
    const tenant = join(home, "control", "tenant.json");
    writeFileSync(
      tenant,
      JSON.stringify({ ...JSON.parse(readFileSync(tenant, "utf8")), data_dir: synced }),
    );
    expect(by(await findings(home, system()), "data directory")[0]).toMatchObject({
      verdict: "fail",
      fix: TEXTS.doctorSyncedFix,
    });
  }, 60_000);

  it("a start-at-login job: passes while its programs are there, fails once one is gone (both platforms)", async () => {
    const home = await initialized();
    for (const platform of ["darwin", "linux"] as const) {
      const sys = system(platform);
      const entry = join(root, `entry${++n}.js`);
      writeFileSync(entry, "");
      const job = (node: string) => ({
        argv: [node, "--conditions=source", entry, "--home", home, "--supervised"],
        log: join(root, `log${n}`),
      });
      await installAutostart(job(process.execPath), { out: () => {}, err: () => {} }, sys);
      expect(by(await findings(home, sys), "start at login")[0]?.verdict).toBe("pass");
      const gone = join(root, `no-node-${n}`);
      await installAutostart(job(gone), { out: () => {}, err: () => {} }, sys);
      const f = by(await findings(home, sys), "start at login")[0];
      expect(f).toMatchObject({ verdict: "fail", fix: "saveslot service install" });
      expect(f?.says).toContain(gone);
      expect(f?.says).not.toContain(entry);
    }
  }, 60_000);

  it("the runtime: this Node passes; one below the floor fails, to upgrade", async () => {
    const home = await shared();
    expect(by(await findings(home, system()), "runtime")[0]?.verdict).toBe(
      nodeSupported(process.versions.node) ? "pass" : "fail",
    );
    const old = by(await findings(home, system(), { node: "24.14.0" }), "runtime")[0];
    expect(old).toMatchObject({ verdict: "fail", fix: TEXTS.doctorNodeFix(NODE_FLOOR_TEXT) });
    expect(old?.says).toContain("Node 24.14.0");
  }, 60_000);

  it("a start-at-login job whose Node is below the floor: fails, to install Node and the job anew", async () => {
    const home = await shared();
    const sys = system("darwin");
    const old = join(root, `old-node-${++n}`);
    writeFileSync(old, "#!/bin/sh\necho v24.14.0\n", { mode: 0o755 });
    const entry = join(root, `entry${n}.js`);
    writeFileSync(entry, "");
    await installAutostart(
      { argv: [old, entry, "--home", home, "--supervised"], log: join(root, `log${n}`) },
      { out: () => {}, err: () => {} },
      sys,
    );
    const f = by(await findings(home, sys), "start at login")[0];
    expect(f).toMatchObject({ verdict: "fail", fix: TEXTS.doctorJobNodeFix(NODE_FLOOR_TEXT) });
    expect(f?.says).toContain("Node 24.14.0");
  }, 60_000);

  it("a platform with no local service: no start-at-login line", async () => {
    const home = await shared();
    expect(by(await findings(home, system("win32")), "start at login")).toEqual([]);
  }, 60_000);
});

describe("doctor's hosts, from the entry package", () => {
  it("their lines come after the start at login, as given", async () => {
    const home = await shared();
    const all = await findings(home, system(), {
      hosts: async () => [{ verdict: "remind", item: "host Codex", says: "x", fix: "y" }],
    });
    const items = all.map((f) => f.item);
    expect(items.indexOf("host Codex")).toBe(items.indexOf("start at login") + 1);
  }, 60_000);

  it("told the service is not ready when it is not running: its reads are not asked for", async () => {
    const home = await shared();
    const ready: boolean[] = [];
    await findings(home, system(), {
      hosts: async (_, r) => {
        ready.push(r);
        return [];
      },
    });
    expect(ready).toEqual([false]);
  }, 60_000);
});

describe("doctor with the service", () => {
  it("ready, this version, holding the lock; the clock behind is a reminder, not a failure (0)", async () => {
    const home = await initialized();
    const lines: string[] = [];
    const s = await runService({
      home,
      version: daemonVersion(),
      signals: false,
      log: (l) => lines.push(l),
    });
    try {
      // The start says the Node it runs on.
      expect(lines.some((l) => l.endsWith(` runtime node=${process.versions.node}`))).toBe(true);
      const ready: boolean[] = [];
      const all = await findings(home, system(), {
        hosts: async (_, r) => {
          ready.push(r);
          return [];
        },
      });
      // The hosts are told the service is ready: their reads may be asked for.
      expect(ready).toEqual([true]);
      expect(verdicts(all)).toMatchObject({
        service: "pass",
        version: "pass",
        lock: "pass",
        clock: "pass",
        data: "pass",
        "data scale": "pass",
        "slot names": "pass",
      });
      // The start just made is on record; once its record is gone, doctor says so.
      expect(by(all, "data")[0]?.says).toMatch(
        /^the log's end at #\d+; the data directory \d+\.\d MiB; the last cold start \d+\.\d s \(\d{4}-/,
      );
      rmSync(join(home, "run", "last-start.json"));
      expect(by(await findings(home, system()), "data")[0]?.says).toContain(
        "no record of a cold start",
      );
      // The log's end 10 minutes ahead of this clock. Taken from the home: a copy's last event
      // is the template's, made before the case ran.
      const end = (await withSession(home, "/v1/log/end")) as { recorded_at: string };
      const out: string[] = [];
      const code = await doctor(home, { out: (l) => out.push(l), err: () => {} }, system(), {
        now: () => Date.parse(end.recorded_at) - 10 * 60_000,
      });
      expect(code).toBe(0);
      expect(out.join("\n")).toMatch(
        /remind {2}clock: this computer's clock is (9|10) minutes behind/,
      );
      // This service runs in the test's process, without Node's option, and config.toml is at
      // its default (on): a reminder that it takes effect at the next start.
      expect(out).toContain(
        TEXTS.doctorLine("remind", "memory", TEXTS.doctorMemoryDiffers(false, true)),
      );
      expect(out).toContain(TEXTS.doctorFix(TEXTS.doctorMemoryFix));
      expect(out.at(-1)).toBe(TEXTS.doctorSummary(0, 2));
      // With config.toml saying off, as this process runs: it passes.
      writeFileSync(join(home, "config.toml"), "[service]\nlow_memory = false\n", { mode: 0o600 });
      expect(by(await findings(home, system()), "memory")[0]).toMatchObject({
        verdict: "pass",
        says: TEXTS.doctorMemory(false),
      });
    } finally {
      await s.stop();
    }
  }, 60_000);

  it("a slot named like a slot ID before such names were refused: a reminder to rename it (0)", async () => {
    const home = await initialized();
    const s = await runService({ home, version: daemonVersion(), signals: false, log: () => {} });
    try {
      const token = readFileSync(sessionFile(home), "utf8").trim();
      const r = await httpRequest(home, {
        method: "POST",
        path: "/v1/drafts",
        token,
        body: JSON.stringify({
          document: {
            slot: "ledger",
            base_version: null,
            timezone: "Asia/Shanghai",
            tables: [
              {
                name: "expenses",
                kind: "base",
                description: "one row per expense",
                time: { type: "none" },
                fields: [{ name: "note", type: "text", description: "what for" }],
              },
            ],
          },
        }),
      });
      expect(r.status).toBe(200);
      // Such a name can no longer be given (10 «Names»): one a store holds from before, made here
      // in the slot's row as such a store would have it.
      const name = "Sl_0123456789abcdef";
      const t = s.tenant;
      if (t === undefined) throw new Error("the tenant is not open");
      const id = await t.store.write(async (tx) => {
        const row = await tx.query<{ id: string }>(
          "UPDATE slots SET name = $1 WHERE name = 'ledger' RETURNING id",
          [name],
        );
        return row.rows[0]?.id;
      });
      expect(id).toMatch(/^sl_/);
      const out: string[] = [];
      expect(await doctor(home, { out: (l) => out.push(l), err: () => {} }, system())).not.toBe(9);
      expect(out).toContain(
        TEXTS.doctorLine("remind", "slot names", TEXTS.doctorSlotNameLikeId(name, id as string)),
      );
      expect(out).toContain(TEXTS.doctorFix(TEXTS.doctorSlotNameLikeIdFix));
    } finally {
      await s.stop();
    }
  }, 60_000);

  it("another version answering: fails, to restart; 9", async () => {
    const home = await initialized();
    const s = await runService({ home, version: "0.0.0-other", signals: false, log: () => {} });
    try {
      const out: string[] = [];
      expect(await doctor(home, { out: (l) => out.push(l), err: () => {} }, system())).toBe(9);
      expect(out).toContain(
        TEXTS.doctorLine("fail", "version", TEXTS.doctorVersion("0.0.0-other", daemonVersion())),
      );
      expect(out).toContain(TEXTS.doctorFix(TEXTS.doctorVersionFix));
    } finally {
      await s.stop();
    }
  }, 60_000);

  it("the pid file naming another process: the lock check fails", async () => {
    const home = await initialized();
    const s = await runService({ home, version: daemonVersion(), signals: false, log: () => {} });
    try {
      writeFileSync(join(home, "run", "saveslot.pid"), "1\n");
      expect(by(await findings(home, system()), "lock")[0]?.verdict).toBe("fail");
    } finally {
      await s.stop();
    }
  }, 60_000);
});

describe("a service that is not ready: what doctor says to do", () => {
  it("a home a newer saveslot wrote, its store or its anchor file: upgrade, and keep the anchor file", () => {
    for (const reason of ["anchor_too_new", "format_too_new"])
      expect(notReadyFix(reason), reason).toBe(TEXTS.doctorNewerFix);
    for (const reason of [undefined, "internal", "format_too_old", "anchor_corrupt"])
      expect(notReadyFix(reason), String(reason)).toBe(TEXTS.doctorNotReadyFix);
  });

  it("not running, its last start refused as newer: said so, with the same advice; else start it", () => {
    expect(notRunning("anchor_too_new")).toEqual({
      says: TEXTS.doctorNotRunningNewer("anchor_too_new"),
      fix: TEXTS.doctorNewerFix,
    });
    for (const reason of [undefined, "internal", "anchor_corrupt"])
      expect(notRunning(reason), String(reason)).toEqual({
        says: TEXTS.doctorNotRunning,
        fix: "saveslot start",
      });
  });
});

describe("entries left by deletions carried out before 0.5.0 (the local service's /health)", () => {
  it("none, or not given: nothing; still being worked out: skipped; some: a reminder, not a failure", () => {
    expect(leftInEntriesFinding(undefined)).toBeUndefined();
    expect(leftInEntriesFinding({ state: "done", owed: 0, inconsistent: 0 })).toBeUndefined();
    expect(leftInEntriesFinding({ state: "computing" })).toEqual({
      verdict: "skipped",
      item: "entries left",
      says: "still being worked out",
    });
    expect(leftInEntriesFinding({ state: "done", owed: 2, inconsistent: 3 })).toEqual({
      verdict: "remind",
      item: "entries left",
      says: "deletions carried out before 0.5.0 left 2 to clear and 3 inconsistent in item entries; saveslot verify lists them; exports made before hold them too: discard them; the inconsistent ones need a look",
    });
    expect(leftInEntriesFinding({ state: "failed" })).toEqual({
      verdict: "skipped",
      item: "entries left",
      says: "could not be worked out (left_in_entries_failed in the service log); saveslot verify lists them",
    });
  });
});

describe("copies of a value deletions carried out left behind (the local service's /health)", () => {
  it("none, or not given: nothing; some: a reminder that says where they still go", () => {
    expect(leftValuesFinding(undefined)).toBeUndefined();
    expect(leftValuesFinding({ state: "done", left: 0, untold: 0 })).toBeUndefined();
    expect(leftValuesFinding({ state: "computing" })).toMatchObject({ verdict: "skipped" });
    expect(leftValuesFinding({ state: "failed" })).toMatchObject({ verdict: "skipped" });
    expect(leftValuesFinding({ state: "done", left: 2, untold: 1 })).toEqual({
      verdict: "remind",
      item: "copies left",
      says: "deletions carried out left copies in the log: 2 of a deleted value and 1 that may be of one (the field was converted since); they still go into exports and backups; saveslot verify lists them",
    });
    expect(leftValuesFinding({ state: "done", left: 2, untold: 0 })?.says).toContain(
      ": 2 of a deleted value; they",
    );
  });
});
