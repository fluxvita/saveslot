// `saveslot server tenant check-derived` (06-cli §4.1): its arguments, and what it counts on a real
// control database and real tenants, on either backend. Nothing of a tenant is said or changed.
// Fictional names.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TenantPoolOptions } from "@fluxvita/saveslot-service";
import type { ControlDatabase } from "@fluxvita/saveslot-store-postgres";
import { afterAll, describe, expect, it } from "vitest";
import { writeSlotWithDerived } from "../../service/src/testing/slot-with-derived.fixture.ts";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { checkDerivedTarget } from "./server-check-derived-command.ts";
import type { ServerRestoreIO } from "./server-command-io.ts";
import { serverCommand } from "./server-commands.ts";

type TenantRef = Parameters<TenantPoolOptions["backend"]["open"]>[0];
type TenantStore = Awaited<ReturnType<TenantPoolOptions["backend"]["open"]>>;

const T = 120_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-check-derived-"));
afterAll(() => rmSync(root, { recursive: true, force: true }), T);

describe("its arguments", () => {
  const parse = (...args: string[]) => {
    const err: string[] = [];
    return { r: checkDerivedTarget(args, { err: (s) => err.push(s) }), err };
  };

  it("all have defaults", () => {
    expect(parse().r).toEqual({ pauseMs: 100, timeoutS: 30 });
    expect(parse("--after", "tn_1", "--pause", "0", "--timeout", "5").r).toEqual({
      after: "tn_1",
      pauseMs: 0,
      timeoutS: 5,
    });
  });

  it.each([
    [["--pause", "-1"]],
    [["--pause", "60001"]],
    [["--timeout", "0"]],
    [["--timeout", "3601"]],
    [["--timeout", "1.5"]],
    [["--after", ""]],
    [["--after", "tn_1", "--after", "tn_2"]],
    [["--tenant", "tn_1"]],
    [["extra"]],
  ])("refuses %j with exit 2", (args) => {
    const { r, err } = parse(...args);
    expect(r).toBe(2);
    expect(err).toHaveLength(1);
  });
});

describe("what it counts", () => {
  /** A deployment with an account, and so a tenant, for each name; the tenants' IDs, in order. */
  async function deployment(names: readonly string[]) {
    const dir = mkdtempSync(join(root, "d-"));
    const control = await testBackend().open(
      { kind: "pglite", dir: join(dir, "control") },
      { create: true },
    );
    const db: ControlDatabase = {
      read: control.read.bind(control),
      write: control.write.bind(control),
      close: async () => {},
      onLost: () => {},
    };
    /** Where a tenant's storage stands for its database. */
    const at = (ref: TenantRef) => {
      if (ref.kind !== "postgres") throw new Error("a server tenant's storage is a database");
      return { kind: "pglite" as const, dir: join(dir, ref.cell, ref.database) };
    };
    const broken = new Set<string>();
    const opened: string[] = [];
    const backend: TenantPoolOptions["backend"] = {
      open: async (ref, opts) => {
        const where = at(ref);
        const { database } = ref as { database: string };
        opened.push(database);
        if (broken.has(database)) throw new Error("secret words of the database");
        return testBackend().open(where, opts);
      },
    };
    mkdirSync(join(dir, "keys"), { mode: 0o700 });
    const env = {
      SAVESLOT_CONTROL_DATABASE_URL: "postgres://saveslot@db.internal/saveslot_control",
      SAVESLOT_CELL_DATABASE_URL: "postgres://saveslot@db.internal/postgres",
      SAVESLOT_PUBLIC_URL: "http://127.0.0.1:8080",
      SAVESLOT_HANDLE_KEY_FILE: join(dir, "keys", "handle-key"),
    };
    const run = async (argv: string[], over: Partial<ServerRestoreIO> = {}) => {
      const out: string[] = [];
      const err: string[] = [];
      const code = await serverCommand(argv, {
        env,
        out: (l) => out.push(l),
        err: (l) => err.push(l),
        openControl: async () => db,
        backend,
        terminal: () => undefined,
        stopped: () => new Promise(() => {}),
        ...over,
      });
      return { code, out: out.join("\n"), err: err.join("\n") };
    };
    expect((await run(["init"])).code).toBe(0);
    const password = join(dir, "password");
    writeFileSync(password, "correct horse battery", { mode: 0o600 });
    for (const name of names)
      expect((await run(["user", "add", name, "--password-file", password])).code).toBe(0);
    const tenants = (
      await control.read((tx) =>
        tx.query<{ id: string; owner: string; cell: string; database: string }>(
          `SELECT id, owner, cell, database FROM tenants ORDER BY id COLLATE "C"`,
        ),
      )
    ).rows;
    opened.length = 0;
    const inTenant = async <R>(k: number, fn: (store: TenantStore) => Promise<R>): Promise<R> => {
      const t = tenants[k] as (typeof tenants)[number];
      const store = await backend.open(
        { kind: "postgres", cell: t.cell, database: t.database } as never,
        {},
      );
      try {
        return await fn(store);
      } finally {
        await store.close();
        opened.length = 0;
      }
    };
    const written = (k: number) =>
      inTenant(k, (store) =>
        writeSlotWithDerived(store, tenants[k]?.id as string, tenants[k]?.owner as string),
      );
    const spoiled = (k: number) =>
      inTenant(k, (store) => store.write((tx) => tx.exec("UPDATE d_t2_v1 SET f_f2 = 7")));
    return { at, control, tenants, broken, opened, run, inTenant, written, spoiled };
  }
  const check = ["tenant", "check-derived", "--pause", "0"];
  const numbers = (out: string) => out.split("\n").map((l) => l.split(": ").at(-1));

  it(
    "right, behind, not opened; no content said, nothing written",
    async () => {
      const d = await deployment(["ana", "ben", "cleo", "drew"]);
      for (const k of [0, 1]) await d.written(k);
      await d.spoiled(1);
      d.broken.add(d.tenants[2]?.database as string);
      const last = () =>
        d.inTenant(1, (store) =>
          store.read((tx) => tx.query("SELECT max(seq) AS seq FROM log_events")),
        );
      const before = await last();
      const r = await d.run(check);
      expect(r.code).toBe(0);
      expect(numbers(r.out)).toEqual(["3", "1", "1"]);
      expect(r.err).toBe(
        JSON.stringify({
          warning: "derived_not_checked",
          tenant: d.tenants[2]?.id,
          why: "not_opened",
        }),
      );
      expect(`${r.out}${r.err}`).not.toMatch(/secret|tally|budget/);
      expect((await last()).rows).toEqual(before.rows);
      await d.control.close();
    },
    T,
  );

  it(
    "stopped, then gone on with from where it says: each tenant once",
    async () => {
      const d = await deployment(["ana", "ben", "cleo"]);
      const stop = Promise.withResolvers<void>();
      const databases = d.tenants.map((t) => t.database);
      // The signal comes while the first is being checked; the pause before the second is cut short.
      const r = await d.run(["tenant", "check-derived", "--pause", "60000"], {
        stopped: () => stop.promise,
        openControl: async () => {
          setTimeout(() => stop.resolve(), 0);
          return {
            read: d.control.read.bind(d.control),
            write: d.control.write.bind(d.control),
            close: async () => {},
            onLost: () => {},
          };
        },
      });
      expect(r.code).toBe(130);
      const done = d.opened.length;
      const goOn = /--after (\S+)/.exec(r.out)?.[1];
      const again = await d.run([...check, ...(goOn === undefined ? [] : ["--after", goOn])]);
      expect(again.code).toBe(0);
      expect(d.opened).toEqual(databases);
      expect(numbers(again.out)[0]).toBe(String(databases.length - done));
      await d.control.close();
    },
    T,
  );

  it(
    "a tenant of an older storage format: not checked, and left at that format",
    async () => {
      const d = await deployment(["ana"]);
      const format = () =>
        d.inTenant(0, (store) =>
          store.read((tx) => tx.query("SELECT value FROM meta WHERE key = 'storage_format'")),
        );
      const before = (await format()).rows;
      expect(before).toHaveLength(1);
      const newer = testBackend({
        formatUpgrade: { format: Number((before[0] as { value: string }).value) + 1, steps: [] },
      } as never);
      const r = await d.run(check, {
        backend: { open: (ref, opts) => newer.open(d.at(ref), opts) },
      });
      expect(numbers(r.out)).toEqual(["0", "0", "1"]);
      expect(r.err).toContain('"why":"older_format"');
      expect((await format()).rows).toEqual(before);
      await d.control.close();
    },
    T,
  );

  it(
    "stopped in a pause: no timer is left to keep the process up",
    async () => {
      const d = await deployment(["ana", "ben"]);
      const stop = Promise.withResolvers<void>();
      const timers = () => process.getActiveResourcesInfo().filter((x) => x === "Timeout").length;
      const before = timers();
      const running = d.run(["tenant", "check-derived", "--pause", "60000"], {
        stopped: () => stop.promise,
      });
      await expect.poll(() => d.opened.length, { timeout: 30_000 }).toBe(1);
      await new Promise((f) => setTimeout(f, 500));
      stop.resolve();
      expect((await running).code).toBe(130);
      expect(d.opened).toHaveLength(1);
      expect(timers()).toBeLessThanOrEqual(before);
      await d.control.close();
    },
    T,
  );

  it(
    "a tenant being deleted is not opened",
    async () => {
      const d = await deployment(["ana", "ben"]);
      const r = await d.run([
        "tenant",
        "delete",
        "--tenant",
        d.tenants[0]?.id as string,
        "--yes",
        "--grace",
        "3600",
      ]);
      expect(r.code).toBe(0);
      d.opened.length = 0;
      expect(numbers((await d.run(check)).out)).toEqual(["1", "0", "0"]);
      expect(d.opened).toEqual([d.tenants[1]?.database]);
      await d.control.close();
    },
    T,
  );
});
