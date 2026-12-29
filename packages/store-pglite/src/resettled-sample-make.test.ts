// Makes the samples resettled-old-unit.test.ts reads: rows of three tables (no time, event, state) a
// deletion was pending on while their fields changed unit (kg to g) and precision, and that its
// cancellation left with the value of before the change (#1790), written by release 0.6.0's own
// kernel and exported by it.
//
// Skipped unless SAVESLOT_OLD_UNIT_OUT names the output directory. The file is copied into a
// worktree of the release's tag and run there unchanged:
//
//   SAVESLOT_OLD_UNIT_OUT=<dir> pnpm exec vitest run packages/store-pglite/src/resettled-sample-make.test.ts
//
// It writes `cancelled.ndjson.gz`, `restated.ndjson.gz` and `narrow.ndjson.gz`. In the second the undo of row `undo` is
// kept, and a correction between the two it goes back over is deleted by a deletion of its own, left
// pending: the cancellation of the first then gives the write-back a value itself. In the third, a rate of 1.34
// is corrected to 1.3 (the same with one decimal) or to 1.36, or 1.3 to 1.34 and that is undone, and the
// deletion is of all of them. Fictional data.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import {
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  pending,
  previewDeletion,
  resolve,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { it } from "vitest";
import { PgliteBackend } from "./backend.ts";

const OUT = process.env["SAVESLOT_OLD_UNIT_OUT"];
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;

const KINDS = ["none", "event", "state"] as const;
const TIME = {
  none: { type: "none" },
  event: { type: "event", field: "on" },
  state: { type: "state", granularity: "date" },
};
/** The three tables, before the change (kg, two decimals) and after it (g, one). */
const documentOf = (base: number | null, after: boolean) => ({
  slot: "home",
  base_version: base,
  timezone: "UTC",
  tables: KINDS.map((kind) => ({
    name: kind,
    kind: "base",
    description: kind,
    time: TIME[kind],
    fields: [
      { name: "title", type: "text", required: true, description: "title" },
      ...(kind === "event"
        ? [{ name: "on", type: "date", required: true, description: "day" }]
        : []),
      {
        name: "amount",
        type: "quantity",
        scale: 3,
        rounding: "half_up",
        unit: after ? "g" : "kg",
        description: "amount",
      },
      {
        name: "rate",
        type: "decimal",
        scale: after ? 1 : 2,
        rounding: "half_up",
        description: "rate",
      },
      { name: "note", type: "text", description: "note" },
    ],
  })),
});

it.runIf(OUT !== undefined).each(["cancelled", "restated", "narrow"])(
  "writes the sample %s",
  async (name) => {
    const restated = name === "restated";
    const out = OUT as string;
    mkdirSync(out, { recursive: true });
    const root = mkdtempSync(join(tmpdir(), "saveslot-old-unit-make-"));
    const store = await new PgliteBackend().open(
      { kind: "pglite", dir: join(root, "tenant") },
      { create: true },
    );
    const anchor = openFileAnchorStore(join(root, "anchor.json"));
    let minute = 0;
    let handles = 0;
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
      }) as never;
    const w = (text: string, op: Any): Promise<Any> =>
      write(store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text }],
        ops: [op],
      } as never);
    const remove = async (...texts: string[]): Promise<string> => {
      const sources: string[] = [];
      for (const text of texts)
        for (const x of (
          await store.read((tx) =>
            tx.query<{ id: string }>(
              `SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq
               WHERE c.path = 'text' AND c.body LIKE $1`,
              [`%"${text}"%`],
            ),
          )
        ).rows)
          sources.push(x.id);
      const { binding } = await previewDeletion(store, { sources } as never);
      const d: Any = await confirmDeletion(store, anchor, ctx(), {
        binding,
        handle: `dc_${++handles}`,
      });
      return d.deletion.id;
    };
    try {
      await createTenant(store, ctx());
      await schemaDraft(store, ctx(), { document: documentOf(null, false) } as never);
      const narrow = name === "narrow";
      if (narrow)
        for (const kind of KINDS)
          for (const [title, first_rate, rate] of [
            ["same", "1.34", "1.3"],
            ["differs", "1.34", "1.36"],
            ["undone", "1.3", "1.34"],
          ]) {
            const from = kind === "state" ? { valid_from: "2026-01-04" } : {};
            const first = await w(`${kind} ${title} one`, {
              table: kind,
              intent: "insert",
              ...from,
              set: {
                title,
                ...(kind === "event" ? { on: "2026-01-04" } : {}),
                amount: { value: "5", unit: "kg" },
                rate: first_rate,
              },
            });
            const second = await w(`${kind} ${title} two`, {
              table: kind,
              intent: "correct",
              ...first.ops[0].target,
              ver: first.ops[0].ver,
              ...from,
              set: { rate },
            });
            if (title === "undone")
              await w(`${kind} ${title} three`, {
                table: kind,
                ...first.ops[0].target,
                ver: second.ops[0].ver,
                revert: { undo: second.seq },
              });
          }
      for (const kind of narrow ? [] : KINDS)
        for (const title of ["both", "apart", "undo", "other"]) {
          const from = kind === "state" ? { valid_from: "2026-01-04" } : {};
          const at = `${kind} ${title}`;
          const first = await w(`${at} one`, {
            table: kind,
            intent: "insert",
            ...from,
            set: {
              title,
              ...(kind === "event" ? { on: "2026-01-04" } : {}),
              amount: { value: "6", unit: "kg" },
              rate: "2.26",
            },
          });
          const target = first.ops[0].target;
          const correct = (text: string, before: Any, amount: string, rate: string) =>
            w(text, {
              table: kind,
              intent: "correct",
              ...target,
              ver: before.ops[0].ver,
              ...from,
              set: { amount: { value: amount, unit: "kg" }, rate },
            });
          const base =
            title === "undo" && restated ? await correct(`${at} mid`, first, "7", "3.38") : first;
          const second = await correct(`${at} two`, base, "5", "1.34");
          if (title === "undo")
            await w(`${at} three`, {
              table: kind,
              ...target,
              ver: second.ops[0].ver,
              revert: { undo: second.seq },
            });
        }
      const cancels: string[] = [];
      if (narrow)
        for (const kind of KINDS)
          for (const title of ["same", "differs", "undone"])
            cancels.push(
              await remove(
                `${kind} ${title} one`,
                `${kind} ${title} two`,
                ...(title === "undone" ? [`${kind} undone three`] : []),
              ),
            );
      for (const kind of narrow ? [] : KINDS) {
        cancels.push(await remove(`${kind} both one`, `${kind} both two`));
        cancels.push(
          await remove(
            `${kind} undo one`,
            `${kind} undo two`,
            ...(restated ? [] : [`${kind} undo three`]),
          ),
        );
        if (restated) await remove(`${kind} undo mid`);
        await remove(`${kind} apart two`);
        cancels.push(await remove(`${kind} apart one`));
      }
      const d: Any = await schemaDraft(store, ctx(), { document: documentOf(1, true) } as never);
      if (d.item !== undefined) {
        const p: Any = await pending(store, ctx(), { id: d.item.id } as never);
        await resolve(store, ctx(), {
          id: d.item.id,
          decision: "confirm",
          item_ver: p.item_ver,
        } as never);
      }
      for (const id of cancels)
        await cancelDeletion(store, anchor, ctx(), {
          id,
          request: { content: JSON.stringify({ id, decision: "cancel" }) },
        } as never);
      const lines: string[] = [];
      await store.read((tx) =>
        writeExport(tx, { includePendingDeletion: true, exportedAt: now() as never }, async (l) => {
          lines.push(l.replace(/\n$/, ""));
        }),
      );
      writeFileSync(join(out, `${name}.ndjson.gz`), gzipSync(`${lines.join("\n")}\n`));
    } finally {
      await store.close();
      rmSync(root, { recursive: true, force: true });
    }
  },
  600_000,
);
