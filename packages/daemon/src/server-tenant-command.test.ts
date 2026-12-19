// `saveslot server tenant delete`'s arguments (06-cli §4.1, §6.2): what is asked, or exit 2.

import { describe, expect, it } from "vitest";
import { tenantTarget } from "./server-tenant-command.ts";

const parse = (...args: string[]) => {
  const err: string[] = [];
  return { r: tenantTarget(["delete", ...args], { err: (s) => err.push(s) }), err };
};

describe("tenantTarget", () => {
  it("takes one object, with the start's options", () => {
    expect(parse("--tenant", "tn_1").r).toEqual({
      op: "start",
      object: { tenant: "tn_1" },
      yes: false,
      databaseMissing: false,
    });
    expect(parse("--user", "ana", "--yes", "--grace", "0").r).toEqual({
      op: "start",
      object: { user: "ana" },
      yes: true,
      graceS: 0,
      databaseMissing: false,
    });
    expect(parse("--subject", "s1", "--issuer", "https://id.example", "--preview").r).toEqual({
      op: "preview",
      object: { subject: "s1", issuer: "https://id.example" },
      yes: false,
      databaseMissing: false,
    });
    expect(parse("--tenant", "tn_1", "--database-missing").r).toMatchObject({
      databaseMissing: true,
    });
  });

  it("takes --cancel and --status alone", () => {
    expect(parse("--cancel", "td_1").r).toEqual({ op: "cancel", deletion: "td_1" });
    expect(parse("--status", "tn_1").r).toEqual({ op: "status", of: "tn_1" });
  });

  it.each([
    [[]],
    [["--tenant", "tn_1", "--user", "ana"]],
    [["--tenant", "tn_1", "--tenant", "tn_2"]],
    [["--user", "ana", "--issuer", "https://id.example"]],
    [["--tenant", "tn_1", "--preview", "--yes"]],
    [["--tenant", "tn_1", "--preview", "--database-missing"]],
    [["--tenant", "tn_1", "--grace", "1814401"]],
    [["--tenant", "tn_1", "--grace", "-1"]],
    [["--tenant", ""]],
    [["--cancel", "td_1", "--yes"]],
    [["--status", "td_1", "--tenant", "tn_1"]],
    [["--tenant", "tn_1", "extra"]],
    [["--unknown"]],
  ])("refuses %j with exit 2", (args) => {
    const { r, err } = parse(...args);
    expect(r).toBe(2);
    expect(err.length).toBe(1);
  });

  it("refuses a subcommand other than delete", () => {
    expect(tenantTarget(["list"], { err: () => {} })).toBe(2);
    expect(tenantTarget([], { err: () => {} })).toBe(2);
  });
});
