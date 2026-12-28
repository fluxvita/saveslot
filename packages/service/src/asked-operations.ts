// What a web session's call of one of `PENDING_KINDS` becomes (docs/spec/13-web-viewer/
// 08-reverification.md «Pending operations»): recorded, to be confirmed by a person elsewhere, or
// run now (a rename, a slot range that takes nothing in). Judged as the operation itself would be,
// so that what could not be done is refused at once and never waits; what is recorded names slots by
// ID, their names beside them to be shown.

import type { SlotId } from "@fluxvita/saveslot-contract";
import {
  checkConnectionSlots,
  checkIssue,
  exportOpening,
  policyStateOf,
} from "@fluxvita/saveslot-kernel";
import type { AskedSharing } from "./artifacts/sharing-operations.ts";
import type { ServedTenant } from "./callers.ts";
import type { KernelCall } from "./calls.ts";
import type { ConnectionId } from "./control-plane.ts";
import { connectionUpdateParams, issueParams, slotNames } from "./operations.ts";
import type { PendingKind, PendingParams } from "./pending-operations.ts";
import type { RecordedParams, RecordedRange } from "./recorded-operations.ts";

export type AskedOperation =
  | { readonly run: true }
  | { readonly run: false; readonly params: PendingParams };

/** Refuses what `operation` would refuse; otherwise whether to run it now or what to record. */
export async function askedOperation(
  tenant: ServedTenant,
  operation: Exclude<PendingKind, AskedSharing>,
  call: KernelCall,
): Promise<AskedOperation> {
  const { ctx, params } = call;
  const { store } = tenant;
  const record = <K extends PendingKind>(p: RecordedParams[K]): AskedOperation => ({
    run: false,
    params: p as unknown as PendingParams,
  });
  const range = async (slots: readonly SlotId[] | "all"): Promise<RecordedRange> => {
    if (slots === "all") return slots;
    const names = (await slotNames(tenant)).name;
    // One removed since has no name left: shown by its ID.
    return slots.map((id) => ({ id, name: names.get(id) ?? id }));
  };
  switch (operation) {
    case "connections.issue": {
      const p = await issueParams(tenant, params);
      const r = await checkIssue(store, ctx, p);
      return record<"connections.issue">({
        v: 1,
        name: p.name,
        scopes: r.scopes,
        slots: await range(r.slots),
      });
    }
    case "connections.update": {
      const p = await connectionUpdateParams(tenant, params);
      if (p.slots === undefined) return { run: true };
      const r = await checkConnectionSlots(store, ctx, {
        id: p.id as ConnectionId,
        slots: p.slots,
      });
      if (!r.widens) return { run: true };
      return record<"connections.update">({
        v: 1,
        id: p.id,
        name: r.connection.name,
        slots: await range(r.slots),
        from: await range(r.connection.slots ?? "all"),
      });
    }
    case "policy.set": {
      const { slot, policy } = await policyStateOf(store, ctx, params);
      const { slot: _, ...set } = params;
      return record<"policy.set">({ v: 1, slot, set, policy });
    }
    case "export": {
      // Its parameters read as the export reads them; the first step alone exports nothing.
      const start = await exportOpening(store, ctx, params);
      const after = params["after_seq"];
      return record<"export">({
        v: 1,
        ...(after === undefined ? {} : { after_seq: Number(after) }),
        include_pending_deletion: start.included,
      });
    }
  }
}
