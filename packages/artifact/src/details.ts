// What the checks of this package report: one item per violation, in the shape of the contract's
// `ValidationDetail` (04-contract-types §9), with `path` a JSON pointer into the Spec
// (01-spec-format «Errors»). The contract package lists these codes among its detail codes; this
// package depends on contract-core only (02-architecture §11), so it names its own.

/** The detail codes the checks before the trial run give (01-spec-format «Errors», steps 1 and 2). */
export type SpecDetailCode =
  | "malformed"
  | "out_of_bounds"
  | "duplicate_name"
  | "unknown_reference"
  | "untrusted_marker"
  | "unknown_key"
  | "spec_version"
  | "unknown_block_type"
  | "args_mismatch"
  | "missing_query"
  | "template_query_not_based_on"
  | "patch_test_failed"
  | "patch_path_missing";

export interface SpecDetail {
  /** A JSON pointer into the Spec (`""` for the whole Spec; `/patch/<n>` for a patch operation). */
  path: string;
  code: SpecDetailCode;
  /** `out_of_bounds`: the bounds that apply, written as in `ValidationDetail`. */
  min?: string;
  max?: string;
  /** `duplicate_name` for a name not written as names must be (01-spec-format «Top level»). */
  reason?: "name";
}

/** A save-time warning that needs no query result (01-spec-format «Warnings»). */
export interface SpecWarning {
  code: "query_unused" | "insight_literal_number";
  path: string;
}

/** A JSON pointer from its tokens (RFC 6901: `~` as `~0`, `/` as `~1`). */
export const pointer = (tokens: ReadonlyArray<string | number>): string =>
  tokens.map((t) => `/${String(t).replaceAll("~", "~0").replaceAll("/", "~1")}`).join("");

/** The tokens of a JSON pointer, or `undefined` when it is not one. */
export const tokensOf = (p: string): string[] | undefined => {
  if (p === "") return [];
  if (!p.startsWith("/")) return undefined;
  const raw = p.slice(1).split("/");
  if (raw.some((t) => /~(?![01])/.test(t))) return undefined;
  return raw.map((t) => t.replaceAll("~1", "/").replaceAll("~0", "~"));
};
