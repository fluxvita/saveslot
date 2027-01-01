// `saveslot server tenant check-derived`, `check-left` and `clear-left` (06-cli §4.1): their arguments,
// what the first two count, and what the last clears, on a real
// control database and real tenants, on either backend. Nothing of a tenant is said or changed.
// Fictional names.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TenantPoolOptions } from "@fluxvita/saveslot-service";
import type { ControlDatabase } from "@fluxvita/saveslot-store-postgres";
import { afterAll, describe, expect, it } from "vitest";
import { leaveKey } from "../../service/src/testing/left-key.fixture.ts";
import { writeSlotWithDerived } from "../../service/src/testing/slot-with-derived.fixture.ts";
import { testBackend } from "../../test-backend/src/index.fixture.ts";
import { checkDerivedTarget } from "./server-check-derived-command.ts";
import { clearLeftTarget } from "./server-clear-left-command.ts";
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
    expect(parse().r).toEqual({ what: "derived", pauseMs: 100, timeoutS: 30 });
    expect(parse("--after", "tn_1", "--pause", "0", "--timeout", "5").r).toEqual({
      what: "derived",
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

describe("clear-left: its arguments", () => {
  const parse = (...args: string[]) => clearLeftTarget(args, { err: () => {} });
  it("one tenant, and whether to ask", () => {
    expect(parse("--tenant", "tn_1")).toEqual({ tenant: "tn_1", yes: false });
    expect(parse("--tenant", "tn_1", "--yes")).toEqual({ tenant: "tn_1", yes: true });
  });
  it.each([
    [[]],
    [["tn_1"]],
    [["--tenant", ""]],
    [["--tenant", "tn_1", "--tenant", "tn_2"]],
    [["--user", "ana"]],
  ])("refuses %j with exit 2", (args) => {
    expect(parse(...args)).toBe(2);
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
    /** What a deletion of an earlier version left in it: the block's address. */
    const leaving = (k: number) =>
      inTenant(k, (store) =>
        leaveKey(store, tenants[k]?.id as string, tenants[k]?.owner as string),
      );
    return { at, control, tenants, broken, opened, run, inTenant, written, spoiled, leaving };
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

  it(
    "what earlier deletions left: counted, the tenant named, and cleared once agreed to",
    async () => {
      const d = await deployment(["ana", "ben"]);
      for (const k of [0, 1]) await d.written(k);
      const at = await d.leaving(1);
      const [clean, tenant] = d.tenants.map((t) => t.id) as [string, string];
      const last = async () =>
        (
          await d.inTenant(1, (store) =>
            store.read((tx) => tx.query("SELECT max(seq)::int AS seq FROM log_events")),
          )
        ).rows;
      const left = ["tenant", "check-left", "--pause", "0"];
      const before = await last();
      const counted = await d.run(left);
      expect(counted.code).toBe(0);
      expect(numbers(counted.out)).toEqual(["2", "1", "0"]);
      expect(counted.err).toBe(JSON.stringify({ warning: "left_found", tenant }));

      const clear = (...more: string[]) =>
        d.run(["tenant", "clear-left", "--tenant", tenant, ...more]);
      // No terminal and no --yes; then a no: shown, and nothing written.
      const unasked = await clear();
      expect(unasked.code).toBe(8);
      expect(unasked.out).toContain(at);
      const said = (answer: string) => ({
        terminal: () => ({ readHidden: async () => answer, close: () => {} }),
      });
      expect((await d.run(["tenant", "clear-left", "--tenant", tenant], said("n"))).code).toBe(8);
      expect(await last()).toEqual(before);

      const done = await d.run(["tenant", "clear-left", "--tenant", tenant], said("y"));
      expect({ code: done.code, err: done.err }).toEqual({ code: 0, err: "" });
      expect(done.out).toContain("Cleared: 1");
      expect(`${unasked.out}${done.out}${counted.out}`).not.toMatch(/secret|tally|budget/);
      expect(numbers((await d.run(left)).out)).toEqual(["2", "0", "0"]);

      // Again, and a tenant with none, and no tenant: nothing written.
      const after = await last();
      expect((await clear("--yes")).out).toContain("Nothing was done");
      expect((await d.run(["tenant", "clear-left", "--tenant", clean, "--yes"])).code).toBe(0);
      expect((await d.run(["tenant", "clear-left", "--tenant", "tn_none", "--yes"])).code).toBe(4);
      expect(await last()).toEqual(after);
      await d.control.close();
    },
    T,
  );

  it(
    "clear-left writes nothing to a tenant the server would not serve",
    async () => {
      const d = await deployment(["ana"]);
      await d.written(0);
      await d.leaving(0);
      const t = d.tenants[0] as (typeof d.tenants)[number];
      const sql = (q: string, p: unknown[] = []) =>
        d.control.write((tx) => tx.query(q, p as never));
      const log = () =>
        d.inTenant(0, (store) =>
          store.read((tx) => tx.query("SELECT max(seq)::int AS seq FROM log_events")),
        );
      const before = (await log()).rows;
      const clear = (over: Partial<ServerRestoreIO> = {}) =>
        d.run(["tenant", "clear-left", "--tenant", t.id, "--yes"], over);
      const refused = async (why: string, over?: Partial<ServerRestoreIO>) => {
        const r = await clear(over);
        expect({ why, code: r.code }).toEqual({ why, code: 5 });
        expect(r.err).toContain(`(${why})`);
        expect((await log()).rows).toEqual(before);
      };
      // Shown without a terminal, nothing agreed to: its deletion is in the register from here on.
      expect((await d.run(["tenant", "clear-left", "--tenant", t.id])).code).toBe(8);
      const anchor = async (set: string, unset: string, why: string) => {
        await sql(`UPDATE anchors SET ${set} WHERE tenant = $1`, [t.id]);
        await refused(why);
        await sql(`UPDATE anchors SET ${unset} WHERE tenant = $1`, [t.id]);
      };
      const ahead = "high_water = high_water + 1000";
      const back = "high_water = high_water - 1000";
      await anchor(ahead, back, "log_behind_high_water");
      await anchor(`restore_id = 'x1'`, "restore_id = NULL", "restore_in_progress");
      await anchor(`import_id = 'x1'`, "import_id = NULL", "import_in_progress");

      // An import that holds it, its marker not written yet.
      await sql("UPDATE tenants SET import_holder = 'another' WHERE id = $1", [t.id]);
      await refused("import_in_progress");
      await sql("UPDATE tenants SET import_holder = NULL WHERE id = $1", [t.id]);

      // A deletion carried out that the log has nothing of.
      await sql(
        `INSERT INTO anchor_deletions (tenant, position, entry)
           SELECT tenant, 99, (entry::jsonb || $2::jsonb)::text FROM anchor_deletions
           WHERE tenant = $1 AND position = 0`,
        [t.id, JSON.stringify({ deletion: `pi_${"8".repeat(26)}` })],
      );
      await refused("log_behind_deletion_registry");
      await sql("DELETE FROM anchor_deletions WHERE tenant = $1 AND position = 99", [t.id]);

      // The log goes back while the question is asked.
      const yes = {
        terminal: () => ({
          readHidden: async () => {
            await sql(`UPDATE anchors SET ${ahead} WHERE tenant = $1`, [t.id]);
            return "y";
          },
          close: () => {},
        }),
      };
      const asked = await d.run(["tenant", "clear-left", "--tenant", t.id], yes);
      expect(asked.code).toBe(5);
      expect(asked.err).toContain("(log_behind_high_water)");
      expect((await log()).rows).toEqual(before);
      await sql(`UPDATE anchors SET ${back} WHERE tenant = $1`, [t.id]);

      // Being deleted.
      const deleting = ["tenant", "delete", "--tenant", t.id, "--yes", "--grace", "3600"];
      expect((await d.run(deleting)).code).toBe(0);
      await refused("tenant_deleting");
      const { rows } = await sql("SELECT deletion FROM tenants WHERE id = $1", [t.id]);
      const keep = ["tenant", "delete", "--cancel", (rows[0] as { deletion: string }).deletion];
      expect((await d.run(keep)).code).toBe(0);

      // With none of it, it is cleared.
      expect((await clear()).code).toBe(0);
      expect((await log()).rows).not.toEqual(before);
      await d.control.close();
    },
    T,
  );
});
