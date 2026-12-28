// Shares as their owner makes, sees and ends them, in the owner's tenant (12-artifacts/06-sharing
// §1, §2, §5). Who the other account is, the invitations and the index rows are the control
// database's, and are not known here.

import { createHash } from "node:crypto";
import type { ShareChanges } from "@fluxvita/saveslot-contract";
import { visibleSlots } from "@fluxvita/saveslot-kernel";
import { APP_SCHEMA, withAppStorage } from "../app-storage.ts";
import { ContractError } from "../contract-error.ts";
import {
  type ArtifactCall,
  liveSlot,
  narrowed,
  restoresOf,
  type Seen,
  seen,
  settingOf,
  specOf,
} from "./reads.ts";
import {
  parseShareContent,
  type Shared,
  shareChanges,
  shareContentText,
  sharedNow,
} from "./share-content.ts";
import { noShare } from "./share-evaluate.ts";
import {
  endShare,
  inForce,
  insertShare,
  readShare,
  reconfirmShare,
  SHARES_MAX,
  type StoredShare,
  sharesOf,
} from "./share-storage.ts";
import { readArtifact } from "./storage.ts";

const refused = (
  reason: "share_unavailable" | "share_linked_table" | "too_many_shares" | "share_withdrawn",
  message: string,
  more: Record<string, unknown> = {},
) => new ContractError("invalid_argument", message, { reason, ...more });
const changed = () =>
  new ContractError("confirmation_mismatch", "what is shared has changed since it was shown", {
    reason: "changed",
  });

/** What sharing the Artifact gives now; undefined when it cannot be told. */
async function now(c: ArtifactCall, found: Seen): Promise<Shared | undefined> {
  if (found.slot === undefined) return undefined;
  const { spec } = specOf(found.artifact.spec);
  const ctx = { ...c.ctx, visibility: narrowed(c.ctx, found.slot.slot) };
  return sharedNow(c.tenant.store, ctx, spec);
}

/** The same, refused when the Artifact cannot be shared now (§2). */
async function shareable(c: ArtifactCall, found: Seen): Promise<Shared> {
  const shared = await now(c, found);
  if (shared === undefined)
    throw refused("share_unavailable", "its slot is gone, or a query does not bind");
  if (shared.linked.length > 0)
    throw refused("share_linked_table", "it reads linked tables", { tables: shared.linked });
  return shared;
}

/**
 * The Artifact `id` as it would be shared now: what an invitation is refused for, and the hash its
 * acceptance includes (§1). `room`: refused too when it has as many shares as it may have.
 */
export async function shareableNow(
  c: ArtifactCall,
  id: unknown,
  o: { readonly room?: true } = {},
): Promise<Shared> {
  const s = settingOf(c.tenant);
  const found = await seen(c, s, id);
  const shared = await shareable(c, found);
  if (o.room === true) {
    const restores = await restoresOf(c);
    const all = await c.tenant.store.read((tx) =>
      withAppStorage(tx, s.role, (a) => sharesOf(a, found.artifact.id)),
    );
    if (all.filter((x) => inForce(x, restores)).length >= SHARES_MAX)
      throw refused("too_many_shares", `an Artifact has at most ${SHARES_MAX} shares`);
  }
  return shared;
}

/** What a share ID is now (§1): in force, ended (void after a restore counts), or not there. */
export async function shareNow(
  c: ArtifactCall,
  id: string,
): Promise<{ readonly state: "active" | "withdrawn"; readonly share: StoredShare } | undefined> {
  const s = settingOf(c.tenant);
  const restores = await restoresOf(c);
  const share = await c.tenant.store.read((tx) =>
    withAppStorage(tx, s.role, (a) => readShare(a, id)),
  );
  return share === undefined
    ? undefined
    : { state: inForce(share, restores) ? "active" : "withdrawn", share };
}

/**
 * Writes what the owner confirmed (§1 step 2, §3): a new share, or one confirmed again. The hash is
 * computed before the write transaction, which writes only while the revision and the schema
 * version are the ones it was computed from; otherwise it is computed again.
 */
async function confirmed(
  c: ArtifactCall,
  artifact: string,
  accepts: (s: Shared) => boolean,
  target: { readonly share: string; readonly viewer?: string },
): Promise<StoredShare> {
  const s = settingOf(c.tenant);
  const restores = await restoresOf(c);
  for (;;) {
    const found = await seen(c, s, artifact);
    const shared = await shareable(c, found);
    if (!accepts(shared)) throw changed();
    const done = await c.tenant.store.write(async (tx) => {
      const slot = await liveSlot(tx, found.artifact.slot);
      return withAppStorage(tx, s.role, async (a) => {
        await a.query(`SELECT 1 FROM ${APP_SCHEMA}.artifacts WHERE id = $1 FOR UPDATE`, [artifact]);
        const as = await readArtifact(a, artifact);
        if (as?.rev !== found.artifact.rev || slot?.sv !== shared.sv) return undefined;
        const was = await readShare(a, target.share);
        if (was !== undefined && !inForce(was, restores))
          throw refused("share_withdrawn", "this share was withdrawn");
        const what = {
          confirmedBy: c.ctx.actor,
          confirmedAt: c.ctx.now,
          hash: shared.hash,
          content: shareContentText(shared.content),
        };
        if (target.viewer === undefined) {
          if (was === undefined || was.artifact !== artifact) throw noShare();
          await reconfirmShare(a, was.id, what);
        } else if (was === undefined)
          await insertShare(a, {
            id: target.share,
            artifact,
            viewer: target.viewer,
            restores,
            ...what,
          });
        // Written already: as it is now, not a second one.
        return readShare(a, target.share);
      });
    });
    if (done !== undefined) return done;
  }
}

/** Writes the share `id` for `viewer`, when what is shared still has the hash confirmed. */
export const writeShare = (
  c: ArtifactCall,
  o: {
    readonly artifact: string;
    readonly share: string;
    readonly viewer: string;
    readonly hash: string;
  },
): Promise<StoredShare> =>
  confirmed(c, o.artifact, (s) => s.hash === o.hash, { share: o.share, viewer: o.viewer });

/** What the owner gives back to resume the share as it was shown: of this share and this hash. */
const acceptanceOf = (share: string, hash: string): string =>
  createHash("sha256")
    .update(JSON.stringify(["share", share, hash]), "utf8")
    .digest("base64url");

/** Resumes a paused share: confirmed again as it is now, when `acceptance` is of that. */
export const resumeShare = (
  c: ArtifactCall,
  o: { readonly artifact: string; readonly share: string; readonly acceptance: string },
): Promise<StoredShare> =>
  confirmed(c, o.artifact, (s) => acceptanceOf(o.share, s.hash) === o.acceptance, {
    share: o.share,
  });

/** Ends the share `id`: from the commit on it gives nothing. Again, or not there: nothing done. */
export async function withdrawShare(c: ArtifactCall, id: string): Promise<void> {
  const s = settingOf(c.tenant);
  await c.tenant.store.write((tx) => withAppStorage(tx, s.role, (a) => endShare(a, id, c.ctx.now)));
}

/** A share of the owner's list (§5), without who it is given to. */
export interface OwnShare {
  readonly share: StoredShare;
  readonly state: "active" | "paused" | "source_removed";
  readonly changes?: ShareChanges;
  readonly acceptance?: string;
  readonly blocked?: "share_unavailable" | "share_linked_table";
}

/** The Artifact's shares in force, in the order they were confirmed, each with how it stands. */
export async function ownShares(c: ArtifactCall, id: unknown): Promise<OwnShare[]> {
  const s = settingOf(c.tenant);
  const found = await seen(c, s, id);
  const restores = await restoresOf(c);
  const shares = (
    await c.tenant.store.read((tx) =>
      withAppStorage(tx, s.role, (a) => sharesOf(a, found.artifact.id)),
    )
  ).filter((x) => inForce(x, restores));
  if (shares.length === 0) return [];
  const slot = found.slot;
  if (slot === undefined) return shares.map((share) => ({ share, state: "source_removed" }));
  const shared = await now(c, found);
  const tables = await c.tenant.store.read(
    async (tx) => (await visibleSlots(tx, narrowed(c.ctx, slot.slot)))[0]?.compiled.tables ?? [],
  );
  const nameOf = (table: string) => tables.find((t) => t.id === table)?.name;
  return shares.map((share): OwnShare => {
    if (shared === undefined) return { share, state: "paused", blocked: "share_unavailable" };
    if (shared.hash === share.hash) return { share, state: "active" };
    const before = parseShareContent(share.content);
    return {
      share,
      state: "paused",
      ...(before !== undefined ? { changes: shareChanges(before, shared.content, nameOf) } : {}),
      ...(shared.linked.length > 0
        ? { blocked: "share_linked_table" as const }
        : { acceptance: acceptanceOf(share.id, shared.hash) }),
    };
  });
}
