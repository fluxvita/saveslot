// The provider of linked tables (docs/zh-CN/process/decisions/linked-tables.md §3, §4; 02-architecture
// §4 `linked`): the kernel asks it to resolve a table's target when a draft adds or re-points one,
// and (in the reads) for the table's rows. The kernel defines the port only and depends on no
// implementation; a deployment gives one by name (`LinkedProviders`), or none.
//
// The kernel reads no clock (K7): an answer is awaited as it comes. Bounding how long that takes
// (5 s at first, 08-open-questions «接口的数值与细则») is the implementation's, which answers
// `unreachable` once it has waited that long.

import type { FieldType, PrincipalId, TenantId } from "@fluxvita/saveslot-contract-core";

/** Who asks: the provider decides by it what it gives (the user sees all, an agent what it may). */
export interface LinkedCaller {
  readonly principal: PrincipalId;
  /** A user session, or a connection (an agent's credential). */
  readonly kind: "user" | "connection";
  /** A connection whose slot range is every slot; a user session is. */
  readonly allSlots: boolean;
}

/** A field of the target as the provider describes it. */
export interface LinkedFieldDescription {
  readonly name: string;
  readonly type: Exclude<FieldType, "ref">;
  readonly description: string;
  /** `enum`: its values. */
  readonly values?: readonly string[];
  /** `quantity`: its unit's code. */
  readonly unit?: string;
  /** `decimal`, `quantity`: digits after the point. */
  readonly scale?: number;
}

/** What the provider resolved a target to: the table's definition as it is now. */
export interface LinkedResolution {
  readonly fields: readonly LinkedFieldDescription[];
  /** An event table's time field (one of `fields`, by name), or a timeless table. */
  readonly time: { readonly type: "event"; readonly field: string } | { readonly type: "none" };
  /** The provider's version of the target's structure. */
  readonly structure_version: string;
  /** Its default read window in days, for a dense table; absent: the kernel's own. */
  readonly default_window_days?: number;
}

/**
 * A provider's answer to a resolution:
 * - `resolved`;
 * - `not_found`: the target does not exist, or is not this tenant's;
 * - `refused`: a rule of the provider's own about the submitter (its `reason` is outside text);
 * - `unreachable`: not answered in time, or not reached (try again later; `retry_after` in seconds);
 * - `unsupported`: the provider does not support this call (an older provider).
 */
export type LinkedResolveAnswer =
  | { readonly outcome: "resolved"; readonly resolution: LinkedResolution }
  | { readonly outcome: "not_found" }
  | { readonly outcome: "refused"; readonly reason: string }
  | { readonly outcome: "unreachable"; readonly retry_after: number }
  | { readonly outcome: "unsupported" };

/** A provider of linked tables. The reads (rows, catalog facts) come with them. */
export interface LinkedProvider {
  resolve(input: {
    readonly tenant: TenantId;
    readonly target: string;
    readonly caller: LinkedCaller;
  }): Promise<LinkedResolveAnswer>;
}

/** The providers a deployment configures, by the name a table's `link.provider` gives. */
export type LinkedProviders = (name: string) => LinkedProvider | undefined;

/** A deployment with no provider configured. */
export const NO_LINKED_PROVIDERS: LinkedProviders = () => undefined;
