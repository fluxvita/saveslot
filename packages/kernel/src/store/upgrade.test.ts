// The upgrade steps: the kernel's list chains from the oldest upgradable format to its own; a
// step's statements go one at a time through a transaction that refuses those controlling the
// transaction or the session, and notices when the transaction is no longer the step's.

import { describe, expect, it } from "vitest";
import { STORAGE_FORMAT_VERSION } from "./format-v1.ts";
import type { SqlValue } from "./ports.ts";
import {
  OLDEST_UPGRADABLE_FORMAT,
  refusedStatement,
  runUpgradeStep,
  sqlStep,
  UPGRADE_STEPS,
  UpgradeStepError,
  type UpgradeTx,
  upgradePath,
} from "./upgrade.ts";

/**
 * A transaction that records the statements it is given and answers the identity queries as
 * PostgreSQL does: the first gives the transaction an ID. A statement matching `end` ends it: the
 * next transaction has no ID, and begins later unless `sameClock` (PGlite's clock counts
 * milliseconds: one begun within the same millisecond has the same start time).
 */
function recording(end?: RegExp, sameClock = false): { tx: UpgradeTx; seen: string[] } {
  const seen: string[] = [];
  let began = 1;
  let xid: string | null = null;
  let next = 100;
  return {
    seen,
    tx: {
      query: async (sql: string, _params?: readonly SqlValue[]) => {
        if (sql.startsWith("SELECT pg_current_xact_id()")) {
          xid ??= String(next++);
          return { rows: [{ xid, began: String(began) }] as never[] };
        }
        if (sql.startsWith("SELECT pg_current_xact_id_if_assigned()"))
          return { rows: [{ xid, began: String(began) }] as never[] };
        seen.push(sql);
        if (end?.test(sql)) {
          xid = null;
          if (!sameClock) began++;
        }
        return { rows: [] };
      },
    },
  };
}

describe("upgrade steps", () => {
  it("the kernel's steps go from the oldest upgradable format to its own, one each", () => {
    expect(upgradePath(OLDEST_UPGRADABLE_FORMAT, STORAGE_FORMAT_VERSION)).toHaveLength(
      STORAGE_FORMAT_VERSION - OLDEST_UPGRADABLE_FORMAT,
    );
    expect(UPGRADE_STEPS.every((s) => s.from >= OLDEST_UPGRADABLE_FORMAT)).toBe(true);
  });

  it("a path is the steps in order; a missing or doubled step is an error", () => {
    const steps = [
      sqlStep({ from: 5, statements: ["A"] }),
      sqlStep({ from: 6, statements: ["B"] }),
    ];
    expect(upgradePath(5, 7, steps)).toEqual(steps);
    expect(upgradePath(6, 7, steps)).toEqual([steps[1]]);
    expect(upgradePath(7, 7, steps)).toEqual([]);
    expect(() => upgradePath(5, 8, steps)).toThrow("0 steps from format 7");
    expect(() => upgradePath(5, 6, [...steps, sqlStep({ from: 5, statements: ["C"] })])).toThrow(
      "2 steps from format 5",
    );
  });

  it("a step is given its backend; a step of statements for one backend throws on the other", async () => {
    const given: string[] = [];
    const step = {
      from: 5,
      run: async (_tx: UpgradeTx, ctx: { backend: string }) => {
        given.push(ctx.backend);
      },
    };
    await runUpgradeStep(step, recording().tx, { backend: "pglite" });
    await runUpgradeStep(step, recording().tx, { backend: "postgres" });
    expect(given).toEqual(["pglite", "postgres"]);
    const r = recording();
    const onlyHere = sqlStep({
      from: 5,
      statements: ["CREATE TABLE a (x int)"],
      backend: "pglite",
    });
    await runUpgradeStep(onlyHere, r.tx, { backend: "pglite" });
    await expect(runUpgradeStep(onlyHere, r.tx, { backend: "postgres" })).rejects.toThrow(
      UpgradeStepError,
    );
    expect(r.seen).toEqual(["CREATE TABLE a (x int)"]);
  });
});

describe("what a step may not send", () => {
  it("statements controlling the transaction or the session are refused before they are sent", async () => {
    for (const sql of [
      "BEGIN",
      "begin isolation level serializable",
      "START  TRANSACTION",
      "COMMIT",
      "commit prepared 'p'",
      "END",
      "ROLLBACK",
      "ROLLBACK TO SAVEPOINT s",
      "ABORT",
      "SAVEPOINT s",
      "RELEASE s",
      "RELEASE SAVEPOINT s",
      "PREPARE TRANSACTION 'p'",
      "PREPARE q AS SELECT 1",
      "SET TRANSACTION ISOLATION LEVEL SERIALIZABLE",
      "SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY",
      "SET search_path = x",
      "SET SESSION search_path = x",
      "set time zone 'UTC'",
      "SET ROLE nobody",
      "RESET ALL",
      "RESET search_path",
      "DISCARD ALL",
      "/* a /* nested */ comment */ COMMIT",
      "-- a comment\n  COMMIT",
      "-- a comment\rCOMMIT",
      ";COMMIT",
      " ; COMMIT AND CHAIN",
      ";PREPARE TRANSACTION 'x'",
      ";;\n;END",
      "(SELECT 1)",
      "",
      "   ",
    ]) {
      expect(refusedStatement(sql), sql).toBeDefined();
      const r = recording();
      await expect(
        runUpgradeStep(sqlStep({ from: 5, statements: ["CREATE TABLE a (x int)", sql] }), r.tx, {
          backend: "pglite",
        }),
        sql,
      ).rejects.toThrow("the step from format 5 sent a refused statement");
      expect(r.seen, sql).toEqual(["CREATE TABLE a (x int)"]);
    }
  });

  it("statements that only begin like them, or set what lasts the transaction, are sent", () => {
    for (const sql of [
      "CREATE TABLE a (x int)",
      "SET LOCAL lock_timeout = '1s'",
      "SET CONSTRAINTS ALL DEFERRED",
      'CREATE TABLE "commit" (x int)',
      "CREATE TABLE up_a$b$c (x int)",
      "SELECT E'a\\';COMMIT'",
      "/* COMMIT */ CREATE TABLE a (x int)",
      "CREATE FUNCTION f() RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT 1; END",
      "ENDURE",
      "UPDATE meta SET value = 'x' WHERE key = 'committed'",
    ]) {
      expect(refusedStatement(sql), sql).toBeUndefined();
    }
  });

  it("a statement that ended the transaction anyway fails the step after it, before the next", async () => {
    const r = recording(/^CALL committing/);
    const step = sqlStep({
      from: 6,
      statements: ["CREATE TABLE a (x int)", "CALL committing()", "CREATE TABLE b (x int)"],
    });
    const failed = await runUpgradeStep(step, r.tx, { backend: "postgres" }).then(
      () => undefined,
      (e: unknown) => e,
    );
    expect(failed).toBeInstanceOf(UpgradeStepError);
    expect(String(failed)).toContain("the step from format 6 left its transaction");
    expect(r.seen).toEqual(["CREATE TABLE a (x int)", "CALL committing()"]);
  });

  it("a transaction ended within the same millisecond is told by its ID", async () => {
    const r = recording(/^CALL committing/, true);
    const step = sqlStep({
      from: 6,
      statements: ["SELECT 1", "CALL committing()", "CREATE TABLE b (x int)"],
    });
    await expect(runUpgradeStep(step, r.tx, { backend: "pglite" })).rejects.toThrow(
      "the step from format 6 left its transaction",
    );
    expect(r.seen).toEqual(["SELECT 1", "CALL committing()"]);
  });

  it("a function step's statements are guarded too", async () => {
    const r = recording();
    const step = {
      from: 6,
      run: async (tx: UpgradeTx) => {
        await tx.query("CREATE TABLE a (x int)");
        await tx.query("ROLLBACK");
        await tx.query("CREATE TABLE b (x int)");
      },
    };
    await expect(runUpgradeStep(step, r.tx, { backend: "postgres" })).rejects.toThrow(
      "ROLLBACK controls the transaction",
    );
    expect(r.seen).toEqual(["CREATE TABLE a (x int)"]);
  });
});
