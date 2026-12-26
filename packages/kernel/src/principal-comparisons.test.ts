// Who is kept from what is reserved for a user session is judged in one place (contract-core
// `isRestricted`), and what is shown by a principal's kind goes through `byPrincipalKind`. A
// comparison written out where it is needed ("is it a connection?") would let a kind of principal
// added later pass; so would one on a field the kind was stored in. This scans the non-test source of
// every package for both, a principal's ID told by its shape and any value compared with "user" or
// "connection", and holds each file to the lists below, counted, so that a new one in a listed file
// is not let in with the others. SQL comparing `kind` is not looked for.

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

/** Any value compared with "user" or "connection": `===`, `!==`, either way round, and `case`. */
const FIELD =
  /[!=]==?\s*(["'`])(?:user|connection)\1|(["'`])(?:user|connection)\2\s*[!=]==?|\bcase\s+(["'`])(?:user|connection)\3/g;

/** The files that may, how many times, and why. */
type Allowed = Readonly<Record<string, readonly [number, string]>>;

const BY_ID: Allowed = {
  "contract-core/src/event/values.ts": [2, "`principalKind` itself"],
  "contract-core/src/event/parse.ts": [
    7,
    "the event format: which principals an event may name or be by; an unknown one is refused",
  ],
  "kernel/src/log/build.ts": [2, "the same, for an event being written"],
  "kernel/src/log/registered.ts": [
    2,
    "`kindOfId`: what a principal never registered is, by its ID's form; shown, and its refusal's words",
  ],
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

const TWO =
  'a field of two values, given by `principalKind(id) === "user"` or by the credential: whoever is not the user is a connection in it';

const BY_FIELD: Allowed = {
  // The event format and the log.
  "contract-core/src/event/values.ts": [1, "`isRestricted` itself"],
  "contract-core/src/event/parse.ts": [
    3,
    "the kind a registration event must state; the rule of who may be a head event's actor",
  ],
  "kernel/src/log/build.ts": [1, "that rule, for an event being written"],
  "kernel/src/log/actors.ts": [2, "only a connection is renamed or revoked by its event"],
  "kernel/src/apply/apply.ts": [1, "only a connection's range is changed; any other stops apply"],
  // The user only: any other is refused, or not given it.
  "kernel/src/ops/management.ts": [1, "management is the user's, valid now; any other is refused"],
  "kernel/src/ops/slot-deletion.ts": [1, "`isUser`: a whole slot's deletion is the user's only"],
  "daemon/src/run-server.ts": [1, "the import is the user session's; any other is refused"],
  "server/src/api.ts": [
    4,
    "the import, opening the viewer, moving the clock and confirming what waits are the user session's; any other is refused",
  ],
  "service/src/calls.ts": [1, "an operation of the user session only; any other is refused"],
  "service/src/auth.ts": [
    2,
    "a session's principal must be the user, a token's a connection; any other is not authenticated",
  ],
  "kernel/src/ops/principals.ts": [1, "a connection by its ID; any other is not found"],
  // Whoever is not the user held to the connection's side.
  "kernel/src/ops/schema-linked.ts": [1, "`callerOf`: whoever is not the user is a connection"],
  "service/src/operations.ts": [1, "an Artifact's caller: whoever is not the user is a connection"],
  "service/src/artifacts/reads.ts": [10, TWO],
  "service/src/artifacts/writes.ts": [1, TWO],
  "service/src/activity-waits.ts": [5, `whom a commit wakes, and the shares of the waits; ${TWO}`],
  "connector-core/src/linked.ts": [
    6,
    "the caller as the kernel's `callerOf` gives it; a kind that is neither is refused",
  ],
  "connector-core/src/linked-http.ts": [
    3,
    "the same, over HTTP; a kind that is neither is refused",
  ],
  "service/src/slot-list.ts": [
    1,
    "a slot's name is given as the user's own words only when the user created it, any other as untrusted",
  ],
  // Shown or recorded, nothing judged by it.
  "connector-core/src/sync.ts": [1, "its own writes, told by the connection's ID as well"],
  "daemon/src/service.ts": [1, "the connection written in an evaluation's result line"],
  "service/src/server-auth.ts": [1, "where a connection came from, for the call record"],
  // Not a principal's kind.
  "service/src/oauth-refresh.ts": [4, "the kind of a grant: a connection's or a session's"],
  "service/src/oauth-server.ts": [1, "the kind of a grant"],
  "cli/src/run.ts": [2, "which credential a command needs, checked before anything is sent"],
  "contract/src/agent-rules.ts": [1, "the voice a text is written in"],
  "daemon/src/server-commands.ts": [1, "the name of a subcommand"],
  "daemon/src/server-tenant-command.ts": [1, "which option names the tenant to delete"],
};

/** How many times `what` is in each package's non-test source, by file, its comments left out. */
function count(what: RegExp): Record<string, number> {
  const found: Record<string, number> = {};
  for (const name of readdirSync(PACKAGES)) {
    const src = join(PACKAGES, name, "src");
    if (!existsSync(src)) continue;
    for (const p of sources(src)) {
      const text = readFileSync(p, "utf8");
      // Parsed for its comments only when the text has any.
      if (text.search(what) < 0) continue;
      const n = [...code(text).matchAll(what)].length;
      if (n > 0) found[relative(PACKAGES, p).split(sep).join("/")] = n;
    }
  }
  return found;
}
const counts = (allowed: Allowed) =>
  Object.fromEntries(Object.entries(allowed).map(([f, [n]]) => [f, n]));

describe("a principal's kind compared", () => {
  it("by its ID: only in the places listed, as many times as listed", () => {
    expect(count(COMPARISON)).toEqual(counts(BY_ID));
  });

  it("by a field: only in the places listed, as many times as listed", () => {
    expect(count(FIELD)).toEqual(counts(BY_FIELD));
  });

  it("finds each spelling", () => {
    for (const s of ['isId("connection", a)', 'isId(\n  "user", a)', "a.startsWith('u_')"])
      expect([...s.matchAll(COMPARISON)]).toHaveLength(1);
    expect([...'isId("slot", a)'.matchAll(COMPARISON)]).toHaveLength(0);
    for (const s of ['a.kind === "user"', "'connection' !== a", 'a ===\n "user"', 'case "user":'])
      expect([...s.matchAll(FIELD)]).toHaveLength(1);
    for (const s of ['{ kind: "user" }', 'a === "user_session"', 'a === "system"'])
      expect([...s.matchAll(FIELD)]).toHaveLength(0);
  });
});
