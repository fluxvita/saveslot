// Who is kept from what is reserved for a user session is judged in one place (contract-core
// `isRestricted`), and what is shown by a principal's kind goes through `byPrincipalKind`. A
// comparison written out where it is needed ("is it a connection?") would let a kind of principal
// added later pass; so would one on a field the kind was stored in. This scans the non-test source of
// every package for both, a principal's ID told by its shape and any value compared with "user" or
// "connection", and holds each file to the lists below, counted, so that a new one in a listed file
// is not let in with the others. SQL that picks principals by `kind` is held to a list the same way.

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
  /\bisId\(\s*["'`](?:user|connection|member)["'`]|\bstartsWith\(\s*["'`](?:u_|ci_|mb_)["'`]/g;

/** Any value compared with "user" or "connection": `===`, `!==`, either way round, and `case`. */
const FIELD =
  /[!=]==?\s*(["'`])(?:user|connection|member)\1|(["'`])(?:user|connection|member)\2\s*[!=]==?|\bcase\s+(["'`])(?:user|connection|member)\3/g;

/** SQL that picks rows of `principals` by their kind. */
const IN_SQL = /\bkind\s*(?:=|<>|!=|(?:NOT\s+)?IN\s*\()\s*'(?:user|connection|member|system)'/gi;

/** The files that may, how many times, and why. */
type Allowed = Readonly<Record<string, readonly [number, string]>>;

const BY_ID: Allowed = {
  "contract-core/src/event/values.ts": [3, "`principalKind` itself"],
  "contract-core/src/event/parse.ts": [
    9,
    "the event format: which principals an event may name or be by; an unknown one is refused",
  ],
  "kernel/src/log/build.ts": [5, "the same, for an event being written; the `v` a member's takes"],
  "kernel/src/apply/apply.ts": [
    4,
    "a member as the actor or the issuer, held to what it may do; any other stops apply",
  ],
  "kernel/src/log/registered.ts": [
    2,
    "`kindOfId`: what a principal never registered is, by its ID's form; shown, and its refusal's words",
  ],
  "kernel/src/ops/context.ts": [3, "who may call at all; an unknown one is refused"],
  "kernel/src/ops/members.ts": [1, "a new member's ID has a member's shape"],
  "kernel/src/ops/restore.ts": [1, "the clean-up after a restore is of connections only"],
  "kernel/src/ops/principals.ts": [
    7,
    "a new connection's ID has a connection's shape; a connection revokes only itself; a member issues within its own and revokes what it issued; any other must be the user, and who issued a connection is told to the user only",
  ],
  "kernel/src/ops/tenant.ts": [1, "only the user makes a tenant; any other is refused"],
  "kernel/src/read/activity.ts": [1, "whether the caller is the user, any other held to its range"],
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
    5,
    "the kind a registration event must state; the rule of who may be a head event's actor",
  ],
  "kernel/src/log/build.ts": [2, "that rule, for an event being written"],
  "kernel/src/log/actors.ts": [
    4,
    "only a connection or a member is renamed or revoked by its event",
  ],
  "kernel/src/apply/apply.ts": [
    5,
    "a connection has an issuer; the slots a member is registered with are in the log; only a connection's or a member's range is changed, a connection's scopes never; any other stops apply",
  ],
  // The user only: any other is refused, or not given it.
  "kernel/src/ops/management.ts": [1, "management is the user's, valid now; any other is refused"],
  "kernel/src/ops/slot-deletion.ts": [1, "`isUser`: a whole slot's deletion is the user's only"],
  "daemon/src/run-server.ts": [1, "the import is the user session's; any other is refused"],
  "server/src/api.ts": [
    5,
    "the import, opening the viewer, moving the clock and confirming what waits are the user session's; any other is refused; the user alone is told where the viewer shares, any other is refused by the operation's scope",
  ],
  "service/src/calls.ts": [1, "an operation of the user session only; any other is refused"],
  "service/src/auth.ts": [
    2,
    "a session's principal must be the user, a token's a connection; any other is not authenticated",
  ],
  "kernel/src/ops/connection-state.ts": [
    3,
    "a connection's scopes stay as issued; members go last",
  ],
  "kernel/src/ops/members.ts": [1, "a member by its ID; any other is not found"],
  "kernel/src/ops/principals.ts": [
    3,
    "a connection by its ID, any other is not found; the member acting must be a valid one",
  ],
  // Whoever is not the user held to the connection's side.
  "kernel/src/ops/schema-linked.ts": [1, "`callerOf`: whoever is not the user is a connection"],
  "service/src/operations.ts": [1, "an Artifact's caller: whoever is not the user is a connection"],
  "service/src/artifacts/reads.ts": [
    11,
    `which Artifacts are public is told to the user only; ${TWO}`,
  ],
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
const BY_SQL: Allowed = {
  "kernel/src/apply/apply.ts": [
    6,
    "renamed, changed and revoked: a connection or a member; an import disables all but `system`, its user aside",
  ],
  "kernel/src/ops/connection-state.ts": [2, "the state kept is a connection's or a member's"],
  "kernel/src/ops/deletion.ts": [1, "the user a trial is written as"],
  "kernel/src/ops/members.ts": [1, "the connections a member issued"],
  "kernel/src/ops/principal-rows.ts": [1, "a name is one of a connection's or a member's"],
  "kernel/src/ops/principals.ts": [1, "`connections.list`"],
  "kernel/src/ops/slot-deletion.ts": [1, "`scoped_connections`"],
  "kernel/src/read/reads-list.ts": [1, "the filter `connection`"],
  "kernel/src/store/format-v1.ts": [1, "the kinds there are"],
  "kernel/src/upgrade/format-9.ts": [2, "the same; the issuer is a connection's"],
  "service/src/invitation-tables.ts": [1, "the kind of an invitation, not of a principal"],
  "service/src/local-connections.ts": [1, "the connections a local credential may be for"],
  "service/src/oauth-server.ts": [
    2,
    "a name is one of a connection's or a member's; the range a client's last connection had",
  ],
  "service/src/tenant-deletion.ts": [1, "how many connections there are"],
  // Not a principal's kind.
  "service/src/oauth-store.ts": [1, "the kind of a grant or a credential"],
};

const counts = (allowed: Allowed) =>
  Object.fromEntries(Object.entries(allowed).map(([f, [n]]) => [f, n]));

describe("a principal's kind compared", () => {
  it("by its ID: only in the places listed, as many times as listed", () => {
    expect(count(COMPARISON)).toEqual(counts(BY_ID));
  });

  it("by a field: only in the places listed, as many times as listed", () => {
    expect(count(FIELD)).toEqual(counts(BY_FIELD));
  });

  it("by its kind in SQL: only in the places listed, as many times as listed", () => {
    expect(count(IN_SQL)).toEqual(counts(BY_SQL));
  });

  it("finds each spelling", () => {
    for (const s of ["p.kind = 'connection'", "kind <> 'system'", "kind IN ('connection', 'x')"])
      expect([...s.matchAll(IN_SQL)]).toHaveLength(1);
    for (const s of ['isId("connection", a)', 'isId(\n  "user", a)', "a.startsWith('u_')"])
      expect([...s.matchAll(COMPARISON)]).toHaveLength(1);
    expect([...'isId("slot", a)'.matchAll(COMPARISON)]).toHaveLength(0);
    for (const s of ['a.kind === "user"', "'connection' !== a", 'a ===\n "user"', 'case "user":'])
      expect([...s.matchAll(FIELD)]).toHaveLength(1);
    for (const s of ['{ kind: "user" }', 'a === "user_session"', 'a === "system"'])
      expect([...s.matchAll(FIELD)]).toHaveLength(0);
  });
});
