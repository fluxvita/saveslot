// The control database's index of Artifacts shared with named accounts (12-artifacts/06-sharing «6. Where it is stored»),
// added by format 7 with the invitations (./invitation-tables.ts). It finds the tenant, lists what is
// shared with an account, and names that account to the owner; whether there is a share is for the
// application-layer storage of that tenant to say.

import type { Tx } from "@fluxvita/saveslot-kernel";

/**
 * Empty when made. One row for an account and an Artifact: one left from before a restore of the
 * tenant, told by its `restore_count`, stays until its owner takes it off with `artifact.unshare`,
 * or shares the Artifact with the account again, whose row takes its place. When the share was
 * written is on its invitation alone.
 */
export const ARTIFACT_SHARE_INDEX = `CREATE TABLE artifact_share_index (
  share text PRIMARY KEY,
  user_id text NOT NULL,
  account_name text NOT NULL,
  tenant text NOT NULL REFERENCES tenants (id),
  artifact text NOT NULL,
  viewer text NOT NULL,
  restore_count bigint NOT NULL,
  created_at text NOT NULL
);
CREATE INDEX artifact_share_index_user ON artifact_share_index (user_id);
CREATE UNIQUE INDEX artifact_share_index_tenant ON artifact_share_index (tenant, artifact, user_id)`;

/**
 * What format 8 adds to it: a share is given to an email address, and the account is empty until
 * the person first opens it (12-artifacts/06-sharing §1). The address is
 * in the form used for comparing; `from_name` is what that person sees of the owner, masked
 * already. An account and its name are there together, or neither. The same statements where the tables are made and where they upgrade: no table is
 * rewritten.
 */
export const SHARES_BY_EMAIL = `ALTER TABLE artifact_share_index
  ADD COLUMN email text,
  ADD COLUMN from_name text,
  ALTER COLUMN user_id DROP NOT NULL,
  ALTER COLUMN account_name DROP NOT NULL,
  ADD CONSTRAINT artifact_share_index_whose CHECK (
    (user_id IS NOT NULL OR email IS NOT NULL) AND (user_id IS NULL) = (account_name IS NULL));
CREATE UNIQUE INDEX artifact_share_index_email ON artifact_share_index (tenant, artifact, email) WHERE email IS NOT NULL`;

/**
 * What a deleted account or tenant has in the index, deleted: the rows of what is shared with
 * `user`, and of what `tenant` shares, with the links of its Artifacts. Locked first in the order of the share IDs, so that two
 * tenants that share with each other and are deleted at once do not deadlock (02-architecture §12
 * «Lock order»: after the invitations, before the logins).
 */
export async function clearShareIndex(
  tx: Tx,
  of: { readonly user: string; readonly tenant?: string },
): Promise<void> {
  const which = [of.user, of.tenant ?? null];
  await tx.query(
    "SELECT 1 FROM artifact_share_index WHERE user_id = $1 OR tenant = $2 ORDER BY share FOR UPDATE",
    which,
  );
  await tx.query("DELETE FROM artifact_share_index WHERE user_id = $1 OR tenant = $2", which);
  if (of.tenant !== undefined) {
    await tx.query("DELETE FROM artifact_links WHERE tenant = $1", [of.tenant]);
  }
}
