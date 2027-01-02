// A later deletion cancelled while an earlier one, which turned a conflict's candidate awaiting in a
// successor item, is still pending (03-deletion «Corollaries», «Cancelling a deletion and the grace
// period»). The history, on one state entity: "three" inserts it over [11-05, 11-11); "five" sets
// 5 over [11-05, 11-09); "nine early" sets 9 over [11-03, 11-05); "nine wide" (W) sets 9 over
// [11-01, 11-07) at the insert's version, a candidate against "five"; with two candidates, "nine
// narrow" (W2) sets 9 over [11-05, 11-07) at the insert's version too, in the same conflict item.
// D1 deletes "five": the conflict is cleared, W is still of high impact and goes awaiting in a
// successor S (`conflict_cleared_by_deletion`); W2, awaiting too, in a successor S2 of its own, or,
// in a log 0.5.x wrote (one successor for the earliest write), in no item. D2, confirmed after it,
// deletes another source of the entity. Cancelling D2 brings the writes back as they were with D1
// alone: each back awaiting in its successor (restored when D2 superseded it), or W2 in no item as
// 0.5.x left it, nothing opened. Fictional data.

import { appendFileSync, writeFileSync } from "node:fs";
import {
  cancelSlotDeletion,
  confirmSlotDeletion,
  previewSlotDeletion,
} from "@fluxvita/saveslot-kernel";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  C,
  CancelSuccessor,
  S,
  S2,
  type Said,
  TENANT,
} from "./testing/cancel-successor.fixture.ts";
import { openReusable } from "./testing/reusable-store.fixture.ts";

// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
const T = 180_000;

let h: CancelSuccessor;
beforeAll(async () => {
  h = new CancelSuccessor(
    await openReusable("saveslot-cancel-successor-"),
    await openReusable("saveslot-cancel-successor-scratch-"),
    await openReusable("saveslot-cancel-successor-put-"),
  );
}, T);
afterAll(async () => {
  await h?.s.close();
  await h?.scratch.close();
  await h?.put?.close();
  h?.close();
}, T);
beforeEach(() => h.reset(), T);

const history = (two: boolean) => h.history(two);
const deleteSaid = (text: Said, name: string) => h.deleteSaid(text, name);
const oldDeleteFive = () => h.oldDeleteFive();
const cancel = (id: string) => h.cancel(id);
const refusal = (id: string) => h.refusal(id);
const items = () => h.items();
const pendingOf = (text: Said) => h.pendingOf(text);
const restated = () => h.restated();
const deletionState = (id: string) => h.deletionState(id);
const tail = () => h.tail();
const replaysTheSame = () => h.replaysTheSame();
const carryOut = (id: string) => h.carryOut(id);
const named = () => h.named();
const receipt = (cancelled: Any) => h.receipt(cancelled);

describe("a later deletion cancelled while an earlier one that opened an awaiting successor is pending (03-deletion «Corollaries»)", () => {
  // Each case: D1 deletes "five", D2 `second`; D2 cancelled. The cancellation goes through and
  // opens no item; D1 stays pending, and carried out afterwards; replays agree throughout.
  const cases: {
    name: string;
    two: boolean;
    second: Said;
    receipt: { rows: number; reverted: string[]; restored: string[] };
    restated: string[];
    items: string[];
    wide: string;
    narrow?: string;
    /** D1 as 0.5.x wrote it (`oldDeleteFive`). */
    old?: boolean;
  }[] = [
    {
      name: "one candidate, D2 deletes W's own source: S, which D2 superseded, restored; W back awaiting in it",
      two: false,
      second: "nine wide",
      receipt: { rows: 0, reverted: [], restored: [S] },
      restated: [],
      items: [`${C}: superseded`, `${S}: open`],
      wide: `awaiting in ${S}`,
    },
    {
      name: "one candidate, D2 puts W in effect (deletes the insert's source): S restored, W restated awaiting in it",
      two: false,
      second: "three",
      receipt: { rows: 1, reverted: ["nine wide"], restored: [S] },
      restated: ["nine wide: awaiting"],
      items: [`${C}: superseded`, `${S}: open`],
      wide: `awaiting in ${S}`,
    },
    {
      name: 'two candidates, each with its own successor, D2 deletes "nine early": S2, which D2 superseded, restored; W2 restated awaiting in it',
      two: true,
      second: "nine early",
      receipt: { rows: 1, reverted: ["nine narrow"], restored: [S2] },
      restated: ["nine narrow: awaiting"],
      items: [`${C}: superseded`, `${S}: open`, `${S2}: open`],
      wide: `awaiting in ${S}`,
      narrow: `awaiting in ${S2}`,
    },
    {
      name: "two candidates, each with its own successor, D2 deletes W2's own source: S2 restored; W2 back awaiting in it",
      two: true,
      second: "nine narrow",
      receipt: { rows: 0, reverted: [], restored: [S2] },
      restated: [],
      items: [`${C}: superseded`, `${S}: open`, `${S2}: open`],
      wide: `awaiting in ${S}`,
      narrow: `awaiting in ${S2}`,
    },
    {
      name: "two candidates, each with its own successor, D2 deletes the insert's source: both restated awaiting, S and S2 restored",
      two: true,
      second: "three",
      receipt: { rows: 1, reverted: ["nine wide", "nine narrow"], restored: [S2, S] },
      restated: ["nine narrow: awaiting", "nine wide: awaiting"],
      items: [`${C}: superseded`, `${S}: open`, `${S2}: open`],
      wide: `awaiting in ${S}`,
      narrow: `awaiting in ${S2}`,
    },
    {
      name: "two candidates, each with its own successor, D2 deletes W's own source: S restored; W2 awaiting in S2 throughout",
      two: true,
      second: "nine wide",
      receipt: { rows: 0, reverted: [], restored: [S] },
      restated: [],
      items: [`${C}: superseded`, `${S}: open`, `${S2}: open`],
      wide: `awaiting in ${S}`,
      narrow: `awaiting in ${S2}`,
    },
    {
      name: 'two candidates as 0.5.x writes them (one successor for the earliest write), D2 deletes "nine early": W2, in effect with D2, back awaiting in no item; nothing opened',
      two: true,
      old: true,
      second: "nine early",
      receipt: { rows: 1, reverted: ["nine narrow"], restored: [] },
      restated: ["nine narrow: awaiting"],
      items: [`${C}: superseded`, `${S}: open`],
      wide: `awaiting in ${S}`,
      narrow: "awaiting in no item",
    },
    {
      name: "two candidates as 0.5.x writes them (one successor for the earliest write), D2 deletes W2's own source: W2 back awaiting in no item; nothing opened",
      two: true,
      old: true,
      second: "nine narrow",
      receipt: { rows: 0, reverted: [], restored: [] },
      restated: [],
      items: [`${C}: superseded`, `${S}: open`],
      wide: `awaiting in ${S}`,
      narrow: "awaiting in no item",
    },
    {
      name: "two candidates as 0.5.x writes them (one successor for the earliest write), D2 deletes the insert's source: both restated awaiting, S restored, W2 in no item",
      two: true,
      old: true,
      second: "three",
      receipt: { rows: 1, reverted: ["nine wide", "nine narrow"], restored: [S] },
      restated: ["nine narrow: awaiting", "nine wide: awaiting"],
      items: [`${C}: superseded`, `${S}: open`],
      wide: `awaiting in ${S}`,
      narrow: "awaiting in no item",
    },
    {
      name: "two candidates as 0.5.x writes them (one successor for the earliest write), D2 deletes W's own source: S restored; the item Y D2 opened for W2 stays open with W2 in it",
      two: true,
      old: true,
      second: "nine wide",
      receipt: { rows: 0, reverted: [], restored: [S] },
      restated: [],
      items: [`${C}: superseded`, "awaiting of nine narrow, opened by D2: open", `${S}: open`],
      wide: `awaiting in ${S}`,
      narrow: "awaiting in awaiting of nine narrow, opened by D2",
    },
  ];
  for (const c of cases) {
    it(
      c.name,
      async () => {
        await history(c.two);
        const d1 = c.old === true ? await oldDeleteFive() : await deleteSaid("five", "D1");
        const d2 = await deleteSaid(c.second, "D2");
        const before = [...(await items()).keys()].sort();
        const cancelled = await cancel(d2.id);
        expect(await deletionState(d2.id)).toBe("cancelled");
        expect(await deletionState(d1.id)).toBe("pending");
        // No item opened: the same items as before, in the states given.
        expect([...(await items()).keys()].sort()).toEqual(before);
        expect(await named()).toEqual([...c.items].sort());
        expect(await receipt(cancelled)).toEqual(c.receipt);
        expect(await restated()).toEqual(c.restated);
        expect(await pendingOf("nine wide")).toBe(c.wide);
        if (c.narrow !== undefined) expect(await pendingOf("nine narrow")).toBe(c.narrow);
        expect(await replaysTheSame()).toEqual([]);
        await carryOut(d1.id);
        expect(await deletionState(d1.id)).toBe("executed");
        expect(await named()).toEqual([...c.items].sort());
        expect(await replaysTheSame()).toEqual([]);
      },
      T,
    );
  }

  it(
    "an earlier deletion cancelled while a later one is still pending on the row: still refused (cancellation_opens_item), nothing written",
    async () => {
      // Da deletes W ("nine wide"): the conflict item superseded, no candidate left. Db then
      // deletes "five". Cancelling Da would bring W back awaiting (Db pending): an item to open,
      // as Da is not the last pending deletion on the row.
      await history(false);
      const da = await deleteSaid("nine wide", "Da");
      const db = await deleteSaid("five", "Db");
      expect(await named()).toEqual([`${C}: superseded`]);
      const at = await tail();
      expect(await refusal(da.id)).toEqual([
        "internal",
        "not_implemented",
        "cancellation_opens_item",
      ]);
      expect(await tail()).toBe(at);
      expect(await deletionState(da.id)).toBe("pending");
      expect(await deletionState(db.id)).toBe("pending");
      expect(await replaysTheSame()).toEqual([]);
    },
    T,
  );

  it(
    "an earlier deletion cancelled after the later one was confirmed: the later one's cancellation still refused (cancellation_opens_item), nothing written",
    async () => {
      // D0 deletes the insert's source, Dp "five": W takes effect, the conflict item superseded,
      // no successor opened. d deletes W. D0 cancelled (W back a candidate with d pending, in no
      // item). Cancelling d would leave W awaiting (Dp pending) in no item, a state the log never
      // had: an item to open, as before.
      await history(false);
      const d0 = await deleteSaid("three", "D0");
      const dp = await deleteSaid("five", "Dp");
      const d = await deleteSaid("nine wide", "d");
      expect(await refusal(d0.id)).toBeUndefined();
      const at = await tail();
      expect(await refusal(d.id)).toEqual([
        "internal",
        "not_implemented",
        "cancellation_opens_item",
      ]);
      expect(await tail()).toBe(at);
      expect(await deletionState(d.id)).toBe("pending");
      expect(await deletionState(dp.id)).toBe("pending");
      expect(await replaysTheSame()).toEqual([]);
    },
    T,
  );

  it(
    "two candidates as 0.5.x writes them, an earlier deletion cancelled after the later one was confirmed: refused (cancellation_opens_item), though W2 is left in no item by the log",
    async () => {
      // D1 deletes "five" as 0.5.x wrote it: S opened for W, W2 awaiting in no item. D0 deletes the insert's source
      // (both in effect, S superseded); d deletes W2. D0 cancelled: S restored. Cancelling d would
      // leave W2 awaiting in no item; d is the last pending deletion on the row, but D0, confirmed
      // before it, was cancelled after its confirmation: the state after is not read as one the
      // log had, and the cancellation is refused as before.
      await history(true);
      const d1 = await oldDeleteFive();
      const d0 = await deleteSaid("three", "D0");
      const d = await deleteSaid("nine narrow", "d");
      expect(await refusal(d0.id)).toBeUndefined();
      expect(await named()).toEqual([`${C}: superseded`, `${S}: open`].sort());
      const at = await tail();
      expect(await refusal(d.id)).toEqual([
        "internal",
        "not_implemented",
        "cancellation_opens_item",
      ]);
      expect(await tail()).toBe(at);
      expect(await deletionState(d.id)).toBe("pending");
      expect(await deletionState(d1.id)).toBe("pending");
      expect(await replaysTheSame()).toEqual([]);
    },
    T,
  );

  it(
    "deleted, cancelled, deleted again from the same source: the new successor is restored, not the one the first cancellation superseded",
    async () => {
      await history(false);
      const d1 = await deleteSaid("five", "D1");
      await cancel(d1.id);
      const again = await deleteSaid("five", "D1 again");
      const d2 = await deleteSaid("nine wide", "D2");
      const before = [...(await items()).keys()].sort();
      const cancelled = await cancel(d2.id);
      expect([...(await items()).keys()].sort()).toEqual(before);
      const items_ = [
        `${C}: superseded`,
        `${S}: superseded`,
        "awaiting of nine wide, opened by D1 again: open",
      ].sort();
      expect(await named()).toEqual(items_);
      expect(await receipt(cancelled)).toEqual({
        rows: 0,
        reverted: [],
        restored: ["awaiting of nine wide, opened by D1 again"],
      });
      expect(await pendingOf("nine wide")).toBe(
        "awaiting in awaiting of nine wide, opened by D1 again",
      );
      expect(await deletionState(again.id)).toBe("pending");
      expect(await replaysTheSame()).toEqual([]);
      await carryOut(again.id);
      expect(await named()).toEqual(items_);
      expect(await replaysTheSame()).toEqual([]);
    },
    T,
  );
});

describe("a write left awaiting in no item: allowed by which deletions were confirmed, not by which are cancelled now (03-deletion «Cancelling a deletion and the grace period»)", () => {
  it(
    "a deletion confirmed after d and cancelled first: d's cancellation still refused, and a backup from before both restores",
    async () => {
      // D1 deletes "five" as 0.5.x wrote it (W2 awaiting in no item); d deletes W2 ("nine
      // narrow"), x deletes W ("nine wide"). x cancelled: S restored. Cancelling d would leave W2
      // awaiting in no item, but x was confirmed after it: refused, as it is while x is pending,
      // so that a restore putting the withdrawals back in the order of confirmation (d first, x
      // pending) allows the same.
      await history(true);
      const d1 = await oldDeleteFive();
      const d = await deleteSaid("nine narrow", "d");
      const x = await deleteSaid("nine wide", "x");
      const b = await h.backup();
      expect(await refusal(d.id)).toEqual([
        "internal",
        "not_implemented",
        "cancellation_opens_item",
      ]);
      expect(await refusal(x.id)).toBeUndefined();
      expect(await h.awaitingInNoItem()).toEqual([]);
      const at = await tail();
      expect(await refusal(d.id)).toEqual([
        "internal",
        "not_implemented",
        "cancellation_opens_item",
      ]);
      expect(await tail()).toBe(at);
      expect(await deletionState(d.id)).toBe("pending");
      expect(await deletionState(d1.id)).toBe("pending");
      const entry = (await h.anchor.read(TENANT as never)).deletions.find(
        (e) => e.deletion === d.id,
      );
      expect(entry?.state).toBe("pending");
      expect(await replaysTheSame()).toEqual([]);
      // The backup put back: x's withdrawal made up, d left pending.
      expect(await h.restoreFrom(b)).toBeUndefined();
      expect(await h.state(h.put?.store as never)).toEqual(await h.state(h.s.store));
      expect(await h.replaysTheSame(h.put?.store)).toEqual([]);
    },
    T,
  );

  it(
    "once a later deletion was cancelled leaving a write awaiting in no item, an earlier one of the row is refused (cancellation_opens_item)",
    async () => {
      // D1 deletes "five" as 0.5.x wrote it; d deletes W2. d cancelled: W2 back awaiting in no
      // item, as after D1. Cancelling D1 would open nothing itself, but a restore would put D1's
      // withdrawal back first, with d pending, and d's then: refused, so that it never has to.
      await history(true);
      const d1 = await oldDeleteFive();
      const d = await deleteSaid("nine narrow", "d");
      const b = await h.backup();
      expect(await refusal(d.id)).toBeUndefined();
      expect(await pendingOf("nine narrow")).toBe("awaiting in no item");
      expect(await h.awaitingInNoItem()).toEqual(["nine narrow"]);
      const at = await tail();
      expect(await refusal(d1.id)).toEqual([
        "internal",
        "not_implemented",
        "cancellation_opens_item",
      ]);
      expect(await tail()).toBe(at);
      expect(await deletionState(d1.id)).toBe("pending");
      expect(await replaysTheSame()).toEqual([]);
      expect(await h.restoreFrom(b)).toBeUndefined();
      expect(await h.state(h.put?.store as never)).toEqual(await h.state(h.s.store));
    },
    T,
  );

  it(
    "a deletion confirmed after it still pending: refused, though its write would be left in no item as the grouping leaves one",
    async () => {
      // Two candidates on this version: Dn deletes W2 ("nine narrow"), then D5 deletes "five": S
      // opened for W, none for W2 (deleted). Cancelling Dn would bring W2 back awaiting with D5
      // pending; the log never had that state, and W2 would need an item of its own: refused.
      await history(true);
      const dn = await deleteSaid("nine narrow", "Dn");
      const d5 = await deleteSaid("five", "D5");
      const at = await tail();
      expect(await refusal(dn.id)).toEqual([
        "internal",
        "not_implemented",
        "cancellation_opens_item",
      ]);
      expect(await tail()).toBe(at);
      expect(await deletionState(dn.id)).toBe("pending");
      expect(await deletionState(d5.id)).toBe("pending");
      expect(await replaysTheSame()).toEqual([]);
    },
    T,
  );
});

describe("a successor restored after an earlier deletion that refreshed it was cancelled (09-event-format §5.7; 03-deletion «Cancelling a deletion and the grace period»)", () => {
  // D1 deletes "five": S opened for W. D2 deletes "nine early" and refreshes S (its impact read
  // with "nine early" gone). D3 deletes "nine wide" and supersedes S. D2 cancelled, then D3: S is
  // restored, and its contents are given again on the state after (D1 alone), not left as D2's
  // refresh gave them.
  for (const two of [false, true]) {
    it(
      `${two ? "two candidates, each with its own successor" : "one candidate"}: S's impact as the log with D1 alone gives it`,
      async () => {
        // The log with D1 alone: S's impact there.
        await history(two);
        await deleteSaid("five", "D1");
        const alone = await h.impactOf(S);
        // W fills the gap [11-01, 11-03) and overwrites "three"'s 3 on [11-05, 11-07).
        expect(alone).toMatchObject({
          filled_gaps: [
            { field: "note", valid: { valid_from: "2026-11-01", valid_to: "2026-11-03" } },
          ],
          overwritten: [
            {
              field: "note",
              value: "3",
              valid: { valid_from: "2026-11-05", valid_to: "2026-11-07" },
            },
          ],
        });
        await h.reset();
        await history(two);
        const d1 = await deleteSaid("five", "D1");
        const d2 = await deleteSaid("nine early", "D2");
        const refreshed = await h.impactOf(S);
        expect(refreshed).not.toEqual(alone);
        const d3 = await deleteSaid("nine wide", "D3");
        expect(await refusal(d2.id)).toBeUndefined();
        const at = await tail();
        expect(await refusal(d3.id)).toBeUndefined();
        expect(await named()).toContain(`${S}: open`);
        expect(await h.impactOf(S)).toEqual(alone);
        // Given again by the cancellation: an item.refreshed of S after its event.
        const regiven = await h.rows(
          `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
           WHERE e.type = 'item.refreshed' AND c.path = 'target' AND e.op = $1`,
          [at + 1],
        );
        const sId = [...(await items())].find(([, x]) => x.name === S)?.[0];
        expect(regiven.map((x) => JSON.parse(x.body))).toContainEqual({
          item: sId,
          cause: "entries_restored",
        });
        expect(await deletionState(d1.id)).toBe("pending");
        expect(await replaysTheSame()).toEqual([]);
      },
      T,
    );
  }
});

// --- the order a restore puts back what a backup lacks -------------------------------------------

/** A step of a history after `history`: a confirmation, a cancellation, a deletion carried out, a backup. */
type Step =
  | readonly ["confirm", Said, string]
  | readonly ["cancel", string]
  | readonly ["carry out", string]
  | readonly ["backup"];
const confirmOf = (text: Said, name: string): Step => ["confirm", text, name];
const cancelOf = (name: string): Step => ["cancel", name];
const carryOutOf = (name: string): Step => ["carry out", name];
const BACKUP: Step = ["backup"];

/**
 * The history, then `steps`, each cancellation going through: the deletions by name, the first
 * backup, the live state at the end.
 */
async function play(two: boolean, steps: readonly Step[], other = false) {
  await h.history(two, other);
  const ids = new Map<string, string>();
  const backups: number[] = [];
  for (const x of steps) {
    if (x[0] === "backup") backups.push(await h.backup());
    else if (x[0] === "confirm") ids.set(x[2], (await deleteSaid(x[1], x[2])).id);
    else if (x[0] === "cancel")
      expect({ x, refused: await refusal(ids.get(x[1]) as string) }).toEqual({
        x,
        refused: undefined,
      });
    else await carryOut(ids.get(x[1]) as string);
  }
  expect(await replaysTheSame()).toEqual([]);
  return { ids, backup: backups[0] as number, now: await h.state(h.s.store) };
}

/**
 * The backup that ended at `upto` restored with a stop after each write of step 4 in turn and
 * taken up again (`restoreStopped`), from the anchor as `kept` holds it: each run leaves the
 * marker, the second takes the restore up again, and both append what `appended` (a run not
 * stopped) did, leaving the state `now`. The anchor is left as `kept` holds it. How many stops.
 */
async function stoppedAtEachStep(
  upto: number,
  kept: Buffer | undefined,
  appended: unknown,
  now: unknown,
): Promise<number> {
  let stops = 0;
  for (let k = 1; ; k++) {
    h.setAnchorBytes(kept);
    const r = await h.restoreStopped(upto, k);
    if (!r.stopped) break;
    stops++;
    expect({ k, marker: r.marker, resumed: r.resumed, error: r.error }).toEqual({
      k,
      marker: true,
      resumed: true,
      error: undefined,
    });
    expect({ k, appended: r.appended }).toEqual({ k, appended });
    expect({ k, state: await h.state(h.put?.store as never) }).toEqual({ k, state: now });
  }
  h.setAnchorBytes(kept);
  return stops;
}

/**
 * A state as `h.state` reads it, less what a deletion confirmed and cancelled after the backup
 * leaves (named in `absent`): the restore leaves it out of the log (03-deletion «Absent at
 * restore»), with the items its confirmation opened.
 */
const without = (state: Any, absent: readonly string[]) => {
  const by = (name: string) => absent.some((d) => name.endsWith(`opened by ${d}`));
  return {
    ...state,
    deletions: Object.fromEntries(
      Object.entries(state.deletions).filter(([d]) => !absent.includes(d)),
    ),
    items: (state.items as string[]).filter((x) => !by(x.split(":")[0] as string)),
    impact: Object.fromEntries(Object.entries(state.impact).filter(([x]) => !by(x))),
  };
};

describe("a restore puts back what a backup lacks in an order live could have had (03-deletion «Cancelling a deletion and the grace period»; 07-scope-v1 «Execution and restore in this version»)", () => {
  // Each history: refused in the registry's order (`registry`; undefined: not), restored in another, the restored
  // tenant reading as the live one.
  const cases: {
    name: string;
    two: boolean;
    steps: readonly Step[];
    registry: string | undefined;
    absent: readonly string[];
  }[] = [
    {
      name: 'D0 deletes "three", Dp "five"; backup; d "nine wide" confirmed, D0 cancelled: the confirmation before the withdrawal',
      two: false,
      steps: [
        confirmOf("three", "D0"),
        confirmOf("five", "Dp"),
        BACKUP,
        confirmOf("nine wide", "d"),
        cancelOf("D0"),
      ],
      registry: "cancellation_opens_item",
      absent: [],
    },
    {
      name: 'D0 deletes "three", Dp "five"; backup; d "nine wide" confirmed; D0, Dp, d cancelled: Dp withdrawn before D0, d left out',
      two: false,
      steps: [
        confirmOf("three", "D0"),
        confirmOf("five", "Dp"),
        BACKUP,
        confirmOf("nine wide", "d"),
        cancelOf("D0"),
        cancelOf("Dp"),
        cancelOf("d"),
      ],
      registry: "cancellation_opens_item",
      absent: ["d"],
    },
    {
      // Tombstones after every confirmation and withdrawal.
      name: 'D1 deletes "nine early", D2 "nine wide"; backup; D2 cancelled, D1 carried out: the withdrawal, in either order',
      two: false,
      steps: [
        confirmOf("nine early", "D1"),
        confirmOf("nine wide", "D2"),
        BACKUP,
        cancelOf("D2"),
        carryOutOf("D1"),
      ],
      // The tombstone first too: it clears nothing the withdrawal reads.
      registry: undefined,
      absent: [],
    },
    {
      name: 'D1 deletes "nine early", D2 "nine wide"; backup; D1 carried out, then D2 cancelled: done again in that order',
      two: false,
      steps: [
        confirmOf("nine early", "D1"),
        confirmOf("nine wide", "D2"),
        BACKUP,
        carryOutOf("D1"),
        cancelOf("D2"),
      ],
      registry: undefined,
      absent: [],
    },
    {
      name: 'D1 deletes "nine early", D2 "nine wide"; D1 carried out, then D2 cancelled; backup: as it was',
      two: false,
      steps: [
        confirmOf("nine early", "D1"),
        confirmOf("nine wide", "D2"),
        carryOutOf("D1"),
        cancelOf("D2"),
        BACKUP,
      ],
      registry: undefined,
      absent: [],
    },
    {
      name: 'D1 deletes "nine early"; backup; D2 "nine wide" confirmed, D1 carried out: the confirmation before the tombstone',
      two: false,
      steps: [
        confirmOf("nine early", "D1"),
        BACKUP,
        confirmOf("nine wide", "D2"),
        carryOutOf("D1"),
      ],
      registry: "executed_deletion_on_row",
      absent: [],
    },
  ];
  for (const c of cases) {
    it(
      c.name,
      async () => {
        const { backup, now } = await play(c.two, c.steps);
        const both = await h.restoreBoth(backup);
        if (c.registry === undefined) expect(restoreError(both.registry.error)).toBeUndefined();
        else
          expect(restoreError(both.registry.error)).toMatchObject({
            code: "deletion_again_not_implemented",
            kind: c.registry,
          });
        expect(restoreError(both.now.error)).toBeUndefined();
        const put = h.put?.store as never;
        expect(without(await h.state(put), c.absent)).toEqual(without(now, c.absent));
        expect(await h.replaysTheSame(put)).toEqual([]);
      },
      T,
    );
  }

  it(
    'T deletes "other" (another row), D1 "nine wide", D2 "five"; backup; D2, then D1 cancelled, T carried out: stopped after each step and taken up again, the same events and state',
    async () => {
      // The registry's order puts T's tombstone first, then D1's withdrawal, refused while D2 is
      // pending. The run taken up again tries the registry's order of the steps left first, as
      // the first run did at that point, and so goes on in the order that run found.
      const { backup, now } = await play(
        false,
        [
          confirmOf("other", "T"),
          confirmOf("nine wide", "D1"),
          confirmOf("five", "D2"),
          BACKUP,
          cancelOf("D2"),
          cancelOf("D1"),
          carryOutOf("T"),
        ],
        true,
      );
      const kept = h.anchorBytes();
      const both = await h.restoreBoth(backup);
      expect(restoreError(both.registry.error)).toMatchObject({
        code: "deletion_again_not_implemented",
        kind: "cancellation_opens_item",
      });
      expect(both.now.error).toBeUndefined();
      expect(await h.state(h.put?.store as never)).toEqual(now);
      expect(await stoppedAtEachStep(backup, kept, both.now.appended, now)).toBe(3);
    },
    T,
  );

  it.each([false, true] as const)(
    'two candidates; D1 deletes "nine wide", D2 "five", D3 "nine early", D4 "nine narrow"; backup; all four cancelled newest first (with T, a deletion of another row registered first and cancelled after the backup: %s): the restored tenant as live',
    async (withOther) => {
      // The group of the entity needs several reorderings (four withdrawals made newest first take
      // 6 tries). T's withdrawal, another group, comes first in the registry: ordered alone, each
      // group counts only its own tries.
      await h.history(true, withOther);
      const t = withOther ? await deleteSaid("other", "T") : undefined;
      const ds: string[] = [];
      for (const [text, name] of [
        ["nine wide", "D1"],
        ["five", "D2"],
        ["nine early", "D3"],
        ["nine narrow", "D4"],
      ] as const)
        ds.push((await deleteSaid(text, name)).id);
      const backup = await h.backup();
      if (t !== undefined) expect(await refusal(t.id)).toBeUndefined();
      for (const id of [...ds].reverse()) expect(await refusal(id)).toBeUndefined();
      const now = await h.state(h.s.store);
      const kept = h.anchorBytes();
      const both = await h.restoreBoth(backup);
      expect(restoreError(both.registry.error)).toMatchObject({
        code: "deletion_again_not_implemented",
      });
      expect(restoreError(both.now.error)).toBeUndefined();
      const put = h.put?.store as never;
      expect(await h.state(put)).toEqual(now);
      expect(await h.replaysTheSame(put)).toEqual([]);
      if (withOther) expect(await stoppedAtEachStep(backup, kept, both.now.appended, now)).toBe(5);
    },
    T * 4,
  );

  it.each([
    [4, false],
    [8, true],
    [9, true],
  ] as const)(
    'on %i entities apart, D1 deletes "nine wide", D2 "five" (confirmations interleaved: %s); backup; on each, D2 then D1 cancelled: each entity ordered apart, the restored tenant as live',
    async (n, interleaved) => {
      // Each entity so that: in the registry's order D1's withdrawal comes first and is
      // refused while D2 is pending. The search orders each entity's steps apart, with a bound of
      // its own: one bound for the whole restore refuses 4 entities with every D1 first, and 9
      // interleaved.
      const tags = Array.from({ length: n }, (_, k) => ` #${k + 1}`);
      for (const tag of tags) await h.history(false, false, tag);
      const d1: string[] = [];
      const d2: string[] = [];
      for (const tag of tags) {
        d1.push((await deleteSaid(`nine wide${tag}` as Said, `D1${tag}`)).id);
        if (interleaved) d2.push((await deleteSaid(`five${tag}` as Said, `D2${tag}`)).id);
      }
      if (!interleaved)
        for (const tag of tags) d2.push((await deleteSaid(`five${tag}` as Said, `D2${tag}`)).id);
      const backup = await h.backup();
      for (const [k] of tags.entries()) {
        expect(await refusal(d2[k] as string)).toBeUndefined();
        expect(await refusal(d1[k] as string)).toBeUndefined();
      }
      const now = await h.state(h.s.store);
      const kept = h.anchorBytes();
      const both = await h.restoreBoth(backup);
      expect(restoreError(both.registry.error)).toMatchObject({
        code: "deletion_again_not_implemented",
        kind: "cancellation_opens_item",
      });
      expect(restoreError(both.now.error)).toBeUndefined();
      const put = h.put?.store as never;
      expect(await h.state(put)).toEqual(now);
      expect(await h.replaysTheSame(put)).toEqual([]);
      if (n === 4) expect(await stoppedAtEachStep(backup, kept, both.now.appended, now)).toBe(8);
    },
    T * 4,
  );

  it(
    "on 9 entities apart, as above (interleaved), the slot's whole-slot deletion confirmed and withdrawn before the backup: no step of this restore, it joins nothing, each entity still ordered apart",
    async () => {
      // A whole-slot deletion withdrawn before the backup has no step: the privacy deletions of its
      // slot are not one group because of it, which would share one bound of 8 among 9 entities.
      const tags = Array.from({ length: 9 }, (_, k) => ` #${k + 1}`);
      for (const tag of tags) await h.history(false, false, tag);
      const slot = (await h.rowsOf(h.s.store, "SELECT id FROM slots WHERE name = 'home'"))[0]
        ?.id as string;
      const { binding } = await previewSlotDeletion(h.s.store, h.ctx(), { slot_id: slot });
      const w = await confirmSlotDeletion(h.s.store, h.anchor, h.ctx(), {
        binding,
        handle: "dc_home",
      });
      await cancelSlotDeletion(h.s.store, h.anchor, h.ctx(), { deletion: w.deletion.id });
      const d1: string[] = [];
      const d2: string[] = [];
      for (const tag of tags) {
        d1.push((await deleteSaid(`nine wide${tag}` as Said, `D1${tag}`)).id);
        d2.push((await deleteSaid(`five${tag}` as Said, `D2${tag}`)).id);
      }
      const backup = await h.backup();
      for (const [k] of tags.entries()) {
        expect(await refusal(d2[k] as string)).toBeUndefined();
        expect(await refusal(d1[k] as string)).toBeUndefined();
      }
      const now = await h.state(h.s.store);
      const both = await h.restoreBoth(backup);
      expect(restoreError(both.registry.error)).toMatchObject({
        code: "deletion_again_not_implemented",
        kind: "cancellation_opens_item",
      });
      expect(restoreError(both.now.error)).toBeUndefined();
      const put = h.put?.store as never;
      expect(await h.state(put)).toEqual(now);
      expect(await h.replaysTheSame(put)).toEqual([]);
    },
    T * 4,
  );

  it(
    'two entities, their steps interleaved in the registry (B1 A1 A2 B2): B1 "five #b", A1 "nine wide #a", A2 "five #a", B2 "nine wide #b"; backup; A2, A1, B1, B2 cancelled: merged by registry position, stopped after each step and taken up again, the same events',
    async () => {
      // Group A is reordered (A2, A1); group B keeps its order. Merged by
      // registry position the withdrawals go B1, A2, A1, B2; one group after another would give
      // B1, B2, A2, A1.
      await h.history(false, false, " #b");
      await h.history(false, false, " #a");
      const id = {
        B1: (await deleteSaid("five #b" as Said, "B1")).id,
        A1: (await deleteSaid("nine wide #a" as Said, "A1")).id,
        A2: (await deleteSaid("five #a" as Said, "A2")).id,
        B2: (await deleteSaid("nine wide #b" as Said, "B2")).id,
      };
      const backup = await h.backup();
      for (const k of ["A2", "A1", "B1", "B2"] as const)
        expect({ k, refused: await refusal(id[k]) }).toEqual({ k, refused: undefined });
      const now = await h.state(h.s.store);
      const kept = h.anchorBytes();
      const both = await h.restoreBoth(backup);
      expect(restoreError(both.registry.error)).toMatchObject({ kind: "cancellation_opens_item" });
      expect(restoreError(both.now.error)).toBeUndefined();
      const put = h.put?.store as never;
      expect(await h.state(put)).toEqual(now);
      const withdrawn = await h.rowsOf(
        put,
        `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
         WHERE e.type = 'deletion.cancelled' AND e.seq > $1 ORDER BY e.seq`,
        [backup],
      );
      expect(withdrawn.map((x) => h.deletions.get(JSON.parse(x.body).deletion))).toEqual([
        "B1",
        "A2",
        "A1",
        "B2",
      ]);
      expect(await stoppedAtEachStep(backup, kept, both.now.appended, now)).toBe(4);
    },
    T * 2,
  );

  it.each(["D2", "D3"] as const)(
    'two candidates; D1 deletes "five"; backup; D2 "nine wide", D3 "nine narrow"; D1 cancelled: restored in the registry\'s order, D1\'s withdrawal before the later confirmations; then %s cancelled on each (#1365)',
    async (later) => {
      // The registry's order puts D1's withdrawal back before D2's and D3's confirmations, where
      // live made them first; it is accepted, so the search is not reached. The state compared
      // reads as live, and the later cancellation goes through on both.
      await history(true);
      const d1 = await deleteSaid("five", "D1");
      const backup = await h.backup();
      const ids = {
        D2: (await deleteSaid("nine wide", "D2")).id,
        D3: (await deleteSaid("nine narrow", "D3")).id,
      };
      expect(await refusal(d1.id)).toBeUndefined();
      const now = await h.state(h.s.store);
      const both = await h.restoreBoth(backup);
      expect(both.registry.error).toBeUndefined();
      const put = h.put?.store as never;
      expect(await h.state(put)).toEqual(now);
      // The two share the register: each cancels on it as it was.
      const kept = h.anchorBytes();
      const live = await h.refusal(ids[later]);
      h.setAnchorBytes(kept);
      const restored = await h.refusal(ids[later], put);
      expect({ live, restored }).toEqual({ live: undefined, restored: undefined });
      expect(await h.state(put)).toEqual(await h.state(h.s.store));
      expect(await h.replaysTheSame(put)).toEqual([]);
    },
    T,
  );

  it(
    'two candidates as 0.5.x writes them: D1 deletes "five"; backup; D2 "nine wide", D3 "nine early"; D1, D2 cancelled: accepted in the registry\'s order, the same events',
    async () => {
      // The property's counterexample (seed 777123): the confirmations made again carry a
      // `summary` hash, compared as what it hashes.
      await history(true);
      const d1 = await oldDeleteFive();
      const backup = await h.backup();
      const d2 = await deleteSaid("nine wide", "D2");
      await deleteSaid("nine early", "D3");
      await refusal(d1.id);
      await refusal(d2.id);
      const both = await h.restoreBoth(backup);
      expect(both.registry.error).toBeUndefined();
      expect(both.now.error).toBeUndefined();
      expect(both.now.appended).toEqual(both.registry.appended);
      expect((both.now.appended as Any[]).some((e) => e.blocks.summary === "(hash)")).toBe(true);
    },
    T,
  );

  it(
    'backup; D1 "nine early" and D2 "nine wide" confirmed and both carried out: both confirmations made again, then both tombstones; stopped after each step and taken up again, the same events and state (#1329)',
    async () => {
      // A confirmation the backup lacks of a deletion carried out and its tombstone are two steps.
      // The registry's order puts D1's tombstone right after its confirmation, and D2's
      // confirmation is then refused on the row a deletion was carried out on; the search puts the
      // tombstones after both confirmations, as live had them.
      const { backup, now } = await play(false, [
        BACKUP,
        confirmOf("nine early", "D1"),
        confirmOf("nine wide", "D2"),
        carryOutOf("D1"),
        carryOutOf("D2"),
      ]);
      const kept = h.anchorBytes();
      const both = await h.restoreBoth(backup);
      expect(restoreError(both.registry.error)).toMatchObject({
        code: "deletion_again_not_implemented",
        kind: "executed_deletion_on_row",
      });
      expect(restoreError(both.now.error)).toBeUndefined();
      const put = h.put?.store as never;
      expect(await h.state(put)).toEqual(now);
      expect(await h.replaysTheSame(put)).toEqual([]);
      const made = await h.rowsOf(
        put,
        `SELECT e.type, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
         WHERE e.type IN ('deletion.confirmed', 'deletion.executed') AND e.seq > $1 ORDER BY e.seq`,
        [backup],
      );
      expect(made.map((x) => [x.type, h.deletions.get(JSON.parse(x.body).deletion)])).toEqual([
        ["deletion.confirmed", "D1"],
        ["deletion.confirmed", "D2"],
        ["deletion.executed", "D1"],
        ["deletion.executed", "D2"],
      ]);
      expect(await stoppedAtEachStep(backup, kept, both.now.appended, now)).toBe(4);
    },
    T,
  );

  it.each([true, false])(
    'backup; D1 "three" and D2 "five" confirmed (both carried out: %s), the registry listing D2 first: restored, the rows, writes and open items as live; the items closed differ (not covered: the confirmations keep the registry\'s order)',
    async (carried) => {
      // An opening of the tenant adds an entry back at the registry's end, as here. The restore
      // makes D2's confirmation again first, then D1's with D2 pending, which live never did: what
      // the confirmations close differs, whether or not the two were carried out.
      const { ids, backup, now } = await play(false, [
        BACKUP,
        confirmOf("three", "D1"),
        confirmOf("five", "D2"),
        ...(carried ? [carryOutOf("D1"), carryOutOf("D2")] : []),
      ]);
      const d1 = (await h.anchor.read(TENANT as never)).deletions.find(
        (e) => e.deletion === ids.get("D1"),
      );
      await h.anchor.removeDeletion(TENANT as never, d1?.deletion as never);
      await h.anchor.putDeletion(TENANT as never, d1 as never);
      expect(
        (await h.anchor.read(TENANT as never)).deletions.map((e) => h.deletions.get(e.deletion)),
      ).toEqual(["D2", "D1"]);
      expect(await h.restoreFrom(backup)).toBeUndefined();
      const put = h.put?.store as never;
      const { items, ...rest } = (await h.state(put)) as Any;
      const { items: liveItems, ...liveRest } = now as Any;
      expect(rest).toEqual(liveRest);
      expect({ live: liveItems, restored: items }).toEqual({
        live: ["conflict of nine wide: superseded"],
        restored: [
          "awaiting of nine wide, opened by D2: superseded",
          "conflict of nine wide: superseded",
        ],
      });
      expect(await h.replaysTheSame(put)).toEqual([]);
    },
    T,
  );

  it(
    'two candidates; D1 deletes "five", D2 "nine early", D3 "nine narrow", D4 "three": the items\' contents after D2 and D4 are cancelled, in either order, are the log\'s with D1 and D3 alone, and a restore gives them',
    async () => {
      await history(true);
      await deleteSaid("five", "D1");
      await deleteSaid("nine narrow", "D3");
      const alone = await h.impactOf(S);
      const states: unknown[] = [];
      for (const order of [
        ["D2", "D4"],
        ["D4", "D2"],
      ]) {
        await h.reset();
        const { backup, now } = await play(true, [
          confirmOf("five", "D1"),
          confirmOf("nine early", "D2"),
          confirmOf("nine narrow", "D3"),
          confirmOf("three", "D4"),
          BACKUP,
          ...order.map(cancelOf),
        ]);
        expect({ order, impact: await h.impactOf(S) }).toEqual({ order, impact: alone });
        // The entity's ID is new with each history.
        const { cells: _, ...rest } = now as Any;
        states.push(rest);
        // Restored in the registry's order, D2's withdrawal first: the same.
        const both = await h.restoreBoth(backup);
        expect(both.now.error).toBeUndefined();
        expect(both.now.appended).toEqual(both.registry.appended);
        expect({ order, state: await h.state(h.put?.store as never) }).toEqual({
          order,
          state: now,
        });
      }
      expect(states[1]).toEqual(states[0]);
    },
    T,
  );
});

// --- the order of cancellations, and a restore ----------------------------------------------------

/** A deletion confirmed in a shape, by its name. */
type Named = { readonly id: string; readonly name: string };

/** The shapes above and the review's, each its history and its deletions confirmed in turn. */
const shapes: { name: string; setup: () => Promise<Named[]> }[] = [
  ...(
    [
      [false, false, "nine wide"],
      [false, false, "three"],
      [true, false, "nine early"],
      [true, false, "nine narrow"],
      [true, false, "three"],
      [true, false, "nine wide"],
      [true, true, "nine early"],
      [true, true, "nine narrow"],
      [true, true, "three"],
      [true, true, "nine wide"],
    ] as const
  ).map(([two, old, second]) => ({
    name: `${two ? "two candidates" : "one candidate"}${old ? " as 0.5.x writes them" : ""}: D1 deletes "five", D2 "${second}"`,
    setup: async () => {
      await history(two);
      const d1 = old ? await oldDeleteFive() : await deleteSaid("five", "D1");
      const d2 = await deleteSaid(second, "D2");
      return [
        { id: d1.id, name: "D1" },
        { id: d2.id, name: "D2" },
      ];
    },
  })),
  {
    name: 'one candidate: Da deletes "nine wide", Db "five"',
    setup: async () => {
      await history(false);
      const da = await deleteSaid("nine wide", "Da");
      const db = await deleteSaid("five", "Db");
      return [
        { id: da.id, name: "Da" },
        { id: db.id, name: "Db" },
      ];
    },
  },
  {
    name: 'one candidate: D0 deletes "three", Dp "five", d "nine wide"',
    setup: async () => {
      await history(false);
      const out: Named[] = [];
      for (const [text, name] of [
        ["three", "D0"],
        ["five", "Dp"],
        ["nine wide", "d"],
      ] as const)
        out.push({ id: (await deleteSaid(text, name)).id, name });
      return out;
    },
  },
  {
    name: 'two candidates as 0.5.x writes them: D1 deletes "five", D0 "three", d "nine narrow"',
    setup: async () => {
      await history(true);
      const d1 = await oldDeleteFive();
      const d0 = await deleteSaid("three", "D0");
      const d = await deleteSaid("nine narrow", "d");
      return [
        { id: d1.id, name: "D1" },
        { id: d0.id, name: "D0" },
        { id: d.id, name: "d" },
      ];
    },
  },
  {
    name: 'two candidates as 0.5.x writes them: D1 deletes "five", d "nine narrow", x "nine wide"',
    setup: async () => {
      await history(true);
      const d1 = await oldDeleteFive();
      const d = await deleteSaid("nine narrow", "d");
      const x = await deleteSaid("nine wide", "x");
      return [
        { id: d1.id, name: "D1" },
        { id: d.id, name: "d" },
        { id: x.id, name: "x" },
      ];
    },
  },
  {
    name: 'one candidate: D1 deletes "five", is cancelled, "D1 again" deletes it again, D2 "nine wide"',
    setup: async () => {
      await history(false);
      const d1 = await deleteSaid("five", "D1");
      await cancel(d1.id);
      const again = await deleteSaid("five", "D1 again");
      const d2 = await deleteSaid("nine wide", "D2");
      return [
        { id: again.id, name: "D1 again" },
        { id: d2.id, name: "D2" },
      ];
    },
  },
  {
    name: 'two candidates: Dn deletes "nine narrow", D5 "five"',
    setup: async () => {
      await history(true);
      const dn = await deleteSaid("nine narrow", "Dn");
      const d5 = await deleteSaid("five", "D5");
      return [
        { id: dn.id, name: "Dn" },
        { id: d5.id, name: "D5" },
      ];
    },
  },
  ...([false, true] as const).map((old) => ({
    name: `two candidates${old ? " as 0.5.x writes them" : ""}: D1 deletes "five", D2 "nine early", D3 "nine wide"`,
    setup: async () => {
      await history(true);
      const d1 = old ? await oldDeleteFive() : await deleteSaid("five", "D1");
      const d2 = await deleteSaid("nine early", "D2");
      const d3 = await deleteSaid("nine wide", "D3");
      return [
        { id: d1.id, name: "D1" },
        { id: d2.id, name: "D2" },
        { id: d3.id, name: "D3" },
      ];
    },
  })),
];

const permutations = <X>(xs: readonly X[]): X[][] =>
  xs.length <= 1
    ? [[...xs]]
    : xs.flatMap((x, i) =>
        permutations([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]),
      );

const restoreError = (e: unknown) =>
  e === undefined
    ? undefined
    : { code: (e as Any).code, kind: (e as Any).kind, message: String(e) };

/** Each shape's orders: what live gave each cancellation, and the restore from each backup. */
const OUTCOMES: Record<string, Record<string, { live: string[]; restore: string[] }>> = {};

/**
 * By shape and order of the cancellations tried: what each got live (`cancelled`, or the refusal's
 * `kind`), and the restore from the backup taken before the first and after each but the last
 * (`ok`: the restored tenant reads as the live one). A restore puts the withdrawals a backup lacks
 * back in the registry's order first. Where live cancelled a later deletion of the row first and an
 * earlier one after it, the earlier one's withdrawal is then put back while the later one is still
 * pending, which this version refuses in some of these shapes (`cancellation_opens_item`):
 * the restore then finds another order live could have had, and is accepted (`ok (the registry's
 * order: <the refusal there>)`). Every restore the registry's order accepts appends the same events
 * as before the restore searched for an order.
 */
const EXPECTED: Record<string, Record<string, { live: string[]; restore: string[] }>> = {
  'one candidate: D1 deletes "five", D2 "nine wide"': {
    "D1, D2": {
      live: ["D1: cancelled", "D2: cancelled"],
      restore: ["ok", "ok"],
    },
    "D2, D1": {
      live: ["D2: cancelled", "D1: cancelled"],
      restore: ["ok", "ok"],
    },
  },
  'one candidate: D1 deletes "five", D2 "three"': {
    "D1, D2": {
      live: ["D1: cancelled", "D2: cancelled"],
      restore: ["ok", "ok"],
    },
    "D2, D1": {
      live: ["D2: cancelled", "D1: cancelled"],
      restore: ["ok", "ok"],
    },
  },
  'two candidates: D1 deletes "five", D2 "nine early"': {
    "D1, D2": {
      live: ["D1: cancelled", "D2: cancelled"],
      restore: ["ok", "ok"],
    },
    "D2, D1": {
      live: ["D2: cancelled", "D1: cancelled"],
      restore: ["ok", "ok"],
    },
  },
  'two candidates: D1 deletes "five", D2 "nine narrow"': {
    "D1, D2": {
      live: ["D1: cancelled", "D2: cancelled"],
      restore: ["ok", "ok"],
    },
    "D2, D1": {
      live: ["D2: cancelled", "D1: cancelled"],
      restore: ["ok", "ok"],
    },
  },
  'two candidates: D1 deletes "five", D2 "three"': {
    "D1, D2": {
      live: ["D1: cancelled", "D2: cancelled"],
      restore: ["ok", "ok"],
    },
    "D2, D1": {
      live: ["D2: cancelled", "D1: cancelled"],
      restore: ["ok", "ok"],
    },
  },
  'two candidates: D1 deletes "five", D2 "nine wide"': {
    "D1, D2": {
      live: ["D1: cancelled", "D2: cancelled"],
      restore: ["ok", "ok"],
    },
    "D2, D1": {
      live: ["D2: cancelled", "D1: cancelled"],
      restore: ["ok", "ok"],
    },
  },
  'two candidates as 0.5.x writes them: D1 deletes "five", D2 "nine early"': {
    "D1, D2": {
      live: ["D1: cancelled", "D2: cancelled"],
      restore: ["ok", "ok"],
    },
    "D2, D1": {
      live: ["D2: cancelled", "D1: cancellation_opens_item"],
      restore: ["ok", "ok"],
    },
  },
  'two candidates as 0.5.x writes them: D1 deletes "five", D2 "nine narrow"': {
    "D1, D2": {
      live: ["D1: cancelled", "D2: cancelled"],
      restore: ["ok", "ok"],
    },
    "D2, D1": {
      live: ["D2: cancelled", "D1: cancellation_opens_item"],
      restore: ["ok", "ok"],
    },
  },
  'two candidates as 0.5.x writes them: D1 deletes "five", D2 "three"': {
    "D1, D2": {
      live: ["D1: cancelled", "D2: cancelled"],
      restore: ["ok", "ok"],
    },
    "D2, D1": {
      live: ["D2: cancelled", "D1: cancellation_opens_item"],
      restore: ["ok", "ok"],
    },
  },
  'two candidates as 0.5.x writes them: D1 deletes "five", D2 "nine wide"': {
    "D1, D2": {
      live: ["D1: cancelled", "D2: cancelled"],
      restore: ["ok", "ok"],
    },
    "D2, D1": {
      live: ["D2: cancelled", "D1: cancelled"],
      restore: ["ok", "ok"],
    },
  },
  'one candidate: Da deletes "nine wide", Db "five"': {
    "Da, Db": {
      live: ["Da: cancellation_opens_item", "Db: cancelled"],
      restore: ["ok", "ok"],
    },
    "Db, Da": {
      live: ["Db: cancelled", "Da: cancelled"],
      restore: ["ok (the registry's order: cancellation_opens_item)", "ok"],
    },
  },
  'one candidate: D0 deletes "three", Dp "five", d "nine wide"': {
    "D0, Dp, d": {
      live: ["D0: cancelled", "Dp: cancelled", "d: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "D0, d, Dp": {
      live: ["D0: cancelled", "d: cancellation_opens_item", "Dp: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "Dp, D0, d": {
      live: ["Dp: cancelled", "D0: cancelled", "d: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "Dp, d, D0": {
      live: ["Dp: cancelled", "d: cancelled", "D0: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "d, D0, Dp": {
      live: ["d: cancelled", "D0: cancellation_opens_item", "Dp: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "d, Dp, D0": {
      live: ["d: cancelled", "Dp: cancelled", "D0: cancelled"],
      restore: ["ok", "ok (the registry's order: cancellation_opens_item)", "ok"],
    },
  },
  'two candidates as 0.5.x writes them: D1 deletes "five", D0 "three", d "nine narrow"': {
    "D1, D0, d": {
      live: ["D1: cancelled", "D0: cancelled", "d: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "D1, d, D0": {
      live: ["D1: cancelled", "d: cancelled", "D0: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "D0, D1, d": {
      live: ["D0: cancelled", "D1: cancelled", "d: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "D0, d, D1": {
      live: ["D0: cancelled", "d: cancellation_opens_item", "D1: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "d, D1, D0": {
      live: ["d: cancelled", "D1: cancelled", "D0: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "d, D0, D1": {
      live: ["d: cancelled", "D0: cancellation_opens_item", "D1: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
  },
  'two candidates as 0.5.x writes them: D1 deletes "five", d "nine narrow", x "nine wide"': {
    "D1, d, x": {
      live: ["D1: cancelled", "d: cancelled", "x: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "D1, x, d": {
      live: ["D1: cancelled", "x: cancelled", "d: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "d, D1, x": {
      live: ["d: cancellation_opens_item", "D1: cancelled", "x: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "d, x, D1": {
      live: ["d: cancellation_opens_item", "x: cancelled", "D1: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "x, D1, d": {
      live: ["x: cancelled", "D1: cancelled", "d: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "x, d, D1": {
      live: ["x: cancelled", "d: cancellation_opens_item", "D1: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
  },
  'one candidate: D1 deletes "five", is cancelled, "D1 again" deletes it again, D2 "nine wide"': {
    "D1 again, D2": {
      live: ["D1 again: cancelled", "D2: cancelled"],
      restore: ["ok", "ok"],
    },
    "D2, D1 again": {
      live: ["D2: cancelled", "D1 again: cancelled"],
      restore: ["ok", "ok"],
    },
  },
  'two candidates: Dn deletes "nine narrow", D5 "five"': {
    "Dn, D5": {
      live: ["Dn: cancellation_opens_item", "D5: cancelled"],
      restore: ["ok", "ok"],
    },
    "D5, Dn": {
      live: ["D5: cancelled", "Dn: cancelled"],
      restore: ["ok (the registry's order: cancellation_opens_item)", "ok"],
    },
  },
  'two candidates: D1 deletes "five", D2 "nine early", D3 "nine wide"': {
    "D1, D2, D3": {
      live: ["D1: cancelled", "D2: cancelled", "D3: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "D1, D3, D2": {
      live: ["D1: cancelled", "D3: cancelled", "D2: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "D2, D1, D3": {
      live: ["D2: cancelled", "D1: cancelled", "D3: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "D2, D3, D1": {
      live: ["D2: cancelled", "D3: cancelled", "D1: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "D3, D1, D2": {
      live: ["D3: cancelled", "D1: cancelled", "D2: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "D3, D2, D1": {
      live: ["D3: cancelled", "D2: cancelled", "D1: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
  },
  'two candidates as 0.5.x writes them: D1 deletes "five", D2 "nine early", D3 "nine wide"': {
    "D1, D2, D3": {
      live: ["D1: cancelled", "D2: cancelled", "D3: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "D1, D3, D2": {
      live: ["D1: cancelled", "D3: cancelled", "D2: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "D2, D1, D3": {
      live: ["D2: cancellation_opens_item", "D1: cancelled", "D3: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "D2, D3, D1": {
      live: ["D2: cancellation_opens_item", "D3: cancelled", "D1: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "D3, D1, D2": {
      live: ["D3: cancelled", "D1: cancelled", "D2: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
    "D3, D2, D1": {
      live: ["D3: cancelled", "D2: cancellation_opens_item", "D1: cancelled"],
      restore: ["ok", "ok", "ok"],
    },
  },
};

describe("a refused cancellation names the row's later pending deletions to cancel first (07-scope-v1 «Cancellations in this version»)", () => {
  const FIRST = (ids: readonly string[]) =>
    `. Later deletions of the same rows are still pending: cancelling them first, in this order, and then this one may go through: ${ids.join(", ")}. What they delete comes back: delete it again afterwards if it should still go`;
  /** Every order of some of `xs`, none among them. */
  const orders = <X>(xs: readonly X[]): X[][] => [
    [],
    ...xs.flatMap((x, i) => orders([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p])),
  ];

  for (const shape of shapes) {
    const old = shape.name.includes("0.5.x");
    it(
      `${shape.name}: ${old ? "none named" : "named where cancellations went from the last back, and that way goes through"}`,
      async () => {
        const n = (await shape.setup()).length;
        const seen: string[] = [];
        for (let k = 0; k < n; k++) {
          for (const before of orders([...Array(n).keys()].filter((i) => i !== k))) {
            await h.reset();
            const ds = await shape.setup();
            const d = ds[k] as Named;
            // A refusal writes nothing: only the orders all of which went through are new.
            let reached = true;
            for (const i of before)
              reached &&= (await h.refused(ds[i]?.id as string)) === undefined;
            if (!reached) continue;
            const e = await h.refused(d.id);
            if (e === undefined) continue;
            const at = `${[...before.map((i) => ds[i]?.name), d.name].join(", ")}: ${e.detail?.kind}`;
            // Those still pending confirmed after it, the last first; none once one was cancelled
            // before another confirmed after it, still pending.
            const left = [...ds.keys()].filter((i) => !before.includes(i)).reverse();
            const outOfOrder = before.some((i) => left.some((j) => i < j));
            const others = (outOfOrder ? [] : left.filter((i) => i > k)).map((i) => ds[i] as Named);
            if (old || others.length === 0) {
              expect({ at, named: e.detail?.deletions }).toEqual({ at, named: undefined });
              expect(e.message).not.toContain("may go through");
              seen.push(`${at}, none named`);
              continue;
            }
            const ids = others.map((x) => x.id);
            expect({ at, named: e.detail?.deletions }).toEqual({ at, named: ids });
            // Then that it is still pending, when it is erased, and until when this can be tried: the
            // earliest due time of those pending.
            const due = new Map(
              (await h.rows("SELECT id, due_at FROM deletions WHERE state = 'pending'")).map(
                (x: Any) => [x.id as string, x.due_at as string],
              ),
            );
            const until = [d.id, ...ids].map((x) => due.get(x) as string).sort()[0];
            const ending = `${FIRST(ids)}. The deletion is still pending: what it deletes is erased at ${due.get(d.id)}. This can be tried until ${until}`;
            expect(e.message.slice(-ending.length)).toBe(ending);
            for (const x of others)
              expect({ at, first: x.name, refused: await h.refused(x.id) }).toEqual({
                at,
                first: x.name,
                refused: undefined,
              });
            expect({ at, after: await h.refused(d.id) }).toEqual({ at, after: undefined });
            // What they deleted can be deleted again.
            for (const x of [...others].reverse())
              await deleteSaid(h.deletedBy.get(x.id) as Said, `${x.name} again`);
            expect(await replaysTheSame()).toEqual([]);
            seen.push(`${at}, ${others.map((x) => x.name).join(" then ")} first`);
          }
        }
        if (process.env["WAY_FILE"] !== undefined)
          appendFileSync(process.env["WAY_FILE"], `${JSON.stringify([shape.name, seen])}\n`);
      },
      T * 4,
    );
  }
});

it.each([false, true])(
  "until when cancelling another first can be tried: the deletion of another row that one touches counts, due first (03-deletion «Cancelling a deletion and the grace period»); carried out: %s",
  async (out) => {
    await h.history(false);
    // Another entity, where an undo that stays gave back what Z deletes: Z limits X.
    const first = await h.write(
      { intent: "insert", valid_from: "2026-11-05", set: { note: "3" } },
      ["three #2"],
    );
    const { entity } = first.ops[0].target;
    const second = await h.write(
      { intent: "update", entity, valid_from: "2026-11-05", set: { note: "5" } },
      ["five #2"],
    );
    await h.write({ entity, revert: { undo: second.seq } }, ["not five #2"]);
    const z = await h.deleteAll(["three #2"], "Z");
    const d = await h.deleteAll(["nine wide"], "d");
    const x = await h.deleteAll(["five", "five #2"], "X");
    const [due] = await h.rows("SELECT due_at FROM deletions WHERE id = $1", [z.id]);
    const e: Any = await h.refused(d.id);
    // Z touches no row of d, so it is not among the others; X cannot be cancelled once Z is carried out.
    expect(e.uncancelled).toMatchObject({ cancellable_until: due?.due_at, others: [x.id] });
    if (out) await h.carryOut(z.id);
    expect((await h.refused(x.id))?.detail?.kind).toBe(
      out ? "executed_deletion_on_row" : undefined,
    );
    expect((await h.refused(d.id)) === undefined).toBe(!out);
  },
  T,
);

it(
  "an earlier deletion cancelled first: one of the two left is refused for the other, and none is named (07-scope-v1 «Cancellations in this version»); that one cancelled, it goes through",
  async () => {
    await history(true);
    const first = await deleteSaid("nine early", "D1");
    const three = await deleteSaid("three", "D2");
    const five = await deleteSaid("five", "D3");
    await cancel(first.id);
    const e = await h.refused(three.id);
    expect([e?.detail?.kind, e?.detail?.deletions]).toEqual(["cancellation_opens_item", undefined]);
    expect(e?.message).not.toContain("may go through");
    expect(await h.refused(five.id)).toBeUndefined();
    expect(await h.refused(three.id)).toBeUndefined();
    expect(await replaysTheSame()).toEqual([]);
  },
  T,
);

it(
  "a named deletion touches a second row with later deletions still pending: these are named before it, and that way goes through (07-scope-v1 «Cancellations in this version»)",
  async () => {
    const B = " #2";
    await h.history(false);
    await h.history(false, false, B);
    const d1 = await h.deleteAll(["three", `nine wide${B}`], "D1");
    const d2 = await h.deleteAll(["five", `five${B}`], "D2");
    const d3 = await h.deleteAll([`three${B}`], "D3");
    const d4 = await h.deleteAll([`nine early${B}`], "D4");
    const e = await h.refused(d1.id);
    expect([e?.detail?.kind, e?.detail?.deletions]).toEqual([
      "cancellation_opens_item",
      [d4.id, d3.id, d2.id],
    ]);
    for (const d of [d4, d3, d2, d1])
      expect([h.deletions.get(d.id), await h.refused(d.id)]).toEqual([
        h.deletions.get(d.id),
        undefined,
      ]);
    expect(await replaysTheSame()).toEqual([]);
  },
  T,
);

it(
  "two later deletions each touching both rows: each named once, and that way goes through (07-scope-v1 «Cancellations in this version»)",
  async () => {
    await h.history(false);
    await h.history(false, false, " #2");
    const d1 = await h.deleteAll(["three"], "D1");
    const d2 = await h.deleteAll(["five", "five #2"], "D2");
    const d3 = await h.deleteAll(["nine early", "three #2"], "D3");
    const e = await h.refused(d1.id);
    expect([e?.detail?.kind, e?.detail?.deletions]).toEqual([
      "cancellation_opens_item",
      [d3.id, d2.id],
    ]);
    for (const d of [d3, d2, d1]) expect(await h.refused(d.id)).toBeUndefined();
    expect(await replaysTheSame()).toEqual([]);
  },
  T,
);

it(
  "the refused deletion's second row, which it is not refused on now: its later ones are named too, as cancelling some of them would have it refused there (07-scope-v1 «Cancellations in this version»)",
  async () => {
    await h.history(false);
    await h.history(false, false, " #2");
    const d1 = await h.deleteAll(["three", "nine wide #2"], "D1");
    const d2 = await h.deleteAll(["five", "nine early"], "D2");
    const d3 = await h.deleteAll(["nine wide", "five #2"], "D3");
    const d4 = await h.deleteAll(["nine early #2"], "D4");
    const e = await h.refused(d1.id);
    expect([e?.detail?.kind, e?.detail?.deletions]).toEqual([
      "cancellation_opens_item",
      [d4.id, d3.id, d2.id],
    ]);
    for (const d of [d4, d3, d2, d1]) expect(await h.refused(d.id)).toBeUndefined();
    expect(await replaysTheSame()).toEqual([]);
  },
  T,
);

it(
  "a named deletion's second row, where an earlier one was cancelled before it: none named (07-scope-v1 «Cancellations in this version»)",
  async () => {
    await h.history(false);
    await h.history(false, false, " #2");
    const d0 = await h.deleteAll(["nine early #2"], "D0");
    const d1 = await h.deleteAll(["three"], "D1");
    await h.deleteAll(["five", "five #2"], "D2");
    await cancel(d0.id);
    const e = await h.refused(d1.id);
    expect([e?.detail?.kind, e?.detail?.deletions]).toEqual(["cancellation_opens_item", undefined]);
    expect(e?.message).not.toContain("may go through");
  },
  T,
);

describe("cancellations in every order, and a backup restored from before each (03-deletion «In the restore procedure the register is authoritative and fills in the log»)", () => {
  for (const shape of shapes) {
    it(
      shape.name,
      async () => {
        const seen: Record<string, { live: string[]; restore: string[] }> = {};
        // Each order on a new history.
        const order0 = await shape.setup();
        const orders = permutations(order0.map((_, i) => i));
        for (const [n, order] of orders.entries()) {
          if (n > 0) await h.reset();
          const ds = n === 0 ? order0 : await shape.setup();
          // Backups: before the first cancellation, and after each but the last.
          const taken = [await h.backup()];
          const live: string[] = [];
          for (const [i, k] of order.entries()) {
            const d = ds[k] as Named;
            const r = await refusal(d.id);
            live.push(`${d.name}: ${r === undefined ? "cancelled" : String(r[2])}`);
            if (i < order.length - 1) taken.push(await h.backup());
          }
          // What live refused never reaches the registry; what it allowed is there.
          const registry = (await h.anchor.read(TENANT as never)).deletions;
          for (const d of ds) {
            const cancelled = live.includes(`${d.name}: cancelled`);
            expect({ d: d.name, state: registry.find((e) => e.deletion === d.id)?.state }).toEqual({
              d: d.name,
              state: cancelled ? "cancelled" : "pending",
            });
          }
          expect(await replaysTheSame()).toEqual([]);
          const now = await h.state(h.s.store);
          const restore: string[] = [];
          for (const b of taken) {
            const kept = h.anchorBytes();
            const both = await h.restoreBoth(b);
            const e = restoreError(both.now.error);
            const before = restoreError(both.registry.error);
            if (before === undefined) {
              // Accepted in the registry's order: the same events, one by one, as before the
              // restore searched for an order.
              expect(e).toBeUndefined();
              expect(both.now.appended).toEqual(both.registry.appended);
            } else expect(before.code).toBe("deletion_again_not_implemented");
            if (e !== undefined) {
              expect(e.code).toBe("deletion_again_not_implemented");
              restore.push(String(e.kind));
              continue;
            }
            const put = h.put?.store as never;
            restore.push(
              (JSON.stringify(await h.state(put)) === JSON.stringify(now) ? "ok" : "differs") +
                (before === undefined ? "" : ` (the registry's order: ${before.kind})`),
            );
            expect(await h.replaysTheSame(put)).toEqual([]);
            if (before !== undefined) {
              // Restored in an order the search found: stopped after each step and taken up
              // again, the same; the anchor then as the run not stopped left it.
              const left = h.anchorBytes();
              expect(
                await stoppedAtEachStep(b, kept, both.now.appended, await h.state(put)),
              ).toBeGreaterThan(0);
              h.setAnchorBytes(left);
            }
          }
          seen[order.map((k) => ds[k]?.name).join(", ")] = { live, restore };
        }
        OUTCOMES[shape.name] = seen;
        expect(seen).toEqual(EXPECTED[shape.name]);
      },
      T * 4,
    );
  }
  afterAll(() => {
    if (process.env["OUTCOMES_FILE"] !== undefined)
      writeFileSync(process.env["OUTCOMES_FILE"], JSON.stringify(OUTCOMES));
  });
});
