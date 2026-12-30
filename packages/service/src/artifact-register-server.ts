// The Artifact deletion register in server mode (12-artifacts/04-lifecycle §2): `anchor_artifacts`
// (each tenant's count, the restore count up to which re-deletion has been done) and
// `anchor_artifact_deletions` (its entries) in the control database, format 5. A write commits
// before it returns. Entries are read in the order they were first written.

import type { ReadTx, Tx } from "@fluxvita/saveslot-kernel";
import type { ArtifactRegister, ArtifactRegisterState } from "./artifact-register.ts";

/** The control database's transactions: what this needs of `ControlDb` (./server-control-plane.ts). */
interface RegisterDb {
  read<T>(fn: (tx: ReadTx) => Promise<T>): Promise<T>;
  write<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

/**
 * Counts a change of the tenant's deletion registers, on its anchor's row, in the transaction that
 * makes the change and after it, only when an entry did change (12-artifacts/07-public-links §6). The
 * row is made when it is not there yet, as the anchor store's first write makes it.
 */
export async function countDeletionChange(tx: Tx, tenant: string): Promise<void> {
  await tx.query(
    `INSERT INTO anchors (tenant, high_water, restore_count, deletion_count) VALUES ($1, 0, 0, 1)
       ON CONFLICT (tenant) DO UPDATE SET deletion_count = anchors.deletion_count + 1`,
    [tenant],
  );
}

export function serverArtifactRegister(db: RegisterDb): ArtifactRegister {
  return {
    read: (tenant) =>
      db.read(async (tx): Promise<ArtifactRegisterState> => {
        const n = await tx.query<{ n: string | number }>(
          "SELECT redeleted_up_to AS n FROM anchor_artifacts WHERE tenant = $1",
          [tenant],
        );
        const e = await tx.query<{
          artifact: string;
          at: string;
          attempt: string;
          state: "intent" | "deleted";
        }>(
          `SELECT artifact, at, attempt, state FROM anchor_artifact_deletions
            WHERE tenant = $1 ORDER BY position`,
          [tenant],
        );
        return {
          redeletedUpTo: Number(n.rows[0]?.n ?? 0),
          entries: e.rows.map((r) => ({
            artifact: r.artifact,
            at: r.at,
            attempt: r.attempt,
            state: r.state,
          })),
        };
      }),
    put: (tenant, entry) =>
      db.write(async (tx) => {
        const r = await tx.query(
          `INSERT INTO anchor_artifact_deletions (tenant, artifact, at, attempt, state) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (tenant, artifact) DO UPDATE SET at = EXCLUDED.at, attempt = EXCLUDED.attempt, state = EXCLUDED.state
           WHERE anchor_artifact_deletions.state <> 'deleted' RETURNING artifact`,
          [tenant, entry.artifact, entry.at, entry.attempt, entry.state],
        );
        if (r.rows.length > 0) await countDeletionChange(tx, tenant);
      }),
    remove: (tenant, artifact) =>
      db.write(async (tx) => {
        const r = await tx.query(
          "DELETE FROM anchor_artifact_deletions WHERE tenant = $1 AND artifact = $2 RETURNING artifact",
          [tenant, artifact],
        );
        if (r.rows.length > 0) await countDeletionChange(tx, tenant);
      }),
    correct: (tenant, was, to) =>
      db.write(async (tx) => {
        const r =
          to === undefined
            ? await tx.query(
                `DELETE FROM anchor_artifact_deletions
                  WHERE tenant = $1 AND artifact = $2 AND state = $3 AND at = $4 AND attempt = $5 RETURNING artifact`,
                [tenant, was.artifact, was.state, was.at, was.attempt],
              )
            : await tx.query(
                `UPDATE anchor_artifact_deletions SET state = $5
                  WHERE tenant = $1 AND artifact = $2 AND state = $3 AND at = $4 AND attempt = $6 RETURNING artifact`,
                [tenant, was.artifact, was.state, was.at, to, was.attempt],
              );
        if (r.rows.length > 0) await countDeletionChange(tx, tenant);
        return r.rows.length > 0;
      }),
    setRedeletedUpTo: (tenant, n) =>
      db.write(async (tx) => {
        await tx.query(
          `INSERT INTO anchor_artifacts (tenant, redeleted_up_to) VALUES ($1, $2)
           ON CONFLICT (tenant) DO UPDATE SET redeleted_up_to = GREATEST(anchor_artifacts.redeleted_up_to, EXCLUDED.redeleted_up_to)`,
          [tenant, n],
        );
      }),
  };
}
