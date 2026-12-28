// Members in the event format (docs/spec/09-event-format.md §5.3): one sample of each new `v`, and
// each combination of `v`, kind, scopes and actor it does not allow. Fictional IDs.

import { describe, expect, it } from "vitest";
import { eventFormatVersion, FORMAT_VERSIONS } from "./header.ts";
import { parseEvent } from "./parse.ts";
import { isRestricted, principalKind } from "./values.ts";

const USER = `u_${"1".repeat(26)}`;
const CONN = `ci_${"2".repeat(26)}`;
const MEMBER = `mb_${"3".repeat(26)}`;
const OTHER = `mb_${"4".repeat(26)}`;
const SLOT = `sl_${"5".repeat(16)}`;
const NOW = "2026-11-10T04:00:00.000Z";
const ctx = { now: NOW, ruleset_version: 1 };

const parse = (header: object, principal: object, name?: string) =>
  parseEvent(
    { seq: 7, at: NOW, prev_hash: "a".repeat(64), actor: USER, ...header } as never,
    { ctx, principal, ...(name === undefined ? {} : { name: { name } }) } as never,
  );
const register = (header: object, principal: object) =>
  parse({ type: "principal.registered", v: 3, ...header }, principal, "Alex");
const member = { principal: MEMBER, kind: "member", scopes: ["saveslot.read"] };
const connection = {
  principal: CONN,
  kind: "connection",
  scopes: ["saveslot.read"],
  via: "token",
};
const change = (header: object, principal: object) =>
  parse({ type: "principal.scope_changed", v: 4, ...header }, principal);
const revoke = (header: object, principal: string) =>
  parse({ type: "principal.revoked", v: 1, ...header }, { principal });
const invalid = { ok: false, kind: "invalid" };

describe("a member's events", () => {
  it.each([
    ["registered", () => register({}, member)],
    [
      "registered with saveslot.connect and a range",
      () =>
        register({}, { ...member, scopes: ["saveslot.read", "saveslot.connect"], slots: [SLOT] }),
    ],
    [
      "a connection registered by a member, at v = 1",
      () => register({ v: 1, actor: MEMBER }, connection),
    ],
    ["renamed", () => parse({ type: "principal.renamed", v: 1 }, { principal: MEMBER }, "Alex B.")],
    [
      "its scopes and range changed",
      () =>
        change(
          {},
          { principal: MEMBER, scopes: ["saveslot.read", "saveslot.connect"], slots: [SLOT] },
        ),
    ],
    [
      "put back by a restore, with an empty range",
      () =>
        change(
          { actor: "system", trigger: "restore" },
          { principal: MEMBER, scopes: ["saveslot.read"], slots: [] },
        ),
    ],
    ["revoked by the user", () => revoke({}, MEMBER)],
    ["revoked by itself", () => revoke({ actor: MEMBER }, MEMBER)],
    ["a connection revoked by a member", () => revoke({ actor: MEMBER }, CONN)],
    [
      "revoked for its account deleted",
      () => revoke({ v: 3, actor: "system", trigger: "account_deleted" }, MEMBER),
    ],
  ])("%s", (_, run) => {
    expect(run()).toMatchObject({ ok: true });
  });

  it.each([
    ["a member at v = 1", () => register({ v: 1 }, member)],
    ["a member at v = 2", () => register({ v: 2 }, member)],
    ["a connection at v = 3", () => register({}, connection)],
    ["registered by a member", () => register({ actor: OTHER }, member)],
    ["registered by a connection", () => register({ actor: CONN }, member)],
    ["a connection registered by a connection", () => register({ v: 1, actor: CONN }, connection)],
    [
      "a connection registered by system",
      () => register({ v: 1, actor: "system", trigger: "restore" }, connection),
    ],
    ["a connection's ID", () => register({}, { ...member, principal: CONN })],
    ["a connection's ID, at v = 1", () => register({ v: 1 }, { ...member, principal: CONN })],
    [
      "a member's ID for a connection",
      () => register({ v: 1 }, { ...connection, principal: MEMBER }),
    ],
    ["with via", () => register({}, { ...member, via: "token" })],
    ["with client", () => register({}, { ...member, client: "app" })],
    [
      "another scope",
      () => register({}, { ...member, scopes: ["saveslot.read", "saveslot.write"] }),
    ],
    ["connect alone", () => register({}, { ...member, scopes: ["saveslot.connect"] })],
    [
      "scopes out of order",
      () => register({}, { ...member, scopes: ["saveslot.connect", "saveslot.read"] }),
    ],
    ["an empty range", () => register({}, { ...member, slots: [] })],
    [
      "a connection with saveslot.connect",
      () => register({ v: 1 }, { ...connection, scopes: ["saveslot.read", "saveslot.connect"] }),
    ],
    [
      "a member's change at v = 2",
      () => change({ v: 2 }, { principal: MEMBER, scopes: ["saveslot.read"] }),
    ],
    [
      "a connection's change at v = 4",
      () => change({}, { principal: CONN, scopes: ["saveslot.read"] }),
    ],
    [
      "a member's scopes changed to a connection's",
      () => change({}, { principal: MEMBER, scopes: ["saveslot.read", "saveslot.write"] }),
    ],
    [
      "a member changed by itself",
      () => change({ actor: MEMBER }, { principal: MEMBER, scopes: ["saveslot.read"] }),
    ],
    [
      "an empty range by the user",
      () => change({}, { principal: MEMBER, scopes: ["saveslot.read"], slots: [] }),
    ],
    ["another member revoked by a member", () => revoke({ actor: MEMBER }, OTHER)],
    ["a member revoked by a connection", () => revoke({ actor: CONN }, MEMBER)],
    [
      "account_deleted at v = 1",
      () => revoke({ actor: "system", trigger: "account_deleted" }, MEMBER),
    ],
    [
      "v = 3 with another trigger",
      () => revoke({ v: 3, actor: "system", trigger: "restore" }, MEMBER),
    ],
    ["v = 3 by the user", () => revoke({ v: 3 }, MEMBER)],
    [
      "a member revoked for a refresh token replayed",
      () => revoke({ actor: "system", trigger: "oauth_refresh_replay" }, MEMBER),
    ],
    [
      "a member as the actor of a rename",
      () => parse({ type: "principal.renamed", v: 1, actor: MEMBER }, { principal: CONN }, "x"),
    ],
  ])("refused: %s", (_, run) => {
    expect(run()).toMatchObject(invalid);
  });

  it("belong to event format version 5; the ID tells the kind, and a member is restricted", () => {
    for (const [type, v] of [
      ["principal.registered", 3],
      ["principal.scope_changed", 4],
      ["principal.revoked", 3],
    ] as const)
      expect(eventFormatVersion(type, v)).toBe(5);
    expect(principalKind(MEMBER)).toBe("member");
    expect(isRestricted(MEMBER)).toBe(true);
    expect(principalKind(`mb_${"3".repeat(25)}`)).toBeUndefined();
  });

  it("a parser without them (0.6) refuses each as a version it does not know, not as invalid", () => {
    const versions = FORMAT_VERSIONS as unknown as Record<string, readonly number[]>;
    const before = {
      "principal.registered": [1, 2],
      "principal.scope_changed": [2, 3],
      "principal.revoked": [1, 2],
    };
    const kept = Object.keys(before).map((t) => [t, versions[t] as readonly number[]] as const);
    Object.assign(versions, before);
    try {
      for (const r of [
        register({}, member),
        change({}, { principal: MEMBER, scopes: ["saveslot.read"] }),
        revoke({ v: 3, actor: "system", trigger: "account_deleted" }, MEMBER),
      ])
        expect(r).toMatchObject({ ok: false, kind: "unknown_version" });
    } finally {
      for (const [t, v] of kept) versions[t] = v;
    }
  });
});
