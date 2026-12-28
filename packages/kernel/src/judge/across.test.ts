// What a switch superseded on a row, for a deletion's replay (03-data-model/03-deletion.md «Replay
// rules», "Across a schema switch"): what the log says it did; and of what is pending at it only in
// the replay, by the unit its item was opened with, whatever was grouped since. Fictional data.

import type { FieldId, Seq } from "@fluxvita/saveslot-contract-core";
import type { Op } from "@fluxvita/saveslot-reference";
import { EVENT } from "@fluxvita/saveslot-reference/testing";
import { describe, expect, it } from "vitest";
import { acrossSwitches } from "./across.ts";
import { emptyState, judgeOp } from "./judge.ts";
import { contributionKey, type OpRecord, type RowCrossing } from "./model.ts";
import { replayDeletion } from "./replay-deletion.ts";
import { deletedContributions, shape, toInput } from "./scenarios.fixture.ts";

const put = (op: number, value: string, seen: number): Op =>
  ({
    kind: "write",
    op,
    event: op + 1,
    seen,
    fields: { f2: { value, sources: [`S${op}`], explicit: true } },
    acknowledge: ["overwrite"],
  }) as unknown as Op;
/** Honey, mint over it, jam on the first version, then jelly by the writer of jam, having read it. */
const OPS = [put(10, "honey", 0), put(20, "mint", 10), put(30, "jam", 10), put(40, "jelly", 30)];
const JAM = contributionKey(31 as Seq, "f2" as FieldId);
const GROUP = ["f2", "f3"] as FieldId[];

/** The row with the switch that removed f3 after it; the unit jam's item was opened with, and now. */
function row(o: { item: readonly FieldId[]; now?: true; superseded: readonly string[] }) {
  const from = {
    ...shape({ ...EVENT, ...(o.now ? { groups: [GROUP] } : {}) }),
    referable: true,
  };
  const to = { ...from, fields: from.fields.filter((f) => f !== "f3"), groups: [] };
  let state = emptyState(from);
  const records: OpRecord[] = [];
  for (const x of OPS) {
    const r = judgeOp(state, toInput(x));
    records.push(r.judgement.record);
    state = r.state;
  }
  const crossing: RowCrossing = {
    op: 50 as never,
    event: 51 as Seq,
    from,
    to,
    convert: (_, c) => c,
    closes: new Set(["f3" as FieldId]),
    units: { candidates: new Map([[JAM, o.item]]), awaiting: new Map() },
    superseded: { candidates: new Set(o.superseded), awaiting: new Set() },
  };
  const across = acrossSwitches([crossing], records);
  return (...gone: string[]) => {
    const { state: after } = replayDeletion(
      to,
      across,
      deletedContributions(OPS, new Set(gone), false),
    );
    return [
      ...new Set(
        after.items
          .filter((x) => x.event === 31 && x.target === "f2")
          .map(
            (x) =>
              `${x.status}${x.status === "candidate" && after.closedCandidate(x.event, x.target) ? " superseded" : ""}`,
          ),
      ),
    ];
  };
}

describe("a candidate whose item a later write closed before a switch that removed a field", () => {
  it("was not superseded by it: in effect once what it was at odds with is deleted", () => {
    const after = row({ item: GROUP, now: true, superseded: [] });
    expect(after("S20", "S40")).toEqual(["applied"]);
    expect(after("S20")).toEqual(["applied"]);
  });

  it("stays superseded when the log says the switch did it", () => {
    const after = row({ item: GROUP, now: true, superseded: [JAM] });
    expect(after("S20", "S40")).toEqual(["candidate superseded"]);
  });

  it.each([
    ["grouped when written, alone at the switch", GROUP, undefined, "candidate superseded"],
    ["alone when written, grouped at the switch", ["f2"] as FieldId[], true, "candidate"],
  ] as const)(
    "pending at the switch in the replay, by the unit of its item: %s",
    (_, item, now, then) => {
      const after = row({ item, ...(now ? { now } : {}), superseded: [] });
      expect(after("S40")).toEqual([then]);
    },
  );
});
