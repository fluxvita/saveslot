// The CLI's commands (docs/zh-CN/spec/06-cli.md §4, §6): the global options, the credential, the
// client, a command, its output and its exit code. The entry package hands every command but the
// service ones (`init`, `start`, `stop`, `status`, `config`, `mcp`) to `run`.
//
// - Global options: `--json` (the contract's result as JSON on stdout; an error as
//   `{"error": …}`), `--limit` / `--cursor` (paging, for the commands that page),
//   `--untrusted-tags auto|always|never` (06 §6.4), `--profile <name>` (the profile this command
//   uses; `saveslot profile use` sets the default; a name not of the form is a usage error, 2).
//   `--home <dir>`: the home, default `~/.saveslot` (06 §4).
// - The credential: `SAVESLOT_TOKEN` when set, otherwise the user session (the client's rules).
// - The socket: the home's, `run/saveslot.sock` (06 §8.1); no variable or option changes it.
// - Human text on stdout; errors, with the next step, on stderr (06 §6.3).

import { readFile, writeFile } from "node:fs/promises";
import { homedir, hostname, constants as osConstants } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  type ActivityFeedResult,
  type ActivityPosition,
  ALL_TOOLS,
  type ArtifactPatchOp,
  type ArtifactSpec,
  type AsOfResult,
  AUTO_APPLY_CLASSES,
  addProfile,
  type CatalogTables,
  type ChangesResult,
  CLOUD_SERVER,
  type Client,
  type Connection,
  ContractCallError,
  CredentialError,
  createClient,
  errorNamedBack,
  ITEM_STATUSES,
  ITEM_TYPES,
  JsonText,
  NOT_IN_THIS_VERSION,
  type PendingDetailResult,
  PROFILE_NAME,
  profileServer,
  readProfiles,
  renderAgentRules,
  resolveCredential,
  resolveProfileCredential,
  type TimelineResult,
  ToolArgumentError,
  TransportError,
  useProfile,
  type WriteToolName,
  writeToolCall,
} from "@fluxvita/saveslot-client";
import { approve } from "./approve.ts";
import { openWithPlatform } from "./browser.ts";
import {
  APPLIES,
  addCommand,
  appliedWhy,
  createsSlots,
  DEFAULT_SCOPES,
  entryMayGo,
  entryPath,
  HOSTS,
  type Host,
  issueAndAdd,
  issueChecked,
  LOGIN_TIMEOUT_MS,
  mcpUrl,
  onPath,
  parseScopes,
  parseSlots,
  remoteAddCommand,
  remoteLoginCommand,
  revokeQuietly,
  runHostCommand,
  runInteractiveHostCommand,
  writes,
} from "./connect.ts";
import { describeError, timezoneHint } from "./errors.ts";
import {
  applyFinish,
  codexHomeNote,
  type FinishPlan,
  finishAsks,
  finishNotDone,
  finishShown,
  planFinish,
  type SkillSource,
  skillRefusal,
} from "./finish.ts";
import { applyRemove, hostFilePath, isWritableHost, lineDiff, planRemove } from "./host-file.ts";
import { isOfficialId, officialSkillFiles, SkillAnswerBad } from "./official-skill.ts";
import { activityLine, activityList, activityTables, positionWord } from "./render/activity.ts";
import {
  logVerified,
  periodsCovered,
  readsList,
  valuesRepaired,
  valuesToRepair,
  verifyFound,
} from "./render/admin.ts";
import { channelsText } from "./render/channels.ts";
import {
  alreadyLines,
  appliedLines,
  connectFinish,
  connectionLine,
  connectionsList,
  hostSetup,
  rangeChangeLines,
  rangeLine,
  remoteSetup,
  renamedLines,
  revokedLines,
  selfcheckLine,
  setupShowable,
  slotRemovedLines,
  snippetLines,
  snippetPrompt,
} from "./render/connections.ts";
import { slotDeletionsList } from "./render/deletion.ts";
import { pendingDetail, pendingList, resolveResult } from "./render/pending.ts";
import { policyShown } from "./render/policy.ts";
import {
  asOfResult,
  changesResult,
  lookupResult,
  queryResult,
  sqlResult,
  timelineResult,
} from "./render/reads.ts";
import {
  catalogList,
  catalogTables,
  schemaTemplates,
  slotChanged,
  slotCreated,
  warningsAndNotices,
} from "./render/results.ts";
import { skillsText } from "./render/skills.ts";
import { sourceDetail, sourcesList } from "./render/sources.ts";
import {
  type Boundary,
  code,
  id,
  type Line,
  pasteLines,
  profile,
  name as profileName,
  render,
  shellLine,
  t,
  untrusted,
  words,
} from "./render/text.ts";
import { writeReceipt } from "./render/writes.ts";
import { sharesCommand, unpublishCommand, unshareCommand } from "./sharing.ts";
import {
  applyInstall,
  applyUninstall,
  type InstallPlan,
  isSkillHost,
  planInstallOf,
  planUninstall,
  SkillChanged,
  type SkillHost,
  skillTarget,
  writeSkillOut,
} from "./skill.ts";
import { TEMPLATES, templateDocument } from "./templates.ts";
import { hostText, type Static, TEXTS } from "./texts.ts";

/** The options some commands have; any other command given one is a usage error. */
const OWN_OPTIONS = {
  print: { type: "boolean" },
  skill: { type: "string" },
  template: { type: "string", multiple: true },
  file: { type: "string" },
  timezone: { type: "string" },
  tables: { type: "string" },
  where: { type: "string", multiple: true },
  "where-json": { type: "string", multiple: true },
  candidate: { type: "string" },
  "item-ver": { type: "string" },
  note: { type: "string" },
  "evidence-json": { type: "string" },
  yes: { type: "boolean" },
  // `slot delete`, `deletion apply`: no grace period (`immediate`); `slot delete`: the preview only.
  now: { type: "boolean" },
  preview: { type: "boolean" },
  slot: { type: "string" },
  after: { type: "string" },
  before: { type: "string" },
  follow: { type: "boolean" },
  "exclude-self": { type: "boolean" },
  "include-principals": { type: "boolean" },
  kind: { type: "string" },
  from: { type: "string" },
  to: { type: "string" },
  type: { type: "string" },
  status: { type: "string" },
  // `deletion list`: a whole-slot deletion's state.
  state: { type: "string" },
  connection: { type: "string" },
  since: { type: "string" },
  "per-connection": { type: "string" },
  until: { type: "string" },
  order: { type: "string", multiple: true },
  fields: { type: "string" },
  "valid-at": { type: "string" },
  "valid-during": { type: "string" },
  "include-revoked": { type: "boolean" },
  detail: { type: "string" },
  "as-of": { type: "string" },
  "as-of-read": { type: "string" },
  key: { type: "string", multiple: true },
  sources: { type: "boolean" },
  name: { type: "string" },
  scope: { type: "string", multiple: true },
  slots: { type: "string" },
  apply: { type: "boolean" },
  lang: { type: "string" },
  host: { type: "string", multiple: true },
  param: { type: "string", multiple: true },
  rev: { type: "string" },
  eval: { type: "boolean" },
  id: { type: "string" },
  "base-rev": { type: "string" },
  acceptance: { type: "string" },
  patch: { type: "string" },
  "max-rows": { type: "string" },
  period: { type: "string" },
  "group-by": { type: "string" },
  rows: { type: "string" },
  at: { type: "string" },
  output: { type: "string", short: "o" },
  "after-seq": { type: "string" },
  "include-pending-deletion": { type: "boolean" },
  encrypt: { type: "boolean" },
  reject: { type: "boolean" },
  "reject-all": { type: "boolean" },
  "passphrase-file": { type: "string" },
  force: { type: "boolean" },
  server: { type: "string" },
  device: { type: "boolean" },
  allow: { type: "string", multiple: true },
  deny: { type: "string", multiple: true },
  "undo-revoke-others": { type: "string" },
  "schema-changes": { type: "string" },
  add: { type: "string", multiple: true },
  remove: { type: "string", multiple: true },
  all: { type: "boolean" },
  source: { type: "string", multiple: true },
  args: { type: "string" },
  write: { type: "boolean" },
  // `verify`: put right the values it lists.
  repair: { type: "boolean" },
  covered: { type: "boolean" },
  path: { type: "boolean" },
  out: { type: "string" },
} as const;
type OwnValue = string | string[] | boolean;
/** An option the parser knows: a command cannot take one that is not in the list above. */
type OwnOption = keyof typeof OWN_OPTIONS;

/** A command's own option: a string; repeated ones as a list; flags as true. */
const ownString = (o: Options, k: string): string | undefined =>
  typeof o.own[k] === "string" ? (o.own[k] as string) : undefined;
const ownList = (o: Options, k: string): string[] =>
  Array.isArray(o.own[k]) ? (o.own[k] as string[]) : [];
const ownFlag = (o: Options, k: string): boolean => o.own[k] === true;

import {
  type DeleteIO,
  type DeletePage,
  deleteApply,
  deleteBySources,
  deleteCancel,
  deletePreview,
  deletionStatus,
  ITEM_ID,
  slotDelete,
} from "./delete.ts";
import { exportCommand } from "./export.ts";
import type { Terminal } from "./export-crypto.ts";
import { importCommand } from "./import.ts";
import {
  LoginEnded,
  profileCredentialsFile,
  profileFor,
  type SignInTesting,
  signIn,
} from "./login.ts";
import { signOut } from "./logout.ts";
import { allConnections, allSlots, everyPage } from "./pages.ts";
import {
  artifactBlocks,
  artifactDeleted,
  artifactDeletePreview,
  artifactGot,
  artifactHealth,
  artifactList,
  artifactsReferencing,
  artifactWritten,
} from "./render/artifacts.ts";
import { type SetupServices, STOP_SIGNALS, type StopSignal, setup } from "./setup.ts";
import { jsonText } from "./untrusted.ts";
import { Failed, NotDone, UsageError } from "./usage.ts";
import { type FieldInfo, foldName, parseCondition, parseConditionsJson } from "./where.ts";

export interface CliIO {
  /** Writes to stdout; a promise of false when it could not be written (stdout closed). */
  readonly out: (text: string) => unknown;
  readonly err: (text: string) => void;
  /** Whether stdout and stderr are terminals. */
  readonly stdoutIsTTY: boolean;
  readonly stderrIsTTY: boolean;
  /** Raw bytes to stdout, for what is not text (an export, an age file); false when not written. */
  readonly outBytes?: (bytes: Uint8Array) => Promise<unknown>;
  /** Tests only: the controlling terminal a passphrase is asked on (`/dev/tty` otherwise). */
  readonly terminal?: () => Terminal | undefined;
  /** Whether stdin is a terminal: only then does a command ask (06 §5.4). */
  readonly stdinIsTTY?: boolean;
  /** Writes `prompt` to stderr and reads one line from stdin; undefined when stdin ends. */
  readonly ask?: (prompt: string) => Promise<string | undefined>;
  /** The path this program was started by, absolute, links kept (`connect` puts it in commands). */
  readonly entry?: string;
  /** saveslot's skill in this installation, and this saveslot's version (06 §3.5). */
  readonly skill?: SkillSource;
  /** This saveslot's version, for the first and the end line of `help agent` and `skill` (06 §3.5). */
  readonly version?: string;
  /** Tests only: how long `connect --apply` lets the host's command run (60 s otherwise). */
  readonly hostTimeoutMs?: number;
  /** Tests only: stands in for login's `signIn` (./login.ts) where `setup --profile` signs in. */
  readonly signIn?: typeof signIn;
  /** Tests only: how long `setup` lets a host's `--version` run (5 s otherwise). */
  readonly versionTimeoutMs?: number;
  /** Tests only: how long `setup` lets a host's look-up (`mcp get saveslot`) run (5 s otherwise). */
  readonly lookupTimeoutMs?: number;
  /** Tests only: the platform `setup` takes this one for. */
  readonly platform?: NodeJS.Platform;
  /** Tests only: this computer's name, as `setup` names instances after it. */
  readonly hostname?: string;
  /** Tests only: how `setup` hears of SIGINT and SIGTERM (the process's own otherwise). */
  readonly watchSignals?: (on: (signal: StopSignal) => void) => () => void;
  /** Tests only: stands in for the browser `open` shows the viewer in (./browser.ts otherwise). */
  readonly openBrowser?: (url: string) => Promise<boolean>;
  /** Tests only: `login`'s stand-ins for the browser, the clock and the waits (./login.ts). */
  readonly signInTesting?: SignInTesting;
  /** Tests only: stdin's whole text, for `--args -` (process.stdin otherwise). */
  readonly readStdin?: () => Promise<string>;
}

interface Options {
  readonly json: boolean;
  readonly limit: number | undefined;
  readonly cursor: string | undefined;
  readonly tags: "auto" | "always" | "never";
  readonly home: string;
  /** The positionals after the command's words. */
  readonly args: readonly string[];
  /** The command's own options, as given. */
  readonly own: Readonly<Record<string, OwnValue | undefined>>;
  /** The service's side, for `setup` (the entry package hands it in). */
  readonly services: SetupServices | undefined;
  /** `--profile` as given; not given: the profile in use (`profiles.json`, 06 §2). */
  readonly profile: string | undefined;
}

/** The server of the profile a command runs with; undefined for `local`, the local service. */
async function serverOf(o: Options): Promise<string | undefined> {
  return profileServer(o.home, o.profile ?? (await readProfiles(o.home)).current);
}

/** What a command gives: a result to write, as text and as JSON, and its exit code (default 0). */
interface Output {
  readonly json: unknown;
  /** Nothing on stdout when there are none (and no --json). */
  readonly lines: Line[];
  /** Lines for stderr, written before stdout's. */
  readonly errLines?: Line[];
  /** When stdout could not be written: what to do about it, and what to say on stderr then. */
  readonly unwritten?: () => Promise<Line[]>;
  readonly exit?: number;
  /** The command wrote its own stdout (a stream): `--json` and `lines` are not written. */
  readonly raw?: true;
  /** Text already in its final form (an MCP tool's, the rules'), written as it is without `--json`. */
  readonly plain?: string;
}

interface Command {
  /** The options of this command besides the global ones (string-valued). */
  readonly options: readonly OwnOption[];
  /**
   * An old spelling (06 §4 «The command list»): the command it runs as, said on stderr before it
   * runs. The next minor version removes it.
   */
  readonly old?: string;
  /**
   * Who may run it (06 §2, §8.3): `user`, only the user session (refused while `SAVESLOT_TOKEN`
   * is set); `connection`, only a connection instance's token (refused without it).
   */
  readonly who?: "user" | "connection";
  readonly run: (o: Options, client: () => Promise<Client>, io: CliIO, env: Env) => Promise<Output>;
  /** What to say when the connection broke after the request went: where to see what happened. */
  readonly whenBroken?: Static;
  /** A line to add to an error this command knows the cause of, from its own options. */
  readonly hint?: (e: ContractCallError, o: Options) => Static | undefined;
  /** Its ops are records (`record upsert`): its errors name them so (05 §6). */
  readonly records?: true;
}
/** A position as the options take it (06 §4.7): `<seq>:<restore_count>`, or for `--after` `end`. */
function positionArg(v: string, end: boolean): ActivityPosition | "end" {
  if (end && v === "end") return v;
  const m = /^(0|[1-9][0-9]{0,15}):(0|[1-9][0-9]{0,8})$/.exec(v);
  if (m === null || !Number.isSafeInteger(Number(m[1])))
    throw new UsageError(TEXTS.activityPosition);
  return { seq: Number(m[1]) as never, restore_count: Number(m[2]) };
}

/** How long `--follow` asks each long poll to wait (06 §4.7). */
const FOLLOW_WAIT_MS = 25_000;

/**
 * `saveslot activity list` (06 §4.7): a page of the feed; with `--follow`, reading on forward with
 * long polls, a line per entry as it comes (with `--json` one NDJSON line, with its position), until
 * stopped. A position a restore or an import invalidated ends it, with exit code 3 and both restore
 * counts on stderr; an error that can be retried is waited out and read on from the same position.
 */
async function activityListCommand(
  o: Options,
  client: () => Promise<Client>,
  io: CliIO,
  env: Env,
): Promise<Output> {
  if (o.args.length > 0) throw new UsageError(TEXTS.activityListArgs);
  const orders = ownList(o, "order");
  if (orders.length > 1 || (orders[0] !== undefined && orders[0] !== "asc" && orders[0] !== "desc"))
    throw new UsageError(TEXTS.activityOrder);
  const order = orders[0] as "asc" | "desc" | undefined;
  const after = ownString(o, "after");
  const before = ownString(o, "before");
  const slot = ownString(o, "slot");
  const follow = ownFlag(o, "follow");
  if (follow && (before !== undefined || order === "desc"))
    throw new UsageError(TEXTS.activityFollowBefore);
  const base = {
    ...(slot !== undefined ? { slot } : {}),
    ...(ownFlag(o, "exclude-self") ? { exclude_actor: "self" as const } : {}),
    ...(ownFlag(o, "include-principals") ? { include_principals: true } : {}),
    ...(o.limit !== undefined ? { limit: o.limit } : {}),
  };
  const c = await client();
  if (!follow) {
    const r = await c.activity({
      ...base,
      ...(order !== undefined ? { order } : {}),
      ...(after !== undefined ? { after: positionArg(after, true) } : {}),
      ...(before !== undefined ? { before: positionArg(before, false) as ActivityPosition } : {}),
    });
    // The feed reads forward by default (04-contract-types `ActivityFeedParams.order`).
    return { json: r, lines: activityList(r, order ?? "asc") };
  }
  // Forward from the position given, or from the end: what comes from now on.
  let position: ActivityPosition | "end" = after !== undefined ? positionArg(after, true) : "end";
  const say = (line: string) => io.out(`${line}\n`);
  const boundary = boundaryFor(io.stdoutIsTTY, o.tags, env);
  for (;;) {
    let r: ActivityFeedResult;
    try {
      r = await c.activity({ ...base, order: "asc", after: position, wait_ms: FOLLOW_WAIT_MS });
    } catch (e) {
      if (!(e instanceof ContractCallError)) throw e;
      const current = e.body["current"] as { seq?: unknown; restore_count?: unknown } | undefined;
      if (e.code === "handle_expired" && e.body["reason"] === "restored" && position !== "end") {
        const now = Number(current?.restore_count);
        const at = positionWord({ seq: Number(current?.seq ?? 0) as never, restore_count: now });
        io.err(`${TEXTS.activityRestored(position.restore_count, now, at)}\n`);
        return { json: undefined, lines: [], raw: true, exit: 3 };
      }
      const retry =
        (e.code === "unavailable" && e.retryAfterMs !== undefined) ||
        (e.code === "rate_limited" &&
          (e.body["reason"] === "busy" || e.body["reason"] === "quota"));
      if (!retry) throw e;
      await new Promise((done) => setTimeout(done, e.retryAfterMs ?? 1_000));
      continue;
    }
    for (const entry of r.entries) {
      const at = { seq: entry.seq, restore_count: r.restore_count };
      await say(
        o.json ? jsonText({ ...entry, position: at }) : render([activityLine(entry)], boundary),
      );
    }
    const moved =
      position === "end" ||
      r.next_position.seq !== position.seq ||
      r.next_position.restore_count !== position.restore_count;
    // A page that moved the position on without an entry (an operation this credential does not
    // see, or the first page from the end): its position alone, so a script that stores the last
    // one reads on from there.
    if (o.json && r.entries.length === 0 && moved)
      await say(jsonText({ position: r.next_position }));
    position = r.next_position;
  }
}

const command = (
  options: readonly OwnOption[],
  run: Command["run"],
  hint?: Command["hint"],
  whenBroken?: Static,
): Command => ({
  options,
  run,
  ...(hint !== undefined ? { hint } : {}),
  ...(whenBroken !== undefined ? { whenBroken } : {}),
});

/** The schema document `slot create` submits: a template's or a file's, named and timed. */
async function documentFor(o: Options): Promise<{ doc: Record<string, unknown>; chosen?: string }> {
  const slot = o.args[0];
  if (slot === undefined || o.args.length > 1) throw new UsageError(TEXTS.slotNameMissing);
  const templates = ownList(o, "template");
  // Repeatable for `setup`; one template makes one slot here.
  if (templates.length > 1) throw new UsageError(TEXTS.optionTwice);
  const template = templates[0];
  const file = ownString(o, "file");
  if ((template === undefined) === (file === undefined)) throw new UsageError(TEXTS.createNeedsOne);
  const given = ownString(o, "timezone");
  if (template !== undefined) {
    const made = templateDocument(template, slot, given);
    if (made === undefined) throw new UsageError(TEXTS.templateUnknown);
    return made;
  }
  let v: unknown;
  try {
    v = JSON.parse(await readFile(resolve(file as string), "utf8"));
  } catch {
    throw new UsageError(TEXTS.fileUnreadable);
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) {
    throw new UsageError(TEXTS.fileUnreadable);
  }
  const doc = v as Record<string, unknown>;
  // The name is the command line's; a new slot has no base version (06 §3 step 4); a file keeps
  // its own time zone unless one is given.
  doc["slot"] = slot;
  doc["base_version"] = null;
  if (given !== undefined) doc["timezone"] = given;
  return { doc };
}

/** Every table of `slot`, from the list level, page after page (at most 200 a page). */
async function tablesOf(c: Client, slot: string): Promise<string[]> {
  return everyPage(async (cursor) => {
    const page = await c.catalog({
      level: "list",
      slot,
      limit: 200,
      ...(cursor !== undefined ? { cursor } : {}),
    });
    return {
      items: page.slots.flatMap((x) => x.tables.map((tb) => tb.table)),
      next: page.next_cursor,
    };
  });
}

/** A table's fields by folded name, with their type and unit, from its catalog. */
async function fieldsOf(c: Client, tableName: string): Promise<Map<string, FieldInfo>> {
  const r = await c.catalog({ level: "table", tables: [tableName] });
  return new Map(
    (r.tables[0]?.fields ?? []).map((f) => [
      foldName(f.name),
      { type: f.type, ...(f.unit !== undefined ? { unit: f.unit } : {}) },
    ]),
  );
}

/**
 * The fields of a table `history` reads: none known when no table has the name now, for it may have
 * been dropped since. A key's values are then sent as written, and the answer is `history`'s own.
 */
async function fieldsThen(c: Client, tableName: string): Promise<Map<string, FieldInfo>> {
  try {
    return await fieldsOf(c, tableName);
  } catch (e) {
    if (e instanceof ContractCallError && e.code === "unknown_table") return new Map();
    throw e;
  }
}

/** `--key field=value` (repeatable): a state table's entity key, each value by its field's type. */
function entityKey(o: Options, fields: ReadonlyMap<string, FieldInfo>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  ownList(o, "key").forEach((k, i) => {
    const eq = k.indexOf("=");
    if (eq <= 0) throw new UsageError(TEXTS.keyBad);
    const c = parseCondition(`${k.slice(0, eq)}=${k.slice(eq + 1)}`, fields, i + 1);
    out[c.field] = c.value;
  });
  return out;
}

/** `saveslot pending [list]` (06 §4.5): the open items by default, oldest first. */
const pendingListCommand = command(["slot", "type", "status"], async (o, client) => {
  if (o.args.length > 0) throw new UsageError(TEXTS.pendingListArgs);
  const type = ownString(o, "type");
  if (type !== undefined && !ITEM_TYPES.includes(type as never))
    throw new UsageError(TEXTS.pendingTypeBad);
  const status = ownString(o, "status");
  if (status !== undefined && status !== "all" && !ITEM_STATUSES.includes(status as never)) {
    throw new UsageError(TEXTS.pendingStatusBad);
  }
  const slot = ownString(o, "slot");
  const r = await (await client()).pending({
    ...(slot !== undefined ? { slot } : {}),
    ...(type !== undefined ? { type: type as never } : {}),
    ...(status !== undefined ? { status: status as never } : {}),
    ...(o.limit !== undefined ? { limit: o.limit } : {}),
    ...(o.cursor !== undefined ? { cursor: o.cursor } : {}),
  });
  return { json: r, lines: pendingList(r, new Date()) };
});

/** `--since`: a moment, or how long ago (`10m`, `2h`, `1d`, `30s`). */
function sinceOf(text: string, now: Date): string {
  const m = /^([0-9]{1,9})(s|m|h|d)$/.exec(text.trim());
  if (m !== null) {
    const unit = new Map([
      ["s", 1_000],
      ["m", 60_000],
      ["h", 3_600_000],
      ["d", 86_400_000],
    ]).get(m[2] as string) as number;
    return new Date(now.getTime() - Number(m[1]) * unit).toISOString();
  }
  if (Number.isNaN(Date.parse(text))) throw new UsageError(TEXTS.sinceBad);
  return text;
}

/** The decisions this version resolves, and the kind of item each is for (06 §7: P1). */
const DECISIONS_NOW: ReadonlyMap<string, readonly string[]> = new Map([
  ["confirm", ["awaiting_confirmation", "schema_change"]],
  ["reject", ["awaiting_confirmation", "schema_change"]],
  ["keep_effective", ["conflict"]],
  ["take_candidate", ["conflict"]],
  ["take_previous", ["conflict"]],
  ["keep", ["flagged"]],
  ["revoke", ["flagged"]],
]);

/** `--evidence-json <file>`: evidence segments, or `{evidence, evidence_by_field}` (04-contract-types §5.2). */
async function evidenceOf(file: string | undefined): Promise<Record<string, unknown>> {
  if (file === undefined) return {};
  let v: unknown;
  try {
    v = JSON.parse(await readFile(resolve(file), "utf8"));
  } catch {
    throw new UsageError(TEXTS.evidenceBad);
  }
  if (Array.isArray(v)) return { evidence: v };
  if (typeof v !== "object" || v === null) throw new UsageError(TEXTS.evidenceBad);
  const o = v as Record<string, unknown>;
  if (Object.keys(o).some((k) => k !== "evidence" && k !== "evidence_by_field")) {
    throw new UsageError(TEXTS.evidenceBad);
  }
  return o;
}

/**
 * `saveslot pending resolve <pi_…> <decision>` (06 §5.2, §5.4). Asked on a terminal: the item is
 * read, shown, and the decision sent with the version of that very read (never the version the
 * service would fall back to). With --yes: the --item-ver given, the item not read. Not a
 * terminal and no --yes: not done (8).
 */
async function resolveCommand(
  o: Options,
  client: () => Promise<Client>,
  io: CliIO,
  env: Env,
): Promise<Output> {
  const [pid, decision, ...extra] = o.args;
  // The ID goes into the question as it is: only an ID of its exact shape is taken.
  if (pid === undefined || decision === undefined || extra.length > 0 || !ITEM_ID.test(pid)) {
    throw new UsageError(TEXTS.resolveArgs);
  }
  if (!DECISIONS_NOW.has(decision)) throw new UsageError(TEXTS.decisionNotYet);
  const candidateText = ownString(o, "candidate");
  if (candidateText !== undefined && !/^[0-9]{1,6}$/.test(candidateText)) {
    throw new UsageError(TEXTS.candidateBad);
  }
  let candidate = candidateText !== undefined ? Number(candidateText) : undefined;
  const given = ownString(o, "item-ver");
  const note = ownString(o, "note");
  const evidence = await evidenceOf(ownString(o, "evidence-json"));
  const id = pid as `pi_${string}`;
  const send = async (itemVer: string | undefined) =>
    (await client()).resolve({
      id,
      decision: decision as never,
      ...(itemVer !== undefined ? { item_ver: itemVer as never } : {}),
      ...(candidate !== undefined ? { candidate } : {}),
      ...(note !== undefined ? { note } : {}),
      ...evidence,
    });
  if (ownFlag(o, "yes")) {
    if (given === undefined) throw new NotDone(TEXTS.yesNeedsItemVer);
    const r = await send(given);
    return { json: r, lines: resolveResult(r) };
  }
  if (io.stdinIsTTY !== true || io.ask === undefined) throw new NotDone(TEXTS.noTerminal);
  const ask = io.ask;
  const say = (lines: Line[]) =>
    io.err(`${render(lines, boundaryFor(io.stderrIsTTY, o.tags, env))}\n`);
  // A version that changed under the question is shown again and asked again, a few times.
  let shown: PendingDetailResult | undefined;
  for (let round = 0; round < 3; round++) {
    const detail = shown ?? (await (await client()).pending({ id }));
    shown = undefined;
    const d = detail as unknown as Record<string, unknown>;
    if (d["status"] !== "open") {
      say([...pendingDetail(detail, new Date()), [words(TEXTS.closed)]]);
      return { json: detail, lines: [], exit: 3 };
    }
    if (!(DECISIONS_NOW.get(decision) ?? []).includes(String(d["type"]))) {
      // An item this version resolves: the decisions that fit it; another kind: not here yet.
      const fit = [...DECISIONS_NOW]
        .filter(([, kinds]) => kinds.includes(String(d["type"])))
        .map(([x]) => x);
      throw new UsageError(
        fit.length > 0 ? TEXTS.decisionNotFor(String(d["type"]), fit) : TEXTS.itemTypeNotYet,
      );
    }
    say(pendingDetail(detail, new Date()));
    // Blocked by a deletion still pending (06 §5.2): nothing asked, nothing done; the detail said
    // which deletion and the two ways on. 5, as the refusal `resolve` would give.
    // A draft held up is still rejected.
    if (
      typeof d["blocked"] === "object" &&
      d["blocked"] !== null &&
      !(d["type"] === "schema_change" && decision === "reject")
    ) {
      return { json: detail, lines: [], exit: 5 };
    }
    // It would be refused, as the detail said: 5, as that refusal.
    if (
      Array.isArray(d["decisions_refused"]) &&
      d["decisions_refused"].some((x) => (x as { decision?: unknown }).decision === decision)
    )
      return { json: detail, lines: [], exit: 5 };
    if (given !== undefined && given !== d["item_ver"] && round === 0)
      say([[words(TEXTS.changedSince)]]);
    if (decision === "take_candidate" && candidate === undefined) {
      const indexes = (Array.isArray(d["candidates"]) ? d["candidates"] : []).map(
        (c) => (c as { index: number }).index,
      );
      if (indexes.length === 1) candidate = indexes[0];
      while (candidate === undefined) {
        const a = (await ask(`${TEXTS.candidateNumber} (${indexes.join(", ")}): `))?.trim();
        if (a === undefined) throw new NotDone(TEXTS.declined);
        if (/^[0-9]{1,6}$/.test(a) && indexes.includes(Number(a))) candidate = Number(a);
      }
    }
    const answer = await ask(`${decision} ${id}? [y/N] `);
    if (!/^(y|yes)$/i.test((answer ?? "").trim())) throw new NotDone(TEXTS.declined);
    try {
      const r = await send(String(d["item_ver"]));
      return { json: r, lines: resolveResult(r) };
    } catch (e) {
      // Changed between the question and the answer: the new content is shown, and asked again.
      if (!(e instanceof ContractCallError) || e.code !== "confirmation_mismatch") throw e;
      const current = e.body["current"];
      if (typeof current === "object" && current !== null) shown = current as PendingDetailResult;
      say([[words(TEXTS.changedSince)]]);
    }
  }
  throw new NotDone(TEXTS.keptChanging);
}

/**
 * The end of connecting a host the CLI can write for (06 §3.4 «Finishing a connection», §3.5): the
 * `## saveslot` section and the skill, shown in full and agreed to once, before anything is issued.
 * Declined, or with no terminal to ask on and no `--yes`: nothing is written, and the connecting
 * message is printed as for any host.
 */
async function finishAgreed(
  o: Options,
  host: Host,
  io: CliIO,
  env: Env,
  text: readonly Static[],
): Promise<{
  readonly plan: FinishPlan | undefined;
  readonly agreed: boolean;
  readonly notes: Line[];
}> {
  const plan = await planFinish(host, env, o.home, text, io.skill);
  if (plan === undefined || !finishAsks(plan) || ownFlag(o, "yes"))
    return { plan, agreed: true, notes: [] };
  if (io.stdinIsTTY !== true || io.ask === undefined)
    return { plan, agreed: false, notes: finishNotDone(plan, TEXTS.finishNoTerminal) };
  const answer = await io.ask(
    render(
      [...finishShown(plan), t`${words(TEXTS.finishAsk)} [Y/n] `],
      boundaryFor(io.stderrIsTTY, o.tags, env),
    ),
  );
  return /^(|y|yes)$/i.test((answer ?? "n").trim())
    ? { plan, agreed: true, notes: [] }
    : { plan, agreed: false, notes: finishNotDone(plan, TEXTS.finishDeclined) };
}

/**
 * What connecting ends with (06 §3.2 «The closing step on completion»): what was written, agreed to;
 * and the connecting message with the text, unless the section is in the host's file now.
 */
async function finishLines(
  o: Options,
  host: Host,
  io: CliIO,
  text: readonly Static[],
  f: { readonly plan: FinishPlan | undefined; readonly agreed: boolean },
): Promise<Line[]> {
  if (f.plan === undefined || !f.agreed) return connectFinish(host, text);
  const done = await applyFinish(o.home, f.plan, io.skill);
  return [[], ...done.lines, ...(done.placed ? [] : connectFinish(host, text))];
}

/**
 * `saveslot connect <host> --profile <server profile>` for a host that connects by itself (06 §3.2
 * «Server mode»): nothing is issued here. The host is given the server's remote MCP address, by its
 * add command (run with `--apply`), an entry to paste, or the address for its own screen; it signs
 * in with OAuth, and the name and scopes are chosen on the authorization page.
 */
async function remoteConnect(
  o: Options,
  host: Host,
  server: string,
  profile: string,
  apply: boolean,
  io: CliIO,
  env: Env,
): Promise<Output> {
  for (const k of ["name", "scope", "slots"]) {
    if (o.own[k] !== undefined) throw new UsageError(TEXTS.remoteChosenOnPage);
  }
  const url = mcpUrl(server);
  const command = remoteAddCommand(host, url);
  const loginCommand = remoteLoginCommand(host);
  const exe =
    apply && command !== undefined ? await onPath(command[0] as string, env["PATH"]) : undefined;
  if (apply && exe === undefined) throw new Failed(TEXTS.applyNotFound, 1);
  const json = {
    host,
    server,
    url,
    ...(command !== undefined ? { command } : {}),
    ...(loginCommand !== undefined ? { login_command: loginCommand } : {}),
  };
  // The scopes are chosen on the authorization page: the text is the default scopes'.
  const text = hostText("en", DEFAULT_SCOPES, "all");
  const finish = await finishAgreed(o, host, io, env, text);
  if (!apply)
    return {
      json,
      lines: [
        ...remoteSetup(host, url, profile),
        ...(await finishLines(o, host, io, text, finish)),
      ],
      ...(finish.notes.length > 0 ? { errLines: finish.notes } : {}),
    };
  // As it ran: the host's executable by the absolute path found on PATH.
  const ran = [exe as string, ...(command as string[]).slice(1)];
  const applied = await runHostCommand(ran, env, io.hostTimeoutMs, () => {});
  const ok = applied.kind === "done";
  const loginRan =
    ok && loginCommand !== undefined ? [exe as string, ...loginCommand.slice(1)] : undefined;
  let authorized: boolean | undefined;
  if (loginRan !== undefined && io.stdinIsTTY === true && io.stderrIsTTY === true) {
    const loggedIn = await runInteractiveHostCommand(
      loginRan,
      env,
      io.hostTimeoutMs ?? LOGIN_TIMEOUT_MS,
      undefined,
      o.json ? (chunk) => io.err(chunk.toString("utf8")) : undefined,
    );
    authorized = loggedIn.kind === "done";
  }
  const followUp: Line[] =
    loginRan !== undefined && authorized !== true
      ? [[words(TEXTS.remoteLoginFollowUp)], t`  ${shellLine(loginRan)}`]
      : [];
  return {
    json: {
      ...json,
      applied: ok,
      ...(authorized !== undefined ? { authorized } : {}),
    },
    lines: [
      [words(ok ? TEXTS.appliedTo(host) : TEXTS.applyFailedOut)],
      t`  ${shellLine(ran)}`,
      ...followUp,
      ...(ok ? await finishLines(o, host, io, text, finish) : []),
    ],
    ...(finish.notes.length > 0 && ok ? { errLines: finish.notes } : {}),
    exit: ok ? 0 : 1,
  };
}

/**
 * `saveslot connect <host>` (06 §3.2): issue, self-check with the new token, then the host's setup
 * with the token in it, on stdout, once; with `--apply`, the host's command run as well. The token
 * is in this function's memory and in what it writes to stdout (and in the host command's
 * arguments): never on stderr, never in an error.
 */
async function connectCommand(
  o: Options,
  client: () => Promise<Client>,
  io: CliIO,
  env: Env,
): Promise<Output> {
  const [hostName, ...extra] = o.args;
  if (
    hostName === undefined ||
    extra.length > 0 ||
    !(HOSTS as readonly string[]).includes(hostName)
  )
    throw new UsageError(TEXTS.connectArgs);
  const host = hostName as Host;
  const apply = ownFlag(o, "apply");
  if (apply && !APPLIES.has(host)) throw new UsageError(TEXTS.applyNotHere);
  const profileName = o.profile ?? (await readProfiles(o.home)).current;
  const server = await profileServer(o.home, profileName);
  // A host connecting to a server signs in itself; only a static token is issued here (06 §3.2).
  if (server !== undefined && host !== "http")
    return remoteConnect(o, host, server, profileName, apply, io, env);
  const connectionName = ownString(o, "name");
  if (connectionName === undefined || connectionName.trim() === "")
    throw new UsageError(TEXTS.nameMissing);
  const scopes = parseScopes(ownList(o, "scope"));
  const slots = parseSlots(ownString(o, "slots"));
  // The path the host starts saveslot by: checked before anything is issued.
  const entry = host === "http" ? "" : await entryPath(io.entry);
  const notes: Line[] = entryMayGo(entry) ? [[words(TEXTS.entryMayGo)]] : [];
  // `--apply`: the host's executable, found on PATH before anything is issued; run and shown by
  // that absolute path, so that what is shown is what ran.
  const exe = apply
    ? await onPath((addCommand(host, "", entry) as string[])[0] as string, env["PATH"])
    : undefined;
  if (apply && exe === undefined) throw new Failed(TEXTS.applyNotFound, 1);
  if (!setupShowable(host, entry, socketOf(o), exe, server)) {
    throw new Failed(TEXTS.setupUnshowable, 1);
  }
  // The text for this connection's scopes and range (06 §3.4), agreed to before it is issued.
  const text = hostText("en", scopes ?? DEFAULT_SCOPES, slots !== undefined ? "scoped" : "all");
  const finish = await finishAgreed(o, host, io, env, text);
  notes.push(...finish.notes);

  const session = await client();
  const params = {
    name: connectionName,
    ...(scopes !== undefined ? { scopes } : {}),
    ...(slots !== undefined ? { slots } : {}),
  };
  // With --apply, the one way a host is given an instance (as `setup` does); else issued only.
  const added = apply
    ? await issueAndAdd({
        session,
        socketPath: socketOf(o),
        params,
        host,
        exe: exe as string,
        entry,
        env,
        timeoutMs: io.hostTimeoutMs,
      })
    : undefined;
  const checked =
    added?.checked ??
    (await issueChecked(
      session,
      server === undefined ? { socketPath: socketOf(o) } : { server },
      params,
    ));
  const { connection } = checked;
  if (checked.kind !== "ready") {
    // Issued and not usable: revoked, the token not shown, why said without it; 1.
    const e = checked.error;
    const why =
      checked.kind === "malformed"
        ? [[words(TEXTS.tokenMalformed)]]
        : // The new token was refused: the general next step (about SAVESLOT_TOKEN) is not this one's.
          [[words(TEXTS.selfcheckFailed)], ...describeError(e, { nextStep: false }).lines];
    return {
      json: {
        error:
          checked.kind === "malformed"
            ? { code: "internal", message: "token_malformed" }
            : e instanceof ContractCallError
              ? e.body
              : { code: "internal" },
        connection: { id: connection.id, name: connection.name, revoked: checked.revoked },
      },
      lines: [],
      errLines: [
        ...notes,
        ...why,
        t`  ${connectionLine(connection)}`,
        [words(checked.revoked ? TEXTS.selfcheckRevoked : TEXTS.selfcheckNotRevoked)],
      ],
      exit: 1,
    };
  }
  const { token, more, issued } = checked;
  const revoke = () => revokeQuietly(session, connection.id);
  // The token's only copy is in the output: lost with it, the instance is no one's.
  const lost = async (): Promise<Line[]> =>
    (await revoke())
      ? [[words(TEXTS.outputLostRevoked)], t`  ${connectionLine(connection)}`]
      : [[words(TEXTS.selfcheckNotRevoked)], t`  ${connectionLine(connection)}`];

  const head: Line[] = [
    t`${words(TEXTS.issued)} ${connectionLine(connection)}`,
    rangeLine(connection),
    selfcheckLine(checked.slots, more),
    // A range of some slots creates none, whatever its scopes (04-contract §12): adding schema
    // would not let it, so no hint that says so.
    ...(slots !== undefined || createsSlots(scopes)
      ? []
      : [[words(TEXTS.noSchemaHint(writes(scopes)))]]),
  ];
  const selfcheck = { slots: checked.slots, ...(more ? { more: true } : {}) };
  if (!apply) {
    return {
      json: { ...issued, selfcheck },
      lines: [
        ...head,
        ...hostSetup(host, token, entry, socketOf(o), server),
        ...(await finishLines(o, host, io, text, finish)),
      ],
      errLines: [...notes, [words(TEXTS.tokenOnce)]],
      unwritten: lost,
    };
  }
  const ran = (added as Extract<typeof added, { kind: "ran" }>).ran;
  const ok = ran.kind === "done";
  const why = appliedWhy(ran);
  return {
    json: { ...issued, selfcheck, applied: ok },
    lines: [
      ...head,
      ...appliedLines(host, token, entry, exe as string, ok),
      ...(ok ? await finishLines(o, host, io, text, finish) : []),
    ],
    // Run, the host has the token, and the output has it only with --json; failed, the output is
    // where it is.
    errLines: ok
      ? notes
      : [...notes, [words(why)], [words(TEXTS.applyKept)], [words(TEXTS.tokenOnce)]],
    ...(ok ? {} : { unwritten: lost }),
    exit: ok ? 0 : 1,
  };
}

/** `saveslot connection revoke <name or ID>` (06 §4.9): asked first, unless `--yes`. */
/**
 * The connection instance `which` names (`revoke`, `rename`): by ID over the whole list first; by
 * name only when no ID is it. A name can look like another instance's ID, and two instances can
 * share a name: that one is not guessed at (2, their IDs listed).
 */
async function whichConnection(
  c: Client,
  which: string,
  ambiguous: Static,
): Promise<{ readonly found: Connection } | { readonly refused: Output }> {
  const all = await allConnections(c);
  const named = all.filter((x) => x.name === which);
  const found = all.find((x) => x.id === which) ?? (named.length === 1 ? named[0] : undefined);
  if (found === undefined && named.length > 1) {
    return {
      refused: {
        json: { error: { code: "ambiguous_name", ids: named.map((x) => x.id) } },
        lines: [],
        errLines: [[words(ambiguous)], ...named.map((x) => t`  ${connectionLine(x)}`)],
        exit: 2,
      },
    };
  }
  if (found === undefined) throw new Failed(TEXTS.connectionNotFound, 4);
  return { found };
}

/**
 * `saveslot connection rename <name or ID> <new name>` (06 §4.4): `connections.update`. Revoked
 * and disabled instances too; the history's actor is the same instance, under its new name.
 */
async function renameCommand(o: Options, client: () => Promise<Client>): Promise<Output> {
  const [which, name, ...extra] = o.args;
  if (which === undefined || name === undefined || extra.length > 0)
    throw new UsageError(TEXTS.renameArgs);
  const c = await client();
  const w = await whichConnection(c, which, TEXTS.nameAmbiguousRename);
  if ("refused" in w) return w.refused;
  const found = w.found;
  if (found.name === name) return { json: found, lines: renamedLines(found, undefined) };
  const r = await c.connections.update({ id: found.id, name });
  return { json: r, lines: renamedLines(r, found.name) };
}

/**
 * `saveslot connection slots <name or ID> …` (06 §4.4): changes a connection instance's slot
 * range with `connections.update`. One of four forms: a comma list replacing the range; `--add`
 * and `--remove`; or `--all`. The range after the change is worked out here from the range as
 * `connections.list` gives it (without the slots removed or being deleted) and sent whole; the
 * slots added and the slots taken away are shown apart, asked first unless `--yes`.
 */
async function slotsCommand(
  o: Options,
  client: () => Promise<Client>,
  io: CliIO,
  env: Env,
): Promise<Output> {
  const [which, list, ...extra] = o.args;
  const items = (xs: readonly string[]) => xs.flatMap((x) => x.split(","));
  const add = items(ownList(o, "add"));
  const remove = items(ownList(o, "remove"));
  const all = ownFlag(o, "all");
  const replace = list === undefined ? undefined : items([list]);
  const forms = [replace !== undefined, add.length + remove.length > 0, all].filter(Boolean);
  if (which === undefined || extra.length > 0 || forms.length !== 1)
    throw new UsageError(TEXTS.slotsArgs);
  if ([...(replace ?? []), ...add, ...remove].some((x) => x.trim() === ""))
    throw new UsageError(TEXTS.slotsArgs);
  const folded = (xs: readonly string[]) => new Set(xs.map(foldName));
  const removing = folded(remove);
  if (add.some((x) => removing.has(foldName(x)))) throw new UsageError(TEXTS.slotsBoth);
  const c = await client();
  const w = await whichConnection(c, which, TEXTS.nameAmbiguousSlots);
  if ("refused" in w) return w.refused;
  const found = w.found;
  if (found.state !== undefined) throw new Failed(TEXTS.slotsInactive, 5);
  // The range as listed: absent, all slots; else the slots in it not removed.
  const before: string[] | undefined =
    found.slots === undefined ? undefined : found.slots.map((x) => x.slot_id);
  if (before === undefined && remove.length > 0) throw new UsageError(TEXTS.slotsRemoveFromAll);
  const slots = await allSlots(c);
  // A slot by its name (without ASCII case), else by its ID, as `connections.update` takes it.
  const idOf = (x: string) => {
    const s =
      slots.find((y) => foldName(y.slot) === foldName(x)) ?? slots.find((y) => y.slot_id === x);
    if (s === undefined) throw new Failed(TEXTS.slotNotFound, 4);
    return s.slot_id;
  };
  let after: string[] | undefined;
  if (all) after = undefined;
  else if (replace !== undefined) after = [...new Set(replace.map(idOf))].sort();
  else {
    const gone = new Set<string>(remove.map(idOf));
    after = [...new Set([...(before ?? []), ...add.map(idOf)])].filter((x) => !gone.has(x)).sort();
  }
  if (after !== undefined && after.length === 0) throw new Failed(TEXTS.slotsNoneLeft, 2);
  const same =
    before === undefined || after === undefined
      ? before === after
      : before.length === after.length && [...before].sort().every((x, i) => x === after[i]);
  if (same) {
    // The whole range stated is sent all the same: a slot in the grace period of its deletion is in
    // the range and not listed, and is taken out of it so (03-deletion «Deleting a whole slot»).
    const now =
      replace !== undefined && after !== undefined
        ? await c.connections.update({ id: found.id, slots: after })
        : found;
    return { json: now, lines: [t`${connectionLine(now)}: ${words(TEXTS.slotsNoChange)}`] };
  }
  const nameOf = (x: string) => slots.find((y) => y.slot_id === x)?.slot ?? x;
  const known: string[] = slots.map((x) => x.slot_id);
  const added =
    after === undefined ? undefined : after.filter((x) => !(before ?? known).includes(x));
  const taken = (before ?? known).filter((x) => after !== undefined && !after.includes(x));
  const change = rangeChangeLines(
    added?.map(nameOf),
    taken.map(nameOf),
    after?.map(nameOf),
    before === undefined,
  );
  if (!ownFlag(o, "yes")) {
    if (io.stdinIsTTY !== true || io.ask === undefined) throw new NotDone(TEXTS.slotsNoTerminal);
    const prompt = render(
      [
        connectionLine(found),
        ...change,
        ...(taken.length > 0 ? [[words(TEXTS.slotsTakenNote)]] : []),
        t`${words(TEXTS.slotsAsk)} [y/N] `,
      ],
      boundaryFor(io.stderrIsTTY, o.tags, env),
    );
    const answer = await io.ask(prompt);
    if (!/^(y|yes)$/i.test((answer ?? "").trim())) throw new NotDone(TEXTS.declined);
  }
  const r = await c.connections.update({ id: found.id, slots: after ?? "all" });
  return { json: r, lines: [connectionLine(r), ...change, [words(TEXTS.slotsFromNext)]] };
}

async function revokeCommand(
  o: Options,
  client: () => Promise<Client>,
  io: CliIO,
  env: Env,
): Promise<Output> {
  const [which, ...extra] = o.args;
  if (which === undefined || extra.length > 0) throw new UsageError(TEXTS.revokeArgs);
  const c = await client();
  const w = await whichConnection(c, which, TEXTS.nameAmbiguous);
  if ("refused" in w) return w.refused;
  const found = w.found;
  if (found.state !== undefined) return { json: found, lines: alreadyLines(found) };
  if (!ownFlag(o, "yes")) {
    if (io.stdinIsTTY !== true || io.ask === undefined) throw new NotDone(TEXTS.revokeNoTerminal);
    const prompt = render(
      [t`${words(TEXTS.revokeAsk)} ${connectionLine(found)}? [y/N] `],
      boundaryFor(io.stderrIsTTY, o.tags, env),
    );
    const answer = await io.ask(prompt);
    if (!/^(y|yes)$/i.test((answer ?? "").trim())) throw new NotDone(TEXTS.declined);
  }
  const r = await c.connections.revoke({ id: found.id });
  return { json: r, lines: revokedLines(r) };
}

/**
 * `saveslot slot remove <name or ID>` (06 §4): an empty slot, asked first unless `--yes`. The name
 * is resolved to the slot's ID here, shown on the question, and the removal is sent by ID: a name
 * can be used again once its slot is removed (04-contract §17).
 */
async function slotRemoveCommand(
  o: Options,
  client: () => Promise<Client>,
  io: CliIO,
  env: Env,
): Promise<Output> {
  const [which, ...extra] = o.args;
  if (which === undefined || extra.length > 0) throw new UsageError(TEXTS.slotRemoveArgs);
  const c = await client();
  const all = await allSlots(c);
  // By ID first; by name only when no ID is it (names are unique among the slots there are).
  const found = all.find((x) => x.slot_id === which) ?? all.find((x) => x.slot === which);
  if (found === undefined) throw new Failed(TEXTS.slotNotFound, 4);
  if (!ownFlag(o, "yes")) {
    if (io.stdinIsTTY !== true || io.ask === undefined)
      throw new NotDone(TEXTS.slotRemoveNoTerminal);
    // The Artifacts that reference it, shown before the question (06 §4 `slot remove`): they are
    // kept, their health becoming source_removed.
    const refs = await everyPage(async (cursor) => {
      const r = await c.artifacts.list({
        slot: found.slot_id,
        limit: 100,
        ...(cursor !== undefined ? { cursor } : {}),
      });
      return { items: r.artifacts, next: r.next_cursor };
    });
    const prompt = render(
      [
        ...artifactsReferencing([words(TEXTS.slotRemoveArtifactsWillKeep)], refs),
        t`${words(TEXTS.slotRemoveAsk)} ${untrusted(String(found.slot))} (${id(found.slot_id)})? [y/N] `,
      ],
      boundaryFor(io.stderrIsTTY, o.tags, env),
    );
    const answer = await io.ask(prompt);
    if (!/^(y|yes)$/i.test((answer ?? "").trim())) throw new NotDone(TEXTS.declined);
  }
  const r = await c.slots.remove({ slot_id: found.slot_id });
  return { json: r, lines: slotRemovedLines(r) };
}

/**
 * `saveslot policy set <slot> --allow <class> --deny <class> --undo-revoke-others <user-confirms|apply>
 * --schema-changes <user-confirms|apply>`
 * (06 §4.3; 04-contract §17 `policy.set`): the slot found among the slots there are, by ID first, by
 * name when no slot has that ID; the policy after the change worked out from the policy as it is,
 * the changes shown with the slot's name and ID and confirmed, then sent by the slot's name, as
 * `policy.set` takes only a name. The request carries only the keys given: `auto_apply` when a class
 * is given, `undo_revoke_others` when that option is, `user_session_only` when `--schema-changes` is
 * (`user-confirms`: a schema change's `confirm`, the one entry it takes; `apply`: none). No change:
 * said, nothing sent, exit 0.
 */
async function policySetCommand(
  o: Options,
  client: () => Promise<Client>,
  io: CliIO,
  env: Env,
): Promise<Output> {
  const [which, ...extra] = o.args;
  const allow = ownList(o, "allow");
  const deny = ownList(o, "deny");
  const others = ownString(o, "undo-revoke-others");
  const schema = ownString(o, "schema-changes");
  if (
    which === undefined ||
    extra.length > 0 ||
    (allow.length + deny.length === 0 && others === undefined && schema === undefined)
  )
    throw new UsageError(TEXTS.policySetArgs);
  const known: readonly string[] = AUTO_APPLY_CLASSES;
  if ([...allow, ...deny].some((c) => !known.includes(c)))
    throw new UsageError(TEXTS.policySetUnknownClass);
  if (allow.some((c) => deny.includes(c))) throw new UsageError(TEXTS.policySetBoth);
  // Spelled with a hyphen on the command line; the request carries `user_confirms` / `apply`.
  const wantOthers =
    others === undefined
      ? undefined
      : others === "user-confirms"
        ? "user_confirms"
        : others === "apply"
          ? "apply"
          : null;
  if (wantOthers === null) throw new UsageError(TEXTS.policySetUnknownOthers);
  const wantSchema =
    schema === undefined
      ? undefined
      : schema === "user-confirms"
        ? "user_confirms"
        : schema === "apply"
          ? "apply"
          : null;
  if (wantSchema === null) throw new UsageError(TEXTS.policySetUnknownSchema);
  const c = await client();
  const all = await allSlots(c);
  // By ID first; by name only when no ID is it (names are unique among the slots there are, and a
  // slot name does not have the shape of a slot ID). Sent by the name found: `policy.set` takes
  // a name only.
  const found = all.find((x) => x.slot_id === which) ?? all.find((x) => x.slot === which);
  if (found === undefined) throw new Failed(TEXTS.slotNotFound, 4);
  const current = await c.slots.policy({ slot: found.slot });
  const now = new Set<string>(current.auto_apply);
  // The set after the change starts from the policy as it is, all of it: a class this command
  // line does not know (a server of a later version may list one) stays as it is. The classes it
  // knows in their order, then the others as the server gave them.
  const next = [
    ...AUTO_APPLY_CLASSES.filter((x) => (now.has(x) || allow.includes(x)) && !deny.includes(x)),
    ...current.auto_apply.filter((x) => !CLASS_SET.has(x)),
  ];
  const changed = AUTO_APPLY_CLASSES.filter((x) => now.has(x) !== next.includes(x));
  // A server that gives no key is at `apply` (09 §5.4).
  const othersNow = current.undo_revoke_others ?? "apply";
  const othersChange = wantOthers !== undefined && wantOthers !== othersNow;
  // A server that gives no `user_session_only` holds none.
  const schemaNow = (current.user_session_only ?? []).some(
    (e) => e.type === "schema_change" && e.decision === "confirm",
  )
    ? "user_confirms"
    : "apply";
  const schemaChange = wantSchema !== undefined && wantSchema !== schemaNow;
  if (changed.length === 0 && !othersChange && !schemaChange)
    return { json: current, lines: [t`${words(TEXTS.policySetNoChange)}`] };
  if (!ownFlag(o, "yes")) {
    if (io.stdinIsTTY !== true || io.ask === undefined)
      throw new NotDone(TEXTS.policySetNoTerminal);
    const boundary = boundaryFor(io.stderrIsTTY, o.tags, env);
    const says = (v: string) =>
      v === "user_confirms" ? TEXTS.policySetOthersUser : TEXTS.policySetOthersApply;
    const schemaSays = (v: string) =>
      v === "user_confirms" ? TEXTS.policySetSchemaUser : TEXTS.policySetSchemaApply;
    const prompt = render(
      [
        ...changed.map(
          (x) =>
            t`  ${code(x, CLASS_SET)}: ${words(next.includes(x) ? TEXTS.policySetAtOnce : TEXTS.policySetConfirm)}`,
        ),
        ...(othersChange
          ? [
              t`  ${words(TEXTS.policySetOthers)}: ${words(says(othersNow))} → ${words(says(wantOthers as string))}`,
              ...(wantOthers === "user_confirms"
                ? TEXTS.policySetOthersBounds.map((l) => t`    ${words(l)}`)
                : []),
            ]
          : []),
        ...(schemaChange
          ? [
              t`  ${words(TEXTS.policySetSchema)}: ${words(schemaSays(schemaNow))} → ${words(schemaSays(wantSchema as string))}`,
              ...(wantSchema === "user_confirms"
                ? TEXTS.policySetSchemaBounds.map((l) => t`    ${words(l)}`)
                : []),
            ]
          : []),
        t`${words(TEXTS.policySetAsk)} ${untrusted(String(found.slot))} (${id(found.slot_id)})? [y/N] `,
      ],
      boundary,
    );
    const answer = await io.ask(prompt);
    if (!/^(y|yes)$/i.test((answer ?? "").trim())) throw new NotDone(TEXTS.declined);
  }
  const r = await c.slots.setPolicy({
    slot: found.slot,
    ...(allow.length + deny.length > 0 ? { auto_apply: next as typeof current.auto_apply } : {}),
    ...(wantOthers !== undefined ? { undo_revoke_others: wantOthers } : {}),
    ...(wantSchema !== undefined
      ? {
          user_session_only:
            wantSchema === "user_confirms"
              ? [{ type: "schema_change", decision: "confirm" } as const]
              : [],
        }
      : {}),
  });
  return { json: r, lines: policyShown(r) };
}

const CLASS_SET: ReadonlySet<string> = new Set<string>(AUTO_APPLY_CLASSES);

const socketOf = (o: Options) => join(o.home, "run", "saveslot.sock");

/**
 * The clients made for the local service, by its socket: an Artifact has no link there, and the
 * command line writes `saveslot open /artifacts/{id}` in its place (13-web-viewer/01-origins §2).
 */
const LOCAL_CLIENTS = new WeakSet<Client>();

/** A client of the local service, on its socket, known as one (`LOCAL_CLIENTS`). */
function localClient(o: Options, token: string): Client {
  const c = createClient({ socketPath: socketOf(o), token });
  LOCAL_CLIENTS.add(c);
  return c;
}

/** How an Artifact's place to open it is written for the client `c`. */
const placeOf = (c: Client) => ({ local: LOCAL_CLIENTS.has(c) });

/**
 * SIGINT, SIGTERM, SIGHUP (the terminal closed) and SIGQUIT to `on` while `setup` runs, in place of
 * ending the process at once: it then stops cleanly (06 §3.3 item 8).
 */
function watchProcessSignals(on: (signal: StopSignal) => void): () => void {
  const handlers = STOP_SIGNALS.map((sig) => [sig, () => on(sig)] as const);
  for (const [sig, h] of handlers) process.on(sig, h);
  return () => {
    for (const [sig, h] of handlers) process.off(sig, h);
  };
}

/** `saveslot setup` (06 §3.3): ./setup.ts, with the command line and this process. */
async function setupCommand(
  o: Options,
  client: () => Promise<Client>,
  io: CliIO,
  env: Env,
): Promise<Output> {
  if (o.args.length > 0) throw new UsageError(TEXTS.setupArgs);
  if (o.services === undefined) throw new Failed(TEXTS.setupNotHere, 2);
  // `--profile` a server's: setup's server branch (06 §3.3 item 13); else this computer, whatever
  // profile is in use.
  const profile = o.profile !== undefined && o.profile !== "local" ? o.profile : undefined;
  if (profile === undefined && ownFlag(o, "device")) throw new UsageError(TEXTS.deviceIsForServer);
  const at = profile !== undefined ? await profileServer(o.home, profile) : undefined;
  // `saveslot login` for the profile (06 §3.3 item 13): its progress on stderr, its message on an
  // end; stopped, setup says the signal and exits 128 + its number, as for any of its steps.
  const login = async (x: { profile: string; server: string; stop: AbortSignal }) => {
    let r: Awaited<ReturnType<typeof signIn>>;
    try {
      r = await (io.signIn ?? signIn)({
        home: o.home,
        profile: x.profile,
        server: x.server,
        io: { ...io, boundary: boundaryFor(io.stderrIsTTY, o.tags, env) },
        stop: x.stop,
        ...(ownFlag(o, "device") ? { mode: "device" as const } : {}),
      });
    } catch (e) {
      // The home or credentials/ not private, refused before any request: said with its path.
      if (!(e instanceof CredentialError)) throw e;
      const d = describeError(e, { remote: true });
      io.err(`${render(d.lines, boundaryFor(io.stderrIsTTY, o.tags, env))}\n`);
      return { exit: d.exit, declined: false };
    }
    if (r.ok) return { exit: 0, declined: false };
    io.err(`${r.message}\n`);
    return { exit: r.exit, declined: r.kind === "declined" };
  };
  const server =
    profile !== undefined && at !== undefined
      ? {
          profile,
          server: at,
          device: ownFlag(o, "device"),
          signedIn: async () => {
            try {
              await resolveProfileCredential({ home: o.home, env: {}, profile });
              return true;
            } catch (e) {
              if (
                e instanceof CredentialError &&
                ["signed_out", "server_mismatch", "refresh_refused"].includes(e.code)
              )
                return false;
              throw e;
            }
          },
          signIn: (stop: AbortSignal) => login({ profile, server: at, stop }),
        }
      : undefined;
  const r = await setup({
    home: o.home,
    socket: socketOf(o),
    json: o.json,
    yes: ownFlag(o, "yes"),
    templates: ownList(o, "template"),
    timezone: ownString(o, "timezone"),
    hosts: ownList(o, "host"),
    scopes: ownList(o, "scope"),
    env,
    // Asked only where someone sees the questions: stdin, and stderr where they are written.
    stdinTerminal: io.stdinIsTTY === true && io.ask !== undefined,
    stderrTerminal: io.stderrIsTTY,
    ask: io.ask,
    entry: io.entry,
    ...(io.skill !== undefined ? { skill: io.skill } : {}),
    platform: io.platform ?? process.platform,
    hostname: io.hostname ?? (hostname().split(".")[0] as string),
    versionTimeoutMs: io.versionTimeoutMs,
    lookupTimeoutMs: io.lookupTimeoutMs,
    hostTimeoutMs: io.hostTimeoutMs,
    say: (lines) => io.out(`${render(lines, boundaryFor(io.stdoutIsTTY, o.tags, env))}\n`),
    sayErr: (lines) => io.err(`${render(lines, boundaryFor(io.stderrIsTTY, o.tags, env))}\n`),
    passOn: { out: (l) => io.out(`${l}\n`), err: (l) => io.err(`${l}\n`) },
    client,
    services: o.services,
    watchSignals: io.watchSignals ?? watchProcessSignals,
    ...(server !== undefined ? { server } : {}),
  });
  return { json: r.json, lines: r.lines, errLines: r.errLines, exit: r.exit };
}

/** `saveslot login` (06 §2, §4.2): ./login.ts, with the command line and this process. */
async function loginCommand(
  o: Options,
  _client: () => Promise<Client>,
  io: CliIO,
  env: Env,
): Promise<Output> {
  if (o.args.length > 0) throw new UsageError(TEXTS.loginArgs);
  const p = await profileFor(o.home, o.profile, ownString(o, "server")).catch((e: unknown) => {
    throw e instanceof LoginEnded ? endedAs(e) : e;
  });
  const stop = new AbortController();
  let caught: StopSignal | undefined;
  const unwatch = (io.watchSignals ?? watchProcessSignals)((signal) => {
    caught ??= signal;
    stop.abort();
  });
  let r: Awaited<ReturnType<typeof signIn>>;
  try {
    r = await signIn({
      home: o.home,
      profile: p.profile,
      server: p.server,
      io: { ...io, boundary: boundaryFor(io.stderrIsTTY, o.tags, env) },
      stop: stop.signal,
      ...(ownFlag(o, "device") ? { mode: "device" as const } : {}),
      ...(io.signInTesting !== undefined ? { testing: io.signInTesting } : {}),
    });
  } finally {
    unwatch();
  }
  if (!r.ok) {
    if (r.exit === 2) throw new UsageError(r.message);
    // Stopped by a signal: 128 plus its number (06 §6.2).
    const exit =
      r.exit === 130 && caught !== undefined ? 128 + osConstants.signals[caught] : r.exit;
    throw new Failed(r.message, exit);
  }
  if (p.register) await addProfile(o.home, p.profile, p.server);
  const file = profileCredentialsFile(o.home, p.profile);
  const lines: Line[] = [
    t`${words(TEXTS.loginDone)} ${untrusted(p.server)} (${words(TEXTS.loginProfile)} ${profile(p.profile)})`,
    t`${words(TEXTS.loginTokensIn)} ${untrusted(file)}`,
  ];
  if (p.profile !== p.current) lines.push(t`${words(TEXTS.loginUseHint)} ${profile(p.profile)}`);
  return {
    json: { profile: p.profile, server: p.server, mode: r.mode, credentials: file },
    lines,
  };
}

/**
 * The Spec in `file` for `artifact create` and `update` (06 §4): a Spec's JSON goes as it is
 * written, the service storing that text (12-artifacts/01-spec-format §1), a byte-order mark at its
 * start left out; the output of `artifact get --json` is taken too, its `spec` then written again.
 */
/** UTF-8 that is not well formed is refused, not replaced. */
const UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/**
 * A file's text: well-formed UTF-8, a byte-order mark at its start left out; anything else is the
 * usage error `unreadable` says.
 */
async function strictText(file: string, unreadable: Static): Promise<string> {
  let text: string;
  try {
    text = UTF8.decode(await readFile(resolve(file)));
  } catch {
    throw new UsageError(unreadable);
  }
  return text.startsWith("\uFEFF") ? text.slice(1) : text;
}

async function specFile(file: string): Promise<ArtifactSpec | JsonText> {
  // Read as UTF-8 that is well formed, or not at all: the text stored is the file's, never one with
  // replacement characters in it (as the service reads a request body, 05-surfaces §13).
  const text = await strictText(file, TEXTS.artifactFileUnreadable);
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new UsageError(TEXTS.artifactFileUnreadable);
  }
  if (typeof v !== "object" || v === null || Array.isArray(v))
    throw new UsageError(TEXTS.artifactFileUnreadable);
  const o = v as Record<string, unknown>;
  // A Spec has no `artifact` key (unknown keys are refused): this is `get --json`'s output.
  if (Object.hasOwn(o, "artifact") && Object.hasOwn(o, "spec")) {
    const spec = o["spec"];
    if (typeof spec !== "object" || spec === null || Array.isArray(spec))
      throw new UsageError(TEXTS.artifactFileUnreadable);
    return spec as ArtifactSpec;
  }
  return new JsonText(text);
}

/**
 * The `--base-rev` of a change, as given: never filled in from the Artifact as it is now, which
 * would take away what it guards (12-artifacts/04-lifecycle §1: a change made on another's).
 */
function baseRevOf(o: Options): string {
  const given = ownString(o, "base-rev");
  if (given === undefined || given === "") throw new UsageError(TEXTS.artifactBaseRevMissing);
  return given;
}

function artifactIdOf(o: Options): string {
  const given = ownString(o, "id");
  if (given === undefined || given === "") throw new UsageError(TEXTS.artifactIdMissing);
  return given;
}

/** `saveslot artifact create <slot> <file> [--note]` (06 §4). */
async function artifactCreateCommand(o: Options, client: () => Promise<Client>): Promise<Output> {
  const [slot, file, ...extra] = o.args;
  if (slot === undefined || file === undefined || extra.length > 0)
    throw new UsageError(TEXTS.artifactCreateArgs);
  const spec = await specFile(file);
  const note = ownString(o, "note");
  const c = await client();
  const r = await c.artifacts.create({
    slot,
    spec,
    ...(note !== undefined ? { note } : {}),
  });
  return { json: r, lines: artifactWritten(r, placeOf(c)) };
}

/** `saveslot artifact update --id <ar_…> --base-rev <token> <file> | --patch <file> [--note]`. */
async function artifactUpdateCommand(o: Options, client: () => Promise<Client>): Promise<Output> {
  const artifact = artifactIdOf(o);
  const base = baseRevOf(o);
  const patchFile = ownString(o, "patch");
  const [file, ...extra] = o.args;
  if (extra.length > 0 || (file === undefined) === (patchFile === undefined))
    throw new UsageError(TEXTS.artifactUpdateArgs);
  let change: { spec: ArtifactSpec | JsonText } | { patch: ArtifactPatchOp[] };
  if (patchFile !== undefined) {
    let v: unknown;
    const text = await strictText(patchFile, TEXTS.artifactPatchUnreadable);
    try {
      v = JSON.parse(text);
    } catch {
      throw new UsageError(TEXTS.artifactPatchUnreadable);
    }
    if (!Array.isArray(v)) throw new UsageError(TEXTS.artifactPatchUnreadable);
    change = { patch: v as ArtifactPatchOp[] };
  } else {
    change = { spec: await specFile(file as string) };
  }
  const note = ownString(o, "note");
  const c = await client();
  const r = await c.artifacts.update({
    artifact,
    base_rev: base,
    ...change,
    ...(note !== undefined ? { note } : {}),
  });
  return { json: r, lines: artifactWritten(r, placeOf(c)) };
}

/** `saveslot artifact restore --id <ar_…> --base-rev <token> --to <revision number>`. */
async function artifactRestoreCommand(o: Options, client: () => Promise<Client>): Promise<Output> {
  if (o.args.length > 0) throw new UsageError(TEXTS.artifactRestoreArgs);
  const artifact = artifactIdOf(o);
  const base = baseRevOf(o);
  const to = ownString(o, "to");
  if (to === undefined || !/^[1-9][0-9]{0,15}$/.test(to))
    throw new UsageError(TEXTS.artifactRestoreTo);
  const c = await client();
  const r = await c.artifacts.restore({
    artifact,
    base_rev: base,
    to_rev: Number(to),
  });
  return { json: r, lines: artifactWritten(r, placeOf(c)) };
}

/**
 * `saveslot artifact delete --id <ar_…> --base-rev <token> [--yes]` (06 §4): what is to be deleted
 * shown (the Artifact, its revisions, the slot untouched) and confirmed y/N, as `slot remove` is;
 * with no terminal and no `--yes`, not run. `--base-rev` goes as given: one that is not the current
 * revision's is the service's `artifact_outdated`.
 */
async function artifactDeleteCommand(
  o: Options,
  client: () => Promise<Client>,
  io: CliIO,
  env: Env,
): Promise<Output> {
  if (o.args.length > 0) throw new UsageError(TEXTS.artifactDeleteArgs);
  const artifact = artifactIdOf(o);
  const base = baseRevOf(o);
  const c = await client();
  if (!ownFlag(o, "yes")) {
    if (io.stdinIsTTY !== true || io.ask === undefined)
      throw new NotDone(TEXTS.artifactDeleteNoTerminal);
    const got = await c.artifacts.get({ artifact, limit: 1 });
    const shown = artifactDeletePreview(
      got.artifact as unknown as Record<string, unknown>,
      got.total,
      base,
    );
    const prompt = render(
      [...shown, [words(TEXTS.artifactDeleteAsk)]],
      boundaryFor(io.stderrIsTTY, o.tags, env),
    );
    const answer = await io.ask(prompt);
    if (!/^(y|yes)$/i.test((answer ?? "").trim())) throw new NotDone(TEXTS.declined);
  }
  const r = await c.artifacts.delete({ artifact, base_rev: base });
  return { json: r, lines: artifactDeleted(r) };
}

/**
 * `saveslot verify --repair [--yes]` (06 §4.8; 04-contract §17 `values.repair`): the values that
 * are not what the log gives, each as it is and as it is put right, confirmed y/N, and put right by
 * the `confirm` the list came with. With nothing to put right, the list alone.
 */
async function verifyRepair(
  o: Options,
  client: () => Promise<Client>,
  io: CliIO,
  env: Env,
): Promise<Output> {
  const c = await client();
  const asks = !ownFlag(o, "yes");
  if (asks && (io.stdinIsTTY !== true || io.ask === undefined))
    throw new NotDone(TEXTS.verifyRepairNoTerminal);
  // A service from before `left` refuses it: its values alone then.
  let left: { left?: true } = { left: true };
  const found = await c
    .repairValues(left)
    .catch((e: unknown) => {
      if (!(e instanceof ContractCallError) || e.code !== "invalid_argument") throw e;
      left = {};
      return c.repairValues();
    })
    .catch((e: unknown) => {
      // A service from before the operation has no such route.
      if (e instanceof ContractCallError && e.code === "not_found")
        throw new Failed(TEXTS.verifyRepairOlderService, 1);
      throw e;
    });
  const { confirm } = found;
  if (confirm === undefined) return { json: found, lines: valuesToRepair(found) };
  const values = found.wrong.some((w) => w.blocked === undefined);
  const ask =
    (found.left ?? []).length === 0
      ? TEXTS.verifyRepairAsk
      : values
        ? TEXTS.verifyRepairAskBoth
        : TEXTS.verifyRepairAskClear;
  if (asks && io.ask !== undefined) {
    const prompt = render(
      [...valuesToRepair(found), [words(ask)]],
      boundaryFor(io.stderrIsTTY, o.tags, env),
    );
    const answer = await io.ask(prompt);
    if (!/^(y|yes)$/i.test((answer ?? "").trim())) throw new NotDone(TEXTS.declined);
  }
  const r = await c.repairValues({ ...left, confirm });
  // The list says what was to be put right; only the operations say that it was.
  if ((r.repaired ?? []).length === 0 && (r.cleared ?? []).length === 0)
    throw new Failed(TEXTS.verifyRepairNotDone, 1);
  // Not asked: what was changed is said after all, once.
  return { json: r, lines: [...(asks ? [] : valuesToRepair(found)), ...valuesRepaired(r)] };
}

/**
 * `saveslot verify --covered` (06 §4.8): the periods where a deletion let a choice made in a
 * conflict stand over another write, for a person to check. Nothing is written.
 */
async function verifyCovered(o: Options, client: () => Promise<Client>): Promise<Output> {
  if (ownFlag(o, "repair") || ownFlag(o, "yes")) throw new UsageError(TEXTS.verifyCoveredAlone);
  const r = await (await client()).logVerify({ covered: true }).catch((e: unknown) => {
    // A service from before the parameter refuses it.
    if (e instanceof ContractCallError && e.code === "invalid_argument")
      throw new Failed(TEXTS.verifyCoveredOlderService, 1);
    throw e;
  });
  const covered = r.covered;
  if (covered === undefined) throw new Failed(TEXTS.verifyCoveredOlderService, 1);
  return { json: covered, lines: periodsCovered(covered), exit: "failed" in covered ? 1 : 0 };
}

/**
 * The path `saveslot open` asks for, percent-encoded where a URL path may not hold the character
 * as it is (a `%` already followed by two hex digits is kept), so that it stays a path on the
 * viewer origin: the service refuses one that could name another host or scheme (05-surfaces §15).
 */
export function viewerPath(given: string): string {
  if (!given.startsWith("/") || given.startsWith("//")) throw new UsageError(TEXTS.openPath);
  try {
    return given.replace(/%(?![0-9A-Fa-f]{2})|[^A-Za-z0-9\-._~!$&'()*+,;=:@/%?]/gu, (c) =>
      encodeURIComponent(c),
    );
  } catch {
    // A lone surrogate (a Windows argument can hold one) has no UTF-8 to encode: URIError.
    throw new UsageError(TEXTS.openPath);
  }
}

/**
 * The viewer's address as the service gave it: http or https, printable, and written as the URL
 * parser writes it back (nothing it would rewrite, such as a scheme in capitals or a `..`).
 */
function viewerAddress(url: unknown): string {
  if (typeof url === "string" && /^[\x21-\x7e]+$/.test(url)) {
    try {
      const u = new URL(url);
      if ((u.protocol === "http:" || u.protocol === "https:") && u.href === url) return url;
    } catch {
      // Not a URL: refused below.
    }
  }
  throw new Failed(TEXTS.openBadAddress, 1);
}

/**
 * `saveslot open [<path>] [--print]` (06 §4, 13-web-viewer/03-local-access §2): the viewer's
 * address from the service, opened in the browser, or with `--print` only written to stdout, so
 * that it is in no process's arguments (a multi-user machine). The user session's only.
 */
async function openCommand(
  o: Options,
  client: () => Promise<Client>,
  io: CliIO,
  env: Env,
): Promise<Output> {
  // A connection's token is never given a code: refused here, before anything is asked.
  if (env["SAVESLOT_TOKEN"] !== undefined) throw new Failed(TEXTS.openNeedsSession, 6);
  if (o.args.length > 1) throw new UsageError(TEXTS.openArgs);
  const path = o.args[0] !== undefined ? viewerPath(o.args[0]) : undefined;
  return openViewer(o, await client(), io, path);
}

/** Opens `path` of the viewer, or with `--print` writes its address; `hash`: in server mode only. */
async function openViewer(
  o: Options,
  c: Client,
  io: CliIO,
  path: string | undefined,
  hash = "",
): Promise<Output> {
  const r = await c.web.open(path !== undefined ? { path } : {});
  const url = `${viewerAddress(r.url)}${hash}`;
  const expires = typeof r.expires_at === "string" ? { expires_at: r.expires_at } : {};
  if (ownFlag(o, "print")) {
    await io.out(o.json ? `${jsonText({ url, ...expires })}\n` : `${url}\n`);
    return { json: undefined, lines: [], raw: true };
  }
  const opened = await (io.openBrowser ?? openWithPlatform)(url);
  // The address is not written: in local mode it carries the code.
  return opened
    ? { json: { opened: true, ...expires }, lines: [], errLines: [[words(TEXTS.openOpened)]] }
    : // Not opened: said, with the way that needs no browser here, never a silent end.
      { json: { opened: false }, lines: [], errLines: [[words(TEXTS.openNotOpened)]], exit: 1 };
}

/**
 * `saveslot artifact share <ar_…> [--print]` (06 §4): opens the sharing dialog in the viewer, where a
 * person signed in there adds people or makes it public. The command itself does neither.
 */
async function shareCommand(o: Options, client: () => Promise<Client>, io: CliIO): Promise<Output> {
  const [artifact, ...extra] = o.args;
  if (artifact === undefined || extra.length > 0) throw new UsageError(TEXTS.shareArgs);
  const c = await client();
  // Refused here in local mode, which has no sharing, and for an Artifact that is not there.
  await c.artifacts.shares({ id: artifact });
  try {
    const r = await openViewer(o, c, io, viewerPath(`/artifacts/${artifact}`), "#share");
    return r.raw === true
      ? r
      : { ...r, errLines: [...(r.errLines ?? []), [words(TEXTS.shareInViewer)]] };
  } catch (e) {
    if (e instanceof ContractCallError && e.code === "not_found")
      throw new Failed(TEXTS.shareNoViewer, 4);
    throw e;
  }
}

/** `saveslot approve [<cf_…>]` (06 §4.4, 13-web-viewer/08-reverification): ./approve.ts. */
async function approveCommand(
  o: Options,
  client: () => Promise<Client>,
  io: CliIO,
  env: Env,
): Promise<Output> {
  return approve(
    {
      args: o.args,
      reject: ownFlag(o, "reject"),
      rejectAll: ownFlag(o, "reject-all"),
      yes: ownFlag(o, "yes"),
      out: ownString(o, "output"),
      encrypt: ownFlag(o, "encrypt"),
      passphraseFile: ownString(o, "passphrase-file"),
      force: ownFlag(o, "force"),
    },
    client,
    {
      ...io,
      show: (lines) => render(lines, boundaryFor(io.stderrIsTTY, o.tags, env)),
    },
  );
}

/** `saveslot logout` (06 §2, §4.2): ./logout.ts. */
async function logoutCommand(o: Options): Promise<Output> {
  if (o.args.length > 0) throw new UsageError(TEXTS.logoutArgs);
  const p = await profileFor(o.home, o.profile, undefined).catch((e: unknown) => {
    throw e instanceof LoginEnded ? endedAs(e) : e;
  });
  const r = await signOut({ home: o.home, profile: p.profile, server: p.server });
  const said: Static = {
    revoked: TEXTS.logoutRevoked,
    not_revoked: TEXTS.logoutNotRevoked,
    other_server: TEXTS.logoutOtherServer,
    malformed: TEXTS.logoutMalformed,
    none: TEXTS.logoutNone,
  }[r];
  return {
    json: { profile: p.profile, server: p.server, result: r },
    lines: [t`${words(said)} (${words(TEXTS.loginProfile)} ${profile(p.profile)})`],
  };
}

/** A sign-in's end from the command line's side: a usage error, or a command that failed. */
const endedAs = (e: InstanceType<typeof LoginEnded>) =>
  e.exit === 2 ? new UsageError(e.text) : new Failed(e.text, e.exit);

/** `--detail detailed` refused (a derived table's rows have no detail to give): what to do instead. */
const detailNotYet: Command["hint"] = (e, o) =>
  e.code === "not_in_this_version" && ownString(o, "detail") === "detailed"
    ? TEXTS.detailedNotYet
    : undefined;

/** A deletion's handle expired, or the tenant was restored since (06 §5.3): preview again. */
const previewAgain: Command["hint"] = (e) =>
  e.code === "handle_expired" && e.body["reason"] !== "executed" ? TEXTS.previewAgain : undefined;

/** What `saveslot delete` asks with, and how it writes the preview on stderr (06 §6.1). */
const deleteIO = (o: Options, io: CliIO, env: Env): DeleteIO => ({
  ...(io.stdinIsTTY !== undefined ? { stdinIsTTY: io.stdinIsTTY } : {}),
  ...(io.ask !== undefined ? { ask: io.ask } : {}),
  say: (lines) => io.err(`${render(lines, boundaryFor(io.stderrIsTTY, o.tags, env))}\n`),
  ...(env["SAVESLOT_TOKEN"] !== undefined ? { connection: true as const } : {}),
});

/**
 * --limit and --cursor, passed on to the preview: paging its rows is not in this version, and the
 * service says so (07-scope-v1 §7), rather than the CLI dropping them.
 */
const deletePage = (o: Options): DeletePage => ({
  ...(o.limit !== undefined ? { limit: o.limit } : {}),
  ...(o.cursor !== undefined ? { cursor: o.cursor } : {}),
});

/** The filters `sources` list and search take (06 §4.7), and the page. */
const sourcesFilters = (o: Options) => {
  const slot = ownString(o, "slot");
  const kind = ownString(o, "kind");
  const from = ownString(o, "from");
  const to = ownString(o, "to");
  return {
    ...(slot !== undefined ? { slot } : {}),
    ...(kind !== undefined ? { kind: kind as never } : {}),
    ...(from !== undefined ? { from } : {}),
    ...(to !== undefined ? { to } : {}),
    ...(o.limit !== undefined ? { limit: o.limit } : {}),
    ...(o.cursor !== undefined ? { cursor: o.cursor } : {}),
  };
};

/**
 * `saveslot source find [<words>]` (06 §4.7): the sources, newest first; with words, those whose
 * text has them (one search text, a substring: 04-contract «sources»).
 */
const sourceFindCommand = command(["slot", "kind", "from", "to"], async (o, client) => {
  const q = o.args.join(" ");
  const r =
    o.args.length === 0
      ? await (await client()).sources({ ...sourcesFilters(o), mode: "list" })
      : q.trim() === ""
        ? (() => {
            throw new UsageError(TEXTS.sourcesSearchArgs);
          })()
        : await (await client()).sources({ ...sourcesFilters(o), mode: "search", q });
  return { json: r, lines: sourcesList(r) };
});

/** A command only the user session runs (06 §8.3): refused while `SAVESLOT_TOKEN` is set. */
const userOnly = (c: Command): Command => ({ ...c, who: "user" });

/** The target of a history command: a row (`r_…`), an entity (`e_…`) or a state table's keys. */
async function historyTarget(
  o: Options,
  c: Client,
  tableName: string,
  ref: string | undefined,
  bad: Static,
): Promise<Record<string, unknown>> {
  if (ref !== undefined) {
    if (ownList(o, "key").length > 0) throw new UsageError(bad);
    if (/^r_/.test(ref)) return { row: ref };
    if (/^e_/.test(ref)) return { entity: ref };
    throw new UsageError(bad);
  }
  return ownList(o, "key").length > 0
    ? { entity_key: entityKey(o, await fieldsThen(c, tableName)) }
    : {};
}

/**
 * `saveslot history show <table> <row or entity>` (06 §4.7): every version of one row or entity,
 * `--key` in place of the entity on a state table, `--sources` for the original text.
 */
const historyShowCommand = command(
  ["key", "sources"],
  async (o, client) => {
    const [tableName, ref, ...extra] = o.args;
    if (tableName === undefined || extra.length > 0) throw new UsageError(TEXTS.historyTarget);
    if ((ref === undefined) === (ownList(o, "key").length === 0))
      throw new UsageError(TEXTS.historyTarget);
    const c = await client();
    const target = await historyTarget(o, c, tableName, ref, TEXTS.historyTarget);
    const r = await c.history({
      table: tableName,
      ...target,
      mode: "timeline",
      ...(ownFlag(o, "sources") ? { expand_sources: true } : {}),
      ...(o.limit !== undefined ? { limit: o.limit } : {}),
      ...(o.cursor !== undefined ? { cursor: o.cursor } : {}),
    } as never);
    return { json: r, lines: timelineResult(r as TimelineResult) };
  },
  detailNotYet,
);

/**
 * A point in record time as `history as-of` takes it (06 §4.7): `#n` (or `n`) an operation number,
 * `read:rd_…` what that read saw, `task:<identifier>` what that task saw, anything else a moment.
 */
function asOfPoint(v: string): unknown {
  const s = v.trim();
  const n = /^#?(0|[1-9][0-9]{0,14})$/.exec(s);
  if (n !== null) return Number(n[1]);
  if (s.startsWith("read:")) return { read: s.slice("read:".length) };
  if (s.startsWith("task:")) return { task: s.slice("task:".length) };
  return v;
}

/**
 * `saveslot history as-of <table> [<row or entity>] <point>` (06 §4.7): the rows as recorded at
 * that point; `--key` locates an entity of a state table, `--valid-at` its business time.
 */
const historyAsOfCommand = command(
  ["valid-at", "key", "detail"],
  async (o, client) => {
    const [tableName, ...rest] = o.args;
    if (tableName === undefined || rest.length === 0 || rest.length > 2)
      throw new UsageError(TEXTS.asOfArgs);
    const point = rest.at(-1) as string;
    const ref = rest.length === 2 ? rest[0] : undefined;
    const detail = ownString(o, "detail");
    if (detail !== undefined && detail !== "concise" && detail !== "detailed") {
      throw new UsageError(TEXTS.detailBad);
    }
    const validAt = ownString(o, "valid-at");
    const c = await client();
    const target = await historyTarget(o, c, tableName, ref, TEXTS.asOfArgs);
    const r = await c.history({
      table: tableName,
      ...target,
      mode: "as_of",
      as_of: asOfPoint(point),
      ...(validAt !== undefined ? { valid_at: validAt } : {}),
      ...(detail !== undefined ? { detail } : {}),
      ...(o.limit !== undefined ? { limit: o.limit } : {}),
      ...(o.cursor !== undefined ? { cursor: o.cursor } : {}),
    } as never);
    return { json: r, lines: asOfResult(r as unknown as AsOfResult, validAt) };
  },
  detailNotYet,
);

/**
 * `saveslot slot definition <slot> [-o <file>]` (06 §4.3): the slot's whole schema document, as
 * `slot change` takes it back; `-o` writes it to a new file (0600), refusing one that is there.
 */
const slotDefinitionCommand = command(["output"], async (o, client, io, env) => {
  const [slot, ...extra] = o.args;
  if (slot === undefined || extra.length > 0) throw new UsageError(TEXTS.definitionArgs);
  const r = await (await client()).catalog({ level: "schema", slot });
  const text = `${JSON.stringify(r.document, null, 2)}\n`;
  // Its warnings and notices, as every result's (06 §6.1): never in the document itself.
  const reminders = warningsAndNotices(r);
  const file = ownString(o, "output");
  if (file !== undefined) {
    try {
      await writeFile(file, text, { flag: "wx", mode: 0o600 });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "EEXIST") throw new UsageError(TEXTS.outputExists);
      throw e;
    }
    return {
      json: r,
      lines: [t`${words(TEXTS.definitionWritten)} ${untrusted(file)}`, ...reminders],
    };
  }
  // The document alone on stdout, as slot change takes it back: the rest on stderr.
  if (reminders.length > 0 && !o.json) {
    io.err(`${render(reminders, boundaryFor(io.stderrIsTTY, o.tags, env))}\n`);
  }
  return { json: r, lines: pasteLines(text.trimEnd()) };
});

/** A schema document read from a file, an object (06 §4.3). */
async function documentFile(file: string | undefined): Promise<Record<string, unknown>> {
  if (file === undefined) throw new UsageError(TEXTS.changeArgs);
  let doc: unknown;
  try {
    doc = JSON.parse(await readFile(file, "utf8"));
  } catch {
    throw new UsageError(TEXTS.documentBad);
  }
  if (doc === null || typeof doc !== "object" || Array.isArray(doc))
    throw new UsageError(TEXTS.documentBad);
  return doc as Record<string, unknown>;
}

/**
 * `saveslot slot change <file>` (06 §4.3): a changed document of an existing slot, as `slot
 * definition` gave it, submitted to `schema_draft`.
 */
const slotChangeCommand = command([], async (o, client) => {
  const [file, ...extra] = o.args;
  if (extra.length > 0) throw new UsageError(TEXTS.changeArgs);
  const doc = await documentFile(file);
  const r = await (await client()).schemaDraft({ document: doc as never });
  return { json: r, lines: slotChanged(r) };
});

/**
 * `saveslot schema draft <file>`, the old spelling (06 §4): `slot change` when the document
 * carries a slot ID, `slot create` from the file otherwise.
 */
const schemaDraftOld = command(["timezone"], async (o, client, io, env) => {
  const [file, ...extra] = o.args;
  if (file === undefined || extra.length > 0) throw new UsageError(TEXTS.changeArgs);
  const doc = await documentFile(file);
  if (doc["slot_id"] !== undefined)
    return slotChangeCommand.run({ ...o, own: {} }, client, io, env);
  const r = await (await client()).schemaDraft({ document: doc as never });
  return { json: r, lines: slotCreated(r, undefined) };
});

/** `saveslot channel list` (06 §4.7): the channels of linked tables. */
const channelListCommand = command([], async (o, client) => {
  if (o.args.length > 0) throw new UsageError(TEXTS.channelListArgs);
  const r = await (await client()).channels();
  return { json: r, lines: channelsText(r) };
});

/** `saveslot channel tables <channel>` (06 §4.7): its tables, each with its target. */
const channelTablesCommand = command([], async (o, client) => {
  const [channel, ...extra] = o.args;
  if (channel === undefined || extra.length > 0) throw new UsageError(TEXTS.channelTablesArgs);
  const r = await (await client()).channelTables({ channel });
  return { json: r, lines: channelsText(r) };
});

/**
 * `saveslot skill read [<id>] [--file <path>]` (06 §4.4): the official skills of the version the
 * service runs, each with when to use it; or one skill's guide, or the file named. saveslot's own
 * text, as `skill_read` gives it (05 §6).
 */
const skillReadCommand = command(["file"], async (o, client) => {
  const [id, ...extra] = o.args;
  const file = ownString(o, "file");
  if (extra.length > 0 || (id === undefined && file !== undefined))
    throw new UsageError(TEXTS.skillReadArgs);
  const r = await (await client()).skills({
    ...(id !== undefined ? { id } : {}),
    ...(file !== undefined ? { file } : {}),
  });
  return { json: r, lines: skillsText(r) };
});

/** The whole of stdin, as text. */
async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * `saveslot record write | undo | upsert --args '<json>' | --args -` (06 §2 «What it does not
 * do», §4.7): the MCP tool's arguments, turned into the contract's `write` by the same code as the
 * tool's (the contract package's `writeToolCall`), so they are exactly the tool's; sent through the
 * client over HTTP. The receipt in the CLI's words; an error names the parameter as the tool
 * does. Only with a connection instance's token (06 §2): the writer is that instance.
 */
const writeCommand = (tool: WriteToolName): Command => ({
  ...command(["args"], async (o, client, io) => {
    if (o.args.length > 0) throw new UsageError(TEXTS.argsMissing);
    const given = ownString(o, "args");
    if (given === undefined) throw new UsageError(TEXTS.argsMissing);
    const text = given === "-" ? await (io.readStdin ?? readStdin)() : given;
    let args: unknown;
    try {
      args = JSON.parse(text);
    } catch {
      throw new UsageError(TEXTS.argsBad);
    }
    if (args === null || typeof args !== "object" || Array.isArray(args))
      throw new UsageError(TEXTS.argsBad);
    let call: ReturnType<typeof writeToolCall>;
    try {
      call = writeToolCall(tool, args as Record<string, unknown>);
    } catch (e) {
      // Refused as the tool refuses it: the contract's error, as the service would give it.
      if (e instanceof ToolArgumentError)
        throw new ContractCallError(400, {
          code: "invalid_argument",
          message: e.message,
          ...e.details,
        });
      throw e;
    }
    const { params, paramOf, task, idempotencyKey } = call;
    try {
      const r = await (await client()).write({
        ...params,
        ...(typeof task === "string" ? { task } : {}),
        ...(typeof idempotencyKey === "string" ? { idempotency_key: idempotencyKey } : {}),
      });
      return { json: r, lines: writeReceipt(r, tool) };
    } catch (e) {
      // The parameter and the details' paths as the tool names them (`ops/0/revert/undo` is
      // `undo`), as MCP names them.
      if (e instanceof ContractCallError && paramOf !== undefined)
        throw new ContractCallError(e.status, errorNamedBack(e.body, paramOf));
      throw e;
    }
  }),
  who: "connection",
  ...(tool === "record_upsert" ? { records: true as const } : {}),
});

/**
 * `saveslot connect shell` (06 §4.4, §8.3): a connection instance for an Agent that has a shell;
 * its token once, and where to set it: as `SAVESLOT_TOKEN` in the environment the host gives that
 * Agent, not in the user's own login shell.
 */
async function connectShellCommand(o: Options, client: () => Promise<Client>): Promise<Output> {
  if (o.args.length > 0) throw new UsageError(TEXTS.connectShellArgs);
  const connectionName = ownString(o, "name");
  if (connectionName === undefined || connectionName.trim() === "")
    throw new UsageError(TEXTS.nameMissing);
  const scopes = parseScopes(ownList(o, "scope"));
  const slots = parseSlots(ownString(o, "slots"));
  const server = await serverOf(o);
  const session = await client();
  const checked = await issueChecked(
    session,
    server === undefined ? { socketPath: socketOf(o) } : { server },
    {
      name: connectionName,
      ...(scopes !== undefined ? { scopes } : {}),
      ...(slots !== undefined ? { slots } : {}),
    },
  );
  const { connection } = checked;
  if (checked.kind !== "ready") {
    const why =
      checked.kind === "malformed"
        ? [[words(TEXTS.tokenMalformed)]]
        : [
            [words(TEXTS.selfcheckFailed)],
            ...describeError(checked.error, { nextStep: false }).lines,
          ];
    return {
      json: {
        error:
          checked.kind === "malformed"
            ? { code: "internal", message: "token_malformed" }
            : checked.error instanceof ContractCallError
              ? checked.error.body
              : { code: "internal" },
        connection: { id: connection.id, name: connection.name, revoked: checked.revoked },
      },
      lines: [],
      errLines: [
        ...why,
        t`  ${connectionLine(connection)}`,
        [words(checked.revoked ? TEXTS.selfcheckRevoked : TEXTS.selfcheckNotRevoked)],
      ],
      exit: 1,
    };
  }
  const { token, more, issued } = checked;
  return {
    json: { ...issued, selfcheck: { slots: checked.slots, ...(more ? { more: true } : {}) } },
    lines: [
      t`${words(TEXTS.issued)} ${connectionLine(connection)}`,
      rangeLine(connection),
      selfcheckLine(checked.slots, more),
      [words(TEXTS.shellTokenLead)],
      t`  ${shellLine([`SAVESLOT_TOKEN=${token}`])}`,
      [words(TEXTS.shellTokenWhere)],
    ],
    errLines: [[words(TEXTS.tokenOnce)]],
    unwritten: async () =>
      (await revokeQuietly(session, connection.id))
        ? [[words(TEXTS.outputLostRevoked)], t`  ${connectionLine(connection)}`]
        : [[words(TEXTS.selfcheckNotRevoked)], t`  ${connectionLine(connection)}`],
  };
}

/** The text `snippet` gives: for a connection of the default scopes, every slot (06 §3.4). */
const snippetText = (lang: "en" | "zh-CN") => hostText(lang, DEFAULT_SCOPES, "all");

/**
 * Asks to go ahead after showing `shown`, unless `--yes`: Enter is yes. With no terminal to ask on
 * and no `--yes`: not done (8, 06 §5.4).
 */
async function agreed(
  o: Options,
  io: CliIO,
  env: Env,
  shown: Line[],
  question: Static,
  noTerminal: Static,
): Promise<void> {
  if (ownFlag(o, "yes")) return;
  if (io.stdinIsTTY !== true || io.ask === undefined) {
    io.err(`${render(shown, boundaryFor(io.stderrIsTTY, o.tags, env))}\n`);
    throw new NotDone(noTerminal);
  }
  const prompt = render(
    [...shown, t`${words(question)} [Y/n] `],
    boundaryFor(io.stderrIsTTY, o.tags, env),
  );
  const answer = await io.ask(prompt);
  if (!/^(|y|yes)$/i.test((answer ?? "n").trim())) throw new NotDone(TEXTS.declined);
}

/**
 * `saveslot snippet [<host>] [--lang en|zh-CN] [--write | --remove] [--yes]` (06 §3.4): the text,
 * where the host keeps it and the connecting message; `--write` puts the section in the host's
 * user-level instruction file, `--remove` takes out a section that is what saveslot last wrote.
 */
async function snippetCommand(o: Options, _c: () => Promise<Client>, io: CliIO, env: Env) {
  // `--remove` given before the host takes it as its value (the option takes slots elsewhere).
  const removing = o.own["remove"] !== undefined;
  const given = [...o.args, ...ownList(o, "remove").filter((x) => x !== "")];
  const [host, ...extra] = given;
  if (extra.length > 0 || (host !== undefined && !TEXTS.snippetPlace.has(host)))
    throw new UsageError(TEXTS.snippetArgs);
  const lang = ownString(o, "lang") ?? "en";
  if (lang !== "en" && lang !== "zh-CN") throw new UsageError(TEXTS.langBad);
  const writing = ownFlag(o, "write");
  const text = snippetText(lang);
  if (!writing && !removing) {
    const prompt = host !== undefined ? snippetPrompt(host, lang, text) : undefined;
    return {
      json: {
        snippet: text.join("\n"),
        ...(host !== undefined ? { host } : {}),
        ...(prompt !== undefined ? { prompt } : {}),
      },
      lines: snippetLines(host, lang, text),
    };
  }
  if ((writing && removing) || host === undefined || !isWritableHost(host))
    throw new UsageError(TEXTS.snippetWriteArgs);
  const path = hostFilePath(host, env);
  if (path === undefined) throw new Failed(TEXTS.snippetNoHome, 1);
  if (writing) {
    const plan = (await planFinish(host, env, o.home, text, undefined, {
      skill: false,
    })) as FinishPlan;
    if (finishAsks(plan))
      await agreed(o, io, env, finishShown(plan), TEXTS.writeAsk, TEXTS.snippetNoTerminal);
    const done = await applyFinish(o.home, plan, undefined);
    return {
      json: { host, path, written: done.placed },
      lines: [...done.lines, ...(done.placed ? [] : [[], ...snippetLines(host, lang, text)])],
      exit: done.placed ? 0 : 1,
    };
  }
  return withNote(await snippetRemove(o, io, env, host, path), codexHomeNote(host, env));
}

/** An output with `note` (a relative `CODEX_HOME` ignored) first on stderr, when there is one. */
const withNote = (out: Output, note: Static | undefined): Output =>
  note === undefined ? out : { ...out, errLines: [[words(note)], ...(out.errLines ?? [])] };

/** `snippet --remove`: the section taken out of the file at `path`, when it is saveslot's. */
async function snippetRemove(
  o: Options,
  io: CliIO,
  env: Env,
  host: string,
  path: string,
): Promise<Output> {
  const plan = await planRemove(o.home, path);
  if (plan.kind === "none")
    return {
      json: { host, path, removed: false },
      lines: [t`${words(TEXTS.removeNone)} ${untrusted(path)}`],
    };
  if (plan.kind === "unusable")
    return {
      json: { host, path, removed: false },
      lines: [],
      errLines: [t`${words(TEXTS.removeFailed)} ${untrusted(path)} (${untrusted(plan.reason)})`],
      exit: 1,
    };
  if (plan.kind === "differs") {
    const shown =
      plan.last !== undefined
        ? lineDiff(plan.last, plan.section).map((l) => t`  ${untrusted(l)}`)
        : plan.section.split("\n").map((l) => t`  ${untrusted(l)}`);
    return {
      json: { host, path, removed: false },
      lines: [],
      errLines: [
        t`${untrusted(path)}: ${words(plan.last !== undefined ? TEXTS.removeDiffers : TEXTS.removeNoRecord)}`,
        ...shown,
      ],
      exit: 5,
    };
  }
  await agreed(
    o,
    io,
    env,
    plan.section.split("\n").map((l) => t`  ${untrusted(l)}`),
    TEXTS.removeAsk,
    TEXTS.snippetNoTerminal,
  );
  const done = await applyRemove(o.home, plan);
  return done.ok
    ? {
        json: { host, path, removed: true },
        lines: [t`${words(TEXTS.removed)} ${untrusted(path)}`],
      }
    : {
        json: { host, path, removed: false },
        lines: [],
        errLines: [t`${words(TEXTS.removeFailed)} ${untrusted(path)} (${untrusted(done.reason)})`],
        exit: 1,
      };
}

/** The skill in this installation, or a failure saying there is none. */
function skillSource(io: CliIO): SkillSource {
  if (io.skill === undefined) throw new Failed(TEXTS.skillMissing, 1);
  return io.skill;
}

/**
 * The plain output of `help agent` and `skill` between its first and its end line (06 §3.5), so a
 * reader whose host cut the output knows it read only part. Not on `--json`.
 */
function between(name: string, io: CliIO, body: string): string {
  const v = io.version ?? io.skill?.version ?? "unknown";
  return `${TEXTS.agentOutStart(name, v)}\n\n${body}\n\n${TEXTS.agentOutEnd(name, v)}`;
}

/**
 * `saveslot skill [--path | --out <dir> [--host <host>]]` (06 §3.5): the skill's body, its
 * directory in the package, or the files `skill install` installs written to an empty directory.
 */
async function skillCommand(o: Options, _c: () => Promise<Client>, io: CliIO): Promise<Output> {
  const out = ownString(o, "out");
  const hosts = ownList(o, "host");
  const path = ownFlag(o, "path");
  if (
    o.args.length > 0 ||
    hosts.length > 1 ||
    (hosts.length === 1 && (out === undefined || !isSkillHost(hosts[0] as string))) ||
    (path && out !== undefined) ||
    out === ""
  )
    throw new UsageError(TEXTS.skillArgs);
  const source = skillSource(io);
  if (path) return { json: { path: source.dir }, lines: [], plain: source.dir };
  if (out !== undefined) {
    const dir = resolve(out);
    const written = await writeSkillOut(source.dir, source.version, dir);
    if (written === "not_empty" || written === "denied")
      return {
        json: { dir, written: false, why: written },
        lines: [],
        errLines: [
          t`${untrusted(dir)}: ${words(written === "denied" ? TEXTS.skillOutDenied : TEXTS.skillOutNotEmpty)}`,
        ],
        exit: written === "denied" ? 1 : 5,
      };
    return {
      json: { dir, written: true, files: written },
      lines: [t`${words(TEXTS.skillWritten)} ${untrusted(dir)}`],
    };
  }
  const body = await readFile(join(source.dir, "SKILL.md"), "utf8");
  return { json: { skill: body }, lines: [], plain: between("skill", io, body.replace(/\n$/, "")) };
}

/**
 * The one host `skill install` and `skill uninstall` take, the official skill's id `--skill` gives
 * (none: saveslot's own skill), and the skill's directory, named after it.
 */
function skillHostOf(o: Options, env: Env): { host: SkillHost; id?: string; dir: string } {
  const [host, ...extra] = o.args;
  if (host === undefined || extra.length > 0 || !isSkillHost(host))
    throw new UsageError(TEXTS.skillArgs);
  const id = ownString(o, "skill");
  if (id !== undefined && !isOfficialId(id)) throw new UsageError(TEXTS.skillIdBad);
  const dir = skillTarget(host, env, id);
  if (dir === undefined) throw new Failed(TEXTS.snippetNoHome, 1);
  return { host, dir, ...(id !== undefined ? { id } : {}) };
}

/**
 * `saveslot skill install <host> [--yes]` (06 §3.5): saveslot's skill in the host's skill
 * directory, shown and agreed first; only a directory that is saveslot's and unedited is replaced.
 */
async function skillInstallCommand(
  o: Options,
  client: () => Promise<Client>,
  io: CliIO,
  env: Env,
): Promise<Output> {
  const { host, id, dir } = skillHostOf(o, env);
  if (id !== undefined) return officialInstall(o, client, io, env, { host, id, dir });
  const source = skillSource(io);
  const plan = (await planFinish(host, env, o.home, [], source, { file: false })) as FinishPlan;
  const s = plan.skill as InstallPlan;
  if (s.kind === "refused")
    return withNote(
      {
        json: { host, dir, installed: false, why: s.why },
        lines: [],
        errLines: [t`${untrusted(dir)}: ${words(skillRefusal(s.why, host))}`],
        exit: 5,
      },
      codexHomeNote(host, env),
    );
  if (finishAsks(plan))
    await agreed(o, io, env, finishShown(plan), TEXTS.skillInstallAsk, TEXTS.snippetNoTerminal);
  const done = await applyFinish(o.home, plan, source);
  return {
    json: { host, dir, installed: !done.failed, version: source.version },
    lines: done.lines,
    exit: done.failed ? 1 : 0,
  };
}

/**
 * `saveslot skill uninstall <host> [--skill <id>] [--yes] [--force]` (06 §3.5): removes saveslot's
 * own skill directory (or the official skill's), unedited; `--force` an edited one that has
 * saveslot's manifest; never one without. It does not connect.
 */
async function skillUninstallCommand(
  o: Options,
  c: () => Promise<Client>,
  io: CliIO,
  env: Env,
): Promise<Output> {
  return withNote(await skillUninstall(o, c, io, env), codexHomeNote(o.args[0] ?? "", env));
}

async function skillUninstall(
  o: Options,
  _c: () => Promise<Client>,
  io: CliIO,
  env: Env,
): Promise<Output> {
  const { host, id, dir } = skillHostOf(o, env);
  const named = id !== undefined ? { skill: id } : {};
  const force = ownFlag(o, "force");
  const plan = await planUninstall(dir, force);
  if (plan.kind === "none")
    return {
      json: { host, ...named, dir, removed: false },
      lines: [
        t`${words(id !== undefined ? TEXTS.officialNone(id) : TEXTS.skillNone)} ${untrusted(dir)}`,
      ],
    };
  if (plan.kind === "refused")
    return {
      json: { host, ...named, dir, removed: false, why: plan.why },
      lines: [],
      errLines: [t`${untrusted(dir)}: ${words(skillRefusal(plan.why, host, id))}`],
      exit: 5,
    };
  await agreed(
    o,
    io,
    env,
    [t`${untrusted(dir)}:`, ...plan.files.map((f) => t`  ${untrusted(f)}`)],
    id !== undefined ? TEXTS.officialRemoveAsk(id) : TEXTS.skillRemoveAsk,
    TEXTS.snippetNoTerminal,
  );
  try {
    await applyUninstall(plan, force);
  } catch (e) {
    if (!(e instanceof SkillChanged)) throw e;
    return {
      json: { host, ...named, dir, removed: false, why: e.why },
      lines: [],
      errLines: [t`${untrusted(dir)}: ${words(skillRefusal(e.why, host, id))}`],
      exit: 1,
    };
  }
  return {
    json: { host, ...named, dir, removed: true },
    lines: [
      t`${words(id !== undefined ? TEXTS.officialRemoved(id) : TEXTS.skillRemoved)} ${untrusted(dir)}`,
    ],
  };
}

/**
 * `saveslot skill install <host> --skill <id> [--yes]` (06 §3.5 «An official skill»): the skill
 * read from the service (`SKILL.md` and its list of files, then each file), shown and agreed
 * first, and installed as saveslot's own is, in a directory named after the id.
 */
async function officialInstall(
  o: Options,
  client: () => Promise<Client>,
  io: CliIO,
  env: Env,
  at: { readonly host: SkillHost; readonly id: string; readonly dir: string },
): Promise<Output> {
  const { host, id, dir } = at;
  const { version } = skillSource(io);
  const named = { host, skill: id, dir };
  let files: ReadonlyMap<string, string>;
  try {
    const c = await client();
    files = await officialSkillFiles((p) => c.skills(p), id, version);
  } catch (e) {
    if (!(e instanceof SkillAnswerBad)) throw e;
    return {
      json: { ...named, installed: false },
      lines: [],
      errLines: [t`${words(TEXTS.officialAnswerBad(id))} ${untrusted(e.message)}`],
      exit: 1,
    };
  }
  const plan = await planInstallOf(dir, files, version);
  if (plan.kind === "refused")
    return {
      json: { ...named, installed: false, why: plan.why },
      lines: [],
      errLines: [t`${untrusted(dir)}: ${words(skillRefusal(plan.why, host, id))}`],
      exit: 5,
    };
  if (plan.kind === "same")
    return {
      json: { ...named, installed: true, version },
      lines: [t`${words(TEXTS.officialSame(id))} ${untrusted(dir)}`],
    };
  await agreed(
    o,
    io,
    env,
    [
      plan.kind === "install"
        ? t`  ${words(TEXTS.officialWillInstall(id))} ${untrusted(dir)}:`
        : t`  ${words(TEXTS.officialWillUpdate(id))} ${untrusted(dir)} (${words(TEXTS.skillFrom)} ${untrusted(plan.from ?? "")}):`,
      ...[...plan.files.keys()].map((f) => t`    ${untrusted(f)}`),
    ],
    TEXTS.skillInstallAsk,
    TEXTS.snippetNoTerminal,
  );
  try {
    await applyInstall(plan, version);
  } catch (e) {
    if (e instanceof SkillChanged)
      return {
        json: { ...named, installed: false, why: e.why },
        lines: [],
        errLines: [t`${untrusted(dir)}: ${words(skillRefusal(e.why, host, id))}`],
        exit: 1,
      };
    const reason = (e as NodeJS.ErrnoException).code ?? (e as Error).message;
    return {
      json: { ...named, installed: false },
      lines: [],
      errLines: [t`${words(TEXTS.officialFailed(id))} ${untrusted(dir)} (${untrusted(reason)})`],
      exit: 1,
    };
  }
  return {
    json: { ...named, installed: true, version },
    lines: [
      t`${words(plan.kind === "install" ? TEXTS.officialInstalled(id) : TEXTS.officialUpdated(id))} ${untrusted(dir)}`,
    ],
  };
}

/**
 * `saveslot help agent` (06 §3.5): the glossary, the routing table and the numbered rules, from
 * the contract package's one source, with the commands in the CLI's form. It does not connect.
 */
const helpAgentCommand = command([], async (o, _c, io) => {
  if (o.args.length > 0) throw new UsageError(TEXTS.helpAgentArgs);
  const paragraphs = renderAgentRules(ALL_TOOLS, { range: "all", voice: "commands" });
  return {
    json: { paragraphs },
    lines: [],
    plain: between("help-agent", io, paragraphs.join("\n\n")),
  };
});

/**
 * `saveslot history <table> <row or entity>` (06 §4.7), the old spelling of `history show` (and,
 * with `--as-of`, of `history as-of`): run as it ran.
 */
const historyOld: Command = command(
  ["as-of", "as-of-read", "valid-at", "key", "sources", "detail"],
  async (o, client) => {
    const [tableName, ref, ...extra] = o.args;
    const keys = ownList(o, "key");
    if (
      tableName === undefined ||
      extra.length > 0 ||
      (ref === undefined) === (keys.length === 0)
    ) {
      throw new UsageError(TEXTS.historyTarget);
    }
    const c = await client();
    let target: Record<string, unknown>;
    if (ref !== undefined) {
      if (/^r_/.test(ref)) target = { row: ref };
      else if (/^e_/.test(ref)) target = { entity: ref };
      else throw new UsageError(TEXTS.historyTarget);
    } else {
      target = { entity_key: entityKey(o, await fieldsOf(c, tableName)) };
    }
    const asOf = ownString(o, "as-of");
    const asOfRead = ownString(o, "as-of-read");
    if (asOf !== undefined && asOfRead !== undefined) throw new UsageError(TEXTS.asOfBoth);
    const validAt = ownString(o, "valid-at");
    const detail = ownString(o, "detail");
    if (detail !== undefined && detail !== "concise" && detail !== "detailed") {
      throw new UsageError(TEXTS.detailBad);
    }
    const page = {
      ...(o.limit !== undefined ? { limit: o.limit } : {}),
      ...(o.cursor !== undefined ? { cursor: o.cursor } : {}),
    };
    if (asOf !== undefined || asOfRead !== undefined) {
      const point =
        asOfRead !== undefined
          ? { read: asOfRead }
          : /^[0-9]{1,15}$/.test(asOf as string)
            ? Number(asOf)
            : (asOf as string);
      const r = await c.history({
        table: tableName,
        ...target,
        mode: "as_of",
        as_of: point,
        ...(validAt !== undefined ? { valid_at: validAt } : {}),
        ...(detail !== undefined ? { detail } : {}),
        ...page,
      } as never);
      return { json: r, lines: asOfResult(r as unknown as AsOfResult, validAt) };
    }
    if (validAt !== undefined || detail !== undefined) throw new UsageError(TEXTS.asOfOnly);
    const r = await c.history({
      table: tableName,
      ...target,
      mode: "timeline",
      ...(ownFlag(o, "sources") ? { expand_sources: true } : {}),
      ...page,
    } as never);
    return { json: r, lines: timelineResult(r as TimelineResult) };
  },
  detailNotYet,
);

/** `saveslot delete --source <s_…>…` (06 §5.3), the old spelling: a preview, then a question. */
const deleteOld: Command = command(
  ["source", "yes"],
  async (o, client, io, env) =>
    deleteBySources(
      o.args,
      ownList(o, "source"),
      ownFlag(o, "yes"),
      client,
      deleteIO(o, io, env),
      deletePage(o),
    ),
  previewAgain,
  TEXTS.deleteUnknown,
);

/** The commands, by their new spellings (06 §4). */
const CURRENT: ReadonlyMap<string, Command> = new Map<string, Command>([
  ["setup", command(["template", "timezone", "host", "scope", "yes", "device"], setupCommand)],
  ["login", command(["server", "device"], loginCommand)],
  ["logout", command([], logoutCommand)],
  ["open", command(["print"], openCommand)],
  [
    "profile list",
    command([], async (o) => {
      if (o.args.length > 0) throw new UsageError(TEXTS.profileListArgs);
      const p = await readProfiles(o.home);
      const all: [string, string][] = [
        ["local", socketOf(o)],
        ["cloud", CLOUD_SERVER],
        ...[...p.servers].sort(([a], [b]) => (a < b ? -1 : 1)),
      ];
      return {
        json: { current: p.current, profiles: all.map(([name, at]) => ({ name, at })) },
        lines: all.map(([n, at]) =>
          n === p.current
            ? t`* ${profileName(n)}  ${shellLine([at])}  (${words(TEXTS.profileInUse)})`
            : t`  ${profileName(n)}  ${shellLine([at])}`,
        ),
      };
    }),
  ],
  [
    "profile use",
    command([], async (o) => {
      const [name, ...extra] = o.args;
      if (name === undefined || extra.length > 0) throw new UsageError(TEXTS.profileArgs);
      // Not of the form: the same usage error as --profile's (06 §6.2), not an unknown profile.
      if (!PROFILE_NAME.test(name)) throw new UsageError(TEXTS.profileBad);
      await useProfile(o.home, name);
      return {
        json: { current: name },
        lines: [t`${words(TEXTS.profileNow)} ${profileName(name)}`],
      };
    }),
  ],
  [
    "connect",
    userOnly(
      command(
        ["name", "scope", "slots", "apply", "yes"],
        connectCommand,
        undefined,
        TEXTS.connectUnknown,
      ),
    ),
  ],
  [
    "artifact blocks",
    command([], async (o, client) => {
      if (o.args.length > 1) throw new UsageError(TEXTS.artifactBlocksArgs);
      const type = o.args[0];
      const r = await (await client()).artifacts.catalog(
        type !== undefined ? { block_type: type } : {},
      );
      return { json: r, lines: artifactBlocks(r, type !== undefined) };
    }),
  ],
  [
    "artifact list",
    command(["slot"], async (o, client) => {
      if (o.args.length > 0) throw new UsageError(TEXTS.artifactListArgs);
      const slot = ownString(o, "slot");
      const r = await (await client()).artifacts.list({
        ...(slot !== undefined ? { slot } : {}),
        ...(o.limit !== undefined ? { limit: o.limit } : {}),
        ...(o.cursor !== undefined ? { cursor: o.cursor } : {}),
      });
      return { json: r, lines: artifactList(r) };
    }),
  ],
  [
    "artifact get",
    command(["rev", "eval", "param"], async (o, client) => {
      const [artifact, ...extra] = o.args;
      if (artifact === undefined || extra.length > 0) throw new UsageError(TEXTS.artifactGetArgs);
      const rev = ownString(o, "rev");
      if (rev !== undefined && !/^[1-9][0-9]{0,15}$/.test(rev))
        throw new UsageError(TEXTS.artifactRevInvalid);
      const evaluate = ownFlag(o, "eval");
      // Each --param name=value, as the Spec's parameter reads it (05-surfaces §14): with --eval.
      const given = ownList(o, "param");
      if (given.length > 0 && !evaluate) throw new UsageError(TEXTS.artifactParamNeedsEval);
      const params: Record<string, string> = {};
      for (const p of given) {
        const i = p.indexOf("=");
        if (i <= 0) throw new UsageError(TEXTS.artifactParamForm);
        const k = p.slice(0, i);
        if (Object.hasOwn(params, k)) throw new UsageError(TEXTS.artifactParamTwice);
        params[k] = p.slice(i + 1);
      }
      const c = await client();
      const r = await c.artifacts.get({
        artifact,
        ...(rev !== undefined ? { rev: Number(rev) } : {}),
        ...(evaluate ? { evaluate: true } : {}),
        ...(given.length > 0 ? { params } : {}),
        ...(o.limit !== undefined ? { limit: o.limit } : {}),
        ...(o.cursor !== undefined ? { cursor: o.cursor } : {}),
      });
      return {
        json: r,
        lines: artifactGot(r, placeOf(c), rev !== undefined ? Number(rev) : undefined),
      };
    }),
  ],
  ["artifact create", command(["note"], artifactCreateCommand)],
  ["artifact update", command(["id", "base-rev", "patch", "note"], artifactUpdateCommand)],
  ["artifact restore", command(["id", "base-rev", "to"], artifactRestoreCommand)],
  ["artifact delete", command(["id", "base-rev", "yes"], artifactDeleteCommand)],
  ["artifact share", userOnly(command(["print"], shareCommand))],
  ["artifact shares", userOnly(command([], (o, client) => sharesCommand(o.args, client)))],
  [
    "artifact unshare",
    userOnly(command(["id"], (o, client) => unshareCommand(artifactIdOf(o), o.args, client))),
  ],
  ["artifact unpublish", userOnly(command([], (o, client) => unpublishCommand(o.args, client)))],
  [
    "artifact health",
    command([], async (o, client) => {
      const [artifact, ...extra] = o.args;
      if (artifact === undefined || extra.length > 0)
        throw new UsageError(TEXTS.artifactHealthArgs);
      const r = await (await client()).artifacts.health({ artifact });
      return { json: r, lines: artifactHealth(r) };
    }),
  ],
  [
    "activity list",
    command(
      ["slot", "after", "before", "order", "exclude-self", "include-principals", "follow"],
      activityListCommand,
    ),
  ],
  [
    "activity tables",
    command(["after"], async (o, client) => {
      const [slot, ...extra] = o.args;
      if (slot === undefined || extra.length > 0) throw new UsageError(TEXTS.activityTablesArgs);
      const after = ownString(o, "after");
      const r = await (await client()).activityTables({
        slot,
        ...(after !== undefined ? { after: positionArg(after, false) as ActivityPosition } : {}),
      });
      return { json: r, lines: activityTables(r) };
    }),
  ],
  [
    "connection list",
    userOnly(
      command([], async (o, client) => {
        if (o.args.length > 0) throw new UsageError(TEXTS.connectionsListArgs);
        const r = await (await client()).connections.list({
          include_revoked: true,
          ...(o.limit !== undefined ? { limit: o.limit } : {}),
          ...(o.cursor !== undefined ? { cursor: o.cursor } : {}),
        });
        return { json: r, lines: connectionsList(r) };
      }),
    ),
  ],
  ["connection revoke", userOnly(command(["yes"], revokeCommand, undefined, TEXTS.revokeUnknown))],
  ["connection rename", userOnly(command([], renameCommand, undefined, TEXTS.renameUnknown))],
  [
    "connection slots",
    userOnly(command(["add", "remove", "all", "yes"], slotsCommand, undefined, TEXTS.slotsUnknown)),
  ],
  ["snippet", command(["lang", "write", "remove", "yes"], snippetCommand)],
  ["skill", command(["path", "out", "host"], skillCommand)],
  ["skill install", command(["skill", "yes"], skillInstallCommand)],
  ["skill uninstall", command(["skill", "yes", "force"], skillUninstallCommand)],
  ["pending", pendingListCommand],
  ["pending list", pendingListCommand],
  [
    "pending resolve",
    command(
      ["candidate", "item-ver", "note", "evidence-json", "yes"],
      resolveCommand,
      undefined,
      TEXTS.unknownOutcome,
    ),
  ],
  [
    "pending show",
    command([], async (o, client) => {
      const [id, ...extra] = o.args;
      if (id === undefined || extra.length > 0 || !/^pi_/.test(id))
        throw new UsageError(TEXTS.pendingShowArgs);
      const r = await (await client()).pending({ id: id as `pi_${string}` });
      return { json: r, lines: pendingDetail(r, new Date()) };
    }),
  ],
  ["deletion status", command([], async (o, client) => deletionStatus(o.args, client))],
  // The tenant's whole-slot deletions (06 §5.3): a user session only; a privacy deletion is an item,
  // listed by `pending --type deletion`.
  [
    "deletion list",
    userOnly(
      command(["state"], async (o, client) => {
        if (o.args.length > 0) throw new UsageError(TEXTS.deletionListArgs);
        const state = ownString(o, "state");
        if (state !== undefined && !["pending", "cancelled", "executed"].includes(state))
          throw new UsageError(TEXTS.deletionStateBad);
        const r = await (await client()).slots.listDeletions({
          kind: "slot",
          ...(state !== undefined ? { state: state as never } : {}),
          ...(o.limit !== undefined ? { limit: o.limit } : {}),
          ...(o.cursor !== undefined ? { cursor: o.cursor } : {}),
        });
        return { json: r, lines: slotDeletionsList(r) };
      }),
    ),
  ],
  [
    "deletion preview",
    command(["source"], async (o, client) =>
      deletePreview(o.args, ownList(o, "source"), client, deletePage(o)),
    ),
  ],
  [
    "deletion cancel",
    command(
      ["yes"],
      async (o, client, io, env) =>
        deleteCancel(o.args, ownFlag(o, "yes"), client, deleteIO(o, io, env)),
      undefined,
      TEXTS.cancelUnknown,
    ),
  ],
  [
    "deletion apply",
    command(
      ["yes", "now"],
      async (o, client, io, env) =>
        deleteApply(
          o.args,
          ownFlag(o, "yes"),
          client,
          deleteIO(o, io, env),
          deletePage(o),
          ownFlag(o, "now"),
        ),
      previewAgain,
      TEXTS.deleteApplyUnknown,
    ),
  ],
  [
    "reads",
    userOnly(
      command(["connection", "since", "per-connection"], async (o, client) => {
        if (o.args.length > 0) throw new UsageError(TEXTS.readsArgs);
        const connection = ownString(o, "connection");
        const since = ownString(o, "since");
        // Each connection's latest n, in one call, not paged (04-contract `reads.list`): n from 1
        // to 50, checked here at both ends, before any call.
        const each = ownString(o, "per-connection");
        if (each !== undefined && !(/^[1-9][0-9]?$/.test(each) && Number(each) <= 50))
          throw new UsageError(TEXTS.perConnectionInvalid);
        if (each !== undefined && (o.limit !== undefined || o.cursor !== undefined))
          throw new UsageError(TEXTS.perConnectionNotPaged);
        const c = await client();
        const r = await c
          .readsList({
            ...(connection !== undefined ? { connection } : {}),
            ...(since !== undefined ? { since: sinceOf(since, new Date()) } : {}),
            ...(each !== undefined ? { per_connection: Number(each) } : {}),
            ...(o.limit !== undefined ? { limit: o.limit } : {}),
            ...(o.cursor !== undefined ? { cursor: o.cursor } : {}),
          })
          .catch((e: unknown) => {
            // n is in range, checked above: a service that has per_connection never refuses it as
            // malformed, so this one predates it (04-contract `reads.list`). No fallback.
            if (
              each !== undefined &&
              e instanceof ContractCallError &&
              e.code === "invalid_argument" &&
              e.body["reason"] === "malformed" &&
              e.body["param"] === "per_connection"
            )
              throw new UsageError(TEXTS.perConnectionOlderService);
            throw e;
          });
        return { json: r, lines: readsList(r) };
      }),
    ),
  ],
  [
    "source get",
    command([], async (o, client) => {
      const [id, ...extra] = o.args;
      if (id === undefined || extra.length > 0) throw new UsageError(TEXTS.sourcesGetArgs);
      const r = await (await client()).sources({ mode: "get", id: id as `s_${string}` });
      return { json: r, lines: sourceDetail(r) };
    }),
  ],
  [
    "export",
    userOnly(
      command(
        [
          "output",
          "after-seq",
          "include-pending-deletion",
          "encrypt",
          "passphrase-file",
          "yes",
          "force",
        ],
        async (o, client, io) => {
          if (o.args.length > 0) throw new UsageError(TEXTS.exportArgs);
          const lines = await exportCommand(
            {
              out: ownString(o, "output"),
              afterSeq: ownString(o, "after-seq"),
              includePendingDeletion: ownFlag(o, "include-pending-deletion"),
              encrypt: ownFlag(o, "encrypt"),
              passphraseFile: ownString(o, "passphrase-file"),
              yes: ownFlag(o, "yes"),
              force: ownFlag(o, "force"),
            },
            client,
            io,
          );
          // Stdout may be the export itself: the summary is for stderr only, `--json` or not.
          return { json: undefined, lines: [], errLines: lines, raw: true };
        },
        undefined,
        TEXTS.exportBroken,
      ),
    ),
  ],
  [
    "approve",
    userOnly(
      command(
        ["reject", "reject-all", "yes", "output", "encrypt", "passphrase-file", "force"],
        approveCommand,
        undefined,
        TEXTS.approveBroken,
      ),
    ),
  ],
  [
    "import",
    userOnly(
      command(["passphrase-file", "yes"], async (o, client, io, env) => {
        const r = await importCommand(
          {
            files: o.args,
            passphraseFile: ownString(o, "passphrase-file"),
            yes: ownFlag(o, "yes"),
          },
          client,
          {
            ...io,
            sayErr: (lines) =>
              io.err(`${render(lines, boundaryFor(io.stderrIsTTY, o.tags, env))}\n`),
          },
        );
        return { json: r.json, lines: r.lines };
      }),
    ),
  ],
  [
    "verify",
    userOnly(
      command(["repair", "yes", "covered"], async (o, client, io, env) => {
        if (o.args.length > 0) throw new UsageError(TEXTS.verifyArgs);
        if (ownFlag(o, "covered")) return verifyCovered(o, client);
        if (ownFlag(o, "repair")) return verifyRepair(o, client, io, env);
        if (ownFlag(o, "yes")) throw new UsageError(TEXTS.verifyYes);
        const r = await (await client()).logVerify();
        // Problems found: 9 (06 §6.2), with the result written all the same.
        return { json: r, lines: logVerified(r), exit: verifyFound(r) ? 9 : 0 };
      }),
    ),
  ],
  [
    "record read",
    command(
      [
        "where",
        "where-json",
        "order",
        "fields",
        "valid-at",
        "valid-during",
        "include-revoked",
        "detail",
      ],
      async (o, client) => {
        const [tableName, ...extra] = o.args;
        if (tableName === undefined || extra.length > 0)
          throw new UsageError(TEXTS.queryTableMissing);
        const c = await client();
        const wheres = ownList(o, "where");
        // The fields' types make the values (06 §4.7): one catalog read, only with --where.
        const fields =
          wheres.length > 0 ? await fieldsOf(c, tableName) : new Map<string, FieldInfo>();
        const where = [
          ...wheres.map((w, i) => parseCondition(w, fields, i + 1)),
          ...parseConditionsJson(ownList(o, "where-json")),
        ];
        const order = ownList(o, "order").map((x) => {
          const m = /^([A-Za-z][A-Za-z0-9_]{0,62})(?::(asc|desc))?$/.exec(x.trim());
          if (m === null) throw new UsageError(TEXTS.orderBad);
          return {
            field: m[1] as string,
            ...(m[2] !== undefined ? { dir: m[2] as "asc" | "desc" } : {}),
          };
        });
        const fieldsShown = (ownString(o, "fields") ?? "")
          .split(",")
          .map((x) => x.trim())
          .filter((x) => x !== "");
        const during = ownString(o, "valid-during");
        let validDuring: [string, string | null] | undefined;
        if (during !== undefined) {
          const [from, to, ...more] = during.split(",").map((x) => x.trim());
          if (from === undefined || from === "" || more.length > 0)
            throw new UsageError(TEXTS.validDuringBad);
          validDuring = [from, to === undefined || to === "" ? null : to];
        }
        const detail = ownString(o, "detail");
        if (detail !== undefined && detail !== "concise" && detail !== "detailed") {
          throw new UsageError(TEXTS.detailBad);
        }
        const validAt = ownString(o, "valid-at");
        const r = await c.query({
          table: tableName,
          ...(where.length > 0 ? { where: where as never } : {}),
          ...(order.length > 0 ? { order } : {}),
          ...(fieldsShown.length > 0 ? { fields: fieldsShown } : {}),
          ...(validAt !== undefined ? { valid_at: validAt } : {}),
          ...(validDuring !== undefined ? { valid_during: validDuring } : {}),
          ...(ownFlag(o, "include-revoked") ? { include_revoked: true } : {}),
          ...(detail !== undefined ? { detail } : {}),
          ...(o.limit !== undefined ? { limit: o.limit } : {}),
          ...(o.cursor !== undefined ? { cursor: o.cursor } : {}),
        });
        return { json: r, lines: queryResult(r) };
      },
      detailNotYet,
    ),
  ],
  // `record lookup`: not registered while its tool is not in this version (NOT_IN_THIS_VERSION).
  ...(NOT_IN_THIS_VERSION.has("record_lookup")
    ? []
    : [
        [
          "record lookup",
          command(["period", "group-by", "rows"], async (o, client) => {
            // The words as given, several arguments as one (`saveslot record lookup food spending`).
            const about = o.args.join(" ").trim();
            if (about === "") throw new UsageError(TEXTS.lookupMissing);
            if (o.limit !== undefined || o.cursor !== undefined)
              throw new UsageError(TEXTS.lookupNoLimit);
            const rows = ownString(o, "rows");
            if (rows !== undefined && !(/^(0|[1-9][0-9]?)$/.test(rows) && Number(rows) <= 50))
              throw new UsageError(TEXTS.lookupRowsInvalid);
            const period = ownString(o, "period");
            const groupBy = ownString(o, "group-by");
            const r = await (await client()).lookup({
              about,
              ...(period !== undefined ? { period } : {}),
              ...(groupBy !== undefined ? { group_by: groupBy as never } : {}),
              ...(rows !== undefined ? { rows: Number(rows) } : {}),
            });
            // ambiguous and no_match are answers, exit code 0 (06 §4.4).
            return { json: r, lines: lookupResult(r) };
          }),
        ] as const,
      ]),
  [
    "record sql",
    command(["param", "max-rows", "at"], async (o, client) => {
      const [statement, ...extra] = o.args;
      if (statement === undefined || extra.length > 0) throw new UsageError(TEXTS.sqlMissing);
      // Rows per page are the contract's max_rows (06 §4.7): --limit is not taken for them.
      if (o.limit !== undefined) throw new UsageError(TEXTS.sqlNoLimit);
      const maxRows = ownString(o, "max-rows");
      if (maxRows !== undefined && !/^[1-9][0-9]{0,8}$/.test(maxRows))
        throw new UsageError(TEXTS.maxRowsInvalid);
      // Each --param as text, in order: the service reads it as the type its use gives $n. A
      // boolean or a NULL is written in the statement itself.
      const params = ownList(o, "param");
      const at = ownString(o, "at");
      const r = await (await client()).sql({
        sql: statement,
        ...(params.length > 0 ? { params } : {}),
        ...(maxRows !== undefined ? { max_rows: Number(maxRows) } : {}),
        ...(at !== undefined ? { at } : {}),
        ...(o.cursor !== undefined ? { cursor: o.cursor } : {}),
      });
      return { json: r, lines: sqlResult(r) };
    }),
  ],
  [
    "history changes",
    command(
      ["since", "until", "key"],
      async (o, client) => {
        const [tableName, ref, ...extra] = o.args;
        const keys = ownList(o, "key");
        if (tableName === undefined || extra.length > 0 || (ref !== undefined && keys.length > 0))
          throw new UsageError(TEXTS.changesArgs);
        const since = ownString(o, "since");
        if (since === undefined) throw new UsageError(TEXTS.changesSince);
        const c = await client();
        let target: Record<string, unknown> = {};
        if (ref !== undefined) {
          if (/^r_/.test(ref)) target = { row: ref };
          else if (/^e_/.test(ref)) target = { entity: ref };
          else throw new UsageError(TEXTS.changesArgs);
        } else if (keys.length > 0) {
          target = { entity_key: entityKey(o, await fieldsOf(c, tableName)) };
        }
        // An operation number as one; how long ago (`15m`, as `reads --since` takes it) as the
        // moment it was; a moment, or `my_last_read`, as written (the service checks).
        const point = (v: string) =>
          /^[0-9]{1,15}$/.test(v)
            ? Number(v)
            : /^[0-9]{1,9}(s|m|h|d)$/.test(v.trim())
              ? sinceOf(v, new Date())
              : v;
        const until = ownString(o, "until");
        const r = await c.history({
          table: tableName,
          ...target,
          mode: "changes",
          since: point(since),
          ...(until !== undefined ? { until: point(until) } : {}),
          ...(o.limit !== undefined ? { limit: o.limit } : {}),
          ...(o.cursor !== undefined ? { cursor: o.cursor } : {}),
        } as never);
        return { json: r, lines: changesResult(r as unknown as ChangesResult) };
      },
      (e) =>
        e.code === "read_first" && e.body["target"] === "table"
          ? TEXTS.changesReadFirst
          : undefined,
    ),
  ],
  [
    "slot create",
    command(
      ["template", "file", "timezone"],
      async (o, client) => {
        const { doc, chosen } = await documentFor(o);
        const r = await (await client()).schemaDraft({ document: doc });
        return { json: r, lines: slotCreated(r, chosen) };
      },
      // The time zone the command line gave, refused: say so, and what it takes.
      (e, o) => timezoneHint(e, ownString(o, "timezone") !== undefined),
    ),
  ],
  [
    "slot remove",
    userOnly(command(["yes"], slotRemoveCommand, undefined, TEXTS.slotRemoveUnknown)),
  ],
  // A whole slot with all its data (06 §5.3): the user session's; no --yes (it is not in TAKES_YES).
  [
    "slot delete",
    userOnly(
      command(["now", "preview"], async (o, client, io, env) => {
        const [which, ...extra] = o.args;
        if (which === undefined || extra.length > 0) throw new UsageError(TEXTS.slotDeleteArgs);
        const all = await allSlots(await client());
        // By ID first; by name only when no ID is it, as `slot remove`.
        const found = all.find((x) => x.slot_id === which) ?? all.find((x) => x.slot === which);
        if (found === undefined) throw new Failed(TEXTS.slotNotFound, 4);
        return slotDelete(
          { slot_id: found.slot_id },
          { now: ownFlag(o, "now"), preview: ownFlag(o, "preview") },
          client,
          deleteIO(o, io, env),
        );
      }),
    ),
  ],
  [
    "policy show",
    command([], async (o, client) => {
      const [slot, ...extra] = o.args;
      if (slot === undefined || extra.length > 0) throw new UsageError(TEXTS.policyShowArgs);
      const r = await (await client()).slots.policy({ slot });
      return { json: r, lines: policyShown(r) };
    }),
  ],
  [
    "policy set",
    userOnly(
      command(["allow", "deny", "undo-revoke-others", "schema-changes", "yes"], policySetCommand),
    ),
  ],
  [
    "slot describe",
    command(["tables"], async (o, client) => {
      const [slot, ...named] = o.args;
      if (slot === undefined) throw new UsageError(TEXTS.slotShowMissing);
      const listed = [
        ...named,
        ...(ownString(o, "tables") ?? "").split(",").filter((x) => x.trim() !== ""),
      ].map((x) => x.trim());
      const c = await client();
      // No tables named: every table of the slot, as the list gives them.
      const tables = listed.length > 0 ? listed : await tablesOf(c, slot);
      const qualified = tables.map((x) => (x.includes(".") ? x : `${slot}.${x}`));
      // The table level takes at most 10 tables a call (04-contract-types §4.2).
      const parts: CatalogTables[] = [];
      for (let i = 0; i < qualified.length; i += 10) {
        parts.push(await c.catalog({ level: "table", tables: qualified.slice(i, i + 10) }));
      }
      const r: CatalogTables = {
        level: "table",
        tables: parts.flatMap((x) => x.tables),
        ...(parts.some((x) => x.warnings !== undefined)
          ? { warnings: parts.flatMap((x) => x.warnings ?? []) }
          : {}),
        ...(parts.some((x) => x.notices !== undefined)
          ? { notices: parts.flatMap((x) => x.notices ?? []) }
          : {}),
      };
      return { json: r, lines: catalogTables(r) };
    }),
  ],
  [
    "slot list",
    command([], async (o, client) => {
      const r = await (await client()).catalog({
        level: "list",
        ...(o.limit !== undefined ? { limit: o.limit } : {}),
        ...(o.cursor !== undefined ? { cursor: o.cursor } : {}),
      });
      return { json: r, lines: catalogList(r) };
    }),
  ],
  [
    "slot templates",
    command([], async () => ({
      json: { templates: [...TEMPLATES.keys()] },
      lines: schemaTemplates(),
    })),
  ],
  ["slot definition", slotDefinitionCommand],
  ["slot change", slotChangeCommand],
  ["history show", historyShowCommand],
  ["history as-of", historyAsOfCommand],
  ["source find", sourceFindCommand],
  ["channel list", channelListCommand],
  ["channel tables", channelTablesCommand],
  ["skill read", skillReadCommand],
  ["record write", writeCommand("record_write")],
  ["record undo", writeCommand("record_undo")],
  ["record upsert", writeCommand("record_upsert")],
  ["connect shell", userOnly(command(["name", "scope", "slots"], connectShellCommand))],
  ["help agent", helpAgentCommand],
]);

/**
 * The old spellings (06 §4 «The command list»): each with the command it runs as. They work in
 * 0.5.x and 0.6.x and say the new spelling on stderr; 0.7.0 removes them.
 */
export const OLD_SPELLINGS: ReadonlyMap<string, string> = new Map([
  ["query", "record read"],
  ["sql", "record sql"],
  ["sources", "source find"],
  ["sources list", "source find"],
  ["sources search", "source find"],
  ["sources get", "source get"],
  ["history", "history show"],
  ["slot show", "slot describe"],
  ["schema templates", "slot templates"],
  ["schema get", "slot definition"],
  ["schema draft", "slot create"],
  ["connections list", "connection list"],
  ["connections revoke", "connection revoke"],
  ["connections rename", "connection rename"],
  ["connections slots", "connection slots"],
  ["delete", "deletion preview"],
  ["delete preview", "deletion preview"],
  ["delete apply", "deletion apply"],
  ["delete cancel", "deletion cancel"],
  ["delete status", "deletion status"],
]);

/** The old spellings that do not run as their new command does, with how they run. */
const OLD_OWN: ReadonlyMap<string, Command> = new Map([
  ["history", historyOld],
  ["delete", deleteOld],
  ["schema draft", schemaDraftOld],
  // `sources search` takes words: without them, a usage error as it was.
  [
    "sources search",
    command(sourceFindCommand.options, async (o, client, io, env) => {
      if (o.args.join(" ").trim() === "") throw new UsageError(TEXTS.sourcesSearchArgs);
      return sourceFindCommand.run(o, client, io, env);
    }),
  ],
]);

const COMMANDS: ReadonlyMap<string, Command> = new Map<string, Command>([
  ...CURRENT,
  ...[...OLD_SPELLINGS].map(([old, now]): [string, Command] => [
    old,
    {
      ...((OLD_OWN.get(old) ?? CURRENT.get(now)) as Command),
      // `delete --source` previews and asks: the two commands that do it now.
      old: old === "delete" ? `${now}, then saveslot deletion apply` : now,
    },
  ]),
]);

/**
 * The commands with no MCP tool (06 §4 «The command list»): the service and its operation, what
 * only the user can do, the templates, a deletion's cancellation and status, the texts and the
 * skill, the artifacts'. Every other command is a tool's, one to one (`commandOf`).
 */
export const NO_TOOL: ReadonlySet<string> = new Set([
  "setup",
  "login",
  "logout",
  "profile list",
  "profile use",
  "connect",
  "connect shell",
  "connection list",
  "connection revoke",
  "connection rename",
  "connection slots",
  "policy show",
  "policy set",
  "slot remove",
  "slot delete",
  "reads",
  "verify",
  "export",
  "import",
  // What the web viewer asked for, confirmed by the user (13-web-viewer/08-reverification).
  "approve",
  // The web viewer in the browser, with the user session (13-web-viewer/03-local-access).
  "open",
  "slot templates",
  "deletion cancel",
  "deletion list",
  "deletion status",
  // Its MCP tool comes later (06 §4).
  "activity list",
  "activity tables",
  "snippet",
  "skill",
  "skill install",
  "skill uninstall",
  "help agent",
  "pending",
  "artifact restore",
  "artifact health",
  "artifact share",
  "artifact shares",
  "artifact unshare",
  "artifact unpublish",
]);

/** The commands that take `--yes` (06 §4, global options): any other given it is a usage error. */
export const TAKES_YES: ReadonlySet<string> = new Set([
  "setup",
  "connect",
  "slot remove",
  "connection slots",
  "connection revoke",
  "policy set",
  "pending resolve",
  "deletion apply",
  "deletion cancel",
  "export",
  "import",
  "approve",
  "artifact delete",
  "snippet",
  "skill install",
  "skill uninstall",
  "verify",
]);

/** The commands' names (`slot list`, `query`): for the tests of each one's `--help`. */
export const COMMAND_NAMES: readonly string[] = [...COMMANDS.keys()];

/** The commands' names by their new spellings, and the options each takes. */
export const CURRENT_OPTIONS: ReadonlyMap<string, readonly string[]> = new Map(
  [...CURRENT].map(([k, c]) => [k, c.options]),
);

/** How untrusted values are written on a stream (06 §6.4). */
function boundaryFor(isTTY: boolean, tags: Options["tags"], env: Env): Boundary {
  if (tags === "always") return { kind: "tagged" };
  if (isTTY) {
    const color = (env["NO_COLOR"] ?? "") === "" && env["TERM"] !== "dumb";
    return { kind: "terminal", color };
  }
  return tags === "never" ? { kind: "plain" } : { kind: "tagged" };
}

type Env = Readonly<Record<string, string | undefined>>;

/**
 * `--scope -write` as 06 §3.2 writes it: a value that begins with `-` is taken for an option by the
 * parser, so `--scope` and such a value are joined (`--scope=-write`) first.
 */
function scopeValuesJoined(argv: readonly string[]): string[] {
  const out: string[] = [];
  const snippet = firstWord(argv) === "snippet";
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    const next = argv[i + 1];
    if (a === "--") {
      out.push(...argv.slice(i));
      break;
    }
    if (a === "--scope" && next !== undefined && next.startsWith("-") && next !== "--") {
      out.push(`--scope=${next}`);
      i++;
    } else if (snippet && a === "--remove" && (next === undefined || next.startsWith("-"))) {
      // `snippet --remove` is a flag (06 §4.4), while `connection slots --remove` takes slots:
      // given with nothing after it, it is given empty.
      out.push("--remove=");
    } else out.push(a);
  }
  return out;
}

/** The command's first word: the first argument that is not an option or an option's value. */
function firstWord(argv: readonly string[]): string | undefined {
  const valued = new Set([
    "--limit",
    "--cursor",
    "--untrusted-tags",
    "--profile",
    "--home",
    ...Object.entries(OWN_OPTIONS)
      .filter(([, v]) => v.type === "string")
      .map(([k]) => `--${k}`),
  ]);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === "--") return argv[i + 1];
    if (!a.startsWith("-")) return a;
    if (valued.has(a)) i++;
  }
  return undefined;
}

/** Runs one command line (without the program name); resolves with its exit code. */
export async function run(
  argv: readonly string[],
  env: Env,
  io: CliIO,
  services?: SetupServices,
): Promise<number> {
  let values: Record<string, string | string[] | boolean | undefined>;
  let positionals: string[];
  let tokens: ReturnType<typeof parseArgs>["tokens"];
  try {
    ({ values, positionals, tokens } = parseArgs({
      args: scopeValuesJoined(argv),
      options: {
        json: { type: "boolean" },
        limit: { type: "string" },
        cursor: { type: "string" },
        "untrusted-tags": { type: "string" },
        profile: { type: "string" },
        home: { type: "string" },
        help: { type: "boolean", short: "h" },
        // The commands' own options, checked against the command below.
        ...OWN_OPTIONS,
      },
      strict: true,
      allowPositionals: true,
      tokens: true,
    }));
  } catch (e) {
    // The message echoes the arguments, the user's text: written as untrusted.
    const said = [...t`${words(TEXTS.badArguments)} `, untrusted((e as Error).message)];
    io.err(`${render([said], boundaryFor(io.stderrIsTTY, "auto", env))}\n`);
    return 2;
  }
  if (values["help"] === true || positionals.length === 0) {
    // A command's own usage (setup's has its options); a word not a command, the commands' list.
    const word = values["help"] === true ? positionals[0] : undefined;
    const usage =
      word === "setup"
        ? TEXTS.setupUsage([...TEMPLATES.keys()])
        : ((word !== undefined ? TEXTS.ownUsage(word) : undefined) ?? TEXTS.usage);
    (values["help"] === true ? io.out : io.err)(`${usage}\n`);
    return values["help"] === true ? 0 : 2;
  }
  const profile = typeof values["profile"] === "string" ? values["profile"] : undefined;
  if (profile !== undefined && !PROFILE_NAME.test(profile)) {
    io.err(`${TEXTS.usageError(TEXTS.profileBad)}\n`);
    return 2;
  }
  const tags = values["untrusted-tags"] ?? "auto";
  if (tags !== "auto" && tags !== "always" && tags !== "never") {
    io.err(`${TEXTS.usageError(TEXTS.untrustedTagsInvalid)}\n`);
    return 2;
  }
  let limit: number | undefined;
  if (values["limit"] !== undefined) {
    const l = String(values["limit"]);
    if (!/^[1-9][0-9]{0,8}$/.test(l)) {
      io.err(`${TEXTS.usageError(TEXTS.limitInvalid)}\n`);
      return 2;
    }
    limit = Number(l);
  }
  // A command of two words (`slot list`), or of one (`query <table>`).
  const two = COMMANDS.get(positionals.slice(0, 2).join(" "));
  const found = two ?? COMMANDS.get(positionals[0] ?? "");
  const words_ = two !== undefined ? 2 : 1;
  if (found === undefined) {
    io.err(`${TEXTS.unknownCommand}\n`);
    return 2;
  }
  // A command's option of one value given twice is not taken as the last one given (06 §6.2).
  for (const [k, spec] of Object.entries(OWN_OPTIONS)) {
    if (spec.type !== "string" || "multiple" in spec) continue;
    if ((tokens ?? []).filter((x) => x.kind === "option" && x.name === k).length > 1) {
      io.err(`${TEXTS.usageError(TEXTS.optionTwice)}\n`);
      return 2;
    }
  }
  const own: Record<string, OwnValue> = {};
  for (const k of Object.keys(OWN_OPTIONS) as OwnOption[]) {
    const v = values[k];
    if (v === undefined) continue;
    if (!found.options.includes(k)) {
      io.err(`${TEXTS.usageError(TEXTS.optionNotHere(k))}\n`);
      return 2;
    }
    own[k] = v as OwnValue;
  }
  // An old spelling: what it is now, on stderr; it runs all the same (06 §4).
  if (found.old !== undefined) {
    io.err(`${TEXTS.oldSpelling(positionals.slice(0, words_).join(" "), found.old)}\n`);
  }
  // Who may run it (06 §2, §8.3): checked before anything is sent.
  if (found.who === "user" && env["SAVESLOT_TOKEN"] !== undefined) {
    io.err(`${TEXTS.needsSession}\n`);
    return 6;
  }
  if (found.who === "connection" && env["SAVESLOT_TOKEN"] === undefined) {
    io.err(`${TEXTS.writeNeedsToken}\n`);
    return 6;
  }
  const o: Options = {
    json: values["json"] === true,
    limit,
    cursor: typeof values["cursor"] === "string" ? values["cursor"] : undefined,
    tags,
    home: resolve(
      typeof values["home"] === "string" ? values["home"] : join(homedir(), ".saveslot"),
    ),
    args: positionals.slice(words_),
    own,
    services,
    profile,
  };
  // The profile's server and credential (06 §2): the local service with its session, or a server
  // with its sign-in, renewed once on a refused token. `setup` sets up this computer: local only.
  // Whether a client went to a server: its failures are then the server's, not the local service's.
  let remote = false;
  const client = async () => {
    if (found === COMMANDS.get("setup") && (profile === undefined || profile === "local")) {
      const credential = await resolveCredential({ home: o.home, env });
      return localClient(o, credential.token);
    }
    // A server profile's failures are the server's from here on, its sign-in's renewal included.
    remote = (await serverOf(o)) !== undefined;
    const c = await resolveProfileCredential({
      home: o.home,
      env,
      ...(profile !== undefined ? { profile } : {}),
    });
    if (c.server === undefined) return localClient(o, c.token);
    const renew = async (rejected: string) =>
      await resolveProfileCredential({ home: o.home, env, profile: c.profile, rejected });
    return createClient({
      server: c.server,
      token: c.token,
      ...(c.kind === "session" ? { renew } : {}),
    });
  };
  try {
    const r = await found.run(o, client, io, env);
    if (r.errLines !== undefined && r.errLines.length > 0) {
      io.err(`${render(r.errLines, boundaryFor(io.stderrIsTTY, o.tags, env))}\n`);
    }
    const text = r.raw
      ? undefined
      : o.json
        ? `${jsonText(r.json)}\n`
        : r.plain !== undefined
          ? `${r.plain}\n`
          : r.lines.length > 0
            ? `${render(r.lines, boundaryFor(io.stdoutIsTTY, o.tags, env))}\n`
            : undefined;
    if (text !== undefined && (await io.out(text)) === false) {
      const said: Line[] = [[words(TEXTS.outputLost)], ...((await r.unwritten?.()) ?? [])];
      io.err(`${render(said, boundaryFor(io.stderrIsTTY, o.tags, env))}\n`);
      return 1;
    }
    return r.exit ?? 0;
  } catch (e) {
    if (e instanceof UsageError) {
      io.err(`${TEXTS.usageError(e.text)}\n`);
      return 2;
    }
    if (e instanceof NotDone) {
      io.err(`${e.text}\n`);
      return 8;
    }
    if (e instanceof Failed) {
      io.err(`${e.text}\n`);
      return e.exit;
    }
    const d = describeError(e, { remote, ...(found.records === true ? { records: true } : {}) });
    const hint = e instanceof ContractCallError ? found.hint?.(e, o) : undefined;
    if (hint !== undefined) d.lines.push(t`  ${words(hint)}`);
    // The request went and the answer did not come: say where to see whether it took effect.
    if (e instanceof TransportError && e.code === "broken" && found.whenBroken !== undefined) {
      d.lines.push(t`  ${words(found.whenBroken)}`);
    }
    if (o.json && e instanceof ContractCallError) io.out(`${jsonText({ error: e.body })}\n`);
    io.err(`${render(d.lines, boundaryFor(io.stderrIsTTY, o.tags, env))}\n`);
    return d.exit;
  }
}
