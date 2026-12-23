// The linked tables a schema draft adds or re-points (docs/zh-CN/spec/03-data-model/
// 07-schema-evolution.md «Changes to linked tables»; 02-architecture.md §4 «A provider of linked tables»): found in
// the draft as it was sent, before the write transaction; the submitter's range checked for them;
// their targets resolved with the providers once. A linked table listed as the slot has it (the
// same provider and target), as `catalog` gives it, is no change and not resolved again, so a draft
// that only adds a base table does not depend on the provider being there.
//
// The draft's form is not checked here: what is not a table with a `link` of two strings is left
// to the compiler, which refuses it.

import {
  type CompiledSchema,
  principalKind,
  type TenantId,
} from "@fluxvita/saveslot-contract-core";
import { fold } from "../apply/index.ts";
import {
  type LinkedCaller,
  type LinkedProviders,
  type LinkedResolution,
  LinkedResolutionMalformed,
  type LinkToResolve,
  resolveLinks,
} from "../linked/index.ts";
import type { Visibility } from "../read/index.ts";
import { linkedResolutionProblem } from "../schema/index.ts";
import { isObject, SchemaDraftError } from "./schema-common.ts";

/**
 * The linked tables of `document` to resolve: each a table of `kind: "linked"` whose `link` names a
 * provider and a target, unless `current` has it (by its `id`, else its name) with the same ones.
 */
export function linksToResolve(
  document: unknown,
  current: CompiledSchema | undefined,
): LinkToResolve[] {
  if (!isObject(document) || !Array.isArray(document["tables"])) return [];
  const out: LinkToResolve[] = [];
  document["tables"].forEach((t, i) => {
    if (!isObject(t) || t["kind"] !== "linked" || !isObject(t["link"])) return;
    const { provider, target } = t["link"];
    if (typeof provider !== "string" || typeof target !== "string") return;
    const id = t["id"];
    const name = t["name"];
    const was = current?.tables.find((x) =>
      typeof id === "string"
        ? x.id === id
        : typeof name === "string" && fold(x.name) === fold(name),
    );
    // Another kind of table made linked is not in this version: the compiler says so, and the
    // provider is not asked for it.
    if (was !== undefined && was.kind !== "linked") return;
    // Unchanged is not resolved again, unless the draft asks to (`refresh`, 07 «Resolving again»).
    if (
      was?.kind === "linked" &&
      was.link.provider === provider &&
      was.link.target === target &&
      t["link"]["refresh"] !== true
    )
      return;
    // Its provider the one registered (a refresh, a re-point under it): not the draft's own name.
    out.push({
      path: `tables/${i}`,
      provider,
      target,
      ...(was?.kind === "linked" && was.link.provider === provider ? { registered: true } : {}),
    });
  });
  return out;
}

/**
 * Whether `document` adds or re-points a linked table, as the range check reads it (07 «外部只读表的
 * 改动» «Who may add, drop or re-point»: before compiling, whatever else is wrong with the draft): an entry of
 * `kind: "linked"` that the slot does not have as it is, its `link` well formed or not, another
 * kind of table made linked included.
 */
export function addsOrRepointsLinked(
  document: unknown,
  current: CompiledSchema | undefined,
): boolean {
  if (!isObject(document) || !Array.isArray(document["tables"])) return false;
  return document["tables"].some((t) => {
    if (!isObject(t) || t["kind"] !== "linked") return false;
    const id = t["id"];
    const name = t["name"];
    const was = current?.tables.find((x) =>
      typeof id === "string"
        ? x.id === id
        : typeof name === "string" && fold(x.name) === fold(name),
    );
    if (was?.kind !== "linked") return true;
    const link = t["link"];
    return (
      !isObject(link) ||
      link["provider"] !== was.link.provider ||
      link["target"] !== was.link.target ||
      link["refresh"] === true
    );
  });
}

/**
 * Who submits, as a provider is told: a user session or a connection, and its range. The provider
 * gives a user session everything, so whoever is not the user is told as a connection. Not judged
 * by `isRestricted`, which does not hold `system`: it is not to be given what the user is.
 */
export function callerOf(actor: string, visibility: Visibility): LinkedCaller {
  return {
    principal: actor as LinkedCaller["principal"],
    kind: principalKind(actor) === "user" ? "user" : "connection",
    allSlots: visibility.kind === "all",
  };
}

/**
 * The resolutions of the linked tables `document` adds or re-points, by their path
 * (`tables/<i>`); none when it has none. Throws the contract's error when the submitter's range is
 * limited (`insufficient_scope`, `all_slots`: such a table would widen what it reads) or a target
 * does not resolve.
 */
export async function resolveDraftLinks(o: {
  readonly document: unknown;
  /** The slot's definition now, when the draft changes one the caller can see. */
  readonly current: CompiledSchema | undefined;
  readonly providers: LinkedProviders;
  readonly tenant: TenantId;
  readonly actor: string;
  readonly visibility: Visibility;
}): Promise<ReadonlyMap<string, LinkedResolution>> {
  // The range first, for every draft that adds or re-points one (07 «Who may add, drop or re-point»), a link
  // the compiler would refuse included: a limited submitter learns that before any other fault.
  if (o.visibility.kind !== "all" && addsOrRepointsLinked(o.document, o.current))
    throw new SchemaDraftError(
      "insufficient_scope",
      "adding or re-pointing a linked table needs every slot in range",
      { required_scope: "all_slots" },
    );
  const links = linksToResolve(o.document, o.current);
  if (links.length === 0) return new Map();
  const r = await resolveLinks({
    providers: o.providers,
    tenant: o.tenant,
    caller: callerOf(o.actor, o.visibility),
    links,
    ...(isObject(o.document) && typeof o.document["slot"] === "string"
      ? { slot: o.document["slot"] }
      : {}),
    // Held to the schema document's rules before anything is compiled or logged.
    check: linkedResolutionProblem,
  });
  if (r.ok) return r.resolutions;
  const f = r.failure;
  if (f.code === "unavailable")
    throw new SchemaDraftError("unavailable", `a linked table's provider: ${f.reason}`, {
      reason: f.reason,
      ...(f.reason === "linked_unreachable" ? { retry_after: f.retry_after } : {}),
    });
  throw new SchemaDraftError("validation_failed", "a linked table's link does not resolve", {
    reason: "schema",
    details: f.details.map((d) =>
      d.code === "link_refused"
        ? {
            path: d.path,
            code: d.code,
            provider_reason: d.reason,
            ...(d.truncated ? { provider_reason_truncated: true } : {}),
          }
        : d.code === "link_provider_unknown"
          ? { path: d.path, code: d.code, providers: [...d.providers] }
          : { path: d.path, code: d.code },
    ),
  });
}
