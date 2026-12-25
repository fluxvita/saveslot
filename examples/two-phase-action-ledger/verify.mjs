#!/usr/bin/env node
/**
 * Zero-dependency E2E verification for examples/two-phase-action-ledger against an
 * isolated local SaveSlot instance with TWO separate MCP worker connections.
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
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCHEMA = JSON.parse(fs.readFileSync(path.join(__dirname, "schema.json"), "utf8"));
const SCENARIO = JSON.parse(
  fs.readFileSync(path.join(__dirname, "fixtures", "scenario.json"), "utf8"),
);

// Short /tmp path keeps Unix domain socket paths well below macOS's 104-byte sun_path limit.
const HOME_DIR = `/tmp/ss-act-${crypto.randomBytes(3).toString("hex")}`;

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
  constructor(ss, name, token) {
    this.name = name;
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
      if (msg.error)
        entry.reject(new Error(`[${this.name}] RPC error: ${JSON.stringify(msg.error)}`));
      else entry.resolve(msg.result);
    });
  }

  request(method, params) {
    const id = this.nextId++;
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
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  async initialize() {
    await this.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: this.name, version: "1.0.0" },
    });
    this.proc.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} })}\n`,
    );
  }

  async callToolRaw(name, args) {
    const res = await this.request("tools/call", { name, arguments: args });
    return {
      isError: Boolean(res.isError),
      text: (res.content || []).map((c) => c.text || "").join("\n"),
    };
  }

  async callTool(name, args) {
    const { isError, text } = await this.callToolRaw(name, args);
    if (isError) throw new Error(`[${this.name}] Tool ${name} failed:\n${text}`);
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

const ss = resolveSaveslot();
let workerA = null;
let workerB = null;
let cleanedUp = false;

function cleanupSync() {
  if (cleanedUp) return;
  cleanedUp = true;
  if (workerA) workerA.terminate();
  if (workerB) workerB.terminate();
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

const firstLine = (txt) =>
  txt.split("\n").find((l) => l.trim() && !l.startsWith("The text inside")) || txt.split("\n")[0];

async function readIntent(worker, task, actionId) {
  const text = await worker.callTool("record_read", {
    table: "action_ledger.action_intents",
    task,
    where: [{ field: "action_id", op: "=", value: actionId }],
  });
  const m = text.match(/ver=(v[\d.]+)/);
  assert.ok(m, `[${worker.name}] Could not parse ver for ${actionId}:\n${text}`);
  return { ver: m[1], text };
}

function writeIntent(worker, task, op, evidence, { raw = false } = {}) {
  const args = {
    sv: 1,
    task,
    evidence: [evidence],
    ops: [{ table: "action_ledger.action_intents", ...op, evidence_refs: [0] }],
  };
  return raw ? worker.callToolRaw("record_write", args) : worker.callTool("record_write", args);
}

async function main() {
  try {
    console.log("=== 0. Boot isolated SaveSlot instance with TWO MCP worker connections ===");
    const verOut = runCli(ss, ["--version"], { withHome: false }).stdout.trim();
    console.log(`Target: ${ss.label} (reported CLI version: ${verOut})`);
    console.log(`Home: ${HOME_DIR}`);
    runCli(ss, ["init"]);
    runCli(ss, ["start"]);

    const { token: tokenA } = JSON.parse(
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
    const { token: tokenB } = JSON.parse(
      runCli(ss, ["connect", "generic", "--name", "worker-b", "--scope", "read,write", "--json"])
        .stdout,
    );
    assert.ok(tokenA && tokenB, "Failed to mint Worker A and Worker B tokens");

    workerA = new StdioMcpClient(ss, "worker-a", tokenA);
    workerB = new StdioMcpClient(ss, "worker-b", tokenB);
    await Promise.all([workerA.initialize(), workerB.initialize()]);

    console.log("\n=== 1. Create action_ledger schema ===");
    const created = await workerA.callTool("slot_create", {
      document: SCHEMA,
      task: "action_ledger_setup",
    });
    console.log(created.trim().split("\n").slice(0, 4).join("\n"));
    assert.match(created, /action_ledger/i);

    const act = SCENARIO.primary_action;
    const failAct = SCENARIO.secondary_confirmed_failure;

    console.log(
      "\n=== 2. Concurrent dispatched claim: one worker wins Saved, the other gets Refused: read_first and stops ===",
    );
    const claimOp = {
      intent: "update",
      entity_key: { action_id: act.action_id },
      valid_from: SCENARIO.valid_from,
      set: {
        provider: act.provider,
        operation: act.operation,
        amount: act.amount,
        currency: act.currency,
        status: "dispatched",
      },
    };
    const [claimA, claimB] = await Promise.all([
      writeIntent(
        workerA,
        "worker_a_claim",
        claimOp,
        {
          kind: "agent_note",
          text: `worker-a claiming ${act.action_id} as dispatched before calling ${act.provider} ${act.operation}`,
          stated_at: "2026-12-23T14:00:00+00:00",
        },
        { raw: true },
      ),
      writeIntent(
        workerB,
        "worker_b_claim",
        claimOp,
        {
          kind: "agent_note",
          text: `worker-b claiming ${act.action_id} as dispatched before calling ${act.provider} ${act.operation}`,
          stated_at: "2026-12-23T14:00:00+00:00",
        },
        { raw: true },
      ),
    ]);
    console.log(`worker-a claim (isError=${claimA.isError}): ${firstLine(claimA.text)}`);
    console.log(`worker-b claim (isError=${claimB.isError}): ${firstLine(claimB.text)}`);

    const attempts = [
      { worker: workerA, res: claimA },
      { worker: workerB, res: claimB },
    ];
    const winner = attempts.find((a) => !a.res.isError && /Saved/i.test(a.res.text));
    const loser = attempts.find((a) => /Refused[\s\S]*read_first/i.test(a.res.text));
    assert.ok(
      winner && loser && winner.worker !== loser.worker,
      `Expected one Saved and one Refused: read_first.\nA: ${claimA.text}\nB: ${claimB.text}`,
    );
    const owner = winner.worker;
    const other = loser.worker;
    console.log(
      `Ownership settled: ${owner.name} got Saved (proceeds to call provider); ${other.name} got Refused: read_first (re-reads and does NOT send).`,
    );

    // Log a separate explicit HTTP 400 failure for contrast in intent_summary.
    await writeIntent(
      owner,
      "owner_dispatch",
      {
        intent: "update",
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
      },
      {
        kind: "tool_result",
        text: `${failAct.action_id}: ${failAct.error}`,
        stated_at: "2026-12-23T14:00:05+00:00",
      },
    );

    // Owner and the refused worker both read dispatched state (capturing ver_dispatched).
    const ownerRead = await readIntent(owner, "owner_dispatch", act.action_id);
    const otherRead = await readIntent(other, "other_retry", act.action_id);
    assert.match(otherRead.text, /dispatched/, "Refused worker re-read must see dispatched state");
    const verDispatched = ownerRead.ver;
    console.log(`Both workers observed dispatched at ver=${verDispatched}`);

    console.log("\n=== 3. Network timeout after send -> owner records unknown_timeout ===");
    const timeoutReceipt = await writeIntent(
      owner,
      "owner_dispatch",
      {
        intent: "update",
        entity_key: { action_id: act.action_id },
        ver: verDispatched,
        valid_from: SCENARIO.valid_from,
        set: { status: "unknown_timeout", last_error: SCENARIO.timeout_event.error },
      },
      {
        kind: "tool_result",
        text: SCENARIO.timeout_event.error,
        stated_at: SCENARIO.timeout_event.stated_at,
      },
    );
    console.log(`Timeout receipt:\n${timeoutReceipt.trim()}`);
    assert.match(timeoutReceipt, /unknown_timeout/);

    console.log(
      "\n=== 4. Stale worker write -> candidate (not in effect), 2 conflicts, unchanged ===",
    );
    const staleAttempt = await writeIntent(
      other,
      "other_retry",
      {
        intent: "update",
        entity_key: { action_id: act.action_id },
        ver: verDispatched,
        valid_from: SCENARIO.valid_from,
        set: { status: "failed", last_error: "Second worker assumed timeout meant failure" },
      },
      {
        kind: "agent_note",
        text: "Second worker saw stale dispatched state and assumed failure to trigger retry",
      },
      { raw: true },
    );
    console.log(
      `Stale write outcome (isError=${staleAttempt.isError}):\n${staleAttempt.text.trim()}`,
    );
    assert.match(staleAttempt.text, /not in effect/i);

    const statusAfterStale = await owner.callTool("record_sql", {
      sql: `SELECT action_id, status, amount, currency FROM action_ledger.action_intents WHERE action_id = '${act.action_id}'`,
    });
    assert.match(statusAfterStale, /unknown_timeout/);

    const openPending = await owner.callTool("pending_list", {
      slot: "action_ledger",
      task: "owner_reconcile",
    });
    const pendingIds = [...new Set([...openPending.matchAll(/(pi_[A-Z0-9]+)/g)].map((m) => m[1]))];
    assert.equal(
      pendingIds.length,
      2,
      `Expected 2 field conflicts (status + last_error):\n${openPending}`,
    );
    for (const pid of pendingIds) {
      const pshow = await owner.callTool("pending_show", { id: pid, task: "owner_reconcile" });
      const ivMatch = pshow.match(/(iv_[A-Za-z0-9._-]+)/);
      assert.ok(ivMatch, `Could not parse item_ver for ${pid}:\n${pshow}`);
      assert.match(pshow, /keep_effective/, `Expected keep_effective option for ${pid}:\n${pshow}`);
      const pres = await owner.callTool("pending_resolve", {
        id: pid,
        item_ver: ivMatch[1],
        decision: "keep_effective",
        note: "Keep unknown_timeout until provider receipt check completes",
        task: "owner_reconcile",
      });
      console.log(`Resolved stale conflict ${pid}:`, firstLine(pres));
    }
    const afterResolve = await owner.callTool("pending_list", {
      slot: "action_ledger",
      task: "owner_reconcile",
    });
    assert.doesNotMatch(afterResolve, /pi_[A-Z0-9]+/);

    console.log(
      "\n=== 5. Spend-gate summary + downstream decision with explicit valid_at premise ===",
    );
    const summaryBefore = await owner.callTool("record_read", {
      table: "action_ledger.intent_summary",
      task: "owner_reconcile",
    });
    console.log(`intent_summary before reconciliation:\n${summaryBefore.trim()}`);
    assert.match(summaryBefore, /unknown_timeout/);
    assert.match(summaryBefore, /120(\.00)?/);
    assert.match(summaryBefore, /failed/);
    assert.match(summaryBefore, /45(\.00)?/);

    const { ver: verForPremise } = await readIntent(owner, "owner_reconcile", act.action_id);

    // Explicit valid_at matches action_intents.valid_from so premise change triggers regardless of run date.
    const decReceipt = await owner.callTool("record_write", {
      sv: 1,
      task: "owner_reconcile",
      evidence: [
        {
          kind: "agent_note",
          text: `Holding follow-on disbursement until ${act.action_id} unknown_timeout is reconciled with ${act.provider}`,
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
      "\n=== 6. Reconcile via mock receipt -> confirmed, premise changed, audit & SQL export ===",
    );
    const recon = SCENARIO.provider_receipt_reconciliation;
    const confirmReceipt = await writeIntent(
      owner,
      "owner_reconcile",
      {
        intent: "update",
        entity_key: { action_id: act.action_id },
        ver: verForPremise,
        valid_from: SCENARIO.valid_from,
        set: { status: "confirmed", provider_ref: recon.provider_ref, last_error: null },
      },
      { kind: "tool_result", text: recon.detail, stated_at: recon.stated_at },
    );
    console.log(`Reconciliation receipt:\n${confirmReceipt.trim()}`);

    const decisionsAfter = await owner.callTool("record_read", {
      table: "action_ledger.spend_decisions",
      task: "owner_reconcile",
    });
    console.log(`spend_decisions after reconciliation:\n${decisionsAfter.trim()}`);
    assert.match(decisionsAfter, /premise changed/i);

    const summaryAfter = await owner.callTool("record_read", {
      table: "action_ledger.intent_summary",
      task: "owner_reconcile",
    });
    console.log(`intent_summary after reconciliation:\n${summaryAfter.trim()}`);
    assert.match(summaryAfter, /confirmed/);
    assert.match(summaryAfter, /120(\.00)?/);
    assert.doesNotMatch(summaryAfter, /unknown_timeout/);

    const hist = await owner.callTool("history_show", {
      table: "action_ledger.action_intents",
      entity_key: { action_id: act.action_id },
      expand_sources: true,
      task: "owner_reconcile",
    });
    console.log(`Causal history for ${act.action_id}:\n${hist.trim()}`);
    assert.match(hist, /dispatched/);
    assert.match(hist, /unknown_timeout/);
    assert.match(hist, /confirmed/);
    assert.match(hist, /disb_synth_9001_confirmed/);

    const sqlExport = await owner.callTool("record_sql", {
      sql: "SELECT action_id, provider, status, amount, currency, provider_ref FROM action_ledger.action_intents ORDER BY action_id",
    });
    console.log(`Clean SQL export:\n${sqlExport.trim()}`);
    assert.match(sqlExport, /2 rows/);
    assert.match(
      sqlExport,
      /"pay_inv_9001_2026_10"\s*\|\s*"acme-pay"\s*\|\s*"confirmed"\s*\|\s*"120(\.00)?"\s*\|\s*"USD"\s*\|\s*"disb_synth_9001_confirmed"/,
    );
    assert.match(
      sqlExport,
      /"pay_inv_9008_2026_10"\s*\|\s*"acme-pay"\s*\|\s*"failed"\s*\|\s*"45(\.00)?"\s*\|\s*"USD"\s*\|\s*null/,
    );

    console.log("\nALL 6 ASSERTIONS PASSED (0 errors).");
  } finally {
    if (workerA) await workerA.close().catch(() => {});
    if (workerB) await workerB.close().catch(() => {});
    cleanupSync();
  }
}

try {
  await main();
} catch (err) {
  console.error(err);
  process.exitCode = 1;
}
