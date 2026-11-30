// The check after the residue clean-up (02-architecture §7 «成功判据»): the count of rows of
// pg_statistic dead but not yet removable, as `VACUUM (VERBOSE) pg_statistic` reports it.

/** The count its report gives; undefined when it gives none. */
export function deadNotRemovable(notices: readonly string[]): number | undefined {
  const m = /(\d+) are dead but not yet removable/.exec(notices.join("\n"));
  return m === null ? undefined : Number(m[1]);
}
