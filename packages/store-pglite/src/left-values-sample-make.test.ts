// Makes the samples left-values-sample.test.ts reads: histories whose deletions, carried out by a
// release's own kernel, left copies of the deleted value behind, and some that left none, exported
// as the release exports.
//
// Skipped unless SAVESLOT_LEFT_VALUES_OUT names the output directory. This file and
// testing/carried-value.fixture.ts are copied into a worktree of the release's tag and run there
// unchanged:
//
//   SAVESLOT_LEFT_VALUES_OUT=<dir> pnpm exec vitest run packages/store-pglite/src/left-values-sample-make.test.ts
//
// It writes `<history>-<kind>.ndjson.gz` for each, and `held.json`: the blocks holding a deleted
// value, found by its text, as `<seq> <path>`.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { resolve, schemaDraft, write, writeExport } from "@fluxvita/saveslot-kernel";
import { it } from "vitest";
import {
  type Any,
  BACK,
  cancel,
  carryOutUnchecked,
  ctx,
  KINDS,
  type Kind,
  now,
  OPEN,
  type Row,
  remove,
  requests,
  restart,
  row,
  store,
  useStores,
} from "./testing/carried-value.fixture.ts";

const OUT = process.env["SAVESLOT_LEFT_VALUES_OUT"];
useStores();

const NARROW = { valid_from: "2026-03-01", valid_to: "2026-05-01" };
/** Writes "quince", then "medlar", and takes "medlar" back `times` times; their requests. */
async function twoWords(r: Row, times: number, narrow = false) {
  await r.set("quince");
  const quince = requests();
  await r.set("medlar");
  const medlar = requests();
  for (let i = 0; i < times; i++)
    if (narrow) {
      const x = await r.set(`plain${i}x`, NARROW);
      await r.settle(await r.step({ revert: { undo: x.seq } }), "confirm");
    } else await BACK.undo(r);
  return { quince, medlar };
}
/** Submits the table with a further field, a load in `unit`, over version `base`. */
async function loadIn(unit: "kg" | "g", base: number) {
  const d: Any = await schemaDraft(store(), ctx(), {
    document: {
      slot: "home",
      base_version: base,
      timezone: "UTC",
      tables: [
        {
          name: "t",
          kind: "base",
          description: "t",
          time: { type: "none" },
          fields: [
            { name: "title", type: "text", required: true, description: "a title" },
            { name: "word", type: "text", description: "a word" },
            { name: "load", type: "quantity", unit, scale: 2, description: "a load" },
          ],
        },
      ],
    },
  } as never);
  if (d.outcome === "pending")
    await resolve(store(), ctx(), {
      id: d.item.id,
      decision: "confirm",
      item_ver: d.item.item_ver,
    } as never);
}
/**
 * A load of 73.19 kg taken over twice, its source (request 90) deleted, then the field in grams;
 * `later`: written again.
 */
async function converted(r: Row, later: boolean) {
  await loadIn("kg", 1);
  let request = 89;
  let sv = 2;
  const step = async (op: Any): Promise<Any> =>
    write(store(), ctx(), {
      sv,
      evidence: [{ kind: "user_message", text: `said ${++request}.` }],
      ops: [{ table: "t", ...r.on, ver: (await r.read()).ver, ...op }],
    } as never);
  const load = (value: string) =>
    step({ intent: "correct", set: { load: { value, unit: "kg" } }, acknowledge: ["overwrite"] });
  await load("73.19");
  for (const other of ["11.5", "12.5"]) {
    const x = await load(other);
    await step({ revert: { undo: x.seq } });
  }
  await carryOutUnchecked(await remove(90));
  await loadIn("g", 2);
  sv = 3;
  if (later) await load("5");
}
const HISTORIES: Record<
  string,
  { kinds: readonly Kind[]; gone: readonly string[]; run: (r: Row) => Promise<void> }
> = {
  // The value taken over twice, then its source deleted.
  carried: {
    kinds: KINDS,
    gone: ["quince"],
    run: async (r) => {
      await r.set("quince");
      const quince = requests();
      await BACK.undo(r);
      await BACK.undo(r);
      await carryOutUnchecked(await remove(quince));
    },
  },
  // An earlier deletion makes the write-back take "quince"; then the source of that is deleted.
  earlier: {
    kinds: KINDS,
    gone: ["quince", "medlar"],
    run: async (r) => {
      const { quince, medlar } = await twoWords(r, 2);
      await OPEN["a conflict"](r);
      const first = await remove(medlar);
      const second = await remove(quince);
      await carryOutUnchecked(first);
      await carryOutUnchecked(second);
    },
  },
  "earlier-cancelled": {
    kinds: KINDS,
    gone: ["quince"],
    run: async (r) => {
      const { quince, medlar } = await twoWords(r, 2);
      await cancel(await remove(medlar));
      await carryOutUnchecked(await remove(quince));
    },
  },
  // The same with an item open on a stretch narrower than the value.
  narrow: {
    kinds: ["state"],
    gone: ["quince", "medlar"],
    run: async (r) => {
      const { quince, medlar } = await twoWords(r, 1, true);
      const seen = r.ver();
      const x = await r.set("midx", NARROW);
      await r.settle(await r.step({ revert: { undo: x.seq } }), "confirm");
      await r.set("latex", { ...NARROW, ver: seen, acknowledge: [] });
      const first = await remove(medlar);
      const second = await remove(quince);
      await carryOutUnchecked(first);
      await carryOutUnchecked(second);
    },
  },
  // The field converted after the deletion; every write is from before it.
  converted: { kinds: ["none"], gone: ["73.19"], run: (r) => converted(r, false) },
  // The same, and a write from after it, whose value cannot be compared with the copy's.
  "converted-written": { kinds: ["none"], gone: ["73.19"], run: (r) => converted(r, true) },
  // Nothing left: the value taken over once.
  once: {
    kinds: KINDS,
    gone: ["quince"],
    run: async (r) => {
      await r.set("quince");
      const quince = requests();
      await BACK.undo(r);
      await carryOutUnchecked(await remove(quince));
    },
  },
  // Nothing left: both sources in one deletion.
  together: {
    kinds: KINDS,
    gone: ["quince", "medlar"],
    run: async (r) => {
      const { quince, medlar } = await twoWords(r, 1);
      await carryOutUnchecked(await remove(quince, medlar));
    },
  },
  // Copies there, but not of a deleted value only: another write states the same word.
  "said-again": {
    kinds: KINDS,
    gone: ["quince"],
    run: async (r) => {
      await r.set("quince");
      const quince = requests();
      await BACK.undo(r);
      await BACK.undo(r);
      await r.set("medlar");
      await r.set("quince");
      await carryOutUnchecked(await remove(quince));
    },
  },
};

it.runIf(OUT !== undefined)(
  "writes the samples",
  async () => {
    const out = OUT as string;
    mkdirSync(out, { recursive: true });
    const held: Record<string, string[]> = {};
    for (const [name, { kinds, gone, run }] of Object.entries(HISTORIES))
      for (const kind of kinds) {
        await restart();
        await run(await row(kind));
        const lines: string[] = [];
        await store().read((tx) =>
          writeExport(
            tx,
            { includePendingDeletion: true, exportedAt: now() as never },
            async (l) => {
              lines.push(l.replace(/\n$/, ""));
            },
          ),
        );
        writeFileSync(
          join(out, `${name}-${kind}.ndjson.gz`),
          gzipSync(`${lines.join("\n")}\n`, { level: 9 }),
        );
        held[`${name}-${kind}`] = await store().read(async (tx) =>
          (
            await tx.query(
              `SELECT seq, path FROM log_content WHERE body LIKE ANY($1) ORDER BY seq, path COLLATE "C"`,
              [gone.map((x) => `%"${x}"%`)] as never,
            )
          ).rows.map((x: Any) => `${Number(x.seq)} ${x.path}`),
        );
      }
    writeFileSync(join(out, "held.json"), `${JSON.stringify(held, null, 2)}\n`);
  },
  600_000,
);
