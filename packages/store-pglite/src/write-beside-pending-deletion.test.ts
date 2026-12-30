// A row whose creating write a pending deletion takes, and which still has a value: by a constant a
// schema switch filled in, or by two later writes, neither of which gave every required field. It is
// not gone, and a request to it is judged as usual (03-deletion.md
// «Cancelling a deletion and the grace period»). One of its writes ends at a day of the deleted
// source, so its interval as written is among the blocks the deletion lists. Fictional values.

import { describe, expect, it } from "vitest";
import {
  AMOUNT,
  B,
  budget,
  draft,
  drop,
  end,
  entity,
  finish,
  holding,
  type Op,
  rows,
  same,
  say,
  seenNow,
  shown,
  start,
  T,
  text,
  useFilledConstants,
  ver,
  w,
} from "./testing/filled-constants.fixture.ts";

useFilledConstants();

const OWNER = text("owner");
const NOTE = text("note", { required: true, backfill: { const: "unset" } });

const constant = async () => {
  await draft([budget([AMOUNT, OWNER, text("note")])]);
  await start("we said secretword", "2026-10-01", { amount: "1" });
  await say("we said away", {
    intent: "revoke",
    valid_from: "2026-11-03",
    valid_to: "2026-11-07",
  });
  await draft([budget([AMOUNT, OWNER, NOTE])]);
  await say("we said owner", { valid_from: "2026-10-15", set: { owner: "ann" } });
};

const writes = async () => {
  await draft([budget([AMOUNT, text("owner", { required: true })])]);
  await say("we said secretword", {
    intent: "insert",
    valid_from: "2026-10-01",
    valid_to: "2026-12-20",
    set: { amount: "1", owner: "al" },
  });
  await say("we said amount", { valid_from: "2026-10-10", set: { amount: "3" } });
  await say("we said owner", { valid_from: "2026-10-15", set: { owner: "ann" } });
};

/** The row, its creating write under a pending deletion; the operation of the write that stays. */
const besidePending = async (history: () => Promise<void>) => {
  await history();
  const [{ op }] = await rows("SELECT max(op) AS op FROM log_events");
  const before = await shown();
  const d = await drop("secretword");
  await same();
  // It still reads.
  expect(await shown()).not.toEqual([]);
  return { id: d.id, op: Number(op), before };
};

type Result = "applied" | "candidate";
/**
 * Each request, and what becomes of it by one who had last seen the row before the deletion, on the
 * row with a constant and on the one with two writes. The two writes had ended with the deleted one:
 * the deletion changes both fields from that day on, which each request here reaches.
 */
const REQUESTS: readonly (readonly [string, Op, Result, Result])[] = [
  [
    "a write of a field",
    { valid_from: "2026-12-10", set: { amount: "2" } },
    "candidate",
    "candidate",
  ],
  [
    "a write of another",
    { valid_from: "2026-12-10", set: { owner: "ben" } },
    "applied",
    "candidate",
  ],
  ["a revoke", { intent: "revoke", valid_from: "2026-12-10" }, "candidate", "candidate"],
];

describe.each([
  ["a constant alone", constant, 0],
  ["two writes, neither its first,", writes, 1],
] as const)("a row %s still gives a value, its deletion pending", (_name, history, nth) => {
  it.each(
    REQUESTS.flatMap(([what, op, ...before]) => [
      [what, "since", op, "applied"] as const,
      [what, "before", op, before[nth]] as const,
    ]),
  )(
    "%s, the row last seen %s the deletion, is judged; the deletion is carried out, not cancelled",
    async (_, when, op, result) => {
      const { id } = await besidePending(history);
      const was = await shown();
      const seen = when === "since" ? await seenNow() : ver;
      const r = await w("we said later", [
        { table: "budget", entity, ver: seen, intent: "update", ...op },
      ]);
      expect(Object.values(r.ops[0].fields as Record<string, Op[]>).flat()).toMatchObject([
        { result },
      ]);
      const open = await rows(
        "SELECT type FROM pending_items WHERE state = 'open' AND target_row = $1",
        [entity],
      );
      if (result === "applied") {
        expect(await shown()).not.toEqual(was);
        expect(open).toEqual([]);
      } else {
        // What it saw went with the deletion: a conflict, for someone to decide.
        expect(await shown()).toEqual(was);
        expect(open).toEqual([{ type: "conflict" }]);
      }
      await same();
      // 07-scope-v1 «Cancellations in this version».
      await expect(end("cancelled", id)).rejects.toMatchObject({
        detail: { reason: "not_implemented", kind: "ops_after_deletion" },
      });
      await finish("executed", id, ["secretword", "2026-10-01"]);
    },
    T,
  );

  // 04-contract: a write on a row a pending deletion affects is not undone before that is over.
  it(
    "an undo is refused for the pending deletion, as on any row it affects",
    async () => {
      const { id, op } = await besidePending(history);
      await expect(
        w("we said back", [{ table: "budget", entity, revert: { undo: op } }]),
      ).rejects.toMatchObject({
        code: "invalid_argument",
        detail: { reason: "pending_deletion_target" },
      });
      await finish("executed", id, ["secretword", "2026-10-01"]);
    },
    T,
  );

  // 07-scope-v1 «The grace period of 24 hours, cancelling (without checking the item version), writes
  // and resends within the grace period».
  it(
    "once the deletion is carried out, a request that read the row since is judged as before it",
    async () => {
      const { id } = await besidePending(history);
      await finish("executed", id, ["secretword", "2026-10-01"]);
      for (const [, op] of REQUESTS) {
        const was = await shown();
        const r = await w("we said later", [
          { table: "budget", entity, ver: await seenNow(), intent: "update", ...op },
        ]);
        expect(Object.values(r.ops[0].fields as Record<string, Op[]>).flat()).toMatchObject([
          { result: "applied" },
        ]);
        expect(await shown()).not.toEqual(was);
        await same();
      }
      expect(await holding(["secretword", "2026-10-01"])).toEqual([]);
    },
    T,
  );

  it(
    "once the deletion is carried out, a request that had not seen it is refused and changes nothing",
    async () => {
      // As on any row (07-scope-v1 §3.4): read the row again, then write.
      const { id } = await besidePending(history);
      await finish("executed", id, ["secretword", "2026-10-01"]);
      const was = await shown();
      const count = async () => (await rows("SELECT count(*) AS n FROM log_events"))[0].n;
      const events = await count();
      for (const [, op] of REQUESTS)
        await expect(
          w("we said later", [{ table: "budget", entity, ver, intent: "update", ...op }]),
        ).rejects.toMatchObject({ detail: { reason: "not_implemented", deletions: [id] } });
      expect(await count()).toBe(events);
      expect(await shown()).toEqual(was);
    },
    T,
  );

  // One of the two deletions lists the interval of the first write, the other that of the last.
  it.each([
    ["the one of its creating write", 0],
    ["the other", 1],
  ] as const)(
    "with two deletions, %s carried out and the other pending, a request that read the row since is judged",
    async (_, first) => {
      await history();
      await say("we said spare", {
        valid_from: "2026-11-10",
        valid_to: "2026-11-20",
        set: { amount: "7" },
      });
      const ids = [(await drop("secretword")).id, (await drop("we said spare")).id];
      expect(await shown()).not.toEqual([]);
      await finish("executed", ids[first] as string);
      for (const [, op] of REQUESTS) {
        const was = await shown();
        const r = await w("we said later", [
          { table: "budget", entity, ver: await seenNow(), intent: "update", ...op },
        ]);
        expect(Object.values(r.ops[0].fields as Record<string, Op[]>).flat()).toMatchObject([
          { result: "applied" },
        ]);
        expect(await shown()).not.toEqual(was);
        await same();
      }
      await finish("executed", ids[1 - first] as string, ["secretword", "we said spare"]);
    },
    T,
  );

  it(
    "with nothing written meanwhile, cancelling gives the row back as it was",
    async () => {
      const { id, before } = await besidePending(history);
      await end("cancelled", id);
      expect(await shown()).toEqual(before);
      expect(await holding(["secretword"])).not.toEqual([]);
      await same();
    },
    T,
  );
});

const both = () => draft([budget([AMOUNT, text("owner", { required: true })])]);
const ask = async (op: Op, seen: string) =>
  w("we said later", [{ table: "budget", entity, ver: seen, intent: "update", ...op }]);

// The first write and one of `owner` deleted, a candidate the deletion puts in effect gives the owner.
it.each([
  ["the write overtaking the candidate carried out", "we said overtaking"],
  ["the creating write carried out", "secretword"],
] as const)(
  "a row a candidate put in effect holds up is judged, %s and the other pending",
  async (_, first) => {
    await both();
    const open = { valid_from: "2026-10-10", valid_to: "open", acknowledge: ["overwrite"] };
    await say("we said secretword", {
      intent: "insert",
      valid_from: "2026-10-01",
      valid_to: "open",
      set: { amount: "1", owner: "al" },
    });
    const created = ver;
    await say("we said overtaking", { ...open, set: { owner: "eve" } });
    const overtaking = ver;
    await say("we said candidate", { ...open, set: { owner: "cy" } }, created, B);
    expect(await rows("SELECT type FROM pending_items WHERE state = 'open'")).toEqual([
      { type: "conflict" },
    ]);
    await say("we said amount", { ...open, set: { amount: "3" } }, overtaking);
    const ids = {
      "we said overtaking": (await drop("we said overtaking")).id,
      secretword: (await drop("secretword")).id,
    };
    expect(await rows("SELECT 1 FROM row_origins WHERE row_id = $1", [entity])).toEqual([]);
    const was = await shown();
    expect(was).toEqual([expect.stringContaining("cy")]);
    await finish("executed", ids[first]);
    expect(await shown()).toEqual(was);
    for (const [, op] of REQUESTS) {
      const r = await ask(op, await seenNow());
      expect(Object.values(r.ops[0].fields as Record<string, Op[]>).flat()).toMatchObject([
        { result: "applied" },
      ]);
      expect(r.warnings).toEqual([expect.objectContaining({ code: "pending_deletion_on_target" })]);
      await same();
    }
    const other = first === "secretword" ? "we said overtaking" : "secretword";
    await finish("executed", ids[other], ["secretword", "we said overtaking"]);
  },
  T,
);

describe("a row two deletions take between them, one carried out", () => {
  /** The writes' history, the deletions of the first write and of the amount's, confirmed as listed. */
  const taken = async (...order: readonly ("secretword" | "we said amount")[]) => {
    await writes();
    const ids: Record<string, string> = {};
    for (const words of order) ids[words] = (await drop(words)).id;
    expect(await shown()).toEqual([]);
    return ids as Record<"secretword" | "we said amount", string>;
  };
  const answers = async () => {
    const at = async () => (await rows("SELECT count(*) AS n FROM log_events"))[0].n;
    const before = await at();
    const out: unknown[] = [];
    for (const [, op] of REQUESTS)
      out.push(
        await ask(op, ver).then(
          () => "taken",
          (e) => [e.code, e.detail.reason, e.detail.kind, e.detail.deletions],
        ),
      );
    expect(await at()).toBe(before);
    return out;
  };
  const each = (x: unknown) => REQUESTS.map(() => x);

  it(
    "gone by the pending one, confirmed later: not_found names it, and no longer once it is carried out",
    async () => {
      const ids = await taken("secretword", "we said amount");
      await finish("executed", ids["secretword"]);
      expect(await answers()).toEqual(
        each(["not_found", "entity", undefined, [ids["we said amount"]]]),
      );
      await finish("executed", ids["we said amount"], [
        "secretword",
        "2026-10-01",
        "we said amount",
      ]);
      expect(await answers()).toEqual(each(["not_found", "entity", undefined, undefined]));
    },
    T,
  );

  // What the one carried out made of the amount was worked out with the other pending: how far the
  // amount would reach without that one is not in the log (07-scope-v1 §3.4).
  it(
    "the pending one confirmed first: refused, not told as gone for good",
    async () => {
      const ids = await taken("we said amount", "secretword");
      await finish("executed", ids["secretword"]);
      expect(await answers()).toEqual(
        each(["internal", "not_implemented", "executed_deletion_on_row", undefined]),
      );
      await finish("executed", ids["we said amount"], [
        "secretword",
        "2026-10-01",
        "we said amount",
      ]);
      expect(await answers()).toEqual(each(["not_found", "entity", undefined, undefined]));
    },
    T,
  );

  it.each([
    ["first", ["we said note", "secretword"]],
    ["later", ["secretword", "we said note"]],
  ] as const)(
    "gone by the one carried out, the pending one confirmed %s: not_found, naming none",
    async (_, order) => {
      await draft([budget([AMOUNT, text("owner"), text("note")])]);
      await say("we said secretword", {
        intent: "insert",
        valid_from: "2026-10-01",
        valid_to: "2026-12-20",
        set: { amount: "1" },
      });
      await say("we said note", { valid_from: "2026-10-10", set: { note: "n" } });
      const ids: Record<string, string> = {};
      for (const words of order) ids[words] = (await drop(words)).id;
      await finish("executed", ids["secretword"] as string);
      expect(await answers()).toEqual(each(["not_found", "entity", undefined, undefined]));
    },
    T,
  );
});
