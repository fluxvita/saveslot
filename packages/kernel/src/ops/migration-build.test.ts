// What an error out of a migration's build is (`migrationErrorClass`, 08-schema-migration «失败与
// 崩溃»): the build failing, recorded with its reason; or `retry`, left for the next opening.

import { describe, expect, it } from "vitest";
import { RebuildFailed } from "../apply/model.ts";
import { RebuildError } from "../apply/rebuild.ts";
import { migrationErrorClass, migrationFailureCause, sqlStateOf } from "./migration-build.ts";

/** An error of a store, as either one carries a database's: a code and a SQLSTATE. */
const fromDb = (sqlState: string, code = "query_failed") =>
  Object.assign(new Error("from the database"), { code, sqlState });

describe("migrationErrorClass", () => {
  it("a rebuild that could not be made: build_failed or verify_failed, as it says", () => {
    expect(migrationErrorClass(new RebuildFailed("build", 9 as never, "does not convert"))).toBe(
      "build_failed",
    );
    expect(migrationErrorClass(new RebuildFailed("verify", 9 as never, "checksum"))).toBe(
      "verify_failed",
    );
  });

  it.each([
    ["22012", "division by zero (data)"],
    ["22003", "a number out of range (data)"],
    ["23505", "a unique violation (integrity)"],
    ["42P07", "a table already there"],
  ])("SQLSTATE %s, %s: comes back on the same data, so build_failed", (state) => {
    expect(migrationErrorClass(fromDb(state))).toBe("build_failed");
  });

  it.each([
    ["08006", "the connection failed"],
    ["53300", "too many connections"],
    ["57014", "a statement timeout"],
    ["40001", "a serialization failure"],
  ])("SQLSTATE %s, %s: retried at the next opening", (state) => {
    expect(migrationErrorClass(fromDb(state))).toBe("retry");
  });

  it("the store's connection gone, a newer format or the tenant sealed: retried, whatever the SQLSTATE", () => {
    expect(migrationErrorClass(Object.assign(new Error("gone"), { code: "connection_lost" }))).toBe(
      "retry",
    );
    expect(migrationErrorClass(Object.assign(new Error("newer"), { code: "format_too_new" }))).toBe(
      "retry",
    );
    expect(migrationErrorClass(Object.assign(new Error("sealed"), { code: "tenant_sealed" }))).toBe(
      "retry",
    );
  });

  it("anything else: build_failed (it would come back on every opening)", () => {
    expect(migrationErrorClass(new Error("a defect"))).toBe("build_failed");
  });

  it("sqlStateOf: a SQLSTATE of five characters only", () => {
    expect(sqlStateOf(fromDb("57014"))).toBe("57014");
    expect(sqlStateOf(Object.assign(new Error("x"), { sqlState: "nope" }))).toBeUndefined();
    expect(sqlStateOf(null)).toBeUndefined();
  });
});

describe("migrationFailureCause (08 «失败与崩溃» `cause`)", () => {
  it("a value that does not convert in a rebuild: conversion; a verification failure: none", () => {
    expect(migrationFailureCause(new RebuildFailed("build", 9 as never, "does not convert"))).toBe(
      "conversion",
    );
    expect(
      migrationFailureCause(
        new RebuildError("r_1" as never, { ok: false, field: "f1" as never, why: "out_of_range" }),
      ),
    ).toBe("conversion");
    expect(migrationFailureCause(new RebuildFailed("verify", 9 as never, "checksum"))).toBe(
      undefined,
    );
  });

  it("any other error not retried: other", () => {
    expect(migrationFailureCause(fromDb("22012"))).toBe("other");
    expect(migrationFailureCause(new Error("a defect"))).toBe("other");
  });
});
