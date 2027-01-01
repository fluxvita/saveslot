// biome-ignore-all lint: probe
import { appendFileSync, writeFileSync } from "node:fs";
import fc from "fast-check";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { type Any, type Case, close, compare, open } from "./zz-lr-harness.ts";
vi.setConfig({ testTimeout: 3_500_000, hookTimeout: 300_000 });
beforeAll(open); afterAll(close);
const OUT = process.env["OUT11"] ?? "/tmp/lift11.txt";
const SAY = process.env["CI"] ? (x: string) => process.stderr.write(`${x}\n`) : () => {};
const DAYS = ["2026-10-01", "2026-10-10", "2026-10-20", "2026-11-01", "2026-11-10", "2026-11-20", "2026-12-01", "2026-12-15"];
const step = fc.record({ kind: fc.constantFrom("w", "w", "w", "stale", "stale", "u", "r", "r", "revoke", "correct"), from: fc.nat(7), len: fc.nat(4), open: fc.boolean(), what: fc.nat(5), two: fc.nat(3), back: fc.nat(9), how: fc.nat(2), same: fc.nat(5), later: fc.nat(4) });
const plan = fc.record({ head: fc.nat(7), h1: step, h2: step, h3: step, table: fc.constantFrom("plan", "plan", "plan", "line", "meal"), steps: fc.array(step, { minLength: 1, maxLength: 5 }), dels: fc.array(fc.array(fc.nat(99), { minLength: 1, maxLength: 2 }), { minLength: 2, maxLength: 3 }), bCand: fc.nat(2), ord: fc.nat(99) });
// A conflict the executed deletion's write has no part in, yet the day it gives ends what was written.
function spanCase(p: Any, n: number): Case | undefined {
  const z = [p.h1, p.h2, p.h3, ...p.steps] as Any[]; const q = (i: number) => z[i % z.length] as Any;
  const at = 3 + (p.head % 4); // the day A begins
  const steps: Any[] = [{ w: "C", from: DAYS[0] }]; const labels = ["C"];
  const put = (w: string, x: Any) => { steps.push({ w, ev: [w], ...x }); labels.push(w); };
  const span = (x: Any, open: boolean) => { const from = x.from % at; return { from: DAYS[from], ...(open ? {} : { to: DAYS[Math.min(7, from + 1 + x.len)] }) }; };
  if (q(0).two === 0) put("M", { set: { amount: "=M" }, ...span(q(0), q(0).open) });
  put("A", { set: { amount: "=A" }, from: DAYS[at], ...(q(1).open || at > 5 ? {} : { to: DAYS[at + 1 + (q(1).len % (7 - at))] }) });
  put("D", { set: { amount: "=D" }, ...span(q(1), false) });
  put("X", { set: { amount: q(2).same === 0 ? "=C" : "=X" }, seen: "A", ...span(q(2), q(2).len > 0) });
  const between = (w: string, x: Any) => put(w, { ...(x.kind === "correct" ? { intent: "correct" } : {}), set: { amount: ["=X", "=D", `=${w}`, `=${w}`, "=C", `=${w}`][x.same] }, ...(x.kind === "stale" ? { seen: ["A", "D", "X"][x.how] } : {}), ...(x.kind === "correct" ? {} : span(x, x.len > 0)) });
  for (let i = 0; i < p.ord % 3; i++) between(`N${i}`, q(3 + i));
  steps.push({ r: ["take_candidate", "take_previous", "take_candidate"][q(2).how], c: 0, as: "R" }); labels.push("R");
  if (p.h3.later > 1) between("Z", p.h3);
  if (p.h3.later === 4) { steps.push({ u: "Z", as: "U" }); labels.push("U"); }
  const rest = labels.filter((l) => l !== "A");
  const b = rest[(p.dels[0][0] as number) % rest.length] as string;
  const dels: [string, string[]][] = [["A", ["A"]], ["B", [b]]];
  if (p.dels.length > 2) { const e = rest.filter((l) => l !== b); dels.push(["E", [e[(p.dels[2][0] as number) % e.length] as string]]); }
  const x = dels.map(([d]) => d).filter((d) => d !== "B").map((d) => `x${d}`);
  return { name: `#${n}`, table: "plan", steps, dels: p.ord % 2 === 0 ? dels : [...dels].reverse(), any: { A: ["A"], E: labels, B: labels }, orders: [["cB", ...x], [...x, "cB"]] } as Any;
}
// The candidate repeats, on a part of its days, a value there is already; a write since speaks there,
// and ends where the deleted write begins. The decision then takes the candidate, or what was before.
function spokenCase(p: Any, n: number): Case | undefined {
  const z = [p.h1, p.h2, p.h3, ...p.steps] as Any[]; const q = (i: number) => z[i % z.length] as Any;
  const steps: Any[] = [{ w: "C", from: DAYS[0] }]; const labels = ["C"];
  const put = (w: string, x: Any) => { steps.push({ w, ev: [w], ...x }); labels.push(w); };
  const order = p.ord % 2 === 0;
  const A = { set: { amount: "=A" }, from: DAYS[6], ...(q(0).open ? {} : { to: DAYS[7] }) };
  const mFrom = 2 + (q(0).from % 2), dFrom = q(1).from % mFrom;
  if (order) put("A", A);
  put("M", { set: { amount: "=X" }, from: DAYS[mFrom], to: DAYS[mFrom + 1 + (q(0).len % (6 - mFrom))] });
  if (!order) put("A", A);
  put("D", { set: { amount: "=D" }, from: DAYS[dFrom], to: DAYS[dFrom + 1 + (q(1).len % (mFrom - dFrom))] });
  put("X", { set: { amount: "=X" }, seen: order ? "M" : "A", from: DAYS[q(2).from % (dFrom + 1)], to: DAYS[mFrom + 1 + (q(2).len % (5 - mFrom))] });
  const parts = 1 + (p.ord % 3 === 0 ? 1 : 0);
  for (let i = 0; i < parts; i++) { const y = q(3 + i); const from = DAYS[Math.min(5, (y.what < 4 ? mFrom : dFrom) + (y.from % 3))];
    put(`Y${i}`, { set: { amount: y.same === 0 ? "=X" : y.same === 1 ? "=C" : `=Y${i}` }, from, ...(y.len === 0 ? { to: DAYS[6] } : {}), ...(y.kind === "stale" ? { seen: "X" } : {}) }); }
  if (p.h3.two > 1) put("Q", { set: { note: "=Q" }, from: DAYS[q(4).from % 6] });
  steps.push({ r: ["take_candidate", "take_previous", "take_candidate"][q(2).how], c: 0, as: "R" }); labels.push("R");
  if (p.h3.later > 2) put("Z", { set: { amount: "=Z" }, from: DAYS[p.h3.from % 6], to: DAYS[6] });
  const rest = labels.filter((l) => l !== "A" && l !== "R");
  const dels: [string, string[]][] = [["A", ["A"]], ["B", [rest[(p.dels[0][0] as number) % rest.length] as string]]];
  return { name: `#${n}`, table: "plan", steps, dels: p.h1.later % 2 === 0 ? dels : [...dels].reverse(), any: { A: ["A"], B: labels }, orders: [["cB", "xA"], ["xA", "cB"]] } as Any;
}
function caseOf(p: Any, n: number): Case | undefined {
  if (process.env["GEN"] === "spoken") return spokenCase(p, n);
  if (process.env["GEN"] === "span") return spanCase(p, n);
  const steps: Any[] = []; const labels: string[] = []; const writes: string[] = []; const stale: string[] = [];
  const state = p.table === "plan";
  steps.push({ w: "C", ...(state ? { from: DAYS[0] } : {}), ...(p.table === "meal" ? { set: { on: DAYS[3], amount: "=C" } } : {}) });
  labels.push("C"); writes.push("C");
  let k = 0;
  // Most histories have a conflict from the start: a write, and one that had not seen it.
  const head: Any[] = p.head === 0 ? [] : [{ ...p.h1, kind: "w" }, ...(p.head > 3 ? [{ ...p.h3, kind: "w" }] : []), { ...p.h2, kind: "stale", back: 0, staleOf: p.head % 2 === 0 ? "C" : "W1" }, ...(p.head > 1 ? [{ ...p.h1, kind: "r" }] : [])];
  for (const z of [...head, ...p.steps]) {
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
  for (const [i, picks] of p.dels.entries()) {
    const from = i === 1 && p.bCand > 0 && stale.some((l) => !used.has(l)) ? stale : labels;
    const of = [...new Set(picks.map((x: number) => from.filter((l) => !used.has(l))[x % Math.max(1, from.filter((l) => !used.has(l)).length)]))].filter((l) => l !== undefined) as string[];
    if (of.length === 0) return undefined;
    for (const l of of) used.add(l);
    dels.push([names[i] as string, of]);
  }
  const ex = dels.map(([d]) => d).filter((d) => d !== "B");
  const x = ex.map((d) => `x${d}`);
  const conf = [...dels]; for (let i = conf.length - 1, o = p.ord; i > 0; i--, o = Math.floor(o / 3)) { const j = o % (i + 1); [conf[i], conf[j]] = [conf[j] as Any, conf[i] as Any]; }
  return { name: `#${n}`, table: p.table, steps, dels: conf, any: { A: labels, E: labels, B: [...stale, ...labels] }, orders: [["cB", ...x], [...x, "cB"]] } as Any;
}
it("probe", async () => {
  writeFileSync(OUT, ""); const sum: Any = {}; const shown: Any = {};
  const N = Number(process.env["N"] ?? 100); const seed = Number(process.env["SEED3"] ?? 1); const until = Date.now() + Number(process.env["MINUTES"] ?? 600) * 60_000;
  const all = fc.sample(plan, { numRuns: N, seed }).map((p, i) => caseOf(p, i)).filter((c) => c !== undefined) as Case[];
  const only = process.env["ONLY"]?.split(","); if (only) { const keep = all.filter((c: Any) => only.includes(c.name.slice(1))); all.length = 0; all.push(...keep); for (const c of keep) process.stderr.write(`PLAN ${JSON.stringify(c)}\n`); }
  let done = 0;
  for (let i = 0; i < all.length && Date.now() < until; i += 20) {
    const part = all.slice(i, i + 20); done += part.length;
    for (const [k, v] of Object.entries(await compare(part, OUT, false))) sum[k] = (sum[k] ?? 0) + (v as number);
  }
  const end = `END seed ${seed} ${done} ${JSON.stringify(Object.fromEntries(Object.entries(sum).sort()), null, 1)}`;
  appendFileSync(OUT, `\n${end}\n`); SAY(end);
  expect(done).toBeGreaterThan(0);
});
