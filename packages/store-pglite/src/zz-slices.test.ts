// Temporary: the comparison in short transactions, and how long ordinary reads and writes wait beside it.
import { expect, it } from "vitest";
import { physicalTablesOf } from "../../kernel/src/apply/apply.ts";
import { zzRows } from "../../kernel/src/apply/zz-from-log.ts";
import { AMOUNT, type Any, budget, draft, drop, rows, s, text, useFilledConstants, w } from "./testing/filled-constants.fixture.ts";
useFilledConstants();
const SLICE = 300;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const told = (x: number[]) => { const a = [...x].sort((p, q) => p - q); const at = (q: number) => Math.round(a[Math.min(a.length - 1, Math.floor(a.length * q))] ?? 0); return { n: a.length, p50: at(0.5), p95: at(0.95), max: at(1) }; };
/** Ordinary reads and writes, one of each at a time, until `done`. */
const beside = async (done: () => boolean) => {
  const reads: number[] = [], writes: number[] = [];
  await Promise.all([
    (async () => { while (!done()) { const t = performance.now(); await s.store.read((tx: Any) => tx.query("SELECT count(*) AS n FROM slots")); reads.push(performance.now() - t); await sleep(50); } })(),
    (async () => { let i = 0; while (!done()) { const t = performance.now(); await w(`said beside ${++i} ${t}.`, [{ table: "budget", intent: "insert", valid_from: "2026-04-01", set: { amount: "b" } }]); writes.push(performance.now() - t); await sleep(250); } })(),
  ]);
  return { reads: told(reads), writes: told(writes) };
};
for (const wide of [false, true])
  it(`1000 rows, ${wide ? "all" : "20"} deleted from`, async () => {
    const n = 1000, per = 20;
    await draft([budget([AMOUNT, text("note")], "state")]);
    const seen: Any[] = [];
    for (let k = 0; k < 5; k++)
      for (let from = 0; from < n; from += per) {
        const r: Any = await w(k === 2 ? `said cut ${from}.` : `said ${k} ${from}.`, Array.from({ length: per }, (_, j) => ({ table: "budget", ...(seen[from + j] === undefined ? { intent: "insert" } : { ...seen[from + j].target, ver: seen[from + j].ver, intent: "update" }), valid_from: `2026-03-${String(10 + k).padStart(2, "0")}`, set: { ...(k === 0 ? { amount: "a" } : {}), note: `n${k}` } })));
        r.ops.forEach((o: Any, j: number) => { seen[from + j] = o; });
      }
    await drop(...Array.from({ length: wide ? n / per : 1 }, (_, i) => `said cut ${i * per}.`));
    const ids = await rows("SELECT DISTINCT target_row AS id, target_table AS t, slot FROM log_events WHERE type = 'write.base'");
    const of = ids.map((x: Any) => ({ table: x.t, id: x.id }));
    const t0 = performance.now();
    const quiet = await beside(() => performance.now() - t0 > 10_000);
    class Undo extends Error {}
    let done = false;
    const slices: number[] = []; let same = 0, differ = 0;
    const compare = async () => {
      try {
        for (let at = 0; at < of.length; ) {
          const t1 = performance.now();
          await s.store.write(async (tx: Any) => {
            const t2 = performance.now();
            const p = ((await physicalTablesOf(tx, new Set([ids[0].t]))).get(ids[0].t) ?? []).find((y: Any) => y.retired === undefined) as Any;
            // As many rows as fit: five at a time, until the time is up.
            do {
              for (const x of await zzRows(tx, ids[0].slot, of.slice(at, at + 5), p, 5)) x.log.join() === x.stored.join() ? same++ : differ++;
              at += 5;
            } while (at < of.length && performance.now() - t2 < SLICE * 0.8);
            slices.push(performance.now() - t2);
            throw new Undo();
          }).catch((e: unknown) => { if (!(e instanceof Undo)) throw e; });
          void t1;
          // What waits goes first.
          await sleep(20);
        }
      } finally { done = true; }
    };
    const t3 = performance.now();
    const [busy] = await Promise.all([beside(() => done), compare()]);
    const all = Math.round(performance.now() - t3);
    // In the lock, for the rows that changed.
    const again: Any = {};
    for (const some of [10, 40])
      await s.store.write(async (tx: Any) => {
        const p = ((await physicalTablesOf(tx, new Set([ids[0].t]))).get(ids[0].t) ?? []).find((y: Any) => y.retired === undefined) as Any;
        const t = performance.now(); await zzRows(tx, ids[0].slot, of.slice(0, some), p, some); again[some] = Math.round(performance.now() - t);
        throw new Undo();
      }).catch((e: unknown) => { if (!(e instanceof Undo)) throw e; });
    process.stderr.write(`ZZSLICES ${JSON.stringify({ backend: process.env["SAVESLOT_TEST_BACKEND"] ?? "pglite", wide, all, same, differ, slices: told(slices), quiet, busy, "compared again in the lock": again })}\n`);
    expect({ same, differ }).toEqual({ same: n, differ: 0 });
  }, 1_500_000);
