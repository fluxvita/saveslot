// The event format versions (docs/zh-CN/spec/09-event-format.md §1.6, §1.7): the table against
// FORMAT_VERSIONS, and each settled version against a copy taken when its release shipped.

import { describe, expect, it } from "vitest";
import { EVENT_TYPES, type EventType } from "./enums.ts";
import {
  EVENT_FORMAT,
  EVENT_FORMAT_VERSIONS,
  eventFormatVersion,
  FORMAT_VERSIONS,
} from "./header.ts";

/** A version's (type, `v`) pairs, as `type@v`, sorted. */
const pairs = (version: Readonly<Partial<Record<string, readonly number[]>>>): string[] =>
  Object.entries(version)
    .flatMap(([t, vs]) => (vs ?? []).map((v) => `${t}@${v}`))
    .sort();

/**
 * What each settled version holds, copied when its release shipped and never changed (§1.7: a
 * version never changes once its release ships). Version 1: FORMAT_VERSIONS of v0.3.0. Version 2:
 * what 0.4.0 adds, copied before 0.4.0's version was set. Version 3: what 0.5.0 adds, copied before
 * 0.5.0's version was set. Version 4: what 0.6.0 adds. The latest version's copy is a step of the release
 * (RELEASING.md, "A release", step 2): the test below requires only the others'.
 */
const SETTLED: Readonly<Record<number, Readonly<Partial<Record<string, readonly number[]>>>>> = {
  1: {
    "tenant.genesis": [1],
    "tenant.restored": [1],
    "tenant.imported": [1],
    "principal.registered": [1],
    "principal.renamed": [1],
    "principal.revoked": [1],
    "slot.policy_set": [1, 2],
    "slot.removed": [1],
    "schema.draft_submitted": [1],
    "schema.compiled": [1],
    "schema.confirmed": [1],
    "schema.rejected": [1],
    "schema.superseded": [1],
    "schema.migration_started": [1],
    "schema.switched": [1],
    "schema.migration_failed": [1],
    "source.recorded": [1],
    "write.head": [1],
    "write.base": [1],
    "write.derived": [1],
    "item.created": [1],
    "item.merged": [1],
    "item.refreshed": [1],
    "item.superseded": [1],
    "item.resolved": [1],
    "deletion.confirmed": [1],
    "deletion.cancelled": [1],
    "deletion.executed": [1],
    "premise.changed": [1],
  },
  2: {
    "principal.scope_changed": [2],
    "principal.revoked": [2],
    "slot.policy_set": [3],
    "schema.compiled": [2, 3],
    "item.created": [2],
    "item.refreshed": [2],
    "deletion.confirmed": [2],
    "deletion.executed": [2],
  },
  3: {
    "principal.registered": [2],
    "principal.scope_changed": [3],
    "slot.policy_set": [4],
    "schema.compiled": [4],
  },
  4: {
    "schema.compiled": [5],
  },
};

describe("event format versions (§1.7)", () => {
  it("together are FORMAT_VERSIONS, each (type, v) in one version only", () => {
    const all = EVENT_FORMAT_VERSIONS.flatMap(pairs);
    expect(new Set(all).size).toBe(all.length);
    expect(all.sort()).toEqual(pairs(FORMAT_VERSIONS));
    expect(EVENT_FORMAT).toBe(EVENT_FORMAT_VERSIONS.length);
  });

  it("every settled version is as its copy, and every version but the latest is settled", () => {
    for (const [n, copy] of Object.entries(SETTLED))
      expect(pairs(EVENT_FORMAT_VERSIONS[Number(n) - 1] ?? {}), `version ${n}`).toEqual(
        pairs(copy),
      );
    for (let n = 1; n < EVENT_FORMAT; n++) expect(SETTLED[n], `version ${n}`).toBeDefined();
  });

  it("a type added after the first version starts at the version that adds it (§1.6)", () => {
    for (const t of EVENT_TYPES) {
      const since = EVENT_FORMAT_VERSIONS.findIndex((a) => Object.hasOwn(a, t)) + 1;
      expect(since, t).toBeGreaterThan(0);
      if (since > 1) expect(Math.min(...FORMAT_VERSIONS[t as EventType]), t).toBe(since);
    }
    expect(FORMAT_VERSIONS["principal.scope_changed"]).toEqual([2, 3, 4]);
  });

  it("an event belongs to the lowest version that holds its (type, v)", () => {
    expect(eventFormatVersion("write.base", 1)).toBe(1);
    expect(eventFormatVersion("slot.policy_set", 2)).toBe(1);
    expect(eventFormatVersion("slot.policy_set", 3)).toBe(2);
    expect(eventFormatVersion("principal.scope_changed", 2)).toBe(2);
    expect(eventFormatVersion("deletion.confirmed", 2)).toBe(2);
    // A connection with `saveslot.artifact` (§5.3 «Versions»): version 3.
    expect(eventFormatVersion("principal.registered", 1)).toBe(1);
    expect(eventFormatVersion("principal.registered", 2)).toBe(3);
    expect(eventFormatVersion("principal.scope_changed", 3)).toBe(3);
    // A member (§5.3): version 5.
    expect(eventFormatVersion("principal.registered", 3)).toBe(5);
    expect(eventFormatVersion("principal.scope_changed", 4)).toBe(5);
    expect(eventFormatVersion("principal.revoked", 3)).toBe(5);
    // A write made on a page (§5.6, §5.7): version 5.
    expect(eventFormatVersion("write.head", 1)).toBe(1);
    expect(eventFormatVersion("write.head", 2)).toBe(5);
    // An op without a base write that cites an older source (§5.7): version 5.
    expect(eventFormatVersion("write.head", 3)).toBe(5);
    expect(eventFormatVersion("source.recorded", 2)).toBe(5);
    // Values put right (§5.14), a type added after the first version: from 5 on.
    expect(eventFormatVersion("values.resettled", 5)).toBe(5);
    expect(eventFormatVersion("values.resettled", 1)).toBeUndefined();
    // A premise's mark repointed (§5.10): version 5.
    expect(eventFormatVersion("premise.changed", 1)).toBe(1);
    expect(eventFormatVersion("premise.changed", 2)).toBe(5);
    for (const [t, v] of [
      ["principal.scope_changed", 1],
      ["write.base", 2],
      ["write.base", "1"],
      ["principal.suspended", 1],
      ["__proto__", 1],
      ["constructor", 1],
    ] as const)
      expect(eventFormatVersion(t, v), `${t}@${String(v)}`).toBeUndefined();
  });
});
