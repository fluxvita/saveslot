// Apart from ./server-tenant.ts, which the package exports whole.

/** Tests only: how long a creation waits for its turn, in place of `CREATION_WAIT_MS`. */
export const creationForTests = { waitMs: undefined as number | undefined };
