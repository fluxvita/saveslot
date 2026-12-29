// The role restricted SQL runs as (02-architecture §7 «Restricted SQL on PostgreSQL»), on
// PostgreSQL, as a service's role that is no superuser. That a statement ran as the role is told
// by row security: a table with it on and no policy shows its rows to its owner alone.

import { readFileSync } from "node:fs";
import {
  createOpsContext,
  createTenant,
  loadRsql,
  noteSqlReader,
  resumeMigrations,
  schemaDraft,
  sql,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { startMigrationForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_BACKEND } from "../../test-backend/src/index.fixture.ts";
import {
  type RoleDatabase,
  roleDatabase,
  roleName,
} from "../../test-backend/src/role-database.fixture.ts";
import { ident } from "./app-storage.ts";
import { MissingGrants, openSqlRole } from "./sql-role.ts";

const T = 120_000;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

it("a table the role may not read is told once a minute for each tenant", () => {
  let now = 0;
  const told: [string, number][] = [];
  const m = new MissingGrants((tenant, n) => told.push([tenant, n]), { now: () => now });
  m.tell("a", 1);
  m.tell("a", 2);
  m.tell("b", 1);
  now = 59_999;
  m.tell("a", 3);
  now = 60_000;
  m.tell("a", 4);
  expect(told).toEqual([
    ["a", 1],
    ["b", 1],
    ["a", 4],
  ]);
});

describe.skipIf(TEST_BACKEND !== "postgres")("restricted SQL's role, on PostgreSQL", () => {
  const made: { db: RoleDatabase; store: TenantStore; others: string[] }[] = [];
  beforeAll(loadRsql, T);
  afterAll(async () => {
    for (const { db, store, others } of made) {
      await store.close();
      await db.drop(others);
    }
  }, T);

  let minute = 0;
  const ctx = () =>
    createOpsContext({
      tenant: `tn_${"3".repeat(26)}`,
      actor: `u_${"4".repeat(26)}`,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_key_window: 86_400_000,
      idempotency_window: 600_000,
      now: new Date(Date.UTC(2026, 10, 5, 8, ++minute)).toISOString(),
      confirmation: null,
    });
  const table = (name: string) => ({
    name,
    kind: "base",
    description: name,
    time: { type: "none" },
    fields: [{ name: "word", type: "text", description: "a word" }],
  });
  const draft = (store: TenantStore, base: number | null, names: string[]) =>
    schemaDraft(store, ctx(), {
      document: { slot: "home", base_version: base, timezone: "UTC", tables: names.map(table) },
    } as never);

  /** A tenant with the table `notes` and a row, in a database of a role that is no superuser. */
  const tenant = async (name: string, createrole: boolean) => {
    const db = await roleDatabase({ name, createrole, tenant: true });
    const role = roleName(`${name}_sql`);
    const store = await db.openStore();
    made.push({ db, store, others: [role] });
    await createTenant(store, ctx());
    await draft(store, null, ["notes"]);
    await write(store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: "the word is plum" }],
      ops: [{ intent: "insert", table: "notes", set: { word: "plum" } }],
    } as never);
    return { db, role, store };
  };
  const ask = async (store: TenantStore, text = "SELECT word FROM notes") =>
    ((await sql(store, ctx(), { sql: text } as never)) as Any).rows;
  /** The tables of the tenant the role may read. */
  const readable = async (db: RoleDatabase, role: string) =>
    (
      await db.asServer(
        `SELECT c.relname AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'public' AND c.relkind = 'r' AND has_table_privilege($1, c.oid, 'SELECT')
          ORDER BY 1`,
        [role],
      )
    ).rows.map((x) => x["t"]);

  it(
    "made and granted; a statement runs as it, and the transaction goes on as the service's",
    async () => {
      const { db, role, store } = await tenant("sqlrole_a", true);
      expect(await openSqlRole(store, role)).toEqual({ enabled: true });
      expect(await openSqlRole(store, role)).toEqual({ enabled: true });
      // Of all the tenant's tables, the log's among them, the business table alone.
      expect(await readable(db, role)).toEqual(["t_t1_v1"]);

      noteSqlReader(store, { role });
      expect(await ask(store)).toEqual([["plum"]]);
      await db.asServer("ALTER TABLE t_t1_v1 ENABLE ROW LEVEL SECURITY");
      expect(await ask(store)).toEqual([]);
      noteSqlReader(store, undefined);
      expect(await ask(store)).toEqual([["plum"]]);
    },
    T,
  );

  it(
    "a table made later may be read from the transaction making it, with the role noted",
    async () => {
      const { db, role, store } = await tenant("sqlrole_b", true);
      expect(await openSqlRole(store, role)).toEqual({ enabled: true });
      const missing: number[] = [];
      noteSqlReader(store, { role, onMissing: (n) => missing.push(n) });
      await draft(store, 1, ["notes", "places"]);
      expect(await readable(db, role)).toEqual(["t_t1_v1", "t_t2_v2"]);
      expect(await ask(store, "SELECT word FROM places")).toEqual([]);
      expect(missing).toEqual([]);
    },
    T,
  );

  it(
    "a derived table, and a table rebuilt by a migration and the derived one filled again: each granted",
    async () => {
      const { db, role, store } = await tenant("sqlrole_f", true);
      expect(await openSqlRole(store, role)).toEqual({ enabled: true });
      const missing: number[] = [];
      noteSqlReader(store, { role, onMissing: (n) => missing.push(n) });
      const counted = (rule: string) => ({
        name: "counted",
        kind: "derived",
        description: "notes by word",
        rule: { sql: rule, time_dependency: "none" },
        fields: [
          { name: "word", description: "the word" },
          { name: "n", description: "how many notes" },
        ],
      });
      const define = (base: number, tables: unknown[]) =>
        schemaDraft(store, ctx(), {
          document: { slot: "home", base_version: base, timezone: "UTC", tables },
        } as never);
      const RULE = "SELECT word, count(*) AS n FROM notes GROUP BY word";
      await define(1, [table("notes"), counted(RULE)]);
      expect(await ask(store, "SELECT word FROM counted")).toEqual([["plum"]]);
      const before = await readable(db, role);
      expect(before).toHaveLength(2);

      // A field more on a table with rows: rebuilt, once confirmed; the rule changed as well.
      const notes = table("notes");
      const more = { name: "more", type: "text", description: "more" };
      await define(2, [
        { ...notes, fields: [...notes.fields, more] },
        counted("SELECT word, count(*) AS n FROM notes WHERE word <> 'fig' GROUP BY word"),
      ]);
      await store.write(async (tx) => {
        const [x] = (
          await tx.query<{ slot_id: string }>(
            "SELECT slot_id FROM schema_versions WHERE sv = 3 AND state = 'pending'",
          )
        ).rows;
        const { actor, now } = ctx();
        await startMigrationForTests(tx, {
          slot: x?.slot_id as string,
          from: 2,
          to: 3,
          id: `m_${"1".repeat(16)}`,
          actor,
          now,
        });
      });
      const r = await resumeMigrations(store, { now: ctx().now });
      expect(r.map((x: Any) => x.outcome)).toEqual(["switched"]);
      expect(await ask(store, "SELECT word, more FROM notes")).toEqual([["plum", null]]);
      expect(await ask(store, "SELECT word FROM counted")).toEqual([["plum"]]);
      const after = await readable(db, role);
      expect(after.filter((t) => !before.includes(t)).length).toBeGreaterThan(0);
      expect(missing).toEqual([]);
    },
    T,
  );

  it(
    "a table it may not read: answered as the service's role, and told; the next opening grants it",
    async () => {
      const { db, role, store } = await tenant("sqlrole_c", true);
      await openSqlRole(store, role);
      const missing: number[] = [];
      noteSqlReader(store, { role, onMissing: (n) => missing.push(n) });
      await db.asServer(`REVOKE SELECT ON t_t1_v1 FROM ${ident(role)}`);
      expect(await ask(store)).toEqual([["plum"]]);
      expect(missing).toEqual([1]);
      expect(await openSqlRole(store, role)).toEqual({ enabled: true });
      expect(await ask(store)).toEqual([["plum"]]);
      expect(missing).toEqual([1]);
    },
    T,
  );

  it(
    "refused for a privilege while it runs: rejected, not run again as the service's role",
    async () => {
      const { db, role, store } = await tenant("sqlrole_d", true);
      await openSqlRole(store, role);
      // A policy with a function the role may not call: the owner, whom no policy holds, reads on.
      for (const x of [
        "CREATE FUNCTION public.no() RETURNS boolean LANGUAGE sql AS 'SELECT true'",
        "REVOKE EXECUTE ON FUNCTION public.no() FROM PUBLIC",
        "CREATE POLICY p ON t_t1_v1 USING (public.no())",
        "ALTER TABLE t_t1_v1 ENABLE ROW LEVEL SECURITY",
      ])
        await db.asServer(x);
      expect(await ask(store)).toEqual([["plum"]]);
      noteSqlReader(store, { role });
      await expect(ask(store)).rejects.toMatchObject({ code: "sql_rejected" });
      // The connection goes on as the service's role.
      noteSqlReader(store, undefined);
      expect(await ask(store)).toEqual([["plum"]]);
    },
    T,
  );

  it(
    "the functions a superuser may take back as the guide says: refused as the role, all else as before",
    async () => {
      const { db, role, store } = await tenant("sqlrole_g", true);
      await openSqlRole(store, role);
      noteSqlReader(store, { role });
      // A statement past the allowlist: the service's role set back, then a text executed.
      const past = () =>
        db.asRole(async (tx) => {
          await tx.query(`SET LOCAL ROLE ${ident(role)}`);
          return (
            await tx.query<{ x: string }>(
              `SELECT set_config('role', $1, true),
                 query_to_xml('SELECT count(*) AS n FROM log_events', true, true, '')::text AS x`,
              [db.role],
            )
          ).rows[0]?.x;
        });
      expect(await past()).toContain("<n>");
      for (const edition of ["docs/guide", "docs/zh-CN/guide"]) {
        const guide = readFileSync(
          new URL(`../../../${edition}/13-self-hosting.md`, import.meta.url),
          "utf8",
        );
        const block = /```sql\n(DO \$\$[\s\S]*?\$\$;)\n```/.exec(guide)?.[1];
        expect(block).toContain("TO saveslot'");
        await db.asServer((block as string).replace("TO saveslot'", `TO ${ident(db.role)}'`));
      }
      await expect(past()).rejects.toThrow(/permission denied for function query_to_xml/);
      // Reads, writes (which take an advisory lock) and new tables go on.
      await write(store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: "the word is fig" }],
        ops: [{ intent: "insert", table: "notes", set: { word: "fig" } }],
      } as never);
      await draft(store, 1, ["notes", "places"]);
      expect(await ask(store, "SELECT word FROM notes ORDER BY word")).toEqual([["fig"], ["plum"]]);
    },
    T,
  );

  it(
    "no role and none it may make; one with an attribute or in another role: not used, and why",
    async () => {
      const { db, role, store } = await tenant("sqlrole_e", false);
      expect(await openSqlRole(store, role)).toEqual({ enabled: false, why: "no_role" });
      await db.asServer(`CREATE ROLE ${ident(role)} NOLOGIN`);
      expect(await openSqlRole(store, role)).toEqual({ enabled: false, why: "no_role" });
      await db.asServer(`GRANT ${ident(role)} TO ${ident(db.role)} WITH INHERIT FALSE, SET TRUE`);
      await db.asServer(`GRANT pg_read_all_data TO ${ident(role)}`);
      expect(await openSqlRole(store, role)).toEqual({ enabled: false, why: "role_attributes" });
      await db.asServer(`REVOKE pg_read_all_data FROM ${ident(role)}`);
      await db.asServer(`ALTER ROLE ${ident(role)} CREATEDB`);
      expect(await openSqlRole(store, role)).toEqual({ enabled: false, why: "role_attributes" });
      await db.asServer(`ALTER ROLE ${ident(role)} NOCREATEDB`);
      expect(await openSqlRole(store, role)).toEqual({ enabled: true });
    },
    T,
  );
});
