// A transaction's work held to a time in all (`values.repair`, ./repair-values.ts; the check of the
// derived tables, ./check-derived.ts).

import { type SqlValue, sqlStateOf, type Tx } from "../store/ports.ts";

/** Set again once this much of the limit is used: a statement runs at most so much past it. */
const REARM_MS = 1_000;

/**
 * `tx` for at most `ms` in all, each statement within what is left of it (`statement_timeout`).
 * Past it, throws `late`.
 */
export function within(tx: Tx, ms: number, late: Error): Tx {
  const begun = performance.now();
  let armed = Number.POSITIVE_INFINITY;
  const query = async (sql: string, params?: readonly SqlValue[]) => {
    const elapsed = performance.now() - begun;
    const left = Math.floor(ms - elapsed);
    if (left < 1) throw late;
    if (armed - left >= REARM_MS) {
      await tx.query(`SET LOCAL statement_timeout = ${left}`);
      armed = left;
    }
    // Rolling back to a savepoint takes back a setting made after it.
    if (sql.startsWith("ROLLBACK TO")) armed = Number.POSITIVE_INFINITY;
    try {
      return await tx.query(sql, params);
    } catch (e) {
      throw sqlStateOf(e) === "57014" ? late : e;
    }
  };
  return { query: query as Tx["query"], exec: (sql) => tx.exec(sql) };
}
