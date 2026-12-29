// The database role restricted SQL's statements run as, where a deployment has one (02-architecture
// §8 «Tenant storage»; 03-data-model/11-restricted-sql): it may read the tables a statement can
// name, and nothing else of the tenant's. Noted with the store by its opener, as the role its
// statements run as is (./session-role.ts); none noted, every statement runs as that one.

import type { Tx } from "./ports.ts";

export interface SqlReader {
  readonly role: string;
  /**
   * Told that a statement ran without the role, as the role may not read every table it names
   * (one an older process made): how many of them; undefined when the role itself is gone, or no
   * longer one the session may set.
   */
  readonly onMissing?: (missing: number | undefined) => void;
}

const readers = new WeakMap<object, SqlReader>();

/** Notes the reader of `store`; undefined takes it off. */
export function noteSqlReader(store: object, reader: SqlReader | undefined): void {
  if (reader === undefined) readers.delete(store);
  else readers.set(store, reader);
}

/** The reader noted for `store`, if any. */
export function sqlReaderOf(store: object): SqlReader | undefined {
  return readers.get(store);
}

/** Lets the reader's role read `tables`, made in this transaction, where the store has one. */
export async function letReaderRead(tx: Tx, tables: readonly string[]): Promise<void> {
  if (tables.length > 0) await tx.letReaderRead?.(tables);
}
