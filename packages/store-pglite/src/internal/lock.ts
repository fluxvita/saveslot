// For this repository's own packages only (the entry in package.json is `./internal/lock`): no part of
// what this package promises, and it may change or go in any release.
//
// The home's lock without the storage: neither PGlite nor the kernel is loaded with it.

export { PgliteStoreError } from "../errors.ts";
export { checkLockAvailable, osFileLock } from "../lock.ts";
