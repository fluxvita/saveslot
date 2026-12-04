// The in-place upgrade of a storage format (02-architecture §8 «格式版本、导出、导入与恢复»;
// docs/zh-CN/process/decisions/data-compatibility.md): a store written by a released version is
// opened by any later one, its format upgraded where it is, one step at a time. The steps are here,
// in the kernel; the backends run them when they open a store, each step in a transaction of its
// own whose last statement sets the format, so that a store is never between two formats.

import type { Tx } from "./ports.ts";

/** The backend a step runs on: a step may differ by it (02-architecture §8 «升级机制»). */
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
 * A step refused by the guard, or one that found itself on the wrong backend: a fault of this
 * version, not the database's. It carries no SQLSTATE (02-architecture §8 «失败»).
 */
export class UpgradeStepError extends Error {
  override readonly name = "UpgradeStepError";
}

/**
 * The oldest format a released version wrote (0.1.0's): stores of it and later are upgraded; older
 * ones are development formats, refused (`format_too_old`).
 */
export const OLDEST_UPGRADABLE_FORMAT = 5;

/** The steps, from OLDEST_UPGRADABLE_FORMAT to the kernel's format: none while that is 5. */
export const UPGRADE_STEPS: readonly UpgradeStep[] = [];

/**
 * The words a statement begins with, upper-cased: whitespace, `--` comments and block comments
 * (nested, as PostgreSQL reads them) before them skipped. Only the start of the one statement a
 * call carries is read: the database refuses a second statement after it.
 */
function leadingWords(sql: string, n: number): string[] {
  let i = 0;
  for (;;) {
    while (i < sql.length && /\s/.test(sql[i] as string)) i++;
    if (sql.startsWith("--", i)) {
      const end = sql.indexOf("\n", i);
      i = end === -1 ? sql.length : end + 1;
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
 * Why a step's statement is refused before it is sent, or undefined: it controls the transaction
 * (it would end it, or leave part of the step committed when the rest fails), or it changes the
 * session (what it sets would last past the step, after the session settings were checked at
 * open). `SET LOCAL` and `SET CONSTRAINTS` last only for the transaction and are let through.
 */
export function refusedStatement(sql: string): string | undefined {
  const [a = "", b = ""] = leadingWords(sql, 2);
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

/** The transaction a statement ran in: its ID once it has one, and when it began. */
interface Identity {
  readonly xid: string | null;
  readonly began: string;
}

const IDENTITY =
  "SELECT pg_current_xact_id_if_assigned()::text AS xid, transaction_timestamp()::text AS began";

async function identity(tx: UpgradeTx): Promise<Identity> {
  const r = await tx.query<{ xid: string | null; began: string }>(IDENTITY);
  const row = r.rows[0];
  if (row === undefined) throw new Error("no row from the transaction's identity");
  return { xid: row.xid, began: row.began };
}

/**
 * `tx` for the step from `from`: each statement refused before it is sent when `refusedStatement`
 * says so, and after it is sent, the transaction checked to be still the one the step began in
 * (began at the same moment; its ID, once given, the same). A statement that ended it anyway is
 * caught there and the step fails; what it committed stays, which is why the check before it runs.
 */
export function guardedTx(tx: UpgradeTx, from: number, start: Identity): UpgradeTx {
  let xid = start.xid;
  return {
    query: async (sql, params) => {
      const why = refusedStatement(sql);
      if (why !== undefined)
        throw new UpgradeStepError(`the step from format ${from} sent a refused statement: ${why}`);
      const r = await tx.query(sql, params);
      const now = await identity(tx);
      if (now.began !== start.began || (xid !== null && now.xid !== xid))
        throw new UpgradeStepError(`the step from format ${from} left its transaction`);
      xid = now.xid;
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
  steps: readonly UpgradeStep[] = UPGRADE_STEPS,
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
  const start = await identity(tx);
  await step.run(guardedTx(tx, step.from, start), ctx);
}
