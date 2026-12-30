// The link of each Artifact (12-artifacts/07-public-links «1. One link, two ways to open it»,
// «6. Where it is stored»): its row in the control database's `artifact_links`, and its token,
// which no database holds.

import { createHmac } from "node:crypto";
import { type ReadTx, randomCrockford, type TenantStore, type Tx } from "@fluxvita/saveslot-kernel";
import { ContractError } from "./contract-error.ts";
import type { TenantId } from "./control-plane.ts";
import type { DerivedKeys } from "./derived-keys.ts";
import { tokenHash } from "./tokens.ts";

/** The purpose of the keys tokens are computed with (`CursorKeys.derive`). */
export const LINK_PURPOSE = "artifact.link";

/** A token as this service makes them; anything else is of no link. */
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export interface ArtifactLink {
  readonly link: string;
  readonly tenant: TenantId;
  readonly artifact: string;
  readonly tokenHash: string;
  /** The public share the row names, with its restore count; none: only the people added. */
  readonly public?: { readonly share: string; readonly restores: number };
  /** The publication count: a change of the row is made only while it is the one read before. */
  readonly generation: number;
}

interface Row {
  readonly link: string;
  readonly tenant: string;
  readonly artifact: string;
  readonly token_hash: string;
  readonly public_share: string | null;
  readonly public_restore_count: number | string | null;
  readonly generation: number | string;
}
const COLUMNS =
  "link, tenant, artifact, token_hash, public_share, public_restore_count, generation";
const linkOf = (r: Row): ArtifactLink => ({
  link: r.link,
  tenant: r.tenant as TenantId,
  artifact: r.artifact,
  tokenHash: r.token_hash,
  ...(r.public_share !== null
    ? { public: { share: r.public_share, restores: Number(r.public_restore_count) } }
    : {}),
  generation: Number(r.generation),
});

/** The hash a token is found by; undefined when it is not of a token's form. */
export const linkTokenHash = (token: unknown): string | undefined =>
  typeof token === "string" && TOKEN.test(token) ? tokenHash(token) : undefined;

const tokenWith = (key: Buffer, link: string): string =>
  createHmac("sha256", key).update(link, "utf8").digest("base64url");

/** The link's token, by whichever key held made it; undefined when that key is gone. */
export function tokenOf(
  keys: DerivedKeys,
  l: Pick<ArtifactLink, "link" | "tokenHash">,
): string | undefined {
  for (const key of keys.byId.values()) {
    const token = tokenWith(key, l.link);
    if (linkTokenHash(token) === l.tokenHash) return token;
  }
  return undefined;
}

function newLink(keys: DerivedKeys): { readonly link: string; readonly hash: string } {
  const key = keys.byId.get(keys.current);
  if (key === undefined) throw new Error("no current key");
  const link = `pl_${randomCrockford(16)}`;
  return { link, hash: linkTokenHash(tokenWith(key, link)) as string };
}

export async function linkRow(
  tx: ReadTx,
  of: { readonly tenant: TenantId; readonly artifact: string },
): Promise<ArtifactLink | undefined> {
  const r = await tx.query<Row>(
    `SELECT ${COLUMNS} FROM artifact_links WHERE tenant = $1 AND artifact = $2`,
    [of.tenant, of.artifact],
  );
  return r.rows[0] === undefined ? undefined : linkOf(r.rows[0]);
}

/** How long a tenant's transaction waits for the control database, which one slow reader holds up. */
const CONTROL_WAIT_MS = 5_000;

/**
 * What was asked of the control database with the Artifact's row locked in its tenant: every write
 * there of the tenant waits meanwhile, so it is given up (`busy`) once `CONTROL_WAIT_MS` have
 * passed.
 */
export async function controlSoon<T>(asked: Promise<T>, waitMs = CONTROL_WAIT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new ContractError("unavailable", "the control database is slow to answer; try again", {
            reason: "busy",
            retry_after: 1,
          }),
        ),
      waitMs,
    );
  });
  try {
    return await Promise.race([asked, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** The link's row, asked for while the Artifact's row is locked (`controlSoon`). */
export const linkRowSoon = (
  db: Pick<TenantStore, "read">,
  of: { readonly tenant: TenantId; readonly artifact: string },
  waitMs?: number,
): Promise<ArtifactLink | undefined> =>
  controlSoon(
    db.read((tx) => linkRow(tx, of)),
    waitMs,
  );

/**
 * Stops everything public, of every tenant, and voids what is being published; how many were. The
 * shares left in the tenants give nothing, and their cleanup ends them.
 */
export async function clearAllPublic(tx: Tx): Promise<number> {
  const r = await tx.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM artifact_links WHERE public_share IS NOT NULL",
  );
  await tx.query(
    `UPDATE artifact_links
        SET public_share = NULL, public_restore_count = NULL, generation = generation + 1`,
  );
  return Number(r.rows[0]?.n ?? 0);
}

/** The links of the tenant's Artifacts. */
export async function linksOf(tx: ReadTx, tenant: TenantId): Promise<ArtifactLink[]> {
  const r = await tx.query<Row>(
    `SELECT ${COLUMNS} FROM artifact_links WHERE tenant = $1 ORDER BY artifact`,
    [tenant],
  );
  return r.rows.map(linkOf);
}

/**
 * The public shares the links of the tenant's Artifacts name, made since its last restore, by ID.
 * Whether each still stands is its tenant's to tell.
 */
export async function publicNamed(tx: ReadTx, tenant: TenantId): Promise<readonly string[]> {
  const r = await tx.query<{ public_share: string }>(
    `SELECT l.public_share FROM artifact_links l LEFT JOIN anchors a ON a.tenant = l.tenant
      WHERE l.tenant = $1 AND l.public_share IS NOT NULL
        AND l.public_restore_count = COALESCE(a.restore_count, 0)`,
    [tenant],
  );
  return r.rows.map((x) => x.public_share);
}

/** Deletes the links of these Artifacts, which are gone. */
export async function dropLinks(
  tx: Tx,
  tenant: TenantId,
  artifacts: readonly string[],
): Promise<void> {
  await tx.query(
    `DELETE FROM artifact_links WHERE tenant = $1
       AND artifact IN (SELECT jsonb_array_elements_text($2::jsonb))`,
    [tenant, JSON.stringify(artifacts)],
  );
}

/** The Artifact's link, made when it has none. Whether the Artifact is there is the caller's. */
export async function ensureLink(
  tx: Tx,
  keys: DerivedKeys,
  o: { readonly tenant: TenantId; readonly artifact: string; readonly now: string },
): Promise<ArtifactLink> {
  const { link, hash } = newLink(keys);
  await tx.query(
    `INSERT INTO artifact_links (token_hash, link, tenant, artifact, created_at)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (tenant, artifact) DO NOTHING`,
    [hash, link, o.tenant, o.artifact, o.now],
  );
  const row = await linkRow(tx, o);
  if (row === undefined) throw new Error("the link just made is not there");
  return row;
}

/** Gives the Artifact a new link: the old one opens nothing. Who can open it stays. */
export async function resetLink(
  tx: Tx,
  keys: DerivedKeys,
  of: { readonly tenant: TenantId; readonly artifact: string },
): Promise<ArtifactLink | undefined> {
  const { link, hash } = newLink(keys);
  const r = await tx.query<Row>(
    `UPDATE artifact_links SET token_hash = $3, link = $4, generation = generation + 1
      WHERE tenant = $1 AND artifact = $2 RETURNING ${COLUMNS}`,
    [of.tenant, of.artifact, hash, link],
  );
  return r.rows[0] === undefined ? undefined : linkOf(r.rows[0]);
}

/**
 * Names the public share on the link's row, while the row is still as `was`; false when someone
 * stopped, published or reset it since.
 */
export async function namePublic(
  tx: Tx,
  was: Pick<ArtifactLink, "link" | "generation">,
  share: { readonly share: string; readonly restores: number },
): Promise<boolean> {
  const r = await tx.query(
    `UPDATE artifact_links
        SET public_share = $3, public_restore_count = $4, generation = generation + 1
      WHERE link = $1 AND generation = $2 RETURNING link`,
    [was.link, was.generation, share.share, share.restores],
  );
  return r.rows.length > 0;
}

/**
 * Back to only the people added. `naming`: only while the row names this share, which has ended and
 * so never stands again. Without it always, and the count goes up even when nothing is public: a
 * publishing half way is voided.
 */
export async function clearPublic(
  tx: Tx,
  of: { readonly tenant: TenantId; readonly artifact: string },
  o: { readonly naming?: string } = {},
): Promise<void> {
  await tx.query(
    `UPDATE artifact_links
        SET public_share = NULL, public_restore_count = NULL, generation = generation + 1
      WHERE tenant = $1 AND artifact = $2 AND ($3::text IS NULL OR public_share = $3)`,
    [of.tenant, of.artifact, o.naming ?? null],
  );
}

/**
 * A new revision of what is public, saved: the count goes up, so that a result kept from before it
 * is not given again. Nothing is written when nothing is public.
 */
export async function countRevision(
  tx: Tx,
  of: { readonly tenant: TenantId; readonly artifact: string },
): Promise<void> {
  await tx.query(
    `UPDATE artifact_links SET generation = generation + 1
      WHERE tenant = $1 AND artifact = $2 AND public_share IS NOT NULL`,
    [of.tenant, of.artifact],
  );
}
