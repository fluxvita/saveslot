// Who is kept from what is reserved for a user session is judged in one place (contract-core
// `isRestricted`), and what is shown by a principal's kind goes through `byPrincipalKind`. A
// comparison written out where it is needed ("is it a connection?") would let a kind of principal
// added later pass. This scans the non-test source of every package for a principal's ID told by
// its shape, and holds each file to the list below, counted, so that a new one in a listed file is
// not let in with the others.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";
import { code } from "./source-sql.fixture.ts";

const PACKAGES = join(import.meta.dirname, "..", "..");

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    return /\.tsx?$/.test(e.name) && !/\.(test|fixture)\.tsx?$/.test(e.name) ? [p] : [];
  });
}

/** A principal's ID told by its shape: `isId("user", …)`, `startsWith("u_")`, and a connection's. */
const COMPARISON =
  /\bisId\(\s*["'`](?:user|connection)["'`]|\bstartsWith\(\s*["'`](?:u_|ci_)["'`]/g;

/** The files that may, how many times, and why. */
const ALLOWED: Readonly<Record<string, readonly [number, string]>> = {
  "contract-core/src/event/values.ts": [2, "`principalKind` itself"],
  "contract-core/src/event/parse.ts": [
    7,
    "the event format: which principals an event may name or be by; an unknown one is refused",
  ],
  "kernel/src/log/build.ts": [2, "the same, for an event being written"],
  "kernel/src/ops/context.ts": [2, "who may call at all; an unknown one is refused"],
  "kernel/src/ops/principals.ts": [
    2,
    "a new connection's ID has a connection's shape; a connection revokes only itself",
  ],
  "kernel/src/ops/tenant.ts": [1, "only the user makes a tenant; any other is refused"],
  "kernel/src/read/activity.ts": [
    3,
    "whether the caller is the user, any other held to its range; the shapes `exclude_actor` takes",
  ],
  "kernel/src/read/reads-list.ts": [1, "listing the reads is the user's; any other is refused"],
  "service/src/operations.ts": [
    1,
    "a whole slot's deletion is looked up for the user only, any other answered as by none",
  ],
};

describe("a principal's kind told by its ID", () => {
  it("only in the places listed, as many times as listed", () => {
    const found: Record<string, number> = {};
    for (const name of readdirSync(PACKAGES)) {
      const src = join(PACKAGES, name, "src");
      if (!existsSync(src)) continue;
      for (const p of sources(src)) {
        const n = [...code(readFileSync(p, "utf8")).matchAll(COMPARISON)].length;
        if (n > 0) found[relative(PACKAGES, p).split(sep).join("/")] = n;
      }
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(ALLOWED).map(([f, [n]]) => [f, n])));
  });

  it("finds each spelling", () => {
    for (const s of ['isId("connection", a)', 'isId(\n  "user", a)', "a.startsWith('u_')"])
      expect([...s.matchAll(COMPARISON)]).toHaveLength(1);
    expect([...'isId("slot", a)'.matchAll(COMPARISON)]).toHaveLength(0);
  });
});
