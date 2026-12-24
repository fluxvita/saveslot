#!/usr/bin/env node
/**
 * Zero-dependency E2E verification for examples/dirty-invoice-ledger against an
 * isolated local SaveSlot stdio MCP server (no second MCP server is started).
 *
 * Overrides:
 *   SAVESLOT_VERSION=0.5.4 node verify.mjs
 *   SAVESLOT_BIN=/path/to/saveslot/dist/bin.js node verify.mjs
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const DEFAULT_VERSION = "0.5.4";
const TASK = "invoice_example_verify";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA = JSON.parse(fs.readFileSync(path.join(__dirname, "schema.json"), "utf8"));
const FIXTURES = JSON.parse(
  fs.readFileSync(path.join(__dirname, "fixtures", "invoices.json"), "utf8"),
);

// Short /tmp path keeps Unix domain socket paths well below macOS's 104-byte sun_path limit.
const HOME_DIR = `/tmp/ss-inv-${crypto.randomBytes(3).toString("hex")}`;

// Strip any preset SAVESLOT_TOKEN so `connect` does not fail against a user's existing token.
const BASE_ENV = { ...process.env };
delete BASE_ENV.SAVESLOT_TOKEN;

function resolveSaveslot() {
  if (process.env.SAVESLOT_BIN) {
    return {
      cmd: process.execPath,
      prefix: [process.env.SAVESLOT_BIN],
      label: `bin:${process.env.SAVESLOT_BIN}`,
    };
  }
  const spec = `@fluxvita/saveslot@${process.env.SAVESLOT_VERSION || DEFAULT_VERSION}`;
  const sibling = path.join(
    path.dirname(process.execPath),
    process.platform === "win32" ? "npx.cmd" : "npx",
  );
  return { cmd: fs.existsSync(sibling) ? sibling : "npx", prefix: ["-y", spec], label: spec };
}

function runCli(ss, args, { allowFail = false, withHome = true } = {}) {
  const fullArgs = withHome ? [...ss.prefix, ...args, "--home", HOME_DIR] : [...ss.prefix, ...args];
  const res = spawnSync(ss.cmd, fullArgs, { encoding: "utf8", env: BASE_ENV });
  if (!allowFail && res.status !== 0) {
    throw new Error(
      `CLI failed (${res.status}): ${ss.cmd} ${fullArgs.join(" ")}\nSTDOUT: ${res.stdout}\nSTDERR: ${res.stderr}`,
    );
  }
  return res;
}

class StdioMcpClient {
  constructor(ss, token) {
    this.nextId = 1;
    this.pending = new Map();
    this.stderr = "";
    this.proc = spawn(ss.cmd, [...ss.prefix, "mcp", "--home", HOME_DIR], {
      env: { ...BASE_ENV, SAVESLOT_TOKEN: token },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.proc.stderr.on("data", (chunk) => {
      this.stderr += chunk.toString("utf8");
    });
    readline.createInterface({ input: this.proc.stdout }).on("line", (line) => {
      if (!line.trim()) return;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      const entry = msg.id !== undefined ? this.pending.get(msg.id) : null;
      if (!entry) return;
      this.pending.delete(msg.id);
      if (msg.error) entry.reject(new Error(`RPC error: ${JSON.stringify(msg.error)}`));
      else entry.resolve(msg.result);
    });
  }

  request(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP timeout waiting for ${method}\nSTDERR:\n${this.stderr}`));
      }, 30_000);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  async initialize() {
    await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "dirty-invoice-ledger-verify", version: "1.0.0" },
    });
    this.proc.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} })}\n`,
    );
  }

  async callTool(name, args) {
    const res = await this.request("tools/call", { name, arguments: args });
    const text = (res.content || []).map((c) => c.text || "").join("\n");
    if (res.isError) throw new Error(`Tool ${name} returned error:\n${text}`);
    return text;
  }

  terminate() {
    this.proc.stdin.end();
    if (this.proc.exitCode === null) this.proc.kill("SIGTERM");
  }

  async close() {
    this.proc.stdin.end();
    await new Promise((resolve) => {
      if (this.proc.exitCode !== null) return resolve();
      this.proc.once("exit", resolve);
      setTimeout(() => {
        this.proc.kill("SIGTERM");
        resolve();
      }, 2000);
    });
  }
}

// Caller-side currency normalization convention (SaveSlot has no built-in default_currency).
function parseMonetary(raw, fallbackCurrency) {
  if (!raw) return null;
  const m = String(raw)
    .trim()
    .match(/^([A-Z]{3})?\s*(\d+(?:\.\d{1,2})?)$/);
  if (!m) throw new Error(`Cannot parse monetary value: ${raw}`);
  return { currency: m[1] || fallbackCurrency, amount: Number(m[2]).toFixed(2) };
}

function toUpsertRecord(doc, evidenceIdx, intent = "update") {
  const amt = parseMonetary(doc.raw_amount, FIXTURES.caller_default_currency);
  const tax = parseMonetary(doc.raw_tax_amount, amt.currency);
  const set = {
    invoice_date: doc.invoice_date,
    vendor: doc.vendor,
    amount: amt.amount,
    currency: amt.currency,
  };
  if (doc.category) set.category = doc.category;
  if (tax) set.tax_amount = tax.amount;
  if (doc.document_url) set.document_url = doc.document_url;
  return {
    key: { origin: FIXTURES.origin, external_id: doc.external_id },
    set,
    intent,
    evidence_refs: [evidenceIdx],
  };
}

const firstLine = (txt) =>
  txt.split("\n").find((l) => l.trim() && !l.startsWith("The text inside")) || txt.split("\n")[0];

const ss = resolveSaveslot();
let client = null;
let cleanedUp = false;

function cleanupSync() {
  if (cleanedUp) return;
  cleanedUp = true;
  if (client) client.terminate();
  if (fs.existsSync(HOME_DIR)) {
    runCli(ss, ["stop"], { allowFail: true });
    fs.rmSync(HOME_DIR, { recursive: true, force: true });
  }
}

for (const [sig, code] of [
  ["SIGINT", 130],
  ["SIGTERM", 143],
]) {
  process.on(sig, () => {
    cleanupSync();
    process.exit(code);
  });
}

async function main() {
  const readByExtId = async (externalId) => {
    const text = await client.callTool("record_read", {
      table: "invoices.invoices",
      task: TASK,
      where: [{ field: "external_id", op: "=", value: externalId }],
    });
    const m = text.match(/(r_[A-Z0-9]+)\s+ver=(v[\d.]+)/);
    assert.ok(m, `Could not parse row/ver for doc ${externalId}:\n${text}`);
    return { row: m[1], ver: m[2], text };
  };

  const writeOne = (op, evidence) =>
    client.callTool("record_write", {
      sv: 1,
      task: TASK,
      evidence: [evidence],
      ops: [{ table: "invoices.invoices", ...op, evidence_refs: [0] }],
    });

  const upsert = (records, evidence) =>
    client.callTool("record_upsert", {
      table: "invoices.invoices",
      sv: 1,
      task: TASK,
      evidence,
      records,
    });

  try {
    console.log("=== 0. Boot isolated SaveSlot instance ===");
    const verOut = runCli(ss, ["--version"], { withHome: false }).stdout.trim();
    console.log(`Target: ${ss.label} (reported CLI version: ${verOut})`);
    console.log(`Home: ${HOME_DIR}`);
    runCli(ss, ["init"]);
    runCli(ss, ["start"]);

    const { token } = JSON.parse(
      runCli(ss, [
        "connect",
        "generic",
        "--name",
        "invoice-verify",
        "--scope",
        "read,write,schema",
        "--json",
      ]).stdout,
    );
    assert.ok(token, "Failed to mint local SaveSlot MCP token");

    client = new StdioMcpClient(ss, token);
    await client.initialize();

    console.log("\n=== 1. Create schema (invoices + monthly_by_vendor) ===");
    const created = await client.callTool("slot_create", { document: SCHEMA, task: TASK });
    console.log(created.trim().split("\n").slice(0, 4).join("\n"));
    assert.match(created, /invoices/i);

    console.log("\n=== 2. Batch 1 ingest (caller-side fallback maps bare '80.50' to USD) ===");
    const ev1 = FIXTURES.batch_1_initial.map((d) => ({
      kind: "tool_result",
      text: `Upstream doc ${d.external_id}: ${d.ocr_excerpt}`,
      stated_at: "2026-12-23T12:00:00+00:00",
    }));
    const recs1 = FIXTURES.batch_1_initial.map((d, idx) => toUpsertRecord(d, idx, "update"));
    const up1 = await upsert(recs1, ev1);
    console.log(up1.trim());
    assert.match(up1, /created\s+5/i, "Expected created 5 on initial ingest");

    console.log("\n=== 3. Repeat sync is idempotent (0 duplicates) ===");
    const up2 = await upsert(recs1, ev1);
    console.log(up2.trim());
    assert.match(up2, /unchanged\s+5/i, "Expected unchanged 5 on repeat sync");

    console.log(
      "\n=== 4. Human edit via record_write: same-value resync vs new-value conflict ===",
    );
    const doc9003 = await readByExtId("9003");
    const humanEdit = await writeOne(
      { intent: "correct", row: doc9003.row, ver: doc9003.ver, set: { category: "client_print" } },
      { kind: "user_message", text: "Doc 9003 from Contoso Print is client_print, not office." },
    );
    console.log("Human correction receipt:", firstLine(humanEdit));

    // 4a: Upstream re-sends the SAME 'office' value -> unchanged, human edit preserved, no pending item.
    const doc9003Same = FIXTURES.batch_2_upstream_changes.doc_9003_same_value_resync;
    const sameResync = await upsert(
      [toUpsertRecord(doc9003Same, 0, "update")],
      [
        {
          kind: "tool_result",
          text: doc9003Same.ocr_excerpt,
          stated_at: "2026-12-23T12:10:00+00:00",
        },
      ],
    );
    console.log(`Same-value resync on doc 9003:\n${sameResync.trim()}`);
    assert.match(sameResync, /unchanged\s+1/i);
    assert.match(sameResync, /pending\s+0/i);
    const afterSame = await client.callTool("record_sql", {
      sql: "SELECT external_id, category FROM invoices.invoices WHERE external_id = '9003'",
    });
    assert.match(afterSame, /client_print/);

    // 4b: Upstream sends NEW value ('general_supplies') on 9003 + source-side OCR fix on 9002.
    const doc9002Fix = FIXTURES.batch_2_upstream_changes.doc_9002_source_ocr_fix;
    const doc9003Conflict = FIXTURES.batch_2_upstream_changes.doc_9003_new_value_conflict;
    const up3 = await upsert(
      [toUpsertRecord(doc9002Fix, 0, "correct"), toUpsertRecord(doc9003Conflict, 1, "update")],
      [
        {
          kind: "tool_result",
          text: `Upstream doc 9002 source correction: ${doc9002Fix.ocr_excerpt}`,
          stated_at: "2026-12-23T12:15:00+00:00",
        },
        {
          kind: "tool_result",
          text: `Upstream doc 9003 new category: ${doc9003Conflict.ocr_excerpt}`,
          stated_at: "2026-12-23T12:15:00+00:00",
        },
      ],
    );
    console.log(`Batch 2 receipt:\n${up3.trim()}`);
    assert.match(up3, /updated\s+1/i);
    assert.match(up3, /pending\s+1/i);

    const plist = await client.callTool("pending_list", { slot: "invoices", task: TASK });
    const piMatch = plist.match(/(pi_[A-Z0-9]+)/);
    assert.ok(piMatch, `Expected an open pending conflict item for doc 9003:\n${plist}`);
    const pshow = await client.callTool("pending_show", { id: piMatch[1], task: TASK });
    console.log(`Pending detail:\n${pshow.trim()}`);
    const ivMatch = pshow.match(/(iv_[A-Za-z0-9._-]+)/);
    assert.ok(ivMatch, `Could not parse item_ver:\n${pshow}`);

    const beforeResolve = await client.callTool("record_sql", {
      sql: "SELECT external_id, category FROM invoices.invoices WHERE external_id = '9003'",
    });
    assert.match(beforeResolve, /client_print/);

    const resolved = await client.callTool("pending_resolve", {
      id: piMatch[1],
      item_ver: ivMatch[1],
      decision: "keep_effective",
      note: "Keep manual billable categorization",
      task: TASK,
    });
    console.log("Resolved conflict:", firstLine(resolved));

    console.log("\n=== 5. Revoke misfiled receipt 9005; re-sync stays skipped ===");
    const doc9005Row = await readByExtId("9005");
    await writeOne(
      { intent: "revoke", row: doc9005Row.row, ver: doc9005Row.ver },
      { kind: "user_message", text: "Doc 9005 is personal coffee, revoke from business ledger." },
    );
    const doc9005 = FIXTURES.batch_1_initial.find((d) => d.external_id === "9005");
    const upRevoked = await upsert(
      [toUpsertRecord(doc9005, 0, "update")],
      [
        {
          kind: "tool_result",
          text: "Re-sync still lists doc 9005 upstream",
          stated_at: "2026-12-23T12:20:00+00:00",
        },
      ],
    );
    console.log(`Re-sync revoked doc 9005:\n${upRevoked.trim()}`);
    assert.match(upRevoked, /skipped\s+1/i);

    console.log("\n=== 6. Mistaken write + record_undo + history_show audit ===");
    const doc9001 = await readByExtId("9001");
    const badWrite = await writeOne(
      { intent: "update", row: doc9001.row, ver: doc9001.ver, set: { category: "travel" } },
      { kind: "agent_note", text: "Mistakenly retagged 9001 as travel" },
    );
    const seqMatch = badWrite.match(/#(\d+)/);
    assert.ok(seqMatch, `Could not extract write #seq:\n${badWrite}`);
    const undone = await client.callTool("record_undo", {
      table: "invoices.invoices",
      row: doc9001.row,
      undo: Number(seqMatch[1]),
      task: TASK,
    });
    console.log("Undo receipt:", firstLine(undone));
    const afterUndo = await client.callTool("record_sql", {
      sql: "SELECT external_id, category FROM invoices.invoices WHERE external_id = '9001'",
    });
    assert.match(afterUndo, /hosting/);

    const doc9002 = await readByExtId("9002");
    const hist9002 = await client.callTool("history_show", {
      table: "invoices.invoices",
      row: doc9002.row,
      expand_sources: true,
      task: TASK,
    });
    console.log(`History for doc 9002 (80.5 -> 85.25):\n${hist9002.trim()}`);
    assert.match(hist9002, /80\.50?/);
    assert.match(hist9002, /85\.25/);

    console.log("\n=== 7. Derived monthly_by_vendor + SQL totals + clean 4-row export ===");
    const derived = await client.callTool("record_read", {
      table: "invoices.monthly_by_vendor",
      order: [{ field: "month", dir: "asc" }],
      task: TASK,
    });
    console.log(`Derived invoices.monthly_by_vendor:\n${derived.trim()}`);
    assert.match(derived, /3 of 3 rows/);
    assert.match(
      derived,
      /"2026-10-01"\s*\|\s*"EUR"\s*\|\s*"Contoso Print"\s*\|\s*"1"\s*\|\s*"45(\.00)?"/,
    );
    assert.match(
      derived,
      /"2026-10-01"\s*\|\s*"USD"\s*\|\s*"Northwind Cloud"\s*\|\s*"2"\s*\|\s*"205\.25"/,
    );
    assert.match(
      derived,
      /"2026-11-01"\s*\|\s*"USD"\s*\|\s*"Northwind Cloud"\s*\|\s*"1"\s*\|\s*"120(\.00)?"/,
    );
    assert.doesNotMatch(derived, /Corner Coffee|14\.20?/);

    const sqlTotals = await client.callTool("record_sql", {
      sql: "SELECT date_trunc('month', invoice_date::timestamp)::date AS month, currency, count(*) AS n, sum(amount) AS total FROM invoices.invoices GROUP BY date_trunc('month', invoice_date::timestamp)::date, currency ORDER BY month, currency",
    });
    console.log(`SQL totals by month & currency:\n${sqlTotals.trim()}`);
    assert.match(sqlTotals, /"2026-10-01"\s*\|\s*"EUR"\s*\|\s*"1"\s*\|\s*"45(\.00)?"/);
    assert.match(sqlTotals, /"2026-10-01"\s*\|\s*"USD"\s*\|\s*"2"\s*\|\s*"205\.25"/);
    assert.match(sqlTotals, /"2026-11-01"\s*\|\s*"USD"\s*\|\s*"1"\s*\|\s*"120(\.00)?"/);
    assert.doesNotMatch(sqlTotals, /14\.20?/);

    const fullExport = await client.callTool("record_sql", {
      sql: "SELECT origin, external_id, invoice_date, vendor, amount, currency, category, tax_amount FROM invoices.invoices ORDER BY external_id",
    });
    console.log(`Clean SQL export (4 active rows):\n${fullExport.trim()}`);
    assert.match(fullExport, /4 rows/);
    assert.match(
      fullExport,
      /"paperless"\s*\|\s*"9001"\s*\|\s*"2026-10-05"\s*\|\s*"Northwind Cloud"\s*\|\s*"120(\.00)?"\s*\|\s*"USD"\s*\|\s*"hosting"\s*\|\s*"9\.60?"/,
    );
    assert.match(
      fullExport,
      /"paperless"\s*\|\s*"9002"\s*\|\s*"2026-10-18"\s*\|\s*"Northwind Cloud"\s*\|\s*"85\.25"\s*\|\s*"USD"\s*\|\s*"hosting"\s*\|\s*"6\.82"/,
    );
    assert.match(
      fullExport,
      /"paperless"\s*\|\s*"9003"\s*\|\s*"2026-10-24"\s*\|\s*"Contoso Print"\s*\|\s*"45(\.00)?"\s*\|\s*"EUR"\s*\|\s*"client_print"\s*\|\s*"8\.55"/,
    );
    assert.match(
      fullExport,
      /"paperless"\s*\|\s*"9004"\s*\|\s*"2026-11-03"\s*\|\s*"Northwind Cloud"\s*\|\s*"120(\.00)?"\s*\|\s*"USD"\s*\|\s*"hosting"\s*\|\s*"9\.60?"/,
    );
    assert.doesNotMatch(fullExport, /"9005"|Corner Coffee/);

    console.log("\nALL 7 ASSERTIONS PASSED (0 errors).");
  } finally {
    if (client) await client.close().catch(() => {});
    cleanupSync();
  }
}

try {
  await main();
} catch (err) {
  console.error(err);
  process.exitCode = 1;
}
