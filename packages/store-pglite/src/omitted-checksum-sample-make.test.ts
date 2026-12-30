// Makes the samples delete-omitted-checksum.test.ts reads: a deletion of 0.7.0-rc.0 that gives an
// earlier write's days again and does not list the checksum of the schema change between them
// (09-event-format §5.9 `positions`), confirmed only and carried out, as that release exports them.
//
// Skipped unless SAVESLOT_OMITTED_CHECKSUM_OUT names the file to write. This file is copied into a
// worktree of the release's tag and run there unchanged:
//
//   SAVESLOT_OMITTED_CHECKSUM_OUT=<file> pnpm exec vitest run packages/store-pglite/src/omitted-checksum-sample-make.test.ts
//
// It writes, gzipped, by case the export's lines. Fictional data.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  pending,
  previewDeletion,
  query,
  resolve,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { expect, it } from "vitest";
import { PgliteBackend } from "./backend.ts";

const OUT = process.env["SAVESLOT_OMITTED_CHECKSUM_OUT"];
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
type Op = Record<string, unknown>;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const kg = (value: string) => ({ value, unit: "kg" });
const field = (name: string, more: Op = {}) => ({
  name,
  type: "text",
  description: name,
  ...more,
});

it.skipIf(OUT === undefined)(
  "writes the samples",
  async () => {
    const root = mkdtempSync(join(tmpdir(), "saveslot-omitted-"));
    const store = await new PgliteBackend().open(
      { kind: "pglite", dir: join(root, "tenant") } as never,
      { create: true },
    );
    const anchor = openFileAnchorStore(join(root, "anchor.json"));
    let minute = 0;
    const now = () =>
      new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++minute * 60_000).toISOString();
    const ctx = (): Any =>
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
      } as never);
    const rows = async (sql: string, p: readonly unknown[] = []): Promise<Any[]> =>
      ((await store.read((tx) => tx.query(sql, p as never))) as Any).rows;
    const sv = async () => Number((await rows("SELECT current_sv FROM slots"))[0]?.current_sv);
    const draft = async (amount: Op, scale: number) => {
      const d: Any = await schemaDraft(store, ctx(), {
        document: {
          slot: "home",
          timezone: "UTC",
          base_version: (await rows("SELECT 1 FROM slots")).length === 0 ? null : await sv(),
          tables: [
            {
              name: "parcel",
              kind: "base",
              description: "a parcel",
              time: { type: "state", granularity: "date" },
              fields: [
                field("amount", amount),
                field("owner"),
                field("note"),
                {
                  name: "mass",
                  type: "quantity",
                  unit: "kg",
                  scale,
                  rounding: "half_up",
                  description: "mass",
                },
              ],
            },
          ],
        },
      } as never);
      if (d.outcome !== "pending") return;
      const i: Any = await pending(store, ctx(), { id: d.item.id } as never);
      const decision = { id: d.item.id, item_ver: i.item_ver, decision: "confirm" };
      await resolve(store, ctx(), decision as never);
    };
    let entity: string | undefined;
    let first: string | undefined;
    const say = async (words: string, op: Op, seen?: string) => {
      const ver =
        seen ??
        (entity === undefined
          ? undefined
          : ((await query(store, ctx(), { table: "parcel", entity } as never)) as Any).rows[0]
              ?.ver);
      const r: Any = await write(store, ctx(), {
        sv: await sv(),
        evidence: [{ kind: "user_message", text: words }],
        ops: [
          {
            table: "parcel",
            ...(entity === undefined ? { intent: "insert" } : { entity, ver, intent: "update" }),
            ...op,
          },
        ],
      } as never);
      entity ??= r.ops[0].target.entity;
      first ??= r.ops[0].ver;
    };
    const log = async () => {
      const lines: string[] = [];
      await store.read((tx) =>
        writeExport(tx, { includePendingDeletion: true, exportedAt: now() } as never, async (l) => {
          lines.push(l.replace(/\n$/, ""));
        }),
      );
      return lines;
    };
    try {
      const over = { acknowledge: ["overwrite"] };
      await createTenant(store, ctx());
      await draft({ required: true }, 3);
      await say("said-one", { valid_from: "2020-03-19", set: { amount: "a1", mass: kg("1.234") } });
      await say("said-two", { valid_from: "2020-01-29", set: { amount: "a2", note: "n2" } });
      await say("said-away", {
        intent: "revoke",
        valid_from: "2020-04-03",
        valid_to: "2020-05-25",
      });
      await draft({}, 3);
      await say(
        "said-three",
        {
          valid_from: "2020-02-27",
          valid_to: "2020-05-15",
          set: { note: "n3", mass: kg("2.671") },
        },
        first,
      );
      await say("said-four", {
        ...over,
        valid_from: "2020-01-21",
        set: { owner: "o4", note: "n4", mass: kg("1.935") },
      });
      await say("said-five", { ...over, valid_from: "2020-05-05", set: { note: "n5" } });
      await say("said-gone", { intent: "revoke", valid_from: "2020-03-14" });
      await draft({}, 2);
      await say("said-last", {
        valid_from: "2020-01-11",
        valid_to: "2020-03-16",
        set: { amount: "a6" },
      });
      const [x] = await rows(
        "SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE '%said-last%'",
      );
      const p: Any = await previewDeletion(store, { sources: [x.id] } as never);
      const d: Any = await confirmDeletion(store, anchor, ctx(), {
        binding: p.binding,
        handle: "dc_1",
      } as never);
      // The shape the sample is for: something before the last rebuild listed, its checksum not.
      const [rebuilt] = await rows(
        "SELECT max(seq) AS seq FROM log_content WHERE path LIKE 'tables/%'",
      );
      const listed: Any[] = JSON.parse(
        (await rows("SELECT body FROM log_content WHERE path = 'positions'"))[0].body,
      );
      expect(listed.some((q) => q.path.startsWith("span/") && q.seq < Number(rebuilt.seq))).toBe(
        true,
      );
      expect(listed.filter((q) => q.path.startsWith("tables/"))).toEqual([]);
      const confirmed = await log();
      await executeDeletion(store, anchor, {
        tenant: TENANT,
        id: d.deletion.id,
        now: now(),
      } as never);
      const out = { confirmed, executed: await log() };
      writeFileSync(OUT as string, gzipSync(JSON.stringify(out), { level: 9 }));
    } finally {
      await store.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
  600_000,
);
