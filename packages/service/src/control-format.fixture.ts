// A control database of this version turned back into an older format, for the tests of its
// upgrade (02-architecture §8 «The control database's upgrade»): what the later formats added
// taken out again.

/** What format 8 added: shares by email address, the Artifacts' links, the deletion count. */
const FORMAT_8 = [
  "ALTER TABLE anchors DROP COLUMN deletion_count",
  "DROP TABLE artifact_links",
  "DELETE FROM artifact_share_index WHERE user_id IS NULL",
  "DROP INDEX artifact_share_index_email",
  `ALTER TABLE artifact_share_index DROP CONSTRAINT artifact_share_index_whose,
     DROP COLUMN email, DROP COLUMN from_name,
     ALTER COLUMN user_id SET NOT NULL, ALTER COLUMN account_name SET NOT NULL`,
];

/** What format 7 added: the names, the invitations to other accounts, and the index of shares. */
const FORMAT_7 = [
  "DROP TABLE artifact_share_index",
  "DROP TABLE invitations",
  "DROP TABLE principal_names",
  "ALTER TABLE tenants DROP COLUMN name",
];

/** What format 6 added: a whole tenant's deletion (§9), and the entries `intent` in the due-time index. */
const FORMAT_6 = [
  `ALTER TABLE tenants ${[
    "deletion",
    "deletion_started_at",
    "deletion_due_at",
    "deletion_prior",
    "deletion_no_meta",
    "deletion_unconfirmed",
    "deletion_server",
    "deletion_waiting",
    "deletion_declared",
    "withdrawn_deletion",
    "withdrawn_at",
  ]
    .map((c) => `DROP COLUMN ${c}`)
    .join(", ")}`,
  "ALTER TABLE tenants DROP CONSTRAINT tenants_state",
  "ALTER TABLE tenants ADD CONSTRAINT tenants_state_check CHECK (state IN ('creating', 'active'))",
  "DROP TABLE deleted_tenants",
  "DROP TABLE tenant_deletion_keys",
  "DROP INDEX anchor_deletions_due",
  "CREATE INDEX anchor_deletions_due ON anchor_deletions (((entry::jsonb ->> 'dueAt'))) WHERE entry::jsonb ->> 'state' = 'pending'",
];

/** What format 5 added: the Artifact deletion register. */
const FORMAT_5 = ["DROP TABLE anchor_artifact_deletions", "DROP TABLE anchor_artifacts"];

/** What format 4 added: the server generation, the due-time index, the connection state. */
const FORMAT_4 = [
  "DELETE FROM control_meta WHERE key = 'server_generation'",
  "DROP INDEX anchor_deletions_due",
  "DROP TABLE anchor_principals",
];

const as = (format: number, steps: readonly string[]): string =>
  [...steps, `UPDATE control_meta SET value = '${format}' WHERE key = 'format'`].join("; ");

/** Format 7, as 0.7.0 made it: one string for `exec`. */
export const AS_CONTROL_FORMAT_7 = as(7, FORMAT_8);

/** Format 6, as 0.6.0 made it: one string for `exec`. */
export const AS_CONTROL_FORMAT_6 = as(6, [...FORMAT_8, ...FORMAT_7]);

/** Format 5, as 0.5.0 made it: one string for `exec`. */
export const AS_CONTROL_FORMAT_5 = as(5, [...FORMAT_8, ...FORMAT_7, ...FORMAT_6]);

/** Format 4, as 0.4.0 made it: one string for `exec`. */
export const AS_CONTROL_FORMAT_4 = as(4, [...FORMAT_8, ...FORMAT_7, ...FORMAT_6, ...FORMAT_5]);

/** Format 3: one string for `exec`. */
export const AS_CONTROL_FORMAT_3 = as(3, [
  ...FORMAT_8,
  ...FORMAT_7,
  ...FORMAT_6,
  ...FORMAT_5,
  ...FORMAT_4,
]);

/** Format 1, as 0.1.0 made it: one string for `exec`. */
export const AS_CONTROL_FORMAT_1 = as(1, [
  ...FORMAT_8,
  ...FORMAT_7,
  ...FORMAT_6,
  ...FORMAT_5,
  ...FORMAT_4,
  "DROP INDEX credentials_grant",
  "ALTER TABLE tenants DROP COLUMN import_holder",
]);
