// What a random history may be refused for that is no failure of the kernel's: the scope says that
// this version does not do it yet.

/**
 * What this version does not do yet, of a deletion or its cancellation: the kinds a random
 * history may come to, each with where the scope names it. Not `schema_const`, which no row may be
 * refused for here, nor `row_changes_unlisted`, a row gone wrong.
 */
const NOT_YET: readonly string[] = [
  // 07-scope-v1 «Deletions refused whole in this version» and «Cancellations in this version»: a row
  // written or decided on after a deletion; one a deletion was carried out on. The soak came to these.
  "ops_after_deletion",
  "executed_deletion_on_row",
  // 07-scope-v1 «Deletions refused whole in this version»; not come to so far.
  // An open item, neither a conflict nor awaiting, would be superseded or refreshed.
  "pending_items_touched",
  // The awaiting item the deletion would open is a revert's or a revoke's proposal.
  "awaiting_not_a_write",
  // Candidates or members would go back to an item an earlier deletion superseded or took them from.
  "items_restored",
  // A write awaiting would be a conflict's candidate in the replay.
  "succeeded_as_conflict",
  // There and in 07-scope-v1 «Cancellations in this version»; not come to so far.
  // A restatement would give an (event, target) an index it did not have.
  "item_numbered_anew",
  // 07-scope-v1 «Cancellations in this version»; not come to so far.
  // The cancellation would open an item of its own for a candidate or a member.
  "cancellation_opens_item",
];

/** The kind of such a refusal; undefined where `e` is anything else. */
export const notYet = (e: unknown): string | undefined => {
  const { code, detail } = e as {
    code?: unknown;
    detail?: { reason?: unknown; kind?: unknown };
  };
  const kind = detail?.kind;
  return code === "internal" &&
    detail?.reason === "not_implemented" &&
    typeof kind === "string" &&
    NOT_YET.includes(kind)
    ? kind
    : undefined;
};
