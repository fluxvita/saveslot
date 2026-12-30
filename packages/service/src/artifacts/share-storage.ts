// Shares in application-layer storage (12-artifacts/06-sharing «6. Where it is stored», table
// `artifact_shares`), in a transaction that uses it (`withAppStorage`). A share holds no user ID
// and no name of the other account: the control database's index does.

import { APP_SCHEMA, type AppTx } from "../app-storage.ts";

const S = APP_SCHEMA;

/** At most this many shares in force for one Artifact (06-sharing «1. Adding a person, and opening the link»). */
export const SHARES_MAX = 20;
/** How long a withdrawn share is kept, so that a confirmation sent again is refused (§5). */
export const WITHDRAWN_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

export interface StoredShare {
  readonly id: string;
  readonly artifact: string;
  readonly kind: string;
  readonly viewer: string;
  readonly confirmedBy: string;
  readonly confirmedAt: string;
  readonly hash: string;
  /** What the hash covers; null once the share has ended. */
  readonly content: string | null;
  readonly restores: number;
  readonly withdrawnAt: string | null;
}

interface Row {
  id: string;
  artifact_id: string;
  kind: string;
  viewer: string;
  confirmed_by: string;
  confirmed_at: string;
  hash: string;
  content: string | null;
  restore_count: number | string;
  withdrawn_at: string | null;
}
const shareOf = (r: Row): StoredShare => ({
  id: r.id,
  artifact: r.artifact_id,
  kind: r.kind,
  viewer: r.viewer,
  confirmedBy: r.confirmed_by,
  confirmedAt: r.confirmed_at,
  hash: r.hash,
  content: r.content,
  restores: Number(r.restore_count),
  withdrawnAt: r.withdrawn_at,
});
const COLUMNS = `id, artifact_id, kind, viewer, confirmed_by, confirmed_at, hash, content,
  restore_count, withdrawn_at`;

/**
 * Whether a share gives access at restore count `restores`: not withdrawn, of a kind this version
 * knows, and not made before a restore.
 */
export const inForce = (s: StoredShare, restores: number): boolean =>
  s.withdrawnAt === null && s.kind === "account" && s.restores === restores;

/** The viewer ID of every public share (07-public-links «6. Where it is stored»). */
export const PUBLIC_VIEWER = "public";

/** The same of a public share. */
export const publicInForce = (s: StoredShare, restores: number): boolean =>
  s.withdrawnAt === null && s.kind === "public" && s.restores === restores;

/** The tenant's shares of a kind not withdrawn that were last confirmed before `at`, by ID. */
export async function sharesBefore(
  a: AppTx,
  kind: "account" | "public",
  at: string,
): Promise<readonly { readonly id: string; readonly artifact: string }[]> {
  const r = await a.query<{ id: string; artifact: string }>(
    `SELECT id, artifact_id AS artifact FROM ${S}.artifact_shares
      WHERE kind = $1 AND withdrawn_at IS NULL AND confirmed_at < $2 ORDER BY id`,
    [kind, at],
  );
  return r.rows;
}

/** The Artifacts of those of the public shares `ids` that have not ended. */
export async function publicStanding(
  a: AppTx,
  ids: readonly string[],
): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set();
  const r = await a.query<{ artifact: string }>(
    `SELECT artifact_id AS artifact FROM ${S}.artifact_shares
      WHERE kind = 'public' AND withdrawn_at IS NULL
        AND id IN (SELECT jsonb_array_elements_text($1::jsonb))`,
    [JSON.stringify(ids)],
  );
  return new Set(r.rows.map((x) => x.artifact));
}

/**
 * Holds the Artifact's row until the transaction ends: what makes its public share and what ends
 * one take turns. Whoever ends one asks, holding it, which the link names, and leaves that one;
 * whoever made one, once the link names it, looks again holding it (07-public-links §1).
 */
export const lockArtifact = (a: AppTx, artifact: string) =>
  a.query(`SELECT 1 FROM ${S}.artifacts WHERE id = $1 FOR UPDATE`, [artifact]);

/** Ends the Artifact's public shares its link does not name: all of them, or `only` this one. */
export async function endUnnamed(
  a: AppTx,
  artifact: string,
  o: {
    readonly now: string;
    readonly only?: string;
    /** The public share the link names now. */
    readonly named: () => Promise<string | undefined>;
  },
): Promise<void> {
  await lockArtifact(a, artifact);
  const named = await o.named();
  for (const x of await publicSharesOf(a, artifact))
    if (x.id !== named && (o.only === undefined || x.id === o.only)) await endShare(a, x.id, o.now);
}

/** The hash of the words shown when the public share was last confirmed; none is kept of others. */
export async function wordsOf(a: AppTx, id: string): Promise<string | undefined> {
  const r = await a.query<{ words: string | null }>(
    `SELECT options->>'words' AS words FROM ${S}.artifact_shares WHERE id = $1`,
    [id],
  );
  return r.rows[0]?.words ?? undefined;
}

export async function putWords(a: AppTx, id: string, words: string): Promise<void> {
  await a.query(
    `UPDATE ${S}.artifact_shares SET options = options || jsonb_build_object('words', $2::text)
      WHERE id = $1`,
    [id, words],
  );
}

/** The Artifact's public shares not withdrawn: at most one. */
export async function publicSharesOf(a: AppTx, artifact: string): Promise<StoredShare[]> {
  const r = await a.query<Row>(
    `SELECT ${COLUMNS} FROM ${S}.artifact_shares
      WHERE artifact_id = $1 AND kind = 'public' AND withdrawn_at IS NULL ORDER BY id`,
    [artifact],
  );
  return r.rows.map(shareOf);
}

export async function readShare(a: AppTx, id: string): Promise<StoredShare | undefined> {
  const r = await a.query<Row>(`SELECT ${COLUMNS} FROM ${S}.artifact_shares WHERE id = $1`, [id]);
  return r.rows[0] === undefined ? undefined : shareOf(r.rows[0]);
}

/** The Artifact's shares with named people not withdrawn, in the order they were confirmed. */
export async function sharesOf(a: AppTx, artifact: string): Promise<StoredShare[]> {
  const r = await a.query<Row>(
    `SELECT ${COLUMNS} FROM ${S}.artifact_shares
      WHERE artifact_id = $1 AND kind = 'account' AND withdrawn_at IS NULL
      ORDER BY confirmed_at, id`,
    [artifact],
  );
  return r.rows.map(shareOf);
}

/**
 * How many accounts each of the Artifacts is shared with at restore count `restores` (`inForce`),
 * by the Artifact's ID; one shared with none is left out.
 */
export async function accountsSharedWith(
  a: AppTx,
  artifacts: readonly string[],
  restores: number,
): Promise<ReadonlyMap<string, number>> {
  const r = await a.query<{ artifact_id: string; n: number }>(
    `SELECT artifact_id, count(DISTINCT viewer)::int AS n FROM ${S}.artifact_shares
      WHERE artifact_id = ANY (ARRAY(SELECT jsonb_array_elements_text($1::jsonb))) AND withdrawn_at IS NULL AND kind = 'account'
        AND restore_count = $2
      GROUP BY artifact_id`,
    [JSON.stringify(artifacts), restores],
  );
  return new Map(r.rows.map((x) => [x.artifact_id, Number(x.n)]));
}

/** Writes a share, in force from the commit on. */
export async function insertShare(
  a: AppTx,
  s: Omit<StoredShare, "kind" | "withdrawnAt">,
  kind: "account" | "public" = "account",
  options: Readonly<Record<string, unknown>> = {},
): Promise<void> {
  await a.query(
    `INSERT INTO ${S}.artifact_shares
       (id, artifact_id, kind, viewer, confirmed_by, confirmed_at, hash, content, restore_count, options)
     VALUES ($1, $2, $9, $3, $4, $5, $6, $7, $8, $10::jsonb)`,
    [
      s.id,
      s.artifact,
      s.viewer,
      s.confirmedBy,
      s.confirmedAt,
      s.hash,
      s.content,
      s.restores,
      kind,
      JSON.stringify({ v: 1, ...options }),
    ],
  );
}

/** Records another confirmation of a share: what it covers now. */
export async function reconfirmShare(
  a: AppTx,
  id: string,
  s: Pick<StoredShare, "confirmedBy" | "confirmedAt" | "hash" | "content">,
): Promise<void> {
  await a.query(
    `UPDATE ${S}.artifact_shares SET confirmed_by = $2, confirmed_at = $3, hash = $4, content = $5
      WHERE id = $1 AND withdrawn_at IS NULL`,
    [id, s.confirmedBy, s.confirmedAt, s.hash, s.content],
  );
}

/**
 * Ends a share: the instant kept, what it covered cleared. Ending one again changes nothing, and
 * one that is not there is no error (06-sharing «1. Adding a person, and opening the link»).
 */
export async function endShare(a: AppTx, id: string, at: string): Promise<void> {
  await a.query(
    `UPDATE ${S}.artifact_shares SET withdrawn_at = $2, content = NULL
      WHERE id = $1 AND withdrawn_at IS NULL`,
    [id, at],
  );
}

/** Deletes the shares withdrawn longer ago than they are kept. */
export async function deleteOldShares(a: AppTx, now: string): Promise<void> {
  // Canonical instants (`toISOString()`): their order as text is their order in time.
  await a.query(`DELETE FROM ${S}.artifact_shares WHERE withdrawn_at <= $1`, [
    new Date(Date.parse(now) - WITHDRAWN_KEPT_MS).toISOString(),
  ]);
}
