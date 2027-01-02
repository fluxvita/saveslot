// The `summary` of a cancelled deletion this version confirmed covers no content, whatever its row,
// its pending items and the rows whose premises rest on it went through before: `log.verify` lists
// none of them as left by an earlier version (03-deletion «Clearing what earlier versions left»). One
// with another hash is listed only where the log shows that an earlier version wrote it; any other is
// only told of.

import {
  appendImportEvent,
  importIntoStaging,
  type ReadTx,
  repairValues,
  restoreTenant,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { expect, it } from "vitest";
import { bodyOf } from "./testing/export-file.fixture.ts";
import {
  anchor,
  BUDGET,
  cancel,
  confirmation,
  correct,
  ctx,
  current,
  draft,
  execute,
  found,
  insert,
  now,
  PLANS,
  putOther,
  remove,
  rows,
  s,
  send,
  setClock,
  slotDeletedAndBack,
  swapAnchor,
  T,
  TALLY,
  useStore,
  type Written,
} from "./testing/left-summaries.fixture.ts";

/** When the kernel takes the newer way of working the hash out to have come to be. */
const RECORDED_APART = Date.parse("2027-01-01T07:26:54.000Z");
/** All of a case is before it, where a wrong one would be cleared. */
const BEFORE = "2026-12-20T08:00:00.000Z";

/** A row of `budget` written and corrected: the correction is what is deleted. */
async function target() {
  const first = await insert("budget", { amount: "2", note: "clove" });
  return { first, second: await correct("budget", first, { note: "plum" }) };
}
/** A row of `plans` with a premise on that row's note. */
const plan = (on: Written) =>
  insert(
    "plans",
    { title: "q", word: "w" },
    { premises: [{ table: "budget", row: on.row, ver: on.ver, fields: ["note"] }] },
  );

/**
 * What comes before the deletion, and what of it is deleted; `premise`: one rests on that;
 * `newer`: a deletion with derived writes was confirmed and cancelled in it already.
 */
const HISTORIES: Record<string, { premise?: true; newer?: true; before: () => Promise<Written> }> =
  {
    "nothing more": { before: async () => (await target()).second },
    "a deletion of the whole slot, cancelled, with a conflict open on the row": {
      before: async () => {
        const { first, second } = await target();
        expect((await correct("budget", first, { note: "fig" }, first.ver)).pending).toBe(1);
        await slotDeletedAndBack();
        return second;
      },
    },
    "a deletion of a stale write on the row, whose cancellation put its conflict back": {
      newer: true,
      before: async () => {
        const { first, second } = await target();
        const stale = await correct("budget", first, { note: "fig" }, first.ver);
        expect(stale.pending).toBe(1);
        await cancel(await remove(stale));
        const back = "SELECT seq FROM log_content WHERE path = 'restored_items' AND body <> '[]'";
        expect(await rows(back)).toHaveLength(1);
        return second;
      },
    },
    "a premise": {
      premise: true,
      before: async () => {
        const { second } = await target();
        await plan(second);
        return second;
      },
    },
    "a premise, its row revoked since": {
      premise: true,
      before: async () => {
        const { second } = await target();
        const { row } = await plan(second);
        await send({ table: "plans", row, ver: await current("plans", row), intent: "revoke" });
        return second;
      },
    },
    "a premise, the field its row was last written in dropped": {
      premise: true,
      before: async () => {
        const { second } = await target();
        await correct("plans", await plan(second), { memo: "m" });
        const fields = PLANS.fields.filter((f) => f.name !== "memo");
        await draft([BUDGET, { ...PLANS, fields, drop_fields: ["memo"] }, TALLY]);
        return second;
      },
    },
    "a premise, its row's table dropped": {
      premise: true,
      before: async () => {
        const { second } = await target();
        await plan(second);
        await draft([BUDGET, TALLY], { drop_tables: ["plans"] });
        return second;
      },
    },
    "a premise, a stale write on its row in conflict": {
      premise: true,
      before: async () => {
        const { second } = await target();
        const p = await plan(second);
        await correct("plans", p, { word: "a" });
        expect((await correct("plans", p, { word: "b" }, p.ver)).pending).toBe(1);
        return second;
      },
    },
    ...Object.fromEntries(
      (["pending", "cancelled", "carried out"] as const).map((end) => [
        `a premise, a deletion of an overwritten value of its row ${end}`,
        {
          premise: true as const,
          before: async () => {
            const { second } = await target();
            const p = await plan(second);
            const over = await correct("plans", p, { word: "a" });
            await correct("plans", p, { word: "b" });
            const d = await remove(over);
            if (end === "cancelled") await cancel(d);
            if (end === "carried out") await execute(d);
            return second;
          },
        },
      ]),
    ),
  };

/** An export of the log after `afterSeq`; what a pending deletion lists held back, or included. */
async function exported(afterSeq?: number, includePendingDeletion = false): Promise<string[]> {
  const lines: string[] = [];
  await s.store.read((tx: ReadTx) =>
    writeExport(tx, { exportedAt: now() as never, afterSeq, includePendingDeletion }, async (l) => {
      lines.push(l.replace(/\n$/, ""));
    }),
  );
  return lines;
}

/** The store made anew from an export. */
async function imported(lines: readonly string[]) {
  await s.reset();
  const { manifest } = await importIntoStaging({ staging: s.store, body: bodyOf(lines) });
  const tenant = manifest.tenant_id as never;
  const user = `u_${"1".repeat(26)}` as never;
  await appendImportEvent(s.store, { user, tenant, manifest, now: now() as never });
  return tenant;
}

/** Clears what is left. */
async function clear() {
  const { confirm } = await repairValues(s.store, ctx(), { left: true }, { anchor });
  await repairValues(s.store, ctx(), { left: true, confirm: confirm as string }, { anchor });
  expect(await found()).toEqual({ left: [] });
}

useStore(BEFORE);

it.each(Object.keys(HISTORIES))(
  "the summary this version wrote is not one an earlier version left: %s",
  async (name) => {
    const { premise, newer, before } = HISTORIES[name] as (typeof HISTORIES)[string];
    const unrelated = await insert("budget", { amount: "1", note: "nutmeg" });
    const d = await remove(await before());
    await cancel(d);
    const { seq } = await confirmation(d);
    const changed = await rows(
      "SELECT seq FROM log_events WHERE op = $1 AND type = 'premise.changed'",
      [seq],
    );
    expect(changed).toHaveLength(premise === true ? 1 : 0);
    const deletion = await remove(unrelated);
    await execute(deletion);
    expect(await found()).toEqual({ left: [] });
    // With a hash this version does not come to it is listed: the case above is looked at.
    await putOther(seq);
    const at = { seq, path: "summary", deletion };
    expect(await found()).toEqual(
      newer === true
        ? { left: [], kept: [{ ...at, why: "untold" }] }
        : { left: [{ ...at, kind: "summary" }] },
    );
  },
  T,
);

/** A deletion confirmed at `at` and cancelled, then one of an earlier row carried out. */
async function cancelledAt(at: number) {
  const unrelated = await insert("budget", { amount: "1", note: "nutmeg" });
  const { second } = await target();
  const d = await remove(second, () => setClock(at));
  await cancel(d);
  const c = await confirmation(d);
  expect(c.at).toBe(new Date(at).toISOString());
  const deletion = await remove(unrelated);
  await execute(deletion);
  return { seq: c.seq, path: "summary", deletion };
}

for (const [side, at] of [
  ["before the newer way came to be", RECORDED_APART - 1],
  ["when it came to be", RECORDED_APART],
] as const)
  it(
    `another hash, confirmed ${side}: also after an import and a restore`,
    async () => {
      const where = await cancelledAt(at);
      await putOther(where.seq);
      const expected =
        at < RECORDED_APART
          ? { left: [{ ...where, kind: "summary" }] }
          : { left: [], kept: [{ ...where, why: "untold" }] };
      expect(await found()).toEqual(expected);
      const repair = await repairValues(s.store, ctx(), { left: true }, { anchor });
      expect(repair.confirm === undefined).toBe(at >= RECORDED_APART);

      // The times of a log are its own: an import and a restore keep them.
      const lines = await exported();
      const tenant = await imported(lines);
      expect(await found()).toEqual(expected);
      await restoreTenant({ store: s.store, anchor, tenant, now: now() as never });
      expect(await found()).toEqual(expected);
    },
    T,
  );

it(
  "another hash, but one of the newer way was confirmed before it: the clock was set back",
  async () => {
    const unrelated = await insert("budget", { amount: "1", note: "nutmeg" });
    const { second } = await target();
    await cancel(await remove(second));
    const d = await remove(second);
    await cancel(d);
    const { seq } = await confirmation(d);
    await putOther(seq);
    const deletion = await remove(unrelated);
    await execute(deletion);
    expect(await found()).toEqual({
      left: [],
      kept: [{ seq, path: "summary", deletion, why: "untold" }],
    });
  },
  T,
);

it.each([false, true])(
  "a file holding placeholders of it, cancelled and deleted again since, is refused, naming it; cleared: %s",
  async (cleared) => {
    const unrelated = await insert("budget", { amount: "1", note: "nutmeg" });
    const { second } = await target();
    const d = await remove(second);
    const { seq } = await confirmation(d);
    await putOther(seq);
    const first = await exported();
    await cancel(d);
    await execute(await remove(second));
    await execute(await remove(unrelated));
    if (cleared) await clear();
    const file = [...first, ...(await exported(JSON.parse(first[0] as string).upto))];
    await s.reset();
    // The clearing lists the hash, but what the placeholders stand for is not in the file either way
    // (09-event-format «`tenant.imported`»).
    await expect(importIntoStaging({ staging: s.store, body: bodyOf(file) })).rejects.toMatchObject(
      { kind: "pending_deletion_placeholder", seq },
    );
  },
  T,
);

it(
  "another hash, and only what was gone before it or written after it deleted: not listed",
  async () => {
    await execute(await remove(await insert("budget", { amount: "1", note: "nutmeg" })));
    const { second } = await target();
    const d = await remove(second);
    await cancel(d);
    await putOther((await confirmation(d)).seq);
    expect(await found()).toEqual({ left: [] });
    await execute(await remove(await insert("budget", { amount: "3", note: "fig" })));
    expect(await found()).toEqual({ left: [] });
  },
  T,
);

it(
  "a backup from while the deletion waited, restored after the clearing: its hash is not missed there",
  async () => {
    const unrelated = await insert("budget", { amount: "1", note: "nutmeg" });
    const { second } = await target();
    const d = await remove(second);
    const { seq } = await confirmation(d);
    await putOther(seq);
    const backup = await exported(undefined, true);
    await cancel(d);
    await execute(await remove(unrelated));
    await clear();
    const tenant = await imported(backup);
    const r = await restoreTenant({ store: s.store, anchor, tenant, now: now() as never });
    expect(r.leftBlocks).toBe(0);
    expect(await found()).toEqual({ left: [] });
  },
  T,
);

it(
  "restored with the register of another copy, which cleared one under that number: the hash there is another's, and stays",
  async () => {
    const unrelated = await insert("budget", { amount: "1", note: "nutmeg" });
    const backup = await exported();
    // In one copy the deletion is cancelled, and its hash, of the earlier way, cleared.
    await imported(backup);
    const d = await remove((await target()).second);
    const { seq } = await confirmation(d);
    await putOther(seq);
    await cancel(d);
    await execute(await remove(unrelated));
    await clear();
    // In the other, with a register of its own, one of this version was confirmed under that number.
    const registered = swapAnchor();
    const tenant = await imported(backup);
    const other = await remove((await target()).second);
    expect((await confirmation(other)).seq).toBe(seq);
    await cancel(other);
    const hash = () =>
      rows("SELECT body FROM log_content WHERE seq = $1 AND path = 'summary'", [seq]);
    const before = await hash();
    expect(before[0].body).not.toBeNull();
    swapAnchor(registered);
    const r = await restoreTenant({ store: s.store, anchor, tenant, now: now() as never });
    expect(r.deletions.executed).toHaveLength(2);
    expect(await hash()).toEqual(before);
    expect(r.leftBlocks).toBe(0);
    expect(await found()).toEqual({ left: [] });
  },
  T,
);
