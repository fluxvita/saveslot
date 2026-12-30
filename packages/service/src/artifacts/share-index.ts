// The rows of the control database's index (../artifact-share-index.ts) against the shares in the
// tenants (12-artifacts/06-sharing §6): what each row stands for now, and the ones left over from a
// withdrawal deleted, as they hold the other account's name.

import { type ReadTx, restorePoint, type TenantStore, type Tx } from "@fluxvita/saveslot-kernel";
import { withAppStorage } from "../app-storage.ts";
import {
  clearPublic,
  countRevision,
  dropLinks,
  linkRowSoon,
  linksOf,
  publicNamed,
} from "../artifact-links.ts";
import type { ArtifactShareRows, TenantId, UserId } from "../control-plane.ts";
import { EXPIRED, SETTLED } from "./share-rows.ts";
import {
  endShare,
  endUnnamed,
  inForce,
  publicStanding,
  readShare,
  sharesBefore,
} from "./share-storage.ts";
import { artifactsThere, readArtifact } from "./storage.ts";

/** The control database's transactions: what this needs of `ControlDb` (../server-control-plane.ts). */
interface IndexDb {
  read<T>(fn: (tx: ReadTx) => Promise<T>): Promise<T>;
  write<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

/** Which rows: those of one tenant, or of one of its Artifacts. */
export interface IndexOf {
  readonly tenant: TenantId;
  readonly artifact?: string;
}

export interface IndexedShare {
  readonly share: string;
  /** The account, with its name, when it has claimed the share. */
  readonly user?: UserId;
  readonly accountName?: string;
  /** The address added, in the form addresses are compared in; none of one from before addresses. */
  readonly email?: string;
  readonly addedAt: string;
  /** Nobody claimed it in the days there are for it. */
  readonly expired: boolean;
  readonly tenant: TenantId;
  readonly artifact: string;
  readonly viewer: string;
  readonly restoreCount: number;
  /** Whether it can no longer be of an adding between its two steps. */
  readonly settled: boolean;
  /** Its invitation, from before addresses were added, stopped half way: the scan's to end. */
  readonly halfWay: boolean;
}

/**
 * - `in_force`: the share gives access.
 * - `unfinished`: its share may be about to be written.
 * - `restored`: given once, and made void by a restore of the tenant; it stays until its owner
 *   removes it, or the Artifact is gone.
 */
export type Standing = "in_force" | "unfinished" | "restored";

/**
 * The rows with what their invitations say, in one statement, in the order they were made. Read
 * before the tenant is asked (`standingOf`): the other way round, a share written in between would
 * look left over.
 */
export async function indexedShares(
  db: Pick<IndexDb, "read">,
  of: IndexOf,
): Promise<IndexedShare[]> {
  const r = await db.read((tx) =>
    tx.query<{
      share: string;
      user_id: string | null;
      account_name: string | null;
      email: string | null;
      created_at: string;
      tenant: string;
      artifact: string;
      viewer: string;
      restore_count: unknown;
      expired: boolean;
      settled: boolean;
      half_way: boolean;
    }>(
      `SELECT x.share, x.user_id, x.account_name, x.email, x.created_at, x.tenant, x.artifact,
              x.viewer, x.restore_count, ${EXPIRED} AS expired, ${SETTLED} AS settled,
              (i.id IS NOT NULL AND i.written_at IS NULL) AS half_way
         FROM artifact_share_index x
         LEFT JOIN invitations i
           ON i.tenant = x.tenant AND i.kind = 'artifact' AND i.result_id = x.share
        WHERE x.tenant = $1 AND ($2::text IS NULL OR x.artifact = $2)
        ORDER BY x.created_at, x.share`,
      [of.tenant, of.artifact ?? null],
    ),
  );
  return r.rows.map((x) => ({
    share: x.share,
    ...(x.user_id !== null ? { user: x.user_id as UserId } : {}),
    ...(x.account_name !== null ? { accountName: x.account_name } : {}),
    ...(x.email !== null ? { email: x.email } : {}),
    addedAt: x.created_at,
    tenant: x.tenant as TenantId,
    artifact: x.artifact,
    viewer: x.viewer,
    restoreCount: Number(x.restore_count),
    expired: x.expired,
    settled: x.settled,
    halfWay: x.half_way,
  }));
}

export const artifactShareRows = (db: IndexDb): ArtifactShareRows => ({
  dropArtifact: async (tenant, artifact) => {
    // The Artifact gone, no confirmation can write a share of it any more: every row is left over.
    const rows = await indexedShares(db, { tenant, artifact });
    if (rows.length > 0) await dropRows(db, rows);
    await db.write((tx) => dropLinks(tx, tenant, [artifact]));
  },
  revised: (tenant, artifact) => db.write((tx) => countRevision(tx, { tenant, artifact })),
  publicNamed: (tenant) => db.read((tx) => publicNamed(tx, tenant)),
  tidy: async (tenant, store, role) => {
    await standingOf({ db, role }, store, await indexedShares(db, { tenant }));
    await tidyLinks(db, tenant, store, role);
    await tidyShares(db, store, role);
  },
});

/** How long a public share no link names may be of a publishing in progress (07-public-links §6). */
const PUBLISHING_MS = 15 * 60 * 1000;
/** How long one with a person that has no index row may be of an adding in progress (§6). */
const ADDING_MS = 60 * 60 * 1000;
const before = (ms: number) => new Date(Date.now() - ms).toISOString();

async function tidyLinks(
  db: IndexDb,
  tenant: TenantId,
  store: Pick<TenantStore, "read" | "write">,
  role: string,
): Promise<void> {
  // The links before the Artifacts: one made since is not judged.
  const linked = await db.read((tx) => linksOf(tx, tenant));
  const now = new Date();
  const { gone, ended, old } = await store.read(async (tx) => {
    const { restoreCount } = await restorePoint(tx);
    return withAppStorage(tx, role, async (a) => {
      const there = await artifactsThere(
        a,
        linked.map((l) => l.artifact),
      );
      const standing = await publicStanding(
        a,
        linked.flatMap((l) => l.public?.share ?? []),
      );
      return {
        gone: linked.filter((l) => !there.has(l.artifact)).map((l) => l.artifact),
        // Named, and ended: the control database was put back from before a stop. One from before
        // a restore stays, for the owner to be told.
        ended: linked.flatMap((l) =>
          there.has(l.artifact) && l.public?.restores === restoreCount && !standing.has(l.artifact)
            ? [{ artifact: l.artifact, share: l.public.share }]
            : [],
        ),
        old: await sharesBefore(a, "public", new Date(now.getTime() - PUBLISHING_MS).toISOString()),
      };
    });
  });
  if (gone.length > 0) await db.write((tx) => dropLinks(tx, tenant, gone));
  if (ended.length > 0)
    await db.write(async (tx) => {
      for (const { artifact, share } of ended)
        await clearPublic(tx, { tenant, artifact }, { naming: share });
    });
  const named = new Set(linked.map((l) => l.public?.share));
  for (const { id, artifact } of old) {
    if (named.has(id)) continue;
    await store.write((tx) =>
      withAppStorage(tx, role, (a) =>
        endUnnamed(a, artifact, {
          now: now.toISOString(),
          only: id,
          named: async () => (await linkRowSoon(db, { tenant, artifact }))?.public?.share,
        }),
      ),
    );
  }
}

/** The shares with people that no index row is of: nobody can use them. */
async function tidyShares(
  db: Pick<IndexDb, "read">,
  store: Pick<TenantStore, "read" | "write">,
  role: string,
): Promise<void> {
  const old = await store.read((tx) =>
    withAppStorage(tx, role, (a) => sharesBefore(a, "account", before(ADDING_MS))),
  );
  if (old.length === 0) return;
  // The rows after the shares: a row is written before its share, so none found now is none.
  const r = await db.read((tx) =>
    tx.query<{ share: string }>(
      `SELECT share FROM artifact_share_index
        WHERE share IN (SELECT jsonb_array_elements_text($1::jsonb))`,
      [JSON.stringify(old.map((x) => x.id))],
    ),
  );
  const named = new Set(r.rows.map((x) => x.share));
  const lost = old.filter((x) => !named.has(x.id));
  if (lost.length === 0) return;
  const now = new Date().toISOString();
  await store.write((tx) =>
    withAppStorage(tx, role, async (a) => {
      for (const { id } of lost) await endShare(a, id, now);
    }),
  );
}

const dropRows = (db: Pick<IndexDb, "write">, rows: readonly { readonly share: string }[]) =>
  db.write((tx) =>
    tx.query(
      `DELETE FROM artifact_share_index
         WHERE share IN (SELECT jsonb_array_elements_text($1::jsonb))`,
      [JSON.stringify(rows.map((r) => r.share))],
    ),
  );

/**
 * What each of `rows`, all of the tenant `store` is of, stands for now. Those that stand for
 * nothing are deleted, by their share IDs: a share that ended does not come back under its ID. It
 * fails as the tenant's storage does, with nothing deleted: a row is not judged by a guess.
 */
export async function standingOf(
  d: { readonly db: Pick<IndexDb, "write">; readonly role: string },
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
              : row.halfWay
                ? "unfinished"
                : row.restoreCount < restoreCount
                  ? (await readArtifact(a, row.artifact)) !== undefined
                    ? "restored"
                    : "left_over"
                  : row.settled
                    ? "left_over"
                    : "unfinished",
        });
      }
      return out;
    });
  });
  const over = judged.filter((x) => x.standing === "left_over").map((x) => x.row);
  if (over.length > 0) await dropRows(d.db, over);
  return judged.flatMap(({ row, standing }) =>
    standing === "left_over" ? [] : [{ ...row, standing }],
  );
}
