// The reference's derived side on fixed logs (derived.ts): a rule's groups, the mappings a log
// leaves, and the derived blocks a deletion lists (03-deletion «Content derived from source data»; 09 §5.7).

import { describe, expect, it } from "vitest";
import { derivedBlocksListed, groupsOf, keysDue, keyText, mappingsOf } from "./derived.ts";

const D1 = keyText(["2026-11-01"]);
const D2 = keyText(["2026-11-02"]);

describe("groupsOf", () => {
  it("sums by the key field; a filter keeps only rows it is true for", () => {
    const rows = [
      { date: "2026-11-01", kcal: "500" },
      { date: "2026-11-01", kcal: "50" },
      { date: "2026-11-02", kcal: "300" },
    ];
    expect(groupsOf({ by: "date", agg: "sum", of: "kcal" }, rows)).toEqual(
      new Map([
        [D1, "550"],
        [D2, "300"],
      ]),
    );
    expect(
      groupsOf({ by: "date", agg: "sum", of: "kcal", where: { field: "kcal", above: 100 } }, rows),
    ).toEqual(
      new Map([
        [D1, "500"],
        [D2, "300"],
      ]),
    );
    expect(groupsOf({ by: "date", agg: "count", of: "kcal" }, rows).get(D1)).toBe("2");
  });
});

describe("mappingsOf", () => {
  it("a key registers; the latest key holds; a write without one keeps the holder", () => {
    const m = mappingsOf([
      { seq: 3, op: 2, table: "t2", partition: "p_a", key: D1, emptied: false },
      { seq: 5, op: 4, table: "t2", partition: "p_a", emptied: false },
      { seq: 7, op: 6, table: "t2", partition: "p_a", key: D1, emptied: false },
    ]);
    expect(m.get("t2")?.get("p_a")).toEqual({ key: D1, holder: 7 });
  });

  it("a switch gives up the table's mappings even with no derived write in it (a counterexample's shape)", () => {
    // The rule changed so that no group has rows: the switch writes nothing there, and no mapping
    // is left.
    const m = mappingsOf([
      { seq: 3, op: 2, table: "t2", partition: "p_a", key: D1, emptied: false },
      { seq: 6, op: 6, switched: ["t2"] },
    ]);
    expect(m.get("t2")?.size).toBe(0);
  });

  it("a switch's own writes register again those with rows", () => {
    const m = mappingsOf([
      { seq: 3, op: 2, table: "t2", partition: "p_a", key: D1, emptied: false },
      { seq: 4, op: 2, table: "t2", partition: "p_b", key: D2, emptied: false },
      { seq: 6, op: 6, switched: ["t2"] },
      { seq: 7, op: 6, table: "t2", partition: "p_a", key: D1, emptied: false },
    ]);
    expect([...(m.get("t2") ?? [])]).toEqual([["p_a", { key: D1, holder: 7 }]]);
  });

  it("a holder pending deletion keeps the mapping; a holder removed clears it", () => {
    const log = [{ seq: 3, op: 2, table: "t2", partition: "p_a", key: D1, emptied: false }];
    expect(mappingsOf(log).get("t2")?.size).toBe(1);
    expect(mappingsOf(log, new Set([3])).get("t2")?.size).toBe(0);
  });
});

describe("derivedBlocksListed", () => {
  const write = (seq: number, partition: string, readPos: number, hasKey: boolean) => ({
    seq,
    table: "t2",
    partition,
    readPos,
    reads: ["t1"],
    hasKey,
    hasChecksum: true,
  });

  it("the emptied group's holding key; every checksum read after the contribution; no holding key otherwise", () => {
    const listed = derivedBlocksListed({
      writes: [write(3, "p_a", 2, true), write(5, "p_b", 4, true), write(7, "p_a", 6, false)],
      takenAway: [{ table: "t1", seq: 4 }],
      holders: new Map([
        ["p_a", 3],
        ["p_b", 5],
      ]),
      empty: ["p_b"],
      current: new Set(["t2"]),
    });
    expect([...listed].sort()).toEqual(["5 checksum", "5 key", "7 checksum"]);
  });

  it("a key no longer holding its mapping is listed with its checksum", () => {
    const listed = derivedBlocksListed({
      writes: [write(3, "p_a", 2, true), write(7, "p_a", 6, true)],
      takenAway: [{ table: "t1", seq: 2 }],
      holders: new Map([["p_a", 7]]),
      empty: [],
      current: new Set(["t2"]),
    });
    expect([...listed].sort()).toEqual(["3 checksum", "3 key", "7 checksum"]);
  });

  it("a holding key registered from rows the deletion leaves is not listed, though the group empties", () => {
    const listed = derivedBlocksListed({
      writes: [write(3, "p_a", 2, true), write(9, "p_a", 8, false)],
      takenAway: [{ table: "t1", seq: 8 }],
      holders: new Map([["p_a", 3]]),
      empty: ["p_a"],
      current: new Set(["t2"]),
    });
    expect([...listed].sort()).toEqual(["9 checksum"]);
  });

  it("an emptied group's holding key whose source an earlier deletion took away", () => {
    // Alpha (seq 2) registered p_a (holder 3); beta (seq 4) joined it (write 5, no key). An earlier
    // deletion took alpha away; this one takes beta and empties the group.
    const listed = derivedBlocksListed({
      writes: [write(3, "p_a", 2, true), write(5, "p_a", 4, false)],
      takenAway: [{ table: "t1", seq: 4 }],
      takenEarlier: [{ table: "t1", seq: 2 }],
      holders: new Map([["p_a", 3]]),
      empty: ["p_a"],
      current: new Set(["t2"]),
    });
    expect([...listed].sort()).toEqual(["3 key", "5 checksum"]);
  });

  it("a group already empty: the deletion of the holder's source lists its holding key", () => {
    // Alpha (seq 2) registered p_a (holder 3), then was revoked: the group has no rows. Deleting
    // alpha lists the holding key.
    const listed = derivedBlocksListed({
      writes: [write(3, "p_a", 2, true), write(5, "p_a", 4, false)],
      takenAway: [{ table: "t1", seq: 2 }],
      holders: new Map([["p_a", 3]]),
      empty: ["p_a"],
      current: new Set(["t2"]),
    });
    expect([...listed].sort()).toEqual(["3 checksum", "3 key", "5 checksum"]);
  });

  it("condition 2 at any position: the holder's source taken earlier, the later row deleted now", () => {
    // Alpha (seq 2) registered p_a (holder 3); beta (seq 6) joined after the holder's read_pos. An
    // earlier deletion took alpha; beta was revoked; deleting beta now lists the holding key, its
    // contribution after the holder's read_pos.
    const listed = derivedBlocksListed({
      writes: [write(3, "p_a", 2, true), write(7, "p_a", 6, false)],
      takenAway: [{ table: "t1", seq: 6 }],
      takenEarlier: [{ table: "t1", seq: 2 }],
      holders: new Map([["p_a", 3]]),
      empty: ["p_a"],
      current: new Set(["t2"]),
    });
    expect([...listed].sort()).toEqual(["3 key", "7 checksum"]);
  });

  it("a deletion only on another table does not list it; one on a table it reads does, though another may list it already", () => {
    const other = derivedBlocksListed({
      writes: [write(3, "p_a", 2, true)],
      takenAway: [{ table: "t9", seq: 4 }],
      takenEarlier: [{ table: "t1", seq: 2 }],
      holders: new Map([["p_a", 3]]),
      empty: ["p_a"],
      current: new Set(["t2"]),
    });
    expect([...other]).toEqual([]);
    // The same once the source is taken by an earlier deletion, whether that one lists the key or not.
    const again = derivedBlocksListed({
      writes: [write(3, "p_a", 2, true)],
      takenAway: [{ table: "t1", seq: 4 }],
      takenEarlier: [{ table: "t1", seq: 2 }],
      holders: new Map([["p_a", 3]]),
      empty: ["p_a"],
      current: new Set(["t2"]),
    });
    expect([...again]).toEqual(["3 key"]);
  });

  it("a key no longer holding its mapping, its sources taken earlier, the last row's after its read_pos", () => {
    // Alpha (seq 2) registered p_a (write 3) and was deleted while beta (seq 4) kept the group; a
    // switch registered it again (write 7). Deleting beta lists both, the group with rows or not.
    const listed = derivedBlocksListed({
      writes: [write(3, "p_a", 2, true), write(7, "p_a", 6, true)],
      takenAway: [{ table: "t1", seq: 4 }],
      takenEarlier: [{ table: "t1", seq: 2 }],
      holders: new Map([["p_a", 7]]),
      empty: [],
      current: new Set(["t2"]),
    });
    expect([...listed].sort()).toEqual(["3 key", "7 checksum"]);
  });

  it("a dropped derived table's holding key is listed with its checksum", () => {
    const listed = derivedBlocksListed({
      writes: [write(3, "p_a", 2, true)],
      takenAway: [{ table: "t1", seq: 2 }],
      holders: new Map([["p_a", 3]]),
      empty: [],
      current: new Set(),
    });
    expect([...listed].sort()).toEqual(["3 checksum", "3 key"]);
  });
});

describe("keysDue", () => {
  const w = (seq: number, op: number, partition: string, emptied = false) => ({
    seq,
    op,
    table: "t2",
    partition,
    emptied,
  });
  it("a first appearance; a group back after its holder was listed; a switch's writes; never an emptied one", () => {
    const due = keysDue([
      { ...w(3, 2, "p_a"), key: "k" },
      w(5, 4, "p_a"),
      w(7, 6, "p_a", true),
      { seq: 8, keysListed: new Set([3]) },
      { ...w(10, 9, "p_a"), key: "k" },
      w(12, 11, "p_a"),
      { seq: 13, op: 13, switched: ["t2"] },
      { ...w(14, 13, "p_a"), key: "k" },
      { ...w(15, 13, "p_b"), key: "j" },
    ]);
    expect([...due]).toEqual([
      [3, true],
      [5, false],
      [7, false],
      [10, true],
      [12, false],
      [14, true],
      [15, true],
    ]);
  });
});
