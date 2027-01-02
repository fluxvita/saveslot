// Runs one evaluation variant with Claude Code as the agent host (docs/zh-CN/spec/10-evals.md
// §2): the runner (./fixture.ts) makes the run directory, starts the service on the test clock,
// installs the fixture and runs the steps; each agent step is a `claude -p` with the user's words.
// Nothing is graded here: at the end a summary lists each step's tool calls and reply, and the
// state files, for a person to grade.
//
//   node --conditions=source evals/tools/host-claude-code.ts <variant.yaml> <run directory>
//     --config main|no-text|control --claude-config-dir <dir> [--model claude-opus-5-5]
//     [--claude <program>] [--today YYYY-MM-DD] [--step-timeout <minutes>] [--dry-run]
//     [--with-artifact]
//
// --today must be the machine's date in the variant's time zone, which the host goes by
// (10-evals §2.1); another day is refused, except with --dry-run, which starts no host.
//
// --with-artifact adds `saveslot.artifact` to every agent step's connection (10-evals §17.6), so
// the host is given the six Artifact tools too; seed and script steps' connections are unchanged.
//
// --dry-run installs the fixture and runs the script steps, but starts no host and makes no model
// call: each agent step's command is written and printed instead, and each connection's MCP
// server is started as the host would start it and asked the handshakes, through the proxy, to
// show what a host would get (host/dry-run/). A dry run goes on when the host is not signed in.
//
// The host, isolated per run (10-evals §2.2), under <run directory>/host/:
//   work/           its working directory; in the main configuration `CLAUDE.md` holds the text
//                   `saveslot snippet claude-code --json` gives (06-cli §3.4), and nothing else
//                   but the variant's files (fixture.files, 10-evals §2.5);
//                   in the other two there is no such file and no rules file is read
//                   (CLAUDE_CODE_DISABLE_CLAUDE_MDS). A run directory whose parents hold rules or
//                   settings a host reads from above, or a git work tree, is refused.
//   home/           its HOME
//   mcp-<key>.json  (0600) the MCP configuration of connection <key>: saveslot only
//                   (--strict-mcp-config), as `node mcp-proxy.ts -- saveslot mcp --record
//                   <run>/records/<key>` with the connection's token
//   proxy/<key>/    what the host received in each handshake (./mcp-proxy.ts); in the control
//                   configuration the proxy blanks `instructions` there
//   steps/NN-<key>.jsonl  each agent step's whole stream (--output-format stream-json --verbose);
//                   .stderr.log beside it
//   host.json       what run.json's `host` says, kept after each step, a failed one too
// Its CLAUDE_CONFIG_DIR is --claude-config-dir, required: the account a run uses is chosen, never
// the caller's by default. It must hold no rules, settings, plugins, skills or agents; one that
// does not exist yet is made. A new directory has no sign-in: the host then signs in with
// CLAUDE_CODE_OAUTH_TOKEN (`claude setup-token`) or ANTHROPIC_API_KEY from this program's
// environment, passed on and written nowhere. The driver checks `claude auth status` (no model
// call) before the first step.
// The host has no built-in tool (--tools ""), saveslot's tools are allowed without asking
// (--allowedTools mcp__saveslot), and the fixed text of §2.2 is appended to its system prompt. A
// step marked new_session starts a new session; any other resumes its connection's last one.
// run.json's `host` says what the run was (§2.3); summary.json and the printed table what it did.

import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type Configuration,
  claudeArgs,
  configProblems,
  type HostArgs,
  type HostLayout,
  hostArgs,
  hostEnv,
  hostLayout,
  instructionsGot,
  keyArgs,
  mcpConfig,
  readFromAbove,
  readStream,
  rulesFile,
  type StepStream,
  signInOf,
  TOOL_PREFIX,
} from "./claude-code.ts";
import { writeFiles } from "./files.ts";
import { type AgentHost, type AgentStep, fail, type RunSetup, runVariant } from "./fixture.ts";

type Obj = Record<string, unknown>;

const PROXY = resolve(fileURLToPath(new URL("./mcp-proxy.ts", import.meta.url)));

const say = (s = "") => process.stdout.write(`${s}\n`);

interface StepDone {
  readonly n: number;
  readonly agent: string;
  readonly session: string;
  readonly newSession: boolean;
  readonly user: string;
  readonly stream: string;
  readonly seconds: number;
  readonly read: StepStream;
}

function claudeHost(o: HostArgs, layout: HostLayout, env: Record<string, string>): AgentHost {
  const config: Configuration = o.config;
  let run: RunSetup | undefined;
  const sessions = new Map<string, string>();
  const done: StepDone[] = [];
  let version: string | undefined;
  let snippetFile: string | undefined;
  let auth: Obj = {};

  const linesOf = (file: string) => readFileSync(file, "utf8").split("\n");
  /** Each connection's proxy logs, read together. */
  const instructions = () => {
    const lines: string[] = [];
    if (existsSync(layout.proxy)) {
      for (const key of readdirSync(layout.proxy).sort()) {
        for (const f of readdirSync(join(layout.proxy, key)).sort()) {
          lines.push(...linesOf(join(layout.proxy, key, f)));
        }
      }
    }
    return instructionsGot(lines);
  };
  /** The protocol versions the bridges' records say were agreed. */
  const protocols = () => {
    const found = new Set<string>();
    for (const key of run?.agents ?? []) {
      const records = run?.records(key) as string;
      if (!existsSync(records)) continue;
      for (const f of readdirSync(records)) {
        for (const l of linesOf(join(records, f))) {
          if (!l.startsWith('{"protocol"')) continue;
          found.add(String((JSON.parse(l) as Obj)["protocol"]));
        }
      }
    }
    return [...found];
  };

  const info = (): Obj => {
    const got = instructions();
    return {
      name: "claude-code",
      version: version ?? claudeVersion(o.claude, env),
      model: o.model,
      models_reported: [
        ...new Set(done.flatMap((d) => (d.read.model !== undefined ? [d.read.model] : []))),
      ],
      temperature: "host default",
      configuration: config,
      rules_file: snippetFile ?? null,
      mcp_protocol: protocols(),
      instructions: {
        got_by_host: got.got,
        via: got.via,
        blanked_by_proxy: got.blanked,
        handshakes: got.handshakes,
        handshake_protocols: got.protocols,
      },
      approvals: "none asked: saveslot's tools allowed by --allowedTools mcp__saveslot",
      sign_in: auth,
      isolation: {
        work: layout.work,
        home: layout.home,
        config_dir: layout.config,
        env: Object.keys(env)
          .filter((k) => !["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"].includes(k))
          .sort(),
      },
    };
  };

  /**
   * A dry run's check of the wiring with no model call: for each connection, the MCP server its
   * configuration names is started as the host would start it, and asked once with `initialize`
   * (2025-11-25) and once with `server/discover` (2026-07-28, as Claude Code asks); what came
   * back, as the host would get it, is kept in host/dry-run/.
   */
  const probeAll = async (r: RunSetup) => {
    const out = join(layout.root, "dry-run");
    mkdirSync(out, { recursive: true });
    for (const key of r.agents) {
      const cfg = JSON.parse(readFileSync(join(layout.root, `mcp-${key}.json`), "utf8")) as {
        mcpServers: Record<
          string,
          { command: string; args: string[]; env: Record<string, string> }
        >;
      };
      const server = cfg.mcpServers["saveslot"];
      if (server === undefined) fail(`mcp-${key}.json names no saveslot server`);
      for (const [name, handshake, list] of PROBES) {
        const answers = await probe(
          server as { command: string; args: string[]; env: Record<string, string> },
          { ...env, ...(server as { env: Record<string, string> }).env },
          [handshake, list],
        );
        writeFileSync(join(out, `${key}-${name}.json`), `${JSON.stringify(answers, null, 2)}\n`);
        const result = (answers.find((a) => a["id"] === 1)?.["result"] ?? {}) as Obj;
        const tools = ((answers.find((a) => a["id"] === 2)?.["result"] as Obj | undefined)?.[
          "tools"
        ] ?? []) as unknown[];
        const text = result["instructions"];
        say(
          `${key} ${name}: instructions ${typeof text === "string" ? `${text.length} characters` : "absent"}; ${tools.length} tools`,
        );
      }
    }
  };

  /** The host's part of run.json, also kept beside the host (host/host.json). */
  const saveInfo = () =>
    writeFileSync(join(layout.root, "host.json"), `${JSON.stringify(info(), null, 2)}\n`);

  return {
    async start(r) {
      run = r;
      mkdirSync(layout.work, { recursive: true });
      mkdirSync(layout.home, { recursive: true });
      mkdirSync(layout.config, { recursive: true });
      mkdirSync(layout.steps, { recursive: true });
      // The variant's files, before the rules file (./files.ts refuses a fixture file of that name).
      writeFiles(layout.work, r.files);
      auth = signedIn(o.claude, env, layout.home, layout.config, o.dryRun);
      saveInfo();
      if (config === "main") {
        // The text a user's host holds once connecting is finished (06-cli §3.4), alone in a
        // rules file the host reads.
        const out = spawnSync(
          r.saveslot[0] as string,
          [...r.saveslot.slice(1), "snippet", "claude-code", "--json"],
          {
            encoding: "utf8",
            env: { ...process.env, SAVESLOT_TOKEN: "" },
          },
        );
        if (out.status !== 0) fail(`saveslot snippet exited ${out.status}: ${out.stderr.trim()}`);
        const snippet = String((JSON.parse(out.stdout) as Obj)["snippet"]);
        snippetFile = rulesFile(layout);
        writeFileSync(snippetFile, snippet.endsWith("\n") ? snippet : `${snippet}\n`);
      }
      for (const key of r.agents) {
        const token = r.tokens[key];
        if (token === undefined) fail(`${key}: no token for this connection`);
        const proxyLog = join(layout.proxy, key);
        mkdirSync(proxyLog, { recursive: true, mode: 0o700 });
        writeFileSync(
          join(layout.root, `mcp-${key}.json`),
          `${JSON.stringify(
            mcpConfig({
              node: r.saveslot[0] as string,
              proxy: PROXY,
              proxyLog,
              blank: config === "control",
              saveslot: r.saveslot,
              home: r.home,
              records: r.records(key),
              token: token as string,
            }),
            null,
            2,
          )}\n`,
          { mode: 0o600 },
        );
      }
      if (o.dryRun) await probeAll(r);
    },

    async step(s: AgentStep) {
      if (run === undefined) fail("an agent step before the host started");
      const r = run as RunSetup;
      const last = sessions.get(s.agent);
      const resume = !s.newSession && last !== undefined;
      const id = resume ? (last as string) : randomUUID();
      if (o.dryRun) sessions.set(s.agent, id);
      const args = claudeArgs({
        user: s.user,
        model: o.model,
        mcpConfigFile: join(layout.root, `mcp-${s.agent}.json`),
        systemPrompt: r.systemPrompt,
        session: { id, resume },
      });
      const base = join(layout.steps, `${String(s.n).padStart(2, "0")}-${s.agent}`);
      writeFileSync(
        `${base}.cmd.json`,
        `${JSON.stringify({ claude: o.claude, args, cwd: layout.work }, null, 2)}\n`,
      );
      say(
        `Step ${s.n}: ${s.agent}, ${resume ? `resuming session ${id}` : `new session ${id}`}: ${s.user}`,
      );
      if (o.dryRun) {
        // What would run, as it would: the program, its arguments, where, and the environment's
        // names (the sign-in's value is never shown).
        say(`  dry run, not started: ${base}.cmd.json`);
        say(
          `  cd ${layout.work} && ${[o.claude, ...args].map((a) => JSON.stringify(a)).join(" ")}`,
        );
        say(`  env: ${Object.keys(env).sort().join(" ")}`);
        return;
      }
      const started = Date.now();
      const code = await new Promise<number | string>((done) => {
        const out = createWriteStream(`${base}.jsonl`);
        const errs = createWriteStream(`${base}.stderr.log`);
        const child = spawn(o.claude, args, {
          cwd: layout.work,
          env,
          stdio: ["ignore", "pipe", "pipe"],
        });
        child.stdout.pipe(out, { end: false });
        child.stderr.pipe(errs, { end: false });
        const timer = setTimeout(() => child.kill("SIGTERM"), o.stepMinutes * 60_000);
        child.on("error", (e) => {
          clearTimeout(timer);
          done(e.message);
        });
        child.on("close", (c, signal) => {
          clearTimeout(timer);
          // Both files written out before they are read.
          let left = 2;
          const end = () => {
            left--;
            if (left === 0) done(c ?? `signal ${signal}`);
          };
          out.end(end);
          errs.end(end);
        });
      });
      const seconds = Math.round((Date.now() - started) / 100) / 10;
      const read = readStream(linesOf(`${base}.jsonl`));
      version ??= read.version;
      sessions.set(s.agent, read.sessionId ?? id);
      done.push({
        n: s.n,
        agent: s.agent,
        session: id,
        newSession: !resume,
        user: s.user,
        stream: `${base}.jsonl`,
        seconds,
        read,
      });
      // Kept before any failure below: run.json is written only after a step that succeeded.
      saveInfo();
      const server = read.mcpServers.find((x) => x.name === "saveslot");
      if (code !== 0 || read.result === undefined || read.result["is_error"] === true) {
        fail(
          `step ${s.n}: claude ended with ${code}${read.result !== undefined ? `, ${String(read.result["subtype"])}: ${String(read.result["result"] ?? "")}` : ", no result"}; see ${base}.jsonl and ${base}.stderr.log`,
        );
      }
      if (server === undefined || server.status !== "connected") {
        fail(
          `step ${s.n}: saveslot's MCP server was ${server?.status ?? "not listed"} for the host; see ${base}.jsonl`,
        );
      }
      const calls = read.calls.map((c) => c.tool.replace(TOOL_PREFIX, "")).join(", ");
      say(`  ${read.calls.length} tool calls${calls !== "" ? `: ${calls}` : ""}; ${seconds}s`);
    },

    info,

    end() {
      const r = run as RunSetup;
      if (o.dryRun) {
        saveInfo();
        say("");
        say(
          `dry run of ${r.variant} · ${config}: no host was started; what it would run is in ${layout.steps}`,
        );
        say(
          `what a host gets in the handshakes: ${join(layout.root, "dry-run")}, ${join(layout.root, "host.json")}`,
        );
        return;
      }
      const finalDir = join(r.dir, "state", "final");
      const stateFiles = existsSync(finalDir)
        ? readdirSync(finalDir)
            .filter((f) => f.endsWith(".json"))
            .sort()
            .map((f) => {
              const x = JSON.parse(readFileSync(join(finalDir, f), "utf8")) as Obj;
              return {
                file: join("state", "final", f),
                ...(Array.isArray(x["rows"]) ? { rows: x["rows"].length } : {}),
                ...(Array.isArray(x["items"]) ? { items: x["items"].length } : {}),
                ...(Array.isArray(x["slots"])
                  ? { slots: [...new Set((x["slots"] as Obj[]).map((y) => String(y["slot"])))] }
                  : {}),
              };
            })
        : [];
      const steps = done.map((d) => ({
        n: d.n,
        agent: d.agent,
        session: d.session,
        new_session: d.newSession,
        user: d.user,
        calls: d.read.calls.map((c) => ({
          tool: c.tool.replace(TOOL_PREFIX, ""),
          args: keyArgs(c.args),
          ...(c.isError !== undefined ? { is_error: c.isError } : {}),
        })),
        reply: d.read.result?.["result"] ?? d.read.texts.join("\n\n"),
        seconds: d.seconds,
        num_turns: d.read.result?.["num_turns"],
        cost_usd: d.read.result?.["total_cost_usd"],
        usage: d.read.result?.["usage"],
        permission_denials:
          (d.read.result?.["permission_denials"] as unknown[] | undefined)?.length ?? 0,
        stream: d.stream,
      }));
      const summary = {
        variant: r.variant,
        configuration: config,
        model: o.model,
        host: info(),
        steps,
        total: {
          seconds: Math.round(done.reduce((a, d) => a + d.seconds, 0) * 10) / 10,
          cost_usd: done.reduce((a, d) => a + Number(d.read.result?.["total_cost_usd"] ?? 0), 0),
        },
        state_files: stateFiles,
        calls_jsonl: join(r.dir, "calls.jsonl"),
      };
      writeFileSync(join(r.dir, "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
      say("");
      say(
        `${r.variant} · ${config} · ${o.model} · instructions got by the host: ${String(summary.host?.["instructions"] !== undefined ? (summary.host["instructions"] as Obj)["got_by_host"] : "?")}`,
      );
      for (const st of steps) {
        say(
          `step ${st.n} (${st.agent}, ${st.new_session ? "new session" : "same session"}, ${st.seconds}s, cost ${String(st.cost_usd ?? "?")}): ${st.user}`,
        );
        if (st.calls.length === 0) say("  no tool calls");
        for (const c of st.calls)
          say(`  ${c.tool}${c.is_error === true ? " [error]" : ""}  ${c.args}`);
        say(`  reply: ${String(st.reply).replace(/\s+/g, " ").slice(0, 300)}`);
      }
      say("state at the end:");
      for (const f of stateFiles) {
        const what = [
          f.rows !== undefined ? `${f.rows} rows` : "",
          f.items !== undefined ? `${f.items} items` : "",
          f.slots !== undefined ? `slots ${f.slots.join(", ")}` : "",
        ].filter((x) => x !== "");
        say(`  ${f.file}${what.length > 0 ? `  (${what.join(", ")})` : ""}`);
      }
      say(`summary: ${join(r.dir, "summary.json")}`);
    },
  };
}

/** The envelope every 2026-07-28 request carries (05-surfaces §11). */
const ENVELOPE = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": { name: "saveslot-eval-dry-run", version: "0" },
  "io.modelcontextprotocol/clientCapabilities": {},
};

/**
 * The two sessions a dry run opens: the handshake, and the tool list asked as that protocol asks.
 */
const PROBES: readonly (readonly [string, Obj, Obj])[] = [
  [
    "initialize",
    {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "saveslot-eval-dry-run", version: "0" },
      },
    },
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
  ],
  [
    "server-discover",
    {
      jsonrpc: "2.0",
      id: 1,
      method: "server/discover",
      params: { _meta: ENVELOPE },
    },
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: { _meta: ENVELOPE } },
  ],
];

/**
 * Starts an MCP server as a host would (its command, arguments and environment), sends
 * `messages` one per line, and gives back what it answered once each request has its answer (or
 * after 60 seconds).
 */
function probe(
  server: { command: string; args: string[] },
  env: Record<string, string>,
  messages: readonly Obj[],
): Promise<Obj[]> {
  return new Promise((done) => {
    const child = spawn(server.command, server.args, { env, stdio: ["pipe", "pipe", "inherit"] });
    const answers: Obj[] = [];
    let held = "";
    const want = messages.filter((m) => Object.hasOwn(m, "id")).length;
    const timer = setTimeout(() => child.stdin.end(), 60_000);
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      held += chunk;
      let at = held.indexOf("\n");
      while (at >= 0) {
        const line = held.slice(0, at);
        held = held.slice(at + 1);
        at = held.indexOf("\n");
        try {
          answers.push(JSON.parse(line) as Obj);
        } catch {
          answers.push({ raw: line });
        }
      }
      if (answers.filter((a) => Object.hasOwn(a, "id")).length >= want) child.stdin.end();
    });
    child.on("close", () => {
      clearTimeout(timer);
      done(answers);
    });
    for (const m of messages) child.stdin.write(`${JSON.stringify(m)}\n`);
  });
}

/**
 * Whether the host is signed in, asked in its own environment (`claude auth status`, which makes
 * no model call): how, and as which organization; nothing else of it is kept. Not signed in ends
 * the run, unless it is a dry run.
 */
function signedIn(
  claude: string,
  env: Record<string, string>,
  cwd: string,
  config: string,
  dryRun: boolean,
): Obj {
  const status = spawnSync(claude, ["auth", "status"], { encoding: "utf8", env, cwd });
  let s: Obj;
  try {
    s = JSON.parse(status.stdout) as Obj;
  } catch {
    return fail(`claude auth status: ${status.stderr.trim() || status.stdout.trim()}`);
  }
  if (s["loggedIn"] !== true && !dryRun) {
    fail(
      `the host is not signed in with config directory ${config}: set CLAUDE_CODE_OAUTH_TOKEN (claude setup-token) or ANTHROPIC_API_KEY, or give --claude-config-dir a directory signed in for evaluations`,
    );
  }
  return {
    signed_in: s["loggedIn"] === true,
    from: signInOf(env),
    method: s["authMethod"],
    provider: s["apiProvider"],
    ...(s["orgName"] !== undefined ? { organization: s["orgName"] } : {}),
    ...(s["subscriptionType"] !== undefined ? { subscription: s["subscriptionType"] } : {}),
  };
}

/** `claude --version` with the host's environment. */
function claudeVersion(claude: string, env: Record<string, string>): string {
  const r = spawnSync(claude, ["--version"], { encoding: "utf8", env });
  return r.status === 0 ? r.stdout.trim() : "unknown";
}

// --- the command line ----------------------------------------------------------------------------

const parsed = hostArgs(process.argv.slice(2));
if ("error" in parsed) fail(parsed.error);
const o = parsed as HostArgs;
const dir = resolve(o.dir);
const layout = hostLayout(dir, resolve(o.claudeConfigDir));
// Isolation first, before anything is installed (10-evals §2.2).
const above = readFromAbove(layout.work, existsSync);
if (above.length > 0) {
  fail(
    `the host would read these from above its working directory; put the run directory elsewhere (outside a git work tree and any directory with Claude Code rules):\n  ${above.join("\n  ")}`,
  );
}
{
  const problems = configProblems(layout.config, existsSync);
  if (problems.length > 0) {
    fail(
      `the config directory holds rules, settings or tools the host would load; give one of its own:\n  ${problems.join("\n  ")}`,
    );
  }
}
const env = hostEnv(process.env, layout, o.config);
await runVariant(
  {
    file: o.file,
    dir,
    fixtureOnly: false,
    today: o.today,
    withArtifact: o.withArtifact,
    // A dry run starts no host, so it may run as another day to check a shift.
    hostGoesByMachine: !o.dryRun,
  },
  claudeHost(o, layout, env),
).catch((e: unknown) => fail(e instanceof Error ? (e.stack ?? e.message) : String(e)));
