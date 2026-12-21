// What the service calls of the kernel for the operations around a whole slot's deletion
// (04-contract section 17; 04-contract-types §8.8–8.10): cancelling one, its status, the list, and
// which kind of deletion an ID is. The service answers these operations `not_in_this_version`
// (07-scope-v1 §7, `wholeSlotDeletion`) before it would call them; tests give their own.

import {
  cancelSlotDeletion,
  deletionKindOf,
  listSlotDeletions,
  type OpsContext,
  slotDeletionStatus,
} from "@fluxvita/saveslot-kernel";
import type { ServedTenant } from "./callers.ts";

/** The kind of a deletion's ID (`pi_…`): a privacy deletion's item, or a whole slot's. */
export type DeletionKind = "privacy" | "slot";

/** The kernel's operations around a whole slot's deletion, as the service calls them. */
export interface SlotDeletionKernel {
  /** Which kind of deletion `id` is, whoever asks; none when it is no deletion. */
  kindOf(tenant: ServedTenant, ctx: OpsContext, id: string): Promise<DeletionKind | undefined>;
  /** `slots.cancel_deletion`, the parameters checked. */
  cancel(
    tenant: ServedTenant,
    ctx: OpsContext,
    params: { readonly deletion: string },
  ): Promise<unknown>;
  /** `slots.deletion_status`, the parameters checked. */
  status(
    tenant: ServedTenant,
    ctx: OpsContext,
    params: { readonly deletion: string },
  ): Promise<unknown>;
  /** `slots.list_deletions`, the parameters checked, a cursor given as its `position`. */
  list(
    tenant: ServedTenant,
    ctx: OpsContext,
    params: Readonly<Record<string, unknown>>,
  ): Promise<unknown>;
}

/** The kernel's (#168, step 4): a cancellation's register entry goes through the tenant's anchors. */
export const SLOT_DELETION_KERNEL: SlotDeletionKernel = {
  kindOf: (tenant, _ctx, id) => tenant.store.read((tx) => deletionKindOf(tx, id as never)),
  cancel: (tenant, ctx, params) => cancelSlotDeletion(tenant.store, tenant.anchor, ctx, params),
  status: (tenant, ctx, params) =>
    slotDeletionStatus(tenant.store, ctx, {
      ...params,
      ...(tenant.local === true ? { local: true } : {}),
    }),
  list: (tenant, ctx, params) => {
    const { kind: _kind, ...rest } = params;
    return listSlotDeletions(tenant.store, ctx, rest as never);
  },
};
