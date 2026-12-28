// What format 7 of the control plane's tables adds (02-architecture §5, §8 «The control database's
// upgrade»): the names users fill in for themselves, and the invitations to other accounts; and how
// a whole tenant's deletion clears them (§9 «Inviting and confirming»).

import type { Tx } from "@fluxvita/saveslot-kernel";

/** The name the owner fills in for the tenant: no default, so no table is rewritten. */
export const TENANT_NAME_COLUMN = "name text";

/**
 * The columns of what is given, by kind. Those of a row's own kind are all there and the others'
 * empty, which `invitations_given` holds to. A kind added later adds its columns here, and its own
 * step swaps the two named constraints (`invitations_kind`, `invitations_given`) for wider ones.
 */
export const GIVEN_COLUMNS = {
  member: ["member_label", "member_scopes", "member_slots"],
  artifact: ["artifact"],
} as const;

export type InvitationKind = keyof typeof GIVEN_COLUMNS;

const givenByKind = Object.keys(GIVEN_COLUMNS)
  .map((kind) => {
    const columns = Object.entries(GIVEN_COLUMNS).flatMap(([k, cs]) =>
      cs.map((c) => `${c} IS ${k === kind ? "NOT NULL" : "NULL"}`),
    );
    return `(kind = '${kind}' AND ${columns.join(" AND ")})`;
  })
  .join(" OR ");

/** The two tables, both empty: the same statements where the tables are made and where they upgrade. */
export const INVITATION_TABLES = `CREATE TABLE principal_names (
  tenant text NOT NULL REFERENCES tenants (id),
  principal text NOT NULL,
  name text NOT NULL,
  PRIMARY KEY (tenant, principal)
);
CREATE TABLE invitations (
  id text PRIMARY KEY,
  tenant text NOT NULL REFERENCES tenants (id),
  kind text NOT NULL CONSTRAINT invitations_kind CHECK (kind IN ('member', 'artifact')),
  token_hash text NOT NULL UNIQUE,
  sent_by text NOT NULL,
  status text NOT NULL CHECK (status IN ('sent', 'accepted', 'used', 'withdrawn')),
  created_at text NOT NULL,
  expires_at text NOT NULL,
  accepted_by text,
  account_name text,
  result_id text,
  written_at text,
  end_result boolean NOT NULL DEFAULT false,
  ${Object.values(GIVEN_COLUMNS)
    .flat()
    .map((c) => `${c} text`)
    .join(",\n  ")},
  CONSTRAINT invitations_given CHECK (${givenByKind}),
  CONSTRAINT invitations_result CHECK (result_id IS NOT NULL OR (status <> 'used' AND written_at IS NULL AND NOT end_result))
);
CREATE UNIQUE INDEX invitations_result_id ON invitations (tenant, kind, result_id) WHERE result_id IS NOT NULL;
CREATE INDEX invitations_tenant ON invitations (tenant);
CREATE INDEX invitations_accepted_by ON invitations (accepted_by);
CREATE INDEX invitations_expires_at ON invitations (expires_at)`;

/**
 * The invitations a tenant sent and the name its user filled in, deleted: ② of a whole tenant's
 * deletion, and ④ again, where `accepted` names the person whose account goes with it. What that
 * person accepted elsewhere, whatever its status, then names nobody; one whose result was not
 * recorded as written to its tenant is withdrawn, and one with a result ID is marked for the scan to
 * end that result there. Both sorts are locked first, together, in the order of their IDs (§12
 * «Lock order»: after the directory row, before the logins).
 */
export async function clearInvitations(
  tx: Tx,
  tenant: string,
  accepted: string | undefined,
): Promise<void> {
  await tx.query(
    "SELECT 1 FROM invitations WHERE tenant = $1 OR accepted_by = $2 ORDER BY id FOR UPDATE",
    [tenant, accepted ?? null],
  );
  await tx.query("DELETE FROM invitations WHERE tenant = $1", [tenant]);
  await tx.query("DELETE FROM principal_names WHERE tenant = $1", [tenant]);
  if (accepted !== undefined) await forgetAccepter(tx, accepted);
}

/** A person whose account is deleted, out of the invitations they accepted (§9 «Closing the account»). */
export async function forgetAccepter(tx: Tx, user: string): Promise<void> {
  await tx.query("SELECT 1 FROM invitations WHERE accepted_by = $1 ORDER BY id FOR UPDATE", [user]);
  await tx.query(
    `UPDATE invitations SET accepted_by = NULL, account_name = NULL,
       end_result = end_result OR (written_at IS NULL AND result_id IS NOT NULL),
       status = CASE WHEN written_at IS NULL THEN 'withdrawn' ELSE status END
     WHERE accepted_by = $1`,
    [user],
  );
}
