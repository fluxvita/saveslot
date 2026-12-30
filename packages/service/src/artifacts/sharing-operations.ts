// The operations of sharing an Artifact (04-contract §18, 12-artifacts/06-sharing «9. Endpoints»).
// Apart from `runOperation`, which is lent the caller's tenant: these take the tenants they need
// themselves, the owner's among them for who is no user of it, and never within a use of one.

import type { KernelCall, Operation } from "../calls.ts";
import { ContractError } from "../contract-error.ts";
import type { TenantId, UserId } from "../control-plane.ts";
import { keysOnly } from "../operations.ts";
import type { PendingParams } from "../pending-operations.ts";
import type { RecordedParams } from "../recorded-operations.ts";
import type { ArtifactPublishing } from "./publishing.ts";
import { invalid } from "./reads.ts";
import type { SharedWithMe } from "./shared.ts";
import type { ArtifactSharing, ShareOrInvitation } from "./sharing.ts";

/** The parameters each takes: any other is refused. */
const KEYS = {
  "artifact.shares": ["id"],
  "artifact.share_invite": ["id"],
  "artifact.share_confirm": ["id", "invitation", "share", "acceptance"],
  "artifact.unshare": ["id", "invitation", "share"],
  "artifact.link": ["id"],
  "artifact.reset_link": ["id"],
  "artifact.publish": ["id", "acceptance"],
  "artifact.unpublish": ["id"],
  "shared.list": ["limit", "position"],
  "shared.evaluate": ["share", "params", "if_none_match"],
} as const satisfies Partial<Record<Operation, readonly string[]>>;

export type SharingOperation = keyof typeof KEYS;
export const isSharing = (o: Operation): o is SharingOperation => Object.hasOwn(KEYS, o);

/** Those a front end in a browser only asks for (13-web-viewer/08-reverification §2). */
export type AskedSharing = "artifact.share_invite" | "artifact.share_confirm";

export const isAskedSharing = (o: Operation): o is AskedSharing =>
  o === "artifact.share_invite" || o === "artifact.share_confirm";

type Warn = (event: string, fields: Readonly<Record<string, string>>) => void;

export interface SharingCall {
  readonly operation: SharingOperation;
  readonly user: UserId;
  /** The caller's own tenant. */
  readonly tenant: TenantId;
  readonly call: Pick<KernelCall, "ctx" | "params">;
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
function named(p: Readonly<Record<string, unknown>>): ShareOrInvitation {
  if (p["share"] !== undefined && p["invitation"] !== undefined)
    throw new ContractError("invalid_argument", "name a share or an invitation, not both", {
      reason: "mutually_exclusive",
      param: "share",
    });
  return p["share"] !== undefined
    ? { share: text(p, "share") }
    : { invitation: text(p, "invitation") };
}

export class SharingOperations {
  readonly #sharing: ArtifactSharing;
  readonly #shared: SharedWithMe;
  readonly #publishing: ArtifactPublishing;
  readonly #link: (token: string) => string;
  /** `link`: the address of the page that accepts the invitation a token is of. */
  constructor(o: {
    readonly sharing: ArtifactSharing;
    readonly shared: SharedWithMe;
    readonly publishing: ArtifactPublishing;
    readonly link: (token: string) => string;
  }) {
    this.#sharing = o.sharing;
    this.#shared = o.shared;
    this.#publishing = o.publishing;
    this.#link = o.link;
  }

  async run(o: SharingCall): Promise<unknown> {
    const p = o.call.params;
    keysOnly(p, KEYS[o.operation]);
    switch (o.operation) {
      case "artifact.shares":
        return {
          ...(await this.#sharing.list(o.tenant, text(p, "id"))),
          ...(await this.#publishing.state(o.tenant, text(p, "id"))),
        };
      case "artifact.share_invite": {
        const { invitation, token } = await this.#sharing.invite(o.tenant, o.user, text(p, "id"));
        return { ...invitation, link: this.#link(token) };
      }
      case "artifact.share_confirm":
        return this.#sharing.confirm(o.tenant, text(p, "id"), named(p), text(p, "acceptance"));
      case "artifact.unshare": {
        const of = named(p);
        // It has ended: what of it could not be cleared away, the scan does.
        await this.#sharing.unshare(o.tenant, text(p, "id"), of, (e) =>
          o.warn("invitation_cleanup_failed", {
            tenant: o.tenant,
            error: e instanceof Error ? e.name : "unknown",
          }),
        );
        return { withdrawn: true, ...of };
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
      case "shared.evaluate":
        return this.#shared.evaluate(o.user, {
          share: text(p, "share"),
          params: p["params"],
          ifNoneMatch: p["if_none_match"],
          warn: o.warn,
        });
    }
  }

  /** What to record of one asked for in a browser: refused at once as it would be if run now. */
  async asked(o: SharingCall & { readonly operation: AskedSharing }): Promise<PendingParams> {
    const p = o.call.params;
    keysOnly(p, KEYS[o.operation]);
    const id = text(p, "id");
    const r =
      o.operation === "artifact.share_invite"
        ? await this.#sharing.invitable(o.tenant, id)
        : await this.#sharing.confirmable(o.tenant, id, named(p), text(p, "acceptance"));
    return r as unknown as PendingParams;
  }

  /** The other account of a recorded confirmation, for the page that shows it. */
  otherAccount(tenant: TenantId, p: RecordedParams["artifact.share_confirm"]) {
    return this.#sharing.otherAccount(tenant, p.artifact.id, namedIn(p));
  }
}

const namedIn = (p: RecordedParams["artifact.share_confirm"]): ShareOrInvitation =>
  "share" in p ? { share: p.share } : { invitation: p.invitation };

/** A recorded one's parameters, as the operation takes them. */
export function recordedSharing(
  operation: AskedSharing,
  params: PendingParams,
): Readonly<Record<string, unknown>> {
  if (operation === "artifact.share_invite") {
    const p = params as unknown as RecordedParams["artifact.share_invite"];
    return { id: p.artifact.id };
  }
  const p = params as unknown as RecordedParams["artifact.share_confirm"];
  return { id: p.artifact.id, ...namedIn(p), acceptance: p.acceptance };
}
