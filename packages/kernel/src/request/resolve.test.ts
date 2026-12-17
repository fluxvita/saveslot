// Checking and normalizing a resolve request (04-contract `resolve`; 04-contract-types
// `ResolveParams`): what does not depend on the tenant's state.

import { describe, expect, it } from "vitest";
import { normalizeResolve } from "./resolve.ts";

const ID = `pi_${"7".repeat(16)}`;
const ok = (params: unknown) => {
  const r = normalizeResolve(params);
  if (!r.ok) throw new Error(JSON.stringify(r.error));
  return r.request;
};
const refused = (params: unknown) => {
  const r = normalizeResolve(params);
  return r.ok ? undefined : r.error;
};

describe("normalizeResolve", () => {
  it("a deletion's cancel: taken, with no item version needed", () => {
    expect(ok({ id: ID, decision: "cancel" })).toMatchObject({ id: ID, decision: "cancel" });
  });

  it("the item, the decision, the item version, the candidate, the note", () => {
    const r = ok({
      id: ID,
      decision: "take_candidate",
      item_ver: `iv_${"7".repeat(16)}.41.0`,
      candidate: 1,
      note: "the later one",
    });
    expect(r).toMatchObject({
      id: ID,
      decision: "take_candidate",
      itemVer: { op: 41, restoreCount: 0 },
      candidate: 1,
      note: "the later one",
      evidence: [],
    });
    // Without `task` and `idempotency_key`: the request's content for its key.
    expect(ok({ id: ID, decision: "keep_effective", task: "t" }).requestKey.content).toBe(
      ok({ id: ID, decision: "keep_effective" }).requestKey.content,
    );
    expect(ok({ id: ID, decision: "reject", idempotency_key: "k" }).requestKey).toMatchObject({
      idempotencyKey: "k",
      fingerprint: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
  });

  it.each([
    [
      "an unknown key",
      { id: ID, decision: "reject", why: 1 },
      { code: "invalid_argument", param: "why" },
    ],
    ["no id", { decision: "reject" }, { code: "invalid_argument", reason: "missing", param: "id" }],
    ["another kind of ID", { id: `r_${"1".repeat(26)}`, decision: "reject" }, { param: "id" }],
    ["an unknown decision", { id: ID, decision: "maybe" }, { param: "decision" }],
    [
      "another item's version",
      { id: ID, decision: "reject", item_ver: `iv_${"8".repeat(16)}.41.0` },
      { reason: "malformed", param: "item_ver" },
    ],
    [
      "a candidate with another decision",
      { id: ID, decision: "keep_effective", candidate: 0 },
      { reason: "malformed", param: "candidate" },
    ],
    [
      "a negative candidate",
      { id: ID, decision: "take_candidate", candidate: -1 },
      { reason: "malformed", param: "candidate" },
    ],
    ["an empty note", { id: ID, decision: "reject", note: "" }, { param: "note" }],
    [
      "a note too large",
      { id: ID, decision: "reject", note: "x".repeat(32 * 1024 + 1) },
      { code: "too_large", param: "note" },
    ],
    [
      "more than 1,000 evidence segments",
      {
        id: ID,
        decision: "reject",
        evidence: Array.from({ length: 1001 }, (_, k) => ({
          kind: "source_ref",
          id: `s_${String(k).padStart(16, "0")}`,
        })),
      },
      {
        code: "too_large",
        reason: "evidence_segments",
        param: "evidence",
        limit: 1000,
        actual: 1001,
      },
    ],
    [
      "evidence holding a file encoded as base64, though the decision writes nothing",
      {
        id: ID,
        decision: "reject",
        evidence: [{ kind: "user_message", text: `data:image/png;base64,${"QUJD".repeat(1100)}` }],
      },
      {
        code: "validation_failed",
        reason: "write",
        details: [{ path: "evidence/0/text", code: "binary_payload" }],
      },
    ],
  ])("refuses %s", (_, params, error) => {
    expect(refused(params)).toMatchObject(error);
  });

  it.each([
    ["a later decision", { id: ID, decision: "accept_all" }, "decision"],
    [
      "evidence_by_field",
      { id: ID, decision: "confirm", evidence_by_field: {} },
      "evidence_by_field",
    ],
    ["diff_upto", { id: ID, decision: "confirm", diff_upto: 3 }, "diff_upto"],
  ])("%s: not in this version", (_, params, param) => {
    expect(refused(params)).toMatchObject({ code: "not_in_this_version", param });
  });
});
