// The control database's groups of tables, checked and upgraded the one way (02-architecture
// §8 «The control database's upgrade»). Most cases put a made-up next format and its step in place
// of a group's own, as a tenant storage's injected format upgrade does; there every step records
// itself in a table of the test's, so that a step done twice, or one not done, shows. On either
// backend; the two connections at once on PostgreSQL only (`pnpm test:postgres`).

import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TenantStore } from "@fluxvita/saveslot-kernel";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { TEST_BACKEND, testBackend } from "../../test-backend/src/index.fixture.ts";
import { secondConnection } from "../../test-backend/src/second-connection.fixture.ts";
import { inOrder, type TableFormatOverrides, tableFormats } from "./control-table-formats.ts";
import {
  type ControlUpgradeEvent,
  checkTableFormats,
  TABLE_GROUPS,
  TableFormatError,
  type TableGroup,
  type UpgradeStep,
  upgradeTableGroup,
  upgradeTables,
} from "./control-tables.ts";
import { EXTERNAL_FORMAT, initExternalLogin, openExternalLogin } from "./external-identity.ts";
import { ACCOUNTS_FORMAT, initLocalAccounts, openLocalAccounts } from "./local-accounts.ts";
import { initOAuthTables, OAUTH_FORMAT, openOAuthStore } from "./oauth-store.ts";
import {
  CONTROL_FORMAT,
  CONTROL_UPGRADE_STEPS,
  initControlPlane,
  openControlPlane,
} from "./server-control-plane.ts";
import { initWebTables, WEB_FORMAT, WEB_TABLES } from "./web-sessions.ts";

const T = 120_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-control-tables-"));
afterAll(() => rm(root, { recursive: true, force: true }), T);

let n = 0;
const open: TenantStore[] = [];
afterEach(async () => {
  for (const s of open.splice(0)) await s.close().catch(() => {});
}, T);

/** This version's format of each group, and its key in `control_meta`. */
const OWN: Record<TableGroup, { readonly format: number; readonly key: string }> = {
  control: { format: CONTROL_FORMAT, key: "format" },
  oauth: { format: OAUTH_FORMAT, key: "oauth_format" },
  accounts: { format: ACCOUNTS_FORMAT, key: "accounts_format" },
  external: { format: EXTERNAL_FORMAT, key: "external_format" },
  web: { format: WEB_FORMAT, key: "web_format" },
};

/** A control database with every group made, of this version's formats, and the steps' record. */
async function made(): Promise<{ db: TenantStore; dir: string }> {
  const dir = join(root, String(n++));
  const db = await testBackend().open({ kind: "pglite", dir }, { create: true });
  open.push(db);
  await initControlPlane(db);
  await initOAuthTables(db);
  await initLocalAccounts(db);
  await initExternalLogin(db);
  await initWebTables(db);
  await db.write((tx) =>
    tx.exec("CREATE TABLE steps_done (tables text NOT NULL, step text NOT NULL)"),
  );
  return { db, dir };
}

/** A step from `from` that records itself, and fails while `failing` says so. */
const recording = (
  tables: TableGroup,
  from: number,
  o: { readonly failing?: () => boolean; readonly counts?: Record<string, number> } = {},
): UpgradeStep => ({
  from,
  run: async (tx) => {
    await tx.query("INSERT INTO steps_done (tables, step) VALUES ($1, $2)", [
      tables,
      `${from}->${from + 1}`,
    ]);
    if (o.failing?.() === true) throw Object.assign(new Error("gone"), { sqlState: "08006" });
    return o.counts;
  },
});

/** Each group one format past its own, its one step recording itself (`also` in place of some). */
function nextFormats(also: TableFormatOverrides = {}): TableFormatOverrides {
  const out: TableFormatOverrides = {};
  for (const g of TABLE_GROUPS) {
    const own = OWN[g].format;
    out[g] = {
      current: own + 1,
      steps: [...(g === "control" ? CONTROL_UPGRADE_STEPS : []), recording(g, own)],
      ...also[g],
    };
  }
  return out;
}

const done = async (db: TenantStore) =>
  (
    await db.read((tx) =>
      tx.query<{ tables: string; step: string }>("SELECT tables, step FROM steps_done"),
    )
  ).rows.map((r) => `${r.tables} ${r.step}`);

const formatOf = async (db: TenantStore, g: TableGroup) =>
  (
    await db.read((tx) =>
      tx.query<{ value: string }>("SELECT value FROM control_meta WHERE key = $1", [OWN[g].key]),
    )
  ).rows[0]?.value;

const setFormat = (db: TenantStore, g: TableGroup, v: string) =>
  db.write((tx) => tx.query("UPDATE control_meta SET value = $1 WHERE key = $2", [v, OWN[g].key]));

describe("upgrading the control database's groups of tables", () => {
  it(
    "each group from the format before to its own, in order, each step told with its group and what it counted",
    async () => {
      const { db } = await made();
      const f = tableFormats(
        nextFormats({
          oauth: {
            current: OAUTH_FORMAT + 1,
            steps: [recording("oauth", OAUTH_FORMAT, { counts: { grants_voided: 2 } })],
          },
        }),
      );
      // Older, each refused where it is opened, and by the check of them all.
      await expect(openControlPlane(db, { format: f.control })).rejects.toMatchObject({
        code: "control_format_old",
      });
      await expect(openOAuthStore(db, { format: f.oauth })).rejects.toMatchObject({
        code: "oauth_format_old",
      });
      await expect(openLocalAccounts(db, { format: f.accounts })).rejects.toMatchObject({
        code: "accounts_format_old",
      });
      await expect(openExternalLogin(db, { format: f.external })).rejects.toMatchObject({
        code: "external_format_old",
      });
      await expect(checkTableFormats(db, inOrder(f))).rejects.toMatchObject({
        code: "control_format_old",
        tables: "control",
      });
      const told: ControlUpgradeEvent[] = [];
      // Given in another order: upgraded in TABLE_GROUPS' all the same.
      await upgradeTables(db, [...inOrder(f)].reverse(), { onEvent: (e) => told.push(e) });
      expect(await done(db)).toEqual([
        `control ${CONTROL_FORMAT}->${CONTROL_FORMAT + 1}`,
        `oauth ${OAUTH_FORMAT}->${OAUTH_FORMAT + 1}`,
        `accounts ${ACCOUNTS_FORMAT}->${ACCOUNTS_FORMAT + 1}`,
        `external ${EXTERNAL_FORMAT}->${EXTERNAL_FORMAT + 1}`,
        `web ${WEB_FORMAT}->${WEB_FORMAT + 1}`,
      ]);
      const step = (g: TableGroup) => `${OWN[g].format}->${OWN[g].format + 1}`;
      expect(told).toEqual(
        TABLE_GROUPS.flatMap((g) => [
          { event: "control_upgrading", tables: g, from: OWN[g].format, to: OWN[g].format + 1 },
          {
            event: "control_upgrade_step",
            tables: g,
            step: step(g),
            ...(g === "oauth" ? { counts: { grants_voided: 2 } } : {}),
          },
          { event: "control_upgraded", tables: g, from: OWN[g].format, to: OWN[g].format + 1 },
        ]),
      );
      for (const g of TABLE_GROUPS) expect(await formatOf(db, g)).toBe(String(OWN[g].format + 1));
      await checkTableFormats(db, inOrder(f));
      await openControlPlane(db, { format: f.control });
      await openOAuthStore(db, { format: f.oauth });
      await openLocalAccounts(db, { format: f.accounts });
      await openExternalLogin(db, { format: f.external });
      // Nothing more to do: nothing done, nothing told.
      told.length = 0;
      await upgradeTables(db, inOrder(f), { onEvent: (e) => told.push(e) });
      expect(told).toEqual([]);
      expect(await done(db)).toHaveLength(TABLE_GROUPS.length);
    },
    T,
  );

  it(
    "a group not made is left out; one of a format this version does not know refuses them all, nothing changed",
    async () => {
      const { db } = await made();
      await db.write((tx) =>
        tx.exec("DELETE FROM control_meta WHERE key = 'external_format'; DROP TABLE external_jti"),
      );
      const f = tableFormats(nextFormats());
      // The last group's format unknown: not even the first is upgraded.
      await setFormat(db, "accounts", "x");
      const e = await upgradeTables(db, inOrder(f)).catch((x: unknown) => x);
      expect(e).toBeInstanceOf(TableFormatError);
      expect(e).toMatchObject({ code: "accounts_format_mismatch", tables: "accounts" });
      // Unknown first, though an earlier group is only older.
      await expect(checkTableFormats(db, inOrder(f))).rejects.toMatchObject({
        code: "accounts_format_mismatch",
      });
      expect(await done(db)).toEqual([]);
      expect(await formatOf(db, "control")).toBe(String(CONTROL_FORMAT));
      // Newer than this version's, or older than it upgrades: the same.
      for (const v of [String(ACCOUNTS_FORMAT + 2), "0"]) {
        await setFormat(db, "accounts", v);
        await expect(upgradeTables(db, inOrder(f))).rejects.toMatchObject({
          code: "accounts_format_mismatch",
        });
        expect(await done(db)).toEqual([]);
      }
      // Known again: every group made is upgraded, the external login (not made) left out.
      await setFormat(db, "accounts", String(ACCOUNTS_FORMAT));
      await upgradeTables(db, inOrder(f));
      expect(await done(db)).toEqual([
        `control ${CONTROL_FORMAT}->${CONTROL_FORMAT + 1}`,
        `oauth ${OAUTH_FORMAT}->${OAUTH_FORMAT + 1}`,
        `accounts ${ACCOUNTS_FORMAT}->${ACCOUNTS_FORMAT + 1}`,
        `web ${WEB_FORMAT}->${WEB_FORMAT + 1}`,
      ]);
      expect(await formatOf(db, "external")).toBeUndefined();
      const states = await checkTableFormats(db, inOrder(f));
      expect(states.get("external")).toEqual({ state: "absent" });
    },
    T,
  );

  it(
    "a step that fails stops it there: its group at the last step done, the groups after it as they were; the next run goes on, each step done once",
    async () => {
      const { db } = await made();
      let failing = true;
      // The local accounts two formats on: the second step fails, until it does not.
      const f = tableFormats(
        nextFormats({
          accounts: {
            current: ACCOUNTS_FORMAT + 2,
            steps: [
              recording("accounts", ACCOUNTS_FORMAT),
              recording("accounts", ACCOUNTS_FORMAT + 1, { failing: () => failing }),
            ],
          },
        }),
      );
      const told: ControlUpgradeEvent[] = [];
      const e = await upgradeTables(db, inOrder(f), { onEvent: (x) => told.push(x) }).catch(
        (x: unknown) => x,
      );
      const second = `${ACCOUNTS_FORMAT + 1}->${ACCOUNTS_FORMAT + 2}`;
      expect(e).toBeInstanceOf(TableFormatError);
      expect(e).toMatchObject({
        code: "control_upgrade_failed",
        tables: "accounts",
        step: second,
        sqlState: "08006",
      });
      expect((e as Error).message).not.toContain("gone");
      // The failed step's own record rolled back with it.
      expect(await done(db)).toEqual([
        `control ${CONTROL_FORMAT}->${CONTROL_FORMAT + 1}`,
        `oauth ${OAUTH_FORMAT}->${OAUTH_FORMAT + 1}`,
        `accounts ${ACCOUNTS_FORMAT}->${ACCOUNTS_FORMAT + 1}`,
      ]);
      expect(await formatOf(db, "accounts")).toBe(String(ACCOUNTS_FORMAT + 1));
      expect(await formatOf(db, "external")).toBe(String(EXTERNAL_FORMAT));
      expect(told.filter((x) => x.event === "control_upgraded").map((x) => x.tables)).toEqual([
        "control",
        "oauth",
      ]);
      await expect(checkTableFormats(db, inOrder(f))).rejects.toMatchObject({
        code: "accounts_format_old",
      });
      failing = false;
      await upgradeTables(db, inOrder(f));
      expect(await done(db)).toEqual([
        `control ${CONTROL_FORMAT}->${CONTROL_FORMAT + 1}`,
        `oauth ${OAUTH_FORMAT}->${OAUTH_FORMAT + 1}`,
        `accounts ${ACCOUNTS_FORMAT}->${ACCOUNTS_FORMAT + 1}`,
        `accounts ${second}`,
        `external ${EXTERNAL_FORMAT}->${EXTERNAL_FORMAT + 1}`,
        `web ${WEB_FORMAT}->${WEB_FORMAT + 1}`,
      ]);
      await checkTableFormats(db, inOrder(f));
    },
    T,
  );

  it(
    "made anew, a group is of the format given; a step that is SQL runs as it is",
    async () => {
      const { db } = await made();
      const f = tableFormats({
        oauth: {
          current: OAUTH_FORMAT + 1,
          steps: [{ from: OAUTH_FORMAT, run: "CREATE TABLE oauth_extra (id text PRIMARY KEY)" }],
        },
      });
      await upgradeTables(db, inOrder(f));
      const t = await db.read((tx) =>
        tx.query<{ t: string | null }>("SELECT to_regclass('oauth_extra')::text AS t"),
      );
      expect(t.rows[0]?.t).toBe("oauth_extra");
      expect(await formatOf(db, "oauth")).toBe(String(OAUTH_FORMAT + 1));
      // Every group but the OAuth tables is of its own format: nothing else was upgraded.
      for (const g of ["control", "accounts", "external"] as const)
        expect(await formatOf(db, g)).toBe(String(OWN[g].format));
    },
    T,
  );
});

describe("the instants of a login, added to the formats before them", () => {
  it(
    "leaves every row as it was, with none of the new instants, and the tables, the one added with them too, as they are made new",
    async () => {
      const { db } = await made();
      const columns = async () =>
        (
          await db.read((tx) =>
            tx.query(
              `SELECT table_name, column_name, ordinal_position, data_type, is_nullable
                 FROM information_schema.columns
                 WHERE table_name IN ('web_logins', 'external_logins', 'oauth_grants',
                   'oauth_codes', 'pending_operations', 'recent_login_issues')
                 ORDER BY table_name, ordinal_position`,
            ),
          )
        ).rows as { table_name: string; column_name: string }[];
      const names = (rows: Awaited<ReturnType<typeof columns>>) =>
        rows.map((r) => `${r.table_name}.${r.column_name}`);
      const added = [
        "external_logins.created_at",
        "external_logins.auth_time",
        "oauth_grants.auth_time",
        "web_logins.created_at",
      ];
      const fresh = names(await columns());
      expect(fresh.filter((c) => added.includes(c))).toEqual(added);
      // As the formats before left them.
      await db.write((tx) =>
        tx.exec(`ALTER TABLE web_logins DROP COLUMN created_at;
          ALTER TABLE external_logins DROP COLUMN created_at, DROP COLUMN auth_time, DROP COLUMN email;
          ALTER TABLE oauth_grants DROP COLUMN auth_time;
          ALTER TABLE oauth_codes DROP COLUMN slot_range;
          DROP TABLE pending_operations;
          DROP TABLE recent_login_issues;
          INSERT INTO accounts (id, name, password_hash, state) VALUES ('u_l', 'l', 'x', 'active');
          INSERT INTO web_logins (id, cookie_hash, user_id, expires_at)
            VALUES ('wl', 'c1', 'u_l', '2099-01-01T00:00:00.000Z');
          INSERT INTO external_users (issuer, subject, user_id, state)
            VALUES ('i', 's', 'u_e', 'active');
          INSERT INTO external_logins (id, cookie_hash, user_id, sid, expires_at)
            VALUES ('el', 'c2', 'u_e', 'sid', '2099-01-01T00:00:00.000Z');`),
      );
      await setFormat(db, "oauth", "5");
      await setFormat(db, "accounts", "1");
      await setFormat(db, "external", "3");

      const told: ControlUpgradeEvent[] = [];
      await upgradeTables(db, inOrder(tableFormats()), { onEvent: (e) => told.push(e) });
      expect(told.flatMap((e) => ("step" in e ? [`${e.tables} ${e.step}`] : []))).toEqual([
        "oauth 5->6",
        "accounts 1->2",
        "external 3->4",
        "external 4->5",
      ]);
      expect(names(await columns())).toEqual(fresh);
      const rows = await db.read((tx) =>
        tx.query(`SELECT id, created_at, NULL AS auth_time FROM web_logins
          UNION ALL SELECT id, created_at, auth_time FROM external_logins ORDER BY id`),
      );
      expect(rows.rows).toEqual([
        { id: "el", created_at: null, auth_time: null },
        { id: "wl", created_at: null, auth_time: null },
      ]);
    },
    T,
  );
});

describe("a group of tables this version does not know", () => {
  it(
    "a later version's group: checking and upgrading both refuse it, naming it and its version, nothing changed; the web group records its own",
    async () => {
      const { db } = await made();
      expect(
        (
          await db.read((tx) =>
            tx.query<{ value: string }>("SELECT value FROM control_meta WHERE key = 'web_since'"),
          )
        ).rows,
      ).toEqual([{ value: WEB_TABLES.since }]);
      const f = tableFormats({
        oauth: {
          current: OAUTH_FORMAT + 1,
          steps: [{ from: OAUTH_FORMAT, run: "CREATE TABLE oauth_extra (id text PRIMARY KEY)" }],
        },
      });
      await db.write((tx) =>
        tx.exec(`UPDATE control_meta SET value = '${OAUTH_FORMAT - 1}' WHERE key = 'oauth_format';
          INSERT INTO control_meta (key, value) VALUES ('sharing_format', '1'), ('sharing_since', '99.0.0');`),
      );
      const refused = (p: Promise<unknown>) =>
        p.then(
          () => undefined,
          (e: unknown) => e,
        );
      for (const e of [
        await refused(checkTableFormats(db, inOrder(f))),
        await refused(upgradeTables(db, inOrder(f))),
      ]) {
        expect(e).toBeInstanceOf(TableFormatError);
        expect(e).toMatchObject({ code: "unknown_table_group", group: "sharing", since: "99.0.0" });
      }
      // Nothing upgraded: the older group as it was.
      expect(await formatOf(db, "oauth")).toBe(String(OAUTH_FORMAT - 1));
      // A key that only ends like one, of no group's shape, is not a group.
      await db.write((tx) =>
        tx.exec(`DELETE FROM control_meta WHERE key LIKE 'sharing%';
          UPDATE control_meta SET value = '${OAUTH_FORMAT}' WHERE key = 'oauth_format';
          INSERT INTO control_meta (key, value) VALUES ('Not A Group_format', '1');`),
      );
      await expect(checkTableFormats(db, inOrder(tableFormats()))).resolves.toBeDefined();
      // Without its version: none given.
      await db.write((tx) =>
        tx.exec(`DELETE FROM control_meta WHERE key = 'Not A Group_format';
          INSERT INTO control_meta (key, value) VALUES ('sharing_format', '1');`),
      );
      const bare = await refused(checkTableFormats(db, inOrder(tableFormats())));
      expect(bare).toMatchObject({ code: "unknown_table_group", group: "sharing" });
      expect((bare as TableFormatError).since).toBeUndefined();
    },
    T,
  );
});

describe("steps another process did meanwhile", () => {
  /** `db`, with `before` run as another process would, ahead of its first write. */
  const otherFirst = (db: TenantStore, before: string) => {
    let first = true;
    return {
      read: db.read.bind(db),
      write: async <T>(fn: Parameters<TenantStore["write"]>[0]) => {
        if (first) {
          first = false;
          await db.write((tx) => tx.exec(before));
        }
        return db.write(fn) as Promise<T>;
      },
    } as TenantStore;
  };

  it(
    "are not told: all of a group's done by another, nothing is told; the first done by another, the upgrade is told from the second",
    async () => {
      const { db } = await made();
      const two = (g: TableGroup) => ({
        current: OWN[g].format + 2,
        steps: [recording(g, OWN[g].format), recording(g, OWN[g].format + 1)],
      });
      const f = tableFormats({ accounts: two("accounts"), external: two("external") });
      const told: ControlUpgradeEvent[] = [];
      // The local accounts: both steps done by another before this one's first.
      await upgradeTableGroup(
        otherFirst(
          db,
          `UPDATE control_meta SET value = '${ACCOUNTS_FORMAT + 2}' WHERE key = 'accounts_format'`,
        ),
        f.accounts,
        { onEvent: (e) => told.push(e) },
      );
      expect(told).toEqual([]);
      expect(await done(db)).toEqual([]);
      // The external login: its first step done by another; this one does the second.
      await upgradeTableGroup(
        otherFirst(
          db,
          `UPDATE control_meta SET value = '${EXTERNAL_FORMAT + 1}' WHERE key = 'external_format'`,
        ),
        f.external,
        { onEvent: (e) => told.push(e) },
      );
      const second = `${EXTERNAL_FORMAT + 1}->${EXTERNAL_FORMAT + 2}`;
      expect(told).toEqual([
        {
          event: "control_upgrading",
          tables: "external",
          from: EXTERNAL_FORMAT + 1,
          to: EXTERNAL_FORMAT + 2,
        },
        { event: "control_upgrade_step", tables: "external", step: second },
        {
          event: "control_upgraded",
          tables: "external",
          from: EXTERNAL_FORMAT + 1,
          to: EXTERNAL_FORMAT + 2,
        },
      ]);
      expect(await done(db)).toEqual([`external ${second}`]);
    },
    T,
  );
});

describe.skipIf(TEST_BACKEND !== "postgres")(
  "upgrading the control database's groups from two connections at once",
  () => {
    it(
      "each step done once, both succeed",
      async () => {
        for (let round = 0; round < 5; round++) {
          const { db, dir } = await made();
          const f = tableFormats(nextFormats());
          const [a, b] = await Promise.all([secondConnection(dir), secondConnection(dir)]);
          try {
            const told: ControlUpgradeEvent[][] = [[], []];
            const results = await Promise.allSettled([
              upgradeTables(a, inOrder(f), { onEvent: (e) => told[0]?.push(e) }),
              upgradeTables(b, inOrder(f), { onEvent: (e) => told[1]?.push(e) }),
            ]);
            expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
            // Each group's one step was done by one of the two, and told by that one only.
            for (const g of TABLE_GROUPS) {
              const by = told.map((t) => t.filter((e) => e.tables === g).map((e) => e.event));
              expect(by.flat().sort()).toEqual([
                "control_upgrade_step",
                "control_upgraded",
                "control_upgrading",
              ]);
              expect(by.filter((x) => x.length > 0)).toHaveLength(1);
            }
            expect((await done(db)).sort()).toEqual(
              TABLE_GROUPS.map((g) => `${g} ${OWN[g].format}->${OWN[g].format + 1}`).sort(),
            );
          } finally {
            await a.close();
            await b.close();
          }
        }
      },
      T,
    );
  },
);
