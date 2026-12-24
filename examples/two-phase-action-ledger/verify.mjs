#!/usr/bin/env node
/**
 * Zero-dependency end-to-end verification script for examples/two-phase-action-ledger
 * against a real, isolated SaveSlot instance with TWO separate MCP worker connections
 * (Worker A and Worker B).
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
const SCENARIO = JSON.parse(
  fs.readFileSync(path.join(__dirname, "fixtures", "scenario.json"), "utf8"),
);

// Short /tmp path keeps Unix domain socket paths well below macOS's 104-byte sun_path limit.
const HOME_DIR = `/tmp/ss-act-${crypto.randomBytes(3).toString("hex")}`;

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
  constructor(ss, name, token) {
    this.name = name;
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
        if (msg.error) reject(new Error(`[${this.name}] RPC error: ${JSON.stringify(msg.error)}`));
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
        reject(new Error(`[${this.name}] MCP timeout on ${method}\nSTDERR:\n${this.stderr}`));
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
      clientInfo: { name: this.name, version: "1.0.0" },
    });
    this.notify("notifications/initialized", {});
  }

  async callToolRaw(name, args) {
    const res = await this.request("tools/call", { name, arguments: args });
    const text = (res.content || []).map((c) => c.text || "").join("\n");
    return { isError: Boolean(res.isError), text };
  }

  async callTool(name, args) {
    const { isError, text } = await this.callToolRaw(name, args);
    if (isError) {
      throw new Error(`[${this.name}] Tool ${name} failed:\n${text}`);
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
  let workerA = null;
  let workerB = null;

  try {
    console.log(
      "=== 0. Boot isolated SaveSlot instance with TWO separate MCP worker connections ===",
    );
    const verOut = runCli(ss, ["--version"], { withHome: false }).stdout.trim();
    console.log(`Target: ${ss.label} (reported CLI version: ${verOut})`);
    console.log(`Home: ${HOME_DIR}`);
    runCli(ss, ["init"]);
    runCli(ss, ["start"]);
    started = true;

    const connA = JSON.parse(
      runCli(ss, [
        "connect",
        "generic",
        "--name",
        "worker-a",
        "--scope",
        "read,write,schema",
        "--json",
      ]).stdout,
    );
    const connB = JSON.parse(
      runCli(ss, ["connect", "generic", "--name", "worker-b", "--scope", "read,write", "--json"])
        .stdout,
    );
    const tokenA = connA.token || connA.data?.token;
    const tokenB = connB.token || connB.data?.token;
    assert.ok(tokenA && tokenB, "Failed to mint Worker A and Worker B tokens");

    workerA = new StdioMcpClient(ss, "worker-a", tokenA);
    workerB = new StdioMcpClient(ss, "worker-b", tokenB);
    await Promise.all([workerA.initialize(), workerB.initialize()]);

    console.log(
      "\n=== 1. Create action_ledger schema (action_intents + spend_decisions + intent_summary) ===",
    );
    // Do not assert absence of advisory notices (e.g. free-text grouping notices in newer releases).
    const created = await workerA.callTool("slot_create", {
      document: SCHEMA,
      task: "action_ledger_setup",
    });
    console.log(created.trim().split("\n").slice(0, 4).join("\n"));
    assert.match(created, /action_ledger/i);

    const act = SCENARIO.primary_action;
    const failAct = SCENARIO.secondary_confirmed_failure;

    console.log(
      "\n=== 2. Phase 1: Worker A persists intent BEFORE external dispatch (+ records a separate confirmed failure for contrast) ===",
    );
    const dispatchReceipt = await workerA.callTool("record_write", {
      sv: 1,
      task: "worker_a_dispatch",
      evidence: [
        {
          kind: "agent_note",
          text: `Persisting ${act.action_id} as dispatched before calling ${act.provider} ${act.operation}`,
          stated_at: "2026-12-23T14:00:00+00:00",
        },
        {
          kind: "tool_result",
          text: `${failAct.action_id}: ${failAct.error}`,
          stated_at: "2026-12-23T14:00:05+00:00",
        },
      ],
      ops: [
        {
          intent: "update",
          table: "action_ledger.action_intents",
          entity_key: { action_id: act.action_id },
          valid_from: SCENARIO.valid_from,
          set: {
            provider: act.provider,
            operation: act.operation,
            amount: act.amount,
            currency: act.currency,
            status: "dispatched",
          },
          evidence_refs: [0],
        },
        {
          intent: "update",
          table: "action_ledger.action_intents",
          entity_key: { action_id: failAct.action_id },
          valid_from: SCENARIO.valid_from,
          set: {
            provider: failAct.provider,
            operation: failAct.operation,
            amount: failAct.amount,
            currency: failAct.currency,
            status: "failed",
            last_error: failAct.error,
          },
          evidence_refs: [1],
        },
      ],
    });
    console.log(`Dispatch receipt:\n${dispatchReceipt.trim().split("\n").slice(0, 3).join("\n")}`);

    // Both Worker A and Worker B read the dispatched row (capturing ver_dispatched)
    const readA = await workerA.callTool("record_read", {
      table: "action_ledger.action_intents",
      task: "worker_a_dispatch",
      where: [{ field: "action_id", op: "=", value: act.action_id }],
    });
    await workerB.callTool("record_read", {
      table: "action_ledger.action_intents",
      task: "worker_b_retry",
      where: [{ field: "action_id", op: "=", value: act.action_id }],
    });
    const verMatch = readA.match(/ver=(v[\d.]+)/);
    assert.ok(verMatch, `Could not parse ver from read:\n${readA}`);
    const verDispatched = verMatch[1];
    console.log(`Captured ver_dispatched=${verDispatched} on both Worker A and Worker B`);

    console.log(
      "\n=== 3. Network timeout after send -> Worker A records unknown_timeout (NEVER failed) ===",
    );
    const timeoutReceipt = await workerA.callTool("record_write", {
      sv: 1,
      task: "worker_a_dispatch",
      evidence: [
        {
          kind: "tool_result",
          text: SCENARIO.timeout_event.error,
          stated_at: SCENARIO.timeout_event.stated_at,
        },
      ],
      ops: [
        {
          intent: "update",
          table: "action_ledger.action_intents",
          entity_key: { action_id: act.action_id },
          ver: verDispatched,
          valid_from: SCENARIO.valid_from,
          set: {
            status: "unknown_timeout",
            last_error: SCENARIO.timeout_event.error,
          },
          evidence_refs: [0],
        },
      ],
    });
    console.log(`Timeout receipt:\n${timeoutReceipt.trim()}`);
    const verUnknownMatch = timeoutReceipt.match(/ver=(v[\d.]+)/);
    assert.ok(verUnknownMatch, `Could not parse ver_unknown from receipt:\n${timeoutReceipt}`);
    const verUnknown = verUnknownMatch[1];

    console.log(
      "\n=== 4. Concurrent Worker B submits stale ver_dispatched -> recorded as candidate (not in effect), one conflict per field, effective unknown_timeout unchanged ===",
    );
    const staleAttempt = await workerB.callToolRaw("record_write", {
      sv: 1,
      task: "worker_b_retry",
      evidence: [
        {
          kind: "agent_note",
          text: "Worker B saw stale dispatched state and assumed failure to trigger retry",
        },
      ],
      ops: [
        {
          intent: "update",
          table: "action_ledger.action_intents",
          entity_key: { action_id: act.action_id },
          ver: verDispatched,
          valid_from: SCENARIO.valid_from,
          set: {
            status: "failed",
            last_error: "Worker B assumed timeout meant failure",
          },
          evidence_refs: [0],
        },
      ],
    });
    console.log(
      `Worker B stale write outcome (isError=${staleAttempt.isError}):\n${staleAttempt.text.trim()}`,
    );
    assert.match(
      staleAttempt.text,
      /not in effect/i,
      "Stale write must be recorded as candidate (not in effect)",
    );

    // Effective status MUST remain unknown_timeout, NEVER failed.
    const verifyStatusAfterStale = await workerA.callTool("record_sql", {
      sql: `SELECT action_id, status, amount, currency FROM action_ledger.action_intents WHERE action_id = '${act.action_id}'`,
    });
    console.log(`Effective state after Worker B stale attempt:\n${verifyStatusAfterStale.trim()}`);
    assert.match(
      verifyStatusAfterStale,
      /unknown_timeout/,
      "Stale Worker B write must leave effective unknown_timeout unchanged!",
    );

    // Resolve both field-level conflict items (status + last_error) with keep_effective
    const openPending = await workerA.callTool("pending_list", {
      slot: "action_ledger",
      task: "worker_a_reconcile",
    });
    console.log(`Open pending items after stale attempt:\n${openPending.trim()}`);
    const pendingIds = [...new Set([...openPending.matchAll(/(pi_[A-Z0-9]+)/g)].map((m) => m[1]))];
    assert.equal(
      pendingIds.length,
      2,
      `Expected 2 field-level conflict items (status + last_error), got ${pendingIds.length}:\n${openPending}`,
    );
    for (const pid of pendingIds) {
      const pshow = await workerA.callTool("pending_show", {
        id: pid,
        task: "worker_a_reconcile",
      });
      const ivMatch = pshow.match(/(iv_[A-Za-z0-9._-]+)/);
      assert.ok(ivMatch, `Could not parse item_ver for ${pid}:\n${pshow}`);
      const decision = /keep_effective/.test(pshow) ? "keep_effective" : "reject";
      const pres = await workerA.callTool("pending_resolve", {
        id: pid,
        item_ver: ivMatch[1],
        decision,
        note: "Keep unknown_timeout until provider receipt check completes",
        task: "worker_a_reconcile",
      });
      console.log(`Resolved stale conflict ${pid}:`, pres.trim().split("\n")[0]);
    }
    const afterResolvePending = await workerA.callTool("pending_list", {
      slot: "action_ledger",
      task: "worker_a_reconcile",
    });
    assert.doesNotMatch(
      afterResolvePending,
      /pi_[A-Z0-9]+/,
      `Expected 0 open pending items after resolving stale conflicts:\n${afterResolvePending}`,
    );

    console.log(
      "\n=== 5. Spend-gate summary distinguishes unknown_timeout ($120) vs confirmed failed ($45) + logs downstream decision with explicit valid_at premise ===",
    );
    const summaryBefore = await workerA.callTool("record_read", {
      table: "action_ledger.intent_summary",
      task: "worker_a_reconcile",
    });
    console.log(
      `Derived action_ledger.intent_summary before reconciliation:\n${summaryBefore.trim()}`,
    );
    assert.match(summaryBefore, /unknown_timeout/);
    assert.match(summaryBefore, /120(\.00)?/);
    assert.match(summaryBefore, /failed/);
    assert.match(summaryBefore, /45(\.00)?/);

    const readBeforeDec = await workerA.callTool("record_read", {
      table: "action_ledger.action_intents",
      task: "worker_a_reconcile",
      where: [{ field: "action_id", op: "=", value: act.action_id }],
    });
    const latestVerMatch = readBeforeDec.match(/ver=(v[\d.]+)/);
    const verForPremise = latestVerMatch ? latestVerMatch[1] : verUnknown;

    // Explicit valid_at matches action_intents.valid_from so premise change triggers regardless of wall-clock run date.
    const decReceipt = await workerA.callTool("record_write", {
      sv: 1,
      task: "worker_a_reconcile",
      evidence: [
        {
          kind: "agent_note",
          text: "Holding follow-on payout until pay_inv_9001_2026_10 unknown_timeout is reconciled with Stripe",
        },
      ],
      ops: [
        {
          intent: "insert",
          table: "action_ledger.spend_decisions",
          set: {
            decision_date: SCENARIO.decision_date,
            decision_id: "dec_hold_9001",
            action_id: act.action_id,
            decision: "hold_for_reconciliation",
            note: "Paused retry because 120.00 USD exposure is in unknown_timeout",
          },
          evidence_refs: [0],
        },
      ],
      premises: [
        {
          op: 0,
          table: "action_ledger.action_intents",
          entity_key: { action_id: act.action_id },
          fields: ["status", "amount"],
          ver: verForPremise,
          valid_at: SCENARIO.premise_valid_at,
        },
      ],
    });
    console.log(`Spend decision with premises:\n${decReceipt.trim()}`);

    console.log(
      "\n=== 6. Provider receipt confirms payout succeeded -> reconcile unknown_timeout -> confirmed, verify premise changed & full audit ===",
    );
    const recon = SCENARIO.provider_receipt_reconciliation;
    const confirmReceipt = await workerA.callTool("record_write", {
      sv: 1,
      task: "worker_a_reconcile",
      evidence: [{ kind: "tool_result", text: recon.detail, stated_at: recon.stated_at }],
      ops: [
        {
          intent: "update",
          table: "action_ledger.action_intents",
          entity_key: { action_id: act.action_id },
          ver: verForPremise,
          valid_from: SCENARIO.valid_from,
          set: {
            status: "confirmed",
            provider_ref: recon.provider_ref,
            last_error: null,
          },
          evidence_refs: [0],
        },
      ],
    });
    console.log(`Reconciliation receipt:\n${confirmReceipt.trim()}`);

    const decisionsAfter = await workerA.callTool("record_read", {
      table: "action_ledger.spend_decisions",
      task: "worker_a_reconcile",
    });
    console.log(
      `Downstream spend_decisions after reconciliation (premise changed):\n${decisionsAfter.trim()}`,
    );
    assert.match(
      decisionsAfter,
      /premise changed/i,
      "Expected SaveSlot to flag premise changed on spend_decisions after reconciliation",
    );

    const summaryAfter = await workerA.callTool("record_read", {
      table: "action_ledger.intent_summary",
      task: "worker_a_reconcile",
    });
    console.log(
      `Derived action_ledger.intent_summary after reconciliation:\n${summaryAfter.trim()}`,
    );
    assert.match(summaryAfter, /confirmed/);
    assert.match(summaryAfter, /120(\.00)?/);
    assert.doesNotMatch(
      summaryAfter,
      /unknown_timeout/,
      "No exposure should remain in unknown_timeout after reconciliation",
    );

    const hist = await workerA.callTool("history_show", {
      table: "action_ledger.action_intents",
      entity_key: { action_id: act.action_id },
      expand_sources: true,
      task: "worker_a_reconcile",
    });
    console.log(`Full causal history for pay_inv_9001_2026_10:\n${hist.trim()}`);
    assert.match(hist, /dispatched/);
    assert.match(hist, /unknown_timeout/);
    assert.match(hist, /confirmed/);
    assert.match(hist, /po_synth_9001_confirmed/);

    const sqlExport = await workerA.callTool("record_sql", {
      sql: "SELECT action_id, provider, status, amount, currency, provider_ref FROM action_ledger.action_intents ORDER BY action_id",
    });
    console.log(`Clean SQL export:\n${sqlExport.trim()}`);

    console.log("\nALL 6 ASSERTIONS PASSED (0 errors).");
  } finally {
    if (workerA) await workerA.close().catch(() => {});
    if (workerB) await workerB.close().catch(() => {});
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
