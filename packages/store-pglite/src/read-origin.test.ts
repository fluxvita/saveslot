// The read origin (12-artifacts/03-evaluation «Read records and read origin»): what the service
// gives a read made for an Artifact is recorded on that read and listed by `reads.list`, which can
// filter by it; a caller cannot give one. And the step from storage format 6 to 7, which adds its
// column (02-architecture §8 «The current state»). Fictional data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createOpsContext,
  createTenant,
  loadRsql,
  META_KEYS,
  readsList,
  STORAGE_FORMAT_VERSION,
  schemaDraft,
  sql,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { toFormat6InTx } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"7".repeat(26)}`;
const USER = `u_${"4".repeat(26)}`;
const AR = `ar_${"A".repeat(16)}`;
const OTHER = `ar_${"B".repeat(16)}`;

const roots: string[] = [];
const tenantDir = (): string => {
  const root = mkdtempSync(join(tmpdir(), "saveslot-read-origin-"));
  roots.push(root);
  return join(root, "tenant");
};
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
}, T);
const ref = (dir: string) => ({ kind: "pglite", dir }) as const;

let minute = 0;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: `2026-12-12T04:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

const SELECT = { sql: "SELECT note FROM expenses" };

/** A new store of the kernel's format with a slot `ledger` holding two rows, open. */
async function made(dir: string): Promise<TenantStore> {
  const s = await testBackend().open(ref(dir), { create: true });
  await createTenant(s, ctx());
  await schemaDraft(s, ctx(), {
    document: {
      slot: "ledger",
      base_version: null,
      timezone: "Asia/Shanghai",
      tables: [
        {
          name: "expenses",
          kind: "base",
          description: "one row per expense",
          time: { type: "event", field: "date" },
          fields: [
            { name: "date", type: "date", required: true, description: "the day" },
            { name: "note", type: "text", description: "what for" },
          ],
        },
      ],
    },
  });
  await write(s, ctx(), {
    sv: 1,
    ops: ["lunch", "taxi"].map((note, i) => ({
      intent: "insert",
      table: "expenses",
      set: { date: `2026-12-0${i + 1}`, note },
    })),
  });
  return s;
}

/** The `sql` reads listed, oldest first, with their origin. */
async function sqlReads(s: TenantStore, params: Record<string, unknown> = {}) {
  const r = await readsList(s, ctx(), { limit: 200, ...params });
  return r.reads
    .filter((x) => x.operation === "sql")
    .reverse()
    .map((x) => ({ read: x.read, origin: x.origin }));
}

beforeAll(async () => {
  await loadRsql();
}, T);

describe("the read origin", () => {
  it(
    "is recorded on the read the service gives it to, and listed as given",
    async () => {
      const s = await made(tenantDir());
      await sql(s, ctx(), SELECT);
      await sql(s, ctx(), SELECT, { origin: { artifact: AR, rev: 2 } });
      await sql(s, ctx(), SELECT, { origin: { artifact: OTHER, rev: 0, trial: true } });
      expect((await sqlReads(s)).map((x) => x.origin)).toEqual([
        undefined,
        { artifact: AR, rev: 2 },
        { artifact: OTHER, rev: 0, trial: true },
      ]);
      await s.close();
    },
    T,
  );

  it(
    "reads.list filters by it, and a later page keeps the filter",
    async () => {
      const s = await made(tenantDir());
      for (let i = 0; i < 3; i++) {
        await sql(s, ctx(), SELECT, { origin: { artifact: AR, rev: 1 } });
        await sql(s, ctx(), SELECT, { origin: { artifact: OTHER, rev: 1 } });
      }
      await sql(s, ctx(), SELECT);
      const all = await sqlReads(s, { origin_artifact: AR });
      expect(all.map((x) => x.origin?.artifact)).toEqual([AR, AR, AR]);
      const first = await readsList(s, ctx(), { origin_artifact: AR, limit: 2 });
      expect(first.reads.map((x) => x.origin?.artifact)).toEqual([AR, AR]);
      const next = await readsList(s, ctx(), {
        origin_artifact: AR,
        limit: 2,
        position: first.next_position,
      });
      expect(next.reads.map((x) => x.origin?.artifact)).toEqual([AR]);
      await s.close();
    },
    T,
  );

  it(
    "a position is of its filter: refused without it or with another; without one, as before",
    async () => {
      const s = await made(tenantDir());
      for (let i = 0; i < 2; i++) {
        await sql(s, ctx(), SELECT, { origin: { artifact: AR, rev: 1 } });
        await sql(s, ctx(), SELECT, { origin: { artifact: OTHER, rev: 1 } });
      }
      const filtered = await readsList(s, ctx(), { origin_artifact: AR, limit: 1 });
      const position = filtered.next_position;
      expect(position).toBeDefined();
      for (const other of [{}, { origin_artifact: OTHER }])
        await expect(readsList(s, ctx(), { ...other, limit: 1, position })).rejects.toMatchObject({
          code: "invalid_argument",
        });
      // Without the filter, a position's identity is what it was before the filter existed: a
      // cursor given out by the previous version stays good.
      const plain = await readsList(s, ctx(), { limit: 1 });
      const decoded = JSON.parse(
        Buffer.from(String(plain.next_position), "base64url").toString("utf8"),
      ) as { q: string };
      expect(decoded.q).toBe("5933c022ee945fb6f5e3433e97f1f83f");
      await s.close();
    },
    T,
  );

  it(
    "a filter that is no Artifact ID is refused, not answered empty",
    async () => {
      const s = await made(tenantDir());
      for (const bad of ["ar_aaaaaaaaaaaaaaaa", "ar_ABC", "rd_AAAAAAAAAAAAAAAA"])
        await expect(readsList(s, ctx(), { origin_artifact: bad })).rejects.toMatchObject({
          code: "invalid_argument",
        });
      await s.close();
    },
    T,
  );

  it(
    "a caller cannot give one: `origin` is no parameter of sql",
    async () => {
      const s = await made(tenantDir());
      await expect(
        sql(s, ctx(), { ...SELECT, origin: { artifact: AR, rev: 1 } }),
      ).rejects.toMatchObject({
        code: "invalid_argument",
      });
      await s.close();
    },
    T,
  );
});

describe("the step from storage format 6 to 7", () => {
  const formatOf = (s: TenantStore) =>
    s.read(async (tx) =>
      Number(
        (
          await tx.query<{ value: string }>("SELECT value FROM meta WHERE key = $1", [
            META_KEYS.storageFormat,
          ])
        ).rows[0]?.value,
      ),
    );
  const originColumn = (s: TenantStore) =>
    s.read(
      async (tx) =>
        (
          await tx.query<{ c: string; t: string; n: string }>(
            `SELECT column_name AS c, data_type AS t, is_nullable AS n FROM information_schema.columns
              WHERE table_schema = 'public' AND table_name = 'read_log' AND column_name = 'origin'`,
          )
        ).rows,
    );

  it(
    "adds read_log.origin, empty on the reads already there, and the store reads and records as before",
    async () => {
      // The step from 6 to 7 adds it; the store is upgraded to the kernel's format, by way of 7.
      expect(STORAGE_FORMAT_VERSION).toBeGreaterThanOrEqual(7);
      const dir = tenantDir();
      const s = await made(dir);
      await sql(s, ctx(), SELECT);
      const before = await sqlReads(s);
      await s.write((tx) => toFormat6InTx(tx));
      // The store is closed at once: a backend checks the format at each transaction, and this
      // one is no longer of its format.
      await s.close();

      // Opened by the kernel's backend: the step runs.
      const up = await testBackend().open(ref(dir));
      expect(await formatOf(up)).toBe(STORAGE_FORMAT_VERSION);
      expect(await originColumn(up)).toEqual([{ c: "origin", t: "jsonb", n: "YES" }]);
      expect(await sqlReads(up)).toEqual(before);
      await sql(up, ctx(), SELECT, { origin: { artifact: AR, rev: 1 } });
      expect((await sqlReads(up)).map((x) => x.origin)).toEqual([
        undefined,
        { artifact: AR, rev: 1 },
      ]);
      await up.close();
    },
    T,
  );
});
