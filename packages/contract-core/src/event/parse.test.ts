import { describe, expect, it } from "vitest";
import { EVENT_FORMAT, FORMAT_VERSIONS } from "./header.ts";
import {
  CHECKED_SHAPES,
  headerCheck,
  isEventHeader,
  type ParseResult,
  parseEvent,
} from "./parse.ts";
import { VOCABULARY } from "./vocabulary.ts";

const ZERO = "0".repeat(64);
const HASH = "a".repeat(64);
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const CONN = `ci_${"2".repeat(26)}`;
const NODE = `n_${"3".repeat(26)}`;
const SLOT_A = `sl_${"4".repeat(16)}`;
const SLOT_B = `sl_${"5".repeat(16)}`;
const AT = "2026-11-10T04:41:07.123Z";

const genesis = {
  header: {
    type: "tenant.genesis",
    v: 1,
    seq: 1,
    at: AT,
    prev_hash: ZERO,
    actor: USER,
    node_id: NODE,
  },
  blocks: {
    tenant: { tenant_id: TENANT, storage_format: 1, event_format: 1 },
    user: { principal: USER, kind: "user" },
    system: { principal: "system", kind: "system" },
  },
};

const OTHER_TENANT = `tn_${"9".repeat(26)}`;
const imported = {
  header: {
    type: "tenant.imported",
    v: 1,
    seq: 43,
    at: AT,
    prev_hash: HASH,
    actor: USER,
    node_id: NODE,
    restore_count: 1,
    imported_upto: 42,
  },
  blocks: {
    tenant: {
      tenant_id: TENANT,
      previous_tenant_id: OTHER_TENANT,
      storage_format: 1,
      event_format: 1,
    },
    user: { principal: USER, kind: "user" },
    export: { exported_at: AT, pending_deletions: "placeholder" },
  },
};

const head = (type: string, seq = 2) => ({
  type,
  v: 1,
  seq,
  at: AT,
  prev_hash: HASH,
  actor: USER,
});
const ctx = { now: AT, ruleset_version: 1 };

const registered = {
  header: head("principal.registered"),
  blocks: {
    ctx,
    principal: { principal: CONN, kind: "connection", scopes: ["saveslot.read"], via: "token" },
    name: { name: "laptop" },
  },
};
const renamed = {
  header: head("principal.renamed", 3),
  blocks: { ctx, principal: { principal: CONN }, name: { name: "desk" } },
};
// Added after 0.3.x: its first `v` is 2, the event format version that introduces it (§1.6).
const scopeChanged = {
  header: { ...head("principal.scope_changed", 5), v: 2 },
  blocks: { ctx, principal: { principal: CONN, scopes: ["saveslot.read"], slots: [SLOT_A] } },
};
const revoked = {
  header: head("principal.revoked", 4),
  blocks: { ctx, principal: { principal: CONN } },
};

const slotRemoved = {
  header: { ...head("slot.removed", 9), slot: SLOT_A },
  blocks: { ctx, target: { slot_id: SLOT_A, sv: 1 }, name: { name: "home" } },
};

type Sample = { header: Record<string, unknown>; blocks: Record<string, unknown> };
const parse = (s: Sample, removed: string[] = []): ParseResult =>
  parseEvent(s.header, s.blocks, removed);
const withHeader = (s: Sample, patch: Record<string, unknown>): Sample => ({
  ...s,
  header: { ...s.header, ...patch },
});
const withBlock = (s: Sample, path: string, value: unknown): Sample => ({
  ...s,
  blocks: { ...s.blocks, [path]: value },
});
const without = <T extends Record<string, unknown>>(o: T, key: string): Record<string, unknown> => {
  const { [key]: _, ...rest } = o;
  return rest;
};
const issues = (r: ParseResult): readonly string[] =>
  !r.ok && r.kind === "invalid" ? r.issues : [];

describe("parseEvent: valid events", () => {
  it.each([
    ["tenant.genesis", genesis],
    ["tenant.imported", imported],
    ["principal.registered", registered],
    ["principal.renamed", renamed],
    ["principal.scope_changed", scopeChanged],
    ["principal.revoked", revoked],
    ["slot.removed", slotRemoved],
  ] as const)("accepts %s", (type, s) => {
    expect(parse(s)).toEqual({ ok: true, type });
  });

  it("accepts a changed range of all slots: no slots", () => {
    const p = { principal: CONN, scopes: ["saveslot.read", "saveslot.write"] };
    expect(parse(withBlock(scopeChanged, "principal", p))).toEqual({
      ok: true,
      type: "principal.scope_changed",
    });
  });

  it("accepts optional slots and an oauth client", () => {
    const p = {
      principal: CONN,
      kind: "connection",
      scopes: ["saveslot.read", "saveslot.write", "saveslot.schema", "saveslot.delete"],
      via: "oauth",
      client: "Claude Desktop",
      slots: [SLOT_A, SLOT_B],
    };
    expect(parse(withBlock(registered, "principal", p))).toEqual({
      ok: true,
      type: "principal.registered",
    });
  });

  it("counts a removed block as present and skips its shape", () => {
    const s = { ...registered, blocks: without(registered.blocks, "name") };
    expect(parse(s, ["name"])).toEqual({ ok: true, type: "principal.registered" });
  });

  it("checks the shapes of exactly these blocks so far", () => {
    expect([...CHECKED_SHAPES].sort()).toEqual(
      [
        "GenesisTenant",
        "ImportedExport",
        "ImportedTenant",
        "PrincipalCtx",
        "PrincipalName",
        "PrincipalRef",
        "RegisteredPrincipal",
        "ScopeChangedPrincipal",
        "SystemPrincipal",
        "UserPrincipal",
        // deletion events (parse-deletion.test.ts)
        "ConfirmedRef",
        "DeletionCancelledTarget",
        "DeletionConfirmedTarget",
        "DeletionExecutedTarget",
        "DeletionRefs",
        "ItemIdList",
        "KeptEffective",
        "KeptSuperseded",
        "ListedDeletion",
        "MaxIds",
        "Positions",
        "Recreated",
        "ResettledRow",
        "ResettledTarget",
        "Restated",
        "ResultExistence",
        "ResultField",
        "ResultTarget",
        "Summary",
        // slot policy and schema events (parse-schema.test.ts)
        "BackfillRows",
        "BackfillSegment",
        "Changes",
        "Compiled",
        "CompiledTarget",
        "ConfirmedTarget",
        "Draft",
        "DraftSubmittedTarget",
        "MigrationFailedTarget",
        "MigrationStartedTarget",
        "Policy",
        "RejectedTarget",
        "SchemaSupersededTarget",
        "SlotCtx",
        "SlotName",
        "SlotRemovedTarget",
        "SwitchedTable",
        "SwitchedTarget",
        // a write's events (parse-write.test.ts)
        "Ack",
        "Acknowledge",
        "Baseline",
        "Candidate",
        "Checksum",
        "Confirmation",
        "CurrentEntry",
        "DerivedKey",
        "DerivedTarget",
        "Duplicate",
        "PreviousEntry",
        "ExistenceItem",
        "ExistenceSpan",
        "FieldEntry",
        "FieldIdList",
        "FieldItem",
        "Idempotency",
        "Impact",
        "Matched",
        "ItemCreatedTarget",
        "ItemMergedTarget",
        "ItemRefreshedTarget",
        "ItemResolvedTarget",
        "ItemSupersededTarget",
        "Literal",
        "OpRevert",
        "OpTarget",
        "Premise",
        "PremiseCovers",
        "PremiseTarget",
        "PremiseValid",
        "PremisesCleared",
        "RawValue",
        "Refs",
        "RequestKey",
        "ResolveCtx",
        "Revert",
        "ScopeValid",
        "SourceFile",
        "SourceRequest",
        "SourceSeqList",
        "SourceTarget",
        "SourceText",
        "Sources",
        "Span",
        "StatedAt",
        "Take",
        "Task",
        "ValidParam",
        "WriteBaseTarget",
        "WriteCtx",
        "WriteOrigin",
        "WriteRequest",
      ].sort(),
    );
  });
});

describe("parseEvent: tenant.imported (§5.2)", () => {
  it.each([
    [
      "a tenant ID not of a tenant",
      "tenant",
      { ...imported.blocks.tenant, tenant_id: USER },
      "tenant: tenant_id",
    ],
    [
      "a previous tenant ID not of a tenant",
      "tenant",
      { ...imported.blocks.tenant, previous_tenant_id: "x" },
      "tenant: previous_tenant_id",
    ],
    [
      "another event format",
      "tenant",
      { ...imported.blocks.tenant, event_format: 2 },
      "tenant: event_format",
    ],
    [
      "an export time not an instant",
      "export",
      { ...imported.blocks.export, exported_at: "today" },
      "export: exported_at",
    ],
    [
      "another pending deletions mode",
      "export",
      { ...imported.blocks.export, pending_deletions: "some" },
      "export: pending_deletions",
    ],
  ] as const)("rejects %s", (_, path, value, issue) => {
    expect(issues(parse(withBlock(imported, path, value)))).toContain(issue);
  });

  it("rejects a restore count below 1, and a user other than the actor", () => {
    expect(issues(parse(withHeader(imported, { restore_count: 0 })))).toContain(
      "header: restore_count at least 1",
    );
    expect(
      issues(
        parse(withBlock(imported, "user", { principal: `u_${"2".repeat(26)}`, kind: "user" })),
      ),
    ).toContain("user: principal is the actor");
  });

  it("rejects a block with a key of its own, or without one it needs", () => {
    expect(parse(withBlock(imported, "export", { ...imported.blocks.export, x: 1 })).ok).toBe(
      false,
    );
    expect(
      parse(withBlock(imported, "tenant", without(imported.blocks.tenant, "previous_tenant_id")))
        .ok,
    ).toBe(false);
  });
});

describe("parseEvent: removed blocks (§1.1)", () => {
  it("rejects a removed metadata block", () => {
    const s = { ...revoked, blocks: without(revoked.blocks, "principal") };
    expect(issues(parse(s, ["principal"]))).toEqual(["principal: removed, but not a data block"]);
  });

  it("rejects a path both present and removed", () => {
    expect(issues(parse(renamed, ["name"]))).toEqual(["name: both present and removed"]);
  });

  it("still checks the shape of a present block that is also listed as removed", () => {
    const s = withBlock(renamed, "name", { name: 3 });
    expect(issues(parse(s, ["name"]))).toEqual(["name: both present and removed", "name: name"]);
  });
});

describe("parseEvent: slot.removed (§5.4)", () => {
  it.each([
    ["by a connection", withHeader(slotRemoved, { actor: CONN })],
    ["without a slot", { ...slotRemoved, header: without(slotRemoved.header, "slot") }],
    ["as a member", withHeader(slotRemoved, { op: 9 })],
    ["with a request key", withBlock(slotRemoved, "request_key", { key: "k" })],
    ["with a judging ctx", withBlock(slotRemoved, "ctx", { ...ctx, today: "2026-11-10" })],
    [
      "with a name in the target",
      withBlock(slotRemoved, "target", { slot_id: SLOT_A, sv: 1, name: "home" }),
    ],
    ["with a version 0", withBlock(slotRemoved, "target", { slot_id: SLOT_A, sv: 0 })],
    ["without the name", { ...slotRemoved, blocks: without(slotRemoved.blocks, "name") }],
  ] as const)("refuses one %s", (_, s) => {
    expect(issues(parse(s as Sample))).not.toEqual([]);
  });
});

describe("parseEvent: strict parsing (§1.6)", () => {
  // The four kinds of extension an older reader must refuse, not skip.
  it("rejects an unknown key inside a block", () => {
    const s = withBlock(renamed, "name", { name: "desk", color: "blue" });
    expect(issues(parse(s))).toEqual(["name: unknown key color"]);
  });

  it("rejects an unknown path", () => {
    const s = withBlock(revoked, "name", { name: "x" });
    expect(issues(parse(s))).toEqual(["name: not in the vocabulary of principal.revoked"]);
  });

  it("rejects an unknown removed path", () => {
    expect(issues(parse(revoked, ["reason"]))).toEqual([
      "reason: not in the vocabulary of principal.revoked",
    ]);
  });

  it("a known type at a v above its versions: unknown_version, nothing else checked (§1.6)", () => {
    const newer = {
      ok: false,
      kind: "unknown_version",
      issues: ["header.v: newer than this format"],
    };
    expect(parse(withHeader(revoked, { v: 4 }))).toEqual(newer);
    expect(parse(withHeader(revoked, { v: 7 }))).toEqual(newer);
    // The newer version's header and blocks are not known here, so they do not make it invalid.
    expect(parse({ ...withHeader(revoked, { v: 4, extra: 1 }), blocks: { other: 1 } })).toEqual(
      newer,
    );
    expect(headerCheck(withHeader(revoked, { v: 4 }).header)).toBe("unknown_version");
    expect(headerCheck(revoked.header)).toBe("ok");
    expect(isEventHeader(withHeader(revoked, { v: 4 }).header)).toBe(false);
  });

  it("a v that is no integer or below the first version, or an unknown type: invalid", () => {
    for (const v of [0, -1, 1.5, "2", null]) {
      expect(issues(parse(withHeader(revoked, { v })))).toEqual([
        "header.v: unknown format version",
      ]);
      expect(headerCheck(withHeader(revoked, { v }).header)).toBe("invalid");
    }
    const unknownType = withHeader(revoked, { type: "principal.suspended", v: 2 });
    expect(parse(unknownType)).toMatchObject({ ok: false, kind: "invalid" });
    expect(headerCheck(unknownType.header)).toBe("invalid");
    // principal.scope_changed starts at 2: there is no v = 1 of it.
    expect(issues(parse(withHeader(scopeChanged, { v: 1 })))).toEqual([
      "header.v: unknown format version",
    ]);
  });

  it("an unknown type at a v above the highest event format version: unknown_version, looking at type and v only (§1.6)", () => {
    const newer = {
      ok: false,
      kind: "unknown_version",
      issues: ["header.v: newer than this format"],
    };
    const above = EVENT_FORMAT + 1;
    const later = withHeader(revoked, { type: "principal.suspended", v: above });
    expect(parse(later)).toEqual(newer);
    expect(headerCheck(later.header)).toBe("unknown_version");
    // The rest of the header and the blocks are not looked at: a newer version may add optional
    // header fields, and its blocks are not known here.
    const odd = {
      header: { type: "principal.suspended", v: above + 5, extra: 1 },
      blocks: { x: 1 },
    };
    expect(parse(odd)).toEqual(newer);
    expect(headerCheck(odd.header)).toBe("unknown_version");
    // Not a newer kernel's: a v at or below the highest version, a v that is no integer, a type that
    // is not a string.
    for (const patch of [
      { type: "principal.suspended", v: EVENT_FORMAT },
      { type: "principal.suspended", v: 1 },
      { type: "principal.suspended", v: String(above) },
      { type: "principal.suspended", v: above + 0.5 },
      { type: 7, v: above },
      { type: null, v: above },
    ]) {
      expect(parse(withHeader(revoked, patch))).toMatchObject({ ok: false, kind: "invalid" });
      expect(headerCheck(withHeader(revoked, patch).header)).toBe("invalid");
    }
  });

  it("rejects an unknown event type", () => {
    expect(issues(parse(withHeader(revoked, { type: "principal.suspended" })))).toEqual([
      "header.type: unknown event type",
    ]);
  });

  it("rejects an unknown header field", () => {
    expect(issues(parse(withHeader(revoked, { flags: 1 })))).toEqual([
      "header: unknown field flags",
    ]);
  });

  it("rejects an unknown enum value", () => {
    const p = { ...registered.blocks.principal, scopes: ["saveslot.admin"] };
    expect(issues(parse(withBlock(registered, "principal", p)))).toEqual(["principal: scopes"]);
  });
});

describe("parseEvent: required and forbidden parts", () => {
  it("requires every always-present block", () => {
    const s = { ...revoked, blocks: without(revoked.blocks, "ctx") };
    expect(issues(parse(s))).toEqual(["ctx: required"]);
  });

  it("requires every key of a block", () => {
    const s = withBlock(genesis, "tenant", { tenant_id: TENANT, event_format: 1 });
    expect(issues(parse(s))).toEqual(["tenant: missing key storage_format"]);
  });

  it("rejects a block that is not an object", () => {
    expect(issues(parse(withBlock(renamed, "name", "desk")))).toEqual(["name: not an object"]);
  });

  it.each([
    ["tenant_id", { tenant_id: "tn_short" }, "tenant: tenant_id"],
    ["event_format", { event_format: 2 }, "tenant: event_format"],
    ["storage_format", { storage_format: "1" }, "tenant: storage_format"],
  ])("checks the genesis %s", (_, patch, issue) => {
    const s = withBlock(genesis, "tenant", { ...genesis.blocks.tenant, ...patch });
    expect(issues(parse(s))).toEqual([issue]);
  });

  it("checks the user and system principals of genesis", () => {
    const s = withBlock(withBlock(genesis, "user", { principal: CONN, kind: "user" }), "system", {
      principal: "system",
      kind: "user",
    });
    expect(issues(parse(s))).toEqual(["user: principal", "system: kind"]);
  });

  it("checks ctx", () => {
    const s = withBlock(revoked, "ctx", { now: "2026-11-10", ruleset_version: -1 });
    expect(issues(parse(s))).toEqual(["ctx: now", "ctx: ruleset_version"]);
  });

  it("rejects a policy_version or today in a principal ctx", () => {
    const s = withBlock(revoked, "ctx", { ...ctx, today: "2026-11-10" });
    expect(issues(parse(s))).toEqual(["ctx: unknown key today"]);
  });

  it.each([
    ["a user as the principal", { principal: USER }, "principal: principal"],
    ["no scopes", { scopes: [] }, "principal: scopes"],
    ["no read scope", { scopes: ["saveslot.write"] }, "principal: scopes"],
    ["repeated scopes", { scopes: ["saveslot.read", "saveslot.read"] }, "principal: scopes"],
    ["scopes out of order", { scopes: ["saveslot.write", "saveslot.read"] }, "principal: scopes"],
    ["another kind", { kind: "user" }, "principal: kind"],
    ["an unknown via", { via: "password" }, "principal: via"],
    ["empty slots", { slots: [] }, "principal: slots"],
    ["unsorted slots", { slots: [SLOT_B, SLOT_A] }, "principal: slots"],
    ["repeated slots", { slots: [SLOT_A, SLOT_A] }, "principal: slots"],
    ["a malformed slot", { slots: ["sl_1"] }, "principal: slots"],
    ["oauth without a client", { via: "oauth" }, "principal: client required with via oauth"],
    ["a client with token", { client: "x" }, "principal: client only with via oauth"],
  ])("rejects a registered principal with %s", (_, patch, issue) => {
    const p = { ...registered.blocks.principal, ...patch };
    expect(issues(parse(withBlock(registered, "principal", p)))).toEqual([issue]);
  });

  it.each([
    ["a user as the principal", { principal: USER }, "principal: principal"],
    ["no read scope", { scopes: ["saveslot.write"] }, "principal: scopes"],
    ["scopes out of order", { scopes: ["saveslot.write", "saveslot.read"] }, "principal: scopes"],
    ["empty slots", { slots: [] }, "principal: an empty slot range only by system"],
    ["unsorted slots", { slots: [SLOT_B, SLOT_A] }, "principal: slots"],
    ["repeated slots", { slots: [SLOT_A, SLOT_A] }, "principal: slots"],
    ["a kind, as a registration has", { kind: "connection" }, "principal: unknown key kind"],
    ["a via, as a registration has", { via: "token" }, "principal: unknown key via"],
  ])("rejects a changed range with %s", (_, patch, issue) => {
    const p = { ...scopeChanged.blocks.principal, ...patch };
    expect(issues(parse(withBlock(scopeChanged, "principal", p)))).toEqual([issue]);
  });

  it("rejects a changed range made by a connection", () => {
    expect(issues(parse(withHeader(scopeChanged, { actor: CONN })))).toContain(
      "header.actor: not allowed for this type",
    );
  });

  // 09 §5.3: a restore puts back the range a connection last had, as system with trigger restore;
  // only that writing may leave the connection an empty range.
  const byRestore = withHeader(scopeChanged, { actor: "system", trigger: "restore" });

  it("accepts a changed range put back by a restore, empty or not", () => {
    const ok = { ok: true, type: "principal.scope_changed" };
    expect(parse(byRestore)).toEqual(ok);
    const empty = { ...scopeChanged.blocks.principal, slots: [] };
    expect(parse(withBlock(byRestore, "principal", empty))).toEqual(ok);
  });

  it.each([
    ["without a trigger", { actor: "system" }],
    ["with another trigger", { actor: "system", trigger: "migration" }],
  ])("rejects a changed range by system %s", (_, patch) => {
    expect(issues(parse(withHeader(scopeChanged, patch)))).toEqual([
      "header.trigger: missing or not allowed",
    ]);
  });

  it("rejects unsorted or repeated slots put back by a restore", () => {
    for (const slots of [
      [SLOT_B, SLOT_A],
      [SLOT_A, SLOT_A],
    ]) {
      const p = { ...scopeChanged.blocks.principal, slots };
      expect(issues(parse(withBlock(byRestore, "principal", p)))).toEqual(["principal: slots"]);
    }
  });

  it("rejects a name that is not a string", () => {
    expect(issues(parse(withBlock(renamed, "name", { name: 3 })))).toEqual(["name: name"]);
  });
});

describe("parseEvent: header", () => {
  it("rejects a header that is not an object", () => {
    expect(issues(parseEvent([], {}))).toEqual(["header: not an object"]);
  });

  it.each([
    ["seq", { seq: 0 }, "header.seq: not a seq"],
    ["at", { at: "2026-11-10T04:41:07Z" }, "header.at: not an instant"],
    ["prev_hash", { prev_hash: "A".repeat(64) }, "header.prev_hash: not a hash"],
    ["actor", { actor: "root" }, "header.actor: not a principal"],
  ])("checks %s", (_, patch, issue) => {
    expect(issues(parse(withHeader(revoked, patch)))).toContain(issue);
  });

  it("rejects an actor the type does not allow", () => {
    expect(issues(parse(withHeader(renamed, { actor: CONN })))).toEqual([
      "header.actor: not allowed for this type",
    ]);
  });

  it("rejects op on a head event", () => {
    expect(issues(parse(withHeader(revoked, { op: 4 })))).toEqual(["header.op: on a head event"]);
  });

  it("requires op on a member event", () => {
    const s = { header: { ...head("slot.policy_set"), slot: SLOT_A }, blocks: {} };
    expect(issues(parse(s))).toContain("header.op: missing on a member event");
  });

  it("rejects trigger on a head event by a caller", () => {
    expect(issues(parse(withHeader(revoked, { trigger: "migration" })))).toEqual([
      "header.trigger: only on head events by system",
    ]);
  });

  it("rejects a slot where the type has none", () => {
    expect(issues(parse(withHeader(revoked, { slot: SLOT_A })))).toEqual([
      "header.slot: not allowed",
    ]);
  });

  it("requires node_id on genesis and forbids it elsewhere", () => {
    const g = { ...genesis, header: without(genesis.header, "node_id") };
    expect(issues(parse(g))).toEqual(["header.node_id: required"]);
    expect(issues(parse(withHeader(revoked, { node_id: NODE })))).toEqual([
      "header.node_id: not allowed",
    ]);
    expect(issues(parse(withHeader(genesis, { node_id: "n_1" })))).toEqual([
      "header.node_id: malformed",
    ]);
  });
});

describe("parseEvent: principal.revoked's three actors (§5.3)", () => {
  const OTHER = `ci_${"6".repeat(26)}`;

  it("by a user, by the connection itself, by system for a replayed refresh token", () => {
    expect(parse(revoked)).toEqual({ ok: true, type: "principal.revoked" });
    expect(parse(withHeader(revoked, { actor: CONN }))).toEqual({
      ok: true,
      type: "principal.revoked",
    });
    expect(
      parse(withHeader(revoked, { actor: "system", trigger: "oauth_refresh_replay" })),
    ).toEqual({ ok: true, type: "principal.revoked" });
  });

  // §1.6: the restore's trigger is a shape a kernel knowing only v = 1 refuses, so it is v = 2;
  // v = 2 is that writing only.
  it("by system for a restore: at v = 2 only", () => {
    expect(parse(withHeader(revoked, { v: 2, actor: "system", trigger: "restore" }))).toEqual({
      ok: true,
      type: "principal.revoked",
    });
    expect(issues(parse(withHeader(revoked, { actor: "system", trigger: "restore" })))).toContain(
      "header.trigger: missing or not allowed",
    );
  });

  it.each([
    ["by a user", { v: 2 }, "header.actor: not allowed for this type"],
    ["by the connection", { v: 2, actor: CONN }, "header.actor: not allowed for this type"],
    [
      "by system for a replayed refresh token",
      { v: 2, actor: "system", trigger: "oauth_refresh_replay" },
      "header.trigger: missing or not allowed",
    ],
  ])("v = 2 %s: refused", (_, patch, issue) => {
    expect(issues(parse(withHeader(revoked, patch)))).toContain(issue);
  });

  it("a connection revoking another principal: refused", () => {
    expect(issues(parse(withHeader(revoked, { actor: OTHER })))).toEqual([
      "principal: a connection revokes no principal but itself",
    ]);
  });

  it("a user revokes any connection", () => {
    expect(parse(withBlock(revoked, "principal", { principal: OTHER }))).toEqual({
      ok: true,
      type: "principal.revoked",
    });
  });

  it.each([
    ["system without a trigger", { actor: "system" }, "header.trigger: missing or not allowed"],
    [
      "system with another trigger",
      { actor: "system", trigger: "import" },
      "header.trigger: missing or not allowed",
    ],
    [
      "system for a restore at v = 1",
      { actor: "system", trigger: "restore" },
      "header.trigger: missing or not allowed",
    ],
    [
      "the connection with a trigger",
      { actor: CONN, trigger: "oauth_refresh_replay" },
      "header.trigger: only on head events by system",
    ],
    [
      "a user with a trigger",
      { trigger: "oauth_refresh_replay" },
      "header.trigger: only on head events by system",
    ],
  ])("%s: refused", (_, patch, issue) => {
    expect(issues(parse(withHeader(revoked, patch)))).toContain(issue);
  });

  it("the trigger is not taken on the other principal events", () => {
    expect(
      issues(parse(withHeader(renamed, { actor: "system", trigger: "oauth_refresh_replay" }))),
    ).toContain("header.actor: not allowed for this type");
  });
});

describe("parseEvent: every shape has a checker", () => {
  // `write.head` `ops/<i>/refs` was the last without one (`ref` fields and `as`, P2). A shape added
  // to the vocabulary without a checker is reported as unsupported, not ok (parse.ts).
  it("each shape the vocabulary names is checked", () => {
    const named = new Set(
      Object.values(VOCABULARY).flatMap((entries) =>
        (entries as readonly { readonly shape: string }[]).map((e) => e.shape),
      ),
    );
    expect([...named].filter((x) => !CHECKED_SHAPES.includes(x))).toEqual([]);
  });

  const withRefs = (refs: unknown) => ({
    header: { ...head("write.head", 25), slot: SLOT_A },
    blocks: {
      ctx: {
        now: AT,
        today: "2026-11-10",
        ruleset_version: 1,
        policy_version: 1,
        literal_checker: "literal@1",
      },
      request: { sv: 1, sv_basis: "explicit", op_count: 1 },
      "ops/0/target": { table: "t1", row: `r_${"6".repeat(26)}`, intent: "insert" },
      "ops/0/refs": refs,
    },
  });

  it("`ops/<i>/refs`: the temporary name, 1 to 64 letters, digits, _ and -", () => {
    expect(parse(withRefs({ as: "o-1_A" }))).toEqual({ ok: true, type: "write.head" });
    for (const bad of [
      {},
      { as: "" },
      { as: "o 1" },
      { as: "x".repeat(65) },
      { as: 1 },
      { as: "o", x: 1 },
    ])
      expect(parse(withRefs(bad))).toMatchObject({ ok: false, kind: "invalid" });
  });
});

// The format versions by type (§1.6, FORMAT_VERSIONS): the one place where a type gains a version.
// `slot.policy_set` is at 1 (a member of the slot-creating operation), at 2 (a head event by a
// user, `policy.set`) and at 3 (the same, with `undo_revoke_others`); `schema.compiled` at 1 and at
// 2 (using the slot's description, its own tests in parse-schema.test.ts); `item.created` and
// `item.refreshed` at 1 and at 2 (the shapes of `other_writer`, in parse-write.test.ts); every other
// type at 1 only. Any other `v` is refused where the event is
// parsed, so apply stops on it rather than reads it as another version.
describe("parseEvent: format versions by type (§1.6)", () => {
  const POLICY = {
    policy_version: 2,
    effective_value_rule: "keep_current",
    rank: { user_stated: 3, agent_inferred: 2, miss: 1 },
    auto_apply: ["add_table", "description"],
    high_impact: [],
    user_session_only: [],
  };
  const policyChange: Sample = {
    header: { ...head("slot.policy_set", 12), v: 2, slot: SLOT_A },
    blocks: { ctx, policy: POLICY },
  };
  const policyInitial: Sample = {
    header: { ...head("slot.policy_set", 6), op: 4, slot: SLOT_A },
    blocks: { policy: { ...POLICY, policy_version: 1 } },
  };

  it("slot.policy_set at v = 2: a head event by a user, with ctx", () => {
    expect(parse(policyChange)).toEqual({ ok: true, type: "slot.policy_set" });
    expect(parse(policyInitial)).toEqual({ ok: true, type: "slot.policy_set" });
  });

  it("slot.policy_set at v = 2: refused as a member, by a connection, or without ctx; v = 1 with ctx refused", () => {
    expect(issues(parse(withHeader(policyChange, { op: 4 })))).toContain(
      "header.op: on a head event",
    );
    expect(issues(parse(withHeader(policyChange, { actor: CONN })))).toContain(
      "header.actor: not allowed for this type",
    );
    expect(issues(parse({ ...policyChange, blocks: { policy: POLICY } }))).toContain(
      "ctx: required at v ≥ 2",
    );
    expect(issues(parse(withBlock(policyInitial, "ctx", ctx)))).toContain("ctx: only at v ≥ 2");
  });

  // §5.4: the key is written only when it differs from the default, and exactly at v = 3, so a
  // policy at `apply` keeps the bytes it had and an earlier release reads it.
  const confirming: Sample = {
    header: { ...head("slot.policy_set", 12), v: 3, slot: SLOT_A },
    blocks: { ctx, policy: { ...POLICY, undo_revoke_others: "user_confirms" } },
  };

  it("slot.policy_set at v = 3: undo_revoke_others present, as user_confirms, with ctx", () => {
    expect(parse(confirming)).toEqual({ ok: true, type: "slot.policy_set" });
    expect(
      issues(parse({ ...confirming, blocks: { policy: confirming.blocks["policy"] } })),
    ).toContain("ctx: required at v ≥ 2");
    expect(issues(parse(withHeader(confirming, { op: 4 })))).toContain(
      "header.op: on a head event",
    );
  });

  // §5.4 `v` = 4: a policy whose `user_session_only` holds a schema_change item's confirm
  // (decision record schema-change-confirm-by-user-session.md §5), with or without
  // `undo_revoke_others`.
  const userOnly = [{ type: "schema_change", decision: "confirm" }];
  const sessionOnly: Sample = {
    header: { ...head("slot.policy_set", 12), v: 4, slot: SLOT_A },
    blocks: { ctx, policy: { ...POLICY, user_session_only: userOnly } },
  };

  it("slot.policy_set at v = 4: user_session_only with schema_change confirm, with ctx, undo_revoke_others or not", () => {
    expect(parse(sessionOnly)).toEqual({ ok: true, type: "slot.policy_set" });
    expect(
      parse(
        withBlock(sessionOnly, "policy", {
          ...POLICY,
          user_session_only: userOnly,
          undo_revoke_others: "user_confirms",
        }),
      ),
    ).toEqual({ ok: true, type: "slot.policy_set" });
    expect(
      issues(parse({ ...sessionOnly, blocks: { policy: sessionOnly.blocks["policy"] } })),
    ).toContain("ctx: required at v ≥ 2");
  });

  it("slot.policy_set: user_session_only not empty exactly at v = 4, and only schema_change confirm", () => {
    const rule = "policy: user_session_only not empty exactly at v = 4";
    for (const v of [2, 3])
      expect(issues(parse(withHeader(sessionOnly, { v }))), String(v)).toContain(rule);
    expect(issues(parse(withHeader(policyChange, { v: 4 })))).toContain(rule);
    expect(issues(parse(withHeader(confirming, { v: 4 })))).toContain(rule);
    for (const bad of [
      [{ type: "schema_change", decision: "reject" }],
      [{ type: "conflict", decision: "confirm" }],
      [{ type: "schema_change", decision: "confirm", note: "x" }],
      [...userOnly, ...userOnly],
      [{ type: "schema_change" }],
      "schema_change",
    ]) {
      expect(
        issues(parse(withBlock(sessionOnly, "policy", { ...POLICY, user_session_only: bad }))),
        JSON.stringify(bad),
      ).toContain("policy: user_session_only");
    }
  });

  it("slot.policy_set: undo_revoke_others exactly at v = 3, never as apply", () => {
    const rule = "policy: undo_revoke_others exactly at v = 3";
    expect(issues(parse(withHeader(confirming, { v: 2 })))).toContain(rule);
    expect(issues(parse(withHeader(policyChange, { v: 3 })))).toContain(rule);
    const asApply = withBlock(confirming, "policy", { ...POLICY, undo_revoke_others: "apply" });
    expect(issues(parse(asApply))).toContain("policy: undo_revoke_others");
    const atOne = withBlock(policyInitial, "policy", {
      ...POLICY,
      policy_version: 1,
      undo_revoke_others: "user_confirms",
    });
    expect(issues(parse(atOne))).toContain(rule);
  });

  it("slot.policy_set at v = 5, principal.revoked and principal.registered at v = 4, principal.scope_changed at v = 5, and every other type with no version 2: unknown_version", () => {
    expect(parse(withHeader(confirming, { v: 5 }))).toMatchObject({ kind: "unknown_version" });
    expect(parse(withHeader(revoked, { v: 4, actor: "system", trigger: "restore" }))).toMatchObject(
      { kind: "unknown_version" },
    );
    for (const s of [genesis, imported, renamed, slotRemoved])
      expect(parse(withHeader(s, { v: 2 }))).toMatchObject({ kind: "unknown_version" });
    expect(parse(withHeader(registered, { v: 4 }))).toMatchObject({ kind: "unknown_version" });
    expect(parse(withHeader(scopeChanged, { v: 5 }))).toMatchObject({ kind: "unknown_version" });
    // The types with a version 2 (principal.registered for a connection with saveslot.artifact;
    // principal.scope_changed from its start; principal.revoked for a
    // restore's revocation; for the two deletion events, a whole slot's deletion form, §5.9; for `write.head` and
    // `source.recorded`, a write made on a page, §5.6; for `premise.changed`, a mark repointed, §5.10): the
    // table says so.
    expect(
      Object.entries(FORMAT_VERSIONS)
        .filter(([, vs]) => vs.includes(2))
        .map(([t]) => t),
    ).toEqual([
      "principal.registered",
      "principal.scope_changed",
      "principal.revoked",
      "slot.policy_set",
      "schema.compiled",
      "source.recorded",
      "write.head",
      "item.created",
      "item.refreshed",
      "deletion.confirmed",
      "deletion.cancelled",
      "deletion.executed",
      "premise.changed",
    ]);
    expect(
      Object.entries(FORMAT_VERSIONS)
        .filter(([, vs]) => vs.includes(3))
        .map(([t]) => t),
    ).toEqual([
      "principal.registered",
      "principal.scope_changed",
      "principal.revoked",
      "slot.policy_set",
      "schema.compiled",
      "write.head",
      "deletion.confirmed",
    ]);
  });

  it("a parser knowing the principal events' earlier versions only (0.4) refuses a connection with saveslot.artifact as a version it does not know, not as invalid", () => {
    const art = ["saveslot.read", "saveslot.artifact"];
    const reg = {
      header: { ...registered.header, v: 2 },
      blocks: { ...registered.blocks, principal: { ...registered.blocks.principal, scopes: art } },
    };
    const changed = {
      header: { ...scopeChanged.header, v: 3 },
      blocks: {
        ...scopeChanged.blocks,
        principal: { ...scopeChanged.blocks.principal, scopes: art },
      },
    };
    const versions = FORMAT_VERSIONS as unknown as Record<string, readonly number[]>;
    const kept = [versions["principal.registered"], versions["principal.scope_changed"]];
    versions["principal.registered"] = [1];
    versions["principal.scope_changed"] = [2];
    try {
      expect(parse(reg)).toMatchObject({ ok: false, kind: "unknown_version" });
      expect(parse(changed)).toMatchObject({ ok: false, kind: "unknown_version" });
    } finally {
      versions["principal.registered"] = kept[0] as readonly number[];
      versions["principal.scope_changed"] = kept[1] as readonly number[];
    }
    expect(parse(reg)).toEqual({ ok: true, type: "principal.registered" });
    expect(parse(changed)).toEqual({ ok: true, type: "principal.scope_changed" });
  });

  it("a parser knowing principal.revoked at v = 1 only (0.3.x) refuses a restore's revocation as a version it does not know", () => {
    const restoreRevoked = withHeader(revoked, { v: 2, actor: "system", trigger: "restore" });
    const versions = FORMAT_VERSIONS as unknown as Record<string, readonly number[]>;
    const kept = versions["principal.revoked"] as readonly number[];
    versions["principal.revoked"] = [1];
    try {
      expect(parse(restoreRevoked)).toMatchObject({ ok: false, kind: "unknown_version" });
    } finally {
      versions["principal.revoked"] = kept;
    }
    expect(parse(restoreRevoked)).toEqual({ ok: true, type: "principal.revoked" });
  });

  it("a parser knowing slot.policy_set at v = 1 only (as before this version) refuses v = 2: it does not read it as 1", () => {
    // The table is the only place a version is known: taken back to 1, the same event is refused
    // where it is parsed, the way an earlier kernel refuses it.
    const versions = FORMAT_VERSIONS as unknown as Record<string, readonly number[]>;
    const kept = versions["slot.policy_set"] as readonly number[];
    versions["slot.policy_set"] = [1];
    try {
      expect(parse(policyChange)).toMatchObject({ ok: false, kind: "unknown_version" });
    } finally {
      versions["slot.policy_set"] = kept;
    }
    expect(parse(policyChange)).toEqual({ ok: true, type: "slot.policy_set" });
  });
});

describe("parseEvent: a connection with saveslot.artifact (09 §5.3 «Versions»)", () => {
  const withScopes = (s: Sample, scopes: string[], v: number): Sample => ({
    header: { ...s.header, v },
    blocks: { ...s.blocks, principal: { ...(s.blocks["principal"] as object), scopes } },
  });
  const ART = ["saveslot.read", "saveslot.artifact"];
  const ALL = [
    "saveslot.read",
    "saveslot.write",
    "saveslot.schema",
    "saveslot.delete",
    "saveslot.artifact",
  ];

  it("a registration with it is at v = 2, a range change with it at v = 3", () => {
    expect(parse(withScopes(registered, ART, 2))).toEqual({
      ok: true,
      type: "principal.registered",
    });
    expect(parse(withScopes(registered, ALL, 2))).toEqual({
      ok: true,
      type: "principal.registered",
    });
    expect(parse(withScopes(scopeChanged, ART, 3))).toEqual({
      ok: true,
      type: "principal.scope_changed",
    });
  });

  it("with it at the type's earlier v, or without it at the later one: invalid, one writing a set", () => {
    expect(issues(parse(withScopes(registered, ART, 1)))).toContain(
      "header.v: saveslot.artifact only at v = 2",
    );
    expect(issues(parse(withScopes(registered, ["saveslot.read"], 2)))).toContain(
      "header.v: 2 only with saveslot.artifact",
    );
    expect(issues(parse(withScopes(scopeChanged, ART, 2)))).toContain(
      "header.v: saveslot.artifact only at v = 3",
    );
    expect(issues(parse(withScopes(scopeChanged, ["saveslot.read"], 3)))).toContain(
      "header.v: 3 only with saveslot.artifact",
    );
  });

  it("it is listed last, in the order of the enumeration", () => {
    const out = ["saveslot.read", "saveslot.artifact", "saveslot.write"];
    expect(issues(parse(withScopes(registered, out, 2)))).toContain("principal: scopes");
  });
});
