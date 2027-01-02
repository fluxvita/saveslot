// biome-ignore-all lint: probe
import { appendFileSync, writeFileSync } from "node:fs";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { type Any, type Case, close, compare, open } from "./zz-lr-harness.fixture.ts";
vi.setConfig({ testTimeout: 3_500_000, hookTimeout: 300_000 });
beforeAll(open); afterAll(close);
const OUT = process.env["OUT11"] ?? "/tmp/i2131-ci/lift11.txt";
const SAY = process.env["CI"] ? (x: string) => process.stderr.write(`${x}\n`) : () => {};
const DAYS = ["2026-10-01", "2026-10-10", "2026-10-20", "2026-11-01", "2026-11-10", "2026-11-20", "2026-12-01", "2026-12-15"];
const step = fc.record({ kind: fc.constantFrom("w", "w", "w", "stale", "stale", "u", "r", "r", "revoke", "correct"), from: fc.nat(7), len: fc.nat(4), open: fc.boolean(), what: fc.nat(5), two: fc.nat(3), back: fc.nat(9), how: fc.nat(2), same: fc.nat(5), later: fc.nat(4) });
const plan = fc.record({ shape: fc.constantFrom("drawn", "drawn", "taken", "corrected"), swap: fc.nat(3), head: fc.nat(7), h1: step, h2: step, h3: step, table: fc.constantFrom("plan", "plan", "plan", "line", "meal"), steps: fc.array(step, { minLength: 1, maxLength: 5 }), dels: fc.array(fc.array(fc.nat(99), { minLength: 1, maxLength: 2 }), { minLength: 2, maxLength: 3 }), bCand: fc.nat(2), ord: fc.nat(99) });
function caseOf(p: Any, n: number): Case | undefined {
  const steps: Any[] = []; const labels: string[] = []; const writes: string[] = []; const stale: string[] = [];
  const state = p.table === "plan";
  steps.push({ w: "C", ...(state ? { from: DAYS[0] } : {}), ...(p.table === "meal" ? { set: { on: DAYS[3], amount: "=C" } } : {}) });
  labels.push("C"); writes.push("C");
  let k = 0;
  // Most histories have a conflict from the start: a write, and one that had not seen it.
  const head: Any[] = p.head === 0 ? [] : [{ ...p.h1, kind: "w" }, ...(p.head > 3 ? [{ ...p.h3, kind: "w" }] : []), { ...p.h2, kind: "stale", back: 0, staleOf: p.head % 2 === 0 ? "C" : "W1" }, ...(p.head > 1 ? [{ ...p.h1, kind: "r" }] : [])];
  // Two shapes that random steps hardly reach: a candidate on two pieces of evidence, taken; and a
  // write on two pieces of evidence corrected twice since. Each deleted by halves.
  const forced: Record<string, string[]> = {};
  if (p.shape !== "drawn") {
    const on = (from: string, to?: string) => (state ? { from, ...(to ? { to } : {}) } : {});
    const say = (z: Any) => { const l = `W${++k}`; const ev = z.two ? [l, `${l}b`] : [l]; delete z.two; steps.push({ w: l, ev, set: { amount: `=${l}` }, ...z }); labels.push(...ev); writes.push(l); return l; };
    if (p.shape === "taken") {
      say(on("2026-10-20", "2026-12-01"));
      const x = say({ ...on("2026-11-01", p.swap > 1 ? "2026-12-01" : undefined), two: true, seen: "C" }); stale.push(x);
      const r = `W${++k}`; steps.push({ r: "take_candidate", c: 0, as: r }); labels.push(r);
      forced.A = [p.swap % 2 === 0 ? `${x}b` : x]; forced.B = [p.swap % 2 === 0 ? x : `${x}b`];
    } else {
      const a = say(on("2026-10-10", "2026-10-20")); if (state) say(on("2026-11-01"));
      const x = say({ ...on("2026-10-10"), two: true, seen: a }); stale.push(x);
      say({ intent: "correct" }); const m = say({ intent: "correct" });
      forced.A = [a]; if (p.swap % 2 === 0) { forced.B = [x]; forced.E = [`${x}b`]; } else { forced.B = [m]; forced.E = [x, `${x}b`]; }
    }
  }
  for (const z of p.shape === "drawn" ? [...head, ...p.steps] : p.steps.slice(0, p.swap)) {
    const l = `W${++k}`;
    if (z.kind === "u") { const t = writes.slice(1); if (t.length === 0) continue; steps.push({ u: t[z.back % t.length], as: l, ...(z.later === 0 ? { later: true } : {}) }); labels.push(l); continue; }
    if (z.kind === "r") { steps.push({ r: ["keep_effective", "take_candidate", "take_previous"][z.how], c: 0, as: l }); labels.push(l); continue; }
    const to = z.from + 1 + z.len;
    const set: Any = z.what === 0 ? { note: `=${l}` } : z.what === 1 ? { amount: `=${l}`, note: `=${l}` } : { amount: z.same === 0 ? `=${writes[z.back % writes.length]}` : `=${l}` };
    const ev = z.two === 0 ? [l, `${l}b`] : [l];
    steps.push({ w: l, ev, ...(z.kind === "revoke" ? { intent: "revoke" } : z.kind === "correct" ? { intent: "correct" } : {}), set,
      ...(z.kind === "stale" ? { seen: z.staleOf ?? writes[z.back % writes.length] } : {}),
      ...(state && z.kind !== "correct" ? { from: DAYS[z.from], ...(z.open || to >= DAYS.length ? {} : { to: DAYS[to] }) } : {}) });
    labels.push(...ev); writes.push(l); if (z.kind === "stale") stale.push(l);
  }
  const names = ["A", "B", "E"]; const used = new Set<string>(); const dels: [string, string[]][] = [];
  if (p.shape !== "drawn") for (const d of ["A", "B", "E"]) { const of = forced[d]; if (of) { dels.push([d, of]); for (const l of of) used.add(l); } }
  for (const [i, picks] of (p.shape === "drawn" ? p.dels : []).entries()) {
    const from = i === 1 && p.bCand > 0 && stale.some((l) => !used.has(l)) ? stale : labels;
    const of = [...new Set(picks.map((x: number) => from.filter((l) => !used.has(l))[x % Math.max(1, from.filter((l) => !used.has(l)).length)]))].filter((l) => l !== undefined) as string[];
    if (of.length === 0) return undefined;
    for (const l of of) used.add(l);
    dels.push([names[i] as string, of]);
  }
  const ex = dels.map(([d]) => d).filter((d) => d !== "B");
  const x = ex.map((d) => `x${d}`);
  const conf = [...dels]; for (let i = conf.length - 1, o = p.ord; i > 0; i--, o = Math.floor(o / 3)) { const j = o % (i + 1); [conf[i], conf[j]] = [conf[j] as Any, conf[i] as Any]; }
  return { name: `#${n}${p.shape === "drawn" ? "" : `-${p.shape}`}`, table: p.table, steps, dels: conf, any: { A: labels, E: labels, B: [...stale, ...labels] }, orders: [["cB", ...x], [...x, "cB"]] } as Any;
}
it("probe", async () => {
  writeFileSync(OUT, ""); const sum: Any = {}; const shown: Any = {};
  const N = Number(process.env["N"] ?? 100); const seed = Number(process.env["SEED3"] ?? 1); const until = Date.now() + Number(process.env["MINUTES"] ?? 600) * 60_000;
  const all = fc.sample(plan, { numRuns: N, seed }).map((p, i) => caseOf(p, i)).filter((c) => c !== undefined) as Case[];
  let done = 0;
  for (let i = 0; i < all.length && Date.now() < until; i += 20) {
    const part = all.slice(i, i + 20); done += part.length;
    for (const [k, v] of Object.entries(await compare(part, OUT, false))) sum[k] = (sum[k] ?? 0) + (v as number);
  }
  const end = `END seed ${seed} ${done} ${JSON.stringify(Object.fromEntries(Object.entries(sum).sort()), null, 1)}`;
  appendFileSync(OUT, `\n${end}\n`); SAY(end);
  expect(done).toBeGreaterThan(0);
});
