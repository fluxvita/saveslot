// node overlap.mjs <version | earlier version>this version as main> <shapes|random> [part/parts | seed count]
// Several deletions wait at once, over the same rows or others; each is then carried out or cancelled, in any order;
// what was carried out is looked for everywhere, and at last the cancelled ones are deleted again. Each request says
// marks of its own in every kind of content: words, task, key, texts, a number, a quantity, a date.
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lib, text, why } from "./drive.mjs";
import { planted, scan } from "./scan.mjs";
import { memory } from "./watch.mjs";
const rssNow = () => process.memoryUsage().rss / 1048576, by = new Map(); let lastStep = "start", lastRss = rssNow();
const step = (t) => { const r = rssNow(), k = lastStep.split(" ").slice(0, 1)[0]; const x = by.get(k) ?? { n: 0, mb: 0 }; x.n++; x.mb += r - lastRss; by.set(k, x); lastStep = t; lastRss = r; };
process.on("exit", () => { console.log("BY STEP", JSON.stringify(Object.fromEntries([...by].map(([k, v]) => [k, `${v.n} x, ${Math.round(v.mb)} MB`])))); });
const [V0, V1 = V0] = process.argv[2].split(">"), mode = process.argv[3] ?? "shapes", ONLY = process.env.ONLY;
const TENANT = `tn_${"6".repeat(26)}`, USER = `u_${"1".repeat(26)}`;
const root = mkdtempSync(join(tmpdir(), "zz-overlap-")); process.on("exit", () => rmSync(root, { recursive: true, force: true }));
const E = "coalesce(owner, note)";
const RULES = {
  "by owner": ["SELECT owner AS g, count(*) AS n FROM budget GROUP BY owner"], "by note, max owner": ["SELECT note AS g, max(owner) AS n FROM budget GROUP BY note"],
  "by either": [`SELECT ${E} AS g, max(amount) AS n FROM budget GROUP BY ${E}`], "by number": ["SELECT num AS g, max(owner) AS n FROM budget GROUP BY num"],
  "by day": ["SELECT due AS g, count(*) AS n FROM budget GROUP BY due"], "in one row": ["SELECT max(owner) AS n FROM budget"], "none": [null],
};
// Who did what: s0..s2 are to be deleted, k* stay. `own` a row of its own; `on x` changes the row x made.
const LAYS = {
  "own rows": ["s0 own", "s1 own", "s2 own"],
  "own rows, one group": ["s0 own shared", "s1 own shared", "s2 own shared"],
  "own rows, moved on": ["s0 own", "s1 own", "s2 own", "k on s0", "k on s1", "k on s2"],
  "one row": ["s0 own", "s1 on s0", "s2 on s0"],
  "one row, moved on": ["s0 own", "s1 on s0", "s2 on s0", "k on s0"],
  "one row, part each": ["s0 own", "s1 on s0 amount", "s2 on s0 owner"],
  "a kept row": ["k own", "s0 on k", "s1 on k", "s2 on k", "k on k"],
  "a kept row, last theirs": ["k own", "s0 on k", "s1 on k", "s2 on k"],
  "two rows": ["s0 own", "s1 own", "s2 on s0", "k on s1"],
  "revoked": ["s0 own", "s1 own", "s2 revoke s0", "k revoke s1"],
  "undone": ["s0 own", "s1 on s0", "k undo s1", "s2 on s0"],
  "undone by one": ["k own", "s0 on k", "s1 undo s0", "s2 on k"],
  "a conflict": ["s0 own", "s1 on s0", "s2 stale s0"],
  "a conflict decided": ["k own", "s0 on k", "s1 stale k", "k take", "s2 on k"],
};
const THEN = ["nothing", "rebuilt", "filled", "rule changed", "derived dropped"];
const sum = {}, count = (k, n = 1) => { sum[k] = (sum[k] ?? 0) + n; }, cases = new Map(), seenAt = new Set(); let n = 0, red = 0, proved = false;
const perms = (l) => (l.length < 2 ? [l] : l.flatMap((x, i) => perms([...l.slice(0, i), ...l.slice(i + 1)]).map((y) => [x, ...y])));
const rng = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };

async function session(dir, ver) {
  const S = { dir, minute: 0, sv: null, said: {}, seq: {}, rowOf: {}, first: {}, wide: 0 };
  S.use = async (v, create = false) => { if (S.store) await S.store.close(); S.L = await lib(v); S.ver = v; S.store = await new S.L.PgliteBackend().open({ kind: "pglite", dir: S.dir }, { create }); S.anchor = S.L.openFileAnchorStore(`${S.dir}.anchor.json`); };
  await S.use(ver, true);
  S.now = () => new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++S.minute * 60_000).toISOString();
  S.ctx = (task = "w") => S.L.createOpsContext({ tenant: TENANT, actor: USER, trigger: null, task, visibility: { kind: "all" }, idempotency_window: 600_000, idempotency_key_window: 86_400_000, now: S.now(), confirmation: null });
  S.rows = async (q, p = []) => (await S.store.read((tx) => tx.query(q, p))).rows;
  return S;
}
const opt = (name, type, more = {}) => ({ name, type, description: name, ...more });
async function draft(S, { kind, rule, sql = RULES[rule][0], filled = false, extra = 0 }) {
  const TIME = { none: { type: "none" }, event: { type: "event", field: "on" }, state: { type: "state", granularity: "date" } }[kind];
  const d = await S.L.schemaDraft(S.store, S.ctx(), { document: { slot: "home", timezone: "UTC", base_version: S.sv, ...(sql === null && S.tally ? { drop_tables: ["tally"] } : {}), tables: [
    { name: "budget", kind: "base", description: "b", time: TIME, fields: [...(kind === "event" ? [opt("on", "date", { required: true })] : []), text("amount", { required: true }), text("owner"), text("note"), opt("num", "integer"), opt("mass", "quantity", { unit: "kg", scale: 3, rounding: "half_up" }), opt("due", "date"), text("late", filled ? { required: true, backfill: { const: "const-late" } } : {}), ...Array.from({ length: extra }, (_, i) => text(`more${i}`))] },
    ...(sql ? [{ name: "tally", kind: "derived", description: "t", rule: { sql, time_dependency: /GROUP BY due/.test(sql) ? "bucketed" : "none" }, fields: [...(sql.includes(" AS g") ? ["g"] : []), "n"].map((x) => ({ name: x, description: x })) }] : [])] } });
  if (d.outcome === "pending") await S.L.resolve(S.store, S.ctx(), { id: d.item.id, item_ver: d.item.item_ver, decision: "confirm" });
  const was = S.sv; S.sv = Number((await S.rows("SELECT current_sv FROM slots"))[0]?.current_sv); if (S.sv === was) throw new Error("the switch did not go through");
}
/** What request `i` says, each value a mark of its own. */
const DIGIT = (i) => String(i + 1);
const values = (i, shared) => ({ amount: `zz${i}amount`, owner: shared ? "zzsharedowner" : `zz${i}owner`, note: `zz${i}note`, num: `7123450${DIGIT(i)}`, mass: { value: `8123${DIGIT(i)}.457`, unit: "kg" }, due: `1987-0${DIGIT(i)}-13` });
const marksOf = (i, set) => Object.entries(set).map(([k, v]) => (k === "mass" ? `8123${DIGIT(i)}.457` : v)).filter((v) => v !== "zzsharedowner");
async function act(S, kind, step, i) {
  // `who` is s<i> or k; a kept request says plain values.
  const [who, how, a, b] = step.split(" "), kept = who === "k", id = kept ? `k${++S.kept || (S.kept = 1)}` : who, made = kept ? S.kept : i;
  if (how === "take") { const open = await S.rows("SELECT id FROM pending_items WHERE state='open' AND type='conflict' ORDER BY id"); if (!open.length) { count("no conflict to decide"); return; } const it = await S.L.pending(S.store, S.ctx(), { id: open[0].id }); await S.L.resolve(S.store, S.ctx(), { id: open[0].id, item_ver: it.item_ver, decision: "take_candidate", candidate: 0 }); count("a conflict decided"); return; }
  let set = kept ? { amount: `a-k${made}`, owner: `o-k${made}`, note: `n-k${made}`, num: `${made}`, mass: { value: `${made}.000`, unit: "kg" }, due: "2001-01-01" } : values(i, b === "shared" || a === "shared");
  if (b && b !== "shared") set = { [b]: set[b] };
  const row = S.rowOf[a]; const cur = async () => (await S.L.query(S.store, S.ctx(), { table: "budget", ...row })).rows[0]?.ver;
  const span = kind === "state" ? { valid_from: "2020-01-01" } : {}, on = kind === "event" ? { on: "2020-05-05" } : {};
  const op = how === "own" ? { intent: "insert", ...span, set: { ...set, ...on } } : how === "on" ? { ...row, intent: "update", ver: await cur(), acknowledge: ["overwrite"], ...span, set } : how === "stale" ? { ...row, intent: "update", ver: S.first[a], ...span, set }
    : how === "revoke" ? { ...row, intent: "revoke", ver: await cur(), ...span } : { ...S.rowOf[a], revert: { undo: S.seq[a] } };
  const given = "set" in op ? set : {}, words = kept ? `keep${made}words` : `zz${i}words`;
  const r = await S.L.write(S.store, S.ctx(kept ? "w" : `zz${i}task`), { sv: S.sv, idempotency_key: kept ? `keep-${made}` : `zz${i}key`, evidence: [{ kind: "user_message", text: words }], ops: [{ table: "budget", ...op }] });
  const t = r.ops[0]; S.seq[id] = S.seq[who] = r.seq; S.rowOf[id] = S.rowOf[who] = t.target ?? row; if (how === "own") { S.first[id] = S.first[who] = t.ver; } else if (row && S.first[a]) S.first[who] ??= S.first[a];
  if (how === "stale") count(`a stale write: ${t.outcome ?? t.status ?? "?"}`);
  if (!kept) S.said[who] = { words, marks: [words, `zz${i}task`, ...marksOf(i, given)], shares: Object.values(given).includes("zzsharedowner") };
}
/** One history over a store already filled: `plan` the ends in order, each [who, "executed" | "cancelled"]. */
async function ends(S, kind, tag, order, plan, bad, upAt) {
  const id = {}, gone = (S.gone ??= new Set()), away = new Set(), waits = new Set();
  const source = async (who) => { const q = (await S.rows("SELECT s.source_id AS id, c.body FROM sources s JOIN log_content c ON c.seq=s.seq AND c.path='text' WHERE c.body IS NOT NULL")).filter((x) => x.body.includes(S.said[who].words)); if (q.length !== 1) throw new Error(`found ${q.length} sources of ${who}`); return q[0].id; };
  const confirm = async (who) => { step(`confirm ${who} | ${tag} | ${kind}`); try { const { binding } = await S.L.previewDeletion(S.store, { sources: [await source(who)] }); id[who] = (await S.L.confirmDeletion(S.store, S.anchor, S.ctx(), { binding, handle: `dc_${++S.minute}` })).deletion.id; waits.add(who); count("confirmed"); return true; }
    catch (e) { if (e.code === undefined) throw e; count(`refused: ${e.detail?.kind ?? e.detail?.reason ?? e.code}`); return false; } };
  const look = async (when) => {
    step(`look ${when} | ${tag} | ${kind}`);
    const m = [...gone].flatMap((w) => S.said[w].marks); const sharers = Object.keys(S.said).filter((w) => S.said[w].shares); if (sharers.length && sharers.every((w) => gone.has(w))) m.push("zzsharedowner");
    if (!m.length) return; const l = await scan(S.L, S.store, S.ctx, m, RULES_NOW(S) ? ["budget", "tally"] : ["budget"]); count("looked");
    if (l.length) { const k = waits.size ? "LEFT while another waits" : "LEFT"; count(k); bad.push(`${k}, ${when}: ${l.slice(0, 10).join(", ")}`); }
  };
  const end = async (who, how) => {
    step(`${how} ${who} | ${tag} | ${kind}`);
    if (how === "executed") { const m = S.said[who].marks, p = await scan(S.L, S.store, S.ctx, m); if (!p.length) throw new Error("nothing seen before the execution"); for (const x of p) seenAt.add(x.replace(/: .*/, "").replace(/_v\d+/, "")); const miss = m.filter((q) => !p.some((x) => x.endsWith(`: ${q}`))); for (const q of miss) count(`a mark not seen before: ${q.replace(/\d/g, "")}`);
      await S.L.executeDeletion(S.store, S.anchor, { tenant: TENANT, id: id[who], now: S.now() }); gone.add(who); waits.delete(who); count("executed"); if (away.size) count("executed after a cancellation"); }
    else { try { await S.L.cancelDeletion(S.store, S.anchor, S.ctx(), { id: id[who], request: { content: "cancel" } }); } catch (e) { if (e.code === undefined) throw e; count(`cancel refused: ${e.detail?.kind ?? e.detail?.reason ?? e.code}`); return; } waits.delete(who); away.add(who); count("cancelled"); }
    await look(`after ${who} ${how}`);
  };
  S.look = async () => { const n0 = bad.length; await look("after the switch"); return bad.length > n0 ? bad.pop() : undefined; };
  if (upAt === 0) await S.use(V1);
  for (const w of order) if (!(await confirm(w))) S.refused = (S.refused ?? 0) + 1;
  if (waits.size > 1) count("several waiting at once");
  if (upAt === 1) await S.use(V1);
  // CLEAR: one may be left waiting, and a backup is taken before the first ends.
  const keep = CLEAR && plan.length > 1 && (S.pick ?? 0) % 3 === 1 ? plan.at(-1)[0] : undefined;
  S.early = undefined;
  if (CLEAR && !S.noClear && (S.pick ?? 0) % 2 === 0 && waits.size) S.early = await backup(S, "early");
  for (const [w, how] of plan) if (waits.has(w) && w !== keep) await end(w, how);
  if (CLEAR && !S.noClear) { await clearing(S, kind, { gone, away, waits, end, confirm, look, id }, bad, keep && waits.has(keep) ? [keep, plan.at(-1)[1]] : undefined); return; }
  // What was cancelled, deleted after all: nothing is left then.
  for (const w of [...away]) if (await confirm(w)) { await end(w, "executed"); count("deleted after its cancellation"); }
}
/** One deletion carried out after another, a switch of the definition after the first (and one back after the second). */
async function inTurn(S, kind, rule, order, how, bad) {
  const next = { rebuilt: { extra: 1 }, filled: { filled: true }, "rule changed": { sql: AMOUNT }, "rule changed, then back": { sql: AMOUNT }, "derived dropped": { sql: null }, "derived dropped, then back": { sql: null } }[how];
  for (const [i, w] of order.entries()) {
    S.noClear = i < order.length - 1; S.final ||= how === "filled";
    await ends(S, kind, "", [w], [[w, "executed"]], bad);
    if (i > 1 || (i === 1 && !how.endsWith("back"))) continue;
      await draft(S, { kind, rule, ...(i === 0 ? next : {}) }); S.tally = rule !== "none" && !(i === 0 && how.startsWith("derived dropped")); count(`switched between deletions: ${i === 0 ? how : "back"}`);
    const l = await S.look(); if (l) bad.push(l);
  }
}
const AMOUNT = "SELECT amount AS g, count(*) AS n FROM budget GROUP BY amount";
const RULES_NOW = (S) => S.tally;
const CLEAR = process.env.CLEAR === "1";
/** A copy of the store as it is, the anchor left where it is. */
async function backup(S, name) { const v = S.ver; await S.store.close(); S.store = undefined; const to = `${S.dir}-${name}`; cpSync(S.dir, to, { recursive: true }); await S.use(v); return to; }
/** Every table that holds rows, versions or groups, as it is; the log and what is about deletions are not in it. */
async function held(S) {
  const out = {}; const t = await S.rows("SELECT table_name AS t FROM information_schema.tables WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1");
  for (const { t: x } of t) if (/^(t|d)_t\d/.test(x) || /^(pending_items|schema_versions|slots)$/.test(x)) out[x] = (await S.rows(`SELECT to_jsonb(x)::text AS r FROM "${x}" x`)).map((q) => q.r).sort().join("\n");
  return out;
}
const mapped = async (S) => { const has = new Set(); for (const { t } of await S.rows("SELECT table_name AS t FROM information_schema.tables WHERE table_name ~ '^d_t[0-9]'")) for (const q of await S.rows(`SELECT partition_id AS p FROM "${t}"`)) has.add(q.p); return (await S.rows("SELECT partition_id AS p, group_key AS k FROM partitions ORDER BY 1")).map((q) => ({ ...q, rows: has.has(q.p) })); };
const marksGone = (S, gone) => { const m = [...gone].flatMap((w) => S.said[w].marks), sh = Object.keys(S.said).filter((w) => S.said[w].shares); if (sh.length && sh.every((w) => gone.has(w))) m.push("zzsharedowner"); return m; };
/** What an earlier version's deletions left, cleared by this one: counted by the deleted words, never by what it lists. */
async function clearing(S, kind, d, bad, still) {
  const { gone, away, waits, end } = d, L0 = (await scan(S.L, S.store, S.ctx, marksGone(S, gone), S.tally ? ["budget", "tally"] : ["budget"])).length;
  for (let i = bad.length - 1; i >= 0; i--) if (bad[i].startsWith("LEFT")) bad.splice(i, 1); // what the earlier version left is what is looked at here
  await S.use("main"); const { L } = S; if (L0) count("CLEAR: histories the earlier version left something in"); else count("CLEAR: histories with nothing left");
  await L.reconcileDeletionRegistry({ store: S.store, anchor: S.anchor, tenant: TENANT });
  const see = async (when, dir) => scan(L, S.store, S.ctx, marksGone(S, gone), S.tally ? ["budget", "tally"] : ["budget"]);
  const tail = async () => (await S.rows("SELECT max(seq)::int AS n FROM log_events"))[0].n;
  const replays = async (when) => { const e = join(root, `e${++n}`), f = join(root, `e${++n}`); for (const x of [e, f]) cpSync(join(root, "empty"), x, { recursive: true }); const open = (x) => new L.PgliteBackend().open({ kind: "pglite", dir: x }, { create: false }), a = await open(e), b = await open(f);
    try { const lines = []; await S.store.read((tx) => L.writeExport(tx, { exportedAt: "2026-12-01T00:00:00.000Z" }, async (l) => { lines.push(l.replace(/\n$/, "")); })); await L.importIntoStaging({ staging: a, body: (async function* () { for (const l of lines) yield new TextEncoder().encode(`${l}\n`); })() }); const q = await L.reconcileLog({ live: S.store, scratch: b }); if (q.mismatches_total) bad.push(`${when}: replay differs ${JSON.stringify(q.mismatches.slice(0, 2))}`); else count("CLEAR: replayed and imported"); }
    catch (x) { bad.push(`${when}: REPLAY ${why(x).slice(0, 300)}`); } finally { await a.close(); await b.close(); rmSync(e, { recursive: true, force: true }); rmSync(f, { recursive: true, force: true }); } };
  // What is read of the past: each row's history, and both tables as of every operation.
  const past = async () => { const out = {}, ask = async (k, f) => { try { out[k] = JSON.stringify(await f()); } catch (x) { if (x.code === undefined) throw x; out[k] = `${x.code} ${JSON.stringify(x.detail ?? {})}`; } };
    const ids = (await S.rows("SELECT DISTINCT target_row AS r FROM log_events WHERE type = 'write.base' ORDER BY 1")).map((q) => q.r), ops = (await S.rows("SELECT DISTINCT op FROM log_events WHERE type IN ('write.base', 'schema.switched') ORDER BY 1")).map((q) => Number(q.op));
    for (const r of ids) { const on = { table: "budget", [kind === "state" ? "entity" : "row"]: r }; await ask(`history of ${r}`, () => L.history(S.store, S.ctx(), { mode: "changes", ...on })); for (const o of ops) await ask(`${r} as of ${o}`, async () => { const q = await L.history(S.store, S.ctx(), { mode: "as_of", as_of: o, ...on }); return q.rows ?? q; }); }
    count(`CLEAR: reads of the past answered`, Object.values(out).filter((x) => /^[[{]/.test(x)).length); count("CLEAR: reads of the past refused", Object.values(out).filter((x) => !/^[[{]/.test(x)).length); return out; };
  const clear = async (when) => {
    const pastWas = await past(), was = await see(), rowsWas = await held(S), groups = await mapped(S), listing = new Set((await S.rows("SELECT seq, path FROM pending_blocks")).map((q) => `${q.seq} ${q.path}`));
    const shown = await L.repairValues(S.store, S.ctx(), { left: true }, { anchor: S.anchor });
    if (shown.wrong.length) { count("CLEAR: values wrong too"); bad.push(`${when}: WRONG ${JSON.stringify(shown.wrong).slice(0, 200)}`); }
    for (const b of shown.left ?? []) count(`CLEAR: listed ${b.kind}`);
    if (!shown.left?.length) { if (was.length && !waits.size) bad.push(`${when}: MISSED ${was.slice(0, 5).join(", ")}`); if (was.length && waits.size) count("CLEAR: left to the one that waits"); return false; }
    if (!was.length) count("CLEAR: listed where no deleted word is seen");
    const done = await L.repairValues(S.store, S.ctx(), { left: true, confirm: shown.confirm }, { anchor: S.anchor }); count("CLEAR: cleared"); if (!done.cleared?.length) bad.push(`${when}: nothing cleared`);
    const now = await see(); if (now.length && !waits.size) bad.push(`${when}: LEFT AFTER THE CLEARING ${now.slice(0, 6).join(", ")}`); if (now.length && waits.size) count("CLEAR: left to the one that waits");
    const rowsNow = await held(S); for (const t of new Set([...Object.keys(rowsWas), ...Object.keys(rowsNow)])) if (rowsWas[t] !== rowsNow[t]) bad.push(`${when}: TOUCHED ${t}`);
    const after = new Map((await mapped(S)).map((q) => [q.p, q])); const alive = Object.keys(S.said).filter((w) => !gone.has(w)).flatMap((w) => S.said[w].marks);
    for (const g of groups) { const a = after.get(g.p); if (g.rows && (!a || a.k !== g.k || !a.rows)) bad.push(`${when}: A GROUP WITH ROWS LOST ITS KEY ${g.k}`); if (g.k && !a?.k) count(alive.some((m) => g.k.includes(m)) || /-k\d/.test(g.k) ? "CLEAR: a key cleared of an empty group whose word is still said elsewhere" : "CLEAR: a key cleared of an empty group"); }
    const pastNow = await past(); for (const k of Object.keys(pastWas)) if (pastWas[k] !== pastNow[k]) bad.push(`${when}: THE PAST CHANGED, ${k.replace(/[er]_[0-9A-Z]+/, "a row")}: ${pastWas[k].slice(0, 200)} -> ${pastNow[k]?.slice(0, 200)}`);
    for (const b of listing) { const [q, ...p] = b.split(" "), c = await S.rows("SELECT body IS NOT NULL AS there FROM log_content WHERE seq = $1 AND path = $2", [Number(q), p.join(" ")]); if (!c[0]?.there) bad.push(`${when}: A BLOCK A WAITING DELETION LISTS IS GONE ${b}`); else count("CLEAR: a block a waiting deletion lists, still there"); }
    const t = await tail(), again = await L.repairValues(S.store, S.ctx(), { left: true }, { anchor: S.anchor }); if (again.left?.length || again.confirm || (await tail()) !== t) bad.push(`${when}: AGAIN ${JSON.stringify(again).slice(0, 200)}`); else count("CLEAR: nothing the second time");
    await replays(when); return true;
  };
  // Nothing left and nothing waiting: nothing may be listed, and there is no more to look at.
  if (!L0 && !still) { const shown = await L.repairValues(S.store, S.ctx(), { left: true }, { anchor: S.anchor }); if (!shown.left?.length && !shown.wrong.length) { count("CLEAR: nothing left, nothing listed"); if (S.early) rmSync(S.early, { recursive: true, force: true }); return; } }
  const before = await backup(S, "before"); let did = await clear("cleared");
  // One left waiting: ended by this version, and looked for again.
  if (still) { const [w, how] = still; await end(w, how); for (let i = bad.length - 1; i >= 0; i--) if (bad[i].startsWith("LEFT")) bad.splice(i, 1); count(`CLEAR: then the waiting one ${how}`); did = (await clear(`then the waiting one ${how}`)) || did; const l = await see(); if (l.length) bad.push(`after the waiting one ${how}: LEFT ${l.slice(0, 6).join(", ")}`); }
  const live = JSON.stringify((await L.query(S.store, S.ctx(), { table: "budget", limit: 200 })).rows.map((q) => q.values));
  // Used further: the same done to the store as cleared and to one not cleared gives the same values.
  const further = async (said) => { const out = [], go = async (k, f) => { try { await f(); out.push(`${k} ok`); } catch (x) { if (x.code === undefined) throw x; out.push(`${k} ${x.code} ${x.detail?.reason ?? ""}`); } out.push(JSON.stringify((await L.query(S.store, S.ctx(), { table: "budget", limit: 200 })).rows.map((q) => q.values)), ...(S.tally ? [JSON.stringify((await L.query(S.store, S.ctx(), { table: "tally", limit: 200 })).rows.map((q) => JSON.stringify(q.values)).sort())] : [])); };
    const late = S.final ? { late: "l-more" } : {}, span = kind === "state" ? { valid_from: "2020-01-01" } : {}, say = (words, op) => L.write(S.store, S.ctx(), { sv: S.sv, evidence: [{ kind: "user_message", text: words }], ops: [{ table: "budget", ...op }] });
    const word = values(Number([...gone][0]?.[1] ?? 0), false), ids = (await L.query(S.store, S.ctx(), { table: "budget", limit: 200 })).rows.map((q) => (q.entity ? { entity: q.entity } : { row: q.row }));
    for (const [i, id] of ids.entries()) await go(`written back ${i}`, async () => say(`more${i}words`, { ...id, intent: "update", ver: (await L.query(S.store, S.ctx(), { table: "budget", ...id })).rows[0]?.ver, acknowledge: ["overwrite"], ...span, set: { owner: word.owner, note: word.note, num: word.num, due: word.due } }));
    for (const k of Object.keys(S.seq).filter((x) => /^k\d/.test(x))) await go(`undone ${k}`, () => say(`undo${k}words`, { ...S.rowOf[k], revert: { undo: S.seq[k] } }));
    await go("a new row", () => say("newrowwords", { intent: "insert", ...span, set: { ...word, ...late, ...(kind === "event" ? { on: "2020-05-05" } : {}) } })); return out; };
  if (did && !S.final) { const went = []; for (const [what, src] of [["cleared", S.dir], ["not cleared", before]]) { const dir = join(root, `f${++n}`), keep = S.dir, was = S.anchor, minute = S.minute; await S.store.close(); cpSync(src, dir, { recursive: true }); S.store = await new L.PgliteBackend().open({ kind: "pglite", dir }, { create: false });
      try { went.push(await further()); await replays(`used further, ${what}`); } finally { await S.store.close(); rmSync(dir, { recursive: true, force: true }); S.anchor = was; S.minute = minute; S.store = await new L.PgliteBackend().open({ kind: "pglite", dir: keep }, { create: false }); } }
    if (still) count("CLEAR: used further, not compared"); else if (JSON.stringify(went[0]) !== JSON.stringify(went[1])) { const i = went[0].findIndex((x, j) => x !== went[1][j]); bad.push(`USED FURTHER it differs: ${went[0][i]?.slice(0, 300)} -- not cleared: ${went[1][i]?.slice(0, 300)}`); } else { count("CLEAR: used further alike"); for (const x of went[0]) if (/^(written|undone|a new)/.test(x)) count(`CLEAR: further, ${x.replace(/ k?\d+/, "")}`); } }
  // A backup of before put back, the register being as it is now.
  for (const [name, dir] of [["before the clearing", before], ["before any ended", S.early]]) if (dir) {
    await S.store.close(); const keep = S.dir; S.store = undefined; S.store = await new L.PgliteBackend().open({ kind: "pglite", dir }, { create: false }); const was = S.anchor; const A = `${dir}.anchor.json`; cpSync(`${keep}.anchor.json`, A); S.anchor = L.openFileAnchorStore(A);
    try { const q = await L.restoreTenant({ store: S.store, anchor: S.anchor, tenant: TENANT, now: S.now() }); count(`CLEAR: restored from ${name}`); const l = await see(); if (l.length) { count(`CLEAR: LEFT after a restore from ${name}`); bad.push(`restored from ${name}: LEFT ${l.slice(0, 6).join(", ")} (it says ${q.leftBlocks})`); }
      const is = JSON.stringify((await L.query(S.store, S.ctx(), { table: "budget", limit: 200 })).rows.map((x) => x.values)); if (is !== live) bad.push(`restored from ${name}: THE ROWS DIFFER`); await replays(`restored from ${name}`); }
    catch (x) { bad.push(`RESTORE from ${name}: ${why(x).slice(0, 300)}`); }
    await S.store.close(); rmSync(dir, { recursive: true, force: true }); rmSync(A, { force: true }); S.anchor = was; S.store = await new L.PgliteBackend().open({ kind: "pglite", dir: keep }, { create: false });
  }
  // The same words said again after the clearing, then deleted: the group is there again and goes again.
  const w = [...gone][0]; if (did && w && S.tally !== undefined) { const i = Number(w[1]), old = S.said[w]; if (S.final) { count("CLEAR: not said again, a field is required now"); return; } delete S.said[w]; await act(S, kind, `s${i} own`, i); count("CLEAR: said again"); await replays("said again"); if (await d.confirm(`s${i}`)) { gone.delete(w); await end(`s${i}`, "executed"); const l = await see(); if (l.length) bad.push(`said again and deleted: LEFT ${l.slice(0, 6).join(", ")}`); } else S.said[w] = old; }
}
async function report(tag, bad) { if (!bad.length) return; red++; const k = bad.map((x) => x.replace(/zz\d/g, "zzN").replace(/after s\d/g, "after sN")).join("\n    "); cases.set(k, [...(cases.get(k) ?? []), tag]); }
async function built(kind, rule, lay, then) {
  step(`build | ${kind} | ${rule} | ${lay.join("; ")} | ${then}`);
  const S = await session(join(root, `b${++n}`), V0); S.tally = rule !== "none"; S.final = then === "filled";
  await S.L.createTenant(S.store, S.ctx()); await draft(S, { kind, rule });
  await act(S, kind, "k own", 0); // a bystander, whose row the rule reads beside theirs
  for (const x of lay) await act(S, kind, x, Number(x[1]));
  if (then === "rebuilt") await draft(S, { kind, rule, extra: 1 }); else if (then === "filled") await draft(S, { kind, rule, filled: true });
  else if (then === "rule changed") await draft(S, { kind, rule, sql: AMOUNT }); else if (then === "derived dropped") { await draft(S, { kind, rule, sql: null }); S.tally = false; }
  if (!proved) { const p = await planted(S.store); console.log(`PLANTED: seen in ${p.seen.length}, missed ${JSON.stringify(p.missed)}`); if (p.missed.length || p.seen.length < 10) throw new Error("the scan does not see all"); proved = true; }
  return S;
}
/** `f` on a copy of a store built once. */
async function onCopy(S, f) { const dir = join(root, `c${++n}`); cpSync(S.dir, dir, { recursive: true }); try { cpSync(`${S.dir}.anchor.json`, `${dir}.anchor.json`); } catch {} const C = { ...S, dir, store: undefined }; const T = await reopen(C, S.ver); try { await f(T); } finally { await T.store?.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); rmSync(`${dir}.anchor.json`, { force: true }); } }
async function reopen(C, ver) { const S = await sessionOver(C); await S.use(ver); return S; }
async function sessionOver(C) {
  const S = { ...C, said: structuredClone(C.said), rowOf: { ...C.rowOf }, seq: { ...C.seq }, first: { ...C.first } };
  S.use = async (v) => { if (S.store) await S.store.close(); S.L = await lib(v); S.ver = v; S.store = await new S.L.PgliteBackend().open({ kind: "pglite", dir: S.dir }, { create: false }); S.anchor = S.L.openFileAnchorStore(`${S.dir}.anchor.json`); };
  S.now = () => new Date(Date.parse("2026-11-10T08:00:00.000Z") + ++S.minute * 60_000).toISOString();
  S.ctx = (task = "w") => S.L.createOpsContext({ tenant: TENANT, actor: USER, trigger: null, task, visibility: { kind: "all" }, idempotency_window: 600_000, idempotency_key_window: 86_400_000, now: S.now(), confirmation: null });
  S.rows = async (q, p = []) => (await S.store.read((tx) => tx.query(q, p))).rows; return S;
}
const PLANS = (who) => perms(who).flatMap((order) => perms(who).flatMap((e) => Array.from({ length: 2 ** e.length }, (_, b) => ({ order, plan: e.map((w, i) => [w, b & (1 << i) ? "cancelled" : "executed"]) }))));
if (CLEAR) { const L = await lib("main"); await (await new L.PgliteBackend().open({ kind: "pglite", dir: join(root, "empty") }, { create: true })).close(); }
const started = Date.now(), until = started + Number(process.env.MINUTES ?? 60) * 60_000; let out = 0;
let turn = 0;
const once = async (S, kind, tag, order, plan, up) => { const bad = [], began = Date.now(); step(`copy | ${tag}`); try { await onCopy(S, (T) => { T.pick = ++turn; return ends(T, kind, tag, order, plan, bad, CLEAR ? undefined : up); }); } catch (e) { count("STOPPED"); bad.push(`STOPPED ${why(e).replace(/(r|dl|en|it|p)_[0-9A-Z]{20,}/g, "$1_N").slice(0, 400)}`); } count("histories"); if (process.env.PROGRESS) console.log(`DONE ${sum.histories} in ${Date.now() - began} ms, ${memory()} | ${tag.slice(0, 40)}`); await report(tag, bad); };
if (mode === "shapes") {
  const [part, parts] = (process.argv[4] ?? "1/1").split("/").map(Number); let at = 0, k = 0;
  const all = ["none", "event", "state"].flatMap((kind) => Object.keys(RULES).flatMap((rule) => Object.entries(LAYS).flatMap(([lname, lay]) => THEN.map((then) => ({ kind, rule, lname, lay, then })))));
  // In an order of no meaning, so that what there is no time for is of every kind.
  const ro = rng(7); for (const x of all.map((x) => [ro(), x]).sort((a, b) => a[0] - b[0]).map((x) => x[1])) { const { kind, rule, lname, lay, then } = x;
    if ((kind === "state") !== (rule === "none") || (rule === "none" && then.startsWith("derived"))|| (rule === "none" && then === "rule changed")) continue; // a state table's derived one is computed when read
    const base = `${kind} | ${rule} | ${lname} | ${then}`; if ((ONLY && !base.includes(ONLY)) || at++ % parts !== part - 1) continue; if (Date.now() > until) { out++; continue; }
    let S; try { S = await built(kind, rule, lay, then); } catch (e) { count("BUILD STOPPED"); await report(base, [`BUILD ${why(e).slice(0, 400)}`]); continue; }
    await S.store.close(); S.store = undefined;
    const who = Object.keys(S.said).sort(), two = [["s0", "s1"], ["s0", "s2"], ["s1", "s2"]].flatMap(PLANS), three = PLANS(who);
    // All of two; of three, one in THREE, another part of them for each shape.
    const T = Number(process.env.THREE ?? 48), T2 = Number(process.env.OF_TWO ?? 12); k++;
    // Of two: the first confirmed cancelled and then the second carried out, always; of the others, one in OF_TWO.
    const always = two.filter(({ order: [a, b], plan }) => a < b && plan[0][0] === a && plan[0][1] === "cancelled" && plan[1][1] === "executed");
    const some2 = two.filter((x, i) => !always.includes(x) && x.plan.some((y) => y[1] === "executed") && (i * 5 + k) % T2 === 0);
    for (const [i, { order, plan }] of [...always, ...some2, ...three.filter((_, i) => (i * 7 + k) % T === 0)].entries()) await once(S, kind, `${base} | confirmed ${order.join(" ")} | then ${plan.map((x) => x.join(" ")).join(", ")}`, order, plan, V0 === V1 ? undefined : (i + k) % 2);
    if (then === "nothing" && !process.env.NO_TURNS) for (const how of ["rebuilt", "filled", ...(rule === "none" ? [] : ["rule changed", "rule changed, then back", "derived dropped", "derived dropped, then back"])]) for (const order of perms(who).filter((_, i) => /rule|dropped/.test(how) || (i + k) % 3 === 0)) {
      const bad = [], tag = `${base} | one after another ${order.join(" ")} | ${how} in between`; try { await onCopy(S, (T) => inTurn(T, kind, rule, order, how, bad)); } catch (e) { count("STOPPED"); bad.push(`STOPPED ${why(e).replace(/(r|dl|en|it|p)_[0-9A-Z]{20,}/g, "$1_N").slice(0, 400)}`); } count("histories, one after another"); await report(tag, bad); }
    rmSync(S.dir, { recursive: true, force: true }); rmSync(`${S.dir}.anchor.json`, { force: true });
  }
} else {
  const from = Number(process.argv[4]), many = Number(process.argv[5]);
  for (let seed = from; seed < from + many && Date.now() < until; seed++) {
    const r = rng(seed), pick = (l) => l[Math.floor(r() * l.length)], kind = pick(["none", "none", "event", "event", "state"]), rule = kind === "state" ? "none" : pick(Object.keys(RULES).filter((x) => x !== "none")), then = pick(kind === "state" ? THEN.slice(0, 3) : THEN);
    const lay = [], rows = ["k"]; lay.push("k own"); const some = 3 + Math.floor(r() * 4);
    for (let i = 0; i < some; i++) { const how = r(); if (how < 0.35) { lay.push(`s${i} own${r() < 0.3 ? " shared" : ""}`); rows.push(`s${i}`); } else { const a = pick(rows); const h = how < 0.75 ? "on" : how < 0.83 ? "stale" : how < 0.9 ? "revoke" : "undo"; lay.push(`s${i} ${h} ${a}${h === "on" ? pick(["", " owner", " amount", " note", " num", " due"]) : ""}`); if (h === "on") rows.push(`s${i}`); } if (r() < 0.35) lay.push(`k${""} on ${pick(rows)}`); }
    const tag = `seed ${seed}: ${kind} | ${rule} | ${lay.join("; ")} | ${then}`; let S; try { S = await built(kind, rule, lay, then); } catch (e) { if (e.code === undefined) { count("BUILD STOPPED"); await report(tag, [`BUILD ${why(e).slice(0, 300)}`]); } else count(`history refused: ${e.detail?.reason ?? e.code}`); continue; }
    await S.store.close(); S.store = undefined;
    for (let j = 0; j < 6; j++) { const who = Object.keys(S.said).filter(() => r() < 0.7); if (who.length < 2) continue; const o = who.map((w) => [r(), w]).sort((a, b) => a[0] - b[0]).map((x) => x[1]), e = who.map((w) => [r(), w]).sort((a, b) => a[0] - b[0]).map((x) => [x[1], r() < 0.5 ? "cancelled" : "executed"]); await once(S, kind, `${tag} | confirmed ${o.join(" ")} | then ${e.map((x) => x.join(" ")).join(", ")}`, o, e, V0 === V1 ? undefined : pick([0, 1])); }
    rmSync(S.dir, { recursive: true, force: true }); rmSync(`${S.dir}.anchor.json`, { force: true });
  }
}
console.log(`OVERLAP ${process.argv[2]} ${mode} red ${red}, shapes not reached for time ${out}, ${Math.round((Date.now() - started) / 1000)} s\n${JSON.stringify(sum)}`);
console.log(`SEEN BEFORE AN EXECUTION in: ${[...seenAt].sort().join(" ")}`);
for (const [k, t] of [...cases].sort((a, b) => b[1].length - a[1].length)) console.log(`CASE x${t.length}, as: ${t.slice(0, 3).join(" ;; ")}\n    ${k}`);
if (CLEAR && !(sum["CLEAR: cleared"] > 0 && sum["CLEAR: used further alike"] > 0 && sum["CLEAR: restored from before any ended"] > 0)) process.exitCode = 1;
if (red || !(sum["executed after a cancellation"] > 0) || !(sum["several waiting at once"] > 0)) process.exitCode = 1;
rmSync(root, { recursive: true, force: true }); process.exit();
