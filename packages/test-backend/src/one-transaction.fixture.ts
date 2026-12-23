// A control database as the server's is on PostgreSQL (store-postgres's control-database.ts): one
// connection, one transaction at a time. There, a transaction asked for inside another waits for it
// while it waits for this one, for good; here it is refused at once, so a test says so.

import { AsyncLocalStorage } from "node:async_hooks";
import type { ReadTx, Tx } from "@fluxvita/saveslot-kernel";

interface Db {
  read<T>(fn: (tx: ReadTx) => Promise<T>): Promise<T>;
  write<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
}

/** `db`, a transaction begun inside one of its own refused (`nested()`, how many were); `open()`, those open now. */
export function oneTransaction(db: Db): Db & { nested(): number; open(): number } {
  const within = new AsyncLocalStorage<true>();
  let nested = 0;
  let open = 0;
  const alone = <T>(run: () => Promise<T>): Promise<T> => {
    if (within.getStore() === true) {
      nested++;
      return Promise.reject(new Error("a control database transaction inside another"));
    }
    open++;
    return within.run(true, run).finally(() => {
      open--;
    });
  };
  return {
    read: (fn) => alone(() => db.read(fn)),
    write: (fn) => alone(() => db.write(fn)),
    nested: () => nested,
    open: () => open,
  };
}
