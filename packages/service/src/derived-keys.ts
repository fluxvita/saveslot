/**
 * Keys derived for one use (`CursorKeys.derive`, ./cursor.ts): by key ID, `current` the one to sign
 * with. Apart from it, so that what only takes such keys does not reach the local tenant.
 */
export interface DerivedKeys {
  readonly current: string;
  readonly byId: ReadonlyMap<string, Buffer>;
}
