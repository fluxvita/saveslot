// The pure parts of the Claude Code driver (./host-claude-code.ts): its command line, the host's
// isolated setup for one run (docs/zh-CN/spec/10-evals.md §2.2), the `claude -p` command of an
// agent step, and what a step's stream says (the tool calls, the reply, the usage).

import { join } from "node:path";

type Obj = Record<string, unknown>;

/** The three configurations of 10-evals §2.2. */
export const CONFIGS = ["main", "no-text", "control"] as const;
export type Configuration = (typeof CONFIGS)[number];

export const DEFAULT_MODEL = "claude-opus-5-5";
export const DEFAULT_STEP_MINUTES = 15;

export interface HostArgs {
  readonly file: string;
  readonly dir: string;
  readonly config: Configuration;
  readonly model: string;
  /**
   * The host's config directory (CLAUDE_CONFIG_DIR), always given: which account a run signs in
   * with is chosen, never the caller's own by default.
   */
  readonly claudeConfigDir: string;
  /** The `claude` program. */
  readonly claude: string;
  readonly today: string | undefined;
  readonly stepMinutes: number;
  /** Install the fixture and show what each step would run, without running the host. */
  readonly dryRun: boolean;
  /** Add `saveslot.artifact` to every agent step's connection (10-evals §17.6). */
  readonly withArtifact: boolean;
}

export const HOST_USAGE =
  "usage: host-claude-code.ts <variant.yaml> <run directory> --config main|no-text|control --claude-config-dir <dir> [--model <model>] [--claude <program>] [--today YYYY-MM-DD] [--step-timeout <minutes>] [--dry-run] [--with-artifact]";

const VALUED = [
  "--config",
  "--model",
  "--claude-config-dir",
  "--claude",
  "--today",
  "--step-timeout",
] as const;

/** The driver's command line; options anywhere, each valued one taking the word after it. */
export function hostArgs(args: readonly string[]): HostArgs | { error: string } {
  const values = new Map<string, string>();
  const words: string[] = [];
  let dryRun = false;
  let withArtifact = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string;
    if (a === "--dry-run") dryRun = true;
    else if (a === "--with-artifact") withArtifact = true;
    else if ((VALUED as readonly string[]).includes(a)) {
      const value = args[i + 1];
      if (value === undefined || value.startsWith("--")) return { error: `${a} takes a value` };
      if (values.has(a)) return { error: `${a} given twice` };
      values.set(a, value);
      i++;
    } else if (a.startsWith("--")) {
      return { error: `${a}: no such option\n${HOST_USAGE}` };
    } else {
      words.push(a);
    }
  }
  const [file, dir, ...extra] = words;
  if (file === undefined || dir === undefined || extra.length > 0) return { error: HOST_USAGE };
  const config = values.get("--config");
  if (config === undefined || !(CONFIGS as readonly string[]).includes(config)) {
    return { error: `--config is one of ${CONFIGS.join(", ")}` };
  }
  const claudeConfigDir = values.get("--claude-config-dir");
  if (claudeConfigDir === undefined) {
    return {
      error:
        "--claude-config-dir is required: the host's CLAUDE_CONFIG_DIR, which decides the account a run uses",
    };
  }
  const today = values.get("--today");
  if (today !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(today)) {
    return { error: "--today takes a day, YYYY-MM-DD" };
  }
  const minutes = values.get("--step-timeout");
  const stepMinutes = minutes === undefined ? DEFAULT_STEP_MINUTES : Number(minutes);
  if (!Number.isFinite(stepMinutes) || stepMinutes <= 0) {
    return { error: "--step-timeout takes a number of minutes" };
  }
  return {
    file,
    dir,
    config: config as Configuration,
    model: values.get("--model") ?? DEFAULT_MODEL,
    claudeConfigDir,
    claude: values.get("--claude") ?? "claude",
    today,
    stepMinutes,
    dryRun,
    withArtifact,
  };
}

// --- the host's setup ----------------------------------------------------------------------------

/** Where the host's own things are in a run directory. */
export interface HostLayout {
  readonly root: string;
  /** The host's working directory: the main configuration's rules file, and nothing else. */
  readonly work: string;
  /** The host's home (HOME). */
  readonly home: string;
  /** CLAUDE_CONFIG_DIR, as given. */
  readonly config: string;
  /** Each agent step's stream and errors. */
  readonly steps: string;
  /** The proxy's log of what the host received in the handshakes, per connection. */
  readonly proxy: string;
}

export function hostLayout(runDir: string, claudeConfigDir: string): HostLayout {
  const root = join(runDir, "host");
  return {
    root,
    work: join(root, "work"),
    home: join(root, "home"),
    config: claudeConfigDir,
    steps: join(root, "steps"),
    proxy: join(root, "proxy"),
  };
}

/** The main configuration's rules file: project level, in the working directory (06-cli §3.4). */
export const rulesFile = (layout: HostLayout): string => join(layout.work, "CLAUDE.md");

/** The environment variables passed through to the host when set: no other of the caller's. */
const PASSED = [
  "PATH",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "TZ",
  "TMPDIR",
  "USER",
  "LOGNAME",
  "SHELL",
  "HTTPS_PROXY",
  "HTTP_PROXY",
  "NO_PROXY",
  "NODE_EXTRA_CA_CERTS",
  // Sign-in for a config directory of its own (the driver never writes them anywhere).
  "CLAUDE_CODE_OAUTH_TOKEN",
  "ANTHROPIC_API_KEY",
] as const;

/** Which sign-in the environment gives the host, by name only. */
export const signInOf = (env: Readonly<Record<string, string | undefined>>): string =>
  env["CLAUDE_CODE_OAUTH_TOKEN"]
    ? "CLAUDE_CODE_OAUTH_TOKEN"
    : env["ANTHROPIC_API_KEY"]
      ? "ANTHROPIC_API_KEY"
      : "the config directory's own";

/**
 * The host's environment: a few of the caller's (never its Claude Code session's own, such as
 * CLAUDECODE or CLAUDE_EFFORT), its own home and config directory, no auto memory, no update in
 * the middle of a run; no rules file read at all outside the main configuration.
 */
export function hostEnv(
  parent: Readonly<Record<string, string | undefined>>,
  layout: HostLayout,
  config: Configuration,
): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of PASSED) {
    const value = parent[k];
    if (value !== undefined && value !== "") env[k] = value;
  }
  env["HOME"] = layout.home;
  env["CLAUDE_CONFIG_DIR"] = layout.config;
  env["CLAUDE_CODE_DISABLE_AUTO_MEMORY"] = "1";
  env["DISABLE_AUTOUPDATER"] = "1";
  if (config !== "main") env["CLAUDE_CODE_DISABLE_CLAUDE_MDS"] = "1";
  return env;
}

/** The MCP configuration of one connection: saveslot only, through the proxy to the bridge. */
export function mcpConfig(o: {
  readonly node: string;
  readonly proxy: string;
  readonly proxyLog: string;
  readonly blank: boolean;
  readonly saveslot: readonly string[];
  readonly home: string;
  readonly records: string;
  readonly token: string;
}): Obj {
  return {
    mcpServers: {
      saveslot: {
        type: "stdio",
        command: o.node,
        args: [
          o.proxy,
          ...(o.blank ? ["--blank-instructions"] : []),
          "--log",
          o.proxyLog,
          "--",
          ...o.saveslot,
          "mcp",
          "--home",
          o.home,
          "--record",
          o.records,
        ],
        env: { SAVESLOT_TOKEN: o.token },
      },
    },
  };
}

/** The tool names of saveslot's server as the host gives them, and the rule that allows them. */
export const SERVER = "saveslot";
export const TOOL_PREFIX = `mcp__${SERVER}__`;

/**
 * `claude`'s arguments for one agent step: the user's words, printed as a stream; saveslot's
 * tools only, allowed without asking, no built-in tool; the model; the fixed text appended; a new
 * session or the connection's last one.
 */
export function claudeArgs(o: {
  readonly user: string;
  readonly model: string;
  readonly mcpConfigFile: string;
  readonly systemPrompt: string;
  readonly session: { readonly id: string; readonly resume: boolean };
}): string[] {
  return [
    "-p",
    o.user,
    "--output-format",
    "stream-json",
    "--verbose",
    "--model",
    o.model,
    "--mcp-config",
    o.mcpConfigFile,
    "--strict-mcp-config",
    "--tools",
    "",
    "--allowedTools",
    `mcp__${SERVER}`,
    "--append-system-prompt",
    o.systemPrompt,
    ...(o.session.resume ? ["--resume", o.session.id] : ["--session-id", o.session.id]),
  ];
}

/** Rules or settings files a host started in `work` could read from it or above it. */
const READ_FROM_ABOVE = [
  "CLAUDE.md",
  // Read by the host's built-in agents-md plugin.
  "AGENTS.md",
  "CLAUDE.local.md",
  ".claude/CLAUDE.md",
  ".claude/rules",
  ".claude/settings.json",
  ".claude/settings.local.json",
  ".mcp.json",
  ".git",
];

/** What in `work`'s parent directories a host could read as rules (and a git work tree's root). */
export function readFromAbove(work: string, exists: (path: string) => boolean): string[] {
  const found: string[] = [];
  let at = work;
  for (;;) {
    const parent = join(at, "..");
    if (parent === at) break;
    at = parent;
    for (const f of READ_FROM_ABOVE) {
      if (exists(join(at, f))) found.push(join(at, f));
    }
  }
  return found;
}

/** What in a config directory given to the driver would add rules, settings or tools. */
const IN_CONFIG = [
  "CLAUDE.md",
  "settings.json",
  "settings.local.json",
  "rules",
  "plugins",
  "skills",
  "agents",
  "commands",
  "hooks",
  "output-styles",
];

export const configProblems = (config: string, exists: (path: string) => boolean): string[] =>
  IN_CONFIG.map((f) => join(config, f)).filter(exists);

// --- a step's stream -----------------------------------------------------------------------------

export interface StepCall {
  readonly tool: string;
  readonly args: Obj;
  readonly isError: boolean | undefined;
}

export interface StepStream {
  readonly sessionId: string | undefined;
  readonly version: string | undefined;
  readonly model: string | undefined;
  readonly tools: readonly string[];
  readonly mcpServers: readonly { name: string; status: string }[];
  readonly calls: readonly StepCall[];
  /** Each text the agent wrote, in order. */
  readonly texts: readonly string[];
  readonly result: Obj | undefined;
}

/** What a step's `--output-format stream-json` lines say. */
export function readStream(lines: readonly string[]): StepStream {
  let init: Obj | undefined;
  let result: Obj | undefined;
  const calls: { id: unknown; tool: string; args: Obj; isError: boolean | undefined }[] = [];
  const texts: string[] = [];
  for (const line of lines) {
    if (line.trim() === "") continue;
    let m: Obj;
    try {
      m = JSON.parse(line) as Obj;
    } catch {
      continue;
    }
    if (m["type"] === "system" && m["subtype"] === "init") init = m;
    else if (m["type"] === "result") result = m;
    const content = ((m["message"] as Obj | undefined)?.["content"] ?? []) as Obj[];
    if (!Array.isArray(content)) continue;
    for (const c of content) {
      if (m["type"] === "assistant" && c["type"] === "tool_use") {
        calls.push({
          id: c["id"],
          tool: String(c["name"]),
          args: (c["input"] ?? {}) as Obj,
          isError: undefined,
        });
      } else if (m["type"] === "assistant" && c["type"] === "text") {
        texts.push(String(c["text"]));
      } else if (m["type"] === "user" && c["type"] === "tool_result") {
        const call = calls.find((x) => x.id === c["tool_use_id"]);
        if (call !== undefined) call.isError = c["is_error"] === true;
      }
    }
  }
  return {
    sessionId: (init?.["session_id"] ?? result?.["session_id"]) as string | undefined,
    version: init?.["claude_code_version"] as string | undefined,
    model: init?.["model"] as string | undefined,
    tools: ((init?.["tools"] ?? []) as unknown[]).map(String),
    mcpServers: ((init?.["mcp_servers"] ?? []) as Obj[]).map((s) => ({
      name: String(s["name"]),
      status: String(s["status"]),
    })),
    calls: calls.map(({ tool, args, isError }) => ({ tool, args, isError })),
    texts,
    result,
  };
}

const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * A call's key arguments, short, for a person to read: the scalars as they are (long text
 * clipped), the ops' intent and table, a schema document's slot and tables, the size of the rest.
 */
export function keyArgs(args: Obj): string {
  const parts: string[] = [];
  for (const [k, x] of Object.entries(args)) {
    if (x === null || ["string", "number", "boolean"].includes(typeof x)) {
      parts.push(`${k}=${clip(typeof x === "string" ? x : JSON.stringify(x), 80)}`);
    } else if (k === "ops" && Array.isArray(x)) {
      const ops = (x as Obj[]).map((op) =>
        [op["intent"], op["table"] ?? (op["target"] as Obj | undefined)?.["row"]]
          .filter((y) => y !== undefined)
          .join(" "),
      );
      parts.push(`ops=[${ops.join("; ")}]`);
    } else if (k === "document" && x !== null && typeof x === "object") {
      const d = x as Obj;
      const tables = ((d["tables"] ?? []) as Obj[]).map((t) => String(t["name"]));
      parts.push(`document={slot ${String(d["slot"])}, tables [${tables.join(", ")}]}`);
    } else if (Array.isArray(x)) {
      parts.push(
        x.every((y) => typeof y === "string") && x.length <= 10
          ? `${k}=[${x.join(", ")}]`
          : `${k}=[${x.length}]`,
      );
    } else {
      parts.push(`${k}={${Object.keys(x as Obj).join(", ")}}`);
    }
  }
  return parts.join(" ");
}

/** What the handshake results the host got say: lines of the proxy's logs. */
export function instructionsGot(lines: readonly string[]): {
  readonly handshakes: number;
  readonly via: readonly string[];
  readonly protocols: readonly string[];
  readonly got: boolean;
  readonly blanked: boolean;
} {
  const hs = lines.filter((l) => l.trim() !== "").map((l) => JSON.parse(l) as Obj);
  return {
    handshakes: hs.length,
    via: [...new Set(hs.map((h) => String(h["method"])))],
    protocols: [
      ...new Set(hs.flatMap((h) => (typeof h["protocol"] === "string" ? [h["protocol"]] : []))),
    ],
    got: hs.some((h) => typeof h["sent"] === "string" && h["sent"] !== ""),
    blanked: hs.some(
      (h) => h["sent"] === "" && typeof h["received"] === "string" && h["received"] !== "",
    ),
  };
}
