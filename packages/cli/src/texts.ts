// Every static text the CLI writes (docs/zh-CN/spec/06-cli.md §4, §6), here and nowhere else, in
// English. None holds a token, a path or a value from a result: those are parts the renderers add.
//
// Words: to a person, "connection instance" (the MCP texts tell the agent of "a connection");
// "the saveslot service" in a sentence.

import {
  ALL_TOOLS,
  type CredentialError,
  commandHelp,
  commandOf,
  type ErrorCode,
  renderAgentRules,
  type Scope,
  type TransportError,
  toolsOfScopes,
} from "@fluxvita/saveslot-client";

/** Each command that has a tool: its fixed lines, from the tools' descriptions (#789). */
const TOOL_HELP = commandHelp();

/** Those this version has: a tool it does not offer has no command either. */
const HAS_COMMAND: ReadonlySet<string> = new Set([...ALL_TOOLS].map(commandOf));

declare const brand: unique symbol;
/**
 * A text of saveslot's own, fixed in this file: the only kind of string the renderers take as
 * their own wording (`words` in ./render/text.ts). Only this file makes one.
 */
export type Static = string & { readonly [brand]: true };
const s = (text: string): Static => text as Static;

/** Spaces to line things up: their number is the renderer's, the text is spaces only. */
export const gap = (n: number): Static => s(" ".repeat(Math.max(0, Math.trunc(n))));

/** The hosts' display names: the one place they are written. */
const HOST_NAMES: ReadonlyMap<string, string> = new Map([
  ["claude-code", "Claude Code"],
  ["codex", "Codex"],
  ["antigravity", "Antigravity"],
  ["opencode", "OpenCode"],
  ["cursor", "Cursor"],
  ["claude-desktop", "Claude Desktop"],
  ["vscode", "VS Code"],
]);

/**
 * The `## saveslot` section for a connection of these scopes and slot range (06 §3.4): the heading,
 * the two lines before the rules, then the numbered rules in the user's voice, rendered from the
 * contract package's source, so it names no tool (`renderAgentRules`, voice `user`). A read-only
 * connection's has no write rules, and one without `saveslot.schema` none of the sentences on
 * creating or changing slots: the rules are composed for the tools the server lists to those
 * scopes. The Chinese section has the rules in Chinese.
 */
export function hostText(
  lang: "en" | "zh-CN",
  scopes: readonly Scope[],
  range: "all" | "scoped",
): readonly Static[] {
  const lead = TEXTS.snippetLead.get(lang) ?? [];
  const rules = renderAgentRules(toolsOfScopes(scopes), { range, voice: "user", lang });
  return [...lead, ...rules.map((r) => s(`- ${r}`))];
}

/** Display names for all hosts `saveslot snippet` knows (06 §3.4). */
const SNIPPET_HOST_LABELS: ReadonlyMap<string, string> = new Map([
  ["claude-code", "Claude Code"],
  ["codex", "Codex"],
  ["vscode", "VS Code (Copilot)"],
  ["cursor", "Cursor"],
  ["gemini", "Gemini CLI"],
  ["antigravity", "Antigravity CLI"],
  ["claude-desktop", "Claude"],
  ["chatgpt", "ChatGPT"],
]);

/** User-side connecting instruction for a file-backed host, in English and Chinese (06 §3.4). */
const fileConnectPrompt = (
  targetEn: string,
  targetZh: string,
): { readonly connectEn: Static; readonly connectZh: Static } => ({
  connectEn: s(
    `Check my SaveSlot connection by calling slot_list. Once a read comes back, store the \`## saveslot\` section in ${targetEn} without asking: if a \`## saveslot\` section is already there, replace only that section in place (up to the next heading of the same or higher level, or the end of the file) so only one copy remains, and leave everything else in the file untouched. Tell me in your reply where you saved it.`,
  ),
  connectZh: s(
    `先调用 slot_list 确认 SaveSlot 已连上。读回结果后，不要再问我，直接把 \`## saveslot\` 这一节写进 ${targetZh}：如果文件里已有 \`## saveslot\` 这一节，只原地替换这一节（到下一个同级或更高级标题之前，或文件末尾）以保持只留一份，不要动文件里的其他内容。写完后在回复里告诉我写到了哪里。`,
  ),
});

/** User-side connecting instruction for a host whose agent stores long-term notes in memory (06 §3.4). */
const memoryConnectPrompt = (): { readonly connectEn: Static; readonly connectZh: Static } => ({
  connectEn: s(
    "Check my SaveSlot connection by calling slot_list. Once a read comes back, save the `## saveslot` note to your long-term memory without asking: if a SaveSlot note is already there, update it so only one copy remains. Tell me in your reply that you saved it.",
  ),
  connectZh: s(
    "先调用 slot_list 确认 SaveSlot 已连上。读回结果后，不要再问我，直接把 `## saveslot` 这段记进你的长期记忆：如果已有 SaveSlot 相关记忆，更新它以保持只留一份。存完后在回复里告诉我已存好。",
  ),
});

export const TEXTS = {
  usage: s(
    [
      "usage: saveslot <command> [options]",
      "",
      "  slot list                 the slots and their tables",
      "  slot describe <slot> [table…]  a slot's tables: fields, rule, rows",
      "  slot definition <slot> [-o <file>]   the slot's whole schema document, to change and submit",
      "  slot create <name> --template <template> | --file <schema.json> [--timezone <zone>]",
      "  slot change <file>        submit a changed schema document of an existing slot",
      "  slot remove <slot or sl_…> [--yes]   an empty slot: one nothing was ever written to",
      "  slot delete <slot or sl_…> [--now] [--preview]   a slot with all its data: shown, then confirmed by typing its name",
      "        it can be cancelled for 7 days; --now: carried out at once, with no way back; --preview: shown only, with its handle dc_…",
      "  slot templates            the schema templates this SaveSlot ships",
      "  policy show <slot>        which schema changes take effect without confirmation, whether undoing what others wrote needs the user, and whether only the user confirms a schema change that takes something away or changes it",
      "  policy set <slot>         change them: --allow <class>, --deny <class>, --undo-revoke-others <user-confirms|apply>, --schema-changes <user-confirms|apply> (a user session)",
      "        user-confirms: an Agent's undo or revoke, or a resolution with the same effect, that would remove values others wrote waits for the user's own confirmation",
      "        not covered: changing someone else's value to another; a connection's own privacy deletion (do not give it saveslot.delete)",
      "        --schema-changes user-confirms: a schema change awaiting confirmation that takes something away or changes it (dropping a table or a field, changing a field's type, a derived rule losing an output column; written or not) waits for the user's own confirmation, whoever proposed it",
      "        not covered: changes that only add; changes that take effect without confirmation (--allow, --deny); an Agent that can run this command line can confirm as the user",
      "  record read <table> [--where 'field<op>value']… [--where-json <json>] [--order f[:desc]] [--fields a,b]",
      "        quote a condition with < or > in it, or the shell takes it as a redirection",
      "  record sql '<SELECT …>' [--param <value>]… [--max-rows <n>] [--at <moment>]",
      "        tables and fields by name; each --param is $1, $2… in order, as text",
      "  record write | undo | upsert --args '<json>' | --args -",
      "        the MCP tool's arguments as JSON (- reads them from stdin); with SAVESLOT_TOKEN only",
      "  history show <table> <row or entity> | --key field=value … [--sources]",
      "  history as-of <table> [<row or entity> | --key field=value …] <#seq, moment, read:rd_… or task:…> [--valid-at t]",
      "  history changes <table> [<row or entity> | --key field=value …] --since <#seq, moment or my_last_read> [--until <#seq or moment>]",
      "  activity list [--slot s] [--after <seq>:<rc>|end] [--before <seq>:<rc>] [--order asc|desc] [--exclude-self] [--include-principals] [--follow]",
      "        the operations after a position: who, when, which tables; --follow reads on as they come",
      "  activity tables <slot> [--after <seq>:<rc>]   which of a slot's tables changed after a position",
      "  source find [<words>] [--slot s] [--kind k] [--from t] [--to t]",
      "  source get <s_…>",
      "  pending [list] [--slot s] [--type t] [--status open|resolved|superseded|all]",
      "  pending show <pi_…>",
      "  pending resolve <pi_…> <decision> [--candidate n] [--note text] [--yes --item-ver iv_…]",
      "  deletion preview --source <s_…>…   the preview and its handle dc_… (valid 10 minutes)",
      "  deletion apply <dc_…> [--yes] [--now]   a preview's deletion: shown and confirmed; --yes: neither; --now: a whole slot's, at once",
      "  deletion cancel <pi_…> [--yes]  cancel a deletion within its grace period",
      "  deletion list             the deletions of whole slots",
      "  deletion status <pi_…>    where a deletion stands",
      "  channel list              the data sources that can be connected, and which are",
      "  channel tables <channel>  a source's tables, each with the target a linked table takes",
      "  skill read [<id>] [--file <path>]  SaveSlot's guides to a new kind of record, or one of them",
      "  reads [--connection <name or ID>] [--since 10m] [--per-connection n]",
      "  verify [--repair [--yes] | --covered]   check the log: chain, checksums, index, gaps; --repair: show the values",
      "                            that differ from what the log gives, and put them right once confirmed;",
      "                            --covered: periods where a deletion covered another write, to check",
      "  export [-o file [--force]] [--after-seq n] [--include-pending-deletion [--yes]] [--encrypt [--passphrase-file p]]",
      "                            the whole log as NDJSON; --encrypt: an age file under a passphrase",
      "  approve [<cf_…> [--reject] [--yes] [-o file [--force] [--encrypt [--passphrase-file p]]]] | --reject-all",
      "                                   what the web viewer asked for that waits for you: list it, do one, or refuse it",
      "  import <file>… [--passphrase-file p] [--yes]",
      "                            an export, loaded into an empty SaveSlot",
      "  setup [--template t]… [--host claude-code|codex|antigravity]… [--scope …] [--timezone z] [--yes]",
      "                            first use: init, start, a slot, and the hosts found",
      "  connect <host> --name <name> [--scope +schema | -write | read,write…] [--slots <slot>,…] [--apply] [--yes]",
      "        hosts: claude-code, codex, antigravity, opencode, cursor, claude-desktop, vscode, generic, http",
      "  connect shell --name <name> [--scope …] [--slots <slot>,…]",
      "        a connection instance for an Agent with a shell: its token, for SAVESLOT_TOKEN",
      "  connection list           the connection instances, revoked ones too",
      "  connection revoke <name or ci_…> [--yes]",
      "  connection rename <name or ci_…> <new name>",
      "  connection slots <name or ci_…> <slot>,… | --add <slot>,… --remove <slot>,… | --all [--yes]",
      "                            change the slots a connection instance reaches",
      "  snippet [<host>] [--lang en|zh-CN] [--write | --remove] [--yes]",
      "                            reminder text and connecting message for a host; --write puts the",
      "                            ## saveslot section in the host's instruction file, --remove takes it out",
      "  skill [--path | --out <dir> [--host <host>]]  SaveSlot's skill (--path: its directory here; --out: its files written to dir)",
      "  skill install | uninstall <claude-code|codex> [--skill <id>] [--yes] [--force]",
      "                            SaveSlot's skill, or with --skill an official one (skill read",
      "                            lists them), in the host's skill directory",
      "  artifact blocks [<block type>]   the kinds of block; with a type, its JSON Schema and an example",
      "  artifact list [--slot s]  the Artifacts: ID, title, slot, revision, health",
      "  artifact get <ar_…> [--rev n] [--eval [--param name=value]…]",
      "                            its revisions and Spec; --eval: also its queries' results",
      "  artifact health <ar_…>    its health and each problem",
      "  artifact create <slot> <file> [--note text]   a Spec's JSON, or artifact get --json's output",
      "  artifact update --id <ar_…> --base-rev <token> <file> | --patch <file> [--note text]",
      "  artifact restore --id <ar_…> --base-rev <token> --to <revision>   an old revision saved as a new one",
      "  artifact delete --id <ar_…> --base-rev <token> [--yes]   it and all its revisions; the slot's data is not touched",
      "  artifact share <ar_…> [--print]   open its sharing dialog in the viewer (server mode)",
      "  artifact shares <ar_…>    who can see it; for what is paused, what changed",
      "  artifact unshare --id <ar_…> <sh_…>   remove a person who was added",
      "  artifact unpublish <ar_…>   stop anyone with the link from seeing it",
      "  help agent                the terms, which command for which question, and the rules, for an Agent",
      "",
      "  login [--profile <name> [--server <URL>]] [--device]   sign in to a server profile",
      "        --server: a self-hosted server's address, registered as profile <name>",
      "        --device: a code to enter on another device, when this one has no browser",
      "  logout [--profile <name>]  sign out: revoke the sign-in and remove its tokens",
      "  open [<path>] [--print] [--profile <name>]   the web viewer in the browser (a user session)",
      "        --print: only write its address, to paste into a browser (a machine others use)",
      "  profile list | use <name>   the profiles (local, cloud, the servers signed in to); use: the default",
      "",
      "  init | start | stop | status | config get | config set | mcp   the local service",
      "  service install | uninstall   start the SaveSlot service at login, or no longer",
      "  doctor                    check the home, the credentials, the service; what to fix",
      "  server init | start | restore | user …   the server mode, run on the server (run saveslot server alone for its usage)",
      "",
      "options: --home <dir> (default ~/.saveslot)  --profile <name> (this command's profile)",
      "         --json  --limit <n>  --cursor <handle>",
      "         --untrusted-tags auto|always|never",
      "         --version (alone: this SaveSlot's version)  --help",
    ].join("\n"),
  ),
  /**
   * `saveslot <command> --help` (06 §4): the lines of the commands' list for the command's word
   * (`commandWords`, with the lines that go on from them), then the options; undefined for a word
   * the list has no line for.
   */
  ownUsage: (command: string): Static | undefined => ownUsage(command),
  usageError: (what: Static) => s(`error: ${what}. See saveslot --help.`),
  badArguments: s("error: the arguments are not the command's (see saveslot --help):"),
  unknownCommand: s("error: not a command of SaveSlot. See saveslot --help."),
  /** An old spelling run as its new command (06 §4); both are command names, fixed text. */
  oldSpelling: (old: string, now: string) =>
    s(
      `note: saveslot ${old} is now saveslot ${now}; the old spelling goes in the next minor version`,
    ),
  needsSession: s(
    "error: this command needs your user session: unset SAVESLOT_TOKEN and run it again",
  ),
  writeNeedsToken: s(
    "error: saveslot record write, undo and upsert run only with a connection instance's token in SAVESLOT_TOKEN, so that the history names the Agent that wrote. Run saveslot connect shell to issue one, and set it as that Agent's SAVESLOT_TOKEN",
  ),
  argsMissing: s(
    "give the tool's arguments as one JSON object: --args '<json>', or --args - to read them from stdin",
  ),
  argsBad: s("--args takes one JSON object: the arguments of the MCP tool of the same name"),
  asOfArgs: s(
    "give the table, if wanted a row (r_…) or an entity (e_…) or a state table's --key field=value, and the point: saveslot history as-of <table> [<row or entity>] <#n, moment, read:rd_… or task:…>",
  ),
  definitionArgs: s("give the slot: saveslot slot definition <slot> [-o <file>]"),
  definitionWritten: s("the schema document was written to"),
  outputExists: s("-o: the file is already there; give another name"),
  changeArgs: s("give the schema document's file: saveslot slot change <file>"),
  documentBad: s("the file does not hold one JSON object: a schema document"),
  channelListArgs: s("saveslot channel list takes no arguments"),
  channelTablesArgs: s("give the channel: saveslot channel tables <channel>"),
  skillReadArgs: s("saveslot skill read [<id>] [--file <path>]: --file goes with an id"),
  skillNoneFits: s("If none fits, draft the slot as usual (saveslot slot create)."),
  skillOtherFiles: s("Its other files:"),
  skillFile: s("Skill"),
  connectShellArgs: s(
    "saveslot connect shell takes options only: --name <name> [--scope …] [--slots <slot>,…]",
  ),
  shellTokenLead: s("Set this as the Agent's SAVESLOT_TOKEN:"),
  shellTokenWhere: s(
    "Put it in the environment settings the host gives this Agent, not in your own login shell: there your own SaveSlot would run as this connection instance, and the commands only you can run would be refused.",
  ),
  helpAgentArgs: s("saveslot help agent takes no arguments"),
  profileBad: s("--profile takes a profile's name: see saveslot profile list"),
  limitInvalid: s("--limit takes a whole number from 1"),
  optionTwice: s("an option that takes one value was given twice"),
  untrustedTagsInvalid: s("--untrusted-tags takes auto, always or never"),

  /**
   * A schema document refused (`validation_failed`, reason `schema`): how one is written, as MCP
   * points to it (05 §7); a slot named as one there already, another name or that slot's change.
   */
  schemaRefused: s(
    "Correct the values named (how a document is written: saveslot skill read slot-document), and send it again.",
  ),
  slotNameTaken: s(
    "A slot of that name is there already: pick another name, or add the tables to that slot with saveslot slot change (its document: saveslot slot definition).",
  ),
  /**
   * Something `not_found` by its reason, as MCP points to it (05 §7): a slot (the slot list), an
   * official skill (the list of skills) or a file of one (the guide names its files).
   */
  notFoundSlot: s(
    "No slot of that name in this connection's range; saveslot slot list lists the slots.",
  ),
  notFoundSkill: s("See the skills there are with saveslot skill read, without an id."),
  notFoundSkillFile: s("The guide names its files; saveslot skill read with its id gives them."),
  /** The next step after a contract error, by code (06 §6.3); none for the codes not listed. */
  nextStep: new Map<ErrorCode, Static>([
    ["unauthenticated", s("Check SAVESLOT_TOKEN, or unset it to run as the user session.")],
    ["insufficient_scope", s("This connection instance has no scope for that.")],
    ["unavailable", s("Try again shortly; see saveslot status.")],
    ["unknown_table", s("See the tables with saveslot slot list.")],
    ["unknown_field", s("See the fields with saveslot slot describe.")],
    ["internal", s("The service log is in run/saveslot.log under the home.")],
  ]),
  /** Before the path of the directory or file a `permissions` refusal is about. */
  credentialRefusedPath: s("refused:"),
  credential: (c: CredentialError["code"]): Static =>
    ({
      not_initialized: s(
        "error: no user session here. Run saveslot init first, or set SAVESLOT_TOKEN.",
      ),
      permissions: s(
        "error: SaveSlot's home, its credentials/ or a credentials file is open to others, or not this user's; SaveSlot will not use them. Make the home and credentials/ 0700 and the files in it 0600.",
      ),
      malformed: s(
        "error: the session file, profiles.json or a profile's credentials file does not hold what it should. Sign in again with saveslot login; for the session file: saveslot stop, then saveslot init --rotate-session.",
      ),
      // SAVESLOT_TOKEN set: never passed over for the user session (06 §2), so say it is the cause.
      token_empty: s(
        "error: SAVESLOT_TOKEN is set but empty. Set it to a connection instance token (saveslot connect issues one), or unset it to run as the user session.",
      ),
      token_session: s(
        "error: SAVESLOT_TOKEN holds the user session token; it takes a connection instance token (saveslot connect issues one). Unset it to run as the user session.",
      ),
      token_malformed: s(
        "error: SAVESLOT_TOKEN does not hold a connection instance token (slt_ and 43 characters). Set it to one from saveslot connect, or unset it to run as the user session.",
      ),
      unknown_profile: s("error: no such profile. See saveslot profile list."),
      signed_out: s(
        "error: not signed in to this profile. Run saveslot login --profile <profile>.",
      ),
      server_mismatch: s(
        "error: this profile's sign-in is for another server; nothing was sent. Run saveslot login --profile <profile>.",
      ),
      refresh_refused: s(
        "error: this profile's sign-in has ended. Run saveslot login --profile <profile>.",
      ),
      refresh_unsaved: s(
        "error: the renewed sign-in could not be saved, and the old one is spent. Run saveslot login --profile <profile>.",
      ),
      busy: s("error: another SaveSlot command is signing in to this profile. Try again."),
    })[c],
  /** The server's token endpoint refused a renewal with an OAuth error other than its end's. */
  renewRefused: s(
    "error: the SaveSlot server would not renew this profile's sign-in; nothing else was sent. Run saveslot login --profile <profile>; if that fails too, the server's sign-in setup needs a look.",
  ),
  transport: (c: TransportError["code"], remote = false): Static =>
    remote
      ? {
          unreachable: s(
            "error: the SaveSlot server is not reachable. Check the address and the network.",
          ),
          broken: s(
            "error: the connection to the SaveSlot server broke, or it did not answer in time. Try again.",
          ),
          bad_answer: s("error: the SaveSlot server gave an answer SaveSlot cannot read."),
          certificate: s(
            "error: the SaveSlot server's certificate could not be verified (expired, for another name, or not from an authority this system trusts); nothing was sent. Check the server's TLS setup.",
          ),
        }[c]
      : c === "unreachable"
        ? s("error: the SaveSlot service is not running. Start it with saveslot start.")
        : c === "broken"
          ? s(
              "error: the connection to the SaveSlot service broke, or it did not answer in time. Try again; see saveslot status.",
            )
          : s(
              "error: the SaveSlot service gave an answer SaveSlot cannot read. See saveslot status.",
            ),
  /**
   * An import refused for placeholders whose content the file does not hold (`import_rejected`,
   * `replay_failed`, `kind` `pending_deletion_placeholder`): of a deletion the file later cancels;
   * its confirmation's `seq` when given.
   */
  importPlaceholders: (seq: number | undefined): Static =>
    s(
      `the file holds placeholders of a deletion${seq !== undefined ? ` (confirmed at #${seq})` : ""} without the content they stand for: export again with --include-pending-deletion, and import that file`,
    ),
  /** Busy or limiting requests (a status that says so, or OAuth's `temporarily_unavailable`). */
  busy: (remote: boolean): Static =>
    remote
      ? s("error: the SaveSlot server is busy or limiting requests. Try again shortly.")
      : s("error: the SaveSlot service is busy or limiting requests. Try again shortly."),
  internal: s(
    "error: SaveSlot failed. This is a bug; the service log is in run/saveslot.log under the home.",
  ),

  // login, logout
  loginArgs: s(
    "saveslot login takes no arguments: saveslot login [--profile <name> [--server <URL>]] [--device]",
  ),
  openArgs: s("saveslot open takes at most one path: saveslot open [<path>] [--print]"),
  openPath: s(
    "saveslot open takes a path on the viewer that starts with /, such as /artifacts/ar_…",
  ),
  openNeedsSession: s(
    "error: saveslot open runs as the user session: unset SAVESLOT_TOKEN and run it again",
  ),
  openBadAddress: s("error: the service gave an address that is not an http or https URL"),
  openNotOpened: s(
    "error: the browser could not be opened here. Run saveslot open --print and paste the address into a browser.",
  ),
  openOpened: s(
    "Opening the viewer in your browser. If it does not open, run saveslot open --print and paste the address.",
  ),
  // approve
  approveArgs: s(
    "saveslot approve takes at most one ID: saveslot approve [<cf_…>] [--reject] | --reject-all",
  ),
  approveNone: s("nothing waits for confirmation"),
  approveWaiting: s("waiting for confirmation:"),
  approveNext: s(
    "Look at one and confirm it with saveslot approve <cf_…>, or refuse it with --reject",
  ),
  approveIssue: s("issue a connection"),
  approveRange: s("widen a connection's slot range"),
  approvePolicy: s("change a slot's policy"),
  approveExport: s("export the whole log"),
  approveShareInvite: s("invite another account to see an Artifact"),
  approveShareConfirm: s("share an Artifact with another account"),
  approveShareGone: s(
    "not done: an Artifact is no longer shared this way. Refuse this one with --reject, and share it in the web viewer: saveslot artifact share <ar_…>",
  ),
  approveUnknown: s("an operation this SaveSlot does not know; update it"),
  approveFrom: s("asked for in the web viewer"),
  approveFromConsole: s("asked for in your provider's web app"),
  approveName: s("name:"),
  approveScopes: s("scope:"),
  approveSlots: s("slots:"),
  approveSlot: s("slot:"),
  approveAllSlots: s("all slots, including ones created later"),
  approveAdded: s("added:"),
  approveAfterSeq: s("starting after position:"),
  approveWithPending: s("includes content waiting to be deleted"),
  approveAutoAdded: s("would take effect without confirmation:"),
  approveAutoRemoved: s("would need confirmation again:"),
  approveUndoConfirms: s(
    "an Agent undoing or revoking what others wrote: would need the user's own confirmation",
  ),
  approveUndoApplies: s(
    "an Agent undoing or revoking what others wrote: would take effect at once",
  ),
  approveInPerson: s(
    "a schema change that takes something away or changes it: only the user could confirm it, in person",
  ),
  approveAnyone: s(
    "a schema change that takes something away or changes it: any connection with saveslot.schema could confirm it",
  ),
  approveNoChange: s("the same as now"),
  approveAsk: s("Do it?"),
  approveNoTerminal: s(
    "not done: stdin is no terminal to ask on. Read what it would do with saveslot approve --json, then run this again with --yes",
  ),
  approveNeedsFile: s(
    "an export is written to a file: give -o <file> (nothing was done; it still waits)",
  ),
  approveFileOnly: s("-o, --encrypt, --passphrase-file and --force are for approving an export"),
  approveNotWaiting: s("not done: it no longer waits for confirmation; it is"),
  approveRejected: s("refused:"),
  approveRejectedAll: s("refused, of those waiting:"),
  approveBroken: s(
    "whether it was done is not known: saveslot connection list, saveslot policy show, or the file say",
  ),
  logoutArgs: s("saveslot logout takes no arguments: saveslot logout [--profile <name>]"),
  loginServerNeedsProfile: s(
    "--server needs --profile <name>: the name the server is registered as",
  ),
  loginProfileNotRegistrable: s(
    "--profile with --server takes a new name: 1 to 32 of a-z, 0-9 and -, not starting with -, and not local or cloud",
  ),
  loginProfileInvalid: s("that is not a server profile's name"),
  loginLocalProfile: s(
    "the local profile does not sign in: login and logout are for a server profile (--profile cloud, or one registered with --server)",
  ),
  loginServerInvalid: s("--server takes the server's address: https://host[:port], with no path"),
  loginOpen: s("To sign in, open this address in a browser:"),
  loginOpened: s(
    "A browser was opened to sign in; finish there. Only if no browser opened, open this address:",
  ),
  loginDeviceOpen: s("To sign in, open this address on any device:"),
  loginDeviceCode: s("and enter the code"),
  loginDeviceComplete: s("or open this address, which carries the code:"),
  loginIssuerMismatch: s(
    "error: the server's sign-in answers for another address than the one given; nothing was signed in. Check the address.",
  ),
  loginDenied: s("error: the sign-in was declined. Run saveslot login again to retry."),
  loginExpired: s("error: the code expired before it was approved. Run saveslot login again."),
  loginTimedOut: s(
    "error: the browser did not come back within 5 minutes. Run saveslot login again, or saveslot login --device.",
  ),
  loginRefused: s("error: the server refused the sign-in. Run saveslot login again."),
  loginStopped: s("Stopped; nothing was signed in."),
  loginUnreachable: s(
    "error: the server could not be reached, or did not answer in time. Check the address and the network.",
  ),
  loginBusy: s(
    "error: the server is busy or limiting requests; nothing was signed in. Try again shortly.",
  ),
  loginBadAnswer: s(
    "error: the server gave an answer SaveSlot cannot read; nothing was signed in.",
  ),
  loginUnsaved: s(
    "error: the sign-in could not be saved under the home's credentials/; nothing was signed in.",
  ),
  loginOldNotRevoked: s(
    "note: the sign-in this one replaces could not be revoked at the server; it ends there when unused for 30 days.",
  ),
  loginPageDone: s("SaveSlot: signed in. You can close this tab and go back to the terminal."),
  loginPageFailed: s("SaveSlot: the sign-in did not complete. The terminal says why."),
  loginPageUsed: s("SaveSlot: this sign-in has already had its answer."),
  loginPageNotThis: s("SaveSlot: this is not the answer of the sign-in waiting here."),
  loginPageNotHere: s("SaveSlot: not found."),
  loginDone: s("Signed in to"),
  loginProfile: s("profile"),
  loginTokensIn: s("The tokens are in"),
  loginUseHint: s("Not the profile in use; to make it so: saveslot profile use"),
  logoutRevoked: s("Signed out: the sign-in is revoked and its tokens removed"),
  logoutNotRevoked: s(
    "Signed out here: the tokens are removed, but the server could not be reached or did not take the revocation; the sign-in ends there when unused for 30 days",
  ),
  logoutOtherServer: s(
    "Signed out here: the sign-in was for another server than the profile's, so nothing was sent; its tokens are removed",
  ),
  logoutMalformed: s(
    "Signed out here: the credentials file was not readable as one, so nothing was sent; it is removed",
  ),
  logoutNone: s("Not signed in; nothing to do"),

  // slot list
  noSlots: s("No slots yet. Create one with saveslot slot create <name> --template <template>."),
  slotHead: s("slot"),
  schemaVersion: s("schema v"),
  changedSlot: s("Changed slot"),
  changeSubmitted: s("Submitted a change of slot"),
  changeAuto: s("takes effect without confirmation"),
  changeAwaits: s("awaits confirmation"),
  /** Whether a change loses data and still takes writes in the earlier version (SchemaChange). */
  changeLoses: s("loses data"),
  changeLosesNothing: s("loses no data"),
  changeOldTaken: s("writes in the earlier version still taken"),
  changeOldRefused: s("writes in the earlier version refused"),
  changeAsNeverWritten: s(
    "taken as on a table never written to: a write to it before confirming outdates the draft",
  ),
  derivedChange: s("derived values change in"),
  supersededDraft: s("superseded the unconfirmed draft"),
  supersededDraftTail: s("; its item is closed"),
  affectedBoards: s(
    "the current revisions of these boards query what this change drops or renames; check each with saveslot artifact health and change it:",
  ),
  itemVersion: s("version"),
  rowsWord: s("rows"),
  rowWord: s("row"),
  rowsAffected: s("rows affected:"),
  derived: s("derived, read-only"),
  /** A linked table: read from its provider, not written here (05 §6 `slot_list`). */
  linked: s("linked, read-only"),
  migrating: s("migrating"),
  migratingTo: s("migrating to schema v"),
  migrationFailed: s("its migration failed; saveslot pending show"),
  hintsCommon: s("common:"),
  hintsLatest: s("latest:"),
  /** `rows_about`, one of its fixed values (04-contract-types §4.2). */
  hintsRows: (about: string) => s(`about ${about} rows`),
  hintsOmitted: (n: number) =>
    s(
      n === 1
        ? "1 slot on this page has no hints listed this time; list again to see them."
        : `${n} slots on this page have no hints listed this time; list again to see them.`,
    ),
  more: s("more:"),
  shownOf: (shown: number, total: number) => s(`${shown} of ${total} shown`),

  // slot show
  eventBy: s("base · event, by"),
  stateBy: s("base · state, by"),
  noTime: s("base · without time"),
  /** A derived table's kind in `slot describe`, as MCP writes it (05 §6). */
  derivedKind: s("derived · read-only"),
  linkedEventBy: s("linked · read-only · event, by"),
  linkedStateBy: s("linked · read-only · state, by"),
  linkedNoTime: s("linked · read-only · without time"),
  /** What dropping a base table does to its records, as MCP's `slot_describe` says it (05 §6). */
  dropTakes: s("dropping it takes its"),
  dropConsequence: s(
    "out of current reads; they stay in the history, and it cannot be made a current table again",
  ),
  tableHead: s("Table"),
  columnsHead: s("Columns (name | type | rules | description):"),
  tableRulesHead: s("Table rules:"),
  entityKey: s("entity key:"),
  tableSourceKey: s("source key:"),
  duplicateKeys: s("duplicate keys:"),
  fieldGroup: s("conflict unit:"),
  dependsOn: s("depends on"),
  oneOf: s("one of"),
  refersTo: s("refers to"),
  fromProvider: s("from its provider"),
  providerRows: (n: number) => s(`about ${n} ${n === 1 ? "row" : "rows"}`),
  providerUnavailable: s("from its provider; its rows and time span cannot be told now"),
  asItSaysNow: s("(as it says now)"),
  decimals: s("dp"),
  required: s("required"),
  aliases: s("aliases:"),
  label: s("label:"),
  rule: s("rule"),
  // The scale hint of a table (05 §3 `slot_describe`): the lines are the result's, no separators.
  manyRowsHead: s("many rows (over "),
  manyRowsTail: s(
    "): writes and derived-table refreshes on this table are slower than on a small table",
  ),
  beyondTestedHead: s("beyond the tested range (tested up to "),
  beyondTestedTail: s(
    " rows): writes, derived-table refreshes and reads at a past time may be much slower",
  ),
  // The period of a state table's range, as 05 §4.1 words a period.
  from: s("from"),
  to: s("to"),
  until: s("until"),
  inclusive: s("(inclusive)"),

  // slot create
  created: s("Created slot"),
  tables: s("tables"),
  timezoneRefused: s(
    "The --timezone given is not a time zone the service knows: give a zone name such as Asia/Shanghai or UTC.",
  ),
  timezoneChosen: s("time zone: this computer's, as no --timezone was given:"),
  awaitingConfirmation: s("awaiting confirmation; see saveslot pending show"),
  createNeedsOne: s("give one of --template <template> and --file <schema.json>"),
  templateUnknown: s("not a template of this SaveSlot; see saveslot slot templates"),
  fileUnreadable: s("the --file cannot be read, or is not a JSON object"),
  slotNameMissing: s("give the slot's name: saveslot slot create <name>"),
  /** `option`: one of the command line's own, not what the caller typed. */
  optionNotHere: (option: string) => s(`--${option} is not one of this command's options`),
  parameter: s("parameter:"),
  nameNotFound: s("not found:"),
  nearestNames: s("nearest:"),
  slotShowMissing: s("give the slot: saveslot slot describe <slot> [table…]"),
  policyShowArgs: s("give one slot: saveslot policy show <slot>"),
  // policy set (06 §4)
  policySetArgs: s(
    "give one slot and what to change: saveslot policy set <name or sl_…> --allow <class> --deny <class> --undo-revoke-others <user-confirms|apply> --schema-changes <user-confirms|apply>",
  ),
  policySetUnknownOthers: s("--undo-revoke-others takes user-confirms or apply"),
  policySetOthers: s("an Agent undoing or revoking what others wrote"),
  policySetOthersApply: s("takes effect at once"),
  policySetOthersUser: s("needs the user's own confirmation"),
  /** What `--undo-revoke-others user-confirms` does not cover and how far it goes (06 §4.3). */
  policySetOthersBounds: [
    s(
      "not covered: an ordinary change of someone else's value to another value (it keeps the history and can be undone), nor changing it to one's own value and revoking the row in another request",
    ),
    s(
      "not covered: a connection's own privacy deletion; to prevent it, do not give it saveslot.delete",
    ),
    s(
      "someone else: another connection, a connector, a user session or system; after a token is reissued, an Agent's own earlier writes count too, and so does a write of the Agent's that the user or another Agent confirmed",
    ),
    s(
      "items still open from before count too; an Agent that can run this command line can confirm as the user",
    ),
  ],
  policySetUnknownSchema: s("--schema-changes takes user-confirms or apply"),
  policySetSchema: s(
    "an Agent confirming a schema change awaiting confirmation that takes something away or changes it (dropping a table or a field, changing a field's type, a derived rule losing an output column; written or not)",
  ),
  policySetSchemaApply: s("any connection with saveslot.schema can"),
  policySetSchemaUser: s("only the user can, in person"),
  /** What `--schema-changes user-confirms` does not cover (06 §4.3). */
  policySetSchemaBounds: [
    s(
      "changes that only add stay an Agent's to confirm; changes that take effect without confirmation stay so (--allow, --deny)",
    ),
    s(
      "items still open from before count too; an Agent that can run this command line can confirm as the user",
    ),
  ],
  policySetUnknownClass: s(
    "a class --allow or --deny takes is one of: add_table, add_derived_table, add_optional_field, description, rename_unused, loosen_constraint, duplicate_keys, restructure_unused",
  ),
  policySetBoth: s("a class is given to both --allow and --deny"),
  policySetNoChange: s("no change: the policy already is that"),
  policySetAsk: s("change the policy of"),
  policySetAtOnce: s("takes effect without confirmation"),
  policySetConfirm: s("awaits confirmation"),
  policySetNoTerminal: s(
    "not run: stdin is no terminal to ask on. Run this again with --yes to change it without asking",
  ),
  detail: s("  at"),
  detailValid: s("valid"),
  /** The revoke that left the stretch without a value (04-contract-types §9 `revoked_by`). */
  detailRevokedBy: s("revoked by"),
  /** Before the operation that dropped a table of the name given, and after it: how to read it. */
  droppedBy: s("A table of this name was dropped by operation"),
  droppedRead: s("Read it with saveslot history as-of and an earlier point."),
  /** The bound a count passed (04-contract-types §9 ValidationDetail `max`, `min`). */
  detailMax: s("at most"),
  detailMin: s("at least"),
  /** Why a rule's SQL was refused (04-contract-types §9 ValidationDetail `sql_reason`). */
  detailSqlReason: s("SQL refused as"),
  /** The columns a binding's query has (ValidationDetail `columns` of an Artifact's `binding_*`). */
  detailColumns: s("the query gives"),
  /** The reason a provider of linked tables gave for refusing (ValidationDetail `provider_reason`). */
  detailProviderReason: s("the provider says"),
  detailProviderReasonCut: s("(cut)"),
  /** The rule an alias breaks (ValidationDetail `reason` of `alias_invalid`). */
  aliasRule: {
    count: s("too many aliases on one table or field"),
    length: s("the alias is too long (characters counted after NFC)"),
    empty: s("the alias is empty"),
    control: s("the alias holds a line break or a control character"),
    surrounding_space: s("the alias starts or ends with white space"),
    repeat: s("the alias repeats one before it on the same table or field"),
    name: s(
      "the alias is a name that still resolves in its scope: a table of this slot or a field of its table, by its current name or an old one of the last 10 versions",
    ),
  } as Readonly<Record<string, Static>>,
  /** Aliases that are not a list of strings (`invalid_argument`, `malformed`), as MCP words it. */
  aliasesShape: s(
    'aliases is one list of strings for every language, as ["runs", "跑步"]: at most 8, each one line of at most 64 characters, none a name of its slot\'s tables or its table\'s fields.',
  ),
  /** Aliases on the slot itself, where a schema document takes none, as MCP words it. */
  aliasesOnSlot: s(
    'A slot takes no aliases: give them on a table or a field, as one list of strings for every language, ["runs", "跑步"].',
  ),
  /** The rule a display name breaks (`label_invalid`'s `reason`), as the MCP surface words it. */
  labelRule: {
    count: s("too many languages in one label (at most 4)"),
    tag: s(
      "the language tag is not of the form language, script, region (as zh, zh-CN, zh-Hant-TW, es-419)",
    ),
    tag_repeat: s("the language tag repeats one before it in the same label, its case aside"),
    length: s("the display name is too long (at most 40 characters, counted after NFC)"),
    empty: s("the label, or its display name, is empty"),
    control: s("the display name holds a line break or a control character"),
    surrounding_space: s("the display name starts or ends with white space"),
    repeat: s(
      "the display name is another's of the same scope (the tables of a slot, the fields of a table) for a reader of that language",
    ),
  } as Readonly<Record<string, Static>>,
  /** A draft's linked table naming a provider the service does not configure (`link_provider_unknown`). */
  linkProviderUnknown: s("no provider of linked tables by this name here; this SaveSlot's:"),
  linkProviderCopy: s(
    "copy each table's provider and target as saveslot channel tables gives them, without the marks around them",
  ),
  /** A draft's linked table whose target the provider does not know (`link_target_not_found`). */
  linkTargetNotFound: s(
    "the table it names does not exist or is not this account's: look it up again with saveslot channel tables, and copy only the text inside the marks as the target",
  ),
  /** A fix the service worked out (ValidationDetail `suggestion`). */
  detailSuggestion: s("suggestion:"),
  // When the tenant has as many slots as it may: an empty slot can be removed to make room.
  slotsFull: s("to make room, remove an empty slot: saveslot slot remove <slot>"),
  /** A detail's key, as the contract names it (04-contract-types §9 ValidationDetail). */
  detailKey: (k: "op" | "record" | "path" | "table" | "field" | "line") => s(k),

  // pending resolve (06 §5.2, §5.4)
  itemVersionNow: s("the item's version now:"),
  resolveArgs: s("give the item and the decision: saveslot pending resolve <pi_…> <decision>"),
  decisionNotYet: s(
    "that decision is not in this version: confirm and reject (a change awaiting confirmation, a schema change), keep_effective, take_candidate and take_previous (a conflict), keep and revoke (a flagged record); a deletion is cancelled with saveslot deletion cancel",
  ),
  itemTypeNotYet: s(
    "this kind of item is not resolved by pending resolve in this version (a deletion is cancelled with saveslot deletion cancel)",
  ),
  /** A decision this version takes, given for an item of another kind: the ones that fit it. */
  decisionNotFor: (kind: string, decisions: readonly string[]) =>
    s(
      `that decision is not for this item (${kind}): it takes ${decisions.slice(0, -1).join(", ")}${decisions.length > 1 ? " or " : ""}${decisions.at(-1) ?? ""}`,
    ),
  yesNeedsItemVer: s(
    "--yes resolves without showing the item: give the version that was shown with --item-ver (saveslot pending show <pi_…> --json has it)",
  ),
  noTerminal: s(
    "not run: stdin is no terminal to ask on. Read the item with saveslot pending show <pi_…> --json, then run this again with --yes and --item-ver",
  ),
  closed: s("the item is closed already; nothing was done"),
  changedSince: s("the item changed since the version given; this is what it is now"),
  declined: s("not done"),
  keptChanging: s(
    "not done: the item changed each time it was asked about. Try again shortly (saveslot pending show <pi_…>)",
  ),
  candidateNumber: s("which candidate? give its number"),
  candidateBad: s("--candidate takes a candidate's number, as pending show lists them"),
  evidenceBad: s(
    "--evidence-json takes a file of JSON: evidence segments, or {evidence, evidence_by_field}",
  ),
  unknownOutcome: s(
    "the connection broke before the answer: it is not known whether the decision was recorded. See saveslot pending show <pi_…>",
  ),

  // delete (06 §4.6, §5.3, §5.4)
  deleteArgs: s(
    "give the sources: saveslot deletion preview --source <s_…>… (repeatable), then saveslot deletion apply <dc_…>",
  ),
  deleteApplyArgs: s("give one confirmation handle: saveslot deletion apply <dc_…>"),
  deletionStatusArgs: s("give one deletion's ID: saveslot deletion status <pi_…>"),
  notADeletion: s(
    "not found: that ID is no deletion (saveslot pending show <pi_…> shows any item)",
  ),
  deleteCancelArgs: s("give one deletion's ID: saveslot deletion cancel <pi_…>"),
  deleteCancelAsk: s("Cancel the deletion, putting back what it deleted:"),
  slotDeletePrompt: s("Type the slot's name to confirm the deletion: "),
  slotDeleteNoTerminal: s(
    "not run: stdin is no terminal to ask on. Without a question: saveslot slot delete <slot> --preview --json, then saveslot deletion apply <dc_…> --yes [--now]",
  ),
  slotDeleteArgs: s("give one slot: saveslot slot delete <slot name or sl_…> [--now] [--preview]"),
  deleteCancelSlotAsk: s("Cancel the deletion of the whole slot, putting it back as it was:"),
  deletionListArgs: s(
    "saveslot deletion list takes no arguments: saveslot deletion list [--state pending|cancelled|executed]",
  ),
  deletionStateBad: s("--state takes pending, cancelled or executed"),
  deleteCancelNoTerminal: s(
    "not run: stdin is no terminal to ask on. To cancel without a question: saveslot deletion cancel <pi_…> --yes",
  ),
  graceEnded: s("its grace period ended"),
  cancelledBefore: s(
    "nothing was done; when it was cancelled is not in the log, as an older backup was restored",
  ),
  // A privacy deletion's way back ends with a write to its rows (07-scope-v1 «Cancellations in this version»).
  cancelBeforeWriting: s("If you may change your mind, cancel first, then write"),
  cancelUnknown: s(
    "the connection broke before the answer: it is not known whether the deletion was cancelled. Run saveslot deletion cancel <pi_…> again: one cancelled already gives its receipt again",
  ),
  deleteYesNeedsApply: s(
    "not run: --yes deletes only by a preview's handle. Get the preview and its handle with saveslot deletion preview --source <s_…>… --json, then run saveslot deletion apply <dc_…> --yes",
  ),
  deleteNoTerminal: s(
    "not run: stdin is no terminal to ask on. Get the preview and its handle with saveslot deletion preview --source <s_…>… --json, then run saveslot deletion apply <dc_…> --yes",
  ),
  deletePrompt: s("To confirm the deletion, type delete: "),
  deleteChanged: s(
    "what the deletion would do has changed since the preview; this is what it would do now",
  ),
  deleteExpired: s("the confirmation expired (10 minutes); this is the preview again"),
  deleteKeptChanging: s(
    "not done: what the deletion would do changed each time it was asked about. Try again shortly",
  ),
  previewAgain: s("preview again: saveslot deletion preview --source <s_…>…"),
  confirmedAlready: s("this deletion was confirmed already; see it with saveslot pending show"),
  // By source the handle is not shown, so there is none to give again.
  deleteUnknown: s(
    "the connection broke before the answer: it is not known whether the deletion was confirmed. See saveslot pending --type deletion",
  ),
  deleteApplyUnknown: s(
    "the connection broke before the answer: it is not known whether the deletion was confirmed. See saveslot pending --type deletion; saveslot deletion apply <dc_…> --yes with the same handle gives the receipt of one confirmed already",
  ),
  deleteApplyNowPrivacy: s(
    "--now is for a whole slot's deletion: a privacy deletion has its grace period; leave out --now",
  ),
  deleteApplyYesPage: s(
    "--limit and --cursor page a preview's rows: saveslot deletion apply <dc_…> --yes shows no preview",
  ),
  sourceKey: s("source"),
  sourceState: {
    unknown: s("not there, or not visible to this connection"),
    pending_deletion: s("a deletion is pending on it"),
    removed: s("deleted already"),
  },
  sourceDeletion: s("deletion"),
  newHandle: s("the new preview's handle:"),
  validUntil: s("valid until"),
  refusedNow: s("the deletion is refused now:"),

  // pending, reads, verify (06 §4.5, §4.8)
  pendingListArgs: s("saveslot pending [list] takes options only: --slot, --type, --status"),
  pendingShowArgs: s("give the item: saveslot pending show <pi_…>"),
  pendingTypeBad: s(
    "--type takes conflict, awaiting_confirmation, flagged, schema_change or deletion",
  ),
  pendingStatusBad: s("--status takes open, resolved, superseded or all"),
  readsArgs: s("saveslot reads takes options only: --connection, --since, --per-connection"),
  perConnectionInvalid: s("--per-connection takes a whole number from 1 to 50"),
  perConnectionOlderService: s(
    "this service does not take --per-connection; update the service, or leave the option out",
  ),
  perConnectionNotPaged: s(
    "--per-connection gives each connection's latest reads in one go: not with --limit or --cursor",
  ),
  sourcesListArgs: s("saveslot source find takes options only: --slot, --kind, --from, --to"),
  sourcesSearchArgs: s("give the words to find: saveslot source find <words>"),
  sourcesGetArgs: s("give one source: saveslot source get <s_…>"),
  sinceBad: s("--since takes a moment (RFC 3339) or how long ago: 30s, 10m, 2h, 1d"),
  verifyArgs: s("saveslot verify takes no arguments"),
  verifyYes: s("--yes goes with --repair: saveslot verify --repair --yes"),
  verifyCoveredAlone: s("--covered goes by itself: saveslot verify --covered"),
  verifyCoveredOlderService: s(
    "this service cannot list these periods; update the service, then run saveslot verify --covered again",
  ),
  verifyRepairNoTerminal: s(
    "nothing was changed: no terminal to ask on; look at the list with saveslot verify, then run saveslot verify --repair --yes",
  ),
  verifyRepairOlderService: s(
    "this service cannot put values right; update the service, then run saveslot verify --repair again",
  ),
  verifyRepairNotDone: s(
    "the service did not say that anything was put right: look at the values again with saveslot verify",
  ),
  verifyRepairAsk: s("Put these values right? They stay in the history as they were read. [y/N] "),
  verifyRepairAskClear: s("Clear what earlier deletions left? It cannot be undone. [y/N] "),
  verifyRepairAskBoth: s(
    "Put these values right, and clear what earlier deletions left? The values stay in the history as they were read; the clearing cannot be undone. [y/N] ",
  ),

  // query and history (06 §4.7)
  queryTableMissing: s("give the table: saveslot record read <table> [--where 'field>value']…"),
  artifactCreateArgs: s(
    "give the slot and the Spec's file: saveslot artifact create <slot> <file>",
  ),
  artifactUpdateArgs: s(
    "give the new Spec's file or --patch <file>, one of the two: saveslot artifact update --id <ar_…> --base-rev <token> <file>",
  ),
  artifactRestoreArgs: s(
    "saveslot artifact restore takes no arguments: --id <ar_…> --base-rev <token> --to <revision>",
  ),
  artifactRestoreTo: s("--to takes the revision number to restore: 1, 2, …"),
  artifactDeleteArgs: s(
    "saveslot artifact delete takes no arguments: --id <ar_…> --base-rev <token> [--yes]",
  ),
  artifactIdMissing: s("give the Artifact: --id <ar_…>"),
  artifactBaseRevMissing: s(
    "give --base-rev: the revision token the change is made on, as saveslot artifact get shows it",
  ),
  artifactFileUnreadable: s(
    "the Spec's file cannot be read, or is not a JSON object (a Spec, or saveslot artifact get --json's output)",
  ),
  artifactPatchUnreadable: s(
    "the --patch file cannot be read, or is not a JSON array of operations",
  ),
  artifactDeleteAsk: s("Delete it? [y/N] "),
  artifactDeleteNoTerminal: s(
    "not run: stdin is no terminal to ask on. Run this again with --yes to delete without asking",
  ),
  artifactBlocksArgs: s("saveslot artifact blocks takes at most one block type"),
  artifactListArgs: s(
    "saveslot artifact list takes no arguments: saveslot artifact list [--slot s]",
  ),
  artifactGetArgs: s(
    "give one Artifact: saveslot artifact get <ar_…> [--rev n] [--eval [--param name=value]…]",
  ),
  artifactHealthArgs: s("give one Artifact: saveslot artifact health <ar_…>"),
  shareArgs: s("give one Artifact: saveslot artifact share <ar_…> [--print]"),
  sharesArgs: s("give one Artifact: saveslot artifact shares <ar_…>"),
  unshareArgs: s(
    "give the share, as saveslot artifact shares lists it: saveslot artifact unshare --id <ar_…> <sh_…>",
  ),
  unpublishArgs: s("give one Artifact: saveslot artifact unpublish <ar_…>"),
  shareInViewer: s(
    "Add people, or make it public, in the dialog that opens. A command does neither: an agent could run it too.",
  ),
  shareNoViewer: s(
    "error: sharing is done in the web viewer, which this server has not turned on. Whoever runs the server has to turn it on first (SAVESLOT_WEB_ORIGIN).",
  ),
  shareAnyone: s("Anyone with the link can open it."),
  shareAdded: s("Only the people added can open it by the link."),
  sharePublic: s("public link:"),
  shareSince: s("since"),
  shareAddedAt: s("added"),
  shareRemoved: s("removed:"),
  shareStillPublic: s(
    "It is still public: with the link they can still see it (saveslot artifact unpublish)",
  ),
  shareUnpublished: s("It is not public. The people added can still see it."),
  shareNone: s("no person was added"),
  shareChanged: s("Changed since it was shared:"),
  shareMoreRows: s(
    "a changed query may show more rows than before, with the same columns: compare the SQL",
  ),
  shareQuery: s("query"),
  shareParam: s("parameter"),
  shareBefore: s("before:"),
  shareAfter: s("after:"),
  shareAbsent: s("none"),
  shareColumnsAdded: s("columns added:"),
  shareColumnsRemoved: s("columns no longer given:"),
  shareTable: s("table definition"),
  shareTimezone: s("the slot's time zone"),
  shareUnavailable: s(
    "it cannot be shared now: its slot is gone, or one of its queries no longer runs (saveslot artifact health)",
  ),
  shareLinkedTable: s("it cannot be shared now: it reads linked tables"),
  artifactRevInvalid: s("--rev takes a revision number: 1, 2, …"),
  artifactParamNeedsEval: s("--param goes with --eval: the parameters of that evaluation"),
  artifactParamForm: s("--param takes name=value, such as --param period=last_30_days"),
  artifactParamTwice: s("--param names each parameter once"),
  sqlMissing: s("give one SELECT, quoted: saveslot record sql '<SELECT …>' [--param <value>]…"),
  lookupMissing: s(
    "give a few words, or slot.table: saveslot record lookup <about> [--period <period>]",
  ),
  lookupRowsInvalid: s("--rows takes a whole number from 0 to 50"),
  lookupNoLimit: s("lookup takes --rows, not --limit or --cursor"),
  maxRowsInvalid: s("--max-rows takes a whole number from 1"),
  sqlNoLimit: s("sql takes --max-rows, not --limit"),
  orderBad: s("--order takes a field, with :asc or :desc after it if wanted"),
  validDuringBad: s("--valid-during takes <from>,<to>; leave <to> out for an open end"),
  detailBad: s("--detail takes concise or detailed"),
  allowedValues: s("it takes:"),
  /** A refusal's complete correct example (04-contract-types §9 `example`). */
  example: s("example:"),
  detailedNotYet: s(
    "--detail detailed is not for a derived table: its rows have no sources of their own; leave it out",
  ),
  historyTarget: s(
    "give the table and a row (r_…) or an entity (e_…), or a state table's --key field=value instead",
  ),
  keyBad: s("--key takes field=value"),
  asOfBoth: s("give one of --as-of and --as-of-read"),
  asOfOnly: s("--valid-at and --detail are for --as-of / --as-of-read"),
  activityListArgs: s(
    "saveslot activity list takes no positional argument: --slot <name> narrows it to a slot",
  ),
  activityTablesArgs: s("give the slot: saveslot activity tables <slot> [--after <seq>:<rc>]"),
  activityPosition: s(
    "a position is <seq>:<restore count>, such as 120:0 (--after also takes end): the position a previous answer ends with",
  ),
  activityOrder: s("--order takes asc or desc"),
  activityFollowBefore: s("--follow reads on forward: it takes no --before and no --order desc"),
  activityRestored: (from: number, to: number, at: string): Static =>
    s(
      `the position is of restore count ${from}, and the data is now at restore count ${to} (restored or imported): rebuild what you keep with saveslot activity tables, then read on with --after ${at}`,
    ),
  activityNoSlot: s("(no slot)"),
  activityNoTables: s("(no table)"),
  activityItems: s("items"),
  activityNone: s("nothing after this position"),
  activityReadOn: s("read on with"),
  activityMore: s("more: read on from that position"),
  activityNoChange: s("no table changed after this position"),
  activityEndSeen: s("end seen:"),
  lastUsed: s("last used"),
  lastActivity: s("last activity"),
  changesArgs: s(
    "give the table, and if wanted a row (r_…) or an entity (e_…), or a state table's --key field=value instead: saveslot history changes <table> --since <point>",
  ),
  changesSince: s(
    "--since is needed: an operation number, a moment, or my_last_read (since this connection instance last read the table)",
  ),
  changesReadFirst: s(
    "my_last_read needs a read of the table by this connection instance (under the same task): read it first, with saveslot record read <table>",
  ),

  whereNoField: (n: number) => s(`--where number ${n} does not begin with a field name`),
  whereNoOperator: (n: number, at: number) =>
    s(
      `--where number ${n} has no operator at character ${at}: one of = != < <= > >= (in, contains and is_null go in --where-json)`,
    ),
  whereNoValue: (n: number) => s(`--where number ${n} has no value after its operator`),
  whereBadString: (n: number) => s(`--where number ${n}: a value in quotes is a JSON string`),
  whereNotNumber: (n: number) => s(`--where number ${n}: the field takes a number`),
  whereUnitMissing: (n: number) =>
    s(`--where number ${n}: the field is a quantity; write its unit after the number (5km)`),
  whereNotBoolean: (n: number) => s(`--where number ${n}: the field takes true or false`),
  whereJsonBad: (n: number) =>
    s(`--where-json number ${n} is not a JSON condition object, or an array of them`),

  // connect, connections, snippet (06 §3.2, §3.4, §4.9)
  connectArgs: s(
    "give the host: saveslot connect claude-code|codex|antigravity|opencode|cursor|claude-desktop|vscode|generic|http --name <name>",
  ),
  nameMissing: s('give the connection instance a name: --name "<device> · <host>"'),
  slotsBad: s("--slots takes slot names, comma separated: --slots health,ledger"),
  applyNotHere: s(
    "--apply runs a host's add command: claude-code, codex and antigravity have one; for vscode and opencode, run the command connect prints yourself; for the others, paste what it prints",
  ),
  scopeBad: s("--scope takes scope names, comma separated: +schema, -write, or read,write,schema"),
  scopeMixed: s(
    "--scope is either changes to the default (+schema, -write) or the whole set (read,write), not both",
  ),
  scopeUnknown: s(
    '--scope takes read, write, schema and delete (with or without the prefix "saveslot.")',
  ),
  scopeNoRead: s(
    "every connection instance has saveslot.read: -read, or a set without read, is refused",
  ),
  entryUnusable: s(
    "error: the path this SaveSlot was started by is not an executable file this host could start (or cannot be shown as it is); nothing was issued. Run SaveSlot by its installed path",
  ),
  setupUnshowable: s(
    "error: what this host would be given cannot be shown as it is (in its configuration, the socket's path or the host's command, a character that would be escaped); nothing was issued",
  ),
  entryMayGo: s(
    "note: SaveSlot was started from npx's cache: the path in the command may stop working after an upgrade or when the cache is cleared. Install it (npm install -g @fluxvita/saveslot) for a lasting one",
  ),
  issued: s("issued connection instance"),
  scopeWord: s("scope"),
  rangeWord: s("slot range:"),
  selfcheckPassed: s("self-check passed: the new token read"),
  selfcheckSlots: s("slot(s)"),
  selfcheckMore: s("or more"),
  tokenOnce: s(
    "The token is shown this once and kept nowhere. If it is lost, revoke this connection instance (saveslot connection revoke) and connect again under another name",
  ),
  pasteCommand: s("Paste this command into a terminal:"),
  // Where each host without an add command keeps its MCP servers (06 §3.2): Cursor's MCP page
  // (cursor.com/docs/context/mcp) and the MCP site's Claude Desktop guide
  // (modelcontextprotocol.io/docs/develop/connect-local-servers).
  pasteConfig: new Map<string, Static>([
    [
      "cursor",
      s(
        "Put this in ~/.cursor/mcp.json (for every project; a project's .cursor/mcp.json for that project only), as a server of its own under mcpServers:",
      ),
    ],
    [
      "claude-desktop",
      s(
        "Put this in Claude's claude_desktop_config.json (Settings, Developer, Edit Config opens it: ~/Library/Application Support/Claude/ on macOS, ~/.config/Claude/ on Linux), as a server of its own under mcpServers; then quit Claude and open it again:",
      ),
    ],
  ]),
  // VS Code's add command (06 §3.2): printed, not run, with what it does that the others do not.
  vscodeAgentMode: s("VS Code uses SaveSlot in GitHub Copilot Chat, in Agent mode."),
  vscodeReplaces: s(
    "note: code --add-mcp replaces an entry named saveslot in VS Code without asking.",
  ),
  vscodeFileMode: s(
    'note: it writes the token into VS Code\'s user mcp.json, which other users of this computer can read. Make the file yours only afterwards: chmod 600 "$HOME/Library/Application Support/Code/User/mcp.json" on macOS, chmod 600 ~/.config/Code/User/mcp.json on Linux.',
  ),
  opencodeReplaces: s(
    "note: opencode mcp add replaces an entry named saveslot in OpenCode without asking.",
  ),
  opencodeFileMode: s(
    "note: OpenCode writes the token into ~/.config/opencode/opencode.json (0644) and logs the command arguments to ~/.local/share/opencode/log/opencode.log (0644), which other users of this computer can read. Make both files yours only afterwards (chmod 600).",
  ),
  antigravityFileMode: s(
    "note: agy mcp add writes the token into ~/.gemini/config/mcp_config.json (0644), which other users of this computer can read. Make the file yours only afterwards: chmod 600 ~/.gemini/config/mcp_config.json.",
  ),
  pasteHttp: s("Send the token as Authorization: Bearer <token> on the socket:"),
  pasteGeneric: s("An MCP client's server entry:"),
  socketWord: s("socket"),
  pasteHttpServer: s("Send the token as Authorization: Bearer <token> to the server:"),
  serverWord: s("server"),
  remoteSignsIn: s(
    "No token here: the host signs in itself. It opens the server's authorization page, where you name this connection and choose its scopes; it sees every slot.",
  ),
  remoteLoginStep: s("Then open SaveSlot's authorization page in your browser:"),
  remoteLoginOpening: s("opening SaveSlot in your browser to authorize — press Authorize there"),
  remoteLoginFollowUp: s("To authorize in your browser, run:"),
  cursorServerFallback: (profile: string) =>
    s(
      `If this server turned dynamic client registration off, Cursor cannot sign in: issue it a static token instead, saveslot connect http --profile ${profile} --name <name>, and add it to the entry as the header Authorization: Bearer <token>.`,
    ),
  remoteAddress: (host: string) =>
    s(
      host === "claude-desktop"
        ? "Claude Desktop: add a custom connector (Settings, Connectors) with this address:"
        : "Give the host this address:",
    ),
  remoteChosenOnPage: s(
    "--name, --scope and --slots are for a token issued here; a host connecting to a server chooses them on the authorization page. For a static token, use saveslot connect http --profile <profile>",
  ),
  deviceIsForServer: s("--device signs in to a server profile: give it with --profile <profile>"),
  setupScopeOnPage: s(
    "--scope is for a token issued here; a host connecting to a server is given its scopes on the authorization page",
  ),
  planSignIn: (profile: string) => s(`  sign in to profile ${profile} (saveslot login)`),
  stepSignedIn: s("signed in to profile"),
  stepSignIn: s("signing in to profile"),
  setupSignInFirst: (profile: string) =>
    s(
      `not signed in to profile ${profile}, and no one here to sign in: run saveslot login --profile ${profile} first`,
    ),
  hostManualServer: (host: string, profile: string) =>
    s(`setup does not add it; run saveslot connect ${host} --profile ${profile}`),
  unconfirmedOtherEntry: s(
    "the host has an entry named saveslot that is not for this server (the local service, or another server); it was left as it is. To use this server instead, remove it and run setup again:",
  ),
  addressNotSeenAfter: s(
    "the host's entry does not show this server's address as given (hosts write it their own ways); if it does not work, remove it and run setup again",
  ),
  doneSignedIn: s("signed in"),
  setupServerAfter: (profile: string) =>
    s(
      `Any host not yet authorized will ask you to authorize it on first use. To run SaveSlot's other commands with this server: saveslot profile use ${profile}`,
    ),
  profileArgs: s("give the profile: saveslot profile use <profile>"),
  profileListArgs: s("profile list takes no arguments"),
  profileInUse: s("in use"),
  profileNow: s("profile in use:"),
  tokenOnceGeneric: s("The token is shown this once. An MCP client's server entry:"),
  appliedTo: (host: string) => s(`added to ${host}, by running (the token not shown again):`),
  tokenArg: s("SAVESLOT_TOKEN=<token>"),
  applyFailedOut: s("the host's command did not succeed; run it yourself:"),
  applyExit: (code: number) => s(`error: the host's command exited with status ${code}`),
  applySignal: s("error: the host's command was stopped by a signal"),
  applyNotFound: s(
    "error: --apply: the host's command is not on PATH; nothing was issued. Install the host, or connect without --apply",
  ),
  applyGone: s("error: the host's command was no longer there when it was run"),
  applyCannotRun: s(
    "error: the host's command could not be run: the file is not one this system can execute",
  ),
  applyInterrupted: s("error: the host's command was stopped: SaveSlot was asked to stop"),
  applyTimeout: s("error: the host's command did not finish in 60 seconds and was stopped"),
  applyKept: s(
    "the connection instance is kept: the command above holds its token. If it is not used, revoke it with saveslot connection revoke",
  ),
  // When the instance has no saveslot.schema (06 §3.2): the agent cannot create a slot over MCP.
  // By what the instance can do: read and write, or read only.
  noSchemaHint: (write: boolean) =>
    s(
      `the agent can ${write ? "read and write" : "read"} the existing tables through this connection instance, but cannot create a slot; to let it, connect again with schema among the scopes (without --scope -schema, or with schema in the --scope list)`,
    ),
  autostartHint: s(
    "optional: saveslot service install (start the SaveSlot service at login; an MCP host starts it when it connects anyway)",
  ),
  snippetHint: (host: string) =>
    s(
      `next: saveslot snippet ${host} (message to send the agent so it verifies SaveSlot and stores the reminder)`,
    ),
  connectFinishLead: (host: string) => {
    const label = SNIPPET_HOST_LABELS.get(host) ?? host;
    return host === "cursor"
      ? s(
          `Next, send this in ${label} to verify the connection and store the reminder for this project (for every project, paste the ## saveslot section into User Rules in Cursor's settings; for Chinese: saveslot snippet ${host} --lang zh-CN):`,
        )
      : host === "claude-desktop"
        ? s(
            `Next, send this in ${label} to verify the connection and save the reminder (or paste the ## saveslot section into Settings -> Your Claude -> Instructions; for Chinese: saveslot snippet ${host} --lang zh-CN):`,
          )
        : host === "chatgpt"
          ? s(
              `Next, send this in ${label} to verify the connection and save the reminder (or paste the ## saveslot section into Settings -> Personalization -> Custom Instructions; for Chinese: saveslot snippet ${host} --lang zh-CN):`,
            )
          : s(
              `Next, send this in ${label} to verify the connection and store the reminder (for Chinese: saveslot snippet ${host} --lang zh-CN):`,
            );
  },
  snippetFinishLead: (host: string, lang: "en" | "zh-CN") => {
    const label = SNIPPET_HOST_LABELS.get(host) ?? host;
    if (lang === "zh-CN") {
      if (host === "cursor")
        return s(
          `在当前项目里完成接入时，把下面这句话连同上面的 ## saveslot 发给 ${label}（要对所有项目生效，请自己在 Cursor 设置的 User Rules 里粘贴上面的 ## saveslot）：`,
        );
      if (host === "claude-desktop")
        return s(
          `接入完成后，把下面这句话连同上面的 ## saveslot 发给 ${label}（或自己在「设置 → Your Claude → Instructions」里粘贴上面的 ## saveslot）：`,
        );
      if (host === "chatgpt")
        return s(
          `接入完成后，把下面这句话连同上面的 ## saveslot 发给 ${label}（或自己在「设置 → 个性化 → 自定义指令」里粘贴上面的 ## saveslot）：`,
        );
      return s(`接入完成后，把下面这句话连同上面的 ## saveslot 发给 ${label}：`);
    }
    if (host === "cursor")
      return s(
        `To finish connecting in a project, send this with the ## saveslot section above in ${label} (for every project, paste the ## saveslot section into User Rules in Cursor's settings yourself):`,
      );
    if (host === "claude-desktop")
      return s(
        `To finish connecting, send this with the ## saveslot section above in ${label} (or paste the ## saveslot section into Settings -> Your Claude -> Instructions yourself):`,
      );
    if (host === "chatgpt")
      return s(
        `To finish connecting, send this with the ## saveslot section above in ${label} (or paste the ## saveslot section into Settings -> Personalization -> Custom Instructions yourself):`,
      );
    return s(`To finish connecting, send this with the ## saveslot section above in ${label}:`);
  },
  snippetByHostHint: (lang: "en" | "zh-CN") =>
    lang === "zh-CN"
      ? s("查看某个宿主的接入收尾指令：saveslot snippet <宿主> --lang zh-CN")
      : s("For a host's connecting message: saveslot snippet <host>"),
  selfcheckFailed: s("error: the self-check failed: the new token could not read the catalog"),
  tokenMalformed: s(
    "error: the service gave no token of the shape it gives; it was not shown or used",
  ),
  outputLost: s("error: the output could not be written (stdout was closed)"),
  outputLostRevoked: s(
    "the connection instance was revoked: its token was in the output that was lost. Connect again under another name",
  ),
  selfcheckRevoked: s(
    "the connection instance was revoked, its token not shown; its name stays taken. Check saveslot status, then connect again under another name",
  ),
  selfcheckNotRevoked: s(
    "and the connection instance could not be revoked: revoke it with saveslot connection revoke",
  ),
  connectUnknown: s(
    "the connection broke before the answer: the connection instance may have been issued without its token shown. If saveslot connection list shows this name, its token cannot be had again: revoke it and connect again",
  ),
  connectionsListArgs: s("saveslot connection list takes no arguments"),
  connectionsCount: s("connection instance(s)"),
  allSlots: s("all slots"),
  noSlotsLeft: s("no slots (every slot in its range was removed)"),
  issuedAt: s("issued"),
  issuedRecentLogin: s("(from your provider's web app, soon after you signed in)"),
  revokedAt: s("revoked"),
  disabled: s("disabled by an import"),
  revokeArgs: s("give the connection instance: saveslot connection revoke <name or ci_…>"),
  connectionNotFound: s(
    "error: no connection instance of that name or ID. See saveslot connection list",
  ),
  revokeAsk: s("revoke"),
  // slot remove (06 §4)
  slotRemoveArgs: s("give the slot: saveslot slot remove <name or sl_…>"),
  slotNotFound: s("error: no slot of that name or ID. See saveslot slot list"),
  slotRemoveAsk: s("remove the empty slot"),
  slotRemoveArtifactsWillKeep: s(
    "These Artifacts reference it: they are kept, and will show that their data source was deleted",
  ),
  deletionArtifacts: s(
    "Artifacts that reference this slot: their Specs are not deleted, and their old revisions keep the original text; only saveslot artifact delete removes all of an Artifact's revisions",
  ),
  slotDeleteInstead: s(
    "to delete the slot with everything recorded of it: saveslot slot delete <slot>",
  ),
  slotRemoveNoTerminal: s(
    "not run: stdin is no terminal to ask on. Run this again with --yes to remove without asking",
  ),
  exportAfterSeq: s("--after-seq is a number: the seq of the last event already exported"),
  exportPassphraseNeedsEncrypt: s("--passphrase-file goes with --encrypt; it was given without it"),
  exportArgs: s("export takes no arguments; the file goes in -o"),
  exportPendingNoTerminal: s(
    "not run: the export would hold content that is in its grace period of deletion, and there is no terminal to ask on. Run this again with --yes to export it without asking",
  ),
  exportPendingAsk: s(
    "this export will hold content that is waiting to be deleted: after the grace period ends it stays in the export file. Export it anyway?",
  ),
  importArgs: s("give the export files, in order: saveslot import <file>…"),
  importFileUnreadable: (n: number) => s(`file ${n} cannot be read`),
  importNotAnExport: (n: number) =>
    s(`file ${n} is not a SaveSlot export (its first line is no manifest)`),
  importNotFromStart: s(
    "the first file does not start at the beginning of the log (it is a continuation): give the files from the first",
  ),
  importOtherTenant: (n: number) =>
    s(`file ${n} is an export of another tenant than the first file`),
  importOtherRestoreCount: (n: number) =>
    s(`file ${n} is of another restore count than the first file`),
  importSegmentOrder: (n: number) =>
    s(
      `file ${n} does not go on where the file before it ends: give the files in order, none missing`,
    ),
  importPassphraseNotNeeded: s("--passphrase-file is for age files; none of these is one"),
  importPassphrase: s("Passphrase of the export:"),
  importAnotherPassphrase: (n: number) =>
    s(`That passphrase does not open file ${n}. Its passphrase:`),
  importPassphraseWrong: (n: number) =>
    s(
      `error: the passphrase does not open file ${n} (or it is not a whole age file); nothing was sent`,
    ),
  importNoPassphraseSource: s(
    "an age file and no passphrase: give --passphrase-file <path>, or run where there is a terminal",
  ),
  importFrom: s("from tenant"),
  importEvents: s("events"),
  importFiles: s("file(s)"),
  importExportedAt: s("exported at"),
  importWithPending: s("with content still to be deleted (in its grace period)"),
  importNoPending: s("without content still to be deleted"),
  importLaterDeletions: s(
    "Deletions made where it came from after this export are not in it: make them again here.",
  ),
  importNoTerminal: s("no terminal to confirm the import on: give --yes. Nothing was sent."),
  importAsk: s("Import this into the empty tenant here?"),
  imported: s("imported"),
  importDisabled: s("principals disabled (the users and connection instances of before):"),
  importTombstones: s("deletions carried out:"),
  importUnregistered: s("writers in the history that were never registered (they cannot connect):"),
  importPassed: s(
    "groups of derived tables an earlier version may have left behind, taken as empty (saveslot verify --repair puts them right):",
  ),
  importCarried: s("still to be carried out:"),
  importNotImported: s("not brought over:"),
  importNotImportedKind: (x: string) =>
    s(x === "read_log" ? "the read log" : x === "credentials" ? "credentials" : "external files"),
  importReissue: s(
    "Connect each host and script again: saveslot connect <host> --name <name> (or saveslot setup).",
  ),
  exportNoPassphraseSource: s(
    "not run: no terminal to ask the passphrase on. Give --passphrase-file <path> (a password manager's output as <(pass show saveslot))",
  ),
  exportPassphraseInterrupted: s("not run: interrupted at the passphrase prompt"),
  exportPassphraseNotKept: s(
    "The passphrase is not kept: if it is forgotten, this export cannot be opened.",
  ),
  exportPassphraseShort: s("warning: the passphrase is shorter than 12 characters"),
  exportPassphraseMismatch: s(
    "error: the two passphrases differed every time; nothing was exported",
  ),
  exportOutputUnwritable: s("error: the export file could not be written"),
  exportBroken: s("the export file may be partial: run it again, from --after-seq when continuing"),
  exportFileExists: s("the file is there already: nothing was written. Use --force to replace it"),
  exportEncryptedToTerminal: s(
    "an encrypted export is binary and stdout is a terminal: give -o <file>, or redirect stdout",
  ),
  exportWindowsFileOnly: s(
    "on Windows the passphrase of --encrypt comes from --passphrase-file only: there is no terminal device to ask on",
  ),
  exportBrokenOriginalKept: s(
    "error: the export was cut off before its end; the file that was there is as it was. Run it again",
  ),
  exportUnwritableOriginalKept: s(
    "error: the export file could not be written; the file that was there is as it was",
  ),
  exportUnwritablePartial: s(
    "error: the export file could not be written to the end (disk full?); the file left is partial: remove it",
  ),
  passphraseFileNotRegular: s(
    "the passphrase file is not a file or a pipe (a directory, a socket or a device)",
  ),
  passphraseFileNotOwned: s("the passphrase file is not yours: it must belong to the current user"),
  passphraseFileOpen: s(
    "the passphrase file is open to group or others: run chmod 600 on it, as for the credential files",
  ),
  passphraseFileUnreadable: s("the passphrase file cannot be read: check the path"),
  passphrasePipeTimeout: s(
    "nothing came on the passphrase pipe within 30 s: check the command that writes it",
  ),
  passphraseEmpty: s("the passphrase is empty"),
  passphraseMalformed: s("the passphrase is not one line of UTF-8 text"),
  passphraseControl: s(
    "the passphrase holds a control character (a Tab, say) or starts with a byte order mark: it is used byte for byte, so these are refused",
  ),
  exported: s("exported"),
  exportedEvents: s("events, last seq"),
  exportedNoPending: s("without the content waiting to be deleted"),
  exportedWithPending: s("with the content waiting to be deleted"),
  exportedEncrypted: s("encrypted with the passphrase (age v1)"),
  exportContinueWith: s("to continue later: --after-seq"),
  exportDecryptWith: s("to open it without SaveSlot: age -d -o export.ndjson"),
  slotRemovedNow: s(
    "is removed; its name can be used again, and a slot created under it is another slot",
  ),
  slotRemovedArtifactsKept: s(
    "these Artifacts reference it: they are kept, and show that their data source was deleted",
  ),
  slotRemoveUnknown: s(
    "the connection broke before the answer: it is not known whether the slot was removed. See saveslot slot list",
  ),
  nameAmbiguous: s(
    "error: more than one connection instance has that name; give the ID of the one to revoke:",
  ),
  pagesRepeat: s("error: the service gave the same page twice; stopped"),
  pagesTooMany: s("error: more pages than this command reads (1000); stopped"),
  revokeNoTerminal: s(
    "not run: stdin is no terminal to ask on. Run this again with --yes to revoke without asking",
  ),
  alreadyRevoked: s("is revoked already; nothing was done"),
  alreadyDisabled: s("is disabled already (by an import); nothing was done"),
  revokedNow: s("its token is refused from now on"),
  renameArgs: s(
    "give the connection instance and its new name: saveslot connection rename <name or ci_…> <new name>",
  ),
  nameAmbiguousRename: s(
    "error: more than one connection instance has that name; give the ID of the one to rename:",
  ),
  renamedNow: s(
    "the name shown changes; what it wrote and read is still this connection instance's, shown under the new name",
  ),
  renamedAlready: s("has that name already; nothing was done"),
  renamedFrom: s("was"),
  renameUnknown: s(
    "the connection broke before the answer: it is not known whether it was renamed. See saveslot connection list",
  ),
  slotsArgs: s(
    "give the connection instance and one of: <slot>,… (the whole range), --add/--remove <slot>,…, or --all: saveslot connection slots <name or ci_…> …",
  ),
  slotsBoth: s("a slot is given to both --add and --remove"),
  slotsRemoveFromAll: s(
    "its range is all slots: give the whole range as a comma list instead of --remove",
  ),
  nameAmbiguousSlots: s(
    "error: more than one connection instance has that name; give the ID of the one to change:",
  ),
  slotsInactive: s(
    "error: the connection instance is revoked or disabled; its slot range cannot change. See saveslot connection list",
  ),
  slotsNoneLeft: s(
    "error: no slot would be left in its range. To take all its access away, revoke it: saveslot connection revoke",
  ),
  slotsNoChange: s("its slot range is that already; nothing was done"),
  slotsAdded: s("added:"),
  slotsTaken: s("taken away:"),
  slotsAfter: s("slot range after:"),
  slotsNone: s("none"),
  allSlotsLater: s("all slots, including those created later"),
  slotsAndLater: s("and the slots created later"),
  slotsTakenNote: s(
    "the hosts and connectors using this connection instance no longer see the slots taken away, from their next request",
  ),
  slotsAsk: s("change the slot range of this connection instance?"),
  slotsNoTerminal: s(
    "not run: stdin is no terminal to ask on. Run this again with --yes to change the range without asking",
  ),
  slotsFromNext: s("from its next request; its token stays the same"),
  slotsUnknown: s(
    "the connection broke before the answer: it is not known whether its slot range changed. See saveslot connection list",
  ),
  revokeUnknown: s(
    "the connection broke before the answer: it is not known whether it was revoked. See saveslot connection list",
  ),
  snippetWriteArgs: s(
    "saveslot snippet --write and --remove take one host whose instruction file SaveSlot can write: claude-code or codex; and only one of the two",
  ),
  snippetNoHome: s("the host's instruction file cannot be found: HOME is not set"),
  codexHomeIgnored: (value: string) =>
    s(
      `CODEX_HOME (${value}) is not an absolute path and is ignored: Codex's home is taken as ~/.codex`,
    ),
  codexHomeFix: s("set CODEX_HOME to an absolute path, or unset it"),
  snippetNoTerminal: s(
    "not done: stdin is no terminal to ask on. Run this again with --yes to agree without asking",
  ),
  writeAsk: s("Write it?"),
  removeAsk: s("Remove the ## saveslot section from"),
  removeNone: s("there is no ## saveslot section in"),
  removed: s("removed the ## saveslot section from"),
  removeDiffers: s(
    "the ## saveslot section there is not what SaveSlot last wrote, so it is left as it is. The difference (- what SaveSlot wrote, + what is there):",
  ),
  removeNoRecord: s(
    "SaveSlot has no record of writing the ## saveslot section there, so it is left as it is:",
  ),
  removeFailed: s("could not remove the ## saveslot section from"),
  finishWrite: s("SaveSlot will write this ## saveslot section into"),
  finishCreate: s("SaveSlot will create, with this ## saveslot section,"),
  finishReplacesOwn: s(
    "it replaces this ## saveslot section there, which SaveSlot did not write or which was edited since (answer n to keep it and place the text yourself):",
  ),
  finishReplacesMine: s("it replaces the ## saveslot section SaveSlot wrote there before"),
  finishAsk: s("Write these?"),
  finishWrote: s("wrote the ## saveslot section into"),
  finishSame: s("the ## saveslot section is already in"),
  finishWriteFailed: s("could not write the ## saveslot section into"),
  finishUseMessage: s("send the connecting message below instead"),
  finishDeclined: s(
    "the ## saveslot section and the skill were left as they are; the text is below to place yourself",
  ),
  finishNoTerminal: s(
    "the ## saveslot section and the skill were not written: stdin is no terminal to ask on (--yes agrees to them)",
  ),
  skillArgs: s(
    "saveslot skill takes --path alone, or --out <dir> with --host claude-code or codex if you like; skill install and skill uninstall take one host: claude-code or codex (and --skill <id> for an official skill)",
  ),
  skillOutNotEmpty: s("it is not an empty directory: nothing was written to it"),
  skillOutDenied: s("the file system does not let SaveSlot write there (permission)"),
  skillWritten: s("wrote SaveSlot's skill to"),
  /** The first and the end line of what `help agent` and `skill` print (06 §3.5). */
  agentOutStart: (name: string, version: string) =>
    s(
      `[saveslot:start] ${name} ${version}: ends with [saveslot:end]; without it you have read only part, so read the whole output in parts.`,
    ),
  agentOutEnd: (name: string, version: string) => s(`[saveslot:end] ${name} ${version}`),
  skillMissing: s("this installation of SaveSlot has no skill directory"),
  skillWillInstall: s("SaveSlot will install its skill into"),
  skillWillUpdate: s("SaveSlot will update its skill in"),
  skillFrom: s("installed by SaveSlot"),
  skillInstalled: s("installed SaveSlot's skill into"),
  skillUpdated: s("updated SaveSlot's skill in"),
  skillSame: s("SaveSlot's skill is up to date in"),
  skillFailed: s("could not install saveslot's skill into"),
  skillInstallAsk: s("Install it?"),
  skillRemoveAsk: s("Remove SaveSlot's skill from"),
  skillRemoved: s("removed SaveSlot's skill from"),
  skillNone: s("SaveSlot's skill is not installed in"),
  skillIsLink: s("it is a symbolic link: SaveSlot does not follow it or replace it"),
  skillForeign: s("it holds a skill of that name that SaveSlot did not install: left as it is"),
  skillNotDir: s("it is not a directory: left as it is"),
  skillEdited: (host: string, id?: string) =>
    s(
      `it holds ${id === undefined ? "SaveSlot's skill" : `the skill ${id}`}, edited since it was installed: left as it is (saveslot skill uninstall ${host}${id === undefined ? "" : ` --skill ${id}`} --force removes it)`,
    ),
  skillIdBad: s(
    "--skill takes an official skill's id, as saveslot skill read lists them (SaveSlot's own skill is installed without --skill)",
  ),
  officialWillInstall: (id: string) => s(`SaveSlot will install the skill ${id} into`),
  officialWillUpdate: (id: string) => s(`SaveSlot will update the skill ${id} in`),
  officialInstalled: (id: string) => s(`installed the skill ${id} into`),
  officialUpdated: (id: string) => s(`updated the skill ${id} in`),
  officialSame: (id: string) => s(`the skill ${id} is up to date in`),
  officialFailed: (id: string) => s(`could not install the skill ${id} into`),
  officialAnswerBad: (id: string) =>
    s(`the service's answer for the skill ${id} cannot be installed; nothing was written:`),
  officialRemoveAsk: (id: string) => s(`Remove the skill ${id}?`),
  officialRemoved: (id: string) => s(`removed the skill ${id} from`),
  officialNone: (id: string) => s(`the skill ${id} is not installed in`),
  skillOlder: (host: string, dir: string, was: string, now: string) =>
    s(
      `the SaveSlot skill in ${dir} is from saveslot ${was}, older than this one (${now}): saveslot skill install ${host} updates it`,
    ),
  snippetArgs: s(
    "saveslot snippet takes at most one host: claude-code, codex, vscode, cursor, gemini, antigravity, claude-desktop or chatgpt",
  ),
  langBad: s("--lang takes en or zh-CN"),
  snippetPlaces: s(
    "Where to put it (user level is best: SaveSlot is per person, not per project):",
  ),
  /**
   * The `## saveslot` section (06 §3.4 «The host's long-term memory or rules text»): its heading and
   * the two lines before the rules, in each language. The rules after them are rendered from the
   * contract package's source (`hostText`), not written here.
   */
  snippetLead: new Map<"en" | "zh-CN", readonly [Static, Static, Static]>([
    [
      "en",
      [
        s("## saveslot"),
        s(
          "My own things (numbers, plans, habits, progress, what happened before) are recorded in SaveSlot and shared by all my agents.",
        ),
        s(
          "- When one of them comes up, look in SaveSlot before answering, rather than answering from memory.",
        ),
      ],
    ],
    [
      "zh-CN",
      [
        s("## saveslot"),
        s(
          "我自己的事情（数字、计划、习惯、进展、以前发生过的事）记在 SaveSlot 里，我用的各个 Agent 共用同一份。",
        ),
        s("- 聊到这些事时，回答前先去 SaveSlot 里查，不要凭记忆回答。"),
      ],
    ],
  ]),
  /** Where each host takes the text (06 §3.4's table): the line before it, a row of the table, and the connecting message. */
  snippetPlace: new Map<
    string,
    {
      readonly before: Static;
      readonly row: Static;
      readonly connectEn: Static;
      readonly connectZh: Static;
    }
  >([
    [
      "claude-code",
      {
        before: s(
          "Add this to ~/.claude/CLAUDE.md (for every project), or to a project's CLAUDE.md:",
        ),
        row: s(
          "  Claude Code        ~/.claude/CLAUDE.md; a project's ./CLAUDE.md or ./.claude/CLAUDE.md",
        ),
        ...fileConnectPrompt("~/.claude/CLAUDE.md", "~/.claude/CLAUDE.md"),
      },
    ],
    [
      "codex",
      {
        before: s(
          "Add this to ~/.codex/AGENTS.md (for every project; AGENTS.md in $CODEX_HOME when it is set to an absolute path), or to an AGENTS.md in a project:",
        ),
        row: s("  Codex              ~/.codex/AGENTS.md; AGENTS.md from the project root down"),
        ...fileConnectPrompt(
          "~/.codex/AGENTS.md (or $CODEX_HOME/AGENTS.md when CODEX_HOME is set to an absolute path)",
          "~/.codex/AGENTS.md（若 CODEX_HOME 设为绝对路径，则写进 $CODEX_HOME/AGENTS.md）",
        ),
      },
    ],
    [
      "vscode",
      {
        before: s(
          "Add this to ~/.copilot/copilot-instructions.md (for every project), or to a project's .github/copilot-instructions.md or AGENTS.md:",
        ),
        row: s(
          "  VS Code (Copilot)  ~/.copilot/copilot-instructions.md; .github/copilot-instructions.md or AGENTS.md",
        ),
        ...fileConnectPrompt(
          "~/.copilot/copilot-instructions.md",
          "~/.copilot/copilot-instructions.md",
        ),
      },
    ],
    [
      "cursor",
      {
        before: s(
          "Add this as a User Rule in Cursor's settings (for every project), or to a project's AGENTS.md or a rule under .cursor/rules/:",
        ),
        row: s(
          "  Cursor             User Rules in the settings only; AGENTS.md or .cursor/rules/*.mdc",
        ),
        ...fileConnectPrompt("this project's AGENTS.md", "当前项目的 AGENTS.md"),
      },
    ],
    [
      "gemini",
      {
        before: s(
          "Add this to ~/.gemini/GEMINI.md (for every project), or to a GEMINI.md in the workspace:",
        ),
        row: s("  Gemini CLI         ~/.gemini/GEMINI.md; GEMINI.md in the workspace and above"),
        ...fileConnectPrompt("~/.gemini/GEMINI.md", "~/.gemini/GEMINI.md"),
      },
    ],
    [
      "antigravity",
      {
        before: s(
          "Add this to ~/.gemini/AGENTS.md or ~/.gemini/GEMINI.md (for every project; Gemini CLI reads ~/.gemini/GEMINI.md too), or to an AGENTS.md or GEMINI.md in the project:",
        ),
        row: s(
          "  Antigravity CLI    ~/.gemini/AGENTS.md or ~/.gemini/GEMINI.md; AGENTS.md or GEMINI.md from where it starts up to the repository root",
        ),
        ...fileConnectPrompt("~/.gemini/GEMINI.md", "~/.gemini/GEMINI.md"),
      },
    ],
    [
      "claude-desktop",
      {
        before: s(
          "Add this to Claude's instructions (Settings, Your Claude, Instructions: for every conversation), or to a project's instructions:",
        ),
        row: s(
          "  Claude (desktop and web)  Settings, Your Claude, Instructions; a project's instructions",
        ),
        ...memoryConnectPrompt(),
      },
    ],
    [
      "chatgpt",
      {
        before: s(
          "Add this to ChatGPT's custom instructions (Settings, Personalization), or to a project's instructions:",
        ),
        row: s(
          "  ChatGPT            custom instructions (Settings, Personalization); a project's instructions",
        ),
        ...memoryConnectPrompt(),
      },
    ],
  ]),

  // setup (06 §3.3)
  setupArgs: s("saveslot setup takes options only: --template, --timezone, --host, --scope, --yes"),
  setupNotHere: s("error: saveslot setup is for macOS and Linux in this version"),
  setupHostBad: s(
    "--host takes claude-code or codex: a host with a command to add saveslot (for the others, saveslot connect <host>)",
  ),
  setupNeedsSession: s(
    "error: saveslot setup runs as the user session: unset SAVESLOT_TOKEN and run it again",
  ),
  setupHomeInTheWay: s(
    "error: the home cannot be used as it is (move away what is in the way, then run setup again):",
  ),
  setupBusy: s("error: another saveslot setup is running on this home; nothing was done"),
  setupNoTerminalErr: s(
    "not run: stderr is no terminal, so the questions would not be seen. Give --yes, with --template and --host for what to set up (one not given is not done)",
  ),
  setupNoTerminal: s(
    "not run: stdin is no terminal to ask on. Give --yes, with --template and --host for what to set up (one not given is not done)",
  ),
  setupWouldDo: s("saveslot setup would:"),
  planInit: s("  initialize the home"),
  planStart: s("  start the service, or check the running one is of this version"),
  planSlot: s("make a slot from the template"),
  planNoSlot: s("  make no slot (no --template)"),
  planHost: s("add saveslot to"),
  planNoHost: s("  add saveslot to no host (no --host)"),
  planIssue: s(
    "A connection instance will be issued for each host, and the host's command run (scope",
  ),
  runThese: (n: number, write = false) =>
    s(
      `Run ${n === 1 ? "this command" : `these ${n} commands`}${write ? " and write the files above" : ""}? [Y/n] `,
    ),
  setupDeclined: s(
    "not done: nothing was issued, and no host was changed. Later, saveslot connect <host> adds one host",
  ),
  chooseNumbers: s("numbers to switch on or off, Enter when done: "),
  chooseAgain: s("give the numbers of the list, separated by spaces"),
  chooseTemplates: s("Which templates to make the first slots from?"),
  chooseHosts: s("Which hosts to add saveslot to?"),
  stepInit: s("initializing the home"),
  stepInitialized: s("the home is initialized already"),
  setupInitFailed: s("error: the home could not be initialized; see what saveslot init said above"),
  stepStart: s("the service"),
  stepSlotsThere: s("there are slots already: none made"),
  stepNoSlot: s("no slot made"),
  /** `setup --yes` with no `--template` (06 §3.3 item 6: what is not given is not done). */
  stepNoSlotYes: (templates: readonly string[]) =>
    s(
      `no slot made: with --yes a slot is made only from --template (${templates.join(", ")}); add one and run setup again, or later: saveslot slot create <name> --template <template>`,
    ),
  /** `saveslot setup --help` (06 §3.3): its own options, not the commands' list. */
  setupUsage: (templates: readonly string[]) =>
    s(
      [
        "usage: saveslot setup [--template <template>]… [--timezone <zone>] [--host claude-code|codex|antigravity]… [--scope <scopes>] [--yes]",
        "",
        "  Sets SaveSlot up in one go: initialises it, starts the service, makes a slot when there is none,",
        "  and connects the hosts found on this machine, asking once before it changes any host.",
        "",
        `  --template <template>  a slot from a template (repeatable): ${templates.join(", ")}`,
        "  --timezone <zone>      the time zone of the slots --template makes (an IANA name)",
        "  --host <host>          a host to connect (repeatable): claude-code, codex, antigravity",
        "  --scope <scopes>       the connections' scopes (default: saveslot.read saveslot.write saveslot.schema)",
        "  --yes                  ask nothing: what is not given is not done (no --template: no slot;",
        "                         no --host: no host connected)",
        "",
        "  A host with no add command (Cursor, Claude Desktop): saveslot connect <host>.",
      ].join("\n"),
    ),
  stepSlotMade: s("made from the template"),
  stepHosts: s("the hosts on this computer"),
  stepAdd: s("adding SaveSlot to the hosts"),
  // Claude Code's command only when it is among the hosts saveslot is in (06 §3.2).
  setupDone: (claudeCode: boolean) =>
    claudeCode
      ? s(
          "Done. Send each host the connecting message from saveslot snippet <host> to verify the connection and store the reminder (in Claude Code you can also type /mcp__saveslot__overview, shown as /saveslot:overview in the / menu).",
        )
      : s(
          "Done. Send each host the connecting message from saveslot snippet <host> to verify the connection and store the reminder.",
        ),
  stepNoHosts: s("no host found on this computer: saveslot connect <host> adds one"),
  // `saveslot doctor`'s lines for the hosts (06 §3 step 7).
  doctorHostNoLookup: s("not checked: it has no look-up command to ask"),
  doctorHostNoEntry: s("no SaveSlot entry (saveslot setup or saveslot connect adds one)"),
  doctorHostLookupHung: s("its look-up (mcp get saveslot) did not end in time; not checked"),
  doctorHostSelfUnknown: s(
    "not checked: this SaveSlot's own path cannot be told (run it by its absolute path, not through npx)",
  ),
  doctorHostOk: (path: string) => s(`its SaveSlot entry runs ${path}`),
  doctorHostPathNotSeen: (path: string) =>
    s(
      `its SaveSlot entry does not show ${path}: it may run another SaveSlot, or one no longer there. If SaveSlot works in the host, leave it`,
    ),
  doctorHostFix: (remove: string) => s(`${remove}, then saveslot setup`),
  doctorHostUnread: s(
    "the agent in this host has not read anything through SaveSlot yet; if you asked it to record something and nothing was recorded, the host has most likely not allowed it to use SaveSlot's tools",
  ),
  doctorHostAllow: (host: string) =>
    host === "claude-code"
      ? s(
          'allow saveslot\'s tools when Claude Code asks (it asks once, the first time it calls one); without a terminal to ask on (claude -p), add --allowedTools "mcp__saveslot"',
        )
      : s("confirm in the host that it may use SaveSlot's tools"),
  hostDisplay: (host: string) => s(HOST_NAMES.get(host) ?? host),
  hostManual: (host: string) =>
    s(
      `not added by setup (no command to add saveslot): set it up by hand with saveslot connect ${host}`,
    ),
  hostNotFound: s("not found on PATH (or its --version did not answer)"),
  hostLookupFailed: s("its own look-up (mcp get saveslot) did not end; nothing done"),
  unconfirmedNoInstance: s(
    "the host has an entry named saveslot, but no live connection instance of its name was found",
  ),
  unconfirmedPathNotSeen: s(
    "the host has an entry named saveslot, but it could not be confirmed to point at this SaveSlot. If SaveSlot works in the host, leave it; if not, remove it and run setup again:",
  ),
  unconfirmedInstanceUnsure: s(
    "the host has an entry named saveslot, but no live connection instance is named as setup names this host's on this computer; the ones below are named like it (another computer name, or named so by hand), and which one the host holds is not known. If SaveSlot works in the host, leave it; if not, remove it and run setup again:",
  ),
  pathNotSeenAfter: s(
    "added; its look-up does not show this SaveSlot's path as written here (hosts write paths their own ways)",
  ),
  replaceEntry: s(
    "if it is not this SaveSlot's, or no longer works: remove it with the command below, then run setup again",
  ),
  existingSeveral: s(
    "more than one live connection instance has this host's name; which one the host holds is not known (tokens are not kept). Revoke the ones not in use:",
  ),
  lastRead: s("last read"),
  noReads: s("no reads besides its self-check"),
  hostState: (state: string) =>
    s(
      state === "existing"
        ? "added already"
        : state === "done"
          ? "added"
          : state === "unconfirmed"
            ? "an entry there, not confirmed"
            : state === "manual"
              ? "not added: no command to add saveslot"
              : state === "not_found"
                ? "not found"
                : "failed",
    ),
  issueFailed: s("the connection instance could not be issued"),
  setupRevoked: s("the connection instance was revoked: no one has its token"),
  staleInstance: s(
    "an older instance of this name, with no reads besides its self-check (revoke it with saveslot connection revoke):",
  ),
  entryNotChecked: s(
    "the host's command succeeded, but SaveSlot was asked to stop before its entry was checked; the connection instance is kept (the host may be using it). If SaveSlot does not work in the host, undo it:",
  ),
  entryNotSeen: s(
    "the host's command ran, but its look-up shows no entry named saveslot; the connection instance is kept (the host may be using it). To undo:",
  ),
  timezoneNeedsTemplate: s("--timezone is for the slots made from --template; give --template too"),
  setupInputEnded: s("not done: the input ended before the answer"),
  setupInterrupted: (signal: string) => s(`stopped: SaveSlot was asked to stop (${signal})`),
  doneSoFar: s("done so far:"),
  doneInitialized: s("  the home initialized"),
  doneService: s("  the service running"),
  doneSlot: s("  a slot made from the template"),
  doneHost: s("  SaveSlot added to"),
  doneNothing: s("  nothing"),

  // schema templates
  templates: new Map<string, Static>([
    ["running", s("running records: runs (events) + weekly_mileage (derived, distance per week)")],
    ["spending", s("daily spending: expenses (events, CNY) + monthly_total (derived)")],
    ["budget", s("budget: budgets (state, by category)")],
  ]),

  // warnings and notices (06 §6.1): every warning, the notices at the end
  warning: s("warning"),
  notice: s("note"),
} as const;

/**
 * The command words a line of the commands' list is for: its first word, or, when the line begins
 * with one word and ` | ` (`init | start | … | mcp   the local service`), each alternative's first
 * word. A ` | ` after two words (`service install | uninstall`) separates a command's own words.
 */
function commandWords(line: string): string[] {
  const head = line.split(/ {2,}/)[0] as string;
  const alternatives = /^\S+ \| /.test(head) ? head.split(" | ") : [head];
  return alternatives.map((a) => a.split(" ")[0] as string);
}

/** The lines of the commands' list (`TEXTS.usage`) for one command word, and the options. */
function ownUsage(command: string): Static | undefined {
  const lines = TEXTS.usage.split("\n");
  const options = lines.findIndex((l) => l.startsWith("options:"));
  const own: string[] = [];
  let mine = false;
  for (const line of lines.slice(1, options)) {
    // A command's line is indented by two spaces; the lines that go on from it, by more.
    if (/^ {2}\S/.test(line)) mine = commandWords(line.slice(2)).includes(command);
    else if (!/^ {3,}\S/.test(line)) mine = false;
    if (mine) own.push(line);
  }
  if (own.length === 0) return undefined;
  // The commands of this word that are a tool's: what each does, in the tool's fixed lines.
  const described = Object.entries(TOOL_HELP)
    .filter(([c]) => c.split(" ")[0] === command && HAS_COMMAND.has(`saveslot ${c}`))
    .flatMap(([c, ls]) => [`saveslot ${c}:`, ...ls.map((l) => `    ${l}`), ""]);
  return s(["usage:", ...own, "", ...described, ...lines.slice(options)].join("\n"));
}
