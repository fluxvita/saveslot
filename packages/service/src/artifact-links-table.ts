// The control database's table of the Artifacts' links (12-artifacts/07-public-links), added by
// format 8 of the control plane's tables: one link for an Artifact, the same whether it is public or
// only for the people added. The token itself is not stored.

/**
 * Empty when made. `public_share` is the public share in force, empty while only the people added
 * can open the link; whether that share is in force is for the tenant's application-layer storage
 * to say. `generation` goes up by one with each publishing, stop and change of the link.
 */
export const ARTIFACT_LINKS = `CREATE TABLE artifact_links (
  token_hash text PRIMARY KEY,
  link text NOT NULL UNIQUE,
  tenant text NOT NULL REFERENCES tenants (id),
  artifact text NOT NULL,
  public_share text,
  public_restore_count bigint,
  generation bigint NOT NULL DEFAULT 0,
  created_at text NOT NULL,
  UNIQUE (tenant, artifact),
  CONSTRAINT artifact_links_public CHECK ((public_share IS NULL) = (public_restore_count IS NULL))
)`;
