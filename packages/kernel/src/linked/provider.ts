// The provider of linked tables (docs/zh-CN/process/decisions/linked-tables.md §3, §4; 02-architecture
// §4 `linked`): the kernel asks it to resolve a table's target when a draft adds or re-points one,
// and (in the reads) for the table's rows. The kernel defines the port only and depends on no
// implementation; a deployment gives one by name (`LinkedProviders`), or none.
//
// The kernel reads no clock (K7): an answer is awaited as it comes. Bounding how long that takes
// (5 s at first, 08-open-questions «Numeric values and details of the interfaces») is the implementation's, which answers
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
  /** The field's names for people, as a base field's aliases (none: absent). */
  readonly aliases?: readonly string[];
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
  /** Its default read window in whole hours, for a dense table; absent: the kernel's own. */
  readonly default_window_hours?: number;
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
  | LinkedUnreachable
  | LinkedUnsupported
  | LinkedKeyRefused
  | LinkedAnswerShape;

/** Not reached in time, or not at all: try again later (`retry_after` in seconds). */
export interface LinkedUnreachable {
  readonly outcome: "unreachable";
  readonly retry_after: number;
}

/** The provider does not support this call (an older provider). */
export interface LinkedUnsupported {
  readonly outcome: "unsupported";
}

/**
 * The provider refused the deployment's key: its configuration, not the caller's (02 «The credential between the services»).
 * A provider client says so by this answer, never by throwing: anything thrown is the provider's
 * defect (`provider_error`).
 */
export interface LinkedKeyRefused {
  readonly outcome: "key_refused";
}

/**
 * A provider client found the provider's answer not of the interface's shape (an HTTP client
 * reading its body): the provider's defect, said by an answer, never by throwing.
 */
export interface LinkedAnswerShape {
  readonly outcome: "answer_shape";
}

/** A row as the provider gives it: by field name, in the structure version asked for. */
export type LinkedRow = Readonly<Record<string, unknown>>;

/** What the provider left out for the caller, and why (its terms): no value of it. */
export interface LinkedFiltered {
  readonly from?: string;
  readonly to?: string;
  /** The fields withheld from the caller (a source's terms allowing some and not others). */
  readonly fields?: readonly string[];
  /** Outside text, at most 512 code points. */
  readonly reason: string;
  /** The provider's reason was longer and is cut. */
  readonly reason_truncated?: true;
}

/**
 * A provider's answer to a read, in the structure version recorded at resolve (linked-tables
 * decision §3 «Reading by the structure version recorded»):
 * - `rows`: in that version, with what was filtered out for the caller, and whether it was cut;
 * - `structure_unavailable`: that version can no longer be served; the provider's current one;
 * - `target_not_found`: the target is gone (the channel disconnected, say): not retryable;
 * - `unreachable`, `unsupported`.
 */
export type LinkedReadAnswer =
  | {
      readonly outcome: "rows";
      readonly rows: readonly LinkedRow[];
      readonly filtered: readonly LinkedFiltered[];
      /**
       * The range holds more rows than were given: cut at the rows or the bytes asked for. The
       * kernel never gives a cut answer as a complete one.
       */
      readonly truncated?: "rows" | "bytes";
    }
  | { readonly outcome: "structure_unavailable"; readonly current_version: string }
  | { readonly outcome: "target_not_found" }
  | LinkedUnreachable
  | LinkedUnsupported
  | LinkedKeyRefused
  | LinkedAnswerShape;

/** A channel of the account, connected or one it could connect (linked-tables decision §4). */
export interface LinkedChannel {
  readonly channel: string;
  readonly name: string;
  readonly connected: boolean;
  /** Connected: its last sync and whether it failed. */
  readonly last_sync?: string;
  readonly failing?: boolean;
  /** Not connected: where to connect it (the user, in a browser). */
  readonly connect_at?: string;
  /** The tables it can give, by name. */
  readonly tables: readonly string[];
}

/** A channel's table: its definition, and the `target` to add it as a linked table with. */
export interface LinkedChannelTable extends LinkedResolution {
  readonly table: string;
  readonly target: string;
}

/**
 * What the provider tells of one target for `catalog` (02 «Calls and shapes», `catalog`): hints, not data,
 * possibly from its short-lived cache; or that it cannot tell them now (a target it does not have
 * among them).
 */
export type LinkedCatalogEntry =
  | {
      readonly target: string;
      /** Its rows. */
      readonly rows?: number;
      /** The earliest and latest business time, RFC 3339 moments. */
      readonly earliest?: string;
      readonly latest?: string;
    }
  | { readonly target: string; readonly unavailable: true };

/** A provider of linked tables. */
export interface LinkedProvider {
  resolve(input: {
    readonly tenant: TenantId;
    readonly target: string;
    readonly caller: LinkedCaller;
    /** The slot the table is added to, or re-pointed in: the provider may refuse by slot. */
    readonly slot?: string;
  }): Promise<LinkedResolveAnswer>;
  /** A linked table's rows, in the structure version recorded at resolve. */
  read(input: {
    readonly tenant: TenantId;
    readonly target: string;
    readonly structure_version: string;
    readonly caller: LinkedCaller;
    /** The business time range, as instants or dates; absent: none (a timeless table). */
    readonly range?: { readonly from?: string; readonly to?: string };
    readonly fields: readonly string[];
    readonly limits: { readonly rows: number; readonly bytes: number };
  }): Promise<LinkedReadAnswer>;
  /** Catalog facts of some targets, asked once for a `catalog`: one entry a target. */
  catalog(input: {
    readonly tenant: TenantId;
    readonly caller: LinkedCaller;
    readonly targets: readonly { readonly target: string; readonly structure_version: string }[];
  }): Promise<
    | { readonly outcome: "catalog"; readonly entries: readonly LinkedCatalogEntry[] }
    | LinkedUnreachable
    | LinkedUnsupported
    | LinkedKeyRefused
    | LinkedAnswerShape
  >;
  /** The account's channels (manages, reads no data). */
  channels(input: {
    readonly tenant: TenantId;
    readonly caller: LinkedCaller;
  }): Promise<
    | { readonly outcome: "channels"; readonly channels: readonly LinkedChannel[] }
    | LinkedUnreachable
    | LinkedUnsupported
    | LinkedKeyRefused
    | LinkedAnswerShape
  >;
  /** A channel's tables. */
  channelTables(input: {
    readonly tenant: TenantId;
    readonly channel: string;
    readonly caller: LinkedCaller;
  }): Promise<
    | { readonly outcome: "tables"; readonly tables: readonly LinkedChannelTable[] }
    | { readonly outcome: "not_found" }
    | LinkedUnreachable
    | LinkedUnsupported
    | LinkedKeyRefused
    | LinkedAnswerShape
  >;
}

/**
 * The providers a deployment configures, by the name a table's `link.provider` gives, and their
 * names, in code point order: a draft naming another is told them (linked-tables decision §11).
 */
export type LinkedProviders = ((name: string) => LinkedProvider | undefined) & {
  readonly names: readonly string[];
};

/** Two names by their code points (not UTF-16 units, which `<` compares). */
function byCodePoint(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = (x[i]?.codePointAt(0) ?? 0) - (y[i]?.codePointAt(0) ?? 0);
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

/** The providers configured, by name. */
export function linkedProviders(byName: Readonly<Record<string, LinkedProvider>>): LinkedProviders {
  const map = new Map(Object.entries(byName));
  const names = [...map.keys()].sort(byCodePoint);
  return Object.assign((name: string) => map.get(name), { names: Object.freeze(names) });
}

/** A deployment with no provider configured. */
export const NO_LINKED_PROVIDERS: LinkedProviders = linkedProviders({});
