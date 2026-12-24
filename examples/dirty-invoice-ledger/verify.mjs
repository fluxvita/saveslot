#!/usr/bin/env node
/**
 * Zero-dependency end-to-end verification script for examples/dirty-invoice-ledger
 * against a real, isolated SaveSlot instance over MCP stdio.
 *
 * Usage:
 *   node verify.mjs
 *   node verify.mjs --version 0.5.4
 *   SAVESLOT_VERSION=0.5.4 node verify.mjs
 *   SAVESLOT_PKG=@fluxvita/saveslot@0.5.4 node verify.mjs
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
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA = JSON.parse(fs.readFileSync(path.join(__dirname, "schema.json"), "utf8"));
const FIXTURES = JSON.parse(
  fs.readFileSync(path.join(__dirname, "fixtures", "invoices.json"), "utf8"),
);

// Short /tmp path keeps Unix domain socket paths well below macOS's 104-byte sun_path limit.
const HOME_DIR = `/tmp/ss-inv-${crypto.randomBytes(3).toString("hex")}`;

function parseCliArgs(argv) {
  const opts = { version: undefined, pkg: undefined, bin: undefined, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--version" && argv[i + 1]) {
      opts.version = argv[++i];
    } else if (arg.startsWith("--version=")) {
      opts.version = arg.slice("--version=".length);
    } else if (arg === "--pkg" && argv[i + 1]) {
      opts.pkg = argv[++i];
    } else if (arg.startsWith("--pkg=")) {
      opts.pkg = arg.slice("--pkg=".length);
    } else if (arg === "--bin" && argv[i + 1]) {
      opts.bin = argv[++i];
    } else if (arg.startsWith("--bin=")) {
      opts.bin = arg.slice("--bin=".length);
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function resolveNpxCmd() {
  const sibling = path.join(
    path.dirname(process.execPath),
    process.platform === "win32" ? "npx.cmd" : "npx",
  );
  return fs.existsSync(sibling) ? sibling : "npx";
}

function resolveSaveslotCmd(cliOpts) {
  const bin = cliOpts.bin || process.env.SAVESLOT_BIN;
  if (bin) {
    return { cmd: process.execPath, prefix: [bin], label: `bin:${bin}` };
  }
  const pkg = cliOpts.pkg || process.env.SAVESLOT_PKG;
  if (pkg) {
    return { cmd: resolveNpxCmd(), prefix: ["-y", pkg], label: pkg };
  }
  const version = cliOpts.version || process.env.SAVESLOT_VERSION || DEFAULT_VERSION;
  const spec = `@fluxvita/saveslot@${version}`;
  return { cmd: resolveNpxCmd(), prefix: ["-y", spec], label: spec };
}

function runCli(ss, args, { extraEnv = {}, allowFail = false, withHome = true } = {}) {
  const fullArgs = withHome ? [...ss.prefix, ...args, "--home", HOME_DIR] : [...ss.prefix, ...args];
  const res = spawnSync(ss.cmd, fullArgs, {
    encoding: "utf8",
    env: { ...process.env, ...extraEnv },
  });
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
      env: { ...process.env, SAVESLOT_TOKEN: token },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.proc.stderr.on("data", (chunk) => {
      this.stderr += chunk.toString("utf8");
    });
    const rl = readline.createInterface({ input: this.proc.stdout });
    rl.on("line", (line) => {
      if (!line.trim()) return;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.id !== undefined && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(`RPC error: ${JSON.stringify(msg.error)}`));
        else resolve(msg.result);
      }
    });
  }

  request(method, params) {
    const id = this.nextId++;
    const payload = `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`;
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
      this.proc.stdin.write(payload);
    });
  }

  notify(method, params) {
    this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
  }

  async initialize() {
    await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "dirty-invoice-ledger-verify", version: "1.0.0" },
    });
    this.notify("notifications/initialized", {});
  }

  async callTool(name, args) {
    const res = await this.request("tools/call", { name, arguments: args });
    const text = (res.content || []).map((c) => c.text || "").join("\n");
    if (res.isError) {
      throw new Error(`Tool ${name} returned error:\n${text}`);
    }
    return text;
  }

  async close() {
    this.proc.stdin.end();
    await new Promise((resolve) => {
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

const firstContentLine = (txt) =>
  txt.split("\n").find((l) => l.trim() && !l.startsWith("The text inside")) || txt.split("\n")[0];

async function main() {
  const cliOpts = parseCliArgs(process.argv.slice(2));
  if (cliOpts.help) {
    console.log(
      [
        "Usage: node verify.mjs [--version <ver> | --pkg <spec> | --bin <path>]",
        "",
        "Environment overrides (CLI flags take precedence):",
        "  SAVESLOT_BIN      Path to a local saveslot CLI entry script",
        `  SAVESLOT_PKG      Full npm package spec (e.g. @fluxvita/saveslot@${DEFAULT_VERSION})`,
        `  SAVESLOT_VERSION  Package version (default: ${DEFAULT_VERSION})`,
      ].join("\n"),
    );
    return;
  }

  const ss = resolveSaveslotCmd(cliOpts);
  let started = false;
  let client = null;

  try {
    console.log("=== 0. Boot isolated SaveSlot instance ===");
    const verOut = runCli(ss, ["--version"], { withHome: false }).stdout.trim();
    console.log(`Target: ${ss.label} (reported CLI version: ${verOut})`);
    console.log(`Home: ${HOME_DIR}`);
    runCli(ss, ["init"]);
    runCli(ss, ["start"]);
    started = true;

    const connOut = JSON.parse(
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
    const token = connOut.token || connOut.data?.token;
    assert.ok(token, "Failed to mint local SaveSlot MCP token");

    client = new StdioMcpClient(ss, token);
    await client.initialize();

    console.log("\n=== 1. Create schema (invoices + monthly_by_vendor) ===");
    // Do not assert absence of advisory notices (e.g. grouping by free-text fields in newer releases).
    const created = await client.callTool("slot_create", {
      document: SCHEMA,
      task: "invoice_example_verify",
    });
    console.log(created.trim().split("\n").slice(0, 4).join("\n"));
    assert.match(created, /invoices/i);

    console.log(
      "\n=== 2. Batch 1 dirty ingest (caller-side fallback maps bare '80.50' to USD) ===",
    );
    const ev1 = FIXTURES.batch_1_initial.map((d) => ({
      kind: "tool_result",
      text: `Upstream doc ${d.external_id}: ${d.ocr_excerpt}`,
      stated_at: "2026-12-23T12:00:00+00:00",
    }));
    const recs1 = FIXTURES.batch_1_initial.map((d, idx) => toUpsertRecord(d, idx, "update"));
    const up1 = await client.callTool("record_upsert", {
      table: "invoices.invoices",
      sv: 1,
      task: "invoice_example_verify",
      evidence: ev1,
      records: recs1,
    });
    console.log(up1.trim());
    assert.match(up1, /created\s+5/i, "Expected created 5 on initial ingest");

    console.log("\n=== 3. Repeat sync is 100% idempotent (0 duplicates) ===");
    const up2 = await client.callTool("record_upsert", {
      table: "invoices.invoices",
      sv: 1,
      task: "invoice_example_verify",
      evidence: ev1,
      records: recs1,
    });
    console.log(up2.trim());
    assert.match(up2, /unchanged\s+5/i, "Expected unchanged 5 on repeat sync");

    console.log(
      "\n=== 4. Human correction via record_write (with ver) on doc 9003: same-value resync stays unchanged; new upstream value opens conflict ===",
    );
    const read9003 = await client.callTool("record_read", {
      table: "invoices.invoices",
      task: "invoice_example_verify",
      where: [{ field: "external_id", op: "=", value: "9003" }],
    });
    const m9003 = read9003.match(/(r_[A-Z0-9]+)\s+ver=(v[\d.]+)/);
    assert.ok(m9003, `Could not parse row/ver for doc 9003:\n${read9003}`);
    const [, row9003, ver9003] = m9003;

    // Human corrections must use record_write (with ver) so future upstream syncs cannot silently overwrite them.
    const humanEdit = await client.callTool("record_write", {
      sv: 1,
      task: "invoice_example_verify",
      evidence: [
        {
          kind: "user_message",
          text: "Doc 9003 from Contoso Print is billable client_print, not office.",
        },
      ],
      ops: [
        {
          intent: "correct",
          table: "invoices.invoices",
          row: row9003,
          ver: ver9003,
          set: { category: "client_print" },
          evidence_refs: [0],
        },
      ],
    });
    console.log("Human correction receipt (record_write):", firstContentLine(humanEdit));

    // 4a: Upstream re-sends the SAME 'office' value it last delivered -> unchanged, human edit preserved, NO pending item.
    const doc9003Same = FIXTURES.batch_2_upstream_changes.doc_9003_same_value_resync;
    const sameResync = await client.callTool("record_upsert", {
      table: "invoices.invoices",
      sv: 1,
      task: "invoice_example_verify",
      evidence: [
        {
          kind: "tool_result",
          text: doc9003Same.ocr_excerpt,
          stated_at: "2026-12-23T12:10:00+00:00",
        },
      ],
      records: [toUpsertRecord(doc9003Same, 0, "update")],
    });
    console.log(`Same-value upstream resync on doc 9003:\n${sameResync.trim()}`);
    assert.match(
      sameResync,
      /unchanged\s+1/i,
      "Re-sending unchanged upstream value must return unchanged",
    );
    assert.match(
      sameResync,
      /pending\s+0/i,
      "Re-sending unchanged upstream value must not open a pending item",
    );

    const checkAfterSame = await client.callTool("record_sql", {
      sql: "SELECT external_id, category FROM invoices.invoices WHERE external_id = '9003'",
    });
    assert.match(
      checkAfterSame,
      /client_print/,
      "Human category edit must remain intact after same-value resync",
    );

    // 4b: Upstream sends a NEW value ('general_supplies') on 9003 -> conflict item opened while 'client_print' stays in effect.
    // In the same batch, 9002 demonstrates a source-side OCR correction via record_upsert(intent: "correct").
    const doc9002SourceFix = FIXTURES.batch_2_upstream_changes.doc_9002_source_ocr_fix;
    const doc9003Conflict = FIXTURES.batch_2_upstream_changes.doc_9003_new_value_conflict;
    const up3 = await client.callTool("record_upsert", {
      table: "invoices.invoices",
      sv: 1,
      task: "invoice_example_verify",
      evidence: [
        {
          kind: "tool_result",
          text: `Upstream doc 9002 source correction: ${doc9002SourceFix.ocr_excerpt}`,
          stated_at: "2026-12-23T12:15:00+00:00",
        },
        {
          kind: "tool_result",
          text: `Upstream doc 9003 new category: ${doc9003Conflict.ocr_excerpt}`,
          stated_at: "2026-12-23T12:15:00+00:00",
        },
      ],
      records: [
        toUpsertRecord(doc9002SourceFix, 0, "correct"),
        toUpsertRecord(doc9003Conflict, 1, "update"),
      ],
    });
    console.log(
      `Upstream batch 2 receipt (9002 source correction + 9003 new-value conflict):\n${up3.trim()}`,
    );
    assert.match(up3, /updated\s+1/i);
    assert.match(up3, /pending\s+1/i);

    const plist = await client.callTool("pending_list", {
      slot: "invoices",
      task: "invoice_example_verify",
    });
    console.log(`Pending queue:\n${plist.trim()}`);
    const piMatch = plist.match(/(pi_[A-Z0-9]+)/);
    assert.ok(piMatch, `Expected an open pending conflict item for doc 9003:\n${plist}`);
    const pendingId = piMatch[1];

    const pshow = await client.callTool("pending_show", {
      id: pendingId,
      task: "invoice_example_verify",
    });
    console.log(`Pending detail:\n${pshow.trim()}`);
    const ivMatch = pshow.match(/(iv_[A-Za-z0-9._-]+)/);
    assert.ok(ivMatch, `Could not parse item_ver from pending_show:\n${pshow}`);

    const checkBeforeResolve = await client.callTool("record_sql", {
      sql: "SELECT external_id, category FROM invoices.invoices WHERE external_id = '9003'",
    });
    assert.match(
      checkBeforeResolve,
      /client_print/,
      "Human category edit must remain in effect while conflict is pending",
    );

    const resolved = await client.callTool("pending_resolve", {
      id: pendingId,
      item_ver: ivMatch[1],
      decision: "keep_effective",
      note: "Keep accountant's manual billable categorization",
      task: "invoice_example_verify",
    });
    console.log("Resolved conflict:", firstContentLine(resolved));

    console.log(
      "\n=== 5. Revoke misfiled receipt 9005; future re-sync stays skipped (no resurrection) ===",
    );
    const read9005 = await client.callTool("record_read", {
      table: "invoices.invoices",
      task: "invoice_example_verify",
      where: [{ field: "external_id", op: "=", value: "9005" }],
    });
    const m9005 = read9005.match(/(r_[A-Z0-9]+)\s+ver=(v[\d.]+)/);
    assert.ok(m9005, `Could not parse row/ver for doc 9005:\n${read9005}`);
    await client.callTool("record_write", {
      sv: 1,
      task: "invoice_example_verify",
      evidence: [
        {
          kind: "user_message",
          text: "Doc 9005 is personal coffee, revoke it from business invoices.",
        },
      ],
      ops: [
        {
          intent: "revoke",
          table: "invoices.invoices",
          row: m9005[1],
          ver: m9005[2],
          evidence_refs: [0],
        },
      ],
    });
    const doc9005 = FIXTURES.batch_1_initial.find((d) => d.external_id === "9005");
    assert.ok(doc9005, "Fixture doc 9005 missing");
    const upRevoked = await client.callTool("record_upsert", {
      table: "invoices.invoices",
      sv: 1,
      task: "invoice_example_verify",
      evidence: [
        {
          kind: "tool_result",
          text: "Re-sync still lists doc 9005 upstream",
          stated_at: "2026-12-23T12:20:00+00:00",
        },
      ],
      records: [toUpsertRecord(doc9005, 0, "update")],
    });
    console.log(`Re-sync revoked doc 9005:\n${upRevoked.trim()}`);
    assert.match(upRevoked, /skipped\s+1/i, "Revoked record must be skipped, not resurrected");

    console.log("\n=== 6. Mistaken write + clean record_undo + history_show audit ===");
    const read9001 = await client.callTool("record_read", {
      table: "invoices.invoices",
      task: "invoice_example_verify",
      where: [{ field: "external_id", op: "=", value: "9001" }],
    });
    const m9001 = read9001.match(/(r_[A-Z0-9]+)\s+ver=(v[\d.]+)/);
    assert.ok(m9001);
    const badWrite = await client.callTool("record_write", {
      sv: 1,
      task: "invoice_example_verify",
      evidence: [{ kind: "agent_note", text: "Mistakenly retagged 9001 as travel" }],
      ops: [
        {
          intent: "update",
          table: "invoices.invoices",
          row: m9001[1],
          ver: m9001[2],
          set: { category: "travel" },
          evidence_refs: [0],
        },
      ],
    });
    const seqMatch = badWrite.match(/#(\d+)/);
    assert.ok(seqMatch, `Could not extract write #seq from receipt:\n${badWrite}`);
    const undone = await client.callTool("record_undo", {
      table: "invoices.invoices",
      row: m9001[1],
      undo: Number(seqMatch[1]),
      task: "invoice_example_verify",
    });
    console.log("Undo receipt:", firstContentLine(undone));

    const afterUndo = await client.callTool("record_sql", {
      sql: "SELECT external_id, category FROM invoices.invoices WHERE external_id = '9001'",
    });
    assert.match(
      afterUndo,
      /hosting/,
      "Doc 9001 category must revert to hosting after record_undo",
    );

    const read9002 = await client.callTool("record_read", {
      table: "invoices.invoices",
      task: "invoice_example_verify",
      where: [{ field: "external_id", op: "=", value: "9002" }],
    });
    const m9002 = read9002.match(/(r_[A-Z0-9]+)/);
    assert.ok(m9002, `Could not parse row ID for doc 9002:\n${read9002}`);
    const hist9002 = await client.callTool("history_show", {
      table: "invoices.invoices",
      row: m9002[1],
      expand_sources: true,
      task: "invoice_example_verify",
    });
    console.log(`History for doc 9002 (80.5 -> 85.25 source-side correction):\n${hist9002.trim()}`);
    assert.match(hist9002, /80\.50?/);
    assert.match(hist9002, /85\.25/);

    console.log("\n=== 7. Derived monthly totals + clean SQL export exit ===");
    const derived = await client.callTool("record_read", {
      table: "invoices.monthly_by_vendor",
      order: [{ field: "month", dir: "asc" }],
      task: "invoice_example_verify",
    });
    console.log(`Derived invoices.monthly_by_vendor:\n${derived.trim()}`);

    const sqlTotals = await client.callTool("record_sql", {
      sql: "SELECT date_trunc('month', invoice_date::timestamp)::date AS month, currency, count(*) AS n, sum(amount) AS total FROM invoices.invoices GROUP BY date_trunc('month', invoice_date::timestamp)::date, currency ORDER BY month, currency",
    });
    console.log(`SQL totals by month & currency:\n${sqlTotals.trim()}`);
    assert.match(sqlTotals, /205\.25/, "Expected 2026-10 USD total = 120.00 + 85.25 = 205.25");
    assert.match(sqlTotals, /"45(\.00)?"/, "Expected 2026-10 EUR total = 45");
    assert.match(sqlTotals, /"120(\.00)?"/, "Expected 2026-11 USD total = 120");
    assert.doesNotMatch(sqlTotals, /14\.20?/, "Revoked doc 9005 must not appear in totals");

    const fullExport = await client.callTool("record_sql", {
      sql: "SELECT origin, external_id, invoice_date, vendor, amount, currency, category, tax_amount FROM invoices.invoices ORDER BY external_id",
    });
    console.log(`Clean SQL export (4 active rows):\n${fullExport.trim()}`);

    console.log("\nALL 7 ASSERTIONS PASSED (0 errors).");
  } finally {
    if (client) await client.close().catch(() => {});
    if (started) runCli(ss, ["stop"], { allowFail: true });
    fs.rmSync(HOME_DIR, { recursive: true, force: true });
  }
}

try {
  await main();
} catch (err) {
  console.error(err);
  process.exitCode = 1;
}
