// Which open store a read buffer belongs to (02-architecture §7 «Durability of read_log»). The
// service and the daemon hand the kernel a store wrapped in a proxy, while the store's own write
// sees itself: a store gives its own identity under `STORE_IDENTITY`, read through any proxy, so
// that what the kernel keeps for it and what its write flushes are the same.

/** The property a store answers with the object its buffers are kept by. */
export const STORE_IDENTITY: unique symbol = Symbol.for("saveslot.storeIdentity");

/** The object the buffers of `store` are kept by: its own identity, or itself without one. */
export const storeIdentity = (store: object): object =>
  ((store as { [STORE_IDENTITY]?: object })[STORE_IDENTITY] as object | undefined) ?? store;
