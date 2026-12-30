// The parameters recorded for an operation a person confirms later (docs/spec/13-web-viewer/
// 08-reverification.md «Pending operations»), by operation: written by `askedOperation`, read by
// what shows them and by `runOperation` when it is confirmed.

import type { ShareChanges, SlotId } from "@fluxvita/saveslot-contract";
import type { PolicyState } from "@fluxvita/saveslot-kernel";

/** A slot as recorded: found again by its ID; the name is the one it had, to be shown. */
export interface RecordedSlot {
  readonly id: string;
  readonly name: string;
}
export type RecordedRange = readonly RecordedSlot[] | "all";

/** What is recorded for each operation. */
export interface RecordedParams {
  "connections.issue": {
    readonly v: 1;
    readonly name: string;
    readonly scopes: readonly string[];
    readonly slots: RecordedRange;
  };
  "connections.update": {
    readonly v: 1;
    readonly id: string;
    /** The connection's name, to be shown. */
    readonly name: string;
    readonly slots: RecordedRange;
    /** The range it had: another at the execution is not what was confirmed. */
    readonly from: RecordedRange;
  };
  "policy.set": {
    readonly v: 1;
    readonly slot: RecordedSlot;
    /** What was asked for, as given. */
    readonly set: Readonly<Record<string, unknown>>;
    /** The policy it had, compared as `from` is. */
    readonly policy: PolicyState;
  };
  export: {
    readonly v: 1;
    readonly after_seq?: number;
    readonly include_pending_deletion: boolean;
  };
  /** The two of a version that shared by an invitation: only shown (`isOldSharing`). */
  "artifact.share_invite": RecordedShare;
  /** Who accepted and the short code are not recorded: read when shown. */
  "artifact.share_confirm": RecordedShare & {
    readonly acceptance: string;
    /** Resuming a paused share: what changed since it was confirmed. */
    readonly changes?: ShareChanges;
  } & ({ readonly invitation: string } | { readonly share: string });
}

/** What sharing an Artifact gives, as it was when it was asked for (12-artifacts/06-sharing §8). */
export interface RecordedShare {
  readonly v: 1;
  readonly artifact: { readonly id: string; readonly title: string };
  readonly slot: RecordedSlot;
  /** The columns the other account will see, by query. */
  readonly columns: Readonly<Record<string, readonly string[]>>;
  /** The parameters it can switch. */
  readonly params: readonly string[];
}

/** A recorded slot range, as the kernel takes it. */
export const recordedIds = (r: RecordedRange): readonly SlotId[] | "all" =>
  r === "all" ? r : r.map((s) => s.id as SlotId);

/** The parameters of the export recorded, as `export` takes them. */
export const recordedExport = (p: RecordedParams["export"]): Readonly<Record<string, unknown>> => ({
  ...(p.after_seq === undefined ? {} : { after_seq: p.after_seq }),
  include_pending_deletion: p.include_pending_deletion,
});
