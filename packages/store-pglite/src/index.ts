// PGlite storage backend for the saveslot kernel (02-architecture §7, §8).
export {
  type BeforeUpgrade,
  PGDATA_DIR,
  PgliteBackend,
  type PgliteBackendOptions,
  PgliteTenantStore,
  type UpgradeAhead,
} from "./backend.ts";
export { type ErrorCode, PgliteStoreError } from "./errors.ts";
export {
  checkLockAvailable,
  type DirLock,
  type DirLockHandle,
  LOCK_FILE,
  osFileLock,
} from "./lock.ts";
export { OWNER_FILE } from "./owner.ts";
export type { Durability, HostSyncStats, StrayFiles } from "./protocol.ts";
