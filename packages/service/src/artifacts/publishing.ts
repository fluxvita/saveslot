// Making an Artifact public, stopping, and its link, as the owner does it (12-artifacts/
// 07-public-links «1. One link, two ways to open it»): the link's row in the control database and
// the public share in the tenant, in the order that shows nothing when stopped in between. It
// borrows the tenant itself, more than once: not to be called while it is borrowed already.

import type {
  ArtifactLinkResult,
  ArtifactSharesResult,
  PublicLink,
} from "@fluxvita/saveslot-contract";
import { randomCrockford } from "@fluxvita/saveslot-kernel";
import {
  type ArtifactLink,
  clearPublic,
  ensureLink,
  LINK_PURPOSE,
  linkRow,
  namePublic,
  resetLink,
  tokenOf,
} from "../artifact-links.ts";
import { ContractError } from "../contract-error.ts";
import type { TenantId } from "../control-plane.ts";
import type { CursorKeys } from "../cursor.ts";
import type { ControlDb } from "../server-control-plane.ts";
import type { TenantPool } from "../tenant-pool.ts";
import { endPublicShares, publicStands, publicState, writePublicShare } from "./public-owner.ts";
import { restoresOf, seen, type TenantCall } from "./reads.ts";
import { ownerCall } from "./share-access.ts";
import { BUSY_RETRY_AFTER } from "./share-evaluate.ts";
import { acceptanceOfArtifact, changed, type Offer, offerNow } from "./share-owner.ts";

export interface PublishingDeps {
  readonly db: Pick<ControlDb, "read" | "write">;
  readonly pool: Pick<TenantPool, "use">;
  readonly keys: Pick<CursorKeys, "derive">;
  /** The application-layer role (06-cli §4.1 `SAVESLOT_APP_ROLE`). */
  readonly role: string;
  /** The address a link's token is opened at; absent when the web viewer is off. */
  readonly address?: (token: string) => string;
}

/** What `artifact.shares` says of the link and who can open it (04-contract-types §10.5). */
export type OwnPublic = Pick<
  ArtifactSharesResult,
  "access" | "link" | "link_lost" | "public" | "acceptance"
>;

const busy = () =>
  new ContractError("unavailable", "it was changed meanwhile; try again", {
    reason: "busy",
    retry_after: BUSY_RETRY_AFTER,
  });

export class ArtifactPublishing {
  readonly #d: PublishingDeps;
  constructor(deps: PublishingDeps) {
    this.#d = deps;
  }

  #as<T>(tenant: TenantId, f: (c: TenantCall) => Promise<T>): Promise<T> {
    return this.#d.pool.use(tenant, (t) => f(ownerCall(this.#d.role, t)));
  }

  /** The link to copy; undefined when the key its token was made with is gone. */
  #urlOf(l: ArtifactLink): string | undefined {
    const token = tokenOf(this.#d.keys.derive(LINK_PURPOSE), l);
    return token === undefined ? undefined : this.#d.address?.(token);
  }

  #given(l: ArtifactLink): ArtifactLinkResult {
    const link = this.#urlOf(l);
    return link === undefined ? { link_lost: true } : { link };
  }

  /** The Artifact is there, or `not_found`: nothing is made for one that is not. */
  #there(tenant: TenantId, artifact: string): Promise<unknown> {
    return this.#as(tenant, (c) => seen(c, { role: this.#d.role }, artifact));
  }

  #ensured(tenant: TenantId, artifact: string): Promise<ArtifactLink> {
    return this.#d.db.write((tx) =>
      ensureLink(tx, this.#d.keys.derive(LINK_PURPOSE), {
        tenant,
        artifact,
        now: new Date().toISOString(),
      }),
    );
  }

  /** `artifact.link`: the link, made when there is none. */
  async link(tenant: TenantId, artifact: string): Promise<ArtifactLinkResult> {
    await this.#there(tenant, artifact);
    return this.#given(await this.#ensured(tenant, artifact));
  }

  /** `artifact.reset_link`: the old link opens nothing from the commit on. */
  async reset(tenant: TenantId, artifact: string): Promise<ArtifactLinkResult> {
    await this.#there(tenant, artifact);
    const l = await this.#d.db.write((tx) =>
      resetLink(tx, this.#d.keys.derive(LINK_PURPOSE), { tenant, artifact }),
    );
    return l === undefined ? this.link(tenant, artifact) : this.#given(l);
  }

  /** `artifact.publish`: publishes it as the owner was shown it, or resumes it. */
  async publish(tenant: TenantId, artifact: string, acceptance: string): Promise<PublicLink> {
    await this.#there(tenant, artifact);
    // Read before anything is written: a stop from here on voids this publishing.
    const l = await this.#ensured(tenant, artifact);
    const share = await this.#as(tenant, (c) =>
      writePublicShare(c, {
        artifact,
        acceptance,
        share: `sh_${randomCrockford(16)}`,
        current: async () =>
          (await this.#d.db.read((tx) => linkRow(tx, { tenant, artifact })))?.generation ===
          l.generation,
        ...(l.public !== undefined ? { named: l.public.share } : {}),
      }),
    );
    const generation = await this.#d.db.write((tx) =>
      namePublic(tx, l.link, l.generation, { share: share.id, restores: share.restores }),
    );
    if (generation === undefined) {
      await this.#as(tenant, (c) => endPublicShares(c, artifact, share.id));
      throw changed();
    }
    // The cleanup, a restore or a stop may have ended the share before the row named it.
    if (!(await this.#as(tenant, (c) => publicStands(c, share.id)))) {
      await this.#d.db.write((tx) => clearPublic(tx, { tenant, artifact }, { while: generation }));
      throw busy();
    }
    const { public: now } = await this.state(tenant, artifact);
    // Stopped meanwhile.
    if (now === undefined) throw changed();
    return now;
  }

  /** `artifact.unpublish`: only the people added, from the first commit on. */
  async unpublish(tenant: TenantId, artifact: string): Promise<void> {
    await this.#there(tenant, artifact);
    await this.#d.db.write((tx) => clearPublic(tx, { tenant, artifact }));
    await this.#as(tenant, (c) => endPublicShares(c, artifact));
  }

  /** The link and who can open it, for `artifact.shares`: it makes nothing. */
  async state(tenant: TenantId, artifact: string, offered?: Offer): Promise<OwnPublic> {
    const l = await this.#d.db.read((tx) => linkRow(tx, { tenant, artifact }));
    return this.#as(tenant, async (c) => {
      const offer = offered ?? (await offerNow(c, artifact));
      const url = l === undefined ? undefined : this.#urlOf(l);
      const lost = l !== undefined && url === undefined && this.#d.address !== undefined;
      const known = {
        ...(url !== undefined ? { link: url } : {}),
        ...(lost ? { link_lost: true as const } : {}),
        ...(offer.blocked === undefined
          ? { acceptance: acceptanceOfArtifact(artifact, offer.shared.hash) }
          : {}),
      };
      const named = l?.public;
      const now =
        named === undefined ? undefined : await publicState(c, artifact, named.share, offer);
      if (now !== undefined) return { ...known, access: "anyone", public: now };
      return {
        ...known,
        access: "added",
        ...(named !== undefined && named.restores < (await restoresOf(c))
          ? { public: { share: named.share, state: "restored" as const } }
          : {}),
      };
    });
  }
}
