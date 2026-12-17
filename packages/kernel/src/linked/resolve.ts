// Resolving the targets of the linked tables a draft adds or re-points (docs/zh-CN/spec/
// 02-architecture.md §4 «The provider of linked tables»): once, at submission,
// outside the write transaction, before the draft is compiled; the compiler takes the result as
// input and never asks the provider itself, and a confirmation later does not ask again.
//
// Failures as the record names them: no provider configured, `unavailable` `linked_not_configured`;
// a provider by a name the deployment does not configure while it configures another, in a link the
// draft writes itself, `validation_failed` `link_provider_unknown` with the names configured (§11;
// a registered table's provider no longer configured stays `linked_not_configured`, as reading it);
// not reached or not in time, `unavailable` `linked_unreachable` with `retry_after`; the provider
// too old for the call, `unavailable` `linked_unsupported`; a target that does not exist or is not
// this tenant's, `validation_failed` `link_target_not_found`; a rule of the provider's own about the
// submitter, `validation_failed` `link_refused` with the provider's reason (outside text). The first
// `unavailable` stops it; the `validation_failed` details are given for every target together.
//
// A resolution is outside input: one the kernel cannot use (no field, a name twice, a time field
// that is not one of its date or instant fields, a unit or scale missing) is the provider's defect,
// an internal error, not the caller's.

import type { TenantId } from "@fluxvita/saveslot-contract-core";
import type { LinkedCaller, LinkedProviders, LinkedResolution } from "./provider.ts";

/** One target a draft asks for, at `path` (`tables/<i>`). */
export interface LinkToResolve {
  readonly path: string;
  readonly provider: string;
  readonly target: string;
  /**
   * The provider is the one the slot has registered for this table (a refresh, or a re-point under
   * the same provider), not a name the draft writes itself.
   */
  readonly registered?: true;
}

/** A provider's name a draft writes that the deployment does not configure, with those it does. */
export interface LinkProviderUnknown {
  readonly path: string;
  readonly code: "link_provider_unknown";
  readonly providers: readonly string[];
}

/** Why the draft is refused, as the contract gives it. */
export type LinkResolveFailure =
  | {
      readonly code: "unavailable";
      readonly reason: "linked_not_configured" | "linked_unsupported";
    }
  | {
      readonly code: "unavailable";
      readonly reason: "linked_unreachable";
      readonly retry_after: number;
    }
  | {
      readonly code: "validation_failed";
      readonly details: readonly (
        | { readonly path: string; readonly code: "link_target_not_found" }
        | {
            readonly path: string;
            readonly code: "link_refused";
            readonly reason: string;
            readonly truncated: boolean;
          }
        | LinkProviderUnknown
      )[];
    };

export type LinkResolveResult =
  | { readonly ok: true; readonly resolutions: ReadonlyMap<string, LinkedResolution> }
  | { readonly ok: false; readonly failure: LinkResolveFailure };

/** What is wrong with a provider's resolution: a fixed set, for the service log (no outside text). */
export type LinkedProblem =
  | "answer_shape"
  | "provider_error"
  | "key_refused"
  | "no_fields"
  | "too_many_fields"
  | "field_name"
  | "duplicate_field"
  | "field_type"
  | "description"
  | "enum_without_values"
  | "enum_values"
  | "aliases"
  | "quantity_without_unit"
  | "decimal_without_scale"
  | "scale"
  | "time_type"
  | "time_field"
  | "no_structure_version"
  | "structure_version"
  | "default_window";

/** A provider's resolution the kernel cannot use: the provider's defect, an internal error. */
export class LinkedResolutionMalformed extends Error {
  override readonly name = "LinkedResolutionMalformed";
  readonly problem: LinkedProblem;
  constructor(problem: LinkedProblem) {
    // The fixed code only: never the provider's text (02 «What a provider gives back that the kernel cannot use»).
    super(`the provider's resolution: ${problem}`);
    this.problem = problem;
  }
}

const TIME_TYPES = new Set(["date", "zoned_datetime"]);

/**
 * The longest reason a provider's refusal is passed on with, in code points: outside text, cut
 * there and said to be cut (02-architecture §4 «The provider of linked tables»).
 */
export const PROVIDER_REASON_MAX = 512;

/** `reason` cut to `PROVIDER_REASON_MAX` code points, and whether it was. */
function clipped(reason: string): { readonly reason: string; readonly truncated: boolean } {
  const cps = Array.from(reason);
  return cps.length <= PROVIDER_REASON_MAX
    ? { reason, truncated: false }
    : { reason: cps.slice(0, PROVIDER_REASON_MAX).join(""), truncated: true };
}

/** Throws `LinkedResolutionMalformed` when `r` is not a definition the kernel can compile. */
export function checkResolution(r: LinkedResolution): void {
  const bad = (problem: LinkedProblem) => {
    throw new LinkedResolutionMalformed(problem);
  };
  if (r.fields.length === 0) bad("no_fields");
  const names = new Set<string>();
  for (const f of r.fields) {
    if (f.name === "" || names.has(f.name)) bad("duplicate_field");
    names.add(f.name);
    if (f.type === "enum" && (f.values === undefined || f.values.length === 0))
      bad("enum_without_values");
    if (f.type === "quantity" && f.unit === undefined) bad("quantity_without_unit");
    if ((f.type === "decimal" || f.type === "quantity") && f.scale === undefined)
      bad("decimal_without_scale");
  }
  if (r.time.type === "event") {
    const timeField = r.time.field;
    const t = r.fields.find((f) => f.name === timeField);
    if (t === undefined || !TIME_TYPES.has(t.type)) bad("time_field");
  }
  if (r.structure_version === "") bad("no_structure_version");
  if (
    r.default_window_hours !== undefined &&
    (!Number.isSafeInteger(r.default_window_hours) || r.default_window_hours < 1)
  )
    bad("default_window");
}

/** Resolves every link of a draft with the providers configured, for `caller` of `tenant`. */
export async function resolveLinks(o: {
  readonly providers: LinkedProviders;
  readonly tenant: TenantId;
  readonly caller: LinkedCaller;
  readonly links: readonly LinkToResolve[];
  /** The slot the draft is for: told to the provider, which may refuse by slot. */
  readonly slot?: string;
  /**
   * The check of a resolution, as untyped input: the schema document's rules (the caller's,
   * ops/schema-linked.ts); this module's own `checkResolution` when not given.
   */
  readonly check?: (r: unknown) => LinkedProblem | undefined;
}): Promise<LinkResolveResult> {
  const check =
    o.check ??
    ((r: unknown) => {
      try {
        checkResolution(r as LinkedResolution);
        return undefined;
      } catch (e) {
        if (e instanceof LinkedResolutionMalformed) return e.problem;
        return "answer_shape";
      }
    });
  const resolutions = new Map<string, LinkedResolution>();
  const details: (
    | { path: string; code: "link_target_not_found" }
    | { path: string; code: "link_refused"; reason: string; truncated: boolean }
    | LinkProviderUnknown
  )[] = [];
  for (const l of o.links) {
    const provider = o.providers(l.provider);
    if (provider === undefined) {
      // None configured, or the registered provider gone: the deployment's, not the caller's.
      if (o.providers.names.length === 0 || l.registered === true)
        return { ok: false, failure: { code: "unavailable", reason: "linked_not_configured" } };
      // A name the draft writes that is not configured: the caller's, told the names; not asked.
      details.push({
        path: `${l.path}/link/provider`,
        code: "link_provider_unknown",
        providers: [...o.providers.names],
      });
      continue;
    }
    // A provider that throws, or answers what the port has no outcome for, is at fault: its error
    // is never passed on as it is, its text being outside content (02 «What a provider gives back that the kernel cannot use»).
    let a: Awaited<ReturnType<typeof provider.resolve>>;
    try {
      a = await provider.resolve({
        tenant: o.tenant,
        target: l.target,
        caller: o.caller,
        ...(o.slot !== undefined ? { slot: o.slot } : {}),
      });
    } catch {
      // Anything a provider throws is its defect, and nothing of it travels on: not its message,
      // its stack, its name nor any code it carries (02 «What a provider gives back that the kernel cannot use»). What a
      // provider client has to say about itself (its key refused) is an answer of the port.
      throw new LinkedResolutionMalformed("provider_error");
    }
    const at = `${l.path}/link/target`;
    switch (a?.outcome) {
      case "resolved": {
        const problem = check(a.resolution);
        if (problem !== undefined) throw new LinkedResolutionMalformed(problem);
        resolutions.set(l.path, a.resolution);
        break;
      }
      case "not_found":
        details.push({ path: at, code: "link_target_not_found" });
        break;
      case "refused":
        if (typeof a.reason !== "string") throw new LinkedResolutionMalformed("answer_shape");
        details.push({ path: at, code: "link_refused", ...clipped(a.reason) });
        break;
      case "unreachable":
        return {
          ok: false,
          failure: {
            code: "unavailable",
            reason: "linked_unreachable",
            retry_after: a.retry_after,
          },
        };
      case "unsupported":
        return { ok: false, failure: { code: "unavailable", reason: "linked_unsupported" } };
      case "key_refused":
        throw new LinkedResolutionMalformed("key_refused");
      case "answer_shape":
        throw new LinkedResolutionMalformed("answer_shape");
      default:
        throw new LinkedResolutionMalformed("answer_shape");
    }
  }
  if (details.length > 0) return { ok: false, failure: { code: "validation_failed", details } };
  return { ok: true, resolutions };
}
