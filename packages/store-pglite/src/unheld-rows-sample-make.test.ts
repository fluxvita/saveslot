// Makes packages/test-backend/fixtures/unheld-rows/<version>.json.gz: the log and the table rows of
// stores a published release wrote, in which a schema switch dropped every field some rows had a
// cell on (unheld-rows-sample.test.ts). Run by hand, with the release installed from npm:
//   SAVESLOT_UNHELD_ROWS_FROM=<directory of the install> SAVESLOT_UNHELD_ROWS_OUT=<file>.json.gz
// The release's kernel and backend run in a Node process of their own. Fictional data.

import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { expect, it } from "vitest";

const FROM = process.env["SAVESLOT_UNHELD_ROWS_FROM"];
const OUT = process.env["SAVESLOT_UNHELD_ROWS_OUT"];

const MAKE = `
import { join } from "node:path";
import { mkdtempSync, rmSync } from "node:fs";
const [kernel, anchorFile, store] = await Promise.all([
  import(process.env.KERNEL), import(process.env.ANCHOR), import(process.env.PGLITE),
]);
const TIME = { state: { type: "state", granularity: "date" }, event: { type: "event", field: "on" }, none: { type: "none" } };
const text = (name) => ({ name, type: "text", description: name });
const ON = { name: "on", type: "date", required: true, description: "the day" };
const out = [];
for (const kind of ["state", "event", "none"])
  for (const history of ["once", "added-first", "twice", "cancelled"]) {
    const dir = mkdtempSync(join(process.env.DIR, "s-"));
    let minute = 0;
    const ctx = () => kernel.createOpsContext({
      tenant: "tn_" + "6".repeat(26), actor: "u_" + "1".repeat(26), trigger: null, task: "w",
      visibility: { kind: "all" }, idempotency_window: 600000, idempotency_key_window: 86400000,
      now: new Date(Date.UTC(2026, 10, 10, 8, ++minute)).toISOString(), confirmation: null,
    });
    const s = await new store.PgliteBackend().open({ kind: "pglite", dir: join(dir, "t") }, { create: true });
    const anchor = anchorFile.openFileAnchorStore(join(dir, "anchor.json"));
    await kernel.createTenant(s, ctx());
    let sv = 0;
    const version = async (fields, drop_fields = []) => {
      const d = await kernel.schemaDraft(s, ctx(), { document: {
        slot: "home", base_version: sv === 0 ? null : sv, timezone: "UTC",
        tables: [{ name: "plans", kind: "base", description: "a plan", time: TIME[kind],
          fields: [...(kind === "event" ? [ON] : []), ...fields.map(text)],
          ...(drop_fields.length > 0 ? { drop_fields } : {}) }] } });
      if (d.outcome === "pending")
        await kernel.resolve(s, ctx(), { id: d.item.id, item_ver: d.item.item_ver, decision: "confirm" }, anchor);
      sv += 1;
    };
    const rows = [];
    const insert = async (name, set) => {
      const r = await kernel.write(s, ctx(), { sv, evidence: [{ kind: "user_message", text: "words " + name }],
        ops: [{ table: "plans", intent: "insert", ...(kind === "state" ? { valid_from: "2026-01-01" } : {}),
          set: { ...set, ...(kind === "event" ? { on: "2026-01-01" } : {}) } }] });
      const t = r.ops[0].target;
      rows.push({ name, id: t.row ?? t.entity, ver: r.ops[0].ver });
    };
    await version(["x"]);
    await insert("A", { x: "a" });
    await insert("B", { x: "b" });
    if (history === "added-first") await version(["x", "y"]);
    await version(["y"], ["x"]);
    if (history === "cancelled") {
      const r = await s.read((tx) => tx.query(
        "SELECT s.source_id AS id FROM sources s JOIN log_content c ON c.seq = s.seq WHERE c.path = 'text' AND c.body LIKE '%words A%'"));
      const { binding } = await kernel.previewDeletion(s, { sources: [r.rows[0].id] });
      const d = await kernel.confirmDeletion(s, anchor, ctx(), { binding, handle: "dc_1" });
      await kernel.cancelDeletion(s, anchor, ctx(), { id: d.deletion.id, request: { content: "cancel" } });
    }
    if (history === "twice") {
      await insert("K", { y: "kept" });
      await version(["y", "z"]);
    }
    const shown = await kernel.query(s, ctx(), { table: "plans" }).then(
      (r) => ({ rows: r.rows.map((x) => ({ id: x.row ?? x.entity, values: x.values, ver: x.ver })) }),
      (e) => ({ refused: e.code }),
    );
    const tables = {};
    await s.read(async (tx) => {
      const names = (await tx.query("SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public' ORDER BY 1")).rows;
      for (const { t } of names) {
        const by = t === "log_events" || t === "log_content" ? " ORDER BY seq" : "";
        const r = (await tx.query('SELECT to_jsonb(x) AS r FROM "' + t + '" x' + by)).rows.map((x) => x.r);
        if (r.length > 0 || t.startsWith("t_t")) tables[t] = r;
      }
    });
    await s.close();
    rmSync(dir, { recursive: true, force: true });
    out.push({ name: kind + ", " + history, kind, history, rows, shown, tables });
  }
process.stdout.write(JSON.stringify(out), () => process.exit(0));
`;

it.skipIf(FROM === undefined || OUT === undefined)(
  "makes the samples",
  () => {
    const dir = mkdtempSync(join(tmpdir(), "saveslot-unheld-make-"));
    try {
      const script = join(dir, "make.mjs");
      writeFileSync(script, MAKE);
      const lib = (...p: string[]) =>
        pathToFileURL(join(FROM as string, "node_modules", "@fluxvita", ...p)).href;
      const made = execFileSync(process.execPath, [script], {
        env: {
          PATH: process.env["PATH"] ?? "",
          DIR: dir,
          KERNEL: lib("saveslot-kernel", "dist", "index.js"),
          ANCHOR: lib("saveslot-kernel", "dist", "store", "anchor-file.js"),
          PGLITE: lib("saveslot-store-pglite", "dist", "index.js"),
        },
        maxBuffer: 1 << 28,
      });
      expect(JSON.parse(made.toString("utf8"))).toHaveLength(12);
      writeFileSync(OUT as string, gzipSync(made, { level: 9 }));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  300_000,
);
