// A control database of this version turned back into an older format, for the tests of its
// upgrade (02-architecture §8 «控制面库的升级»): what the later formats added taken out again.

/** What format 4 added: the server generation and a whole tenant's deletion (§9). */
const FORMAT_4 = [
  "DELETE FROM control_meta WHERE key = 'server_generation'",
  `ALTER TABLE tenants ${[
    "deletion",
    "deletion_started_at",
    "deletion_due_at",
    "deletion_prior",
    "deletion_no_meta",
    "deletion_unconfirmed",
    "withdrawn_deletion",
    "withdrawn_at",
  ]
    .map((c) => `DROP COLUMN ${c}`)
    .join(", ")}`,
  "ALTER TABLE tenants DROP CONSTRAINT tenants_state",
  "ALTER TABLE tenants ADD CONSTRAINT tenants_state_check CHECK (state IN ('creating', 'active'))",
  "DROP TABLE deleted_tenants",
  "DROP TABLE tenant_deletion_keys",
];

/** Format 3: one string for `exec`. */
export const AS_CONTROL_FORMAT_3 = [
  ...FORMAT_4,
  "UPDATE control_meta SET value = '3' WHERE key = 'format'",
].join("; ");

/** Format 1, as 0.1.0 made it: one string for `exec`. */
export const AS_CONTROL_FORMAT_1 = [
  ...FORMAT_4,
  "DROP INDEX credentials_grant",
  "ALTER TABLE tenants DROP COLUMN import_holder",
  "UPDATE control_meta SET value = '1' WHERE key = 'format'",
].join("; ");
