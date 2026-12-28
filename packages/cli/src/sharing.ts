// `saveslot artifact share`, `shares`, `share-confirm`, `unshare` (docs/spec/06-cli.md §4;
// 12-artifacts/06-sharing): what the other account would see is shown before anything is shared, and
// a confirmation carries back the `acceptance` that came with what was shown, never one read later.

import type {
  ArtifactInvitation,
  ArtifactShare,
  ArtifactSharesResult,
  Client,
} from "@fluxvita/saveslot-client";
import {
  accountLines,
  blockedText,
  changesLines,
  confirmedLines,
  givesLines,
  invitedLines,
  sharesLines,
} from "./render/sharing.ts";
import { id, type Line, t, words } from "./render/text.ts";
import { TEXTS } from "./texts.ts";
import { Failed, NotDone, UsageError } from "./usage.ts";

export interface SharingIO {
  /** Asks on the terminal; undefined where there is none to ask on. */
  readonly ask?: (lines: readonly Line[]) => Promise<string | undefined>;
}
export interface SharingOutput {
  readonly json: unknown;
  readonly lines: Line[];
  readonly errLines?: Line[];
}

type Named = { readonly invitation: string } | { readonly share: string };

/** `in_…` or `sh_…`: the prefix tells an invitation from a share. */
function namedBy(given: string): Named {
  if (given.startsWith("in_")) return { invitation: given };
  if (given.startsWith("sh_")) return { share: given };
  throw new UsageError(TEXTS.shareWhich);
}

/** The invitation or the share `of` names, of those listed. */
export const listedAs = (
  r: ArtifactSharesResult,
  of: Named,
): ArtifactInvitation | ArtifactShare | undefined =>
  "invitation" in of
    ? r.invitations.find((x) => x.id === of.invitation)
    : r.shares.find((x) => x.share === of.share);

const agreed = async (io: SharingIO, lines: readonly Line[]): Promise<void> => {
  const answer = await io.ask?.(lines);
  if (!/^(y|yes)$/i.test((answer ?? "").trim())) throw new NotDone(TEXTS.declined);
};

/** `saveslot artifact share <ar_…> [--yes]`. */
export async function shareCommand(
  args: readonly string[],
  o: { readonly yes: boolean },
  client: () => Promise<Client>,
  io: SharingIO,
): Promise<SharingOutput> {
  const [artifact, ...extra] = args;
  if (artifact === undefined || extra.length > 0) throw new UsageError(TEXTS.shareArgs);
  if (!o.yes && io.ask === undefined) throw new NotDone(TEXTS.shareNoTerminal);
  const c = await client();
  if (!o.yes) {
    const { gives, blocked } = await c.artifacts.shares({ id: artifact });
    // Never without having shown what it gives: it may be there to share again by the next request.
    if (gives === undefined) throw new Failed(blockedText(blocked), 5);
    await agreed(io, [...givesLines(gives), [words(TEXTS.shareAsk)]]);
  }
  const r = await c.artifacts.invite({ id: artifact });
  return { json: r, lines: invitedLines(r), errLines: [[words(TEXTS.shareLinkOnce)]] };
}

/** `saveslot artifact shares <ar_…>`. */
export async function sharesCommand(
  args: readonly string[],
  client: () => Promise<Client>,
): Promise<SharingOutput> {
  const [artifact, ...extra] = args;
  if (artifact === undefined || extra.length > 0) throw new UsageError(TEXTS.sharesArgs);
  const r = await (await client()).artifacts.shares({ id: artifact });
  return { json: r, lines: sharesLines(r) };
}

/** `saveslot artifact share-confirm --id <ar_…> <in_… or sh_…> [--acceptance <value>] [--yes]`. */
export async function shareConfirmCommand(
  artifact: string,
  args: readonly string[],
  o: { readonly yes: boolean; readonly acceptance: string | undefined },
  client: () => Promise<Client>,
  io: SharingIO,
): Promise<SharingOutput> {
  const [which, ...extra] = args;
  if (which === undefined || extra.length > 0) throw new UsageError(TEXTS.shareConfirmArgs);
  const of = namedBy(which);
  if (io.ask === undefined) {
    if (o.acceptance === undefined) throw new UsageError(TEXTS.shareNeedsAcceptance);
    if (!o.yes) throw new NotDone(TEXTS.shareConfirmNoTerminal);
  }
  const c = await client();
  let acceptance = o.acceptance;
  // With both given, the caller has read what it covers; the service refuses any other.
  if (!o.yes || acceptance === undefined) {
    const r = await c.artifacts.shares({ id: artifact });
    const x = listedAs(r, of);
    if (x === undefined) throw new Failed(TEXTS.shareNotThere, 3);
    if (!("account" in x) || x.acceptance === undefined || r.gives === undefined) {
      const why = r.blocked ?? ("blocked" in x ? x.blocked : undefined);
      if (why !== undefined) throw new Failed(blockedText(why), 5);
      throw new Failed("share" in of ? TEXTS.shareNotPaused : TEXTS.shareNotAccepted, 5);
    }
    const shown = [
      ...accountLines(x),
      ...givesLines(r.gives),
      ...("changes" in x && x.changes !== undefined ? changesLines(x.changes) : []),
    ];
    if (!o.yes) await agreed(io, [...shown, [words(TEXTS.shareConfirmAsk)]]);
    acceptance ??= x.acceptance;
  }
  const done = await c.artifacts.confirmShare({ id: artifact, ...of, acceptance });
  return { json: done, lines: confirmedLines(done) };
}

/** `saveslot artifact unshare --id <ar_…> <in_… or sh_…>`. */
export async function unshareCommand(
  artifact: string,
  args: readonly string[],
  client: () => Promise<Client>,
): Promise<SharingOutput> {
  const [which, ...extra] = args;
  if (which === undefined || extra.length > 0) throw new UsageError(TEXTS.unshareArgs);
  const of = namedBy(which);
  const r = await (await client()).artifacts.unshare({ id: artifact, ...of });
  return { json: r, lines: [t`${words(TEXTS.shareWithdrawn)} ${id(which)}`] };
}
