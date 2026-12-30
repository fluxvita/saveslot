// Shares as their owner makes, sees and ends them, in the owner's tenant (12-artifacts/06-sharing
// «1. Adding a person, and opening the link», «2. What cannot be shared», «5. Listing and removing»). Who the
// other account is, the invitations and the index rows are the control database's, and are not
// known here.

import { createHash } from "node:crypto";
import type { ShareChanges } from "@fluxvita/saveslot-contract";
import { visibleSlots } from "@fluxvita/saveslot-kernel";
import { type AppTx, withAppStorage } from "../app-storage.ts";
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
import {
  endShare,
  inForce,
  insertShare,
  lockArtifact,
  readShare,
  reconfirmShare,
  type StoredShare,
  sharesOf,
} from "./share-storage.ts";
import { readArtifact } from "./storage.ts";

export const noShare = () => new ContractError("not_found", "no such share", { reason: "share" });

/** How many seconds later to try again: the schema kept changing, or the index was not read. */
export const BUSY_RETRY_AFTER = 1;

const refused = (
  reason: "share_unavailable" | "share_linked_table",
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

/** The Artifact `id` as it would be shared now, refused when it cannot be (§2). */
export async function shareableNow(c: TenantCall, id: unknown): Promise<Shared> {
  return shareable(c, await seen(c, settingOf(c.tenant), id));
}

/** The refusals that say the Artifact is not there, or cannot be shared as it is now (§2). */
const notShareable = (e: unknown): e is ContractError =>
  e instanceof ContractError &&
  ((e.code === "not_found" && e.detail["reason"] === "artifact") ||
    (e.code === "invalid_argument" &&
      (e.detail["reason"] === "share_unavailable" || e.detail["reason"] === "share_linked_table")));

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

/** What a confirmation writes on a share. */
const confirmation = (c: TenantCall, shared: Shared) => ({
  confirmedBy: c.ctx.actor,
  confirmedAt: c.ctx.now,
  hash: shared.hash,
  content: shareContentText(shared.content),
});

/**
 * Runs `write` with the Artifact's row locked, where the revision and the schema version are the
 * ones `shared` was computed from; undefined when they are not, and it is to be computed again.
 */
function whileSo<T>(
  c: TenantCall,
  found: Seen,
  shared: Shared,
  write: (a: AppTx) => Promise<T>,
): Promise<T | undefined> {
  const { artifact } = found;
  return c.tenant.store.write(async (tx) => {
    const slot = await liveSlot(tx, artifact.slot);
    return withAppStorage(tx, settingOf(c.tenant).role, async (a) => {
      await lockArtifact(a, artifact.id);
      const as = await readArtifact(a, artifact.id);
      return as?.rev === artifact.rev && slot?.sv === shared.sv ? write(a) : undefined;
    });
  });
}

/**
 * Step 2 of adding (§1 "Adding"): writes the share `share` for `viewer` when what is shared still
 * is what `acceptance` was given for, in place of the viewer's others, which end with it. What it
 * answers:
 *
 * - `written`;
 * - `gone`: `current` says the index row of this share ID is not there any more. Nothing is written
 *   and nothing ended: another adding of the address may have written its share since;
 * - a refusal: nothing written, the viewer's others ended. The caller deletes the row.
 */
export async function writeShare(
  c: TenantCall,
  o: {
    readonly artifact: string;
    readonly share: string;
    readonly viewer: string;
    readonly acceptance: string;
    /** Whether the index row of `share` is there: asked with the Artifact's row locked. */
    readonly current: () => Promise<boolean>;
  },
): Promise<"written" | "gone" | ContractError> {
  const s = settingOf(c.tenant);
  const restores = await restoresOf(c);
  const endOthers = async (a: AppTx) => {
    for (const x of await sharesOf(a, o.artifact))
      if (x.viewer === o.viewer) await endShare(a, x.id, c.ctx.now);
  };
  const refuse = (why: ContractError) =>
    c.tenant.store.write((tx) =>
      withAppStorage(tx, s.role, async (a) => {
        await lockArtifact(a, o.artifact);
        if (!(await o.current())) return "gone" as const;
        await endOthers(a);
        return why;
      }),
    );
  for (;;) {
    let found: Seen;
    let shared: Shared;
    try {
      found = await seen(c, s, o.artifact);
      shared = await shareable(c, found);
    } catch (e) {
      if (notShareable(e)) return refuse(e);
      throw e;
    }
    if (acceptanceOfArtifact(o.artifact, shared.hash) !== o.acceptance) return refuse(changed());
    const done = await whileSo(c, found, shared, async (a) => {
      if (!(await o.current())) return "gone" as const;
      await endOthers(a);
      await insertShare(a, {
        id: o.share,
        artifact: o.artifact,
        viewer: o.viewer,
        restores,
        ...confirmation(c, shared),
      });
      return "written" as const;
    });
    if (done !== undefined) return done;
  }
}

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

/**
 * Resumes a paused share (§3): confirmed again as it is now, when `acceptance` is of that. The hash
 * is computed before the write transaction, which writes only while it is still that.
 */
export async function resumeShare(
  c: TenantCall,
  o: { readonly artifact: string; readonly share: string; readonly acceptance: string },
): Promise<void> {
  const s = settingOf(c.tenant);
  const restores = await restoresOf(c);
  for (;;) {
    const found = await seen(c, s, o.artifact);
    const shared = await shareable(c, found);
    if (acceptanceOf(o.share, shared.hash) !== o.acceptance) throw changed();
    const done = await whileSo(c, found, shared, async (a) => {
      const was = await readShare(a, o.share);
      if (was?.artifact !== o.artifact || !inForce(was, restores)) throw noShare();
      await reconfirmShare(a, was.id, confirmation(c, shared));
      return true;
    });
    if (done !== undefined) return;
  }
}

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
