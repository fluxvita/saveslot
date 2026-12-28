// `saveslot approve` (docs/spec/06-cli.md §4.4; docs/spec/13-web-viewer/08-reverification.md
// «Approval on the command line»): what the web viewer asked for, confirmed or refused by the user
// here, where no script of a page reaches. On a terminal it is always shown and asked, `--yes` or
// not: a page may have told the user what to paste. Names were written elsewhere: untrusted.

import type {
  Client,
  Connection,
  ShareChanges,
  ShareGives,
  WaitingConfirmation,
} from "@fluxvita/saveslot-client";
import { revokeQuietly } from "./connect.ts";
import { type ExportIO, exportCommand } from "./export.ts";
import { connectionLine, rangeLine, scopesOf } from "./render/connections.ts";
import { policyShown } from "./render/policy.ts";
import {
  accountLines,
  changesLines,
  confirmedLines,
  givesLines,
  invitedLines,
} from "./render/sharing.ts";
import {
  id,
  join,
  type Line,
  name,
  num,
  shellLine,
  t,
  time,
  untrusted,
  words,
} from "./render/text.ts";
import { arr, obj } from "./render/values.ts";
import { listedAs } from "./sharing.ts";
import { type Static, TEXTS } from "./texts.ts";
import { Failed, NotDone, UsageError } from "./usage.ts";

export interface ApproveRequest {
  readonly args: readonly string[];
  readonly reject: boolean;
  readonly rejectAll: boolean;
  readonly yes: boolean;
  readonly out: string | undefined;
  readonly encrypt: boolean;
  readonly passphraseFile: string | undefined;
  readonly force: boolean;
}

export interface ApproveOutput {
  readonly json: unknown;
  readonly lines: Line[];
  readonly errLines?: Line[];
  readonly unwritten?: () => Promise<Line[]>;
  readonly exit?: number;
}

const KINDS: ReadonlyMap<string, Static> = new Map([
  ["connections.issue", TEXTS.approveIssue],
  ["connections.update", TEXTS.approveRange],
  ["policy.set", TEXTS.approvePolicy],
  ["export", TEXTS.approveExport],
  ["artifact.share_invite", TEXTS.approveShareInvite],
  ["artifact.share_confirm", TEXTS.approveShareConfirm],
]);
const kindOf = (w: { readonly kind: string }) => words(KINDS.get(w.kind) ?? TEXTS.approveUnknown);

/** Which front end asked for it; a server that does not say has the viewer's only. */
const fromOf = (w: WaitingConfirmation) =>
  words(w.from === "console" ? TEXTS.approveFromConsole : TEXTS.approveFrom);

/** Recorded slots, by the names they had. */
const slotsLine = (x: unknown): Line =>
  x === "all"
    ? [words(TEXTS.approveAllSlots)]
    : join(
        arr(x).map((s) => [name(String(obj(s)["name"]))]),
        t`, `,
      );

function policyChange(p: Record<string, unknown>): Line[] {
  const set = obj(p["set"]);
  const now = obj(p["policy"]);
  const out: Line[] = [];
  const classes = (xs: unknown[]) =>
    join(
      xs.map((x) => [name(String(x))]),
      t`, `,
    );
  if (set["auto_apply"] !== undefined) {
    const [to, from] = [arr(set["auto_apply"]), arr(now["auto_apply"])];
    const added = to.filter((x) => !from.includes(x));
    const removed = from.filter((x) => !to.includes(x));
    if (added.length > 0) out.push(t`  ${words(TEXTS.approveAutoAdded)} ${classes(added)}`);
    if (removed.length > 0) out.push(t`  ${words(TEXTS.approveAutoRemoved)} ${classes(removed)}`);
  }
  const undo = set["undo_revoke_others"];
  if (undo !== undefined && undo !== now["undo_revoke_others"]) {
    out.push(
      t`  ${words(undo === "user_confirms" ? TEXTS.approveUndoConfirms : TEXTS.approveUndoApplies)}`,
    );
  }
  const only = set["user_session_only"];
  if (only !== undefined && arr(only).length !== arr(now["user_session_only"]).length) {
    out.push(t`  ${words(arr(only).length > 0 ? TEXTS.approveInPerson : TEXTS.approveAnyone)}`);
  }
  return out.length > 0 ? out : [t`  ${words(TEXTS.approveNoChange)}`];
}

/** What a share recorded gives, and of which Artifact. */
function shareOf(p: Readonly<Record<string, unknown>>): Line[] {
  const a = obj(p["artifact"]);
  return [
    t`  ${words(TEXTS.approveArtifact)} ${untrusted(String(a["title"]))} (${id(String(a["id"]))})`,
    t`  ${words(TEXTS.approveSlot)} ${name(String(obj(p["slot"])["name"]))}`,
    ...givesLines(p as unknown as ShareGives),
  ];
}

/** Who a share waiting for confirmation is for: not recorded, so read now; none when it is gone. */
async function otherAccount(c: Client, w: WaitingConfirmation): Promise<Line[]> {
  const p = w.params;
  const r = await c.artifacts.shares({ id: String(obj(p["artifact"])["id"]) });
  const x = listedAs(
    r,
    typeof p["share"] === "string"
      ? { share: p["share"] }
      : { invitation: String(p["invitation"]) },
  );
  if (x?.account === undefined) throw new Failed(TEXTS.approveShareGone, 3);
  return accountLines(x);
}

/** What it would do, in full: what the user is asked about. */
function shown(w: WaitingConfirmation, account: readonly Line[] = []): Line[] {
  const p = w.params;
  const named = t`  ${words(TEXTS.approveName)} ${untrusted(String(p["name"]))}`;
  const head = t`${kindOf(w)} (${id(w.id)}), ${fromOf(w)} ${time(w.created_at)}`;
  switch (w.kind) {
    case "connections.issue":
      return [
        head,
        named,
        t`  ${words(TEXTS.approveScopes)} ${scopesOf(p["scopes"])}`,
        t`  ${words(TEXTS.approveSlots)} ${slotsLine(p["slots"])}`,
      ];
    case "connections.update": {
      const had = new Set(arr(p["from"]).map((s) => obj(s)["id"]));
      const added =
        p["slots"] === "all" ? "all" : arr(p["slots"]).filter((s) => !had.has(obj(s)["id"]));
      return [
        head,
        t`${named} (${id(String(p["id"]))})`,
        t`  ${words(TEXTS.approveSlots)} ${slotsLine(p["slots"])}`,
        ...(added === "all" ? [] : [t`  ${words(TEXTS.approveAdded)} ${slotsLine(added)}`]),
      ];
    }
    case "policy.set":
      return [
        head,
        t`  ${words(TEXTS.approveSlot)} ${name(String(obj(p["slot"])["name"]))}`,
        ...policyChange(p),
      ];
    case "export":
      return [
        head,
        ...(typeof p["after_seq"] === "number"
          ? [t`  ${words(TEXTS.approveAfterSeq)} ${num(p["after_seq"])}`]
          : []),
        ...(p["include_pending_deletion"] === true
          ? [t`  ${words(TEXTS.approveWithPending)}`]
          : []),
      ];
    case "artifact.share_invite":
      return [head, ...shareOf(p)];
    case "artifact.share_confirm":
      return [
        head,
        ...account,
        ...shareOf(p),
        ...(p["changes"] !== undefined ? changesLines(p["changes"] as ShareChanges) : []),
      ];
    default:
      return [head];
  }
}

export async function approve(
  a: ApproveRequest,
  client: () => Promise<Client>,
  io: ExportIO & { readonly show: (lines: Line[]) => string },
): Promise<ApproveOutput> {
  const [which, ...extra] = a.args;
  if (
    extra.length > 0 ||
    (a.rejectAll && (which !== undefined || a.reject)) ||
    (a.reject && which === undefined)
  )
    throw new UsageError(TEXTS.approveArgs);
  const forExport = a.out !== undefined || a.encrypt || a.passphraseFile !== undefined || a.force;
  if (forExport && (which === undefined || a.reject)) throw new UsageError(TEXTS.approveFileOnly);
  const c = await client();
  if (a.rejectAll) {
    const r = await c.confirmations.rejectAll();
    return { json: r, lines: [t`${words(TEXTS.approveRejectedAll)} ${num(r.rejected)}`] };
  }
  if (which !== undefined && a.reject) {
    const r = await c.confirmations.reject(which);
    return { json: r, lines: [t`${words(TEXTS.approveRejected)} ${kindOf(r)} (${id(r.id)})`] };
  }
  const { confirmations } = await c.confirmations.list();
  if (which === undefined) {
    return {
      json: { confirmations },
      lines:
        confirmations.length === 0
          ? [[words(TEXTS.approveNone)]]
          : [
              [words(TEXTS.approveWaiting)],
              ...confirmations.map(
                (w) =>
                  t`  ${id(w.id)}  ${kindOf(w)}${
                    typeof w.params["name"] === "string"
                      ? t`  ${words(TEXTS.approveName)} ${untrusted(w.params["name"])}`
                      : []
                  }  ${fromOf(w)} ${time(w.created_at)}`,
              ),
              [words(TEXTS.approveNext)],
            ],
    };
  }
  const w = confirmations.find((x) => x.id === which);
  if (w === undefined) {
    // Not this user's, or none: `not_found`; otherwise how it ended.
    const s = await c.confirmations.status(which);
    return {
      json: s,
      lines: [],
      errLines: [t`${words(TEXTS.approveNotWaiting)} ${name(s.status)}`],
      exit: 3,
    };
  }
  // Refused before it is asked: one it cannot show is not to be approved.
  if (!KINDS.has(w.kind)) throw new Failed(TEXTS.approveUnknown, 5);
  if (w.kind === "export" && a.out === undefined) throw new UsageError(TEXTS.approveNeedsFile);
  if (w.kind !== "export" && forExport) throw new UsageError(TEXTS.approveFileOnly);
  const account = w.kind === "artifact.share_confirm" ? await otherAccount(c, w) : [];
  if (io.stdinIsTTY === true && io.ask !== undefined) {
    const answer = await io.ask(
      io.show([...shown(w, account), t`${words(TEXTS.approveAsk)} [y/N] `]),
    );
    if (!/^(y|yes)$/i.test((answer ?? "").trim())) throw new NotDone(TEXTS.declined);
  } else if (!a.yes) {
    io.err(`${io.show(shown(w, account))}\n`);
    throw new NotDone(TEXTS.approveNoTerminal);
  }

  if (w.kind === "export") {
    const after = w.params["after_seq"];
    const lines = await exportCommand(
      {
        out: a.out,
        afterSeq: undefined,
        // Asked about above, with everything else it would do.
        includePendingDeletion: false,
        encrypt: a.encrypt,
        passphraseFile: a.passphraseFile,
        yes: true,
        force: a.force,
      },
      async () => ({
        export: () =>
          c.confirmations.approveExport(w.id, typeof after === "number" ? after : undefined),
      }),
      io,
    );
    return { json: { id: w.id, kind: w.kind, status: "executed" }, lines: [], errLines: lines };
  }
  const r = await c.confirmations.approve(w.id);
  if (w.kind === "policy.set") return { json: r, lines: policyShown(r as never) };
  if (w.kind === "artifact.share_confirm") return { json: r, lines: confirmedLines(r as never) };
  if (w.kind === "artifact.share_invite") {
    return {
      json: r,
      lines: invitedLines(r as never),
      errLines: [[words(TEXTS.shareLinkOnce)]],
    };
  }
  const connection = r as Connection & { readonly token?: string };
  if (w.kind === "connections.update")
    return { json: r, lines: [connectionLine(connection), rangeLine(connection)] };
  return {
    json: r,
    lines: [
      t`${words(TEXTS.issued)} ${connectionLine(connection)}`,
      rangeLine(connection),
      t`  ${shellLine([`SAVESLOT_TOKEN=${String(connection.token)}`])}`,
    ],
    errLines: [[words(TEXTS.tokenOnce)]],
    // The token's only copy is in the output: lost with it, the instance is no one's.
    unwritten: async () =>
      (await revokeQuietly(c, connection.id))
        ? [[words(TEXTS.outputLostRevoked)], t`  ${connectionLine(connection)}`]
        : [[words(TEXTS.selfcheckNotRevoked)], t`  ${connectionLine(connection)}`],
  };
}
