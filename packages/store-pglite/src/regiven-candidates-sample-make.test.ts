// Makes the sample regiven-candidates-sample.test.ts reads: rows 0.5 stopped taking writes to, a
// deletion or its cancellation having given their conflict's candidates again, or a deletion having
// opened an item on them (#1527), written by that release's own kernel and exported as it exports.
//
// Skipped unless SAVESLOT_REGIVEN_OUT names the output directory. The file is copied into a
// worktree of the release's tag and run there unchanged:
//
//   SAVESLOT_REGIVEN_OUT=<dir> pnpm exec vitest run packages/store-pglite/src/regiven-candidates-sample-make.test.ts
//
// It writes `locked.ndjson.gz` (the export) and `rows.json` (each row, and what the release
// answered a write to it); with SAVESLOT_REGIVEN_STORE it also leaves there the store's directory,
// to open with this version by hand. Fictional data.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  previewDeletion,
  query,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { expect, it } from "vitest";
import { PgliteBackend } from "./backend.ts";

const OUT = process.env["SAVESLOT_REGIVEN_OUT"];
const KEEP = process.env["SAVESLOT_REGIVEN_STORE"];
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

it.runIf(OUT !== undefined)(
  "writes the sample",
  async () => {
    const out = OUT as string;
    mkdirSync(out, { recursive: true });
    const root = KEEP ?? mkdtempSync(join(tmpdir(), "saveslot-regiven-make-"));
    const store = await new PgliteBackend().open(
      { kind: "pglite", dir: join(root, "tenant") },
      { create: true },
    );
    const anchor = openFileAnchorStore(join(root, "anchor.json"));
    let minute = 0;
    let n = 0;
    const now = () =>
      new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++minute * 60_000).toISOString();
    const ctx = () =>
      createOpsContext({
        tenant: TENANT,
        actor: USER,
        trigger: null,
        task: "w",
        visibility: { kind: "all" },
        idempotency_window: 600_000,
        idempotency_key_window: 86_400_000,
        now: now(),
        confirmation: null,
      });
    const w = (op: Record<string, unknown>, text: string): Promise<Any> =>
      write(store, ctx(), { sv: 1, evidence: [{ kind: "user_message", text }], ops: [op] });
    const deletion = async (text: string, end: "cancel" | "execute") => {
      const r = await store.read((tx) =>
        tx.query<{ id: string }>(
          `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
           WHERE c.path = 'text' AND c.body LIKE $1`,
          [`%${JSON.stringify(text)}%`],
        ),
      );
      const { binding } = await previewDeletion(store, { sources: [r.rows[0]?.id as string] });
      const d: Any = await confirmDeletion(store, anchor, ctx(), { binding, handle: `dc_${++n}` });
      const id = d.deletion.id as string;
      if (end === "execute")
        await executeDeletion(store, anchor, { tenant: TENANT as never, id, now: now() });
      else
        await cancelDeletion(store, anchor, ctx(), {
          id,
          request: { content: JSON.stringify({ id, decision: "cancel" }) },
        });
    };
    const lunch = async (name: string) => {
      const a = await w(
        { intent: "insert", table: "lunches", set: { amount: "45", place: "home" } },
        `${name}: 45`,
      );
      const row = a.ops[0].target.row as string;
      for (const amount of ["35", "30", "25"])
        await w(
          { intent: "correct", table: "lunches", row, ver: a.ops[0].ver, set: { amount } },
          `${name}: ${amount}`,
        );
      return { table: "lunches", row };
    };
    const budget = async (name: string) => {
      const a = await w(
        { intent: "insert", table: "budgets", valid_from: "2026-10-01", set: { amount: "5" } },
        `${name}: 5 from october`,
      );
      const entity = a.ops[0].target.entity as string;
      const next = (ver: string, from: string, to: string | undefined, amount: string) =>
        w(
          {
            intent: "update",
            table: "budgets",
            entity,
            ver,
            valid_from: from,
            ...(to !== undefined ? { valid_to: to } : {}),
            set: { amount },
          },
          `${name}: ${amount} from ${from}`,
        );
      const b = await next(a.ops[0].ver, "2026-11-10", undefined, "4");
      await next(b.ops[0].ver, "2026-11-02", "2026-11-06", "6");
      await next(b.ops[0].ver, "2026-11-02", undefined, "3");
      return { table: "budgets", entity };
    };
    const covering = async (name: string) => {
      const a = await w(
        { intent: "insert", table: "budgets", valid_from: "2026-10-01", set: { amount: "5" } },
        `${name}: 5 from october`,
      );
      const entity = a.ops[0].target.entity as string;
      for (const [from, to, amount] of [
        ["2026-11-10", "2026-11-20", "4"],
        ["2026-09-01", "2026-12-01", "3"],
      ] as const)
        await w(
          {
            intent: "update",
            table: "budgets",
            entity,
            ver: a.ops[0].ver,
            valid_from: from,
            valid_to: to,
            set: { amount },
          },
          `${name}: ${amount} from ${from}`,
        );
      return { table: "budgets", entity };
    };
    try {
      await createTenant(store, ctx());
      const amount = { name: "amount", type: "text", required: true, description: "how much" };
      const place = { name: "place", type: "text", description: "where" };
      const table = (name: string, time: unknown) => ({
        name,
        kind: "base",
        description: name,
        time,
        fields: [amount, place],
      });
      await schemaDraft(store, ctx(), {
        document: {
          slot: "home",
          base_version: null,
          timezone: "UTC",
          tables: [
            table("lunches", { type: "none" }),
            table("budgets", { type: "state", granularity: "date" }),
          ],
        },
      } as never);
      const rows: Any[] = [];
      const one = await lunch("one");
      await deletion("one: 30", "cancel");
      rows.push({ name: "two candidates, the deletion of one cancelled", ...one });
      const two = await budget("two");
      await deletion("two: 4 from 2026-11-10", "execute");
      rows.push({ name: "a candidate's end deleted, carried out", ...two });
      const three = await budget("three");
      await deletion("three: 4 from 2026-11-10", "cancel");
      rows.push({ name: "a candidate's end deleted, cancelled", ...three });
      const four = await covering("four");
      await deletion("four: 4 from 2026-11-10", "execute");
      rows.push({ name: "an item the deletion opened, carried out", ...four });
      const five = await covering("five");
      await deletion("five: 4 from 2026-11-10", "cancel");
      rows.push({ name: "an item the deletion opened, cancelled", ...five });
      for (const r of rows) {
        const at = r.entity === undefined ? {} : { valid_at: "2026-10-15" };
        const read: Any = await query(store, ctx(), { table: r.table, ...at } as never);
        const id = r.row ?? r.entity;
        const ver = read.rows.find((x: Any) => (x.row ?? x.entity) === id).ver;
        const by = r.entity === undefined ? { row: id } : { entity: id, valid_from: "2026-10-01" };
        try {
          await w({ intent: "update", table: r.table, ...by, ver, set: { place: "cafe" } }, "cafe");
          r.release = "taken";
        } catch (e) {
          r.release = (e as Any).detail?.reason;
        }
      }
      expect(rows.map((r) => r.release)).toEqual(rows.map(() => "not_implemented"));
      const lines: string[] = [];
      await store.read((tx) =>
        writeExport(tx, { exportedAt: now() as never }, async (l) => {
          lines.push(l.replace(/\n$/, ""));
        }),
      );
      writeFileSync(join(out, "locked.ndjson.gz"), gzipSync(`${lines.join("\n")}\n`, { level: 9 }));
      writeFileSync(join(out, "rows.json"), `${JSON.stringify(rows, null, 2)}\n`);
    } finally {
      await store.close();
      if (KEEP === undefined) rmSync(root, { recursive: true, force: true });
    }
  },
  600_000,
);
