// The public share of an Artifact as its owner makes, sees and ends it, in the owner's tenant
// (12-artifacts/07-public-links «1. One link, two ways to open it»). The link and which share is
// public are the control database's (../artifact-links.ts), put together with this in ./publishing.ts.

import { createHash } from "node:crypto";
import { sharedWords } from "@fluxvita/saveslot-artifact";
import type { PublicLink } from "@fluxvita/saveslot-contract";
import { visibleSlots } from "@fluxvita/saveslot-kernel";
import { APP_SCHEMA, type AppTx, withAppStorage } from "../app-storage.ts";
import { ContractError } from "../contract-error.ts";
import {
  liveSlot,
  narrowed,
  restoresOf,
  seen,
  settingOf,
  specOf,
  type TenantCall,
} from "./reads.ts";
import { parseShareContent, shareChanges, shareContentText } from "./share-content.ts";
import { acceptanceOfArtifact, changed, type Offer, shareable } from "./share-owner.ts";
import {
  endShare,
  insertShare,
  PUBLIC_VIEWER,
  publicInForce,
  publicSharesOf,
  putWords,
  readShare,
  reconfirmShare,
  type StoredShare,
  wordsOf,
} from "./share-storage.ts";
import { readArtifact, revisionsPage } from "./storage.ts";
import { REVISIONS_KEPT } from "./writes.ts";

/** The hash of the words an Artifact shows, from its Spec as stored. */
const wordsHash = (spec: string): string =>
  createHash("sha256")
    .update(JSON.stringify(sharedWords(specOf(spec).spec)), "utf8")
    .digest("hex");

const already = () =>
  new ContractError("invalid_argument", "it is public already", { reason: "already_public" });

/**
 * Writes the public share: the one the link's row names (`named`), confirmed again when it is
 * paused; else a new one, `share`. Any other public share in force ends in the same transaction: no
 * row names it, so it was left by a publishing that stopped half way. The hash is computed before
 * the transaction, which writes only while the revision and the schema version are those it is of.
 */
export async function writePublicShare(
  c: TenantCall,
  o: {
    readonly artifact: string;
    readonly acceptance: string;
    readonly share: string;
    readonly named?: string;
    /** Whether the link's row is still as it was read: asked with the Artifact's row locked. */
    readonly current: () => Promise<boolean>;
  },
): Promise<StoredShare> {
  const s = settingOf(c.tenant);
  const restores = await restoresOf(c);
  for (;;) {
    const found = await seen(c, s, o.artifact);
    const shared = await shareable(c, found);
    if (acceptanceOfArtifact(o.artifact, shared.hash) !== o.acceptance) throw changed();
    const done = await c.tenant.store.write(async (tx) => {
      const slot = await liveSlot(tx, found.artifact.slot);
      return withAppStorage(tx, s.role, async (a) => {
        await a.query(`SELECT 1 FROM ${APP_SCHEMA}.artifacts WHERE id = $1 FOR UPDATE`, [
          o.artifact,
        ]);
        const as = await readArtifact(a, o.artifact);
        if (as?.rev !== found.artifact.rev || slot?.sv !== shared.sv) return undefined;
        // Another publishing that finished since is not to be ended by this one.
        if (!(await o.current())) throw changed();
        const what = {
          confirmedBy: c.ctx.actor,
          confirmedAt: c.ctx.now,
          hash: shared.hash,
          content: shareContentText(shared.content),
        };
        let resumed: string | undefined;
        for (const was of await publicSharesOf(a, o.artifact)) {
          if (was.id === o.named && publicInForce(was, restores)) {
            if (was.hash === shared.hash) throw already();
            await reconfirmShare(a, was.id, what);
            await putWords(a, was.id, wordsHash(as.spec));
            resumed = was.id;
          } else await endShare(a, was.id, c.ctx.now);
        }
        if (resumed === undefined)
          await insertShare(
            a,
            { id: o.share, artifact: o.artifact, viewer: PUBLIC_VIEWER, restores, ...what },
            "public",
            { words: wordsHash(as.spec) },
          );
        return readShare(a, resumed ?? o.share);
      });
    });
    if (done !== undefined) return done;
  }
}

/** Whether the public share `id` is in force now. */
export async function publicStands(c: TenantCall, id: string): Promise<boolean> {
  const s = settingOf(c.tenant);
  const restores = await restoresOf(c);
  const share = await c.tenant.store.read((tx) =>
    withAppStorage(tx, s.role, (a) => readShare(a, id)),
  );
  return share !== undefined && publicInForce(share, restores);
}

/** Ends the Artifact's public shares: all, or `only` the one of this ID. */
export async function endPublicShares(
  c: TenantCall,
  artifact: string,
  only?: string,
): Promise<void> {
  const s = settingOf(c.tenant);
  await c.tenant.store.write((tx) =>
    withAppStorage(tx, s.role, async (a) => {
      // The lock a publishing writes under: one before this is seen, one after it is conditioned
      // on the publication count.
      await a.query(`SELECT 1 FROM ${APP_SCHEMA}.artifacts WHERE id = $1 FOR UPDATE`, [artifact]);
      for (const x of await publicSharesOf(a, artifact))
        if (only === undefined || x.id === only) await endShare(a, x.id, c.ctx.now);
    }),
  );
}

/**
 * Since when the words shown are other than at the last confirmation: the instant of the revision
 * they came with, or of the oldest kept when that one is gone.
 */
async function wordsChangedAt(
  a: AppTx,
  artifact: string,
  share: string,
  spec: string,
): Promise<string | undefined> {
  const now = wordsHash(spec);
  if ((await wordsOf(a, share)) === now) return undefined;
  let at: string | undefined;
  for (const r of await revisionsPage(a, artifact, { limit: REVISIONS_KEPT })) {
    if (wordsHash(r.spec) !== now) break;
    at = r.at;
  }
  return at;
}

/** The public share `id` beside what sharing would give now; undefined when it is not in force. */
export async function publicState(
  c: TenantCall,
  artifact: string,
  id: string,
  offer: Offer,
): Promise<PublicLink | undefined> {
  const s = settingOf(c.tenant);
  const found = await seen(c, s, artifact);
  const restores = await restoresOf(c);
  const { share, changedAt } = await c.tenant.store.read((tx) =>
    withAppStorage(tx, s.role, async (a) => ({
      share: await readShare(a, id),
      changedAt: await wordsChangedAt(a, artifact, id, found.artifact.spec),
    })),
  );
  if (share?.artifact !== artifact || !publicInForce(share, restores)) return undefined;
  const known = {
    share: id,
    published_at: share.confirmedAt,
    ...(changedAt !== undefined ? { text_changed_at: changedAt } : {}),
  };
  const { slot } = found;
  if (slot === undefined) return { ...known, state: "source_removed" };
  const { shared, blocked } = offer;
  if (shared === undefined) return { ...known, state: "paused", blocked: "share_unavailable" };
  if (shared.hash === share.hash) return { ...known, state: "active" };
  const before = parseShareContent(share.content);
  const tables = await c.tenant.store.read(
    async (tx) => (await visibleSlots(tx, narrowed(c.ctx, slot.slot)))[0]?.compiled.tables ?? [],
  );
  return {
    ...known,
    state: "paused",
    ...(before !== undefined
      ? {
          changes: shareChanges(
            before,
            shared.content,
            (t) => tables.find((x) => x.id === t)?.name,
          ),
        }
      : {}),
    ...(blocked !== undefined
      ? { blocked }
      : { acceptance: acceptanceOfArtifact(artifact, shared.hash) }),
  };
}
