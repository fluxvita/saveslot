// The database connector-core keeps its own state in: what connectors reported, their
// connections, and the subscriptions of slots. The host hands one over; connector-core only needs
// to run SQL on it and to group statements in a transaction. Both backends it is used with,
// PostgreSQL and PGlite, take the same SQL, so there is one set of statements.

/** Runs one statement. */
export interface Queryable {
  query<R = Record<string, unknown>>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ rows: R[] }>;
}

/** A database: statements, and transactions of them. */
export interface CoreDatabase extends Queryable {
  /** Runs `fn` in one transaction: committed when it resolves, rolled back when it rejects. */
  transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
}

/** The parts of a PGlite instance used here (`@electric-sql/pglite`). */
export interface PgliteLike {
  query<R>(sql: string, params?: unknown[]): Promise<{ rows: R[] }>;
  transaction<T>(
    fn: (tx: { query<R>(sql: string, params?: unknown[]): Promise<{ rows: R[] }> }) => Promise<T>,
  ): Promise<T>;
}

/** A PGlite instance as a `CoreDatabase`: for a single-user deployment, kept in a local directory. */
export function pgliteDatabase(db: PgliteLike): CoreDatabase {
  return {
    query: <R>(sql: string, params: readonly unknown[] = []) => db.query<R>(sql, [...params]),
    transaction: (fn) =>
      db.transaction((tx) =>
        fn({
          query: <R>(sql: string, params: readonly unknown[] = []) => tx.query<R>(sql, [...params]),
        }),
      ),
  };
}

/** The parts of a `pg` pool used here. */
export interface PgPoolLike {
  query<R>(sql: string, params?: unknown[]): Promise<{ rows: R[] }>;
  connect(): Promise<{
    query<R>(sql: string, params?: unknown[]): Promise<{ rows: R[] }>;
    release(err?: Error | boolean): void;
  }>;
}

/** A `pg` pool as a `CoreDatabase`. */
export function pgPoolDatabase(pool: PgPoolLike): CoreDatabase {
  return {
    query: <R>(sql: string, params: readonly unknown[] = []) => pool.query<R>(sql, [...params]),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        const result = await fn({
          query: <R>(sql: string, params: readonly unknown[] = []) =>
            client.query<R>(sql, [...params]),
        });
        await client.query("commit");
        client.release();
        return result;
      } catch (err) {
        await client.query("rollback").catch(() => {});
        client.release(true);
        throw err;
      }
    },
  };
}
