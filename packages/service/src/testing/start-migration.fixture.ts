// The kernel's helper that leaves a schema change confirmed and not yet built, for the tests of the
// packages that do not depend on the kernel (02-architecture §11 «Dependency direction»).

export { startMigrationForTests } from "@fluxvita/saveslot-kernel/testing";
