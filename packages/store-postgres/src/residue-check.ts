// The check after the residue clean-up (02-architecture §7 «成功判据»): the count of rows of
// pg_statistic dead but not yet removable, as `VACUUM (VERBOSE) pg_statistic` reports it.

/**
 * The count its reports give, added: one for pg_statistic and one for its TOAST table, where wide
 * statistics (most common values, histograms) are kept. Undefined when it gives none.
 */
export function deadNotRemovable(notices: readonly string[]): number | undefined {
  const counts = [...notices.join("\n").matchAll(/(\d+) are dead but not yet removable/g)].map(
    (m) => Number(m[1]),
  );
  return counts.length === 0 ? undefined : counts.reduce((a, b) => a + b, 0);
}

/**
 * The first warning of a relation skipped for want of a grant: PostgreSQL does not refuse a VACUUM
 * or ANALYZE of a relation the role may not process, it warns and goes on. PostgreSQL 18 words it
 * `permission denied to vacuum "…", skipping it` (and `analyze`); earlier versions `skipping "…"`
 * or `skipping vacuum of "…"`.
 */
export function skipWarning(notices: readonly string[]): string | undefined {
  return notices.find((n) => /^(?:permission denied to (?:vacuum|analyze) "|skipping )/.test(n));
}
