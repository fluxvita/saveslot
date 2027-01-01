// Every place of a store in which one of `marks` still is: every column of every table there is (the log, the
// version and current tables, the derived ones with their keys, items, registers), its export, and what a query reads.
const T = "SELECT table_schema AS s, table_name AS t FROM information_schema.tables WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema') ORDER BY 1, 2";
const q = (x) => `"${x.replaceAll('"', '""')}"`;
export async function tables(tx) { return (await tx.query(T, [])).rows; }
export async function inTables(tx, marks) {
  const out = [];
  for (const { s, t } of await tables(tx)) for (const { r } of (await tx.query(`SELECT to_jsonb(x)::text AS r FROM ${q(s)}.${q(t)} x`, [])).rows) {
    if (!marks.some((m) => r.includes(m))) continue;
    for (const [c, v] of Object.entries(JSON.parse(r))) for (const m of marks) if (JSON.stringify(v)?.includes(m)) out.push(`${t}.${c}: ${m}`);
  }
  return out;
}
export async function scan(L, store, ctx, marks, read = ["budget", "tally"]) {
  if (!marks.length) return [];
  const out = await store.read((tx) => inTables(tx, marks));
  await store.read((tx) => L.writeExport(tx, { exportedAt: "2026-12-01T00:00:00.000Z" }, async (l) => { for (const m of marks) if (l.includes(m)) out.push(`EXPORT ${JSON.parse(l).kind ?? JSON.parse(l).type ?? "line"}: ${m}`); }));
  for (const table of read) { let r; try { r = await L.query(store, ctx(), { table, limit: 200 }); } catch (e) { if (table === "tally" && /unknown|no such|not_found/.test(`${e.code} ${e.message}`)) continue; throw e; } const l = JSON.stringify(r); for (const m of marks) if (l.includes(m)) out.push(`QUERY ${table}: ${m}`); }
  return [...new Set(out)].sort();
}
// Whether the scan sees it: a mark put in each text column of a row of each table in turn, taken back after.
export async function planted(store) {
  const M = "zzplantedzz", seen = [], missed = [], refused = [];
  const all = await store.read(async (tx) => { const o = []; for (const { s, t } of await tables(tx)) for (const { c, d } of (await tx.query("SELECT column_name AS c, data_type AS d FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2 AND data_type IN ('text', 'jsonb', 'json') ORDER BY 1", [s, t])).rows) o.push({ s, t, c, d }); return o; });
  for (const { s, t, c, d } of all) {
    let n = 0, found;
    try { await store.write(async (tx) => {
      n = (await tx.query(`UPDATE ${q(s)}.${q(t)} SET ${q(c)} = ${d === "text" ? "$1" : "to_jsonb($1::text)"} WHERE ctid = (SELECT min(ctid) FROM ${q(s)}.${q(t)}) RETURNING 1`, [M])).rows.length;
      if (n) found = await inTables(tx, [M]); throw new Error("take back"); }); } catch (e) { if (e.message !== "take back") { refused.push(`${t}.${c}`); continue; } }
    if (n) (found?.includes(`${t}.${c}: ${M}`) ? seen : missed).push(`${t}.${c}`);
  }
  return { seen, missed, refused };
}
