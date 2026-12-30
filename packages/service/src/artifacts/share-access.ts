// Calls as the user of an owner's tenant, and what is left of the kind `artifact` of invitations
// (02-architecture §9 «Inviting and confirming»): an Artifact is shared by adding an address
// (12-artifacts/06-sharing §1, ./sharing.ts).

import { createOpsContext, restorePoint } from "@fluxvita/saveslot-kernel";
import { AppStorageUnavailable, withAppStorage } from "../app-storage.ts";
import { ContractError } from "../contract-error.ts";
import type { AccessKind } from "../invitations.ts";
import type { OpenTenant } from "../tenant-pool.ts";
import { CheckIntervals } from "./interval.ts";
import type { TenantCall } from "./reads.ts";
import { withdrawShare } from "./share-owner.ts";
import { dropRow } from "./share-rows.ts";
import { inForce, readShare } from "./share-storage.ts";

export interface ArtifactAccessDeps {
  /** The application-layer role (06-cli §4.1 `SAVESLOT_APP_ROLE`). */
  readonly role: string;
}

/** A call of the tenant's own user, whoever asks: a share is made, compared and run as them. */
export const ownerCall = (
  role: string,
  t: Pick<OpenTenant, "tenant" | "owner" | "store" | "anchor" | "app">,
): TenantCall => ({
  tenant: {
    tenant: t.tenant,
    store: t.store,
    anchor: t.anchor,
    artifacts: {
      mode: "server",
      role,
      intervals: new CheckIntervals(),
      ...(t.app instanceof AppStorageUnavailable ? { unavailable: t.app.reason } : {}),
    },
  },
  ctx: createOpsContext({
    tenant: t.tenant,
    actor: t.owner,
    trigger: null,
    task: null,
    visibility: { kind: "all" },
    idempotency_window: 0,
    idempotency_key_window: 0,
    now: new Date().toISOString(),
    confirmation: null,
  }),
  principal: "user",
});

/** No invitation to an Artifact is sent, accepted or confirmed any more. */
const over = (): never => {
  throw new ContractError("not_in_this_version", "an Artifact is shared by adding an address", {
    reason: "operation",
  });
};

/**
 * What is left of sharing by an invitation, from before addresses were added: the upgrade withdrew
 * the open ones, and those stopped half way of their confirmation are ended by the scan of
 * invitations, for which this says whether the share is there, and ends it.
 */
export function artifactAccess(d: ArtifactAccessDeps): AccessKind {
  return {
    kind: "artifact",
    newResultId: over,
    control: {
      has: async (tx, i) =>
        i.resultId !== undefined &&
        (
          await tx.query("SELECT 1 FROM artifact_share_index WHERE share = $1 AND tenant = $2", [
            i.resultId,
            i.tenant,
          ])
        ).rows.length > 0,
      other: async () => over(),
      put: async () => over(),
      remove: async (tx, i) => {
        if (i.resultId !== undefined) await dropRow(tx, i.tenant, i.resultId);
      },
    },
    tenant: {
      covers: async () => over(),
      state: async (tx, _, share) => {
        const found = await withAppStorage(tx, d.role, (a) => readShare(a, share));
        if (found === undefined) return "absent";
        return inForce(found, (await restorePoint(tx)).restoreCount) ? "valid" : "ended";
      },
      check: async () => over(),
      write: async () => over(),
      end: (t, _, share) => withdrawShare(ownerCall(d.role, t), share),
    },
  };
}
