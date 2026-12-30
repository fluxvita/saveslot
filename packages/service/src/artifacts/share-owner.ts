// Shares as their owner makes, sees and ends them, in the owner's tenant (12-artifacts/06-sharing
// «1. Adding a person, and opening the link», «2. What cannot be shared», «5. Listing and removing»). Who the
// other account is, the invitations and the index rows are the control database's, and are not
// known here.

import { createHash } from "node:crypto";
import type { ShareChanges } from "@fluxvita/saveslot-contract";
import { restorePoint, visibleSlots } from "@fluxvita/saveslot-kernel";
import { APP_SCHEMA, withAppStorage } from "../app-storage.ts";
import { ContractError } from "../contract-error.ts";
import {
  liveSlot,
  narrowed,
  restoresOf,
  type Seen,
  seen,
  settingOf,
  specOf,
  type TenantCall,
} from "./reads.ts";
import {
  parseShareContent,
  type Shared,
  shareChanges,
  shareContentText,
  sharedNow,
} from "./share-content.ts";
import { BUSY_RETRY_AFTER, noShare } from "./share-evaluate.ts";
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
  reason:
    | "share_unavailable"
    | "share_linked_table"
    | "too_many_shares"
    | "share_withdrawn"
    | "already_has_access",
  message: string,
  more: Record<string, unknown> = {},
) => new ContractError("invalid_argument", message, { reason, ...more });
export const changed = () =>
  new ContractError("confirmation_mismatch", "what is shared has changed since it was shown", {
    reason: "changed",
  });

/** What sharing the Artifact gives now; undefined when it cannot be told. */
async function now(c: TenantCall, found: Seen): Promise<Shared | undefined> {
  if (found.slot === undefined) return undefined;
  const { spec } = specOf(found.artifact.spec);
  const ctx = { ...c.ctx, visibility: narrowed(c.ctx, found.slot.slot) };
  return sharedNow(c.tenant.store, ctx, spec);
}

/** The same, refused when the Artifact cannot be shared now (§2). */
export async function shareable(c: TenantCall, found: Seen): Promise<Shared> {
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
  c: TenantCall,
  id: unknown,
  o: { readonly room?: true } = {},
): Promise<Shared> {
  const s = settingOf(c.tenant);
  const found = await seen(c, s, id);
  const shared = await shareable(c, found);
  if (o.room === true) {
    // The restores as the tenant's own log has them: this is asked with only its storage at hand too.
    const { restores, all } = await c.tenant.store.read(async (tx) => ({
      restores: (await restorePoint(tx)).restoreCount,
      all: await withAppStorage(tx, s.role, (a) => sharesOf(a, found.artifact.id)),
    }));
    if (all.filter((x) => inForce(x, restores)).length >= SHARES_MAX)
      throw refused("too_many_shares", `an Artifact has at most ${SHARES_MAX} shares`);
  }
  return shared;
}

/** What a share ID is now (§1): in force, ended (void after a restore counts), or not there. */
export async function shareNow(
  c: TenantCall,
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
 * The share `was`, of the ID a new one is to be written with, as the answer to writing it again;
 * refused when it has ended, or is of another Artifact or viewer.
 */
function writtenAlready(
  was: StoredShare,
  o: { readonly artifact: string; readonly viewer: string },
  restores: number,
): StoredShare {
  if (was.artifact !== o.artifact || was.viewer !== o.viewer) throw noShare();
  if (!inForce(was, restores)) throw refused("share_withdrawn", "this share was withdrawn");
  return was;
}

/**
 * Writes what the owner confirmed (§1 step 2, §3): a new share, or one confirmed again. The hash is
 * computed before the write transaction, which writes only while the revision and the schema
 * version are the ones it was computed from; otherwise it is computed again. A new share's ID is
 * looked up first: one written already is answered as it is, whatever the Artifact has become.
 */
async function confirmed(
  c: TenantCall,
  artifact: string,
  accepts: (s: Shared) => boolean,
  target: {
    readonly share: string;
    readonly viewer?: string;
    readonly indexed?: (share: string) => Promise<boolean>;
  },
): Promise<StoredShare> {
  const s = settingOf(c.tenant);
  const restores = await restoresOf(c);
  const { viewer } = target;
  if (viewer !== undefined) {
    const was = await c.tenant.store.read((tx) =>
      withAppStorage(tx, s.role, (a) => readShare(a, target.share)),
    );
    if (was !== undefined) return writtenAlready(was, { artifact, viewer }, restores);
  }
  /** Shares of the viewer seen in force and found to have no index row: they give no access. */
  const orphans = new Set<string>();
  for (;;) {
    const found = await seen(c, s, artifact);
    const shared = await shareable(c, found);
    if (!accepts(shared)) throw changed();
    let other: string | undefined;
    const done = await c.tenant.store.write(async (tx) => {
      const slot = await liveSlot(tx, found.artifact.slot);
      return withAppStorage(tx, s.role, async (a) => {
        await a.query(`SELECT 1 FROM ${APP_SCHEMA}.artifacts WHERE id = $1 FOR UPDATE`, [artifact]);
        const as = await readArtifact(a, artifact);
        if (as?.rev !== found.artifact.rev || slot?.sv !== shared.sv) return undefined;
        const was = await readShare(a, target.share);
        const what = {
          confirmedBy: c.ctx.actor,
          confirmedAt: c.ctx.now,
          hash: shared.hash,
          content: shareContentText(shared.content),
        };
        if (viewer === undefined) {
          if (was !== undefined && !inForce(was, restores))
            throw refused("share_withdrawn", "this share was withdrawn");
          if (was === undefined || was.artifact !== artifact) throw noShare();
          await reconfirmShare(a, was.id, what);
        } else {
          if (was !== undefined) return writtenAlready(was, { artifact, viewer }, restores);
          // At most one for each viewer. One made void by a restore, or without its index row,
          // gives no access: it ends here.
          const before = (await sharesOf(a, artifact)).find((x) => x.viewer === viewer);
          if (before !== undefined) {
            if (before.restores === restores && !orphans.has(before.id)) {
              other = before.id;
              return undefined;
            }
            await endShare(a, before.id, c.ctx.now);
          }
          await insertShare(a, { id: target.share, artifact, viewer, restores, ...what });
        }
        return readShare(a, target.share);
      });
    });
    if (done !== undefined) return done;
    // Its index row is read once the share was seen, outside the tenant's transaction: the row is
    // always written first, so none found now is none. One that cannot be read is not none: nothing
    // is written.
    if (other !== undefined) {
      const there = await target.indexed?.(other).catch((e: unknown) => {
        if (e instanceof ContractError) throw e;
        throw new ContractError("unavailable", "the share's index was not read; try again", {
          reason: "busy",
          retry_after: BUSY_RETRY_AFTER,
        });
      });
      if (there !== false)
        throw refused("already_has_access", "this account has a share of it already");
      orphans.add(other);
    }
  }
}

/**
 * Writes the share `share` for `viewer`, when what is shared still has the hash confirmed.
 * `indexed`: whether a share has its index row in the control database, asked of another share the
 * viewer has of the Artifact, by its ID. What it throws is answered `unavailable`: it logs why.
 */
export const writeShare = (
  c: TenantCall,
  o: {
    readonly artifact: string;
    readonly share: string;
    readonly viewer: string;
    readonly hash: string;
    readonly indexed: (share: string) => Promise<boolean>;
  },
): Promise<StoredShare> =>
  confirmed(c, o.artifact, (s) => s.hash === o.hash, {
    share: o.share,
    viewer: o.viewer,
    indexed: o.indexed,
  });

/** What the owner gives back to resume the share as it was shown: of this share and this hash. */
const acceptanceOf = (share: string, hash: string): string =>
  createHash("sha256")
    .update(JSON.stringify(["share", share, hash]), "utf8")
    .digest("base64url");

/**
 * What the owner gives back to add someone, or to publish, as they were shown it: of this Artifact
 * and this hash.
 */
export const acceptanceOfArtifact = (artifact: string, hash: string): string =>
  createHash("sha256")
    .update(JSON.stringify(["artifact", artifact, hash]), "utf8")
    .digest("base64url");

/** Resumes a paused share: confirmed again as it is now, when `acceptance` is of that. */
export const resumeShare = (
  c: TenantCall,
  o: { readonly artifact: string; readonly share: string; readonly acceptance: string },
): Promise<StoredShare> =>
  confirmed(c, o.artifact, (s) => acceptanceOf(o.share, s.hash) === o.acceptance, {
    share: o.share,
  });

/**
 * Ends the share `id`: from the commit on it gives nothing. One that has ended already is answered
 * the same; one not there is `absent`, and nothing is done.
 */
export async function withdrawShare(c: TenantCall, id: string): Promise<"ended" | "absent"> {
  const s = settingOf(c.tenant);
  return c.tenant.store.write((tx) =>
    withAppStorage(tx, s.role, async (a) => {
      if ((await readShare(a, id)) === undefined) return "absent";
      await endShare(a, id, c.ctx.now);
      return "ended";
    }),
  );
}

/** A share of the owner's list (§5), without who it is given to. */
export interface OwnShare {
  readonly share: StoredShare;
  readonly state: "active" | "paused" | "source_removed";
  readonly changes?: ShareChanges;
  readonly acceptance?: string;
  readonly blocked?: "share_unavailable" | "share_linked_table";
}

/** What sharing an Artifact would give now, or why it cannot be shared. */
export type Offer =
  | { readonly shared: Shared; readonly blocked?: undefined }
  | { readonly shared?: Shared; readonly blocked: "share_unavailable" | "share_linked_table" };

/**
 * The Artifact `id`'s, worked out once for all of an answer, of one revision and one schema
 * version: each query is bound on its own, so one that changed meanwhile is worked out again, once.
 * Refused when it is not there.
 */
export async function offerNow(c: TenantCall, id: unknown): Promise<Offer> {
  const s = settingOf(c.tenant);
  let found = await seen(c, s, id);
  for (let tries = 0; tries < 2; tries++) {
    const shared = await now(c, found);
    const after = await seen(c, s, id);
    if (after.artifact.rev === found.artifact.rev && after.slot?.sv === found.slot?.sv) {
      if (shared === undefined) return { blocked: "share_unavailable" };
      return shared.linked.length > 0 ? { shared, blocked: "share_linked_table" } : { shared };
    }
    found = after;
  }
  throw new ContractError("unavailable", "the tenant is busy; try again", {
    reason: "busy",
    retry_after: BUSY_RETRY_AFTER,
  });
}

/**
 * The Artifact's shares in force, in the order they were confirmed, each with how it stands beside
 * `offer`: what is shown of it and what a paused one's `acceptance` covers are the same.
 */
export async function ownShares(c: TenantCall, id: unknown, offer?: Offer): Promise<OwnShare[]> {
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
  const { shared, blocked } = offer ?? (await offerNow(c, id));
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
      ...(blocked !== undefined
        ? { blocked }
        : { acceptance: acceptanceOf(share.id, shared.hash) }),
    };
  });
}
