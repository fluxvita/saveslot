// Sharing an Artifact with named people, as its owner does it (12-artifacts/06-sharing §1, §5): the
// index of the control database and the shares of the tenant, put together. It borrows the tenant
// itself, more than once: none of it may be called while the tenant is borrowed already.

import type { ArtifactShare, ArtifactSharesResult } from "@fluxvita/saveslot-contract";
import { withAppStorage } from "../app-storage.ts";
import { controlSoon, LINK_PURPOSE, publicNamed } from "../artifact-links.ts";
import { ContractError } from "../contract-error.ts";
import type { TenantId } from "../control-plane.ts";
import type { CursorKeys } from "../cursor.ts";
import { comparableEmail, maskedEmail } from "../email-address.ts";
import type { InvitationAccess } from "../invitation-access.ts";
import type { ControlDb } from "../server-control-plane.ts";
import type { TenantPool } from "../tenant-pool.ts";
import { invalid, type TenantCall } from "./reads.ts";
import { ownerCall } from "./share-access.ts";
import { sharePreview } from "./share-evaluate.ts";
import { type IndexedShare, indexedShares, standingOf } from "./share-index.ts";
import {
  acceptanceOfArtifact,
  BUSY_RETRY_AFTER,
  changed,
  noShare,
  type Offer,
  offerNow,
  ownShares,
  resumeShare,
  shareableNow,
  shareNow,
  withdrawShare,
  writeShare,
} from "./share-owner.ts";
import { dropRow, putRow, rowCurrent, rowOfEmail } from "./share-rows.ts";
import { publicStanding, readShare } from "./share-storage.ts";

export interface ArtifactSharingDeps {
  readonly db: ControlDb;
  readonly pool: Pick<TenantPool, "use">;
  readonly keys: Pick<CursorKeys, "derive">;
  readonly access: Pick<InvitationAccess, "takeAway">;
  /** The application-layer role (06-cli §4.1 `SAVESLOT_APP_ROLE`). */
  readonly role: string;
  /**
   * Whether the deployment gives verified email addresses (`SAVESLOT_TRUST_VERIFIED_EMAIL`): nobody
   * can be added without them.
   */
  readonly byEmail: boolean;
  /** How long adding waits for the control database with the Artifact locked (`controlSoon`). */
  readonly controlWaitMs?: number;
}

/** What `artifact.shares` says of the people added (04-contract-types §10.5). */
export type OwnSharing = Pick<
  ArtifactSharesResult,
  "invitations" | "shares" | "can_add" | "gives" | "blocked"
>;

/** How often adding judges a row again that changed while it was judged. */
const TRIES = 4;

export class ArtifactSharing {
  readonly #d: ArtifactSharingDeps;
  constructor(deps: ArtifactSharingDeps) {
    this.#d = deps;
  }

  #as<T>(tenant: TenantId, f: (c: TenantCall) => Promise<T>): Promise<T> {
    return this.#d.pool.use(tenant, (t) => f(ownerCall(this.#d.role, t)));
  }

  /**
   * What sharing the Artifact gives now, worked out once for all of an answer: what the owner is
   * shown is what each `acceptance` covers. Refused when the Artifact is not there.
   */
  offer(tenant: TenantId, artifact: string): Promise<Offer> {
    return this.#as(tenant, (c) => offerNow(c, artifact));
  }

  /** `artifact.shares`: the people the Artifact is shared with, the first added first. */
  async list(tenant: TenantId, artifact: string, offer: Offer): Promise<OwnSharing> {
    const { shared, blocked } = offer;
    return {
      // The command line and the viewer still read it: it goes with what they had for it.
      invitations: [],
      shares: await this.#shares(tenant, artifact, offer),
      can_add: this.#d.byEmail,
      ...(blocked !== undefined
        ? { blocked }
        : {
            gives: {
              columns: Object.fromEntries(
                Object.entries(shared.content.columns).map(([q, cs]) => [q, [...cs]]),
              ),
              params: Object.keys(shared.content.params),
            },
          }),
    };
  }

  async #shares(tenant: TenantId, artifact: string, offer?: Offer): Promise<ArtifactShare[]> {
    // The rows before the tenant is asked, as `standingOf` needs them.
    const rows = await indexedShares(this.#d.db, { tenant, artifact });
    const { standing, own } = await this.#d.pool.use(tenant, async (t) => ({
      standing: await standingOf({ db: this.#d.db, role: this.#d.role }, t.store, rows),
      own: await ownShares(ownerCall(this.#d.role, t), artifact, offer),
    }));
    const byShare = new Map(rows.map((r) => [r.share, r]));
    // One added since the rows were read has its row by now; only one without is unknown.
    if (own.some((x) => !byShare.has(x.share.id))) {
      for (const r of await indexedShares(this.#d.db, { tenant, artifact }))
        byShare.set(r.share, r);
    }
    const listed = [
      ...standing
        .filter((x) => x.standing === "restored")
        .map((row) => ({ at: row.addedAt, x: { ...whose(row), state: "restored" as const } })),
      ...own.map(({ share, state, ...more }): { at: string; x: ArtifactShare } => {
        const row = byShare.get(share.id);
        // Nobody can use it: how it stands otherwise, and resuming it, mean nothing.
        if (row === undefined)
          return { at: share.confirmedAt, x: { share: share.id, state: "account_unknown" } };
        const known = whose(row);
        const at = row.addedAt;
        if (state === "source_removed") return { at, x: { ...known, state } };
        if (row.expired) return { at, x: { ...known, state: "expired" } };
        if (state === "paused") return { at, x: { ...known, state, ...more } };
        return { at, x: { ...known, state: row.user === undefined ? "not_opened" : "active" } };
      }),
    ];
    return listed.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0)).map((l) => l.x);
  }

  /**
   * The share as `artifact.shares` lists it, for the answer to what was just done to it. Of another
   * adding between its two steps nothing is said yet: whether it is given is not known.
   */
  async #listed(tenant: TenantId, artifact: string, share: string): Promise<ArtifactShare> {
    const found = (await this.#shares(tenant, artifact)).find((x) => x.share === share);
    if (found !== undefined && found.state !== "restored") return found;
    const rows = await indexedShares(this.#d.db, { tenant, artifact });
    throw rows.some((r) => r.share === share) ? busy() : noShare();
  }

  /**
   * `artifact.share` with an address (§1 "Adding"): the share is written in the tenant after its
   * index row, and both have to be there for the other person to see anything. `sharer`: the
   * verified address of the owner's web session, in the form addresses are compared in.
   */
  async add(
    tenant: TenantId,
    o: {
      readonly artifact: string;
      readonly email: string;
      readonly acceptance: string;
      readonly sharer?: string;
    },
  ): Promise<ArtifactShare> {
    const { db } = this.#d;
    const { artifact, acceptance, sharer } = o;
    if (!this.#d.byEmail)
      throw new ContractError("invalid_argument", "this deployment verifies no email addresses", {
        reason: "no_verified_email",
      });
    const email = comparableEmail(o.email);
    if (email === undefined) throw invalid("email");
    if (email === sharer)
      throw new ContractError("invalid_argument", "this is your own address", {
        reason: "own_email",
      });
    const of = { tenant, artifact, email };
    const now = await this.#as(tenant, (c) => shareableNow(c, artifact));
    if (acceptanceOfArtifact(artifact, now.hash) !== acceptance) throw changed();
    for (let n = 0; n < TRIES; n++) {
      const was = await db.read((tx) => rowOfEmail(tx, of));
      if (was?.user !== undefined) {
        const share = await this.#as(tenant, (c) => shareNow(c, was.share));
        if (share?.state === "active") return this.#listed(tenant, artifact, was.share);
      }
      const row = await db.write((tx) =>
        putRow(tx, this.#d.keys.derive(LINK_PURPOSE), {
          ...of,
          was,
          ...(sharer !== undefined ? { from: maskedEmail(sharer) } : {}),
        }),
      );
      if (row === undefined) continue;
      const { share, viewer } = row;
      const current = () =>
        controlSoon(
          db.read((tx) => rowCurrent(tx, share)),
          this.#d.controlWaitMs,
        );
      const done = await this.#as(tenant, (c) =>
        writeShare(c, { artifact, share, viewer, acceptance, current }),
      );
      if (done instanceof ContractError) {
        await db.write((tx) => dropRow(tx, tenant, share));
        throw done;
      }
      if (done === "written") {
        // Taken off, or added again, while the share was being written: it is nobody's.
        if (await current()) return this.#listed(tenant, artifact, share);
        await this.#as(tenant, (c) => withdrawShare(c, share));
      }
      const other = await db.read((tx) => rowOfEmail(tx, of));
      if (other === undefined) throw noShare();
      return this.#listed(tenant, artifact, other.share);
    }
    throw busy();
  }

  /** `artifact.share` with a share: resumes a paused one (§3). */
  async resume(
    tenant: TenantId,
    o: { readonly artifact: string; readonly share: string; readonly acceptance: string },
  ): Promise<ArtifactShare> {
    // Without its row nobody can use it: there is nothing to resume.
    const rows = await indexedShares(this.#d.db, { tenant, artifact: o.artifact });
    if (!rows.some((r) => r.share === o.share)) throw noShare();
    await this.#as(tenant, (c) => resumeShare(c, o));
    const now = (await this.#shares(tenant, o.artifact)).find((x) => x.share === o.share);
    // Taken off meanwhile.
    if (now === undefined) throw noShare();
    // Added again meanwhile: the share in its place is another.
    if (now.state === "account_unknown") throw busy();
    return now;
  }

  /** `artifact.share_preview`: what the other person sees when they open it. */
  preview(
    tenant: TenantId,
    o: Pick<Parameters<typeof sharePreview>[0], "artifact" | "params" | "from" | "warn">,
  ): ReturnType<typeof sharePreview> {
    // From the web viewer alone, whose reads are the owner's own and leave no record.
    return this.#as(tenant, (c) =>
      sharePreview({ ...c, ...o, ctx: { ...c.ctx, reads_unrecorded: true } }),
    );
  }

  /**
   * `artifact.unshare`: taken off already, the same answer; added again meanwhile, the share that
   * took its place is taken off, as the person could still see it otherwise. Whether the Artifact is
   * public, and so still seen by the link.
   */
  async unshare(tenant: TenantId, artifact: string, share: string): Promise<boolean> {
    const rows = await indexedShares(this.#d.db, { tenant, artifact });
    let viewer = rows.find((r) => r.share === share)?.viewer;
    if (viewer === undefined) {
      // Taken off before, or its row lost: the tenant tells whether it is of this Artifact.
      const was = await this.#d.pool.use(tenant, (t) =>
        t.store.read((tx) => withAppStorage(tx, this.#d.role, (a) => readShare(a, share))),
      );
      if (was?.artifact !== artifact || was.kind !== "account") throw noShare();
      viewer = was.viewer;
    }
    const takeOff = (of: string) =>
      this.#d.access.takeAway({
        tenant,
        kind: "artifact",
        resultId: of,
        end: () => this.#as(tenant, (c) => withdrawShare(c, of)),
        remove: () => this.#d.db.write((tx) => dropRow(tx, tenant, of)),
      });
    await takeOff(share);
    const again = (await indexedShares(this.#d.db, { tenant, artifact })).find(
      (r) => r.viewer === viewer,
    );
    if (again !== undefined) await takeOff(again.share);
    const named = await this.#d.db.read((tx) => publicNamed(tx, tenant));
    return this.#d.pool.use(tenant, (t) =>
      t.store.read((tx) =>
        withAppStorage(tx, this.#d.role, async (a) =>
          (await publicStanding(a, named)).has(artifact),
        ),
      ),
    );
  }
}

const busy = () =>
  new ContractError("unavailable", "it was changed meanwhile; try again", {
    reason: "busy",
    retry_after: BUSY_RETRY_AFTER,
  });

/** Whose a share is, as its owner is told. */
const whose = (
  r: IndexedShare,
): Pick<ArtifactShare, "share" | "email" | "account" | "added_at"> => ({
  share: r.share,
  ...(r.email !== undefined ? { email: r.email } : {}),
  ...(r.accountName !== undefined ? { account: r.accountName } : {}),
  added_at: r.addedAt,
});
