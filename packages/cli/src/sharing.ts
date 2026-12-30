// `saveslot artifact shares`, `unshare`, `unpublish` (docs/spec/06-cli.md §4; 12-artifacts/06-sharing,
// 07-public-links): the command line lists who can see an Artifact and takes that away. It gives it to
// nobody, since an agent can run a command too: `saveslot artifact share` opens the dialog (./run.ts).

import type {
  ArtifactInvitation,
  ArtifactShare,
  ArtifactSharesResult,
  Client,
} from "@fluxvita/saveslot-client";
import { sharesLines } from "./render/sharing.ts";
import { id, type Line, t, words } from "./render/text.ts";
import { TEXTS } from "./texts.ts";
import { UsageError } from "./usage.ts";

export interface SharingOutput {
  readonly json: unknown;
  readonly lines: Line[];
}

type Named = { readonly invitation: string } | { readonly share: string };

/** The invitation or the share `of` names, of those listed. */
export const listedAs = (
  r: ArtifactSharesResult,
  of: Named,
): ArtifactInvitation | ArtifactShare | undefined =>
  "invitation" in of
    ? r.invitations.find((x) => x.id === of.invitation)
    : r.shares.find((x) => x.share === of.share);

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

/** `saveslot artifact unshare --id <ar_…> <sh_…>`. */
export async function unshareCommand(
  artifact: string,
  args: readonly string[],
  client: () => Promise<Client>,
): Promise<SharingOutput> {
  const [share, ...extra] = args;
  if (share === undefined || !share.startsWith("sh_") || extra.length > 0)
    throw new UsageError(TEXTS.unshareArgs);
  const r = await (await client()).artifacts.unshare({ id: artifact, share });
  return {
    json: r,
    lines: [
      t`${words(TEXTS.shareRemoved)} ${id(share)}`,
      ...(r.still_public === true ? [[words(TEXTS.shareStillPublic)]] : []),
    ],
  };
}

/** `saveslot artifact unpublish <ar_…>`. */
export async function unpublishCommand(
  args: readonly string[],
  client: () => Promise<Client>,
): Promise<SharingOutput> {
  const [artifact, ...extra] = args;
  if (artifact === undefined || extra.length > 0) throw new UsageError(TEXTS.unpublishArgs);
  const r = await (await client()).artifacts.unpublish({ id: artifact });
  return { json: r, lines: [[words(TEXTS.shareUnpublished)]] };
}
