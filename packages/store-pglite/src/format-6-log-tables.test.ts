// The log's own tables in the step from format 5 to 6 (02-architecture §8 "5 → 6 这一步里日志的表",
// «对升级机制的要求», «失败»; docs/zh-CN/process/decisions/log-tables-in-an-upgrade.md "怎么验"): a
// store of format 5 with a deletion in its grace period, upgraded, says what it said (verify,
// export, replay); one with mismatches is upgraded and carries them over as they were; and each
// fault made in the new tables (or in the step's filtered reader) fails the step with its class
// and `seq`, the store left of format 5 and upgraded at the next open. After the upgrade, the
// deletion's blocks stay unread until it is cancelled, and a block whose checksum format 5 held in
// upper case is cleared whole and leaves nothing in the store's files. The cases without a fault
// run on PostgreSQL too, in its run (the test backend); the fault cases copy a local data
// directory for each case, and run on PGlite only. Fictional data.

import { createHash, randomBytes } from "node:crypto";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  appendOperation,
  clearBlocks,
  confirmDeletion,
  createOpsContext,
  createTenant,
  exportLog,
  history,
  type LogTablesFault,
  logVerify,
  previewDeletion,
  query,
  reconcileLog,
  resolve,
  STORAGE_FORMAT_VERSION,
  schemaDraft,
  type TenantStore,
  write,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { requiredPaths } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TEST_BACKEND } from "../../test-backend/src/index.fixture.ts";
import type { PgliteTenantStore } from "./backend.ts";
import { PgliteStoreError } from "./errors.ts";
import { toFormat5 } from "./testing/format-5.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 300_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"4".repeat(26)}`;
const F = STORAGE_FORMAT_VERSION;

const roots: string[] = [];
function tempDir(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  roots.push(root);
  return root;
}
let scratch: ReusableStore;
beforeAll(async () => {
  scratch = await openReusable("saveslot-log-tables-scratch-");
}, T);
afterAll(async () => {
  await scratch?.close();
  for (const r of roots) rmSync(r, { recursive: true, force: true });
}, T);

const ref = (dir: string) => ({ kind: "pglite", dir }) as const;
/** The kernel's backend: opening a store of format 5 runs the kernel's real step to 6. */
const current = () => testBackend({ analyze: "stale" });
/** A backend of format 5 with no steps: opens a store of format 5 as it is. */
const atFormat5 = () => testBackend({ analyze: "stale", formatUpgrade: { format: 5, steps: [] } });
/** The kernel's step to 6 with `fault` made in its log tables' part. */
const faulty = (fault: LogTablesFault) =>
  testBackend({
    analyze: "stale",
    formatUpgrade: { format: F, steps: [{ from: 5, logTablesFault: fault }] },
  });

let minute = 0;
const ctx = (o: { now?: string } = {}) =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: o.now ?? `2026-11-06T07:${String(++minute % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const MEALS = {
  name: "meals",
  kind: "base",
  description: "one row per meal",
  time: { type: "event", field: "day" },
  fields: [
    { name: "day", type: "date", required: true, description: "the day" },
    { name: "note", type: "text", description: "what it was" },
  ],
};

/**
 * A store of format 6 in a new directory, open: a slot, meals written from three messages (one
 * corrected), and the first message's deletion confirmed, in its grace period (its blocks listed in
 * `pending_blocks`). Its anchor store beside it, the deletion's ID, and the first meal's row.
 */
async function made(): Promise<{
  dir: string;
  s: PgliteTenantStore;
  anchor: AnchorStore;
  deletion: string;
  row: string;
}> {
  const root = tempDir("saveslot-log-tables-");
  const dir = join(root, "tenant");
  const anchor = openFileAnchorStore(join(root, "anchor.json"));
  const s = await current().open(ref(dir), { create: true });
  await createTenant(s, ctx());
  const d = (await schemaDraft(s, ctx(), {
    document: { slot: "food", base_version: null, timezone: "Asia/Shanghai", tables: [MEALS] },
  })) as Any;
  if (d.outcome === "pending")
    await resolve(s, ctx(), {
      id: d.item.id,
      decision: "confirm",
      item_ver: d.item.item_ver,
    } as never);
  const w = (text: string, ops: unknown[]): Promise<Any> =>
    write(s, ctx(), { sv: 1, evidence: [{ kind: "user_message", text }], ops });
  const meal = (day: string, note: string) => ({
    intent: "insert",
    table: "meals",
    set: { day, note },
  });
  const first = await w("noodles on monday", [meal("2026-11-02", "noodles")]);
  await w("rice on tuesday", [meal("2026-11-03", "rice")]);
  await w("soup on wednesday, dumplings on thursday", [
    meal("2026-11-04", "soup"),
    meal("2026-11-05", "dumplings"),
  ]);
  await w("no, monday was ramen", [
    { intent: "correct", table: "meals", row: first.ops[0].target.row, set: { note: "ramen" } },
  ]);
  const source = await s.read(async (tx) => {
    const r = await tx.query<{ source_id: string }>(
      `SELECT s.source_id FROM sources s JOIN log_content c ON c.seq = s.seq
       WHERE c.path = 'text' AND c.body LIKE '%noodles on monday%'`,
    );
    return r.rows[0]?.source_id as string;
  });
  const { binding } = (await previewDeletion(s, { sources: [source] })) as Any;
  const confirmed = (await confirmDeletion(s, anchor, ctx(), {
    binding,
    handle: "dc_noodles",
  })) as Any;
  const pending = await s.read(async (tx) =>
    Number((await tx.query<{ n: unknown }>("SELECT count(*) AS n FROM pending_blocks")).rows[0]?.n),
  );
  expect(pending).toBeGreaterThan(0);
  return {
    dir,
    s,
    anchor,
    deletion: confirmed.deletion.id as string,
    row: first.ops[0].target.row as string,
  };
}

/** What the log says, read through the normal path: verify, and the export both ways, clock fixed. */
async function logOf(s: TenantStore): Promise<Any> {
  const at = "2026-11-30T00:00:00.000Z";
  const exported = async (params: Record<string, unknown>) => {
    const lines: string[] = [];
    await exportLog(s, ctx({ now: at }), params, async (l) => {
      lines.push(l);
    });
    return lines.join("\n");
  };
  return {
    verify: await logVerify(s, ctx({ now: at })),
    exported: await exported({}),
    withPending: await exported({ include_pending_deletion: true }),
  };
}

/** The tables of the store named here that it has. */
const tables = (s: PgliteTenantStore) =>
  s.read(async (tx) =>
    (
      await tx.query<{ t: string }>(
        `SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public'
          AND tablename IN ('events', 'content', 'log_events', 'log_content') ORDER BY 1`,
      )
    ).rows.map((r) => r.t),
  );

/** Every file under `dir` holding `marker`, by path relative to it. */
function filesWith(dir: string, marker: string): string[] {
  const needle = Buffer.from(marker);
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.isFile() && readFileSync(p).includes(needle)) out.push(p.slice(dir.length + 1));
    }
  };
  walk(dir);
  return out.sort();
}

const formatOf = (s: PgliteTenantStore) =>
  s.read(async (tx) =>
    Number(
      (await tx.query<{ value: string }>("SELECT value FROM meta WHERE key = 'storage_format'"))
        .rows[0]?.value,
    ),
  );

describe("the log's tables in the step from format 5 to 6", () => {
  it(
    "a store with a deletion in its grace period: upgraded, verify and export the same (the pending blocks included), replay the same, the old tables gone",
    async () => {
      const { dir, s } = await made();
      const before = await logOf(s);
      expect(before.verify.chain).toEqual({ intact: true });
      expect(before.exported).not.toBe(before.withPending);
      await toFormat5(s);

      const five = await atFormat5().open(ref(dir));
      try {
        expect(await tables(five)).toEqual(["content", "events"]);
      } finally {
        await five.close();
      }

      const t = await current().open(ref(dir));
      try {
        expect(await formatOf(t)).toBe(F);
        expect(await tables(t)).toEqual(["log_content", "log_events"]);
        expect(await logOf(t)).toEqual(before);
        // Every hash and checksum the kernel wrote is stored as bytes.
        const texts = await t.read(async (tx) => ({
          events: (
            await tx.query<{ n: unknown }>(
              "SELECT count(*) AS n FROM log_events WHERE header_hash IS NULL",
            )
          ).rows[0]?.n,
          content: (
            await tx.query<{ n: unknown }>(
              "SELECT count(*) AS n FROM log_content WHERE checksum_text IS NOT NULL",
            )
          ).rows[0]?.n,
        }));
        expect({ events: Number(texts.events), content: Number(texts.content) }).toEqual({
          events: 0,
          content: 0,
        });
        await scratch.reset();
        const r = await reconcileLog({ live: t, scratch: scratch.store });
        expect(r.mismatches).toEqual([]);
        expect(r.mismatches_total).toBe(0);
      } finally {
        await t.close();
      }
    },
    T,
  );

  it(
    "a store with mismatches (a checksum not of its value, an index column not of its header, an upper-case checksum, a hash that is not hex) and a cleared block: upgraded, each carried over as it was",
    async () => {
      const { dir, s } = await made();
      const pick = async (sql: string) =>
        (await s.read((tx) => tx.query<{ seq: unknown; path: string }>(sql))).rows.map((r) => ({
          seq: Number(r.seq),
          path: r.path,
        }));
      const blocks = await pick(
        `SELECT seq, path FROM log_content c WHERE body IS NOT NULL AND path LIKE 'ops/%'
          AND NOT EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = c.seq AND p.path = c.path)
          ORDER BY seq, path`,
      );
      const [tampered, upper, cleared] = blocks;
      if (tampered === undefined || upper === undefined || cleared === undefined)
        throw new Error("too few blocks");
      expect(new Set(blocks.map((b) => b.seq)).size).toBeGreaterThan(1);
      const last = (
        await s.read((tx) => tx.query<{ m: unknown }>("SELECT max(seq) AS m FROM log_events"))
      ).rows[0]?.m;
      const lastSeq = Number(last);

      await s.write(async (tx) => {
        const slot = (await tx.query<{ id: string }>("SELECT id FROM slots")).rows[0]?.id;
        // An upper-case checksum on a block a tombstone then clears: both checksum columns
        // emptied with its value (02-architecture §8 «存储格式 v1»).
        await tx.query(
          `UPDATE log_content SET checksum_text = upper(encode(checksum, 'hex')), checksum = NULL
            WHERE seq = $1 AND path = $2`,
          [cleared.seq, cleared.path],
        );
        const op = await appendOperation(tx, {
          actor: "system",
          now: "2026-11-06T08:00:00.000Z",
          events: [
            {
              type: "deletion.executed",
              slot,
              trigger: "deletion_expiry",
              blocks: {
                target: { deletion: `pi_${"7".repeat(16)}`, confirmed_event: 2, reason: "expiry" },
                positions: [cleared],
              },
            } as never,
          ],
        });
        expect(await clearBlocks(tx, op.op, [cleared])).toBe(1);
        const c = await tx.query(
          "SELECT body, checksum, checksum_text FROM log_content WHERE seq = $1 AND path = $2",
          [cleared.seq, cleared.path],
        );
        expect(c.rows).toEqual([{ body: null, checksum: null, checksum_text: null }]);
        // A value changed without its checksum.
        await tx.query(`UPDATE log_content SET body = '"tampered"' WHERE seq = $1 AND path = $2`, [
          tampered.seq,
          tampered.path,
        ]);
        // An upper-case checksum, of its value.
        await tx.query(
          `UPDATE log_content SET checksum_text = upper(encode(checksum, 'hex')), checksum = NULL
            WHERE seq = $1 AND path = $2`,
          [upper.seq, upper.path],
        );
        // An index column that is not its header's.
        await tx.query("UPDATE log_events SET actor = $2 WHERE seq = $1", [
          tampered.seq,
          `u_${"9".repeat(26)}`,
        ]);
        // A hash that is not hex, on the event before the last.
        await tx.query(
          "UPDATE log_events SET header_hash = NULL, header_hash_text = 'not a hash' WHERE seq = $1",
          [lastSeq - 1],
        );
      });
      const before = await logOf(s);
      expect(before.verify.removed).toBe(1);
      expect(before.verify.checksum_mismatch).toContainEqual(tampered);
      expect(before.verify.index_mismatch).toContainEqual({ seq: tampered.seq });
      expect(before.verify.chain).toEqual({ intact: false, broken_at: lastSeq - 1 });
      await toFormat5(s);

      const five = await atFormat5().open(ref(dir));
      try {
        const held = await five.read(async (tx) => ({
          upper: (
            await tx.query<{ checksum: string }>(
              "SELECT checksum FROM content WHERE seq = $1 AND path = $2",
              [upper.seq, upper.path],
            )
          ).rows[0]?.checksum,
          hash: (
            await tx.query<{ header_hash: string }>(
              "SELECT header_hash FROM events WHERE seq = $1",
              [lastSeq - 1],
            )
          ).rows[0]?.header_hash,
        }));
        expect(held.upper).toMatch(/^[0-9A-F]{64}$/);
        expect(held.upper).toMatch(/[A-F]/);
        expect(held.hash).toBe("not a hash");
      } finally {
        await five.close();
      }

      const t = await current().open(ref(dir));
      try {
        expect(await formatOf(t)).toBe(F);
        expect(await logOf(t)).toEqual(before);
        // Not decoded: kept as their text, beside an empty byte column.
        const kept = await t.read(async (tx) => ({
          upper: (
            await tx.query(
              "SELECT checksum, checksum_text FROM log_content WHERE seq = $1 AND path = $2",
              [upper.seq, upper.path],
            )
          ).rows[0],
          hash: (
            await tx.query("SELECT header_hash, header_hash_text FROM log_events WHERE seq = $1", [
              lastSeq - 1,
            ])
          ).rows[0],
        }));
        expect(kept).toEqual({
          upper: { checksum: null, checksum_text: expect.stringMatching(/^[0-9A-F]{64}$/) },
          hash: { header_hash: null, header_hash_text: "not a hash" },
        });
      } finally {
        await t.close();
      }
    },
    T,
  );

  it(
    "a deletion in its grace period: after the upgrade, its words are read neither by query nor by history; cancelled, they are read again",
    async () => {
      const { dir, s, anchor, deletion, row } = await made();
      const reads = async (t: TenantStore) =>
        JSON.stringify({
          query: await query(t, ctx(), { table: "meals" }),
          history: await history(t, ctx(), { table: "meals", row }),
        });
      expect(await reads(s)).not.toContain("noodles");
      await toFormat5(s);

      const t = await current().open(ref(dir));
      try {
        expect(await formatOf(t)).toBe(F);
        expect(await reads(t)).not.toContain("noodles");
        await resolve(t, ctx(), { id: deletion, decision: "cancel" } as never, { anchor });
        expect(await reads(t)).toContain("noodles");
      } finally {
        await t.close();
      }
    },
    T,
  );

  it(
    "a block whose checksum format 5 held in upper case: after the real upgrade, clearing it empties its value and both checksum columns, and after the residue clean-up neither its value nor that checksum is in the store's files",
    async () => {
      const { dir, s } = await made();
      const block = (
        await s.read((tx) =>
          tx.query<{ seq: unknown; path: string }>(
            `SELECT seq, path FROM log_content c WHERE body IS NOT NULL AND path LIKE 'ops/%'
              AND NOT EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = c.seq AND p.path = c.path)
              ORDER BY seq, path LIMIT 1`,
          ),
        )
      ).rows.map((r) => ({ seq: Number(r.seq), path: r.path }))[0];
      if (block === undefined) throw new Error("no block");
      // A value found nowhere else in the store, with its checksum in upper case.
      const body = JSON.stringify(`XUPPER_${randomBytes(12).toString("hex")}`);
      const upper = createHash("sha256").update(body, "utf8").digest("hex").toUpperCase();
      await s.write((tx) =>
        tx.query(
          `UPDATE log_content SET body = $3, checksum = NULL, checksum_text = $4
            WHERE seq = $1 AND path = $2`,
          [block.seq, block.path, body, upper],
        ),
      );
      // The checksum is its value's, in upper case: verify compares the text, so this block, and
      // only it, is reported, before and after the upgrade alike.
      expect((await logVerify(s, ctx())).checksum_mismatch).toEqual([block]);
      await toFormat5(s);

      const t = await current().open(ref(dir));
      try {
        expect(await formatOf(t)).toBe(F);
        const held = await t.read((tx) =>
          tx.query("SELECT checksum, checksum_text FROM log_content WHERE seq = $1 AND path = $2", [
            block.seq,
            block.path,
          ]),
        );
        expect(held.rows).toEqual([{ checksum: null, checksum_text: upper }]);
        // What a tombstone does to the blocks it lists (its own event, then `clearBlocks`).
        await t.write(async (tx) => {
          const slot = (await tx.query<{ id: string }>("SELECT id FROM slots")).rows[0]?.id;
          const op = await appendOperation(tx, {
            actor: "system",
            now: "2026-11-30T08:00:00.000Z",
            events: [
              {
                type: "deletion.executed",
                slot,
                trigger: "deletion_expiry",
                blocks: {
                  target: {
                    deletion: `pi_${"8".repeat(16)}`,
                    confirmed_event: 2,
                    reason: "expiry",
                  },
                  positions: [block],
                },
              } as never,
            ],
          });
          expect(await clearBlocks(tx, op.op, [block])).toBe(1);
        });
        const cleared = await t.read((tx) =>
          tx.query(
            "SELECT body, checksum, checksum_text FROM log_content WHERE seq = $1 AND path = $2",
            [block.seq, block.path],
          ),
        );
        expect(cleared.rows).toEqual([{ body: null, checksum: null, checksum_text: null }]);
        expect(await t.purgeResidue(["log_content"])).toEqual({ ok: true });
        // The store's files are a local data directory's; on PostgreSQL they are the server's.
        if (TEST_BACKEND !== "postgres")
          expect({ value: filesWith(dir, body), checksum: filesWith(dir, upper) }).toEqual({
            value: [],
            checksum: [],
          });
      } finally {
        await t.close();
      }
      if (TEST_BACKEND !== "postgres")
        expect({ value: filesWith(dir, body), checksum: filesWith(dir, upper) }).toEqual({
          value: [],
          checksum: [],
        });
    },
    T,
  );

  it(
    "a store with a placeholder row (as an import's staging storage has): upgraded, the row carried over as it was, verify and export the same",
    async () => {
      const { dir, s } = await made();
      const block = await s.write(async (tx) => {
        const r = (
          await tx.query<{ seq: unknown; path: string }>(
            `SELECT seq, path FROM log_content c WHERE body IS NOT NULL AND path LIKE 'ops/%'
              AND NOT EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = c.seq AND p.path = c.path)
              ORDER BY seq, path LIMIT 1`,
          )
        ).rows[0];
        if (r === undefined) throw new Error("no block");
        const b = { seq: Number(r.seq), path: r.path };
        await tx.query(
          `UPDATE log_content SET body = NULL, checksum = NULL, checksum_text = NULL, placeholder_of = $1
            WHERE seq = $1 AND path = $2`,
          [b.seq, b.path],
        );
        return b;
      });
      const before = await logOf(s);
      await toFormat5(s);

      const t = await current().open(ref(dir));
      try {
        expect(await formatOf(t)).toBe(F);
        expect(await logOf(t)).toEqual(before);
        const row = await t.read((tx) =>
          tx.query(
            `SELECT body, checksum, checksum_text, removed_by, placeholder_of::text AS p
              FROM log_content WHERE seq = $1 AND path = $2`,
            [block.seq, block.path],
          ),
        );
        expect(row.rows).toEqual([
          {
            body: null,
            checksum: null,
            checksum_text: null,
            removed_by: null,
            p: String(block.seq),
          },
        ]);
      } finally {
        await t.close();
      }
    },
    T,
  );

  // Each case copies the local data directory of one store of format 5.
  describe.skipIf(TEST_BACKEND === "postgres")(
    "a fault in the new tables or in the step's filtered reader",
    () => {
      /** The store of format 5 each case starts from, and the case's own copy of it. */
      let base: string;
      let dir: string;
      /** Positions in the store, found at format 6 before it is taken back to 5. */
      let at: {
        present: { seq: number; path: string };
        pending: { seq: number; path: string };
        /** A block whose checksum format 5 holds in upper case, and its lowercase hex. */
        upper: { seq: number; path: string; hex: string };
        /** A placeholder row. */
        placeholder: { seq: number; path: string };
        /** The present block's checksum, lowercase hex. */
        presentHex: string;
        middle: number;
        last: number;
        beforeLastHash: string;
      };
      beforeAll(async () => {
        const m = await made();
        base = m.dir;
        at = await m.s.write(async (tx) => {
          const one = async (sql: string) => {
            const r = (await tx.query<{ seq: unknown; path: string }>(sql)).rows[0];
            if (r === undefined) throw new Error(`nothing for ${sql}`);
            return { seq: Number(r.seq), path: r.path };
          };
          const present = await one(
            `SELECT seq, path FROM log_content c WHERE body IS NOT NULL AND path LIKE 'ops/%'
            AND NOT EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = c.seq AND p.path = c.path)
            ORDER BY seq DESC, path LIMIT 1`,
          );
          // A data block, so an optional one: verify cannot tell it went missing.
          const p = (
            await tx.query<{ seq: unknown; path: string; type: string }>(
              `SELECT p.seq, p.path, e.type FROM pending_blocks p JOIN log_events e ON e.seq = p.seq
              ORDER BY p.seq, p.path LIMIT 1`,
            )
          ).rows[0];
          if (p === undefined) throw new Error("no pending block");
          expect(requiredPaths(p.type)).not.toContain(p.path);
          const pending = { seq: Number(p.seq), path: p.path };
          const last = Number(
            (await tx.query<{ m: unknown }>("SELECT max(seq) AS m FROM log_events")).rows[0]?.m,
          );
          const h = await tx.query<{ h: string }>(
            "SELECT encode(header_hash, 'hex') AS h FROM log_events WHERE seq = $1",
            [last - 1],
          );
          const hexOf = async (b: { seq: number; path: string }) =>
            (
              await tx.query<{ h: string }>(
                "SELECT encode(checksum, 'hex') AS h FROM log_content WHERE seq = $1 AND path = $2",
                [b.seq, b.path],
              )
            ).rows[0]?.h as string;
          // Two more blocks, neither the present one nor pending: one whose checksum is kept as
          // upper-case text, one made a placeholder row.
          const others = (
            await tx.query<{ seq: unknown; path: string }>(
              `SELECT seq, path FROM log_content c WHERE body IS NOT NULL AND path LIKE 'ops/%'
              AND NOT EXISTS (SELECT 1 FROM pending_blocks p WHERE p.seq = c.seq AND p.path = c.path)
              AND NOT (seq = $1 AND path = $2)
              ORDER BY seq, path LIMIT 2`,
              [present.seq, present.path],
            )
          ).rows.map((r) => ({ seq: Number(r.seq), path: r.path }));
          const [upperAt, placeholder] = others;
          if (upperAt === undefined || placeholder === undefined) throw new Error("too few blocks");
          const upperHex = await hexOf(upperAt);
          await tx.query(
            `UPDATE log_content SET checksum_text = upper(encode(checksum, 'hex')), checksum = NULL
            WHERE seq = $1 AND path = $2`,
            [upperAt.seq, upperAt.path],
          );
          await tx.query(
            `UPDATE log_content SET body = NULL, checksum = NULL, checksum_text = NULL, placeholder_of = $1
            WHERE seq = $1 AND path = $2`,
            [placeholder.seq, placeholder.path],
          );
          return {
            present,
            pending,
            upper: { ...upperAt, hex: upperHex },
            placeholder,
            presentHex: await hexOf(present),
            middle: Math.floor(last / 2),
            last,
            beforeLastHash: h.rows[0]?.h as string,
          };
        });
        await toFormat5(m.s);
      }, T);
      // A case whose fault the step fails to see upgrades its store: the next case is not left with
      // a store of format 6.
      beforeEach(() => {
        dir = join(tempDir("saveslot-log-tables-fault-"), "tenant");
        cpSync(base, dir, { recursive: true });
      });

      /** Opens the store with `fault` in the step: what the open threw, and the store after. */
      const failsWith = async (fault: LogTablesFault) => {
        const e = await faulty(fault)
          .open(ref(dir))
          .then(
            async (t) => {
              await t.close();
              return undefined;
            },
            (x: unknown) => x,
          );
        expect(e).toBeInstanceOf(PgliteStoreError);
        const err = e as PgliteStoreError;
        expect(err.code).toBe("upgrade_failed");
        expect(err.sqlState).toBeUndefined();
        // Left of format 5, its old tables there and no new ones.
        const five = await atFormat5().open(ref(dir));
        try {
          expect({ format: await formatOf(five), tables: await tables(five) }).toEqual({
            format: 5,
            tables: ["content", "events"],
          });
        } finally {
          await five.close();
        }
        return err.mismatch;
      };

      it(
        "a block dropped: block_presence at its event",
        async () => {
          expect(await failsWith({ kind: "drop_block", ...at.present })).toEqual({
            class: "block_presence",
            seq: at.present.seq,
          });
        },
        T,
      );

      it(
        "an optional block a pending deletion lists dropped (verify cannot tell): block_presence at its event",
        async () => {
          expect(await failsWith({ kind: "drop_block", ...at.pending })).toEqual({
            class: "block_presence",
            seq: at.pending.seq,
          });
        },
        T,
      );

      it(
        "a present block marked removed: block_state",
        async () => {
          expect(await failsWith({ kind: "mark_removed", ...at.present, by: at.last })).toEqual({
            class: "block_state",
            seq: at.present.seq,
          });
        },
        T,
      );

      it(
        "a character of a header changed: header",
        async () => {
          expect(await failsWith({ kind: "alter_header", seq: at.middle })).toEqual({
            class: "header",
            seq: at.middle,
          });
        },
        T,
      );

      it(
        "an index column moved to a wrong value: index_columns",
        async () => {
          expect(await failsWith({ kind: "index_column", seq: at.middle })).toEqual({
            class: "index_columns",
            seq: at.middle,
          });
        },
        T,
      );

      it(
        "a value changed with its checksum: value",
        async () => {
          expect(await failsWith({ kind: "alter_value", ...at.present })).toEqual({
            class: "value",
            seq: at.present.seq,
          });
        },
        T,
      );

      it(
        "only a checksum changed, its value left: to other bytes, to the same hex as upper-case text, and an upper-case text to bytes: checksum each time",
        async () => {
          const other = createHash("sha256").update("other").digest("hex");
          expect(await failsWith({ kind: "checksum", ...at.present, to: other })).toEqual({
            class: "checksum",
            seq: at.present.seq,
          });
          expect(
            await failsWith({ kind: "checksum", ...at.present, to: at.presentHex.toUpperCase() }),
          ).toEqual({ class: "checksum", seq: at.present.seq });
          expect(
            await failsWith({
              kind: "checksum",
              seq: at.upper.seq,
              path: at.upper.path,
              to: at.upper.hex,
            }),
          ).toEqual({ class: "checksum", seq: at.upper.seq });
        },
        T,
      );

      it(
        "a placeholder row copied as an empty block: block_state",
        async () => {
          expect(await failsWith({ kind: "placeholder_as_empty", ...at.placeholder })).toEqual({
            class: "block_state",
            seq: at.placeholder.seq,
          });
        },
        T,
      );

      it(
        "the filtered reader not filtering by pending_blocks: pending_readable at the first listed block",
        async () => {
          expect(await failsWith({ kind: "unfiltered_reader" })).toEqual({
            class: "pending_readable",
            seq: at.pending.seq,
          });
        },
        T,
      );

      it(
        "the last event's hash swapped for the one before: header_hash; then the same after a break earlier in the chain, which verify alone would not show; the next open upgrades",
        async () => {
          const swap = { kind: "header_hash", seq: at.last, hash: at.beforeLastHash } as const;
          expect(await failsWith(swap)).toEqual({ class: "header_hash", seq: at.last });

          // A break at the middle event (its stored hash not its header's), at format 5.
          const five = await atFormat5().open(ref(dir));
          try {
            await five.write((tx) =>
              tx.query("UPDATE events SET header_hash = repeat('0', 64) WHERE seq = $1", [
                at.middle,
              ]),
            );
          } finally {
            await five.close();
          }
          expect(await failsWith(swap)).toEqual({ class: "header_hash", seq: at.last });

          // Without a fault, the store with its break is upgraded, the break carried over.
          const t = await current().open(ref(dir));
          try {
            expect(await formatOf(t)).toBe(F);
            expect((await logVerify(t, ctx())).chain).toEqual({
              intact: false,
              broken_at: at.middle,
            });
          } finally {
            await t.close();
          }
        },
        T,
      );
    },
  );
});
