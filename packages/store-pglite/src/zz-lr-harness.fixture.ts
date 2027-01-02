// Probe harness (review only). Plays several cases, each on its own row, in one store; then the
// finishing orders, and compares every order's end state with the first's.
import { mkdtempSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  confirmDeletion, createOpsContext, createTenant, executeDeletion, previewDeletion, query,
  reconcileLog, resolve, schemaDraft, write, writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: probe
export type Any = any;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const f = (name: string, more: Any = {}) => ({ name, type: "text", description: name, ...more });
export const TABLES: Any[] = [
  { name: "plan", kind: "base", description: "state", time: { type: "state", granularity: "date" }, fields: [f("amount", { required: true }), f("note")] },
  { name: "line", kind: "base", description: "timeless", time: { type: "none" }, fields: [f("amount", { required: true }), f("note")] },
  { name: "meal", kind: "base", description: "event", time: { type: "event", field: "on" }, fields: [{ name: "on", type: "date", required: true, description: "day" }, f("amount", { required: true }), f("note")] },
  { name: "tally", kind: "derived", description: "lines by note", rule: { sql: "SELECT note, count(*) AS n FROM line GROUP BY note", time_dependency: "none" }, fields: [f2("note"), f2("n")] },
];
function f2(name: string) { return { name, description: name }; }

export interface Case {
  name: string;
  table?: "plan" | "line" | "meal";
  /** w: a write (label), u: an undo, r: a resolve of the row's first open item, sw: a switch. */
  steps: Any[];
  /** Deletions in the order confirmed: name to the labels of the words deleted. */
  dels: [string, string[]][];
  /** Finishing orders: "xA" executes A, "cB" cancels B; the first is the reference. */
  orders: string[][];
  /** Played after the deletions are confirmed. */
  mid?: Any[];
  /** The tables of a switch made by the finishing step "s". */
  sw?: Any[];
  /** Steps after the finishing order. */
  after?: Any[];
}
let store: ReusableStore, scratch: ReusableStore;
export const open = async () => { store = await openReusable("lr-live-"); scratch = await openReusable("lr-scratch-"); };
export const close = async () => { await store?.close(); await scratch?.close(); };

let tick = 0;
const now = () => new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++tick * 3000).toISOString();
const ctx = () => createOpsContext({ tenant: TENANT, actor: USER, trigger: null, task: "w", visibility: { kind: "all" }, idempotency_window: 600_000, idempotency_key_window: 86_400_000, now: now(), confirmation: null } as never);
const rows = async (q: string, p: unknown[] = []): Promise<Any[]> => (await store.store.read((tx: Any) => tx.query(q, p))).rows;
const err = (e: Any) => `${e.code ?? e.constructor.name}:${e.detail?.kind ?? e.detail?.reason ?? ""}:${String(e.message).replace(/(pi|f|e|r|s|ent)_[A-Z0-9]{8,}/g, "#").slice(0, 150)}`;

/** One arm: every case's prefix, then order `o` of each; the end state by case. */
export async function arm(cases: Case[], o: number, lift: boolean, mutate?: () => Promise<void>) {
  await store.reset(); tick = 0;
  const anchor = openFileAnchorStore(join(mkdtempSync(join(tmpdir(), "lr-")), "anchor.json"));
  await createTenant(store.store, ctx());
  await schemaDraft(store.store, ctx(), { document: { slot: "home", base_version: null, timezone: "UTC", tables: TABLES } } as never);
  let sv = 1;
  const st = cases.map(() => ({ id: "", vers: {} as Any, seqs: {} as Any, last: "", dels: {} as Any, notes: [] as string[] }));
  const said = (i: number, l: string) => `said case${i} ${l} end`;
  const sid = async (i: number, l: string) => (await rows("SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE $1", [`%${said(i, l)}%`]))[0]?.id;
  const step = async (c: Case, i: number, z: Any) => {
    const s = st[i] as Any; const table = c.table ?? "plan"; const who = table === "plan" ? { entity: s.id } : { row: s.id };
    const val = (v: string) => (v === null ? null : v.startsWith("=") ? `k${i}x${v.slice(1)}` : v);
    try {
      if (z.sw) {
        const d: Any = await schemaDraft(store.store, ctx(), { document: { slot: "home", base_version: sv, timezone: "UTC", tables: JSON.parse(JSON.stringify(z.sw)) } } as never);
        if (d.outcome === "pending") await resolve(store.store, ctx(), { id: d.item.id, decision: "confirm", item_ver: d.item.item_ver } as never);
        sv++; return;
      }
      if (z.q) { const q: Any = await query(store.store, ctx(), { table, ...who } as never); s.last = q.rows[0].ver; return; }
      if (z.w) {
        const ev = z.ev ?? [z.w];
        const set = z.set ?? { amount: `=${z.w}` };
        const r: Any = await write(store.store, ctx(), { sv, evidence: ev.map((l: string) => ({ kind: "user_message", text: said(i, l) })), ops: [{
          table, intent: z.intent ?? (s.id === "" ? "insert" : "update"), ...(s.id === "" ? {} : { ...who, ver: s.vers[z.seen ?? ""] ?? s.last }),
          ...(z.from !== undefined ? { valid_from: z.from } : {}), ...(z.to !== undefined ? { valid_to: z.to } : {}),
          ...(z.intent === "revoke" ? {} : { set: Object.fromEntries(Object.entries(set).map(([k, v]) => [k, val(v as string)])) }),
          ...(z.by ? { evidence_by_field: z.by } : {}), ...(z.ack ? { acknowledge: ["overwrite"] } : {}),
        }] } as never);
        const t = r.ops[0].target; if (s.id === "") s.id = t.row ?? t.entity;
        if (r.ops[0].ver !== undefined) s.last = r.ops[0].ver;
        s.vers[z.w] = s.last; s.seqs[z.w] = r.seq; return;
      }
      if (z.u) {
        const r: Any = await write(store.store, ctx(), { sv, evidence: [{ kind: "user_message", text: said(i, z.as) }], ops: [{ table, ...who, ver: s.last, revert: { undo: s.seqs[z.u], ...(z.later ? { include_later: true } : {}) } }] } as never);
        if (r.ops[0].ver !== undefined) s.last = r.ops[0].ver;
        s.vers[z.as] = s.last; s.seqs[z.as] = r.seq; return;
      }
      if (z.r) {
        const open = await rows("SELECT id, version_op::text AS v, type FROM pending_items WHERE state = 'open' AND type <> 'deletion' AND target_row = $1", [s.id]);
        const seqOf = new Map<string, number>();
        for (const x of open) seqOf.set(x.id, Number((await rows("SELECT min(seq) AS m FROM log_content WHERE path = 'target' AND body LIKE $1", [`%${x.id}%`]))[0].m));
        open.sort((a, b) => (seqOf.get(a.id) as number) - (seqOf.get(b.id) as number));
        const it = open[z.n ?? 0]; if (it === undefined) { s.notes.push(`no item for ${z.r}`); return; }
        const r: Any = await resolve(store.store, ctx(), { id: it.id, decision: z.r, item_ver: `iv_${it.id.slice(3)}.${it.v}.0`, ...(z.r === "take_candidate" ? { candidate: z.c ?? 0 } : {}), ...(z.as ? { evidence: [{ kind: "user_message", text: said(i, z.as) }] } : {}) } as never, { anchor } as never);
        const v = (await rows("SELECT max(op) AS m FROM log_events WHERE target_row = $1 AND type='write.base'", [s.id]))[0].m;
        if (z.as) s.seqs[z.as] = Number(v);
        const q: Any = await query(store.store, ctx(), { table, ...who } as never);
        if (q.rows[0]?.ver !== undefined) s.last = q.rows[0].ver;
        return;
      }
      if (z.d) {
        let ids = (await Promise.all(z.of.map((l: string) => sid(i, l)))).filter((x: Any) => x !== undefined);
        // A random history may have lost the words picked (the write was refused): the next ones there are.
        if (z.any) { const have = s.used ?? (s.used = new Set()); ids = ids.filter((x: Any) => !have.has(x));
          for (const l of z.any) { if (ids.length > 0) break; const x = await sid(i, l); if (x !== undefined && !have.has(x)) ids = [x]; }
          for (const x of ids) have.add(x); }
        const { binding }: Any = await previewDeletion(store.store, { sources: ids } as never);
        const d: Any = await confirmDeletion(store.store, anchor, ctx(), { binding, handle: `dc_${i}_${z.d}` } as never);
        s.dels[z.d] = d.deletion.id; return;
      }
      const id = s.dels[z.fin.slice(1)];
      if (id === undefined) { s.notes.push(`no deletion ${z.fin}`); return; }
      if (z.fin[0] === "x") await executeDeletion(store.store, anchor, { tenant: TENANT, id, now: now() } as never);
      else {
        if (lift) (globalThis as Any).__lift = 4;
        try { await resolve(store.store, ctx(), { id, decision: "cancel" } as never, { anchor } as never); } finally { (globalThis as Any).__lift = undefined; }
      }
    } catch (e) { (globalThis as Any).__lift = undefined; s.notes.push(`${JSON.stringify(z).slice(0, z.sw ? 20 : 90)} -> ${err(e)}${z.sw ? JSON.stringify((e as Any).detail).slice(0, 500) : ""}`); }
  };
  for (const [i, c] of cases.entries()) for (const z of [...c.steps, ...c.dels.map(([d, of]) => ({ d, of, any: (c as Any).any?.[d] })), ...(c.mid ?? [])]) await step(c, i, z);
  const prefix = Number((await rows("SELECT max(seq) AS m FROM log_events"))[0].m);
  // Staying writes with contents of their own in each deletion's list (the design's line), and those with only an interval listed.
  const lines: Any[] = [];
  for (const [i, c] of cases.entries()) {
    const s = st[i] as Any; const per: Any = {};
    for (const [d] of c.dels) {
      if (s.dels[d] === undefined) continue;
      const head = (await rows("SELECT c.path, c.body FROM deletions d JOIN log_content c ON c.seq = d.confirmed_seq WHERE d.id = $1 AND c.path IN ('positions','target')", [s.dels[d]]));
      const pos = JSON.parse(head.find((x) => x.path === "positions").body); const src = new Set(JSON.parse(head.find((x) => x.path === "target").body).sources);
      const ev = await rows("SELECT c.seq::int AS seq, c.path, c.body, t.body AS target FROM log_content c JOIN log_events e ON e.seq = c.seq JOIN log_content t ON t.seq = e.seq AND t.path = 'target' WHERE e.type = 'write.base' AND e.target_row = $1 AND c.body IS NOT NULL", [s.id]);
      const taken = (q: number, t: string) => ev.some((x) => x.seq === q && ((x.path === "valid_sources" && JSON.parse(x.body).some((y: number) => src.has(y))) || (x.path.startsWith(`sources/${t}/`) && JSON.parse(x.body).some((y: Any) => src.has(y.source)))));
      const own = new Set<string>(), span = new Set<string>(), items = new Set<string>();
      for (const p of pos) {
        const m = /^(fields|sources|literal|span)\/([^/]+)\/(\d+)$/.exec(p.path);
        const e = ev.find((x) => x.seq === p.seq);
        if (m && e && !taken(p.seq, m[2] as string)) (m[1] === "span" ? span : own).add(`${p.seq}(${JSON.parse(e.target).cause})/${m[1]}/${m[2]}/${m[3]}`);
        const it = (await rows("SELECT type FROM log_events WHERE seq = $1 AND type LIKE 'item.%'", [p.seq]))[0];
        if (it && /^candidates/.test(p.path)) {
          // Whose candidate it is, and whether a later event gave it again: what the line goes by.
          const q = (await rows("SELECT p.id, p.state, p.decision FROM pending_items p JOIN log_content t ON t.seq = $1 AND t.path = 'target' AND t.body::jsonb->>'item' = p.id", [p.seq]))[0];
          const body = (await rows("SELECT body FROM log_content WHERE seq = $1 AND path = $2", [p.seq, p.path]))[0]?.body;
          const cand = body == null ? undefined : JSON.parse(body);
          const later = (await rows("SELECT c.seq::int AS seq FROM log_content c JOIN log_content t ON t.seq = c.seq AND t.path = 'target' AND t.body::jsonb->>'item' = $1 WHERE c.path = $2 AND c.seq > $3 AND c.body IS NOT NULL", [q?.id ?? "", p.path, p.seq])).some((y) => !pos.some((z: Any) => z.seq === y.seq && z.path === p.path));
          const mine = cand !== undefined && (cand.items ?? []).every((y: Any) => taken(Number(cand.event), y.field));
          items.add(`${mine ? "its-own" : later ? "given-again" : `lost-${q?.decision ?? q?.state ?? "none"}`} ${p.seq} ${p.path}`);
        }
      }
      const vs = new Map(ev.filter((x) => x.path === "valid_sources").map((x) => [x.seq, JSON.parse(x.body) as number[]]));
      const ss = ev.filter((x) => /^sources\//.test(x.path)).map((x) => [x.seq, JSON.parse(x.body).map((y: Any) => y.source)] as [number, number[]]);
      per[d] = { own: [...own], span: [...span], cands: [...items],
        ack: pos.filter((x: Any) => /^ack\//.test(x.path)).map((x: Any) => `${x.seq} ${x.path} ${(ev.find((y) => y.seq === x.seq) !== undefined) ? "on-row" : "other"}`),
        onlyValid: [...vs].filter(([q, v]) => v.some((y) => src.has(y)) && !ss.some(([r, z]) => r === q && z.some((y) => src.has(y)))).length,
        onlyField: [...vs].filter(([q, v]) => !v.some((y) => src.has(y)) && ss.some(([r, z]) => r === q && z.some((y) => src.has(y)))).length };
    }
    lines.push(per);
  }
  if (mutate) await mutate();
  for (const [i, c] of cases.entries()) for (const fin of c.orders[o] ?? []) await step(c, i, fin === "s" ? { sw: c.sw } : { fin });
  for (const [i, c] of cases.entries()) for (const z of c.after ?? []) await step(c, i, z);
  let replay = "";
  for (const batch of process.env["BATCH1"] ? [undefined, 1] : [undefined]) {
    await scratch.reset();
    try {
      const r = await reconcileLog({ live: store.store, scratch: scratch.store, ...(batch ? { batch } : {}) } as never);
      if (r.mismatches.length > 0) replay += `MISMATCH ${JSON.stringify(r.mismatches).slice(0, 1500)}`;
    } catch (e) { replay += `THROWS ${err(e)}`; }
  }
  const tables = (await rows("SELECT tablename AS t FROM pg_tables WHERE schemaname = current_schema() ORDER BY 1")).map((x) => x.t as string);
  const everything: [string, string][] = [];
  for (const t of tables) for (const x of await rows(`SELECT to_jsonb(v)::text AS j FROM "${t}" v`)) everything.push([t, x.j]);
  const exp: string[] = [];
  await store.store.read((tx: Any) => writeExport(tx, { exportedAt: now() } as never, (async (l: string) => { exp.push(l); }) as never));
  for (const l of exp) everything.push(["export", l]);
  const tally = ((await query(store.store, ctx(), { table: "tally" } as never)) as Any).rows.map((r: Any) => JSON.stringify(r.values));
  const out: Any[] = [];
  for (const [i, c] of cases.entries()) {
    const s = st[i] as Any;
    const open: string[] = [];
    const cur: string[] = [];
    const newest = (x: string) => { const m = /^(t_t\d+)_v(\d+)/.exec(x); return m === null || !tables.some((y) => { const n = /^(t_t\d+)_v(\d+)/.exec(y); return n !== null && n[1] === m[1] && Number(n[2]) > Number(m[2]); }); };
    for (const t of tables.filter((x) => /^t_/.test(x) && newest(x))) for (const x of everything.filter((y) => y[0] === t)) {
      const j = JSON.parse(x[1]); if (j.row_id !== s.id && j.entity_id !== s.id) continue;
      if (/__ver$/.test(t)) { if (j.rec_to !== null) continue; }
      for (const k of ["rec_from", "rec_to", "op", "intent", "last_ver"]) delete j[k];
      (/__ver$/.test(t) ? open : cur).push(`${t} ${JSON.stringify(Object.fromEntries(Object.entries(j).sort()))}`);
    }
    const items: string[] = [], closed: string[] = [];
    const its = await rows("SELECT * FROM pending_items WHERE type <> 'deletion' AND target_row = $1", [s.id]);
    const order = new Map<string, number>();
    for (const x of its) order.set(x.id, Number((await rows("SELECT min(seq) AS m FROM log_content WHERE path = 'target' AND body LIKE $1", [`%${x.id}%`]))[0].m));
    its.sort((a, b) => (order.get(a.id) as number) - (order.get(b.id) as number));
    for (const [n, x] of its.entries()) {
      const es = await rows("SELECT e.content_path AS p, c.body, c.removed_by FROM pending_entries e LEFT JOIN log_content c ON c.seq = e.content_seq AND c.path = e.content_path WHERE e.item_id = $1", [x.id]);
      const text = es.map((e) => `${e.p}=${e.body === null ? "CLEARED" : e.body}`).sort();
      (x.state === "open" ? items : closed).push(`item${n} ${x.type} ${x.state} ${x.decision ?? ""} ${x.other_writer} ${text.join(" ; ")}`);
    }
    const held: Any = {};
    for (const [d, of] of c.dels) for (const l of of) for (const word of [said(i, l), `k${i}x${l}"`, `k${i}x${l}\\"`]) {
      const at = [...new Set(everything.filter((y) => y[1].includes(word)).map((y) => y[0]))].filter((y) => y !== "export" || true);
      if (at.length > 0) held[`${d}:${l}`] = [...new Set([...(held[`${d}:${l}`] ?? []), ...at])];
    }
    const mine = tally.filter((t: string) => t.includes(`k${i}x`)).sort();
    const keys = everything.filter((y) => y[0] === "partitions" && y[1].includes(`k${i}x`)).map((y) => JSON.parse(y[1]).group_key).sort();
    const norm = (x: string) => x.replaceAll(s.id, "ROW").replace(/("(?:event|src_event|by_event|op|seen)"\s*:\s*)(\d+)/g, (_, a, b) => `${a}${Number(b) > prefix ? "LATE" : b}`);
    const log = await rows(`SELECT e.seq::int AS seq, e.type, string_agg(c.path || CASE WHEN c.removed_by IS NOT NULL THEN ' CLEARED' ELSE '=' || left(c.body, 300) END, ' | ' ORDER BY c.path) AS b FROM log_events e JOIN log_content c ON c.seq = e.seq WHERE c.path !~ '^(ctx|request_key|summary|literal|receipt|hash|positions|task|idem)' AND (e.target_row = $1 OR e.seq IN (SELECT seq FROM log_content WHERE path <> 'positions' AND body LIKE '%' || $1 || '%') OR e.op IN (SELECT op FROM log_events WHERE target_row = $1)) AND e.type !~ '^(tenant|schema|slot|principal|derived|write.derived)' GROUP BY 1, 2 ORDER BY 1`, [s.id]);
    out.push({ open: open.map(norm).sort(), cur: cur.map(norm).sort(), items: items.map(norm), closed: closed.map(norm), tally: mine, keys, notes: s.notes, held, line: lines[i], log: log.map((y) => norm(`${y.seq} ${y.type}: ${y.b}`)) });
  }
  return { out, replay };
}
export async function compare(cases: Case[], file: string, verbose = true) {
  const say = (x: string) => appendFileSync(file, `${x}\n`);
  const tallyOut: Any = {};
  const ref = await arm(cases, 0, false);
  if (ref.replay !== "") say(`REFERENCE REPLAY ${ref.replay}`);
  const n = Math.max(...cases.map((c) => c.orders.length));
  for (let o = 1; o < n; o++) {
    const got = await arm(cases, o, true);
    const swf = [...ref.out, ...got.out].flatMap((y: Any) => y.notes.filter((z: string) => z.startsWith('{"sw'))); if (swf.length > 0) say(`SWITCH FAILED ${JSON.stringify(swf).slice(0, 600)}`);
    if (got.replay !== "") say(`ORDER ${o} REPLAY ${got.replay} cases ${cases.map((c) => c.name).join(", ")}`);
    for (const [i, c] of cases.entries()) {
      if (c.orders[o] === undefined) continue;
      const a = ref.out[i], b = got.out[i];
      const pre = (x: string) => !x.startsWith('{"fin"');
      const finA = a.notes.filter((x: string) => !pre(x)), finB = b.notes.filter((x: string) => !pre(x));
      const diff = ["open", "cur", "items", "closed", "tally", "keys"].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
      const heldMore = Object.keys(b.held).filter((k) => c.orders[o]?.includes(`x${k.split(":")[0]}`));
      let k = [...a.notes, ...b.notes].some((x: string) => x.startsWith("no deletion")) ? "void" : finA.length > 0 ? "reference refused" : finB.length > 0 ? "REFUSED" : diff.length > 0 ? `DIFFERENT ${diff.join(",")}` : "same";
      // Whether the design's line refuses it: a staying write's own content listed by an executed one.
      const gone = (c.orders[o] ?? []).filter((x) => x[0] === "x").map((x) => b.line[x.slice(1)] ?? {});
      const kinds = new Set(gone.flatMap((x: Any) => (x.cands ?? []).map((y: string) => y.split(" ")[0] as string)));
      const cls = [gone.some((x: Any) => (x.own ?? []).length > 0) ? "own" : "", ...[...kinds].sort(), gone.some((x: Any) => (x.span ?? []).some((y: string) => !y.includes("(request)"))) ? "back-span" : ""].filter((y) => y !== "").join("+") || "none";
      const beyond = cls;
      const bare = (x: string[]) => JSON.stringify(x.map((y) => y.replace(/"src_k":(\d+|null)/g, "")).sort());
      if (k.startsWith("DIFF") && diff.every((d) => bare(a[d]) === bare(b[d]))) k = "ONLY src_k";
      const x1 = (c.orders[o] ?? []).filter((x) => x[0] === 'x').map((x) => x.slice(1)); const D: Any = Object.fromEntries(c.dels);
      if ((c.steps as Any[]).some((z) => (z.ev ?? []).length > 1 && z.ev.some((e: string) => D.B?.includes(e)) && z.ev.some((e: string) => x1.some((y) => D[y]?.includes(e))))) { const w = `SHARED ${k}`; tallyOut[w] = (tallyOut[w] ?? 0) + 1; }
      say(`@OUT ${c.name} ${k}${k === "REFUSED" ? ` ${finB.map((x: string) => x.replace(/^.* -> /, "").slice(0, 60)).join(";")}` : ""}`);
      const key = `${k} | ${beyond}`; tallyOut[key] = (tallyOut[key] ?? 0) + 1;
      if (verbose || (k !== "same" && k !== "reference refused" && k !== "void") || (heldMore.length > 0 && k === "same")) {
        say(`\n## ${c.name} | order ${c.orders[o].join(",")} | ${k} | ${beyond}`);
        say(`line ${JSON.stringify(b.line)}`);
        if (a.notes.length + b.notes.length > 0) say(`notes ref ${JSON.stringify(a.notes)}\n      got ${JSON.stringify(b.notes)}`);
        if (Object.keys(b.held).length > 0) say(`held ref ${JSON.stringify(a.held)} got ${JSON.stringify(b.held)}`);
        if (k.startsWith("DIFF")) { for (const d of diff) say(`${d}\n  want ${JSON.stringify(a[d])}\n   got ${JSON.stringify(b[d])}`); say(`steps ${JSON.stringify(c.steps)} dels ${JSON.stringify(c.dels)}\n${b.log.join("\n")}`); }
        else if (verbose) say(`open ${JSON.stringify(b.open)}\nitems ${JSON.stringify(b.items)}\nclosed ${JSON.stringify(b.closed)}`);
      }
    }
  }
  return tallyOut;
}
