// How the service log names a deletion registry the log is behind (03-deletion «The deletion
// register: restoring a backup does not bring deletions back»).

/**
 * What the service log names of a deletion registry the log cannot have reached, for a tenant that
 * does not open (`log_behind_deletion_registry`) and for a deletion's confirmation or cancellation
 * refused in one that is open (`deletion_registry_mismatch`): each deletion with the registry's state and the log's and its kind, as `pi_…:registry/log:privacy`, or
 * `pi_…:registry/log:slot:sl_…` for a whole slot's deletion, comma-separated. IDs, states and kinds
 * only: no slot name.
 */
export function mismatchesOf(r: {
  readonly mismatches?: readonly {
    deletion: string;
    registry: string;
    log: string;
    kind: string;
    slotId?: string;
  }[];
}): Record<string, string> {
  if (r.mismatches === undefined || r.mismatches.length === 0) return {};
  return {
    deletions: r.mismatches
      .map(
        (m) =>
          `${m.deletion}:${m.registry}/${m.log}:${m.kind}${m.slotId !== undefined ? `:${m.slotId}` : ""}`,
      )
      .join(","),
  };
}
