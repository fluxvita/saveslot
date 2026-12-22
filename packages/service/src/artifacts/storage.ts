// Reading Artifacts from application-layer storage (02-architecture §8 «Application-layer
// storage»; its tables are app-storage.ts's), in a transaction that uses it (`withAppStorage`).
// The revision token joins the revision number with the tenant's restore count
// (12-artifacts/04-lifecycle §1): a token got before a restore never matches after it.

import { APP_SCHEMA, type AppTx } from "../app-storage.ts";

const S = APP_SCHEMA;

export type StoredHealth = "ok" | "broken" | "source_removed";

/** Ordered direct references by query, each pair a slot ID and a table ID. */
export type Bindings = Record<string, [string, string][]>;

/** An Artifact's row and its current revision. */
export interface StoredArtifact {
  readonly sources: string[];
  readonly id: string;
  readonly slot: string;
  readonly rev: number;
  readonly createdBy: string;
  readonly createdAt: string;
  readonly updatedBy: string;
  readonly updatedAt: string;
  readonly health: StoredHealth;
  /** The current revision's Spec, as stored (01-spec-format §1). */
  readonly spec: string;
  /** The current revision's baselines, as stored; null when none. */
  readonly baselines: unknown;
  readonly bindings: Bindings | null;
}

/** One revision. */
export interface StoredRevision {
  readonly rev: number;
  readonly spec: string;
  readonly baselines: unknown;
  readonly bindings: Bindings | null;
  readonly principal: string;
  readonly at: string;
  readonly note: string | null;
}

/** The title a stored Spec has; empty when it has none. */
export const titleOf = (text: string): string => {
  try {
    const t = (JSON.parse(text) as { title?: unknown }).title;
    return typeof t === "string" ? t : "";
  } catch {
    return "";
  }
};

/** The revision token of revision `rev` at restore count `restores`. */
export const revToken = (rev: number, restores: number): string => `${rev}.${restores}`;

export const EXTRA = `COALESCE((SELECT jsonb_agg(e.slot_id ORDER BY e.slot_id) FROM ${S}.artifact_extra_slots e WHERE e.artifact_id = a.id), '[]'::jsonb)`;
export const REFERENCES_SLOT = `(a.slot_id = $1 OR EXISTS (SELECT 1 FROM ${S}.artifact_extra_slots e WHERE e.artifact_id = a.id AND e.slot_id = $1))`;
const ARTIFACT_COLUMNS = `a.id, a.slot_id, a.rev, a.created_by, a.created_at, a.updated_by, a.updated_at,
  a.health, r.spec, r.baselines,r.query_bindings, ${EXTRA} AS extras`;

interface ArtifactRow {
  id: string;
  slot_id: string;
  extras: string[];
  rev: number | string;
  created_by: string;
  created_at: string;
  updated_by: string;
  updated_at: string;
  health: StoredHealth;
  spec: string;
  baselines: unknown;
  query_bindings: Bindings | null;
}

const sourcesOf = (r: Pick<ArtifactRow, "slot_id" | "extras" | "query_bindings">) => {
  const sources = [r.slot_id, ...r.extras];
  if (r.extras.length || r.query_bindings !== null) {
    const bound = new Set(
      Object.values(r.query_bindings ?? {})
        .flat()
        .map(([slot]) => slot),
    );
    if (!r.extras.length || bound.size !== sources.length || !sources.every((id) => bound.has(id)))
      throw new Error("inconsistent Artifact source bindings");
  }
  return sources;
};

const artifactOf = (r: ArtifactRow): StoredArtifact => {
  return {
    id: r.id,
    slot: r.slot_id,
    sources: sourcesOf(r),
    rev: Number(r.rev),
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedBy: r.updated_by,
    updatedAt: r.updated_at,
    health: r.health,
    spec: r.spec,
    baselines: r.baselines,
    bindings: r.query_bindings,
  };
};

/** The Artifact `id` with its current revision; undefined when there is none. */
export async function readArtifact(a: AppTx, id: string): Promise<StoredArtifact | undefined> {
  const r = await a.query<ArtifactRow>(
    `SELECT ${ARTIFACT_COLUMNS} FROM ${S}.artifacts a
       JOIN ${S}.artifact_revisions r ON r.artifact_id = a.id AND r.rev = a.rev
      WHERE a.id = $1`,
    [id],
  );
  const row = r.rows[0];
  return row === undefined ? undefined : artifactOf(row);
}

/**
 * The Artifacts, ordered by ID, after `after` when given, at most `limit`; only those whose slot
 * passes `slots` when given (the slots a connection can see).
 */
interface Filter {
  slots?: readonly string[];
  member?: string;
}
function filters(o: Filter, params: unknown[]) {
  const where: string[] = [];
  if (o.member !== undefined) {
    params.push(o.member);
    where.push(REFERENCES_SLOT);
  }
  if (o.slots !== undefined) {
    const arg = `$${params.push(o.slots)}::text[]`;
    where.push(
      `a.slot_id = ANY(${arg}) AND NOT EXISTS (SELECT 1 FROM ${S}.artifact_extra_slots e WHERE e.artifact_id = a.id AND NOT(e.slot_id = ANY(${arg})))`,
    );
  }
  return where;
}
export async function listArtifacts(
  a: AppTx,
  o: {
    readonly slots?: readonly string[];
    readonly member?: string;
    readonly after?: string;
    readonly limit: number;
  },
): Promise<StoredArtifact[]> {
  const params: unknown[] = [];
  const where = filters(o, params);
  if (o.after !== undefined) {
    params.push(o.after);
    where.push(`a.id > $${params.length}`);
  }
  params.push(o.limit);
  const r = await a.query<ArtifactRow>(
    `SELECT ${ARTIFACT_COLUMNS} FROM ${S}.artifacts a
       JOIN ${S}.artifact_revisions r ON r.artifact_id = a.id AND r.rev = a.rev
      ${where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY a.id LIMIT $${params.length}`,
    params as never,
  );
  return r.rows.map(artifactOf);
}

/** How many Artifacts there are, only those whose slot passes `slots` when given (a page's total). */
export async function countArtifacts(a: AppTx, o: Filter): Promise<number> {
  const params: unknown[] = [];
  const where = filters(o, params);
  const r = await a.query<{ n: string | number }>(
    `SELECT count(*) AS n FROM ${S}.artifacts a ${where.length ? `WHERE ${where.join(" AND ")}` : ""}`,
    params as never,
  );
  return Number(r.rows[0]?.n ?? 0);
}

/** How many revisions an Artifact keeps (a page's total of `artifact.get`'s revisions). */
export async function countRevisions(a: AppTx, id: string): Promise<number> {
  const r = await a.query<{ n: string | number }>(
    `SELECT count(*) AS n FROM ${S}.artifact_revisions WHERE artifact_id = $1`,
    [id] as never,
  );
  return Number(r.rows[0]?.n ?? 0);
}

interface RevisionRow {
  rev: number | string;
  spec: string;
  baselines: unknown;
  query_bindings: Bindings | null;
  principal: string;
  at: string;
  note: string | null;
}
const revisionOf = (r: RevisionRow): StoredRevision => ({
  rev: Number(r.rev),
  spec: r.spec,
  baselines: r.baselines,
  bindings: r.query_bindings,
  principal: r.principal,
  at: r.at,
  note: r.note,
});

/** Revision `rev` of the Artifact; undefined when it was deleted, or never was. */
export async function readRevision(
  a: AppTx,
  id: string,
  rev: number,
): Promise<StoredRevision | undefined> {
  const r = await a.query<RevisionRow>(
    `SELECT rev, spec, baselines, query_bindings, principal, at, note FROM ${S}.artifact_revisions
      WHERE artifact_id = $1 AND rev = $2`,
    [id, rev],
  );
  const row = r.rows[0];
  return row === undefined ? undefined : revisionOf(row);
}

/** The Artifact's revisions, newest first, below `before` when given, at most `limit`. */
export async function revisionsPage(
  a: AppTx,
  id: string,
  o: { readonly before?: number; readonly limit: number },
): Promise<StoredRevision[]> {
  const r = await a.query<RevisionRow>(
    `SELECT rev, spec, baselines, query_bindings, principal, at, note FROM ${S}.artifact_revisions
      WHERE artifact_id = $1 ${o.before !== undefined ? "AND rev < $3" : ""}
      ORDER BY rev DESC LIMIT $2`,
    (o.before !== undefined ? [id, o.limit, o.before] : [id, o.limit]) as never,
  );
  return r.rows.map(revisionOf);
}

/**
 * Writes the Artifact's health, only while `rev` is still its current revision (a compare and
 * set, 04-contract §18 «Health check»): an evaluation of an older revision that ends after an
 * update does not overwrite the newer one's conclusion. Not a change: `updated_*` stay.
 */
export async function writeHealth(
  a: AppTx,
  id: string,
  rev: number,
  health: StoredHealth,
): Promise<boolean> {
  const r = await a.query(
    `UPDATE ${S}.artifacts SET health = $3 WHERE id = $1 AND rev = $2 AND health <> $3 RETURNING id`,
    [id, rev, health],
  );
  return r.rows.length > 0;
}

/** The Artifacts that reference `slot`, by ID: their ID and the title of their current revision. */
export async function artifactsOfSlot(
  a: AppTx,
  slot: string,
): Promise<{ id: string; title: string; sources: string[] }[]> {
  const r = await a.query<
    Pick<ArtifactRow, "id" | "spec" | "slot_id" | "query_bindings" | "extras">
  >(
    `SELECT a.id, r.spec, a.slot_id, r.query_bindings, ${EXTRA} AS extras FROM ${S}.artifacts a
       JOIN ${S}.artifact_revisions r ON r.artifact_id = a.id AND r.rev = a.rev
      WHERE ${REFERENCES_SLOT} ORDER BY a.id`,
    [slot],
  );
  return r.rows.map((x) => ({ id: x.id, title: titleOf(x.spec), sources: sourcesOf(x) }));
}

/**
 * The Artifacts that reference the removed slot `slot`, by ID, their health made `source_removed`
 * (12-artifacts/04-lifecycle §3): their ID and the title of their current revision. Not a change:
 * `updated_*` stay. Running it again gives the same.
 */
export async function markSourceRemoved(
  a: AppTx,
  slot: string,
): Promise<{ id: string; title: string; sources: string[] }[]> {
  await a.query(
    `UPDATE ${S}.artifacts a SET health = 'source_removed' WHERE ${REFERENCES_SLOT} AND health <> 'source_removed'`,
    [slot],
  );
  return artifactsOfSlot(a, slot);
}
