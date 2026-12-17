// The in-place upgrade of a storage format (02-architecture §8 «Format versions, export, import and restore»;
// docs/zh-CN/process/decisions/data-compatibility.md): a store written by a released version is
// opened by any later one, its format upgraded where it is, one step at a time. The steps are here,
// in the kernel; the backends run them when they open a store, each step in a transaction of its
// own whose last statement sets the format, so that a store is never between two formats.

import type { Tx } from "./ports.ts";

/** The backend a step runs on: a step may differ by it (02-architecture §8 «The upgrade mechanism»). */
export type UpgradeBackend = "pglite" | "postgres";

/** What a step is given besides its transaction. */
export interface UpgradeContext {
  readonly backend: UpgradeBackend;
}

/**
 * The transaction a step runs in. Each `query` sends one statement, by the extended query
 * protocol, so the database itself refuses a second statement in the same text; the backends give
 * no way to send a script.
 */
export type UpgradeTx = Pick<Tx, "query">;

/**
 * One step: a kernel function that turns a store of format `from` into one of format `from + 1`,
 * given the step's transaction. The backend runs it (`runUpgradeStep`), then sets the format, then
 * commits; when it throws, the whole step rolls back (`upgrade_failed`). It must not end the
 * transaction or change the session (`refusedStatement`, `runUpgradeStep`).
 */
export interface UpgradeStep {
  readonly from: number;
  readonly run: (tx: UpgradeTx, ctx: UpgradeContext) => Promise<void>;
}

/**
 * A step of fixed statements, as data: what a test gives a backend in place of the kernel's steps
 * (it crosses to the local mode's DB worker, where a function cannot). `sqlStep` makes it a step;
 * with `backend`, the step throws on another backend.
 */
export interface SqlUpgradeStep {
  readonly from: number;
  readonly statements: readonly string[];
  readonly backend?: UpgradeBackend;
}

/** The step that sends `s.statements` one by one. */
export function sqlStep(s: SqlUpgradeStep): UpgradeStep {
  return {
    from: s.from,
    run: async (tx, ctx) => {
      if (s.backend !== undefined && s.backend !== ctx.backend)
        throw new UpgradeStepError(
          `the step from format ${s.from} is for ${s.backend}, given ${ctx.backend}`,
        );
      for (const st of s.statements) await tx.query(st);
    },
  };
}

/**
 * What a step's proof found different (02-architecture §8 «Failure», «Requirements for the upgrade mechanism»): which kind
 * of thing (`class`, the step's own vocabulary, e.g. ../upgrade/log-tables.ts `LogProofClass`) and
 * at which event (`seq`; null when the difference is not at one event). Never a value.
 */
export interface UpgradeMismatch {
  readonly class: string;
  readonly seq: number | null;
}

/**
 * A step refused by the guard, one that found itself on the wrong backend, or one whose proof that
 * it changed nothing failed (`mismatch`): a fault of this version or of the store, not the
 * database's. It carries no SQLSTATE (02-architecture §8 «Failure»). The backends pass `mismatch` on
 * with their `upgrade_failed`.
 */
export class UpgradeStepError extends Error {
  override readonly name = "UpgradeStepError";
  /** Its own kind, not a SQLSTATE: a backend reports none for it. */
  readonly code = "upgrade_step";
  readonly mismatch: UpgradeMismatch | undefined;

  constructor(message: string, opts: { mismatch?: UpgradeMismatch } = {}) {
    super(message);
    this.mismatch = opts.mismatch;
  }
}

/**
 * The oldest format a released version wrote (0.1.0's): stores of it and later are upgraded; older
 * ones are development formats, refused (`format_too_old`).
 */
export const OLDEST_UPGRADABLE_FORMAT = 5;

/**
 * The words a statement begins with, upper-cased: whitespace, `;` (the grammar drops an empty
 * statement, so `;COMMIT` is a COMMIT), `--` comments (ended by a carriage return or a line feed,
 * as PostgreSQL's scanner ends them) and block comments (nested, as it reads them) before them
 * skipped. Only the start of the one statement a call carries is read: the database refuses a
 * second statement after it.
 */
function leadingWords(sql: string, n: number): string[] {
  let i = 0;
  for (;;) {
    while (i < sql.length && /[\s;]/.test(sql[i] as string)) i++;
    if (sql.startsWith("--", i)) {
      while (i < sql.length && sql[i] !== "\n" && sql[i] !== "\r") i++;
    } else if (sql.startsWith("/*", i)) {
      let depth = 0;
      while (i < sql.length) {
        if (sql.startsWith("/*", i)) {
          depth++;
          i += 2;
        } else if (sql.startsWith("*/", i)) {
          depth--;
          i += 2;
          if (depth === 0) break;
        } else i++;
      }
    } else break;
  }
  return (sql.slice(i).match(/^[A-Za-z_]+(?:\s+[A-Za-z_]+)*/)?.[0] ?? "")
    .split(/\s+/)
    .filter((w) => w !== "")
    .slice(0, n)
    .map((w) => w.toUpperCase());
}

/**
 * Why a step's statement is refused before it is sent, or undefined. Refused: one whose first word
 * cannot be read (nothing is let through on a start this check does not understand); one that
 * controls the transaction (it would end it, or leave part of the step committed when the rest
 * fails); one of the statements that change the session. `SET LOCAL` and `SET CONSTRAINTS` last
 * only for the transaction and are let through. (What else a step leaves on its connection does
 * not reach the opened store: after an upgrade, both backends open the store again.)
 */
export function refusedStatement(sql: string): string | undefined {
  const [a = "", b = ""] = leadingWords(sql, 2);
  if (a === "") return "its first word cannot be read";
  if (
    [
      "BEGIN",
      "START",
      "COMMIT",
      "END",
      "ROLLBACK",
      "ABORT",
      "SAVEPOINT",
      "RELEASE",
      "PREPARE",
    ].includes(a)
  )
    return `${a} controls the transaction`;
  if (a === "SET" && b !== "LOCAL" && b !== "CONSTRAINTS")
    return b === "TRANSACTION" || b === "SESSION"
      ? `SET ${b} controls the transaction or the session`
      : "SET changes the session";
  if (["RESET", "DISCARD"].includes(a)) return `${a} changes the session`;
  return undefined;
}

/** The transaction a statement ran in: its ID, and when it began. */
interface Identity {
  readonly xid: string | null;
  readonly began: string;
}

/**
 * At the step's start, its transaction is given an ID (`pg_current_xact_id`); after each statement
 * the ID it has, if any, is read. A statement that ended the transaction leaves another one, with
 * no ID or another: told apart whatever the clock (PGlite's counts milliseconds, and a
 * transaction begun within the same millisecond has the same start time). The start time is read
 * as well, a second way.
 */
const STARTED = "SELECT pg_current_xact_id()::text AS xid, transaction_timestamp()::text AS began";
const NOW =
  "SELECT pg_current_xact_id_if_assigned()::text AS xid, transaction_timestamp()::text AS began";

async function identity(tx: UpgradeTx, sql: string): Promise<Identity> {
  const r = await tx.query<{ xid: string | null; began: string }>(sql);
  const row = r.rows[0];
  if (row === undefined) throw new Error("no row from the transaction's identity");
  return { xid: row.xid, began: row.began };
}

/**
 * `tx` for the step from `from`: each statement refused before it is sent when `refusedStatement`
 * says so, and after it is sent, the transaction checked to be still the one the step began in
 * (the same ID, given at the start; the same start time). A statement that ended it anyway is
 * caught there and the step fails; what it committed stays, which is why the check before it runs.
 */
export function guardedTx(tx: UpgradeTx, from: number, start: Identity): UpgradeTx {
  return {
    query: async (sql, params) => {
      const why = refusedStatement(sql);
      if (why !== undefined)
        throw new UpgradeStepError(`the step from format ${from} sent a refused statement: ${why}`);
      const r = await tx.query(sql, params);
      const now = await identity(tx, NOW);
      if (now.xid !== start.xid || now.began !== start.began)
        throw new UpgradeStepError(`the step from format ${from} left its transaction`);
      return r as never;
    },
  };
}

/**
 * The steps that take a store of format `from` to format `to`, one after another; an error when a
 * step is missing or given twice: the kernel's own list, so it is a fault of this version.
 */
export function upgradePath(
  from: number,
  to: number,
  steps: readonly UpgradeStep[],
): readonly UpgradeStep[] {
  const path: UpgradeStep[] = [];
  for (let f = from; f < to; f++) {
    const step = steps.filter((s) => s.from === f);
    if (step.length !== 1)
      throw new Error(`upgrade steps: ${step.length} steps from format ${f} (one expected)`);
    path.push(step[0] as UpgradeStep);
  }
  return path;
}

/**
 * Runs `step` in `tx`, its statements guarded (`guardedTx`) against the transaction as it is when
 * the step begins. The backend sets the format after it, in the same transaction, and commits.
 */
export async function runUpgradeStep(
  step: UpgradeStep,
  tx: UpgradeTx,
  ctx: UpgradeContext,
): Promise<void> {
  const start = await identity(tx, STARTED);
  await step.run(guardedTx(tx, step.from, start), ctx);
}
