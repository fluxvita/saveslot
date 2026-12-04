// The upgrade steps: the kernel's list chains from the oldest upgradable format to its own; a
// step's statements go through a transaction that refuses those controlling it.

import { describe, expect, it } from "vitest";
import { STORAGE_FORMAT_VERSION } from "./format-v1.ts";
import type { SqlValue } from "./ports.ts";
import {
  OLDEST_UPGRADABLE_FORMAT,
  runUpgradeStep,
  sqlStep,
  transactionControl,
  UPGRADE_STEPS,
  type UpgradeTx,
  upgradePath,
} from "./upgrade.ts";

/** A transaction that records the statements it is given. */
function recording(): { tx: UpgradeTx; seen: string[] } {
  const seen: string[] = [];
  return {
    seen,
    tx: {
      query: async (sql: string, _params?: readonly SqlValue[]) => {
        seen.push(sql);
        return { rows: [] };
      },
      exec: async (sql: string) => {
        seen.push(sql);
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
    const steps = [sqlStep({ from: 5, sql: "A" }), sqlStep({ from: 6, sql: "B" })];
    expect(upgradePath(5, 7, steps)).toEqual(steps);
    expect(upgradePath(6, 7, steps)).toEqual([steps[1]]);
    expect(upgradePath(7, 7, steps)).toEqual([]);
    expect(() => upgradePath(5, 8, steps)).toThrow("0 steps from format 7");
    expect(() => upgradePath(5, 6, [...steps, sqlStep({ from: 5, sql: "C" })])).toThrow(
      "2 steps from format 5",
    );
  });

  it("a step is given its backend", async () => {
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
  });

  it("a statement that controls the transaction is refused before it reaches it", async () => {
    for (const sql of [
      "CREATE TABLE a (x int); COMMIT; CREATE TABLE b (x int);",
      "begin; CREATE TABLE a (x int)",
      "CREATE TABLE a (x int);\n  rollback",
      "SAVEPOINT s; CREATE TABLE a (x int); RELEASE s",
      "START  TRANSACTION",
      "end;",
      "/* c */ COMMIT",
      "PREPARE TRANSACTION 'p'",
    ]) {
      expect(transactionControl(sql), sql).not.toEqual([]);
      const r = recording();
      await expect(
        runUpgradeStep(sqlStep({ from: 5, sql }), r.tx, { backend: "pglite" }),
        sql,
      ).rejects.toThrow("the step from format 5 controls its transaction");
      expect(r.seen, sql).toEqual([]);
    }
  });

  it("the guard is on every statement of a function step, by exec or by query, where it comes", async () => {
    const r = recording();
    const step = {
      from: 6,
      run: async (tx: UpgradeTx) => {
        await tx.exec("CREATE TABLE a (x int)");
        await tx.query("SELECT count(*) FROM a");
        await tx.query("COMMIT");
        await tx.exec("CREATE TABLE b (x int)");
      },
    };
    await expect(runUpgradeStep(step, r.tx, { backend: "postgres" })).rejects.toThrow(
      "the step from format 6 controls its transaction (COMMIT)",
    );
    expect(r.seen).toEqual(["CREATE TABLE a (x int)", "SELECT count(*) FROM a"]);
  });

  it("transaction words in comments, literals, identifiers and function bodies are not statements", () => {
    for (const sql of [
      "",
      "CREATE TABLE a (x int); -- then COMMIT;\nINSERT INTO a VALUES (1)",
      "/* COMMIT; */ CREATE TABLE a (x int)",
      "INSERT INTO t VALUES ('a; COMMIT; b'), ('it''s; END')",
      'CREATE TABLE "commit" (x int); ALTER TABLE "commit" ADD COLUMN "end" int',
      "CREATE FUNCTION f() RETURNS int LANGUAGE plpgsql AS $$ BEGIN RETURN 1; END; $$;",
      "CREATE FUNCTION g() RETURNS int LANGUAGE plpgsql AS $b$ BEGIN RETURN 1; END; $b$",
      "UPDATE meta SET value = 'x' WHERE key = 'committed'",
    ]) {
      expect(transactionControl(sql), sql).toEqual([]);
    }
  });
});
