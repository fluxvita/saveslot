// The text of `saveslot connect`, `connections list` / `revoke` and `snippet` (06-cli §3.2, §3.4,
// §4.9). A connection's name is the user's text: inside the boundary. The host's setup is
// saveslot's own making, to paste: outside, when it can be shown as it is (./text.ts).

import { type Connection, SCOPES } from "@fluxvita/saveslot-client";
import {
  addCommand,
  type Host,
  pastedConfig,
  remoteAddCommand,
  remoteLoginCommand,
  remotePasted,
  SNIPPET_HOSTS,
} from "../connect.ts";
import { type Static, TEXTS } from "../texts.ts";
import {
  code,
  handle,
  id,
  join,
  type Line,
  name,
  num,
  pasteLines,
  shellLine,
  t,
  time,
  untrusted,
  words,
} from "./text.ts";
import { arr, obj, str } from "./values.ts";

const SCOPE_SET: ReadonlySet<string> = new Set<string>(SCOPES);
export const scopesOf = (x: unknown) =>
  join(
    arr(x).map((s) => [code(String(s), SCOPE_SET)]),
    t` `,
  );

/** The connection instance in one line: name, ID, scopes. */
export const connectionLine = (c: Connection): Line =>
  t`${untrusted(String(c.name))} (${id(String(c.id))}) · ${words(TEXTS.scopeWord)} ${scopesOf(c.scopes)}`;

/**
 * A connection's slot range: no range given is every slot. A range given is a range even when
 * empty: every slot in it was removed, and the connection sees none (04-contract-types §8.1
 * `Connection.slots`).
 */
function rangeOf(c: Record<string, unknown>): Line {
  const slots = arr(c["slots"]);
  return !Object.hasOwn(c, "slots")
    ? [words(TEXTS.allSlots)]
    : slots.length === 0
      ? [words(TEXTS.noSlotsLeft)]
      : join(
          slots.map((s) => [name(String(obj(s)["slot"] ?? ""))]),
          t`,`,
        );
}

/** The issued connection's slot range, under its line (06 §3.2). */
export const rangeLine = (c: Connection): Line => t`  ${words(TEXTS.rangeWord)} ${rangeOf(obj(c))}`;

/** The self-check's line: how many slots the new token read. */
export const selfcheckLine = (slots: number, more: boolean): Line =>
  t`${words(TEXTS.selfcheckPassed)} ${num(slots)}${more ? t` ${words(TEXTS.selfcheckMore)}` : []} ${words(TEXTS.selfcheckSlots)}`;

/** What the host is given (06 §3.2): its command, a configuration to paste, or the token. */
export function hostSetup(
  host: Host,
  token: string,
  entry: string,
  socket: string,
  server?: string,
): Line[] {
  const command = addCommand(host, token, entry);
  if (command !== undefined)
    return [
      [words(TEXTS.pasteCommand)],
      t`  ${shellLine(command)}`,
      ...(host === "vscode" ? vscodeNotes(true) : []),
      ...(host === "opencode" ? opencodeNotes(true) : []),
      ...(host === "antigravity" ? [[words(TEXTS.antigravityFileMode)]] : []),
    ];
  if (host === "http") {
    return [
      [words(server === undefined ? TEXTS.pasteHttp : TEXTS.pasteHttpServer)],
      t`  ${shellLine([`SAVESLOT_TOKEN=${token}`])}`,
      server === undefined
        ? t`  ${words(TEXTS.socketWord)} ${shellLine([socket])}`
        : t`  ${words(TEXTS.serverWord)} ${shellLine([server])}`,
    ];
  }
  const place = host === "generic" ? TEXTS.pasteGeneric : TEXTS.pasteConfig.get(host);
  if (place === undefined) throw new Error(`no place to paste for ${host}`);
  return [[words(place)], ...pasteLines(JSON.stringify(pastedConfig(host, token, entry), null, 2))];
}

/**
 * Under VS Code's command (06 §3.2): where it is used, that it replaces an entry of the same name,
 * and, when the token is in it, that the file it writes is to be made private.
 */
const vscodeNotes = (token: boolean): Line[] => [
  [words(TEXTS.vscodeAgentMode)],
  [words(TEXTS.vscodeReplaces)],
  ...(token ? [[words(TEXTS.vscodeFileMode)]] : []),
];

/**
 * Under OpenCode's command (06 §3.2): same-name overwrite, and when the token is in it, the 0644
 * config and CLI log file written by OpenCode 2.4.1.
 */
const opencodeNotes = (token: boolean): Line[] => [
  [words(TEXTS.opencodeReplaces)],
  ...(token ? [[words(TEXTS.opencodeFileMode)]] : []),
];

/**
 * What a host connecting to a server is given (06 §3.2 «Server mode»): its add command, an entry to
 * paste, or the address for its own screen; no token in any of them: the host signs in itself.
 * Cursor signs in by dynamic registration, which a server may turn off: it is also told how to
 * issue a static token with `connect http` on `profile` then.
 */
export function remoteSetup(host: Host, url: string, profile: string): Line[] {
  const command = remoteAddCommand(host, url);
  const login = remoteLoginCommand(host);
  const lines: Line[] = [
    [words(TEXTS.remoteSignsIn)],
    ...(host === "cursor" ? [[words(TEXTS.cursorServerFallback(profile))]] : []),
  ];
  if (command !== undefined)
    return [
      ...lines,
      [words(TEXTS.pasteCommand)],
      t`  ${shellLine(command)}`,
      ...(login !== undefined ? [[words(TEXTS.remoteLoginStep)], t`  ${shellLine(login)}`] : []),
      ...(host === "vscode" ? vscodeNotes(false) : []),
      ...(host === "opencode" ? opencodeNotes(false) : []),
    ];
  const pasted = remotePasted(host, url);
  if (pasted !== undefined) {
    const place = host === "generic" ? TEXTS.pasteGeneric : TEXTS.pasteConfig.get(host);
    if (place === undefined) throw new Error(`no place to paste for ${host}`);
    return [...lines, [words(place)], ...pasteLines(JSON.stringify(pasted, null, 2))];
  }
  return [...lines, [words(TEXTS.remoteAddress(host))], t`  ${shellLine([url])}`];
}

/**
 * `--apply` (06 §8.2), the command as it ran, the host's executable by its absolute path: run, with
 * `<token>` where the token is (the host has it; the terminal need not keep another copy); failed,
 * the whole command, for the user to run.
 */
export function appliedLines(
  host: Host,
  token: string,
  entry: string,
  exe: string,
  ok: boolean,
): Line[] {
  // As it ran: the host's executable by the absolute path found on PATH.
  const command = [exe, ...(addCommand(host, token, entry) as string[]).slice(1)];
  if (!ok) return [[words(TEXTS.applyFailedOut)], t`  ${shellLine(command)}`];
  const at = command.indexOf(`SAVESLOT_TOKEN=${token}`);
  return [
    [words(TEXTS.appliedTo(host))],
    t`  ${shellLine(command.slice(0, at))} ${words(TEXTS.tokenArg)} ${shellLine(command.slice(at + 1))}`,
  ];
}

/** A token of the shape the service gives, to try the output on before anything is issued. */
const SAMPLE_TOKEN = `slt_${"A".repeat(43)}`;

/**
 * Whether everything `connect` would write for this host can be shown as it is, outside the
 * boundary: the setup (a shell line, JSON lines, the socket line) and, with `--apply`, the host's
 * command by its path, run or failed. Asked before anything is issued: an output that would come
 * out inside the boundary is no use to paste, and its token would be shown for nothing.
 */
export function setupShowable(
  host: Host,
  entry: string,
  socket: string,
  exe?: string,
  server?: string,
): boolean {
  const lines = [
    ...hostSetup(host, SAMPLE_TOKEN, entry, socket, server),
    ...(exe !== undefined
      ? [
          ...appliedLines(host, SAMPLE_TOKEN, entry, exe, true),
          ...appliedLines(host, SAMPLE_TOKEN, entry, exe, false),
        ]
      : []),
  ];
  return lines.every((line) => line.every((p) => p.kind === "own"));
}

/**
 * The closing step of `connect`, for a host `snippet` knows (06 §3.2, §3.4): the ready-to-send
 * message telling the agent to verify with `slot_list` and store the `## saveslot` snippet
 * in the host's memory or rules file without asking, followed by the snippet itself.
 */
export function connectFinish(host: Host, body: readonly Static[]): Line[] {
  if (!(SNIPPET_HOSTS as readonly string[]).includes(host)) return [];
  const place = TEXTS.snippetPlace.get(host);
  if (place === undefined) return [];
  return [
    [],
    [words(TEXTS.connectFinishLead(host))],
    t`  ${words(place.connectEn)}`,
    [],
    ...body.map((l) => t`  ${words(l)}`),
  ];
}

/**
 * `saveslot connection list` (06 §4.9): name, ID, scopes, range, when issued, last used, last
 * activity, revoked or not.
 */
export function connectionsList(r: unknown): Line[] {
  const x = obj(r);
  const cs = arr(x["connections"]);
  const out: Line[] = [t`${num(cs.length)} ${words(TEXTS.connectionsCount)}`];
  for (const c of cs) {
    const e = obj(c);
    const range = rangeOf(e);
    // Issued with nobody asked again: told, so that one the person does not know is noticed.
    const recent = e["issued_via"] === "recent_login" ? t`  ${words(TEXTS.issuedRecentLogin)}` : [];
    const state =
      e["state"] === "revoked"
        ? t`  ${words(TEXTS.revokedAt)} ${time(String(e["revoked_at"] ?? ""))}`
        : e["state"] === "disabled"
          ? t`  ${words(TEXTS.disabled)}`
          : [];
    // Its last use, and the moment it last called `activity` (06 §4.9), each only once there is one.
    const used =
      typeof e["last_used_at"] === "string"
        ? t`  ${words(TEXTS.lastUsed)} ${time(e["last_used_at"])}`
        : [];
    const last =
      typeof e["last_activity_at"] === "string"
        ? t`  ${words(TEXTS.lastActivity)} ${time(e["last_activity_at"])}`
        : [];
    out.push(
      t`${untrusted(String(e["name"] ?? ""))}  ${id(String(e["id"] ?? ""))}  ${scopesOf(e["scopes"])}  ${range}  ${words(TEXTS.issuedAt)} ${time(String(e["created_at"] ?? ""))}${recent}${used}${last}${state}`,
    );
  }
  const next = str(x["next_cursor"]);
  if (next !== undefined) out.push(t`next page: the same command with --cursor ${handle(next)}`);
  return out;
}

/** `saveslot connection revoke`: the connection, when it was revoked, and what that means. */
export function revokedLines(c: Connection): Line[] {
  return [
    t`${untrusted(String(c.name))} (${id(String(c.id))}) ${words(TEXTS.revokedAt)} ${time(String(c.revoked_at ?? ""))}: ${words(TEXTS.revokedNow)}`,
  ];
}

/** `saveslot connection rename`: the instance under its name now, and the name it had. */
export function renamedLines(c: Connection, was: string | undefined): Line[] {
  return was === undefined
    ? [t`${untrusted(String(c.name))} (${id(String(c.id))}) ${words(TEXTS.renamedAlready)}`]
    : [
        t`${untrusted(String(c.name))} (${id(String(c.id))}), ${words(TEXTS.renamedFrom)} ${untrusted(was)}: ${words(TEXTS.renamedNow)}`,
      ];
}

/**
 * `saveslot connection slots` (06 §4.4): the slots added, the slots taken away (each "none" when
 * none), and the range after the change. `added` undefined: the range becomes all slots; `fromAll`:
 * it was all slots, so slots created later are taken away too.
 */
export function rangeChangeLines(
  added: readonly string[] | undefined,
  taken: readonly string[],
  after: readonly string[] | undefined,
  fromAll: boolean,
): Line[] {
  const names = (xs: readonly string[]) =>
    xs.length === 0
      ? [words(TEXTS.slotsNone)]
      : join(
          xs.map((x) => [name(x)]),
          t`,`,
        );
  return [
    t`  ${words(TEXTS.slotsAdded)} ${added === undefined ? [words(TEXTS.allSlotsLater)] : names(added)}`,
    t`  ${words(TEXTS.slotsTaken)} ${names(taken)}${fromAll ? t` ${words(TEXTS.slotsAndLater)}` : []}`,
    t`  ${words(TEXTS.slotsAfter)} ${after === undefined ? [words(TEXTS.allSlotsLater)] : names(after)}`,
  ];
}

/** `saveslot slot remove`: the slot removed, by name and ID. */
export function slotRemovedLines(r: {
  name: unknown;
  slot_id: unknown;
  affected_artifacts?: readonly { id: unknown; title: unknown }[];
}): Line[] {
  const kept = r.affected_artifacts ?? [];
  return [
    t`${untrusted(String(r.name))} (${id(String(r.slot_id))}) ${words(TEXTS.slotRemovedNow)}`,
    // The Artifacts that reference it (06 §4 `slot remove`; 12-artifacts/04-lifecycle §3).
    ...(kept.length > 0 ? [t`${words(TEXTS.slotRemovedArtifactsKept)}`] : []),
    ...kept.map((a) => t`  ${id(String(a.id))} ${untrusted(String(a.title))}`),
  ];
}

/** A connection that is revoked or disabled already: nothing done. */
export const alreadyLines = (c: Connection): Line[] => [
  t`${untrusted(String(c.name))} (${id(String(c.id))}) ${words(c.state === "disabled" ? TEXTS.alreadyDisabled : TEXTS.alreadyRevoked)}`,
];

/**
 * The full message a user sends an agent in `host` to finish connecting (06 §3.4): the instruction
 * to verify and store the snippet, followed by the snippet itself, in `lang`.
 */
export function snippetPrompt(
  host: string,
  lang: "en" | "zh-CN",
  body: readonly Static[],
): string | undefined {
  const place = TEXTS.snippetPlace.get(host);
  if (place === undefined) return undefined;
  const lead = lang === "zh-CN" ? place.connectZh : place.connectEn;
  return `${lead}\n\n${body.join("\n")}`;
}

/**
 * `saveslot snippet` (06 §3.4): with a host, where it goes, the text, and the message to send the
 * agent; without, the text and the table of places.
 */
export function snippetLines(
  host: string | undefined,
  lang: "en" | "zh-CN",
  text: readonly Static[],
): Line[] {
  const body = text.map((l) => [words(l)]);
  if (host !== undefined) {
    const place = TEXTS.snippetPlace.get(host);
    if (place !== undefined) {
      const prompt = lang === "zh-CN" ? place.connectZh : place.connectEn;
      return [
        [words(place.before)],
        [],
        ...body,
        [],
        [words(TEXTS.snippetFinishLead(host, lang))],
        t`  ${words(prompt)}`,
      ];
    }
  }
  return [
    ...body,
    [],
    [words(TEXTS.snippetPlaces)],
    ...[...TEXTS.snippetPlace.values()].map((p) => [words(p.row)]),
    [],
    [words(TEXTS.snippetByHostHint(lang))],
  ];
}
