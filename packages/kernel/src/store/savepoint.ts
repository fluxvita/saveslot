// A statement that failed aborts its transaction, and going back to a savepoint takes it on again
// (PostgreSQL). A backend refuses to commit a transaction with a failed statement; one gone back over
// is no longer that, and by this it knows.

const BACK =
  /^\s*ROLLBACK\s+(?:(?:WORK|TRANSACTION)\s+)?TO\s+(?:SAVEPOINT\s+)?[a-z_][a-z0-9_]*\s*;?\s*$/i;

/**
 * Whether `sql` is that one statement. Done by the database, all that failed in the transaction
 * failed after the savepoint: before it, the savepoint could not have been set.
 */
export const goesBackToSavepoint = (sql: string): boolean => BACK.test(sql);
