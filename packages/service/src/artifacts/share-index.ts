// The rows of the control database's index (../artifact-share-index.ts) against the shares in the
// tenants (12-artifacts/06-sharing §6): what each row stands for now, and the ones left over from a
// withdrawal deleted, as they hold the other account's name.

import { type ReadTx, restorePoint, type TenantStore } from "@fluxvita/saveslot-kernel";
import { withAppStorage } from "../app-storage.ts";
import type { TenantId, UserId } from "../control-plane.ts";
import type { ControlDb } from "../server-control-plane.ts";
import { inForce, readShare } from "./share-storage.ts";

/** Which rows: those of one tenant, or of one of its Artifacts, or of one account's. */
export interface IndexOf {
  readonly tenant?: TenantId;
  readonly artifact?: string;
  readonly user?: UserId;
}

export interface IndexedShare {
  readonly share: string;
  readonly user: UserId;
  readonly accountName: string;
  readonly tenant: TenantId;
  readonly artifact: string;
  readonly viewer: string;
  readonly restoreCount: number;
  /**
   * Whether its confirmation is over: its invitation says when the share was written, or is no
   * longer there. One not over is the common flow's to finish or to end.
   */
  readonly settled: boolean;
}

/**
 * - `in_force`: the share gives access.
 * - `unfinished`: its confirmation stopped half way.
 * - `restored`: given once, and made void by a restore of the tenant; it stays until its owner
 *   removes it.
 */
export type Standing = "in_force" | "unfinished" | "restored";

/**
 * The rows with what their invitations say, in one statement, in the order they were made. Read
 * before the tenant is asked (`standingOf`): the other way round, a confirmation that finished in
 * between would make a share just in force look left over.
 */
export async function indexedShares(
  db: Pick<ControlDb, "read">,
  of: IndexOf,
): Promise<IndexedShare[]> {
  const r = await db.read((tx) =>
    tx.query<{
      share: string;
      user_id: string;
      account_name: string;
      tenant: string;
      artifact: string;
      viewer: string;
      restore_count: unknown;
      settled: boolean;
    }>(
      `SELECT x.share, x.user_id, x.account_name, x.tenant, x.artifact, x.viewer, x.restore_count,
              (i.id IS NULL OR i.written_at IS NOT NULL) AS settled
         FROM artifact_share_index x
         LEFT JOIN invitations i
           ON i.tenant = x.tenant AND i.kind = 'artifact' AND i.result_id = x.share
        WHERE ($1::text IS NULL OR x.tenant = $1) AND ($2::text IS NULL OR x.artifact = $2)
          AND ($3::text IS NULL OR x.user_id = $3)
        ORDER BY x.created_at, x.share`,
      [of.tenant ?? null, of.artifact ?? null, of.user ?? null],
    ),
  );
  return r.rows.map((x) => ({
    share: x.share,
    user: x.user_id as UserId,
    accountName: x.account_name,
    tenant: x.tenant as TenantId,
    artifact: x.artifact,
    viewer: x.viewer,
    restoreCount: Number(x.restore_count),
    settled: x.settled,
  }));
}

/**
 * What each of `rows`, all of the tenant `store` is of, stands for now. Those that stand for
 * nothing are deleted, by their share IDs: a share that ended does not come back under its ID. It
 * fails as the tenant's storage does, with nothing deleted: a row is not judged by a guess.
 */
export async function standingOf(
  d: { readonly db: Pick<ControlDb, "write">; readonly role: string },
  store: Pick<TenantStore, "read">,
  rows: readonly IndexedShare[],
): Promise<(IndexedShare & { readonly standing: Standing })[]> {
  if (rows.length === 0) return [];
  const judged = await store.read(async (tx: ReadTx) => {
    const { restoreCount } = await restorePoint(tx);
    return await withAppStorage(tx, d.role, async (a) => {
      const out: { row: IndexedShare; standing: Standing | "left_over" }[] = [];
      for (const row of rows) {
        const share = await readShare(a, row.share);
        out.push({
          row,
          standing:
            share !== undefined && inForce(share, restoreCount)
              ? "in_force"
              : !row.settled
                ? "unfinished"
                : row.restoreCount < restoreCount
                  ? "restored"
                  : "left_over",
        });
      }
      return out;
    });
  });
  const over = judged.filter((x) => x.standing === "left_over").map((x) => x.row.share);
  if (over.length > 0) {
    await d.db.write((tx) =>
      tx.query(
        `DELETE FROM artifact_share_index
           WHERE share IN (SELECT jsonb_array_elements_text($1::jsonb))`,
        [JSON.stringify(over)],
      ),
    );
  }
  return judged.flatMap(({ row, standing }) =>
    standing === "left_over" ? [] : [{ ...row, standing }],
  );
}
