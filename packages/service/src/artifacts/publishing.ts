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
  linkRowSoon,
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
import { tenantUnread } from "./shared.ts";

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

  /**
   * What is left once the row of the link says what the owner asked for: done already when the
   * tenant cannot be opened now, and the cleanup does the rest.
   */
  async #after(f: () => Promise<unknown>): Promise<void> {
    try {
      await f();
    } catch (e) {
      if (!tenantUnread(e)) throw e;
    }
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

  /**
   * `artifact.reset_link`: the old link opens nothing from the commit on, which comes first: it
   * holds also when the tenant cannot be opened now.
   */
  async reset(tenant: TenantId, artifact: string): Promise<{ readonly link: string }> {
    const was = await this.#d.db.write((tx) =>
      resetLink(tx, this.#d.keys.derive(LINK_PURPOSE), { tenant, artifact }),
    );
    const there = () => this.#there(tenant, artifact);
    // None is made for an Artifact not known to be there.
    await (was !== undefined ? this.#after(there) : there());
    // Computed with the key of now, or just made: never lost.
    const link = this.#urlOf(was ?? (await this.#ensured(tenant, artifact)));
    if (link === undefined) throw new Error("no address for links: the web viewer is off");
    return { link };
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
          (await linkRowSoon(this.#d.db, { tenant, artifact }))?.generation === l.generation,
        ...(l.public !== undefined ? { named: l.public.share } : {}),
      }),
    );
    let at: ArtifactLink | undefined = l;
    while (
      !(await this.#d.db.write((tx) =>
        namePublic(tx, at as ArtifactLink, { share: share.id, restores: share.restores }),
      ))
    ) {
      at = await this.#d.db.read((tx) => linkRow(tx, { tenant, artifact }));
      // Resumed, and named all along: the link was reset meanwhile, or another resumed it too.
      if (at?.public?.share === share.id) continue;
      await this.#end(tenant, artifact, share.id);
      throw changed();
    }
    // The cleanup, a restore or a stop may have ended the share before the row named it.
    if (!(await this.#as(tenant, (c) => publicStands(c, artifact, share.id)))) {
      await this.#d.db.write((tx) => clearPublic(tx, { tenant, artifact }, { naming: share.id }));
      throw busy();
    }
    const { public: now } = await this.state(tenant, artifact);
    // Stopped meanwhile.
    if (now === undefined) throw changed();
    return now;
  }

  /** Ends the public shares the link does not name: all, or `only` this one. */
  #end(tenant: TenantId, artifact: string, only?: string): Promise<void> {
    return this.#as(tenant, (c) =>
      endPublicShares(c, artifact, {
        named: async () => (await linkRowSoon(this.#d.db, { tenant, artifact }))?.public?.share,
        ...(only !== undefined ? { only } : {}),
      }),
    );
  }

  /**
   * `artifact.unpublish`: only the people added, from the first commit on, which needs nothing of
   * the tenant: it stops also when that cannot be opened now, and the cleanup ends the share.
   */
  async unpublish(tenant: TenantId, artifact: string): Promise<void> {
    await this.#d.db.write((tx) => clearPublic(tx, { tenant, artifact }));
    await this.#after(async () => {
      await this.#there(tenant, artifact);
      await this.#end(tenant, artifact);
    });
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
