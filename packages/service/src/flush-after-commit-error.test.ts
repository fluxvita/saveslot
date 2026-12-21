// A flush of the local read buffer whose COMMIT went through but was answered with an error
// (02-architecture §7 «Durability of read_log»): its reads are put back though written; the next
// flush skips them by their IDs, so each read is written once and the writes after it go through.
// PGlite only: the server mode writes each read before it answers, with no buffer.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readBufferOf, type StorageBackend, schemaDraft } from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TEST_BACKEND, testBackend } from "../../test-backend/src/index.fixture.ts";
import { CursorKeys } from "./cursor.ts";
import { type HomeLock, initLocalHome } from "./local-init.ts";
import {
  closeLocalTenant,
  type LocalTenant,
  localUserContext,
  openLocalTenant,
} from "./local-tenant.ts";
import { runOperation } from "./operations.ts";

const NOW = "2026-12-18T09:00:00.000Z";
const T = 120_000;
const root = mkdtempSync(join(tmpdir(), "saveslot-flush-commit-"));
const backend: StorageBackend = testBackend();
const noLock: HomeLock = { acquire: async () => ({ release: async () => {} }) };
let t: LocalTenant;
let keys: CursorKeys;

const op = (operation: string, params: Record<string, unknown>) =>
  runOperation({
    tenant: { tenant: t.tenant, store: t.store, anchor: t.anchor, connections: {} as never },
    cursors: keys,
    operation: operation as never,
    call: { ctx: { ...localUserContext(t, { now: NOW }), task: "notes" }, params, scopes: [] },
    warn: () => {},
  });

const page = (text: string) => ({
  sv: 1,
  evidence: [{ kind: "user_message", text: `the page reads ${text}` }],
  ops: [{ table: "notes.pages", intent: "insert", set: { text } }],
});

const count = async (sql: string): Promise<number> =>
  Number(
    ((await t.store.read((tx) => tx.query(sql))).rows[0] as { n: number | bigint } | undefined)
      ?.n ?? 0,
  );

describe.skipIf(TEST_BACKEND === "postgres")(
  "a flush whose COMMIT went through, answered with an error",
  () => {
    beforeAll(async () => {
      const home = join(root, "home");
      await initLocalHome({ home, backend, lock: noLock, now: NOW });
      const r = await openLocalTenant({ home, backend, now: () => NOW });
      if (!r.ok) throw new Error(r.failure);
      t = r.tenant;
      keys = await CursorKeys.open(home, NOW);
      await schemaDraft(t.store, { ...localUserContext(t, { now: NOW }), task: "schema" }, {
        document: {
          slot: "notes",
          base_version: null,
          timezone: "UTC",
          tables: [
            {
              name: "pages",
              kind: "base",
              description: "Pages of notes",
              time: { type: "none" },
              fields: [{ name: "text", type: "text", description: "What the page says" }],
            },
          ],
        },
      } as never);
    }, T);
    afterAll(async () => {
      await closeLocalTenant(t).catch(() => {});
      rmSync(root, { recursive: true, force: true });
    }, T);

    it(
      "each read is written once, and the writes after it go through",
      async () => {
        // Two reads in the buffer.
        await op("query", { table: "notes.pages" });
        await op("query", { table: "notes.pages" });
        const buffered = readBufferOf(t.store)
          .entries()
          .map((e) => e.read);
        expect(buffered).toHaveLength(2);
        // The DB Worker commits the next transaction, the write's own flush, and its answer comes
        // back as an error: the flush puts its reads back, and the write does not run.
        const store = t.store as unknown as {
          _call: (request: { kind: string }) => Promise<unknown>;
        };
        const original = store._call;
        let failed = false;
        store._call = async function (this: unknown, request: { kind: string }) {
          const r = await original.call(this, request);
          if (request.kind === "commit" && !failed) {
            failed = true;
            throw Object.assign(new Error("an answer that did not come back"), {
              code: "query_failed",
            });
          }
          return r;
        };
        try {
          // The write's own transaction never opened: certainly not applied, the reads' flush not
          // counted against it (the stores mark that failure, `markReadsNotWritten`).
          await expect(op("write", page("first"))).rejects.toMatchObject({
            code: "internal",
            detail: { reason: "not_applied" },
          });
        } finally {
          store._call = original;
        }
        expect(failed).toBe(true);
        expect(await count("SELECT count(*) AS n FROM read_log")).toBe(2);
        expect(
          readBufferOf(t.store)
            .entries()
            .map((e) => e.read),
        ).toEqual(buffered);
        // The next writes go through; each read is written once.
        await op("write", page("second"));
        await op("write", page("third"));
        expect(readBufferOf(t.store).size).toBe(0);
        const ids = buffered.map((_, i) => `$${i + 1}`).join(", ");
        const per = await t.store.read((tx) =>
          tx.query<{ n: number | bigint }>(
            `SELECT count(*) AS n FROM read_log WHERE read_id IN (${ids}) GROUP BY read_id`,
            buffered,
          ),
        );
        expect(per.rows.map((r) => Number(r.n))).toEqual([1, 1]);
        const rows = (await op("query", { table: "notes.pages" })) as {
          rows: { text?: string; values?: { text?: string } }[];
        };
        expect(rows.rows.map((r) => r.values?.text ?? r.text).sort()).toEqual(["second", "third"]);
      },
      T,
    );
  },
);
