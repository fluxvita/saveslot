// Sharing an Artifact, as its owner does it (12-artifacts/06-sharing «1. Adding a person, and opening the link»,
// «5. Listing and removing»): the invitations and the index of the control database and the
// shares of the tenant, put together. It borrows the tenant itself, more than once: none of it may
// be called while the tenant is borrowed already.

import { visibleSlots } from "@fluxvita/saveslot-kernel";
import { withAppStorage } from "../app-storage.ts";
import { ContractError } from "../contract-error.ts";
import type { TenantId } from "../control-plane.ts";
import type { InvitationAccess } from "../invitation-access.ts";
import { type Invitation, type Invitations, lockAccess, shortCode } from "../invitations.ts";
import type { RecordedParams, RecordedShare } from "../recorded-operations.ts";
import type { ControlDb } from "../server-control-plane.ts";
import type { TenantPool } from "../tenant-pool.ts";
import { narrowed, seen, specOf } from "./reads.ts";
import { ownerCall } from "./share-access.ts";
import type { Shared } from "./share-content.ts";
import { noShare } from "./share-evaluate.ts";
import { indexedShares, standingOf } from "./share-index.ts";
import {
  type Offer,
  type OwnShare,
  offerNow,
  ownShares,
  resumeShare,
  shareableNow,
  withdrawShare,
} from "./share-owner.ts";
import { readShare } from "./share-storage.ts";

export interface ArtifactSharingDeps {
  readonly db: ControlDb;
  readonly pool: Pick<TenantPool, "use">;
  readonly invitations: Pick<Invitations, "send" | "checkRoom">;
  readonly access: Pick<InvitationAccess, "list" | "check" | "confirm" | "withdraw" | "takeAway">;
  /** The application-layer role (06-cli §4.1 `SAVESLOT_APP_ROLE`). */
  readonly role: string;
}

/** An invitation as its owner is given it (04-contract-types §10.5 `ArtifactInvitation`). */
export interface OwnInvitation {
  readonly id: string;
  readonly artifact: string;
  readonly status: Invitation["state"];
  readonly created_at: string;
  readonly expires_at: string;
  readonly account?: string;
  readonly acceptance?: string;
  readonly code?: string;
}

/** A share as its owner is given it (04-contract-types §10.5 `ArtifactShare`). */
export interface ListedShare extends Pick<OwnShare, "changes" | "acceptance" | "blocked"> {
  readonly share: string;
  readonly state: OwnShare["state"] | "restored" | "account_unknown";
  readonly account?: string;
  readonly confirmed_at?: string;
}

/** What `artifact.shares` answers (04-contract-types §10.5 `ArtifactSharesResult`). */
export interface OwnSharing {
  readonly invitations: OwnInvitation[];
  readonly shares: ListedShare[];
  readonly gives?: Pick<RecordedShare, "columns" | "params">;
  readonly blocked?: NonNullable<Offer["blocked"]>;
}

const givesOf = (s: Shared): NonNullable<OwnSharing["gives"]> => ({
  columns: s.content.columns,
  params: Object.keys(s.content.params),
});

/** What an invitation's `acceptance` covers of the Artifact (`artifactAccess`'s `covers`). */
const coversOf = (artifact: string, s: Shared) => ({ artifact, hash: s.hash });

/** Which of the two an operation names. */
export type ShareOrInvitation = { readonly share: string } | { readonly invitation: string };

const noInvitation = () =>
  new ContractError("not_found", "no such invitation", {
    reason: "invitation",
  });

function given(i: Invitation, acceptance?: string): OwnInvitation {
  const accepted = i.state === "accepted" || i.state === "stalled";
  return {
    id: i.id,
    artifact: i.given["artifact"] as string,
    status: i.state,
    created_at: i.createdAt,
    expires_at: i.expiresAt,
    ...(accepted && i.accountName !== undefined ? { account: i.accountName } : {}),
    ...(accepted && acceptance !== undefined ? { acceptance } : {}),
    ...(accepted && i.acceptedBy !== undefined ? { code: shortCode(i.id, i.acceptedBy) } : {}),
  };
}

export class ArtifactSharing {
  readonly #d: ArtifactSharingDeps;
  constructor(deps: ArtifactSharingDeps) {
    this.#d = deps;
  }

  /** The Artifact's title, for the person an invitation to it was sent to. */
  title(tenant: TenantId, artifact: string): Promise<string> {
    return this.#d.pool.use(tenant, async (t) => {
      const c = ownerCall(this.#d.role, t);
      return specOf((await seen(c, { role: this.#d.role }, artifact)).artifact.spec).spec.title;
    });
  }

  /** What an invitation is recorded as, once `invite` would not refuse it as it stands. */
  async invitable(tenant: TenantId, artifact: string): Promise<RecordedShare> {
    const { gives } = await this.#offered(tenant, artifact);
    await this.#d.invitations.checkRoom(tenant, "artifact");
    return gives;
  }

  /**
   * What sharing the Artifact gives now, for the person who confirms it, refused when it cannot be
   * shared; with what it was worked out from, which an `acceptance` is then judged by.
   */
  #offered(
    tenant: TenantId,
    artifact: string,
  ): Promise<{ readonly gives: RecordedShare; readonly offer: { readonly shared: Shared } }> {
    return this.#d.pool.use(tenant, async (t) => {
      const c = ownerCall(this.#d.role, t);
      const offer = await offerNow(c, artifact);
      // Refused with what is wrong with it, as anything that shares it is.
      const shared = offer.blocked === undefined ? offer.shared : await shareableNow(c, artifact);
      const found = await seen(c, { role: this.#d.role }, artifact);
      const slot = found.slot?.slot ?? found.artifact.slot;
      const names = await t.store.read((tx) => visibleSlots(tx, narrowed(c.ctx, slot)));
      const gives: RecordedShare = {
        v: 1,
        artifact: { id: found.artifact.id, title: specOf(found.artifact.spec).spec.title },
        slot: { id: slot, name: names[0]?.name ?? slot },
        ...givesOf(shared),
      };
      return { gives, offer: { shared } };
    });
  }

  /** What a confirmation is recorded as, once it would not be refused as it stands. */
  async confirmable(
    tenant: TenantId,
    artifact: string,
    of: ShareOrInvitation,
    acceptance: string,
  ): Promise<RecordedParams["artifact.share_confirm"]> {
    if ("invitation" in of) {
      if (!(await this.#invited(tenant, artifact, of.invitation))) throw noInvitation();
      const { gives, offer } = await this.#offered(tenant, artifact);
      await this.#d.access.check({
        tenant,
        id: of.invitation,
        acceptance,
        covers: coversOf(artifact, offer.shared),
      });
      return { ...gives, ...of, acceptance };
    }
    const { gives, offer } = await this.#offered(tenant, artifact);
    const share = (await this.#shares(tenant, artifact, offer)).find((x) => x.share === of.share);
    if (share === undefined || share.state === "restored" || share.state === "account_unknown")
      throw noShare();
    if (share.acceptance !== acceptance)
      throw new ContractError("confirmation_mismatch", "what is shared has changed", {
        reason: "changed",
      });
    return {
      ...gives,
      ...of,
      acceptance,
      ...(share.changes !== undefined ? { changes: share.changes } : {}),
    };
  }

  /** Who the other account is, read when a recorded confirmation is shown: neither is recorded. */
  async otherAccount(
    tenant: TenantId,
    artifact: string,
    of: ShareOrInvitation,
  ): Promise<{ readonly account?: string; readonly code?: string }> {
    const { invitations, shares } = await this.list(tenant, artifact);
    const x: { account?: string; code?: string } | undefined =
      "invitation" in of
        ? invitations.find((i) => i.id === of.invitation)
        : shares.find((s) => s.share === of.share);
    return {
      ...(x?.account !== undefined ? { account: x.account } : {}),
      ...(x?.code !== undefined ? { code: x.code } : {}),
    };
  }

  /** `artifact.shares`: the open invitations of the Artifact, and its shares, the oldest first. */
  async list(tenant: TenantId, artifact: string): Promise<OwnSharing> {
    // First whether it is there: the invitations to one that is gone are nobody's to see here. What
    // it gives is worked out this once: what is shown, and what each `acceptance` covers.
    const offer = await this.#d.pool.use(tenant, (t) =>
      offerNow(ownerCall(this.#d.role, t), artifact),
    );
    const { shared, blocked } = offer;
    const gives = blocked === undefined ? shared : undefined;
    // Before the shares: it records those found written, which are then listed as shares.
    const listed = await this.#d.access.list(tenant, "artifact", (i) =>
      gives !== undefined && i.given["artifact"] === artifact
        ? coversOf(artifact, gives)
        : undefined,
    );
    const invitations = listed
      .filter((x) => x.invitation.given["artifact"] === artifact)
      .map((x) => given(x.invitation, x.acceptance))
      .reverse();
    return {
      invitations,
      shares: await this.#shares(tenant, artifact, offer),
      ...(gives !== undefined ? { gives: givesOf(gives) } : {}),
      ...(blocked !== undefined ? { blocked } : {}),
    };
  }

  async #shares(tenant: TenantId, artifact: string, offer?: Offer): Promise<ListedShare[]> {
    // The rows before the tenant is asked, as `standingOf` needs them.
    const rows = await indexedShares(this.#d.db, { tenant, artifact });
    const { standing, own } = await this.#d.pool.use(tenant, async (t) => ({
      standing: await standingOf({ db: this.#d.db, role: this.#d.role }, t.store, rows),
      own: await ownShares(ownerCall(this.#d.role, t), artifact, offer),
    }));
    const names = new Map(rows.map((r) => [r.share, r.accountName]));
    // One confirmed since the rows were read has its row by now; only one without is unknown.
    if (own.some((x) => !names.has(x.share.id))) {
      for (const r of await indexedShares(this.#d.db, { tenant, artifact }))
        names.set(r.share, r.accountName);
    }
    return [
      // Made before the restore, so before all that are in force.
      ...standing
        .filter((x) => x.standing === "restored")
        .map((x) => ({ share: x.share, state: "restored" as const, account: x.accountName })),
      ...own.map(({ share, state, ...more }): ListedShare => {
        const account = names.get(share.id);
        // Nobody can use it: how it stands otherwise, and resuming it, mean nothing.
        return account === undefined
          ? { share: share.id, state: "account_unknown", confirmed_at: share.confirmedAt }
          : { share: share.id, state, account, confirmed_at: share.confirmedAt, ...more };
      }),
    ];
  }

  /** `artifact.share_invite`: refused at once when it cannot be shared now. The token is given once. */
  async invite(
    tenant: TenantId,
    by: string,
    artifact: string,
  ): Promise<{ readonly invitation: OwnInvitation; readonly token: string }> {
    await this.#d.pool.use(tenant, (t) => shareableNow(ownerCall(this.#d.role, t), artifact));
    const sent = await this.#d.invitations.send({
      tenant,
      by,
      kind: "artifact",
      given: { artifact },
    });
    return { invitation: given(sent.invitation), token: sent.token };
  }

  /** `artifact.share_confirm`: confirms who accepted, or resumes a paused share. */
  async confirm(
    tenant: TenantId,
    artifact: string,
    of: ShareOrInvitation,
    acceptance: string,
  ): Promise<ListedShare> {
    let id: string;
    if ("invitation" in of) {
      if (!(await this.#invited(tenant, artifact, of.invitation))) throw noInvitation();
      id = (await this.#d.access.confirm({ tenant, id: of.invitation, acceptance })).resultId;
    } else {
      id = of.share;
      // Without its row nobody can use it: there is nothing to resume.
      const rows = await indexedShares(this.#d.db, { tenant, artifact });
      if (!rows.some((r) => r.share === id)) throw noShare();
      await this.#d.pool.use(tenant, (t) =>
        resumeShare(ownerCall(this.#d.role, t), { artifact, share: id, acceptance }),
      );
    }
    const now = (await this.#shares(tenant, artifact)).find((x) => x.share === id);
    // Withdrawn meanwhile.
    if (now === undefined) throw noShare();
    return now;
  }

  /** `artifact.unshare`: withdrawn already, the same answer. `failed`: what the scan makes up for. */
  async unshare(
    tenant: TenantId,
    artifact: string,
    of: ShareOrInvitation,
    failed?: (e: unknown) => void,
  ): Promise<void> {
    if ("invitation" in of) {
      if (!(await this.#invited(tenant, artifact, of.invitation))) throw noInvitation();
      await this.#d.access.withdraw(tenant, of.invitation, failed);
      return;
    }
    const id = of.share;
    const rows = await indexedShares(this.#d.db, { tenant, artifact });
    if (!rows.some((r) => r.share === id)) {
      // Withdrawn before, or its row lost: the tenant tells whether it is of this Artifact.
      const was = await this.#d.pool.use(tenant, (t) =>
        t.store.read((tx) => withAppStorage(tx, this.#d.role, (a) => readShare(a, id))),
      );
      // Making it public is ended by `artifact.unpublish` alone, which takes it off the link too.
      if (was?.artifact !== artifact || was.kind !== "account") throw noShare();
    }
    await this.#d.access.takeAway({
      tenant,
      kind: "artifact",
      resultId: id,
      end: () => this.#d.pool.use(tenant, (t) => withdrawShare(ownerCall(this.#d.role, t), id)),
      remove: () =>
        this.#d.db.write(async (tx) => {
          const r = await tx.query<{ user_id: string }>(
            "SELECT user_id FROM artifact_share_index WHERE share = $1 AND tenant = $2",
            [id, tenant],
          );
          const user = r.rows[0]?.user_id;
          if (user === undefined) return;
          await lockAccess(tx, tenant, user as Parameters<typeof lockAccess>[2]);
          await tx.query("DELETE FROM artifact_share_index WHERE share = $1 AND tenant = $2", [
            id,
            tenant,
          ]);
        }),
    });
  }

  /** Whether the invitation is one of the tenant's to this Artifact, whatever became of it. */
  async #invited(tenant: TenantId, artifact: string, id: string): Promise<boolean> {
    const r = await this.#d.db.read((tx) =>
      tx.query(
        "SELECT 1 FROM invitations WHERE tenant = $1 AND id = $2 AND kind = 'artifact' AND artifact = $3",
        [tenant, id, artifact],
      ),
    );
    return r.rows.length > 0;
  }
}
