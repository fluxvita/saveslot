// Why a derived rule is refused (docs/zh-CN/spec/03-data-model/11-restricted-sql.md «What is reported on rejection»,
// derived rule column). Thrown inside the compiler at the first problem, turned into the result there.

import type { SqlReason } from "@fluxvita/saveslot-contract-core";

/** Reasons, the same values as `sql_rejected`'s (04-contract-types `ValidationDetail.sql_reason`). */
export type { SqlReason };

export type RuleDetailCode =
  | "rule_sql_rejected"
  | "nondeterministic_function"
  | "unit_inference_failed"
  | "cross_slot_ref";

export type RsqlStop =
  | {
      readonly kind: "rejected";
      readonly code: RuleDetailCode;
      readonly reason?: SqlReason;
      /** Byte offset in the rule text, when the problem has a place. */
      readonly loc?: number;
      /** For people: what is wrong, by logical names and node or function names only. */
      readonly message: string;
      readonly suggestion?: string;
      /** The node, function or logical name the problem is at (never a physical name). */
      readonly node?: string;
    }
  /** Outermost level not an aggregate (06 «Refresh scope and admission of writes»). */
  | { readonly kind: "not_in_this_version"; readonly loc?: number; readonly message: string }
  /** In the whitelist, not compiled by this kernel yet. `message` names the construct only: who reports it says that it is not implemented. */
  | { readonly kind: "not_implemented"; readonly loc?: number; readonly message: string };

/** Where restricted SQL is written: a `sql` query (S) or a derived rule (D); the wording follows. */
export type Place = "S" | "D";

const placeName = (p: Place): string => (p === "S" ? "a sql query" : "a derived rule");

export class RsqlError extends Error {
  readonly stop: RsqlStop;
  constructor(stop: RsqlStop) {
    super(stop.message);
    this.name = "RsqlError";
    this.stop = stop;
  }
}

export function reject(
  code: RuleDetailCode,
  reason: SqlReason | undefined,
  loc: number | undefined,
  message: string,
  suggestion?: string,
  node?: string,
): never {
  throw new RsqlError({
    kind: "rejected",
    code,
    ...(reason !== undefined ? { reason } : {}),
    ...(loc !== undefined ? { loc } : {}),
    message,
    ...(suggestion !== undefined ? { suggestion } : {}),
    ...(node !== undefined ? { node } : {}),
  });
}

/** Node or form not in the whitelist. */
export const refuseNode = (loc: number | undefined, what: string, place: Place = "D"): never =>
  reject(
    "rule_sql_rejected",
    "node",
    loc,
    `${what} is not allowed in ${placeName(place)}`,
    undefined,
    what,
  );

/** Refused only because the result is not determined (11 «Determinism»). */
export const refuseNondeterministic = (
  loc: number | undefined,
  reason: "function" | "node",
  what: string,
  suggestion?: string,
  node?: string,
): never =>
  reject(
    "nondeterministic_function",
    reason,
    loc,
    `${what}: its result is not determined by the data`,
    suggestion,
    node ?? what,
  );

export const notYet = (loc: number | undefined, what: string, place: Place = "D"): never => {
  throw new RsqlError({
    kind: "not_implemented",
    ...(loc !== undefined ? { loc } : {}),
    message: `${what} in ${placeName(place)}`,
  });
};
