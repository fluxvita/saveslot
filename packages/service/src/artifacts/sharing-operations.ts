// The operations of sharing an Artifact (04-contract §18, 12-artifacts/06-sharing «9. Endpoints»).
// Apart from `runOperation`, which is lent the caller's tenant: these take the tenants they need
// themselves, the owner's among them for who is no user of it, and never within a use of one.

import type { KernelCall, Operation } from "../calls.ts";
import { ContractError } from "../contract-error.ts";
import type { TenantId, UserId } from "../control-plane.ts";
import { maskedEmail } from "../email-address.ts";
import { keysOnly } from "../operations.ts";
import type { ArtifactPublishing } from "./publishing.ts";
import { invalid } from "./reads.ts";
import type { SharedWithMe } from "./shared.ts";
import type { SharedViews } from "./shared-views.ts";
import type { ArtifactSharing } from "./sharing.ts";

/** The parameters each takes: any other is refused. */
const KEYS = {
  "artifact.shares": ["id"],
  "artifact.share": ["id", "email", "share", "acceptance"],
  "artifact.share_preview": ["id", "params"],
  "artifact.unshare": ["id", "share"],
  "artifact.link": ["id"],
  "artifact.reset_link": ["id"],
  "artifact.publish": ["id", "acceptance"],
  "artifact.unpublish": ["id"],
  "shared.list": ["limit", "position"],
  "shared.evaluate": ["share", "params", "if_none_match"],
  "shared.open": ["token", "share"],
} as const satisfies Partial<Record<Operation, readonly string[]>>;

export type SharingOperation = keyof typeof KEYS;
export const isSharing = (o: Operation): o is SharingOperation => Object.hasOwn(KEYS, o);

type Warn = (event: string, fields: Readonly<Record<string, string>>) => void;

/** A web session: the hash of its token, and the verified address of its login while it counts. */
export interface WebAsker {
  readonly session: string;
  readonly email?: string;
  readonly emailExpired?: true;
}

export interface SharingCall {
  readonly operation: SharingOperation;
  readonly user: UserId;
  /** The caller's own tenant. */
  readonly tenant: TenantId;
  readonly call: Pick<KernelCall, "ctx" | "params">;
  /** The web session it came with (`WebAsker`); none of another kind. */
  readonly web?: WebAsker;
  readonly warn: Warn;
}

function text(p: Readonly<Record<string, unknown>>, k: string): string {
  const v = p[k];
  if (v === undefined)
    throw new ContractError("invalid_argument", `${k} is required`, {
      reason: "missing",
      param: k,
    });
  if (typeof v !== "string" || v === "") throw invalid(k);
  return v;
}

/** The one of the two that is named. */
function named(
  p: Readonly<Record<string, unknown>>,
): { readonly share: string } | { readonly email: string } {
  if (p["share"] !== undefined && p["email"] !== undefined)
    throw new ContractError("invalid_argument", "give an address or name a share, not both", {
      reason: "mutually_exclusive",
      param: "share",
    });
  return p["share"] !== undefined ? { share: text(p, "share") } : { email: text(p, "email") };
}

export class SharingOperations {
  readonly #sharing: ArtifactSharing;
  readonly #shared: SharedWithMe;
  readonly #publishing: ArtifactPublishing;
  readonly #views: Pick<SharedViews, "open"> | undefined;
  readonly #byEmail: boolean;
  constructor(o: {
    readonly sharing: ArtifactSharing;
    readonly shared: SharedWithMe;
    readonly publishing: ArtifactPublishing;
    /** Absent when the web viewer is off: no web session, and nothing to open. */
    readonly views?: Pick<SharedViews, "open">;
    /** `SAVESLOT_TRUST_VERIFIED_EMAIL`: off, no session has an address, whatever its row holds. */
    readonly byEmail: boolean;
  }) {
    this.#sharing = o.sharing;
    this.#shared = o.shared;
    this.#publishing = o.publishing;
    this.#views = o.views;
    this.#byEmail = o.byEmail;
  }

  async run(o: SharingCall): Promise<unknown> {
    const p = o.call.params;
    keysOnly(p, KEYS[o.operation]);
    const sharer = this.#byEmail ? o.web?.email : undefined;
    const expired = this.#byEmail && o.web?.emailExpired === true;
    switch (o.operation) {
      case "artifact.shares": {
        const id = text(p, "id");
        const offer = await this.#sharing.offer(o.tenant, id);
        return {
          ...(await this.#sharing.list(o.tenant, id, offer)),
          ...(await this.#publishing.state(o.tenant, id, offer)),
          ...(sharer !== undefined ? { shown_as: maskedEmail(sharer) } : {}),
          ...(expired ? { verified_email_expired: true } : {}),
        };
      }
      case "artifact.share": {
        const at = { artifact: text(p, "id"), acceptance: text(p, "acceptance"), ...named(p) };
        if ("share" in at) return this.#sharing.resume(o.tenant, at);
        // Not added without a name instead, nor with an address that may be another's by now.
        if (expired)
          throw new ContractError("invalid_argument", "sign in again to add people", {
            reason: "verified_email_expired",
          });
        return this.#sharing.add(o.tenant, { ...at, ...(sharer !== undefined ? { sharer } : {}) });
      }
      case "artifact.share_preview":
        return this.#sharing.preview(o.tenant, {
          artifact: text(p, "id"),
          params: p["params"],
          warn: o.warn,
          ...(sharer !== undefined ? { from: maskedEmail(sharer) } : {}),
        });
      case "artifact.unshare": {
        const share = text(p, "share");
        const open = await this.#sharing.unshare(o.tenant, text(p, "id"), share);
        return { withdrawn: true, share, ...(open ? { still_public: true } : {}) };
      }
      case "artifact.link":
        return this.#publishing.link(o.tenant, text(p, "id"));
      case "artifact.reset_link":
        return this.#publishing.reset(o.tenant, text(p, "id"));
      case "artifact.publish":
        return this.#publishing.publish(o.tenant, text(p, "id"), text(p, "acceptance"));
      case "artifact.unpublish":
        await this.#publishing.unpublish(o.tenant, text(p, "id"));
        return { unpublished: true };
      case "shared.list":
        return this.#shared.list(o.user, {
          limit: p["limit"],
          position: p["position"],
          now: o.call.ctx.now,
        });
      case "shared.open":
        if (this.#views === undefined || o.web === undefined)
          throw new Error("shared.open without a web session");
        return this.#views.open({ user: o.user, session: o.web.session }, p);
      case "shared.evaluate":
        return this.#shared.evaluate(o.user, {
          share: text(p, "share"),
          params: p["params"],
          ifNoneMatch: p["if_none_match"],
          warn: o.warn,
        });
    }
  }
}
