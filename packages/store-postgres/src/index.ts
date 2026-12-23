// PostgreSQL storage backend for the saveslot kernel (02-architecture §7, §8).
export {
  addressIdentity,
  BUILTIN_LOCALE,
  clusterIdentityOfStore,
  DATABASE_NAME,
  PostgresBackend,
  type PostgresBackendOptions,
  PostgresTenantStore,
  type ResidueGrant,
  type ResidueMode,
  SERVER_MAJOR,
  WRITE_LOCK,
} from "./backend.ts";
export type { PostgresCell } from "./connection.ts";
export { type ControlDatabase, openControlDatabase } from "./control-database.ts";
export {
  checkDiscard,
  type DiscardRequest,
  discardDatabase,
  stagingDatabaseShape,
} from "./discard.ts";
export { type ErrorCode, PostgresStoreError } from "./errors.ts";
export {
  databaseMissing,
  dropTenantDatabases,
  type InstanceResidueGrant,
  instanceResidue,
  noAnswer,
  outOfReach,
  type TenantDrop,
  tenantDatabases,
  tenantDatabasesOn,
} from "./tenant-drop.ts";
