import { expect, it } from "vitest";
import { goesBackToSavepoint } from "./savepoint.ts";

it("only the one statement that goes back to a savepoint, whole", () => {
  for (const sql of [
    "ROLLBACK TO SAVEPOINT app_role",
    "rollback to app_role;",
    " ROLLBACK WORK TO SAVEPOINT a1 ",
    "ROLLBACK TRANSACTION TO a",
  ])
    expect(goesBackToSavepoint(sql), sql).toBe(true);
  for (const sql of [
    "ROLLBACK",
    "SAVEPOINT a",
    "RELEASE SAVEPOINT a",
    "ROLLBACK TO SAVEPOINT a; SELECT 1 / 0",
    "SELECT 'ROLLBACK TO SAVEPOINT a'",
  ])
    expect(goesBackToSavepoint(sql), sql).toBe(false);
});
