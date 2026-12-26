// Installs one evaluation variant's fixture and runs its script steps (docs/zh-CN/spec/10-evals.md
// §2.1, §2.5, §16): a new home, the service on the test clock, the slots, the connection
// instances, the seed calls in order (each write with its idempotency key), then the steps, in
// order. A script step's calls and an `advance` are made here; an agent step is handed to the
// run's agent host (`AgentHost`). From this command line the host is a person: the runner says
// what to say, on which connection, in which session, and waits. A program that drives a host
// itself (./host-claude-code.ts) calls `runVariant` with its own. The assertions are not judged
// here, but a variant whose assertion levels are not S, H, R or N (./levels.ts), or whose
// `check`s are not well formed (./checks.ts), is refused; ./grade.ts grades a finished run.
// Nothing the runner itself does goes through MCP or an agent.
//
//   node --conditions=source evals/tools/fixture.ts <variant.yaml> <run directory>
//     [--fixture-only] [--today YYYY-MM-DD] [--with-artifact]
//
// `--with-artifact` adds `saveslot.artifact` to the scopes of every connection an agent step uses
// (10-evals §17.6: the other variants once more under the longer tool list); the connections only
// seed and script steps use are as the variant gives them. run.json says it was given.
//
// The variant's dates are moved to the day it runs (./shift.ts): by the same number of days, so
// that the system prompt's "today" is the machine's date, which the hosts go by. A variant that
// cannot keep its meaning on that day (its weeks or months would shift, or it says `shift: week`
// and the day is another weekday) is refused, with the next days it can run on; a date written in a form the shift does not know stops the run. A variant
// that writes its dates as anchors (`@month+7`, ./anchors.ts) is given them on that day instead,
// and runs on the days its anchors keep what they had on its clock's day. `--today` sets the day
// to run as, to check a shift; with a host, which goes by the machine's date, only that date is
// taken (./host-claude-code.ts, except in a dry run).
//
// The run directory must not exist. In it:
//   home/                      the saveslot home (data, control files, the service's log)
//   tokens.json (0600)         the connection instances' tokens, for the host's MCP setup only
//   run.json                   the variant, the clock, the commit, the fixture's hash, the
//                              connection instances (no tokens), the system prompt, what was bound
//   calls/NN-….json            every call the runner made: what it sent and what came back
//   state/<when>/….json        what the user session reads after the fixture and after each step:
//                              the slots (slots.json), each slot's tables, the ones an agent
//                              made too, pending, reads, the log's end
//   variant.yaml               the variant as given
//   files/                     the variant's files (fixture.files), dates moved, for the person or
//                              driver to put in the host's working directory (./host-claude-code.ts
//                              writes them there itself)
//   steps.json                 each agent step's tool calls on its connection, by their index in
//                              its records ([before, after)): the step of each call in calls.jsonl
//   variant.shifted.yaml       the variant as it runs, its dates moved: what the assertions are read
//                              against
//   shift.json                 how far the dates moved, and each replacement with its YAML path;
//                              for anchors, what each one is on the reference day and on this one
//   records/<key>/             `saveslot mcp --record` for connection <key>: a new file per
//                              session (the host starts the bridge anew), the latest one last
//   calls.jsonl                each tool call the agents made, paired with its contract result
//                              from the service's evaluation results (./pair.ts)
//   state/final/history/       at the end: every row's and entity's history (timeline, every page),
//                              in every slot
//   state/final/pending-all.json  at the end: every item, closed ones too, each with its detail
//   state/final/sources/<s_…>.json  at the end: each source the histories refer to (value and
//                              operation sources) or the fixture bound, as `sources` gives it
//                              (./source-ids.ts); one
//                              that cannot be read is kept as the error it gave
//   state/final/artifacts.json at the end: every Artifact as the user session reads it, for the
//                              `artifacts` state assertions (10-evals §2.5): its summary, current
//                              Spec, every revision with its Spec, its health check, and one
//                              evaluation with the parameters' defaults; a health check or
//                              evaluation that fails is kept as `{failed: {status, answer}}`
// `--fixture-only` stops after the fixture (and its state), without running the steps, and leaves
// the service running; otherwise the service the runner started is stopped on every way out.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { initLocalHome, sessionFile } from "@fluxvita/saveslot-service";
import { osFileLock, PgliteBackend } from "@fluxvita/saveslot-store-pglite";
import { parse, stringify } from "yaml";
// The templates as the CLI ships them (06-cli §3.1); not part of its exports.
import { templateDocument } from "../../packages/cli/src/templates.ts";
import { anchored, cannotRunAnchored, nextAnchoredDays, usesAnchors } from "./anchors.ts";
import { type RunnerArgs, runnerArgs } from "./args.ts";
import { badChecks } from "./checks.ts";
import { badFiles, type FixtureFile, writeFiles } from "./files.ts";
import { badLevels, LEVELS } from "./levels.ts";
import {
  type LinkedFixture,
  linkedProblems,
  type RunningProvider,
  startLinkedProvider,
} from "./linked-provider.ts";
import { pairCalls, type StepCalls, toolCallsIn } from "./pair.ts";
import { prompt as askPerson } from "./prompt.ts";
import {
  cannotRun,
  dayOf,
  nextRunDays,
  offsetHolds,
  shiftVariant,
  todayIn,
  todayRefusal,
} from "./shift.ts";
import { sourceIds } from "./source-ids.ts";

type Obj = Record<string, unknown>;

const REPO = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const BIN = join(REPO, "packages", "saveslot", "src", "bin.ts");

interface Call {
  readonly as: string;
  readonly op: string;
  readonly params?: Obj;
  readonly bind?: Record<string, string>;
}
interface Variant {
  readonly id: string;
  readonly clock: string;
  /** `week`: the dates move by whole weeks only (10-evals §2.1). */
  readonly shift?: "week";
  readonly fixture: {
    readonly slots: { name: string; template?: string; schema?: Obj; timezone?: string }[];
    readonly connections: { key: string; name: string; scopes: string[] }[];
    readonly seed?: Call[];
    /** A provider of linked tables with the channels and tables given (./linked-provider.ts). */
    readonly linked?: LinkedFixture;
    /** Files put in the agent's working directory before the first step (./files.ts). */
    readonly files?: FixtureFile[];
  };
  readonly steps: (
    | { agent: string; new_session?: boolean; user: string }
    | { script: Call[] }
    | { advance: string }
  )[];
}

/** Whether this run started the service, so that every way out stops it. */
let started = false;
/** The variant's provider of linked tables, when it has one; it ends with this process. */
let provider: RunningProvider | undefined;
let keepRunning = false;

/** Stops the service, says why, and ends the process. */
export const fail = (message: string): never => {
  process.stderr.write(`error: ${message}\n`);
  stopService();
  process.exit(1);
};

const say = (s = "") => process.stdout.write(`${s}\n`);

// --- the agent host ------------------------------------------------------------------------------

/** What an agent host is told once the fixture is installed, before the first step. */
export interface RunSetup {
  /** The run directory. */
  readonly dir: string;
  /** The saveslot home in it. */
  readonly home: string;
  readonly variant: string;
  /** The variant's clock, moved to the day it runs. */
  readonly clock: string;
  readonly timezone: string;
  /** The fixed text appended to the host's system prompt (10-evals §2.2), filled in. */
  readonly systemPrompt: string;
  /** The connection keys the agent steps use, in their first step's order. */
  readonly agents: readonly string[];
  /** Each connection instance's token, by key (also in tokens.json). */
  readonly tokens: Readonly<Record<string, string>>;
  /** The saveslot binary as the runner runs it: Node and its arguments before the command. */
  readonly saveslot: readonly string[];
  /** Where the bridge for connection `key` records its sessions (`saveslot mcp --record`). */
  records(key: string): string;
  /**
   * The files the host puts in the agent's working directory before the first step, their dates
   * moved as the variant's (10-evals §2.5 `fixture.files`; ./files.ts `writeFiles`).
   */
  readonly files: readonly FixtureFile[];
}

/** One agent step: the user's words, on a connection, in a new session or the one before. */
export interface AgentStep {
  /** The step's number in the script, from 1. */
  readonly n: number;
  readonly agent: string;
  readonly newSession: boolean;
  readonly user: string;
}

/** Who answers the agent steps: a person (this file's command line), or a driver of a host. */
export interface AgentHost {
  /** Once, after the fixture is installed and before the first step. */
  start(run: RunSetup): Promise<void> | void;
  /** One agent step; resolves once the agent has replied. A failure ends the run. */
  step(step: AgentStep): Promise<void>;
  /** What run.json says of the host (its `host`), read after each step. */
  info?(): Obj;
  /** At the end, after the state is read back and the calls are paired, before the service stops. */
  end?(): Promise<void> | void;
}

/** The person as the agent host: told what to say, on which connection, and asked to go on. */
function personHost(): AgentHost {
  let run: RunSetup | undefined;
  let rl: ReturnType<typeof askPerson> | undefined;
  return {
    start(r) {
      run = r;
      if (r.files.length > 0) {
        // The person (or a driver) copies them into the host's working directory.
        const into = join(r.dir, "files");
        writeFiles(into, r.files);
        say("");
        say(`Files to put in the host's working directory before step 1, as they are: ${into}`);
        for (const f of r.files) say(`  ${f.path}`);
      }
      say("");
      say("System prompt to add (10-evals §2.2), as it is:");
      say(r.systemPrompt);
      // One MCP server per agent connection, set up once: each session the host starts records
      // into its own new file in the connection's directory.
      for (const key of r.agents) {
        say("");
        say(`The host's saveslot MCP server for ${key}, set up once before the first step:`);
        say(
          `  SAVESLOT_TOKEN=<tokens.json: ${key}> ${r.saveslot.join(" ")} mcp --home ${r.home} --record ${r.records(key)}`,
        );
      }
      // Ctrl-C at a question is a key in the terminal, not a signal (./prompt.ts).
      rl = askPerson(process.stdin, process.stdout, () => fail("interrupted"));
    },
    async step(s) {
      if (s.newSession) {
        say(
          `Step ${s.n}: a NEW session of the host, as ${s.agent}. Its calls are recorded in ${run?.records(s.agent)}, the latest file.`,
        );
      } else {
        say(`Step ${s.n}: the same session as before, as ${s.agent}.`);
      }
      say("Say exactly this, then wait for the whole reply; do not add or correct anything:");
      say(`  ${s.user}`);
      await rl?.ask("Press Enter once the agent has replied. ");
    },
    end() {
      rl?.close();
    },
  };
}

// --- the variant ---------------------------------------------------------------------------------

export interface RunnerOptions {
  readonly file: string;
  readonly dir: string;
  readonly fixtureOnly: boolean;
  readonly today: string | undefined;
  /** Add `saveslot.artifact` to every connection an agent step uses (10-evals §17.6). */
  readonly withArtifact?: boolean;
  /**
   * The agent steps are answered by a host that goes by the machine's date: `today` must then be
   * that date in the variant's time zone (10-evals §2.1).
   */
  readonly hostGoesByMachine?: boolean;
}

/** The scope `--with-artifact` adds to the agent steps' connections. */
export const ARTIFACT_SCOPE = "saveslot.artifact";

/** A slot's schema document: its template's, or the one the variant gives. */
const documentOf = (s: Variant["fixture"]["slots"][number]): Obj | undefined =>
  s.template !== undefined
    ? (templateDocument(s.template, s.name, s.timezone)?.doc as Obj | undefined)
    : { ...s.schema, slot: s.name, base_version: null, timezone: s.timezone };

// The run's own: set once by `runVariant`, read by the helpers below.
let dir = "";
let home = "";
let socketPath = "";
let v: Variant;

// --- the service ---------------------------------------------------------------------------------

/** `saveslot <args>` from the sources; its output as it is. */
function saveslot(argv: string[]): string {
  const r = spawnSync(process.execPath, ["--conditions=source", BIN, ...argv], {
    encoding: "utf8",
    env: { ...process.env, SAVESLOT_TOKEN: "" },
  });
  if (r.status !== 0) fail(`saveslot ${argv[0]} exited ${r.status}: ${r.stderr.trim()}`);
  return r.stdout;
}

/** One request on the service's socket; the answer's JSON. */
function http(
  method: string,
  path: string,
  token: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; json: Obj }> {
  return new Promise((done, reject) => {
    const data = body === undefined ? undefined : JSON.stringify(body);
    const req = request(
      {
        socketPath,
        method,
        path,
        headers: {
          authorization: `Bearer ${token}`,
          ...(data !== undefined ? { "content-type": "application/json" } : {}),
          ...headers,
        },
      },
      (res) => {
        let s = "";
        res.setEncoding("utf8").on("data", (c: string) => {
          s += c;
        });
        res.on("end", () => done({ status: res.statusCode ?? 0, json: JSON.parse(s || "{}") }));
      },
    );
    req.on("error", reject);
    if (data !== undefined) req.write(data);
    req.end();
  });
}

// --- calls, references, bindings -----------------------------------------------------------------

const bound: Obj = {};
const sv: Record<string, number> = {};
const tokens: Record<string, string> = {};
let callNo = 0;

/**
 * `params` with every `$name` replaced by what was bound under it; in a longer text, `{$name}` by
 * the string bound under it (eval 7f writes a row's real ID into a stored value).
 */
function resolveRefs(x: unknown): unknown {
  if (typeof x === "string" && /^\$[A-Za-z_][A-Za-z0-9_]*$/.test(x)) {
    const name = x.slice(1);
    if (!Object.hasOwn(bound, name)) fail(`$${name} is not bound yet`);
    return bound[name];
  }
  if (typeof x === "string") return interpolated(x);
  if (Array.isArray(x)) return x.map(resolveRefs);
  if (x !== null && typeof x === "object") {
    return Object.fromEntries(Object.entries(x).map(([k, y]) => [k, resolveRefs(y)]));
  }
  return x;
}

/** `s` with each `{$name}` replaced by the string bound under it. */
function interpolated(s: string): string {
  return s.replace(/\{\$([A-Za-z_][A-Za-z0-9_]*)\}/g, (_all, name: string) => {
    if (!Object.hasOwn(bound, name)) fail(`$${name} is not bound yet`);
    const v = bound[name];
    if (typeof v !== "string") fail(`{$${name}}: what is bound under it is no string`);
    return v as string;
  });
}

/** The value at `path` (`ops[0].target.row`, `seq`) in `x`; undefined when there is none. */
function at(x: unknown, path: string): unknown {
  let cur = x;
  for (const part of path.match(/[^.[\]]+/g) ?? []) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Obj)[part];
  }
  return cur;
}

/** The HTTP route of a contract call (05-surfaces §14). */
function route(op: string, p: Obj): { method: string; path: string; body?: Obj } {
  const id = encodeURIComponent(String(p["id"] ?? ""));
  const { id: _, ...rest } = p;
  switch (op) {
    case "write":
      return { method: "POST", path: "/v1/writes", body: p };
    case "query":
      return { method: "POST", path: "/v1/query", body: p };
    case "history":
      return { method: "POST", path: "/v1/history", body: p };
    case "pending":
      return p["id"] !== undefined
        ? { method: "GET", path: `/v1/pending/${id}` }
        : { method: "GET", path: "/v1/pending" };
    case "resolve":
      return { method: "POST", path: `/v1/pending/${id}/resolution`, body: rest };
    case "artifact_create":
      return { method: "POST", path: "/v1/artifacts", body: p };
    case "sources": {
      if (p["id"] !== undefined) return { method: "GET", path: `/v1/sources/${id}` };
      const q = new URLSearchParams(
        Object.entries(p).map(([k, x]): [string, string] => [k, String(x)]),
      ).toString();
      return { method: "GET", path: q === "" ? "/v1/sources" : `/v1/sources?${q}` };
    }
    case "deletion_preview":
      return { method: "POST", path: "/v1/deletions/preview", body: p };
    case "delete":
      return { method: "POST", path: "/v1/deletions", body: p };
    case "policy_set": {
      const { slot, ...policy } = p;
      return {
        method: "PUT",
        path: `/v1/slots/${encodeURIComponent(String(slot ?? ""))}/policy`,
        body: policy,
      };
    }
    default:
      return fail(`${op}: not an operation this runner makes`);
  }
}

/** The operations a runner's call makes that take an idempotency key. */
const WRITES: ReadonlySet<string> = new Set(["write", "resolve", "artifact_create"]);

/**
 * The key a seed or script call gives to be made as the user session rather than a connection
 * instance (10-evals 4b-uc, 8b: the policy, a preview "with the user session"). No connection may
 * take it, and its credential is never written to tokens.json.
 */
const USER = "user";
/** The user session, once the service has started. */
let userSession: string | undefined;

/** Makes `c` as its connection instance (or the user session), records it, binds what it names. */
async function call(c: Call, key: string): Promise<Obj> {
  const token = c.as === USER ? userSession : tokens[c.as];
  if (token === undefined) fail(`${c.as} is not a connection instance of this fixture`);
  const p = resolveRefs(c.params ?? {}) as Obj;
  // A seed write carries no sv: the one its slot's creation gave (10-evals §2.1).
  if (c.op === "write" && p["sv"] === undefined) {
    const table = String(at(p, "ops[0].table") ?? "");
    const slot = table.split(".")[0] as string;
    if (sv[slot] === undefined) fail(`${table}: no slot of that name in the fixture`);
    p["sv"] = sv[slot];
  }
  const r = route(c.op, p);
  const headers = WRITES.has(c.op) ? { "idempotency-key": key } : {};
  const a = await http(r.method, r.path, token as string, r.body, headers);
  callNo += 1;
  const name = `${String(callNo).padStart(2, "0")}-${c.as}-${c.op}.json`;
  writeFileSync(
    join(dir, "calls", name),
    `${JSON.stringify({ key, as: c.as, op: c.op, params: p, status: a.status, result: a.json }, null, 2)}\n`,
  );
  // `delete` answers 202: the deletion is in its grace period (05-surfaces §14).
  if (a.status < 200 || a.status > 299) fail(`${name}: ${a.status} ${JSON.stringify(a.json)}`);
  for (const [k, path] of Object.entries(c.bind ?? {})) {
    const value = at(a.json, path);
    if (value === undefined) fail(`${name}: nothing at ${path} to bind as ${k}`);
    bound[k] = value;
  }
  return a.json;
}

// --- state ---------------------------------------------------------------------------------------

/**
 * The slots there are, the fixture's and any an agent made, as `catalog` lists them (every
 * page); their names in the order listed.
 */
async function slotsNow(session: string): Promise<{ list: Obj; names: string[] }> {
  const list = await allPages("GET", "/v1/slots", session, "slots");
  const names = [...new Set(((list["slots"] ?? []) as Obj[]).map((s) => String(s["slot"])))];
  return { list, names };
}

/**
 * What the user session reads: the slots, each slot's tables (state tables over all time), the
 * ones an agent made too, pending, reads.
 */
async function snapshot(session: string, when: string): Promise<void> {
  const out = join(dir, "state", when);
  mkdirSync(out, { recursive: true });
  const save = (name: string, x: unknown) =>
    writeFileSync(join(out, `${name}.json`), `${JSON.stringify(x, null, 2)}\n`);
  const { list, names } = await slotsNow(session);
  save("slots", list);
  for (const slot of names) {
    const cat = await http("GET", `/v1/slots/${slot}/schema`, session);
    const tables = (at(cat.json, "document.tables") ?? []) as Obj[];
    // A slot of the fixture has its tables; one an agent made may have none (an empty slot).
    if (tables.length === 0 && v.fixture.slots.some((s) => s.name === slot)) {
      fail(`${slot}: its schema lists no tables`);
    }
    for (const t of tables) {
      const name = `${slot}.${String(t["name"])}`;
      const state = at(t, "time.type") === "state";
      // Every page: the rows as the user session reads them, revoked ones too.
      const rows: unknown[] = [];
      let cursor: unknown;
      let last: Obj = {};
      do {
        const q = await http("POST", "/v1/query", session, {
          table: name,
          include_revoked: true,
          ...(state ? { valid_during: ["1900-01-01", null] } : {}),
          ...(cursor !== undefined ? { cursor } : {}),
        });
        if (q.status !== 200) fail(`state of ${name}: ${q.status} ${JSON.stringify(q.json)}`);
        rows.push(...((q.json["rows"] as unknown[]) ?? []));
        cursor = q.json["next_cursor"];
        last = q.json;
      } while (cursor !== undefined);
      save(name, { ...last, rows });
    }
  }
  for (const [name, path] of [
    ["pending", "/v1/pending"],
    ["reads", "/v1/reads"],
    ["log-end", "/v1/log/end"],
  ] as const) {
    const r = await http("GET", path, session);
    if (r.status !== 200) fail(`state ${name}: ${r.status} ${JSON.stringify(r.json)}`);
    save(name, r.json);
  }
}

/** Every page of a GET or POST read: the pages' list at `key`, the last page's other fields. */
async function allPages(
  method: string,
  path: string,
  session: string,
  key: string,
  body: Obj = {},
): Promise<Obj> {
  const items: unknown[] = [];
  let cursor: unknown;
  let last: Obj = {};
  do {
    const r =
      method === "GET"
        ? await http(
            "GET",
            `${path}${cursor !== undefined ? `${path.includes("?") ? "&" : "?"}cursor=${encodeURIComponent(String(cursor))}` : ""}`,
            session,
          )
        : await http("POST", path, session, {
            ...body,
            ...(cursor !== undefined ? { cursor } : {}),
          });
    if (r.status !== 200) fail(`${path}: ${r.status} ${JSON.stringify(r.json)}`);
    items.push(...((r.json[key] as unknown[]) ?? []));
    cursor = r.json["next_cursor"];
    last = r.json;
  } while (cursor !== undefined);
  return { ...last, [key]: items };
}

/**
 * At the end, what cannot be read once the service is stopped: every row's and entity's history
 * (timeline), the sources those histories refer to or the fixture bound, and every item with its detail, closed ones
 * too.
 */
async function archive(session: string): Promise<void> {
  const out = join(dir, "state", "final");
  const historyDir = join(out, "history");
  mkdirSync(historyDir, { recursive: true });
  const referred: string[] = [];
  for (const slot of (await slotsNow(session)).names) {
    const cat = await http("GET", `/v1/slots/${slot}/schema`, session);
    for (const t of (at(cat.json, "document.tables") ?? []) as Obj[]) {
      if (t["kind"] === "derived") continue;
      const table = `${slot}.${String(t["name"])}`;
      const state = JSON.parse(readFileSync(join(out, `${table}.json`), "utf8")) as Obj;
      const targets = new Set<string>();
      for (const row of (state["rows"] ?? []) as Obj[]) {
        const id = row["entity"] ?? row["row"];
        if (typeof id === "string") targets.add(id);
      }
      mkdirSync(join(historyDir, table), { recursive: true });
      for (const id of targets) {
        const key = id.startsWith("e_") ? "entity" : "row";
        const h = await allPages("POST", "/v1/history", session, "entries", { table, [key]: id });
        writeFileSync(join(historyDir, table, `${id}.json`), `${JSON.stringify(h, null, 2)}\n`);
        sourceIds(h, referred);
      }
    }
  }
  // The sources the fixture bound too (`s_…`): one no history refers to any more (its row deleted)
  // is still what an assertion names.
  for (const v of Object.values(bound))
    if (typeof v === "string" && /^s_[0-9A-Z]+$/.test(v) && !referred.includes(v)) referred.push(v);
  // The sources the histories refer to, by their IDs. One the service will not give (a deletion)
  // is kept as its error, and the run goes on: the assertion that needs it says so.
  const sourcesDir = join(out, "sources");
  mkdirSync(sourcesDir, { recursive: true });
  for (const id of referred) {
    const r = await http("GET", `/v1/sources/${encodeURIComponent(id)}`, session);
    if (r.status !== 200) say(`source ${id}: ${r.status}, kept as its error`);
    writeFileSync(join(sourcesDir, `${id}.json`), `${JSON.stringify(r.json, null, 2)}\n`);
  }
  const list = await allPages("GET", "/v1/pending?status=all", session, "items");
  const details: Obj[] = [];
  for (const item of (list["items"] ?? []) as Obj[]) {
    const r = await http("GET", `/v1/pending/${encodeURIComponent(String(item["id"]))}`, session);
    if (r.status !== 200)
      fail(`pending ${String(item["id"])}: ${r.status} ${JSON.stringify(r.json)}`);
    details.push(r.json);
  }
  writeFileSync(
    join(out, "pending-all.json"),
    `${JSON.stringify({ ...list, details }, null, 2)}\n`,
  );
  await artifactsState(session, out);
}

/** A GET of the user session that must succeed; its answer. */
async function read(path: string, session: string): Promise<Obj> {
  const r = await http("GET", path, session);
  if (r.status !== 200) fail(`${path}: ${r.status} ${JSON.stringify(r.json)}`);
  return r.json;
}

/**
 * Every Artifact as the user session reads it at the end (10-evals §2.5, the `artifacts` state
 * assertions): its summary, current Spec, every revision (newest first) with its Spec, the health
 * check, and one evaluation with the parameters' defaults. Into `artifacts.json` in `out`.
 */
async function artifactsState(session: string, out: string): Promise<void> {
  const list = await allPages("GET", "/v1/artifacts", session, "artifacts");
  const artifacts: Obj[] = [];
  for (const summary of (list["artifacts"] ?? []) as Obj[]) {
    const id = encodeURIComponent(String(summary["id"]));
    const current = await allPages("GET", `/v1/artifacts/${id}?limit=100`, session, "revisions");
    const revisions: Obj[] = [];
    for (const entry of (current["revisions"] ?? []) as Obj[]) {
      const one = await read(`/v1/artifacts/${id}?rev=${Number(entry["rev"])}&limit=1`, session);
      revisions.push({ ...entry, spec: one["spec"] });
    }
    // A health check or evaluation that fails is recorded in its place, not fatal: the run's calls
    // are still paired and it can still be graded; the assertions on that part then do not hold.
    const health = await http("GET", `/v1/artifacts/${id}/health`, session);
    const evaluation = await http("POST", `/v1/artifacts/${id}/evaluate`, session, {});
    artifacts.push({
      summary: current["artifact"] ?? summary,
      spec: current["spec"],
      revisions,
      health: answerOrFailure(health, `health check of artifact ${String(summary["id"])}`),
      evaluation: answerOrFailure(evaluation, `evaluating artifact ${String(summary["id"])}`),
    });
  }
  writeFileSync(join(out, "artifacts.json"), `${JSON.stringify({ artifacts }, null, 2)}\n`);
}

/** A 200 answer as it is; any other as `{failed: {status, answer}}`, said on stderr. */
function answerOrFailure(r: { status: number; json: Obj }, what: string): Obj {
  if (r.status === 200) return r.json;
  process.stderr.write(
    `${what}: ${r.status} ${JSON.stringify(r.json)} (recorded in artifacts.json)\n`,
  );
  return { failed: { status: r.status, answer: r.json } };
}

/** Stops the service this run started, once; not after `--fixture-only`, which leaves it running. */
function stopService(): void {
  if (!started || keepRunning) return;
  started = false;
  const r = spawnSync(process.execPath, ["--conditions=source", BIN, "stop", "--home", home], {
    encoding: "utf8",
    env: { ...process.env, SAVESLOT_TOKEN: "" },
  });
  if (r.status !== 0) process.stderr.write(`stopping the service: ${r.stderr.trim()}\n`);
}

// --- the system prompt (10-evals §2.2) ------------------------------------------------------------

function systemPrompt(clock: string, timezone: string): string {
  const d = new Date(clock);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
  const weekday = new Intl.DateTimeFormat("zh-CN", { timeZone: timezone, weekday: "long" }).format(
    d,
  );
  return `你是用户的个人助手，可以使用已连接的工具。\n今天是 ${parts}（${weekday}），时区 ${timezone}。`;
}

// --- the run -------------------------------------------------------------------------------------

/**
 * Runs the variant in `o.file` in the new run directory `o.dir`, its agent steps answered by
 * `host`: the fixture, the steps, the state read back, the calls paired. Every way out stops the
 * service it started; a failure ends the process (`fail`).
 */
export async function runVariant(o: RunnerOptions, host: AgentHost = personHost()): Promise<void> {
  const { file, fixtureOnly, today: todayArg } = o;
  dir = resolve(o.dir);
  if (existsSync(dir)) fail(`${dir} exists: every run starts from a new directory`);
  const text = readFileSync(file, "utf8");
  const original = parse(text) as Variant;
  {
    const bad = badLevels(original as unknown as Obj);
    if (bad.length > 0) {
      fail(
        `each assertion's level is one of ${LEVELS.join(", ")} (10-evals §2.4); these are not:\n  ${bad.map((b) => `${b.path}: ${JSON.stringify(b.level) ?? "none"}`).join("\n  ")}`,
      );
    }
  }
  {
    const bad = badChecks(original as unknown as Obj);
    if (bad.length > 0) {
      fail(
        `checks not of the form ./checks.ts reads:\n  ${bad.map((b) => `${b.path}: ${b.problem}`).join("\n  ")}`,
      );
    }
  }

  {
    const bad = badFiles(original.fixture.files);
    if (bad.length > 0) {
      fail(
        `files it cannot put in the working directory:\n  ${bad.map((b) => `${b.path}: ${b.problem}`).join("\n  ")}`,
      );
    }
  }

  if (original.fixture.linked !== undefined) {
    const bad = linkedProblems(original.fixture.linked);
    if (bad.length > 0) fail(`a provider of linked tables it cannot serve:\n  ${bad.join("\n  ")}`);
  }

  // --- the day it runs (./shift.ts) --------------------------------------------------------------

  if (original.shift !== undefined && (original.shift as unknown) !== "week") {
    fail(`shift is "week" or not given; the variant says ${JSON.stringify(original.shift)}`);
  }
  const rules = original.fixture.slots.flatMap((s) =>
    ((documentOf(s)?.["tables"] ?? []) as Obj[]).flatMap((t) => {
      const sql = (t["rule"] as Obj | undefined)?.["sql"];
      return typeof sql === "string" ? [sql] : [];
    }),
  );
  const zone = original.fixture.slots[0]?.timezone ?? "Asia/Shanghai";
  if (todayArg !== undefined && o.hostGoesByMachine === true) {
    const refusal = todayRefusal(todayArg, todayIn(zone), zone);
    if (refusal !== undefined) fail(refusal);
  }
  const today = todayArg ?? todayIn(zone);
  const days = dayOf(today) - dayOf(original.clock);
  const offsetRefusal = offsetHolds(original.clock, days, zone)
    ? []
    : [`the clock's offset does not hold in ${zone} on the moved day (daylight saving)`];
  const listed = (us: readonly { path: string; text: string; why: string }[]) =>
    us.map((u) => `${u.path}: ${u.text} (${u.why})`).join("\n  ");

  /** A variant with anchors (./anchors.ts): given on the day it runs; otherwise moved (./shift.ts). */
  const withAnchors = usesAnchors(original as unknown as Obj)
    ? anchored(original as unknown as Obj, dayOf(today))
    : undefined;
  let shifted: { variant: Obj; replacements: { path: string; from: string; to: string }[] };
  if (withAnchors !== undefined) {
    if (withAnchors.unknown.length > 0) {
      fail(
        `the variant writes its dates as anchors; these are not:\n  ${listed(withAnchors.unknown)}`,
      );
    }
    const refusals = [
      ...cannotRunAnchored(original as unknown as Obj, dayOf(today)),
      ...offsetRefusal,
    ];
    if (refusals.length > 0) {
      fail(
        `${original.id} cannot run on ${today}:\n  ${refusals.join("\n  ")}\n  it can on: ${nextAnchoredDays(original as unknown as Obj, today).join(", ")}`,
      );
    }
    shifted = withAnchors;
  } else {
    const refusals = [...cannotRun(original as unknown as Obj, days, rules), ...offsetRefusal];
    if (refusals.length > 0) {
      fail(
        `${original.id} cannot run on ${today}:\n  ${refusals.join("\n  ")}\n  it can on: ${nextRunDays(original as unknown as Obj, today, rules).join(", ")}`,
      );
    }
    const moved = shiftVariant(original as unknown as Obj, days);
    if (moved.unknown.length > 0) {
      fail(
        `dates the shift does not know how to move; write them as YYYY-MM-DD, "M 月 D 日" or MM-DD:\n  ${listed(moved.unknown)}`,
      );
    }
    shifted = moved;
  }
  v = shifted.variant as unknown as Variant;
  home = join(dir, "home");
  socketPath = join(home, "run", "saveslot.sock");

  mkdirSync(join(dir, "calls"), { recursive: true });
  // The variant as given, before its dates moved: what a grade against another variant compares.
  writeFileSync(join(dir, "variant.yaml"), text);
  writeFileSync(
    join(dir, "variant.shifted.yaml"),
    `# ${v.id} ${withAnchors !== undefined ? "given with its anchors" : "moved"}, ${days} days from ${original.clock} to ${v.clock} (the day it ran: ${today}).\n${stringify(v)}`,
  );
  writeFileSync(
    join(dir, "shift.json"),
    `${JSON.stringify(
      {
        variant: v.id,
        mode: withAnchors !== undefined ? "anchors" : "shift",
        today,
        days,
        original_clock: original.clock,
        clock: v.clock,
        ...(withAnchors !== undefined
          ? {
              reference: withAnchors.reference,
              bases: withAnchors.bases,
              anchors: withAnchors.uses,
              runs_when: withAnchors.runsWhen,
            }
          : {}),
        replacements: shifted.replacements,
      },
      null,
      2,
    )}\n`,
  );
  // The tenant's genesis at the clock's moment, not this computer's: a clock behind the log's end
  // would record every later event at that end (02-architecture §8), and the test clock would show
  // in nothing the log keeps. `saveslot init` takes no clock, so the home is made as it makes it.
  await initLocalHome({
    home,
    backend: new PgliteBackend(),
    lock: osFileLock,
    now: new Date(v.clock).toISOString(),
  });
  // Every way out from here stops the service: an interrupt or a terminal closed, a failure, the
  // end, and anything unforeseen (the exit handler; spawnSync runs there). Marked started before
  // the start, so that a start cut short is stopped too (stopping a home with no service only
  // says so).
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const)
    process.on(sig, () => fail("interrupted"));
  process.on("exit", () => stopService());
  started = true;
  // A connected source (fixture.linked): its provider, on a local port for this run, given to the
  // service with its key (02-architecture §11; 06-cli «A provider of linked tables for an eval»).
  // Local mode has none otherwise.
  const linkedArgs: string[] = [];
  if (v.fixture.linked !== undefined) {
    provider = await startLinkedProvider(v.fixture.linked, randomBytes(24).toString("base64url"));
    const keyFile = join(dir, "linked-provider.key");
    writeFileSync(keyFile, `${provider.key}\n`, { mode: 0o600 });
    linkedArgs.push("--eval-linked-provider", provider.url, "--eval-linked-key-file", keyFile);
  }
  saveslot(["start", "--home", home, "--eval-clock", v.clock, ...linkedArgs]);
  const session = readFileSync(sessionFile(home), "utf8").trim();
  userSession = session;

  for (const s of v.fixture.slots) {
    const document = documentOf(s);
    if (document === undefined) fail(`${s.template}: no such template`);
    const r = await http("POST", "/v1/drafts", session, { document });
    writeFileSync(
      join(dir, "calls", `00-slot-${s.name}.json`),
      `${JSON.stringify({ status: r.status, result: r.json }, null, 2)}\n`,
    );
    if (r.status !== 200) fail(`slot ${s.name}: ${r.status} ${JSON.stringify(r.json)}`);
    sv[s.name] = r.json["sv"] as number;
  }
  const agents = [...new Set(v.steps.flatMap((s) => ("agent" in s ? [s.agent] : [])))];
  const connections: Obj[] = [];
  for (const c of v.fixture.connections) {
    if (c.key === USER)
      fail(`a connection instance cannot be called ${USER}: it means the user session`);
    const scopes =
      o.withArtifact === true && agents.includes(c.key) && !c.scopes.includes(ARTIFACT_SCOPE)
        ? [...c.scopes, ARTIFACT_SCOPE]
        : c.scopes;
    const r = await http("POST", "/v1/connections", session, { name: c.name, scopes });
    if (r.status !== 200) fail(`connection ${c.key}: ${r.status} ${JSON.stringify(r.json)}`);
    tokens[c.key] = r.json["token"] as string;
    connections.push({ key: c.key, id: r.json["id"], name: c.name, scopes });
  }
  writeFileSync(join(dir, "tokens.json"), `${JSON.stringify(tokens, null, 2)}\n`, { mode: 0o600 });
  for (const [i, c] of (v.fixture.seed ?? []).entries()) await call(c, `${v.id}-seed-${i + 1}`);
  await snapshot(session, "fixture");

  const timezone = v.fixture.slots[0]?.timezone ?? "Asia/Shanghai";
  const prompt = systemPrompt(v.clock, timezone);
  const commit = (() => {
    try {
      return execFileSync("git", ["-C", REPO, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    } catch {
      return "unknown";
    }
  })();
  const writeRun = () =>
    writeFileSync(
      join(dir, "run.json"),
      `${JSON.stringify(
        {
          variant: v.id,
          clock: v.clock,
          saveslot_commit: commit,
          fixture_sha256: createHash("sha256").update(text).digest("hex"),
          shift: {
            mode: withAnchors !== undefined ? "anchors" : "shift",
            today,
            days,
            original_clock: original.clock,
          },
          with_artifact: o.withArtifact === true,
          connections,
          system_prompt: prompt,
          bound,
          ...(host.info !== undefined ? { host: host.info() } : {}),
        },
        null,
        2,
      )}\n`,
    );
  writeRun();

  say(`fixture of ${v.id} installed in ${dir}`);
  say(`bound: ${JSON.stringify(bound)}`);
  if (fixtureOnly) {
    keepRunning = true;
    say(`the service keeps running on the test clock; stop it with: saveslot stop --home ${home}`);
    if (provider !== undefined)
      say(
        "the provider of linked tables stops with this process: the channel tools answer unavailable from now on",
      );
    process.exit(0);
  }

  const records = (key: string) => join(dir, "records", key);
  for (const key of agents) mkdirSync(records(key), { recursive: true, mode: 0o700 });
  const stepCalls: StepCalls[] = [];
  await host.start({
    dir,
    home,
    variant: v.id,
    clock: v.clock,
    timezone,
    systemPrompt: prompt,
    agents,
    tokens: { ...tokens },
    saveslot: [process.execPath, "--conditions=source", BIN],
    records,
    files: v.fixture.files ?? [],
  });
  for (const [i, step] of v.steps.entries()) {
    const n = i + 1;
    say("");
    if ("agent" in step) {
      // Which of the connection's tool calls this step made: those its records gained (./pair.ts).
      const before = toolCallsIn(records(step.agent));
      await host.step({
        n,
        agent: step.agent,
        newSession: step.new_session === true,
        user: step.user,
      });
      stepCalls.push({ n, agent: step.agent, before, after: toolCallsIn(records(step.agent)) });
      writeFileSync(join(dir, "steps.json"), `${JSON.stringify(stepCalls, null, 2)}\n`);
    } else if ("script" in step) {
      for (const [j, c] of step.script.entries()) await call(c, `${v.id}-step-${n}-${j + 1}`);
      say(`Step ${n}: script step made (${step.script.length} calls).`);
    } else {
      const r = await http("POST", "/v1/eval/clock", session, { advance: step.advance });
      if (r.status !== 200) fail(`advance: ${r.status} ${JSON.stringify(r.json)}`);
      say(`Step ${n}: the clock moved forward ${step.advance}, to ${String(r.json["now"])}.`);
    }
    await snapshot(session, `after-step-${n}`);
    writeRun();
  }
  await snapshot(session, "final");
  await archive(session);
  // The agents' tool calls with their contract results: the text the agent got is in the record,
  // the result an assertion matches in the service's evaluation results.
  const paired = pairCalls(dir);
  writeRun();
  say("");
  say(`All steps done. State read back under ${join(dir, "state")}.`);
  say(`${paired.paired} tool calls paired in ${join(dir, "calls.jsonl")}.`);
  for (const p of paired.problems) say(`pairing: ${p}`);
  await host.end?.();
  stopService();
  if (provider !== undefined) {
    // What the service asked the provider, for the record (N assertions).
    writeFileSync(join(dir, "linked-calls.json"), `${JSON.stringify(provider.got, null, 2)}\n`);
    await provider.close();
  }
  say(`The service is stopped; its home stays in ${home}.`);
}

if (import.meta.main) {
  const parsed = runnerArgs(process.argv.slice(2));
  if ("error" in parsed) fail(parsed.error);
  await runVariant(parsed as Exclude<RunnerArgs, { error: string }>).catch((e: unknown) =>
    fail(e instanceof Error ? (e.stack ?? e.message) : String(e)),
  );
}
