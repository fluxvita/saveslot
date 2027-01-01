import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const C = new URL(".", import.meta.url).pathname;
export const PACKAGES = process.env.PACKAGES ?? new URL("../../packages", import.meta.url).pathname;
const WT = PACKAGES;
const cache = new Map();
export async function lib(v) {
  if (!cache.has(v)) {
    const [k, a, p] = v === "main"
      ? [`${WT}/kernel/dist/index.js`, `${WT}/kernel/dist/store/anchor-file.js`, `${WT}/store-pglite/dist/index.js`]
      : ["saveslot-kernel/dist/index.js", "saveslot-kernel/dist/store/anchor-file.js", "saveslot-store-pglite/dist/index.js"].map((x) => `${C}v${v}/node_modules/@fluxvita/${x}`);
    cache.set(v, { ...(await import(k)), ...(await import(a)), ...(await import(p)) });
    await cache.get(v).loadRsql?.();
  }
  return cache.get(v);
}
const TENANT = `tn_${"6".repeat(26)}`, USER = `u_${"1".repeat(26)}`;
const TIME = { state: { type: "state", granularity: "date" }, event: { type: "event", field: "on" }, none: { type: "none" } };
export const text = (name, more = {}) => ({ name, type: "text", description: name, ...more });
const bodyOf = (lines) => async function* () { for (const l of lines) yield new TextEncoder().encode(`${l}\n`); };
export const why = (e) => { const out = []; for (let x = e; x; x = x.cause) out.push(`${x.code ?? x.name}: ${x.message}${x.details || x.detail ? " " + JSON.stringify(x.details ?? x.detail) : ""}`); return out.join(" <- ").slice(0, 1200); };

/** steps: [version, (s) => Promise] ; returns the last session kept open and a closer */
export async function run(kind, steps) {
  const root = mkdtempSync(join(tmpdir(), "zz-loosened-"));
  let minute = 0, L, store, cur;
  const st = { kind, sv: null, target: undefined, ver: undefined, log: [] };
  const now = () => new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++minute * 60_000).toISOString();
  const ctx = () => L.createOpsContext({ tenant: TENANT, actor: USER, trigger: null, task: "w", visibility: { kind: "all" }, idempotency_window: 600_000, idempotency_key_window: 86_400_000, now: now(), confirmation: null });
  const s = {
    st, now, ctx, get L() { return L; }, get store() { return store; },
    rows: async (q, p = []) => (await store.read((tx) => tx.query(q, p))).rows,
    async use(v) {
      if (v === cur) return;
      if (store) await store.close();
      L = await lib(v);
      store = await new L.PgliteBackend().open({ kind: "pglite", dir: join(root, "tenant") }, { create: cur === undefined });
      if (cur === undefined) await L.createTenant(store, ctx());
      cur = v;
    },
    anchor: () => L.openFileAnchorStore(join(root, "anchor.json")),
    async draft(...fields) {
      const d = await L.schemaDraft(store, ctx(), { document: { slot: "home", timezone: "UTC", base_version: st.sv, tables: [{ name: "budget", kind: "base", description: "a budget", time: TIME[kind], fields: [...(kind === "event" ? [{ name: "on", type: "date", required: true, description: "the day" }] : []), ...fields] }] } });
      if (d.outcome === "pending") await L.resolve(store, ctx(), { id: d.item.id, item_ver: d.item.item_ver, decision: "confirm" });
      const was = st.sv; st.sv = Number((await s.rows("SELECT current_sv FROM slots"))[0]?.current_sv);
      if (st.sv === was) throw new Error(`draft not in effect: ${JSON.stringify(d).slice(0, 300)}`);
    },
    async cur() { const r = await L.query(store, ctx(), { table: "budget", ...st.target }); return r.rows[0]?.ver ?? st.ver; },
    async say(words, set, span = {}) {
      if (st.target) st.ver = await s.cur();
      const r = await L.write(store, ctx(), { sv: st.sv, evidence: [{ kind: "user_message", text: words }], ops: [{ table: "budget", ...(st.target === undefined ? { intent: "insert" } : { ...st.target, ver: st.ver, intent: "update", acknowledge: ["overwrite"] }), ...(kind === "state" ? span : {}), set: { ...set, ...(kind === "event" ? { on: "2026-05-05" } : {}) }, ...(kind === "event" && st.target ? { evidence_by_field: Object.fromEntries(["on", ...Object.keys(set)].map((k) => [k, [0]])) } : {}) }] });
      st.target ??= r.ops[0].target; st.ver = r.ops[0].ver ?? st.ver;
      return r;
    },
    async undo(words) {
      const [x] = await s.rows("SELECT e.op AS op FROM log_content c JOIN log_events e ON e.seq=c.seq WHERE c.path='text' AND c.body LIKE $1", [`%${words}%`]);
      await L.write(store, ctx(), { sv: st.sv, evidence: [{ kind: "user_message", text: "said undo" }], ops: [{ table: "budget", ...st.target, revert: { undo: Number(x.op) } }] });
      for (const { id } of await s.rows("SELECT id FROM pending_items WHERE state='open'")) { const i = await L.pending(store, ctx(), { id }); await L.resolve(store, ctx(), { id, item_ver: i.item_ver, decision: "confirm" }); }
    },
    async del(words) {
      const [x] = await s.rows("SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq=s.seq WHERE c.path='text' AND c.body LIKE $1", [`%${words}%`]);
      const { binding } = await L.previewDeletion(store, { sources: [x.id] });
      const d = await L.confirmDeletion(store, s.anchor(), ctx(), { binding, handle: `dc_${minute}` });
      return d.deletion.id;
    },
    exec: (id) => L.executeDeletion(store, s.anchor(), { tenant: TENANT, id, now: now() }),
    cancel: (id) => L.cancelDeletion(store, s.anchor(), ctx(), { id, request: { content: "cancel" } }),
    async exportLines(L2 = L) { const lines = []; await store.read((tx) => L2.writeExport(tx, { exportedAt: now() }, async (l) => { lines.push(l.replace(/\n$/, "")); })); return lines; },
    /** Replay from empty, and import: "ok" or why not. */
    async check() {
      const o = {};
      const fresh = async (f) => { const d = mkdtempSync(join(tmpdir(), "zz-scratch-")); const x = await new L.PgliteBackend().open({ kind: "pglite", dir: join(d, "t") }, { create: true }); try { return await f(x); } catch (e) { return why(e); } finally { await x.close(); rmSync(d, { recursive: true, force: true }); } };
      o.replay = await fresh(async (x) => { const r = await L.reconcileLog({ live: store, scratch: x }); return r.mismatches_total === 0 ? "ok" : `${r.mismatches_total} mismatches ${JSON.stringify(r.mismatches[0]).slice(0, 400)}`; });
      const lines = await s.exportLines();
      o.import = await fresh(async (x) => { await L.importIntoStaging({ staging: x, body: bodyOf(lines)() }); return "ok"; });
      return o;
    },
  };
  try { for (const [v, f] of steps) { await s.use(v); await f(s); } return st; }
  finally { await store?.close(); rmSync(root, { recursive: true, force: true }); }
}
