// The fixed cases of the delete-log properties: samples the random histories found or hardly reach
// (testing/delete-log-check.fixture.ts), and histories through the delete operation's entry.

import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  history,
  type NewEvent,
  previewDeletion,
  readBufferOf,
  readTail,
  resolve as resolveOp,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import {
  asWritten,
  BlockModel,
  createSlotEvents,
  deletedContributions,
  judged,
  SLOT,
  shape,
  writeInTx,
} from "@fluxvita/saveslot-kernel/testing";
import {
  evaluateLog,
  type LogEntry,
  type Op,
  type TableSchema,
} from "@fluxvita/saveslot-reference";
import { EVENT, STATE } from "@fluxvita/saveslot-reference/testing";
import { afterAll, describe, expect, it } from "vitest";
import type { PgliteTenantStore } from "./backend.ts";
import { asFirst } from "./testing/as-first.fixture.ts";
import { asGivenSeen } from "./testing/as-given.fixture.ts";
import {
  bySourceOfOp,
  CHANGES,
  COMPILED,
  cellsTable,
  ENTITY,
  filler,
  fromCells,
  NOW_DELETE,
  ROW,
  readable,
  run,
  TENANT,
  USER,
} from "./testing/delete-log.fixture.ts";
import {
  both,
  changesDaysInAsOf,
  compareOn,
  daysUnder,
  type Json,
  listedOf,
  main,
  NAME,
  opsCtx,
  READ_CTX,
  STALE_GAP_OPS,
  setApproximateOnly,
  tableCheck,
  useStores,
} from "./testing/delete-log-check.fixture.ts";
import { endsOf } from "./testing/kept-days.fixture.ts";
import { seenAsVersions } from "./testing/version.fixture.ts";

useStores();

describe.each(both)("%s table", (_, schema, isState) => {
  const { seen, said, refused, unknownPaths, checkSample } = tableCheck(schema, isState);
  // No position of the samples below outside what the block model holds or `SKIPPED` names.
  afterAll(() => expect([...unknownPaths]).toEqual([]));
  /** Seed 20261127 of the days check, as the property builds it (the fixed samples below). */
  const cancelledSample = async () => {
    await checkSample(
      [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S6"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 20,
          event: 21,
          seen: 0,
          valid: {
            from: { mode: "given", value: "2026-11-01" },
            to: { mode: "given", value: "2026-11-03" },
          },
          fields: { f2: { value: "9", sources: ["S6"], explicit: false } },
        },
      ] as unknown as Op[],
      [{ after: 1812539571, pick: 0, kind: "previous", flag: 0, focus: false }] as never,
      [34181424, 0],
      0,
    );
  };
  /** The operation of the store's only `deletion.cancelled`, after `cancelledSample`. */
  const cancelledAt = () =>
    main.store.read(async (tx) =>
      Number(
        (
          await tx.query<{ seq: unknown }>(
            "SELECT seq FROM log_events WHERE type = 'deletion.cancelled'",
          )
        ).rows[0]?.seq,
      ),
    );

  // Seed 7505 (150 samples), found while the stated days were spread out differently: a candidate
  // taken, two deletions cancelled and one pending; the write after them was refused, the row being
  // other than its replay (03-deletion «The authoritative definition of reverting» step 2).
  it.runIf(isState)("a write after deletions cancelled over a taken candidate", async () => {
    await checkSample(
      [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          valid: { from: { mode: "given", value: "2026-01-01" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S10"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 20,
          event: 21,
          valid: {
            from: { mode: "given", value: "2026-02-18" },
            to: { mode: "given", value: "2026-03-14" },
          },
          fields: { f2: { value: "2", sources: ["S20"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 30,
          event: 31,
          valid: {
            from: { mode: "given", value: "2026-05-01" },
            to: { mode: "given", value: "2026-05-25" },
          },
          fields: { f2: { value: "2", sources: ["S30"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 40,
          event: 41,
          seen: 10,
          valid: {
            from: { mode: "given", value: "2026-02-19" },
            to: { mode: "given", value: "2026-05-26" },
          },
          fields: { f2: { value: "1", sources: ["S40"], explicit: true } },
        },
        {
          kind: "resolve",
          op: 50,
          event: 51,
          decision: "take_candidate",
          candidates: [41],
          take: 41,
          unit: "f2",
        },
        {
          kind: "write",
          op: 60,
          event: 61,
          seen: 50,
          valid: {
            from: { mode: "given", value: "2026-01-25" },
            to: { mode: "given", value: "2026-05-02" },
          },
          fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
        },
        {
          kind: "write",
          op: 70,
          event: 71,
          seen: 60,
          valid: { from: { mode: "given", value: "2026-01-26" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
        },
      ] as never,
      [
        { after: 1806193507, pick: 318957630, kind: "undo", flag: 6, focus: false },
        { after: 591883104, pick: 1875564011, kind: "reject", flag: 5, focus: true },
        { after: 1330837390, pick: 1147407799, kind: "undo", flag: 3, focus: false },
        { after: 2146899955, pick: 1854494034, kind: "keep", flag: 2, focus: false },
        { after: 1848145622, pick: 1499843312, kind: "undo", flag: 2, focus: false },
      ] as never,
      [1367917014, 673461961, 134722136],
      1707243535,
      [
        { ver: 18, fields: ["f2", "f3"], value: "1", from: "2026-04-07", to: "next_change" },
      ] as never,
    );
  });
  it.runIf(isState)(
    "an end a later deletion's restatement records with the cell's bounds, the cell recorded before it (fixed sample)",
    async () => {
      // Seed 123457 of the days check. #60 gives 3 from 11-01 with a default end, open when
      // written; #70 gives 1 from 11-09 (both S6), so #60's cell from #70 on is [11-01, 11-09),
      // its end 11-09 then #70's start. Deletion D1 of S10 restates #60's interval as ending
      // 11-09 (its deps #31 and #51, kept): the bounds unchanged, no cell opened. Deletion D2 of
      // S6's #70 words closes [11-09, ∞). Read at D2, [11-01, 11-09) ends at 11-09 by D1's
      // restatement, which no pending deletion lists: given (03-deletion «Version table», "Who gave an
      // end decides"). The restatement read is the latest up to the read: up to the cell (#70)
      // misses D1's and fails at D2; with no bound, D1's is read at the reads before D1 too, and
      // fails at #69.
      const ops = [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S10"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 20,
          event: 21,
          seen: 10,
          valid: {
            from: { mode: "given", value: "2026-11-01" },
            to: { mode: "given", value: "2026-11-03" },
          },
          fields: { f2: { value: "2", sources: ["S20"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 30,
          event: 31,
          seen: 20,
          valid: {
            from: { mode: "given", value: "2026-11-07" },
            to: { mode: "given", value: "2026-11-09" },
          },
          fields: { f2: { value: "2", sources: ["S30"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 40,
          event: 41,
          seen: 10,
          valid: {
            from: { mode: "given", value: "2026-11-01" },
            to: { mode: "given", value: "2026-11-09" },
          },
          fields: { f2: { value: "1", sources: ["S40"], explicit: true } },
        },
        {
          kind: "resolve",
          op: 50,
          event: 51,
          decision: "take_candidate",
          candidates: [41],
          take: 41,
          unit: "f2",
        },
        {
          kind: "write",
          op: 60,
          event: 61,
          seen: 50,
          valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "next_change" } },
          fields: { f2: { value: "3", sources: ["S6"], explicit: false } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 70,
          event: 71,
          seen: 60,
          valid: { from: { mode: "given", value: "2026-11-09" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S6"], explicit: false } },
          acknowledge: ["overwrite"],
        },
      ] as unknown as Op[];
      const before = seen.daysChecked + seen.asOfEndsChecked;
      await checkSample(ops, [], [0, 89780563], 769464002);
      expect(seen.daysChecked + seen.asOfEndsChecked).toBeGreaterThan(before);
    },
  );

  it.runIf(isState)(
    "the preview: a value an undo gave back, of a write that takes effect now",
    async () => {
      const ops = [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "revoke",
          op: 20,
          event: 21,
          seen: 10,
          valid: {
            from: { mode: "given", value: "2026-11-03" },
            to: { mode: "given", value: "2026-11-09" },
          },
          validSources: ["S20"],
        },
        {
          kind: "write",
          op: 30,
          event: 31,
          seen: 10,
          valid: {
            from: { mode: "given", value: "2026-11-05" },
            to: { mode: "given", value: "2026-11-07" },
          },
          fields: { f2: { value: "2", sources: ["S30"] }, f3: { value: "b", sources: ["S30"] } },
        },
        {
          kind: "write",
          op: 40,
          event: 41,
          seen: 30,
          valid: {
            from: { mode: "given", value: "2026-11-05" },
            to: { mode: "given", value: "2026-11-07" },
          },
          fields: { f2: { value: "1", sources: ["S2"], explicit: false } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 50,
          event: 51,
          seen: 10,
          valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
          fields: { f2: { value: "9", sources: ["S6"], explicit: false } },
        },
        {
          kind: "undo",
          op: 60,
          event: 61,
          target: 40,
          includeLater: false,
          seen: 50,
          acknowledge: ["overwrite"],
        },
      ] as unknown as Op[];
      const { effective } = said;
      await checkSample(ops, [], [0], 0);
      expect(said.effective).toBeGreaterThan(effective);
    },
  );
  it.runIf(isState)(
    "a cancelled deletion's restatement gives no cell its cancellation recorded (fixed sample)",
    async () => {
      // Seed 20261127 of the days check: B from 10-01 (#1, S10); a write over 11-01..11-03 seen
      // before #1, a candidate (#2, S20); its item resolved by taking the previous value, which
      // leaves 11-01..11-03 with no value (#3, deps #1 and #2). Deletion D1 of S10 restates #3 as
      // dropped, with no interval; D1 cancelled; deletion D2 of S20 lists #3's interval block. The
      // cell #3 has from the cancellation on is given by #3's own block, not D1's restatement
      // (03-deletion, undo step 6), and its end 11-01 is not given while D2 is pending
      // (03-deletion «Version table»: the block giving the interval listed by such a deletion).
      await cancelledSample();
      const store = main.store;
      const types = await store.read(async (tx) =>
        (
          await tx.query<{ seq: unknown; type: string }>(
            "SELECT seq, type FROM log_events WHERE type LIKE 'deletion.%' ORDER BY seq",
          )
        ).rows.map((x) => [Number(x.seq), x.type]),
      );
      const cancelled = await cancelledAt();
      const at = await history(store, opsCtx("read", "2026-11-05T05:00:00.000Z"), {
        table: "entities",
        entity: ENTITY,
        mode: "as_of",
        as_of: cancelled,
      } as never);
      expect(types.map((x) => x[1])).toEqual([
        "deletion.confirmed",
        "deletion.cancelled",
        "deletion.confirmed",
      ]);
      // Neither end of 11-01..11-03 is given; the rows are marked.
      expect(
        ((at as unknown as { rows: Record<string, unknown>[] }).rows ?? []).map((r) => ({
          from: r["valid_from"],
          to: r["valid_to"],
          marked: (r["marks"] as { partially_deleted?: true } | undefined)?.partially_deleted,
        })),
      ).toEqual([
        { from: "2026-10-01", to: undefined, marked: true },
        { from: undefined, to: null, marked: true },
      ]);
    },
  );

  /** The sample's deletion events, as `[seq, type]`, asserted: D1 confirmed, cancelled, D2. */
  const deletionEvents = async () => {
    const types = await main.store.read(async (tx) =>
      (
        await tx.query<{ seq: unknown; type: string }>(
          "SELECT seq, type FROM log_events WHERE type LIKE 'deletion.%' ORDER BY seq",
        )
      ).rows.map((x) => [Number(x.seq), x.type] as const),
    );
    expect(types.map((x) => x[1])).toEqual([
      "deletion.confirmed",
      "deletion.cancelled",
      "deletion.confirmed",
    ]);
    const [d1, cancelled, d2] = types.map((x) => x[0]) as [number, number, number];
    return { d1, cancelled, d2 };
  };
  /** A restatement of B's item 11/f2/0, kept, put on event `seq` as `restated/<k>`. */
  const restateB = (seq: number, k: number) =>
    main.store.write(async (tx) => {
      const body = JSON.stringify({ event: 11, field: "f2", k: 0, status: "kept" });
      await tx.query(
        "INSERT INTO log_content (seq, path, body, checksum) VALUES ($1, $2, $3, decode($4, 'hex'))",
        [seq, `restated/${k}`, body, createHash("sha256").update(body).digest("hex")],
      );
    });
  /** Block (`seq`, `path`) listed by the deletion confirmed at `by`, pending. */
  const listedBy = (seq: number, path: string, by: number) =>
    main.store.write((tx) =>
      tx.query("INSERT INTO pending_blocks (seq, path, deletion_seq) VALUES ($1, $2, $3)", [
        seq,
        path,
        by,
      ]),
    );
  /** B's values read as of `at`, and whether the read is marked. */
  const bAsOf = async (at: number) => {
    const read = (await history(main.store, opsCtx("read", "2026-11-05T05:00:00.000Z"), {
      table: "entities",
      entity: ENTITY,
      mode: "as_of",
      as_of: at,
    } as never)) as unknown as {
      rows?: { values?: Record<string, unknown> }[];
      partially_deleted?: true;
    };
    return {
      values: (read.rows ?? []).map((r) => r.values?.["b"]).filter((x) => x !== undefined),
      marked: read.partially_deleted === true,
    };
  };

  // The three cases below exercise the giver lookup's SQL on a state built for it: the sample,
  // then restatements and listings put in the store directly. No operation here produces them
  // (a deletion's restatement of an item whose own block it lists, a listing its positions do
  // not hold); what is tested is which block the lookup takes as the cell's giver.
  it.runIf(isState)(
    "a cancelled deletion's restatement does not keep a cell's value from being withheld (fixed sample, made in the stored state)",
    async () => {
      // The cell the cancellation records for B's [10-01, 11-01) is item 11/f2/0's. A restatement
      // of it on D1's confirmation, and D2 listing 11's `fields/f2/0`: the cell's giver is 11's own
      // block (D1's restatement does not count from the cancellation on), listed by D2, pending and
      // confirmed after the cell: its value is withheld (03-deletion «Version table»).
      await cancelledSample();
      const { d1, cancelled, d2 } = await deletionEvents();
      await restateB(d1, 1);
      await listedBy(11, "fields/f2/0", d2);
      expect(await bAsOf(cancelled)).toEqual({ values: [], marked: true });
    },
  );

  it.runIf(isState)(
    "a cancellation's own restatement gives a cell its cancellation recorded (fixed sample, made in the stored state)",
    async () => {
      // A restatement of 11/f2/0 on the cancellation itself, listed by D2: it counts (only a
      // cancelled deletion's confirmation is left out), so it gives the cell the cancellation
      // records for B's [10-01, 11-01), and that cell's value is withheld. Were it left out too,
      // 11's own block, not listed, would give the cell and its value be read.
      await cancelledSample();
      const { cancelled, d2 } = await deletionEvents();
      await restateB(cancelled, 9);
      await listedBy(cancelled, "restated/9", d2);
      expect(await bAsOf(cancelled)).toEqual({ values: [], marked: true });
    },
  );

  it.runIf(isState)(
    "past a cancelled deletion's restatement, the latest restatement that counts gives the cell (fixed sample, made in the stored state)",
    async () => {
      // The cell D2 records for B from 10-01 is item 11/f2/0's. Restatements of it on D1's
      // confirmation (cancelled by then: not counted), on the cancellation and on D2 itself (both
      // counted); the cancellation's listed by a deletion confirmed after the cell. The latest that
      // counts, D2's, gives the cell, and it is not listed: B's value is read. Taking the earliest
      // that counts would take the cancellation's and withhold it.
      await cancelledSample();
      const { d1, cancelled, d2 } = await deletionEvents();
      await restateB(d1, 1);
      await restateB(cancelled, 9);
      await restateB(d2, 9);
      await listedBy(cancelled, "restated/9", d2 + 100);
      await listedBy(d1, "restated/1", d2 + 100);
      expect((await bAsOf(d2)).values).toContain("1");
    },
  );

  // The days check (`changesDaysInAsOf`) on three samples of the property, as it built them.
  it.runIf(isState)(
    "the days check: a kept revoke request gives the day it cut a field at, the cut cell recorded again by a later operation (fixed sample)",
    async () => {
      // Seed 1 (path 34:0:0:0:0:0:0:0:0:7:6:6:7:9:9:9:11:1:2:7:1:9:9:9:9:9:12:38:14:12:10:10:13:10:13:10:3:3:4):
      // an insert from 10-01 (#10); a revoke 11-03..11-09, its interval its own source (#20); a
      // candidate 11-01..11-07 of f2 only, taken on existence (#30, #40): existence restored over
      // 11-03..11-07, f3 cut at 11-03; f2 from 11-01 (#50). #10 deleted and cancelled, the revoke's
      // source deleted and cancelled, #50 deleted. At that deletion `as_of` gives 11-03 (f3 "a" to
      // no value): only the revoke states it, kept, and the f3 cell ending there was recorded again
      // by the cancellation, not by the revoke (03-deletion «Version table», "a revoke request in effect at
      // the read whose interval states the day"). The check looked for the revoke at the cell's
      // own operation only.
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "revoke",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-09" },
            },
            validSources: ["S20"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-01" },
              to: { mode: "given", value: "2026-11-07" },
            },
            fields: { f2: { value: "2", sources: ["S30"] } },
          },
          {
            kind: "resolve",
            op: 40,
            event: 41,
            decision: "take_candidate",
            candidates: [31],
            take: 31,
            unit: "existence",
          },
          {
            kind: "write",
            op: 50,
            event: 51,
            seen: 40,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S3"], explicit: false } },
            acknowledge: ["overwrite"],
          },
        ] as Op[],
        [],
        [724755868, 985056087, 1381176205],
        1415236036,
      );
    },
  );

  it.runIf(isState)(
    "the days check: a revoke over no existence, a removed write starting at its day (fixed sample)",
    async () => {
      // Seed 42 (path 2:0:0:0:0:0:0:0:0:0:2:1:1:4:4:2:2:2:2:3:4:9:7:7:8:2:2:2:4:2:2:6:4:6:8:5:4:3:2:3:23):
      // the row from 11-05 (#10); a revoke 11-01..11-03 (#60) over no existence, so with no cell;
      // f2 from 11-01 (#70), its interval its own source, which is deleted. The deletion's entry
      // gives the removed stretch's start 11-01, which only #70 states (the f3 cell no contribution
      // gave starts there because #70's existence does); `as_of` leaves it out at #70 and at the
      // deletion (interval-ends-changes.test.ts, "a revoke over no existence").
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-11-05" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-05" },
              to: { mode: "given", value: "2026-11-09" },
            },
            fields: { f3: { value: "b", sources: ["S20"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-01" },
              to: { mode: "given", value: "2026-11-07" },
            },
            fields: { f3: { value: "c", sources: ["S30"] } },
          },
          {
            kind: "resolve",
            op: 50,
            event: 51,
            decision: "take_candidate",
            candidates: [31],
            take: 31,
            unit: "f3",
          },
          {
            kind: "revoke",
            op: 60,
            event: 61,
            seen: 50,
            valid: {
              from: { mode: "given", value: "2026-11-01" },
              to: { mode: "given", value: "2026-11-03" },
            },
            validSources: ["S1"],
          },
          {
            kind: "write",
            op: 70,
            event: 71,
            seen: 60,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S4"], explicit: false } },
            acknowledge: ["overwrite"],
          },
        ] as Op[],
        [],
        [713278150],
        268435328,
      );
    },
  );

  it.runIf(isState)(
    "two candidates of one conflict item still high impact once its cause is deleted: an awaiting item each (fixed sample)",
    async () => {
      // Seed 90001 (path 45:0:0:0:0:0:0:0:0:7:8:11:11:18), reduced: 3 on [11-05, 11-11) (#10); 5 on
      // [11-05, 11-09) (#20); 9 on [11-03, 11-05) (#30); 9 on [11-01, 11-07) and on [11-05, 11-07),
      // both having seen #10 (#40, #50): candidates of one conflict item. Deleting #20's source
      // leaves both high impact, so each turns awaiting in an item of its own (01-objects «Targets
      // and merging»; 09-event-format §4.4), as the reference has it; the kernel opened one item for
      // the two, with #40's proposal only.
      const g = (v: string) => ({ mode: "given", value: v });
      const w = (op: number, from: string, to: string, value: string, seenOp?: number) => ({
        kind: "write",
        op,
        event: op + 1,
        ...(seenOp !== undefined ? { seen: seenOp } : {}),
        valid: { from: g(from), to: g(to) },
        fields: { f2: { value, sources: [`S${op}`] } },
      });
      const before = seen.deletions;
      await checkSample(
        [
          w(10, "2026-11-05", "2026-11-11", "3"),
          w(20, "2026-11-05", "2026-11-09", "5"),
          w(30, "2026-11-03", "2026-11-05", "9"),
          w(40, "2026-11-01", "2026-11-07", "9", 10),
          w(50, "2026-11-05", "2026-11-07", "9", 10),
        ] as unknown as Op[],
        [],
        [1],
        0,
      );
      expect({ deletions: seen.deletions - before, refused }).toEqual({
        deletions: 1,
        refused: {},
      });
    },
  );

  it.runIf(isState)(
    "the days check: a revoke whose cell a deletion's replay took away, a removed write ending at its day (fixed sample)",
    async () => {
      // Seed 777777 (path 15:0:0:0:0:0:0:0:0:0:0:0:0:4:4:4:4:6:9:14:12:14:15:11:6:6:11:13:13:10):
      // an insert from 10-01 (#10); a revoke 11-03..11-09 (#20); a candidate 11-05..11-07 (#30);
      // f2 11-07..11-09 awaiting (#40), its interval its own source. #10 deleted: the replay leaves
      // the row only 11-05..11-09, the revoke with no cell; #40's interval source deleted: the
      // deletion's entry gives the removed stretch's end 11-09, which only #40 (and that first
      // deletion's results, listed) states. Same cause as the sample above: the side after the
      // deletion has nothing at 11-09, and the revoke votes there all the same.
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "revoke",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-09" },
            },
            validSources: ["S20"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-05" },
              to: { mode: "given", value: "2026-11-07" },
            },
            fields: { f2: { value: "2", sources: ["S30"] }, f3: { value: "b", sources: ["S30"] } },
          },
          {
            kind: "write",
            op: 40,
            event: 41,
            seen: 30,
            valid: {
              from: { mode: "given", value: "2026-11-07" },
              to: { mode: "given", value: "2026-11-09" },
            },
            fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
          },
        ] as Op[],
        [],
        [0, 174608922, 0],
        61580720,
      );
    },
  );

  it.runIf(isState)(
    "the days check: a stretch with nothing of its own left is not listed (fixed sample)",
    async () => {
      // Seed 20261127 with the kernel's listing judged as the ends by the point (path
      // 1:1:1:3:9:9:9:9:9:9): f2 "9" from 10-01 (#10, S6), "3" over 11-01..11-11 (#20, S6), "1"
      // over 11-09..11-11 (#30, S1), then an undo of #30 (#40); a deletion of a source by the pick.
      // With the deletion pending, `as_of` at operation 41 listed a stretch with no value given
      // (f2 withheld, f3 with no value), its own item's start withheld: 03-deletion «Version table», "a
      // stretch whose values are all withheld and whose own item's start is withheld is not listed,
      // even where the stretch next to it gives that day from kept content". The check of the days
      // looked at the ends of the stretches listed only, not at whether a stretch is listed.
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
            fields: { f2: { value: "9", sources: ["S6"] } },
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-01" },
              to: { mode: "given", value: "2026-11-11" },
            },
            fields: { f2: { value: "3", sources: ["S6"], explicit: false } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 20,
            valid: {
              from: { mode: "given", value: "2026-11-09" },
              to: { mode: "given", value: "2026-11-11" },
            },
            fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
          },
          {
            kind: "undo",
            op: 40,
            event: 41,
            target: 30,
            includeLater: false,
            seen: 30,
            acknowledge: ["overwrite"],
          },
        ] as Op[],
        [],
        [0],
        0,
      );
    },
  );

  it.runIf(isState)(
    "the days check: a revoke's end, the cell breaking off there written after it (fixed sample)",
    async () => {
      // Seed 20261127 with the kernel's revoke rule loosened (path
      // 49:0:0:0:0:0:0:4:3:5:5:7:7:7:8:9:1:20:20:20:9): f2 from 11-01 (#10); a revoke 11-05..11-07
      // (#20); f2 11-03..11-09 written over it (#30) and a candidate on the same interval, taken
      // (#40, #50); f2 11-03..11-07 (#60); a deletion of a source by the pick. With the deletion
      // pending, `as_of` at operation 61 gave 11-07 as a start where only removed content states
      // it, the revoke's end voting there though the cell breaking off at 11-07 came after the
      // revoke. The revoke is kept and states 11-07 for every field, so it is given now.
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "revoke",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-05" },
              to: { mode: "given", value: "2026-11-07" },
            },
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 20,
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-09" },
            },
            fields: { f2: { value: "5", sources: ["S30"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 40,
            event: 41,
            seen: 20,
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-09" },
            },
            fields: { f2: { value: "3", sources: ["S40"] } },
          },
          {
            kind: "resolve",
            op: 50,
            event: 51,
            decision: "take_candidate",
            candidates: [41],
            unit: "f2",
            take: 41,
          },
          {
            kind: "write",
            op: 60,
            event: 61,
            seen: 50,
            valid: {
              from: { mode: "given", value: "2026-11-03" },
              to: { mode: "given", value: "2026-11-07" },
            },
            fields: { f2: { value: "5", sources: ["S1"], explicit: false } },
            acknowledge: ["overwrite"],
          },
        ] as Op[],
        [],
        [941541814, 0],
        0,
      );
    },
  );

  /**
   * Seed 777777's ops: f2 = 1 from 10-01 (#1, S10); f2 = 9 from 11-03 seen before #1, a candidate
   * (#2, S20); f2 = 2 from 11-01 to the next change (#3, S30), open as written; an undo of #3 (#4),
   * whose write-back rests on #3. `more`: further ops after them.
   */
  const returningOps = (more: readonly object[] = []) =>
    [
      {
        kind: "write",
        op: 10,
        event: 11,
        seen: 0,
        valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
        fields: { f2: { value: "1", sources: ["S1"] } },
        acknowledge: ["overwrite"],
      },
      {
        kind: "write",
        op: 20,
        event: 21,
        seen: 0,
        valid: { from: { mode: "given", value: "2026-11-03" }, to: { mode: "open" } },
        fields: { f2: { value: "9", sources: ["S1"], explicit: false } },
      },
      {
        kind: "write",
        op: 30,
        event: 31,
        seen: 20,
        valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "next_change" } },
        fields: { f2: { value: "2", sources: ["S5"], explicit: false } },
        acknowledge: ["overwrite"],
      },
      {
        kind: "undo",
        op: 40,
        event: 41,
        target: 30,
        includeLater: false,
        seen: 30,
        acknowledge: ["overwrite"],
      },
      ...more,
    ] as unknown as Op[];

  it.runIf(isState)(
    "an undo awaiting confirmation keeps its write's index across a cancelled deletion (fixed sample)",
    async () => {
      // A soak counterexample: write #10 from 11-05; revoke #20 over 11-01..11-07; write #30 over
      // the same stretch, its interval citing a source of its own; an undo of #20 with
      // `include_later`, awaiting confirmation (high impact), whose write gives the restored
      // existence as index 0. Deleting #30's interval source makes the undo take effect; that
      // deletion cancelled, deleting #30's value does again. The restored existence is index 0 throughout
      // (09 §5.7: an original item keeps its index, never numbered anew), in the store and in the
      // reference evaluator alike.
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-11-05" }, to: { mode: "open" } },
            fields: {
              f2: { value: "1", sources: ["S10"] },
              f3: { value: "a", sources: ["S10"] },
            },
            acknowledge: ["overwrite"],
          },
          {
            kind: "revoke",
            op: 20,
            event: 21,
            seen: 10,
            valid: {
              from: { mode: "given", value: "2026-11-01" },
              to: { mode: "given", value: "2026-11-07" },
            },
            validSources: ["S20"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            valid: {
              from: { mode: "given", value: "2026-11-01" },
              to: { mode: "given", value: "2026-11-07" },
            },
            fields: { f2: { value: "2", sources: ["S30"] } },
          },
          {
            kind: "resolve",
            op: 40,
            event: 41,
            decision: "take_candidate",
            candidates: [31],
            take: 31,
            unit: "existence",
          },
        ] as unknown as Op[],
        [{ after: 1380385034, pick: 0, kind: "undo", flag: 7, focus: true }] as never,
        [18, 2],
        1494186234,
      );
    },
  );

  it.runIf(isState)(
    "a deletion after a cancellation made while another deletion was pending lists only what it deletes, so the item that cancelling the first brings back keeps its entries (fixed sample)",
    async () => {
      // #1 writes f2 and f3; #2 f2 from 11-01; #3, seen before #2, f2 as a candidate of a conflict
      // item (its candidates' block in the item's creation); #4 f2 again. D1 deletes #2's interval
      // source and supersedes the item; D2 is confirmed and cancelled while D1 is pending; D3
      // deletes #4's source. On its own D3 restates #4 alone (the reference evaluator's
      // `restatedAlone`), so it does not list the item's candidates' block: worked out against the
      // blocks D2's cancellation gave with D1 pending, it did, and cancelling D1 was then refused.
      // Cancelling D1 now brings the item back with its entries, the three ways agreeing.
      const before = refused["cancel cancellation_opens_item"] ?? 0;
      await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f2: { value: "5", sources: ["S20"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 10,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: {
              f2: { value: "2", sources: ["S30"] },
              f3: { value: "b", sources: ["S30f3"] },
            },
          },
          {
            kind: "write",
            op: 40,
            event: 41,
            seen: 30,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
          },
        ] as unknown as Op[],
        [] as never,
        [470946085, 1022252215, 829362384],
        897882460,
      );
      expect(refused["cancel cancellation_opens_item"] ?? 0).toBe(before);
      const cancellations = await main.store.read(async (tx) =>
        (
          await tx.query<{ n: unknown }>(
            "SELECT count(*) AS n FROM log_events WHERE type = 'deletion.cancelled'",
          )
        ).rows.map((x) => Number(x.n)),
      );
      // D2's cancellation and D1's.
      expect(cancellations).toEqual([2]);
    },
  );

  it.runIf(isState)(
    "a cancellation restates an item it brings back that a pending deletion listed a restatement of (fixed sample)",
    async () => {
      // Seed 777777: f2 = 1 from 10-01 (#1, S10); f2 = 9 from 11-03 seen before #1, a candidate
      // (#2, S20); f2 = 2 from 11-01 to the next change (#3, S30), open as written; an undo of #3
      // (#4), whose write-back rests on #3. D1 deletes S10: #2 takes effect, #3 is restated over
      // [11-01, 11-03). D2 deletes S30: #3 is gone, #4 dropped. D3 deletes S20 and lists D1's
      // restatement of #3 without restating #3, absent then. Cancelling D2 brings #3 back over
      // [11-01, ...) (no next change with S10 and S20 deleted), the same as its block as written;
      // the cancellation restates it even so (09 §5.9 «Which items are restated» item 1), or the store would
      // read D1's [11-01, 11-03).
      await checkSample(returningOps(), [] as never, [0, 592855937, 78835632], 0);
    },
  );

  it.runIf(isState)(
    "an item a cancellation brings back, listed by a deletion confirmed before another took it away (fixed sample)",
    async () => {
      // #3's interval cites a source of its own (S29), and #5 writes f3 (S50). D1 deletes S10 (#3
      // restated over [11-01, 11-03)); D2 deletes S30; D3 deletes S20 and lists D1's restatement of
      // #3; D4 deletes S29, then D2 is cancelled (#3 still away, by D4); D5 deletes S50, then D4 is
      // cancelled: #3 comes back over [11-01, ...), its block last given D1's, which D3 lists. D3
      // was confirmed before D4 took #3 away; the cancellation restates #3 all the same (09 §5.9
      // «Which items are restated» item 1).
      await checkSample(
        returningOps([
          {
            kind: "write",
            op: 50,
            event: 51,
            seen: 40,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f3: { value: "a", sources: ["S50"] } },
          },
        ]),
        [] as never,
        [0, 2, 0, 48, 80],
        8,
      );
    },
  );

  it.runIf(isState)(
    "a cancelled deletion's restatement is not the block that last gave an item (fixed sample)",
    async () => {
      // #2's and #3's intervals cite sources of their own (S19, S29), and #5 writes f3 (S50). D1
      // deletes S10; D2 deletes S20 (#2's value), restating #3 as open; D3 deletes S30 (#3's value);
      // D4 deletes S19 and lists D1's restatement of #3, then D2 is cancelled; D5 deletes S50, then
      // D3 is cancelled: #3 comes back. D2's restatement of #3, later than D1's and not listed,
      // does not count, D2 being cancelled: the block that last gave #3 is D1's, which D4 lists,
      // so D3's cancellation restates #3 (09 §5.9 «Which items are restated» item 1). D6 deletes S29 and lists
      // that restatement, as the block model expects.
      await checkSample(
        returningOps([
          {
            kind: "write",
            op: 50,
            event: 51,
            seen: 40,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f3: { value: "a", sources: ["S50"] } },
          },
        ]),
        [] as never,
        [0, 1, 2, 48, 49, 0],
        12,
      );
    },
  );

  it.runIf(isState)(
    "a deletion after the cancellation lists the cancellation's restatement of an item it brought back (fixed sample)",
    async () => {
      // #3's interval cites a source of its own (S29). D1 deletes S10; D2 deletes S30; D3 deletes
      // S20 and lists D1's restatement of #3, then D2 is cancelled: #3 comes back and is restated
      // by the cancellation. D4 deletes S29: it lists that restatement (09 §3.5), as the block
      // model expects.
      await checkSample(returningOps(), [] as never, [0, 2, 48, 0], 8);
    },
  );

  // Writes that missed a deletion event (09-references-conflict-sync «Conflict criteria», L's interval):
  // each deletion confirmation or cancellation after the version a write saw is L, over where it
  // changed each field's value, or the whole unit where a block of its results for that field is
  // listed by a deletion in the current deleted set. The store and the reference evaluator agree
  // on each (`checkSample`'s comparison after the stale step); the cases name what the write came to.

  /** 1 from 10-01 (#10, S10); 2 over 11-01..11-05 (#20, S20), seen at #10. */
  const twoWrites = (): Op[] =>
    [
      {
        kind: "write",
        op: 10,
        event: 11,
        seen: 0,
        ...(isState
          ? { valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } } }
          : {}),
        fields: { f2: { value: "1", sources: ["S10"] } },
        acknowledge: ["overwrite"],
      },
      {
        kind: "write",
        op: 20,
        event: 21,
        seen: 10,
        ...(isState
          ? {
              valid: {
                from: { mode: "given", value: "2026-11-01" },
                to: { mode: "given", value: "2026-11-05" },
              },
            }
          : {}),
        fields: { f2: { value: "2", sources: ["S20"] } },
        acknowledge: ["overwrite"],
      },
    ] as unknown as Op[];
  /** The deletion events of the sample just run, by operation. */
  const deletionOps = () =>
    main.store.read(async (tx) =>
      (
        await tx.query<{ op: unknown; type: string }>(
          "SELECT op, type FROM log_events WHERE type LIKE 'deletion.%' ORDER BY seq",
        )
      ).rows.map((x) => ({ op: Number(x.op), type: x.type })),
    );

  it("a write that missed a deletion meeting its change is a candidate (fixed sample)", async () => {
    // S20 deleted (pick 1 of [10, 20]): f2 back to 1 where #20 gave 2 (on the state table over
    // 11-01..11-05; on the event table the field whole). A write seen at #20 sets f2 over
    // 11-02..11-04: it meets that change and is a candidate.
    const sent = await checkSample(twoWrites(), [], [1], 0, [
      { ver: 1, fields: ["f2"], value: "7", from: "2026-11-02", to: "2026-11-04" },
    ]);
    expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
      { ver: 20, results: { f2: ["candidate"] } },
    ]);
  });

  it("a write that missed a deletion away from its change is applied (fixed sample)", async () => {
    // As above; the write, seen at #20, sets f2 over 12-01..12-05 on the state table, f3 on the
    // event table: away from the deletion's change, applied.
    const sent = await checkSample(twoWrites(), [], [1], 0, [
      isState
        ? { ver: 1, fields: ["f2"], value: "7", from: "2026-12-01", to: "2026-12-05" }
        : { ver: 1, fields: ["f3"], value: "7", from: "", to: null },
    ]);
    expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
      { ver: 20, results: isState ? { f2: ["applied"] } : { f3: ["applied"] } },
    ]);
  });

  // A write that missed a deletion is judged on the state the pending deletions leave: the version
  // it saw as that state shows it, the deletion events after it as L (09-references «Conflict
  // criteria» ①: "V is taken as it looks after the deletions that were confirmed and not cancelled
  // at the time of the write").

  it.runIf(isState)(
    "a write that missed a deletion whose replay judged an earlier write again: judged against the value the replay gives (fixed sample)",
    async () => {
      // 1 from 10-01 (#10); 2 from 10-01 (#20); 5 from 10-01 with #10's version (#30): it meets #20,
      // a candidate; a note in f3 (#40). Deleting S20 leaves #30 giving 5 from 10-01 (judged again).
      // A write of 1 over 11-01..11-03 with #40's version: 5 is the value there, and the deletion
      // changed it after #40: a candidate (not a no-op on the records as written).
      const at = (from: string, to?: string) => ({
        valid: {
          from: { mode: "given", value: from },
          to: to === undefined ? { mode: "open" } : { mode: "given", value: to },
        },
      });
      const sent = await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            ...at("2026-10-01"),
            fields: { f2: { value: "1", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            ...at("2026-10-01"),
            fields: { f2: { value: "2", sources: ["S20"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 10,
            ...at("2026-10-01"),
            fields: { f2: { value: "5", sources: ["S30"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 40,
            event: 41,
            seen: 20,
            ...at("2026-10-01"),
            fields: { f3: { value: "note", sources: ["S40"] } },
            acknowledge: ["overwrite"],
          },
        ] as unknown as Op[],
        [],
        [1],
        0,
        [{ ver: 2, fields: ["f2"], value: "1", from: "2026-11-01", to: "2026-11-03" }],
      );
      expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
        { ver: 40, results: { f2: ["candidate"] } },
      ]);
    },
  );

  it.runIf(isState)(
    "a write that missed a deletion leaving a corroboration to give the value: the value it saw is that one, a no-op (fixed sample)",
    async () => {
      // 1 from 10-01 (#10); the same 1 from 11-01, its evidence pointed at (#20): a corroboration;
      // a note in f3 (#30). Deleting S10 leaves #20 giving 1 from 11-01. A write of 1 over
      // 11-01..11-03 with #30's version: 1 is the value it saw there, as the state after the
      // deletion shows it: a no-op (not applied).
      const at = (from: string, to?: string) => ({
        valid: {
          from: { mode: "given", value: from },
          to: to === undefined ? { mode: "open" } : { mode: "given", value: to },
        },
      });
      const sent = await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            ...at("2026-10-01"),
            fields: { f2: { value: "1", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            ...at("2026-11-01"),
            fields: { f2: { value: "1", sources: ["S20"], explicit: true } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 10,
            ...at("2026-10-01"),
            fields: { f3: { value: "note", sources: ["S30"] } },
            acknowledge: ["overwrite"],
          },
        ] as unknown as Op[],
        [],
        [0],
        0,
        [{ ver: 1, fields: ["f2"], value: "1", from: "2026-11-01", to: "2026-11-03" }],
      );
      expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
        { ver: 30, results: { f2: ["noop"] } },
      ]);
    },
  );

  for (const [value, result] of [
    ["1", "noop"],
    ["2", "candidate"],
  ] as const) {
    it.runIf(!isState)(
      `a write seen at a version a later pending deletion listed a block of: judged on the state after it, ${value} a ${result} (fixed sample)`,
      async () => {
        // The deletion property's counterexample (seed 20261127): 2 (#10); 1 (#20); 2 (#30); 3
        // (#40); #40 undone (#43, its write-back carrying #31); S40 deleted (#45: the giver only),
        // S30 deleted (#46: 1, by #44 carrying #21), #45 cancelled (#47), S10 deleted (#48). A
        // write with #45's version: at 45 the state after the pending deletions gives 1 (not the 3
        // the records as written show once #46 hides #44), and #46 changed it after: writing 1
        // changes nothing; writing 2 meets #46.
        const sent = await checkSample(
          [
            {
              kind: "write",
              op: 10,
              event: 11,
              seen: 0,
              fields: { f2: { value: "2", sources: ["S1"] } },
            },
            {
              kind: "write",
              op: 20,
              event: 21,
              seen: 10,
              fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
            },
            {
              kind: "write",
              op: 30,
              event: 31,
              seen: 20,
              fields: { f2: { value: "2", sources: ["S1"], explicit: false } },
            },
            {
              kind: "write",
              op: 40,
              event: 41,
              seen: 30,
              fields: { f2: { value: "3", sources: ["S5"], explicit: false } },
              acknowledge: ["overwrite"],
            },
          ] as unknown as Op[],
          [{ after: 1220754271, pick: 1571665143, kind: "undo", flag: 0, focus: false }] as never,
          [832737391, 183492506, 0],
          2147483619,
          [
            {
              ver: 2147483629,
              fields: ["f2"],
              value,
              from: "2026-10-01",
              to: "next_change",
              acknowledge: true,
            },
          ],
        );
        expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
          { ver: 45, results: { f2: [result] } },
        ]);
      },
    );
  }

  it.runIf(isState)(
    "a write of a field where the missed deletion took existence away, the field empty before: a candidate, as after a revoke (fixed sample)",
    async () => {
      // The deletion property's counterexample (seed 20261127): 1 from 10-01 (#10); a revoke over
      // 11-01..11-07 (#20); 5 over 11-03..11-05 (#30), undone (#40); the revoke undone (#50); 6 over
      // 11-01..11-03 (#60); #50 undone (#70). Deleting S10 leaves nothing before 11-01. A write of
      // f3 over 09-01..11-01 with #10's version: f3 was empty there before the deletion and has no
      // value after it, the same value of the field; but the deletion changed existence there,
      // which counts against every unit over that stretch, as a revoke's does (09-references
      // «Conflict criteria», "The interval of L"; "Revoke and concurrent changes"): a candidate, as
      // the reference evaluator has it. A candidate takes nothing into effect, so the required
      // field it leaves without a value is not checked (05-time "Intervals without a value").
      const at = (from: string, to?: string) => ({
        valid: {
          from: { mode: "given", value: from },
          to: to === undefined ? { mode: "open" } : { mode: "given", value: to },
        },
      });
      const sent = await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            ...at("2026-10-01"),
            fields: { f2: { value: "1", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "revoke",
            op: 20,
            event: 21,
            seen: 10,
            ...at("2026-11-01", "2026-11-07"),
            validSources: ["S20"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 20,
            ...at("2026-11-03", "2026-11-05"),
            fields: { f2: { value: "5", sources: ["S30"] } },
            acknowledge: ["overwrite"],
          },
          { kind: "undo", op: 40, event: 41, target: 30, seen: 30, acknowledge: ["overwrite"] },
          { kind: "undo", op: 50, event: 51, target: 20, seen: 40, acknowledge: ["overwrite"] },
          {
            kind: "write",
            op: 60,
            event: 61,
            seen: 50,
            ...at("2026-11-01", "2026-11-03"),
            fields: { f2: { value: "6", sources: ["S60"] } },
            acknowledge: ["overwrite"],
          },
          { kind: "undo", op: 70, event: 71, target: 50 },
        ] as unknown as Op[],
        [],
        [0],
        0,
        [{ ver: 0, fields: ["f3"], value: "1", from: "2026-09-01", to: "2026-11-01" }],
      );
      expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
        { ver: 10, results: { f3: ["candidate"] } },
      ]);
    },
  );

  // Event table: on a state table the write is refused before it is judged, its row restated by
  // the pending deletion (07-scope-v1 §3.4); the criterion of currency is the same.
  it.runIf(!isState)(
    "a version followed only by a deletion that changed the giver alone is current (fixed sample)",
    async () => {
      // 2 from 10-01 (#10, S10); 1 (#20, S20); #20 undone (#30): 2 again, given by the undo. Deleting
      // S20 changes only who gives the value (`sources_changed`, #10 again): not a change of the row
      // (01-objects "Whether the version a write saw is current"), though the deletion records a
      // cell. A write with the undo's version, #30, is a write with the current one.
      const at = isState
        ? { valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } } }
        : {};
      const sent = await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            ...at,
            fields: { f2: { value: "2", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            ...at,
            fields: { f2: { value: "1", sources: ["S20"] } },
            acknowledge: ["overwrite"],
          },
          { kind: "undo", op: 30, event: 31, target: 20, includeLater: false },
        ] as unknown as Op[],
        [],
        [1],
        0,
        [{ ver: 2, fields: ["f3"], value: "7", from: "2026-12-01", to: "2026-12-05" }],
      );
      const outcomes = await main.store.read(async (tx) =>
        (
          await tx.query<{ body: string }>(
            `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE e.type = 'deletion.confirmed' AND c.path LIKE 'results/%/target'`,
          )
        ).rows.map((x) => (JSON.parse(x.body) as { outcome: string }).outcome),
      );
      expect({ outcomes, sent: sent.map((x) => ({ ver: x.ver, current: x.current })) }).toEqual({
        outcomes: ["sources_changed"],
        sent: [{ ver: 30, current: true }],
      });
    },
  );

  it.runIf(isState)(
    "a write that missed a deletion whose record another pending deletion lists is a candidate (fixed sample)",
    async () => {
      // 1 from 10-01 (#10); 2 over 12-01..12-20 (#20); 3 from 12-25 (#30). D1 deletes S20: its
      // change is over 12-01..12-20, and its results for f2 carry the stretch of 1 up to 12-25,
      // whose end #30 gives. D2 deletes S30, listing that block: D1's record of f2 is not to be
      // trusted, and D1 counts as changing f2 whole. A write seen at #30 sets f2 over
      // 11-01..11-10, far from both changes as recorded: a candidate.
      const at = (from: string, to?: string) => ({
        valid: {
          from: { mode: "given", value: from },
          to: to === undefined ? { mode: "open" } : { mode: "given", value: to },
        },
      });
      const sent = await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            ...at("2026-10-01"),
            fields: { f2: { value: "1", sources: ["S10"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            ...at("2026-12-01", "2026-12-20"),
            fields: { f2: { value: "2", sources: ["S20"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 20,
            ...at("2026-12-25"),
            fields: { f2: { value: "3", sources: ["S30"] } },
            acknowledge: ["overwrite"],
          },
        ] as unknown as Op[],
        [],
        [1, 1],
        0,
        [{ ver: 2, fields: ["f2"], value: "7", from: "2026-11-01", to: "2026-11-10" }],
      );
      // Both pending when the write is sent (D1 is carried out after the comparison).
      expect(
        (await deletionOps()).map((x) => x.type).filter((t) => t !== "deletion.executed"),
      ).toEqual(["deletion.confirmed", "deletion.confirmed"]);
      expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
        { ver: 30, results: { f2: ["candidate"] } },
      ]);
    },
  );

  it.runIf(isState)(
    "a write that saw the version between a deletion's confirmation and its cancellation meets the cancellation's change (fixed sample)",
    async () => {
      // D1 deletes S20 (f2 back to 1 over 11-01..11-05), then is cancelled (2 again there). A write
      // seen at D1's confirmation sets f2 over 11-02..11-04: the cancellation is L over
      // 11-01..11-05, and the write is a candidate.
      const sent = await checkSample(twoWrites(), [], [17], 0, [
        { ver: 2, fields: ["f2"], value: "7", from: "2026-11-02", to: "2026-11-04" },
      ]);
      const ops = await deletionOps();
      expect(ops.map((x) => x.type)).toEqual(["deletion.confirmed", "deletion.cancelled"]);
      expect(sent.map((x) => ({ ver: x.ver, between: x.between, results: x.results }))).toEqual([
        { ver: ops[0]?.op, between: true, results: { f2: ["candidate"] } },
      ]);
    },
  );

  it.runIf(isState)(
    "a write that missed a deletion leaving the entity with no value and a later deletion of a field item there (fixed sample)",
    async () => {
      // #20 f2 from 10-01; #40 f3 over 11-01..11-03; #60 f3 over 11-01..11-05, its interval's own
      // source; #70 f2 from 11-07. D1 deletes #20's source: the entity has no value before 11-07.
      // D2 deletes #40's, D3 #60's interval source; D1 is cancelled. A write seen at #20 sets f2
      // and f3 from 11-11. D1's record of f3 rests on no f3 item (09-event-format §5.9 "Which to
      // list": where the entity has no value, the gaps of existence give it), so D2 and D3 do not
      // list it, and it is no change over the whole unit: f3 applied.
      const sent = await checkSample(
        STALE_GAP_OPS as unknown as Op[],
        [] as never,
        [0, 28654670, 24],
        195681474,
        [
          {
            ver: 375913080,
            fields: ["f2", "f3"],
            value: "1",
            from: "2026-11-11",
            to: null,
            acknowledge: true,
          },
        ],
      );
      expect(sent.map((x) => x.results["f3"])).toEqual([["applied"]]);
    },
  );

  it.runIf(isState)(
    "a corroboration a deletion made give the value, a write that missed the deletion: the version seen current until it, applied (fixed sample)",
    async () => {
      // #10 1 from 10-01 (S1); #20 1 from 11-01 with its evidence pointed at, a corroboration.
      // Deleting S1 leaves #20 giving 1 from 11-01: the replay judged #20 again. #10's version was
      // current until that deletion, so #20 counts only where its record has #20 give the value (R1
      // of the decision record version-current-until-deletion): 1 there before and after. A write
      // seen at #10 setting x over 11-01..11-03 is applied, in the store and the reference evaluator.
      const sent = await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S1"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S2"], explicit: true } },
            acknowledge: ["overwrite"],
          },
        ] as unknown as Op[],
        [] as never,
        [0],
        0,
        [{ ver: 0, fields: ["f2"], value: "x", from: "2026-11-01", to: "2026-11-03" }],
      );
      expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
        { ver: 10, results: { f2: ["applied"] } },
      ]);
    },
  );

  it.runIf(isState)(
    "a write a deletion made give the value, then a later write giving the start the stale write's value: judged against it, a candidate (fixed sample)",
    async () => {
      // #10 1 from 10-01 (S1); #20 1 from 11-01 to the next change, its evidence pointed at: a
      // corroboration; #30 w from 11-01 to the next change. Deleting S1 leaves #20 giving 1 from
      // 11-01 (judged again). A write seen at #10 sets w from 11-01 to the next change: judged on
      // the state the deletion leaves, the deletion and #30 after the version it saw: a
      // candidate, as the reference evaluator has it.
      const write = (op: number, value: string, sources: string[], explicit: boolean) => ({
        kind: "write",
        op,
        event: op + 1,
        seen: op - 10,
        valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "next_change" } },
        fields: { f2: { value, sources, ...(explicit ? { explicit: true } : {}) } },
        acknowledge: ["overwrite"],
      });
      const sent = await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S1"] } },
            acknowledge: ["overwrite"],
          },
          write(20, "1", ["S2"], true),
          write(30, "w", ["S3"], false),
        ] as unknown as Op[],
        [] as never,
        [0],
        0,
        [{ ver: 0, fields: ["f2"], value: "w", from: "2026-11-01", to: "next_change" }],
      );
      expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
        { ver: 10, results: { f2: ["candidate"] } },
      ]);
    },
  );

  it.runIf(isState)(
    "a corroboration a sources_changed deletion made give the value, a stale write on the row: judged, a candidate (fixed sample)",
    async () => {
      // #10 0 from 09-01 (S10); #20 1 from 10-01 to the next change (S20); #30 1 from 10-01 to the
      // next change (S30), its evidence pointed at: a corroboration; #40 5 from 12-01 to the next
      // change (S40). Deleting S20 swaps the giver only (`sources_changed`), and the replay judges #30
      // again, now giving 1 from 10-01. A write with #20's version sets x from 10-01 to the next
      // change: judged on the state the deletion leaves, where #30 gives 1 from 10-01 and #40 changed
      // it from 12-01 after #20's version: a candidate, as the reference evaluator has it.
      const write = (
        op: number,
        value: string,
        from: string,
        to: "next_change" | "open",
        explicit = false,
      ) => ({
        kind: "write",
        op,
        event: op + 1,
        seen: op - 10,
        valid: { from: { mode: "given", value: from }, to: { mode: to } },
        fields: { f2: { value, sources: [`S${op}`], ...(explicit ? { explicit: true } : {}) } },
        acknowledge: ["overwrite"],
      });
      const sent = await checkSample(
        [
          write(10, "0", "2026-09-01", "open"),
          write(20, "1", "2026-10-01", "next_change"),
          write(30, "1", "2026-10-01", "next_change", true),
          write(40, "5", "2026-12-01", "next_change"),
        ] as unknown as Op[],
        [] as never,
        [1],
        0,
        [{ ver: 1, fields: ["f2"], value: "x", from: "2026-10-01", to: "next_change" }],
      );
      expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
        { ver: 20, results: { f2: ["candidate"] } },
      ]);
    },
  );

  it.runIf(isState)(
    "a deletion of the entity cancelled, a stale write of a field empty on both sides of it: a candidate, existence having changed there (fixed sample)",
    async () => {
      // #10 f2 1 from 10-01; #20 f3 1 from 11-01; #30 undoes #20. Deleting #10's source takes the
      // entity away (only its existence recorded); the cancellation brings it back, recording f3
      // with no value over 10-01..11-01. A write of f3 over 10-01..11-01 with #10's version: f3's
      // value is the same on both sides (no value because the entity is not there and an empty
      // field are the same value of the field), but existence changed there, which counts against
      // every unit over that stretch, as a revoke's does (09-references «Conflict criteria», "The
      // interval of L"; "Revoke and concurrent changes"): a candidate, as the reference has it.
      const sent = await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
            fields: { f2: { value: "1", sources: ["S6"] } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            valid: { from: { mode: "given", value: "2026-11-01" }, to: { mode: "open" } },
            fields: { f3: { value: "1", sources: ["S4"], explicit: false } },
            acknowledge: ["overwrite"],
          },
          {
            kind: "undo",
            op: 30,
            event: 31,
            target: 20,
            includeLater: false,
            seen: 20,
            acknowledge: ["overwrite"],
          },
        ] as unknown as Op[],
        [] as never,
        [1602619664],
        0,
        [{ ver: 0, fields: ["f3"], value: "1", from: "2026-10-01", to: "2026-11-01" }],
      );
      expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
        { ver: 10, results: { f3: ["candidate"] } },
      ]);
    },
  );

  it.runIf(!isState)(
    "a stale revoke a deletion's replay puts in effect: a stale write of the row's value changes nothing, as the reference evaluator has it (fixed sample)",
    async () => {
      // Seed 505 of the property: #10, #20 and #30 write f2; a revoke with an earlier version is a
      // candidate; deleting #20's source judges it again with nothing it conflicts with, in effect.
      // With the revoke set aside the row is there: a revoked row, not one the deletion took away
      // (03-deletion «Cancelling a deletion and the grace period»). A write with #10's version is
      // judged as on any revoked row.
      const before = seen.staleGonePending;
      const replayedBefore = asGivenSeen.replayed;
      const sent = await checkSample(
        [
          {
            kind: "write",
            op: 10,
            event: 11,
            seen: 0,
            fields: { f2: { value: "1", sources: ["S1"] } },
          },
          {
            kind: "write",
            op: 20,
            event: 21,
            seen: 10,
            fields: { f2: { value: "3", sources: ["S1"], explicit: false } },
          },
          {
            kind: "write",
            op: 30,
            event: 31,
            seen: 20,
            fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
            acknowledge: ["overwrite"],
          },
        ] as unknown as Op[],
        [{ after: 191816014, pick: 0, kind: "revoke", flag: 5, focus: false }] as never,
        [10],
        0,
        [{ ver: 0, fields: ["f2"], value: "1", from: "2026-09-01", to: "2026-10-01" }],
      );
      expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
        { ver: 10, results: { f2: ["noop"] } },
      ]);
      expect(seen.staleGonePending).toBe(before);
      // The row pending deletions touch was held to their replay, whatever the random samples reach.
      expect(asGivenSeen.replayed).toBeGreaterThan(replayedBefore);
    },
  );

  it.runIf(isState)(
    "a stale revoke that missed a deletion whose existence record another pending deletion lists: a candidate, as the reference evaluator has it (fixed sample)",
    async () => {
      // #10 1 from 10-01 (S1); #20 revoked from 12-01; #30 3 from 12-10 (S4), cutting #20's gap
      // short; #40 2 over 11-01..11-20 (S3). Deleting S3 gives the entity's gaps in its results,
      // the one #30 cuts short among them; deleting S4 then lists that record of existence. A revoke
      // over 10-10..10-20 with #40's version missed both: the existence unit counts as changed whole
      // (09-references-conflict-sync «Conflict criteria», the interval of L), a candidate in the
      // kernel and in the reference evaluator alike.
      const write = (
        op: number,
        seen: number,
        value: string,
        from: string,
        to: string | null,
        src: string,
      ) => ({
        kind: "write",
        op,
        event: op + 1,
        seen,
        valid: {
          from: { mode: "given", value: from },
          to: to === null ? { mode: "open" } : { mode: "given", value: to },
        },
        fields: { f2: { value, sources: [src] } },
        acknowledge: ["overwrite"],
      });
      // With the kernel's lists of the event's blocks given to the reference evaluator, and without:
      // its own reading of the record of existence (the revokes and what cuts the gaps short) must
      // find the same.
      for (const approximate of [false, true]) {
        setApproximateOnly(approximate);
        try {
          const sent = await checkSample(
            [
              write(10, 0, "1", "2026-10-01", null, "S1"),
              {
                kind: "revoke",
                op: 20,
                event: 21,
                seen: 10,
                valid: { from: { mode: "given", value: "2026-12-01" }, to: { mode: "open" } },
              },
              write(30, 20, "3", "2026-12-10", null, "S4"),
              write(40, 30, "2", "2026-11-01", "2026-11-20", "S3"),
            ] as unknown as Op[],
            [] as never,
            // The sources cited, by operation: #40's first, then #30's.
            [3, 2],
            0,
            [
              {
                revoke: "interval",
                ver: 3,
                fields: [],
                value: "",
                from: "2026-10-10",
                to: "2026-10-20",
              },
            ],
          );
          expect(sent.map((x) => ({ ver: x.ver, results: x.results }))).toEqual([
            { ver: 40, results: { "*": ["candidate"] } },
          ]);
        } finally {
          setApproximateOnly(false);
        }
      }
    },
  );

  // From the soak's seed -1203981283. #10 inserts the row; #20 revokes it; #30, at #10's version,
  // is a candidate against the revoke, and #40 takes it: the row exists, the revoke reverted. S10
  // deleted: the required f2 has no contribution, so the row does not exist. S30 deleted too: the
  // take is dropped and the revoke in effect again, so the row, still not existing, is revoked and
  // has cells. That deletion cancelled: it has none again, at the cancellation.
  it.runIf(!isState)(
    "a cancellation taking a row that is only revoked out of the version table: its changes are read (fixed sample)",
    async () => {
      const ops = [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          fields: { f2: { value: "1", sources: ["S10"] }, f3: { value: "a", sources: ["S10"] } },
          acknowledge: ["overwrite"],
        },
        { kind: "revoke", op: 20, event: 21, seen: 10 },
        {
          kind: "write",
          op: 30,
          event: 31,
          seen: 10,
          fields: { f3: { value: "2", sources: ["S30"] } },
        },
        {
          kind: "resolve",
          op: 40,
          event: 41,
          decision: "take_candidate",
          candidates: [31],
          take: 31,
          unit: "existence",
        },
      ] as unknown as Op[];
      // S10, then S30, whose deletion the second pick also cancels.
      await checkSample(ops, [], [0, 34954416], 0, []);
      expect((await deletionOps()).map((x) => x.type)).toEqual([
        "deletion.confirmed",
        "deletion.confirmed",
        "deletion.cancelled",
      ]);
    },
  );

  // The deletion property's counterexample (seed 480202): #80 states 11-03 and is taken (#83), the
  // cell recorded there. The first deletion and its cancellation restate the item, and the second
  // lists the cancellation's restatement, not the item's own interval: the day is #80's.
  it.runIf(isState)(
    "the days check: a cell a later restatement gives again, listed, its own block not: the start is given (fixed sample)",
    async () => {
      const ops = [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S10"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "revoke",
          op: 20,
          event: 21,
          seen: 10,
          valid: {
            from: { mode: "given", value: "2026-11-01" },
            to: { mode: "given", value: "2026-11-07" },
          },
          validSources: ["S20"],
        },
        {
          kind: "write",
          op: 30,
          event: 31,
          valid: {
            from: { mode: "given", value: "2026-11-03" },
            to: { mode: "given", value: "2026-11-05" },
          },
          fields: { f2: { value: "5", sources: ["S30"] } },
          acknowledge: ["overwrite"],
        },
        { kind: "undo", op: 40, event: 41, target: 30, seen: 30, acknowledge: ["overwrite"] },
        { kind: "undo", op: 50, event: 51, target: 20, seen: 40, acknowledge: ["overwrite"] },
        {
          kind: "write",
          op: 60,
          event: 61,
          seen: 50,
          valid: {
            from: { mode: "given", value: "2026-11-01" },
            to: { mode: "given", value: "2026-11-03" },
          },
          fields: { f2: { value: "6", sources: ["S60"] } },
          acknowledge: ["overwrite"],
        },
        { kind: "undo", op: 70, event: 71, target: 50 },
        {
          kind: "write",
          op: 80,
          event: 81,
          seen: 40,
          valid: { from: { mode: "given", value: "2026-11-03" }, to: { mode: "next_change" } },
          fields: { f2: { value: "9", sources: ["S3"], explicit: false } },
        },
        {
          kind: "write",
          op: 90,
          event: 91,
          seen: 80,
          valid: { from: { mode: "given", value: "2026-11-03" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S1"], explicit: false } },
        },
        {
          kind: "revoke",
          op: 100,
          event: 101,
          seen: 90,
          valid: {
            from: { mode: "given", value: "2026-11-05" },
            to: { mode: "given", value: "2026-11-07" },
          },
          validSources: ["S1"],
        },
      ] as unknown as Op[];
      const decisions = [
        { after: 1395001297, pick: 2136112738, kind: "take", flag: 0, focus: true },
      ] as never;
      await checkSample(ops, decisions, [347281817, 1450414962], 907895795, []);
    },
  );

  // The same check (seed 480303): the write-back's stretch up to 11-03, #60's stated end. The
  // cancelled deletion's restatement, in effect at the operation read, depends on #30's removed
  // item and is listed; the interval the cell was recorded from is not.
  it.runIf(isState)(
    "the days check: a write-back's cell a cancelled deletion restated, listed: the end is given (fixed sample)",
    async () => {
      const ops = [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          valid: { from: { mode: "given", value: "2026-10-01" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S10"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "revoke",
          op: 20,
          event: 21,
          seen: 10,
          valid: {
            from: { mode: "given", value: "2026-11-01" },
            to: { mode: "given", value: "2026-11-07" },
          },
          validSources: ["S20"],
        },
        {
          kind: "write",
          op: 30,
          event: 31,
          seen: 20,
          valid: {
            from: { mode: "given", value: "2026-11-03" },
            to: { mode: "given", value: "2026-11-05" },
          },
          fields: { f2: { value: "5", sources: ["S30"] } },
          acknowledge: ["overwrite"],
        },
        { kind: "undo", op: 40, event: 41, target: 30, seen: 30, acknowledge: ["overwrite"] },
        { kind: "undo", op: 50, event: 51, target: 20, seen: 40, acknowledge: ["overwrite"] },
        {
          kind: "write",
          op: 60,
          event: 61,
          seen: 50,
          valid: {
            from: { mode: "given", value: "2026-11-01" },
            to: { mode: "given", value: "2026-11-03" },
          },
          fields: { f2: { value: "6", sources: ["S60"] } },
          acknowledge: ["overwrite"],
        },
        { kind: "undo", op: 70, event: 71, target: 50 },
      ] as unknown as Op[];
      const decisions = [
        { after: 532338630, pick: 417930605, kind: "undo", flag: 7, focus: false },
        { after: 883759966, pick: 1075876922, kind: "reject", flag: 7, focus: true },
      ] as never;
      await checkSample(ops, decisions, [2147483635, 2021275246, 1603589733], 847258107, [
        {
          ver: 146853630,
          fields: ["f3"],
          value: "5",
          revoke: "whole",
          from: "2026-11-05",
          to: "2026-11-07",
        },
      ]);
    },
  );

  // The same check (seed 6505 with the stated days apart): #60's days 05-03 and 05-25, its deletion
  // pending. The deletion of #40, carried out, recorded the stretches of f3 with no value next to
  // #60's again at its own place, where the row's existence is a block kept: that block states
  // neither day.
  it.runIf(isState)(
    "the days check: another deletion carried out, the pending one's days not given (fixed sample)",
    async () => {
      const ops = [
        {
          kind: "write",
          op: 10,
          event: 11,
          seen: 0,
          valid: { from: { mode: "given", value: "2026-01-25" }, to: { mode: "open" } },
          fields: { f2: { value: "1", sources: ["S10"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "revoke",
          op: 20,
          event: 21,
          seen: 10,
          valid: {
            from: { mode: "given", value: "2026-03-14" },
            to: { mode: "given", value: "2026-04-07" },
          },
        },
        {
          kind: "write",
          op: 30,
          event: 31,
          seen: 20,
          valid: {
            from: { mode: "given", value: "2026-02-18" },
            to: { mode: "given", value: "2026-05-01" },
          },
          fields: { f2: { value: "5", sources: ["S30"] } },
          acknowledge: ["overwrite"],
        },
        {
          kind: "write",
          op: 40,
          event: 41,
          seen: 20,
          valid: {
            from: { mode: "given", value: "2026-02-19" },
            to: { mode: "given", value: "2026-05-02" },
          },
          fields: { f2: { value: "3", sources: ["S40"] } },
        },
        {
          kind: "resolve",
          op: 50,
          event: 51,
          decision: "take_candidate",
          candidates: [41],
          unit: "f2",
          take: 41,
        },
        {
          kind: "write",
          op: 60,
          event: 61,
          seen: 50,
          valid: {
            from: { mode: "given", value: "2026-05-03" },
            to: { mode: "given", value: "2026-05-25" },
          },
          fields: { f3: { value: "3", sources: ["S6"], explicit: false } },
        },
      ] as unknown as Op[];
      const decisions = [
        { after: 516044069, pick: 565129957, kind: "confirm", flag: 4, focus: true },
        { after: 414981413, pick: 159908273, kind: "keep", flag: 3, focus: false },
      ] as never;
      await checkSample(ops, decisions, [1437346243, 929695594, 445627726], 807647184, [
        {
          ver: 12,
          fields: ["f2", "f3"],
          value: "5",
          from: "2026-01-01",
          to: "2026-06-18",
          acknowledge: true,
        },
      ]);
    },
  );
});

// ---------------------------------------------------------------------------------------------
// Fixed histories through the delete operation's entry (`previewDeletion`, then
// `confirmDeletion`): the scenario's ops sent as write requests, operation numbers ten times
// larger, one source each (`s_<op>`, `S<op>` to the reference); each deletion previewed and
// confirmed as a caller would, refused never (a refusal fails the case). The same three ways and
// rule 1 after each; before the first deletion the store and the reference must agree already, so
// that a difference after it is the deletion's, not this test's mapping of ops to requests.

/** The ops as sent (write-items.prop.test.ts): numbers ten times larger, a source each, `seen` given. */
function asSent(o: Op, i: number): Op {
  const x = asWritten(o, i);
  const op = x.op * 10;
  const event = op + 2;
  const seen = "seen" in x && x.seen !== undefined ? x.seen * 10 : undefined;
  if (x.kind === "write" || x.kind === "revoke") {
    const sent =
      i === 0 ? ({ ...x, op, event } as Op) : ({ ...x, op, event, seen: seen ?? op - 1 } as Op);
    return (o as { keepSources?: true }).keepSources ? sent : bySourceOfOp(sent);
  }
  if (x.kind === "undo")
    return {
      ...x,
      op,
      event,
      target: x.target * 10,
      ...(seen !== undefined ? { seen } : {}),
    } as Op;
  return { ...x, op, event } as Op;
}

/** The write request of an op as sent (write-items.prop.test.ts). */
/** Source names a fixed history's requests recorded, by name: the source ID and the request's op. */
const recorded = new Map<string, { id: string; op: number }>();

function requestOf(o: Op, first: boolean, isState: boolean): Record<string, unknown> {
  const table = isState ? "entities" : "rows";
  const target = first ? {} : isState ? { entity: ENTITY } : { row: ROW };
  const ver = "seen" in o && o.seen !== undefined && !first ? { ver: `v${o.seen}.0` } : {};
  const ack =
    "acknowledge" in o && o.acknowledge !== undefined ? { acknowledge: ["overwrite"] } : {};
  const valid: Record<string, string> = {};
  let correct = false;
  if ((o.kind === "write" || o.kind === "revoke") && o.valid !== undefined) {
    if (o.valid === "corrected_span") correct = true;
    else {
      if (o.valid.from.mode === "given") valid["valid_from"] = o.valid.from.value;
      if (o.valid.to.mode === "given") valid["valid_to"] = o.valid.to.value;
      else valid["valid_to"] = o.valid.to.mode;
    }
  }
  if (o.kind === "undo")
    return {
      sv: 1,
      ops: [
        {
          table,
          ...target,
          ...ver,
          ...ack,
          revert: { undo: o.target, include_later: o.includeLater === true },
        },
      ],
    };
  if (o.kind === "revoke")
    return { sv: 1, ops: [{ intent: "revoke", table, ...target, ...ver, ...valid }] };
  if (o.kind !== "write") throw new Error(`not sent: ${o.kind}`);
  const set = Object.fromEntries(
    Object.entries(o.fields)
      .filter(([f, x]) => x !== undefined && !o.noop?.includes(f as never))
      .map(([f, x]) => [NAME[f] as string, x?.value ?? null]),
  );
  if ((o as { keepSources?: true }).keepSources) {
    // Its own sources: one evidence segment each, a source an earlier request recorded cited by
    // `source_ref`; each field and the interval (`valid`) pointed at theirs (04-contract «Pointing by field»).
    const names = [
      ...new Set([
        ...Object.values(o.fields).flatMap((x) => [...(x?.sources ?? [])]),
        ...(o.validSources ?? []),
      ]),
    ];
    const at = (xs: readonly string[]) => xs.map((n) => names.indexOf(n));
    return {
      sv: 1,
      evidence: names.map((n) =>
        recorded.has(n)
          ? { kind: "source_ref", id: recorded.get(n)?.id }
          : { kind: "agent_note", text: `evidence ${n}` },
      ),
      ops: [
        {
          intent: first ? "insert" : correct ? "correct" : "update",
          table,
          ...target,
          ...ver,
          ...ack,
          ...valid,
          set,
          evidence_by_field: {
            ...Object.fromEntries(
              Object.entries(o.fields).map(([f, x]) => [NAME[f] as string, at(x?.sources ?? [])]),
            ),
            ...(o.validSources !== undefined ? { valid: at(o.validSources) } : {}),
          },
        },
      ],
    };
  }
  const explicit = Object.entries(o.fields)
    .filter(([, x]) => x?.explicit === true)
    .map(([f]) => NAME[f] as string);
  return {
    sv: 1,
    ...(explicit.length > 0 ? { evidence: [{ kind: "agent_note", text: `op ${o.op}` }] } : {}),
    ops: [
      {
        intent: first ? "insert" : correct ? "correct" : "update",
        table,
        ...target,
        ...ver,
        ...ack,
        ...valid,
        set,
        ...(explicit.length > 0
          ? { evidence_by_field: Object.fromEntries(explicit.map((n) => [n, [0]])) }
          : {}),
      },
    ],
  };
}

const OTHER_ROW = `r_${"4".repeat(26)}`;
const sourceIdOf = (op: number) => `s_${String(op).padStart(16, "0")}`;

interface Fixed {
  readonly schema: TableSchema;
  readonly ops: readonly Op[];
  /** The deletions in turn, each by the scenario ops whose sources it deletes. */
  /** Each by op (its own source, `S<op>`) or by a source's name (an op that keeps its sources). */
  readonly deletions: readonly (readonly (number | string)[])[];
  /** Run after the deletions, while the anchor store they were confirmed with is still there. */
  readonly after?: (
    store: PgliteTenantStore,
    anchor: ReturnType<typeof openFileAnchorStore>,
    done: readonly { id: string; seq: number }[],
    /** Cancels a deletion of `done`, the state compared after it as after a deletion. */
    cancel: (d: { id: string; seq: number }) => Promise<void>,
  ) => Promise<void>;
}

/** A fixed history sent, then deleted from step by step; returns what the checks need after. */
async function runFixed(f: Fixed) {
  const isState = f.schema.kind === "state";
  // A request records one source per new evidence segment before its base event: an op keeping its
  // own sources has its event after all of them (a `source_ref` records none).
  const seenNames = new Set<string>();
  const sent = f.ops.map(asSent).map((o) => {
    if (!(o as { keepSources?: true }).keepSources || (o.kind !== "write" && o.kind !== "revoke"))
      return o;
    const names = [
      ...new Set([
        ...(o.kind === "write"
          ? Object.values(o.fields).flatMap((x) => [...(x?.sources ?? [])])
          : []),
        ...(o.validSources ?? []),
      ]),
    ];
    const fresh = names.filter((n) => !seenNames.has(n));
    for (const n of names) seenNames.add(n);
    return { ...o, event: o.op + 1 + fresh.length } as Op;
  });
  const ops = seenAsVersions(sent, (x) => judged(f.schema, x, []).steps);
  if (ops === undefined) throw new Error("a fixed history's versions are not the scenario's");
  const { steps } = judged(f.schema, ops, []);
  // A fixed history is not refused anywhere: every op judged.
  expect(steps.map((x) => x.op.op)).toEqual(ops.map((o) => o.op));
  await main.reset();
  const store = main.store;
  await createTenant(
    store,
    createOpsContext({
      tenant: TENANT,
      actor: USER,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_key_window: 86_400_000,
      idempotency_window: 600_000,
      now: "2026-11-04T00:00:00.000Z",
      confirmation: null,
    }),
  );
  await run(store, createSlotEvents({ compiled: COMPILED as never, changes: CHANGES as never }));
  let items = 0;
  let fillers = 9_000_000;
  recorded.clear();
  for (const [k, step] of steps.entries()) {
    const o = step.op;
    const tail = (await store.read(readTail))?.seq ?? 0;
    if (tail < o.op - 1)
      await run(store, [
        filler,
        ...Array.from(
          { length: o.op - 2 - tail },
          (): NewEvent => ({
            type: "source.recorded",
            slot: SLOT,
            blocks: {
              target: {
                source_id: `s_${String(++fillers).padStart(16, "0")}`,
                kind: "agent_note",
                level: "agent_inferred",
              },
              text: { text: "filler" },
            },
          }),
        ),
      ]);
    const now = "now" in step.input ? (step.input.now as string) : "2026-11-05";
    if (o.kind === "resolve") {
      // The op's decision (a take of its candidate unless it names another) on the open conflict
      // item, at the item's current version.
      const [item] = await store.read(async (tx) =>
        (
          await tx.query<{ id: string; v: unknown }>(
            "SELECT id, version_op AS v FROM pending_items WHERE state = 'open' AND type = 'conflict' ORDER BY id",
          )
        ).rows.map((x) => ({ id: x.id, ver: `iv_${x.id.slice(3)}.${Number(x.v)}.0` })),
      );
      if (item === undefined) throw new Error(`no open conflict item to take at #${o.op}`);
      // Which candidate a take names, when the item has several (04-contract `candidate`).
      const { candidates, take: taken } = o as { candidates?: readonly number[]; take?: number };
      const index =
        candidates !== undefined && candidates.length > 1 && taken !== undefined
          ? candidates.indexOf(taken)
          : undefined;
      await resolveOp(store, opsCtx(`step-${k}`, `${now}T04:00:00.000Z`), {
        id: item.id,
        item_ver: item.ver,
        decision: (o as { decision?: "take_previous" }).decision ?? "take_candidate",
        ...(index !== undefined && index >= 0 ? { candidate: index } : {}),
        idempotency_key: `step-${k}`,
      });
      continue;
    }
    if (o.kind === "confirm") {
      // A confirmation of the open awaiting item, at its current version.
      const [item] = await store.read(async (tx) =>
        (
          await tx.query<{ id: string; v: unknown }>(
            "SELECT id, version_op AS v FROM pending_items WHERE state = 'open' AND type = 'awaiting_confirmation' ORDER BY id",
          )
        ).rows.map((x) => ({ id: x.id, ver: `iv_${x.id.slice(3)}.${Number(x.v)}.0` })),
      );
      if (item === undefined) throw new Error(`no open awaiting item to confirm at #${o.op}`);
      await resolveOp(store, opsCtx(`step-${k}`, `${now}T04:00:00.000Z`), {
        id: item.id,
        item_ver: item.ver,
        decision: "confirm",
        idempotency_key: `step-${k}`,
      });
      continue;
    }
    // The request's new sources, in its evidence's order (a `source_ref` records none).
    const fresh = (o as { keepSources?: true }).keepSources
      ? [
          ...new Set([
            ...Object.values(
              (o as { fields?: Record<string, { sources?: string[] }> }).fields ?? {},
            ).flatMap((x) => x?.sources ?? []),
            ...((o as { validSources?: string[] }).validSources ?? []),
          ]),
        ].filter((n) => !recorded.has(n))
      : [];
    let nth = 0;
    const params = { ...requestOf(o, k === 0, isState), idempotency_key: `step-${k}` };
    await store.write((tx) =>
      writeInTx(tx, {
        actor: USER as never,
        task: `step-${k}`,
        now: `${now}T04:00:00.000Z`,
        windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
        visibility: { kind: "all" },
        params,
        reads: readBufferOf(store),
        newId: (kind) =>
          kind === "row"
            ? ROW
            : kind === "entity"
              ? ENTITY
              : kind === "item"
                ? `pi_${String(++items).padStart(16, "0")}`
                : fresh.length > 0
                  ? (() => {
                      const name = fresh[nth] as string;
                      const id = `s_${String(o.op * 10 + nth++).padStart(16, "0")}`;
                      recorded.set(name, { id, op: o.op });
                      return id;
                    })()
                  : sourceIdOf(o.op),
      }),
    );
  }
  const kept = steps.map((x) => x.op);
  const records = steps.map((x) => x.judgement.record);
  const model = new BlockModel({ ...shape(f.schema), referable: false }, records);
  const entries: LogEntry[] = [...kept];
  const done: { id: string; seq: number }[] = [];
  const unknownPaths = new Set<string>();
  const check = compareOn(f.schema, unknownPaths);
  // Before any deletion: the mapping of ops to requests gives the reference's state.
  await check(store, entries, model, []);
  const dir = mkdtempSync(join(tmpdir(), "saveslot-delete-log-anchor-"));
  const anchor = openFileAnchorStore(join(dir, "anchor.json"));
  try {
    for (const [n, del] of f.deletions.entries()) {
      const names = del.map((o) => (typeof o === "number" ? `S${o * 10}` : o));
      const sourceIds = del.map((o) =>
        typeof o === "number" ? sourceIdOf(o * 10) : (recorded.get(o)?.id as string),
      );
      const heads = del.map((o) =>
        typeof o === "number" ? o * 10 : (recorded.get(o)?.op as number),
      );
      const { binding } = await previewDeletion(store, { sources: sourceIds });
      const receipt = await confirmDeletion(store, anchor, deleteCtx(), {
        binding,
        handle: `dc_fixed_${n}`,
      });
      model.confirm(receipt.deletion.id, deletedContributions(kept, new Set(names), isState));
      entries.push({
        kind: "deletion",
        op: receipt.seq as never,
        id: receipt.deletion.id,
        sources: names,
      });
      done.push({ id: receipt.deletion.id, seq: receipt.seq as number });
      await check(store, entries, model, done);
      // The deleted operations' identity blocks (09 §5.1 `task`, `request_key`, `idempotency`) are
      // on the list (§5.9): each one the head has.
      const ids = await store.read(async (tx) => {
        const has = (
          await tx.query<{ seq: unknown; path: string }>(
            `SELECT seq, path FROM log_content WHERE seq = ANY($1) AND body IS NOT NULL
               AND path IN ('task', 'request_key', 'idempotency')`,
            [heads] as never,
          )
        ).rows.map((x) => `${Number(x.seq)} ${x.path}`);
        const listed = JSON.parse(
          (
            await tx.query<{ body: string }>(
              "SELECT body FROM log_content WHERE seq = $1 AND path = 'positions'",
              [receipt.seq],
            )
          ).rows[0]?.body ?? "[]",
        ) as { seq: number; path: string }[];
        return { has: has.sort(), listed: listed.map((x) => `${x.seq} ${x.path}`) };
      });
      expect(ids.has.length).toBeGreaterThan(0);
      expect(ids.has.filter((x) => !ids.listed.includes(x))).toEqual([]);
      // The deleted sources' own blocks (its text or request: everything but the source's
      // `target`) are on the list too (09 §3.5).
      const own = await store.read(async (tx) =>
        (
          await tx.query<{ seq: unknown; path: string }>(
            `SELECT c.seq, c.path FROM log_content c JOIN sources s ON s.seq = c.seq
             WHERE s.source_id = ANY($1) AND c.path <> 'target' AND c.body IS NOT NULL`,
            [sourceIds] as never,
          )
        ).rows.map((x) => `${Number(x.seq)} ${x.path}`),
      );
      expect(own.length).toBeGreaterThan(0);
      expect(own.filter((x) => !ids.listed.includes(x))).toEqual([]);
    }
    const cancelled: { id: string; seq: number }[] = [];
    await f.after?.(store, anchor, [...done], async (d) => {
      const receipt = await cancelDeletion(store, anchor, deleteCtx(), {
        id: d.id,
        request: { content: JSON.stringify({ id: d.id, decision: "cancel" }) },
      });
      const seq = Number(String(receipt.item_ver).split(".")[1]);
      model.cancel(d.id);
      entries.push({ kind: "cancel", op: seq as never, id: d.id } as LogEntry);
      cancelled.push(d, { id: d.id, seq });
      const left = done.filter((x) => !cancelled.includes(x));
      await check(store, entries, model, left, [...done, ...cancelled]);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  expect([...unknownPaths]).toEqual([]);
  return { store, entries, model, done, kept, isState };
}

let minuteD = 0;
const deleteCtx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "delete",
    visibility: { kind: "all" },
    idempotency_key_window: 86_400_000,
    idempotency_window: 600_000,
    now: `2026-11-10T07:${String(++minuteD % 60).padStart(2, "0")}:00.000Z`,
    confirmation: null,
  });

const w = (op: number, seen: number, f2: string, extra: Partial<Op> = {}): Op =>
  ({
    kind: "write",
    op,
    event: op + 1,
    seen,
    fields: { f2: { value: f2, sources: [`S${op}`] } },
    acknowledge: ["overwrite"],
    ...extra,
  }) as Op;
const span = (from: string, to?: string) => ({
  valid: {
    from: { mode: "given", value: from },
    to:
      to === undefined
        ? { mode: "open" }
        : to === "next_change"
          ? { mode: "next_change" }
          : { mode: "given", value: to },
  },
});

const sv = (
  op: number,
  seen: number,
  f2: string,
  from: string,
  to?: string,
  extra: Partial<Op> = {},
) => w(op, seen, f2, { ...span(from, to), ...extra } as Partial<Op>);
const take = (op: number, candidate: number): Op =>
  ({
    kind: "resolve",
    op,
    event: op + 1,
    decision: "take_candidate",
    candidates: [candidate * 10 + 2],
    take: candidate * 10 + 2,
    unit: "f2",
  }) as unknown as Op;
/** The kinds of the deletion's events: what a fixed history is built to reach. */
const eventsOf$ = (store: PgliteTenantStore, seq: number) =>
  store.read(async (tx) =>
    (
      await tx.query<{ type: string }>("SELECT type FROM log_events WHERE op = $1 ORDER BY seq", [
        seq,
      ])
    ).rows.map((x) => x.type),
  );

describe("fixed histories through the delete operation's entry", () => {
  it("one deletion: a correction's words (event table)", async () => {
    await runFixed({ schema: EVENT, ops: [w(1, 0, "45"), w(2, 1, "35")], deletions: [[2]] });
  });

  for (const order of [
    [[2], [3]],
    [[3], [2]],
  ])
    it(`two deletions pending on one row, ${JSON.stringify(order)} (state table)`, async () => {
      await runFixed({
        schema: STATE,
        ops: [
          sv(1, 0, "1", "2026-10-01"),
          sv(2, 1, "2", "2026-11-01", "2026-11-05"),
          sv(3, 2, "3", "2026-11-03", "2026-11-09"),
        ],
        deletions: order,
      });
    });

  it("three deletions pending, a later list holding an earlier one's restatement (state table)", async () => {
    // #4's default end stops at #2's change point. Deleting #2 restates #4 on to #3's, its deps #3;
    // deleting #3 then lists that restatement (rule 1: a dep deleted), not only blocks as written.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        sv(2, 1, "2", "2026-11-05"),
        sv(3, 2, "3", "2026-11-09"),
        sv(4, 3, "4", "2026-11-01", "next_change"),
      ],
      deletions: [[2], [3], [1]],
    });
    const lists = r.done.map((d) => [...(r.model.deletions.get(d.id)?.positions ?? [])]);
    expect(lists.some((xs) => xs.some((b) => b.kind === "confirm"))).toBe(true);
  });

  it("two adjacent stretches of one value from different contributions becoming one is not resegmented (state table)", async () => {
    // 1 from 10-01 (#1); 2 from 11-01 (#2); 1 from 11-01 again (#3, seen at #2). Deleting #2 makes
    // #3 a no-op in the replay: the value is 1 from 10-01 before and after, in two stretches given by
    // #1 and #3 before, one given by #1 after. The segmentation of the outcome is by value (09 §5.9
    // `outcome`): adjacent stretches of one value are one, so only the giver changed:
    // `sources_changed`.
    const r = await runFixed({
      schema: STATE,
      ops: [sv(1, 0, "1", "2026-10-01"), sv(2, 1, "2", "2026-11-01"), sv(3, 2, "1", "2026-11-01")],
      deletions: [[2]],
    });
    const outcome = await r.store.read(async (tx) =>
      (
        await tx.query<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path = 'results/0/target'",
          [r.done[0]?.seq as number],
        )
      ).rows.map((x) => (JSON.parse(x.body) as { outcome: string }).outcome),
    );
    expect(outcome).toEqual(["sources_changed"]);
  });

  it("a field left with no value either way is not resegmented: an empty item gone where the field had no value (state table)", async () => {
    // From seed 424242 of the property: B from 10-01 (#1); C from 11-03 (#2); a write over
    // 11-01..11-03 seen at #1, a candidate (#3). Deleting #1 leaves the entity on 11-01..11-03
    // alone, B 9 (the candidate), C with an item of no value there (it rests on #2). Deleting #2
    // then takes that item away: C has no value on 11-01..11-03 before and after, the values and
    // their stretches (no-value ones included) are the same, so the outcome is `sources_changed`
    // (09 §5.9 `outcome`), and the version table, which shows the same, moves no cell.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        {
          ...sv(2, 1, "1", "2026-11-03"),
          fields: { f3: { value: "1", sources: ["S20"] } },
        } as Op,
        sv(3, 1, "9", "2026-11-01", "2026-11-03", { acknowledge: undefined } as Partial<Op>),
      ],
      deletions: [[1], [2]],
    });
    const second = r.done[1]?.seq as number;
    const seen = await r.store.read(async (tx) => ({
      outcome: (
        await tx.query<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path = 'results/0/target'",
          [second],
        )
      ).rows.map((x) => (JSON.parse(x.body) as { outcome: string }).outcome),
      moved: (
        await tx.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM t_t2_v1__ver
           WHERE row_id = $1 AND (rec_from = $2 OR rec_to = $2) AND intent <> 'schema_switch'`,
          [ENTITY, second],
        )
      ).rows[0]?.n,
    }));
    expect(seen).toEqual({ outcome: ["sources_changed"], moved: 0 });
  });

  it("rule 2's carried branch: a take resting on the item it carries, restated as dropped (event table)", async () => {
    // #4 (seen #2) writes 1, a candidate against #3; #5 takes it, carrying it. Deleting #2 makes
    // #4's seen version #1's 1: #4 a no-op, restated as dropped, the take's block resting on it.
    const r = await runFixed({
      schema: EVENT,
      ops: [
        w(1, 0, "1"),
        w(2, 1, "5"),
        w(3, 2, "9"),
        w(4, 2, "1", { acknowledge: undefined } as Partial<Op>),
        take(5, 4),
      ],
      deletions: [[2]],
    });
    const restated = await r.store.read(async (tx) =>
      (
        await tx.query<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'restated/%'",
          [r.done[0]?.seq as number],
        )
      ).rows.map((x) => JSON.parse(x.body) as { event: number; status: string }),
    );
    expect(restated).toEqual(
      expect.arrayContaining([expect.objectContaining({ event: 42, status: "dropped" })]),
    );
  });

  /** #4 (seen #1, evidence pointed at) a candidate against #2 and #3; #5 takes it. */
  const takenOverTwo = (): Op[] => [
    sv(1, 0, "1", "2026-10-01"),
    sv(2, 1, "2", "2026-11-01", "2026-11-03"),
    sv(3, 2, "2", "2026-11-07", "2026-11-09"),
    sv(4, 1, "1", "2026-11-01", "2026-11-09", {
      acknowledge: undefined,
      fields: { f2: { value: "1", sources: ["S4"], explicit: true } },
    } as Partial<Op>),
    take(5, 4),
  ];

  /** Deletion `n`'s list as written, as (giver, item). */
  const listOf = (r: Awaited<ReturnType<typeof runFixed>>, n: number) => {
    const ids = new Map(r.done.map((d) => [d.seq, d.id]));
    return r.store.read(async (tx) => (await listedOf(tx, r.done[n]?.seq as number, ids)).listed);
  };

  it("a block listed for a dep the deletion alone restates (state table)", async () => {
    // Deleting #2's words restates the take (#5) on #4's candidate, which rests on #2: the take's
    // blocks as written are on the list because this deletion alone restates their dep, not
    // because it deletes one (rule 1's second half). Shrunk from the property's sample that caught
    // a list leaving that half out.
    const r = await runFixed({ schema: STATE, ops: takenOverTwo(), deletions: [[2]] });
    expect(await listOf(r, 0)).toEqual(
      expect.arrayContaining(["written 52/f2/0", "written 52/f2/1"]),
    );
  });

  it("the second of two pending deletions lists from its replay alone (state table)", async () => {
    // #4's words deleted, then #1's with the first still pending. The second's list is from its
    // replay alone: the take's blocks as written, and the first deletion's restatements of them
    // (their deps restated by it alone), whatever the first deletion's replay did. Shrunk from the
    // property's sample that caught a list worked out with the other pending deletions.
    const r = await runFixed({ schema: STATE, ops: takenOverTwo(), deletions: [[4], [1]] });
    const first = r.done[0]?.id as string;
    expect(await listOf(r, 1)).toEqual(
      expect.arrayContaining([
        "written 52/f2/0",
        "written 52/f2/1",
        `${first} 52/f2/0`,
        `${first} 52/f2/1`,
      ]),
    );
  });

  /** A write keeping its own sources (`S…` names), value and interval apart. */
  const own = (
    op: number,
    seen: number,
    f2: string,
    sources: string[],
    validSources: string[],
    from: string,
    to?: string,
  ): Op =>
    ({
      kind: "write",
      op,
      event: op + 1,
      seen,
      ...span(from, to),
      fields: { f2: { value: f2, sources } },
      validSources,
      acknowledge: ["overwrite"],
      keepSources: true,
    }) as unknown as Op;

  // f2 1 from 10-01 (#1); a revoke over 10-05..10-25 (#2); 3 in its hole over 10-08..10-15 (#3); a
  // revoke over 10-11..10-22 (#4), undone (#5). The undo writes existence back in two stretches:
  // there under #3, revoked after it, and only #3 says where they meet.
  const undoneOverFill: readonly Op[] = [
    sv(1, 0, "1", "2026-10-01"),
    { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-10-05", "2026-10-25") } as Op,
    sv(3, 2, "3", "2026-10-08", "2026-10-15"),
    { kind: "revoke", op: 4, event: 5, seen: 3, ...span("2026-10-11", "2026-10-22") } as Op,
    { kind: "undo", op: 5, event: 6, target: 4, seen: 4 } as Op,
  ];
  const FILL = "2026-10-15";
  it.each<{ deletions: number[][]; gaps: [string | null, string | null][] }>([
    // Without the write in the hole: revoked from #2's start to its end, in one stretch.
    {
      deletions: [[3]],
      gaps: [
        [null, "2026-10-01"],
        ["2026-10-05", "2026-10-25"],
      ],
    },
    {
      deletions: [[4]],
      gaps: [
        [null, "2026-10-01"],
        ["2026-10-05", "2026-10-08"],
        [FILL, "2026-10-25"],
      ],
    },
    { deletions: [[2]], gaps: [[null, "2026-10-01"]] },
    {
      deletions: [[3], [4]],
      gaps: [
        [null, "2026-10-01"],
        ["2026-10-05", "2026-10-25"],
      ],
    },
    {
      deletions: [[4], [3]],
      gaps: [
        [null, "2026-10-01"],
        ["2026-10-05", "2026-10-25"],
      ],
    },
    {
      deletions: [[3, 4]],
      gaps: [
        [null, "2026-10-01"],
        ["2026-10-05", "2026-10-25"],
      ],
    },
    { deletions: [[2], [3]], gaps: [[null, "2026-10-01"]] },
  ])(
    "an undo of a revoke over a write in an earlier one's hole, deletions of $deletions, then each withdrawn (state table)",
    async (c) => {
      const at = (store: PgliteTenantStore) => store.read((tx) => fromCells(tx, true, ["f2"]));
      const r = await runFixed({
        schema: STATE,
        ops: undoneOverFill,
        deletions: c.deletions,
        after: async (store, _anchor, done, cancel) => {
          expect((await at(store)).gaps.map((g) => [g.from, g.to])).toEqual(c.gaps);
          for (const d of done) await cancel(d);
          expect((await at(store)).gaps.map((g) => [g.from, g.to])).toEqual([
            [null, "2026-10-01"],
            ["2026-10-05", "2026-10-08"],
            [FILL, "2026-10-25"],
          ]);
        },
      });
      if (c.deletions.flat().includes(3))
        expect(
          await listOf(
            r,
            c.deletions.findIndex((d) => d.includes(3)),
          ),
        ).toEqual(expect.arrayContaining([expect.stringMatching(/^written \d+\/existence\/0$/)]));
    },
  );

  it("the source of a revoke's interval deleted: the revoke goes, the value is back (state table)", async () => {
    // 03-deletion «Interval parameters»: a revoke over an interval has its interval as its only content.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-01", "2026-11-05") } as Op,
      ],
      deletions: [[2]],
    });
    expect(await listOf(r, 0)).toEqual(expect.arrayContaining(["written 22/existence/0"]));
    const [cells] = [await r.store.read((tx) => fromCells(tx, true, ["f2"]))];
    expect(cells.gaps).toEqual([{ from: null, to: "2026-10-01" }]);
  });

  it("a correction's default interval resting on what is deleted (state table)", async () => {
    // #3 corrects the value at its time (`corrected_span`), the item #2 gave there; deleting #2's
    // words leaves #1's item there, and #3's interval is worked out again on it.
    await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        sv(2, 1, "2", "2026-11-01"),
        w(3, 2, "3", { valid: "corrected_span", now: "2026-11-05" } as Partial<Op>),
      ],
      deletions: [[2]],
    });
  });

  it("the source of an interval alone deleted, not the value's: the write goes (state table)", async () => {
    // 03-deletion «Interval parameters»: the interval's source deleted, the write has no contribution on the
    // entity at all, though its value's source is still there.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        own(2, 1, "2", ["S2v"], ["S2i"], "2026-11-01", "2026-11-05"),
      ],
      deletions: [["S2i"]],
    });
    const [cells] = [await r.store.read((tx) => fromCells(tx, true, ["f2"]))];
    expect(cells.fields["f2"]?.map((x) => x.value)).toEqual(["1"]);
  });

  it("a field citing two sources, one of them cited by a later write too (state table)", async () => {
    // #2's f2 cites S2a and S2b (one field's sources are needed together); #3 cites S2b again by
    // `source_ref`. Deleting S2b takes #2's f2 and the whole of #3 away.
    await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        own(2, 1, "2", ["S2a", "S2b"], ["S2a"], "2026-11-01", "2026-11-05"),
        own(3, 2, "3", ["S2b"], ["S2b"], "2026-11-05", "2026-11-09"),
      ],
      deletions: [["S2b"]],
    });
  });

  it("a deletion opening an awaiting item (state table)", async () => {
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "5000", "2026-10-01"),
        sv(2, 1, "4000", "2026-11-10", "2026-11-20"),
        sv(3, 1, "3000", "2026-09-01", "2026-12-01", { acknowledge: undefined } as Partial<Op>),
      ],
      deletions: [[2]],
    });
    expect(await eventsOf$(r.store, r.done[0]?.seq as number)).toContain("item.created");
    // The item it opens has the entries an awaiting item has (09 §5.8): its target, the interval
    // it covers, what is in effect now, the proposal and what taking it would change.
    const entries = await r.store.read(async (tx) => {
      const x = await tx.query<{ path: string; body: string }>(
        `SELECT c.path, c.body FROM log_events e JOIN log_content c ON c.seq = e.seq
         WHERE e.type = 'item.created' AND e.op = $1 AND c.body IS NOT NULL ORDER BY c.path`,
        [r.done[0]?.seq as number],
      );
      return x.rows;
    });
    const groups = [...new Set(entries.map((x) => x.path.replace(/\/\d+$/, "")))].sort();
    expect(groups).toEqual(["current", "impact", "proposed", "scope_valid", "target"]);
    const target = JSON.parse(entries.find((x) => x.path === "target")?.body ?? "{}");
    expect(target).toMatchObject({
      type: "awaiting_confirmation",
      origin_event: 32,
      unit: ["f2"],
    });
  });

  it("an entity whose creating write is deleted, kept by a candidate a decision took: that write is its first creation, pending and carried out (state table)", async () => {
    // #1 gives 1 from 11-05, creating the entity; #2 revokes 11-01..11-07; #3 gives 2 there with
    // #1's version: a candidate on existence; #4 takes it. Deleting #1's source leaves the entity
    // over 11-01..11-07, from #3 alone, in effect through #4: #3 becomes its first creation
    // (03-deletion «First-creation mark (recomputed)»), and the entity is written to as one that
    // exists, before and after the deletion is carried out.
    const seen: Record<string, unknown> = {};
    await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-11-05"),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-01", "2026-11-07") } as Op,
        sv(3, 1, "2", "2026-11-01", "2026-11-07", { acknowledge: undefined } as Partial<Op>),
        {
          kind: "resolve",
          op: 4,
          event: 5,
          decision: "take_candidate",
          candidates: [32],
          take: 32,
          unit: "existence",
        } as unknown as Op,
      ],
      deletions: [[1]],
      after: async (store, anchor, done) => {
        const deletion = done[0] as { id: string; seq: number };
        const q = <T>(sql: string, args: unknown[] = []) =>
          store.read(async (tx) => (await tx.query(sql, args as never)).rows as T[]);
        const origin = async () =>
          (
            await q<{ origin_seq: unknown }>(
              "SELECT origin_seq FROM row_origins WHERE row_id = $1",
              [ENTITY],
            )
          ).map((x) => Number(x.origin_seq));
        let n = 0;
        /** A request's first op as answered: its receipt part, or the refusal's code and reason. */
        const send = async (op: Record<string, unknown>, keep: boolean) => {
          const key = `after-${++n}`;
          try {
            const receipt = await store.write(async (tx) => {
              const out = await writeInTx(tx, {
                actor: USER as never,
                task: key,
                now: "2026-11-10T08:00:00.000Z",
                windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
                visibility: { kind: "all" },
                params: {
                  sv: 1,
                  idempotency_key: key,
                  ops: [{ table: "entities", entity: ENTITY, ...op }],
                },
                reads: readBufferOf(store),
                newId: (kind) =>
                  kind === "item"
                    ? `pi_A${String(n).padStart(15, "0")}`
                    : `s_9${String(n).padStart(15, "0")}`,
              });
              if (!keep) throw Object.assign(new Error("rolled back"), { out });
              return out;
            });
            return { seq: Number(receipt.seq), op: asFirst(receipt).ops[0] };
          } catch (e) {
            const x = e as {
              out?: Json;
              code?: string;
              detail?: { reason?: string };
              message?: string;
            };
            if (x.out !== undefined) return { op: x.out.ops?.[0] };
            return { refused: `${x.code} ${x.detail?.reason}`, message: x.message };
          }
        };
        const write = (keep: boolean) =>
          send(
            {
              intent: "update",
              ver: `v${deletion.seq}.0`,
              valid_from: "2026-09-01",
              valid_to: "2026-10-01",
              set: { b: "9" },
            },
            keep,
          );
        const shape = (x: Awaited<ReturnType<typeof send>>) =>
          "refused" in x
            ? x.refused
            : {
                created: x.op?.created_entity === true,
                b: (x.op?.fields?.b ?? []).map((y: { result: string }) => y.result),
              };
        // Pending.
        seen["recreated"] = (
          await q<{ body: string }>(
            "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'recreated/%' ORDER BY path",
            [deletion.seq],
          )
        ).map((x) => JSON.parse(x.body));
        seen["pendingOrigin"] = await origin();
        seen["pendingWrite"] = shape(await write(false));
        seen["pendingUndo30"] = shape(await send({ revert: { undo: 30 } }, false));
        // Carried out.
        await executeDeletion(store, anchor, {
          tenant: TENANT as never,
          id: deletion.id,
          now: NOW_DELETE,
        });
        seen["executedOrigin"] = await origin();
        const undo30 = await send({ revert: { undo: 30 } }, false);
        seen["executedUndo30"] = shape(undo30);
        // As the first creation (04-write-and-read: revoke instead), not as nothing to undo.
        seen["executedUndo30Says"] = "message" in undo30 ? undo30.message : undefined;
        const after = await write(true);
        seen["executedWrite"] = shape(after);
        seen["undoOfIt"] =
          "seq" in after && after.seq !== undefined
            ? // It erases the change points it recorded (05-time high impact ①): acknowledged, with the
              // version it read.
              shape(
                await send(
                  {
                    revert: { undo: after.seq },
                    ver: after.op?.ver,
                    acknowledge: ["overwrite"],
                  },
                  false,
                ),
              )
            : "not written";
      },
    });
    expect(seen).toEqual({
      recreated: [
        { event: 12, created: false },
        { event: 32, created: true },
      ],
      pendingOrigin: [32],
      pendingWrite: { created: false, b: ["applied"] },
      pendingUndo30: "invalid_argument pending_deletion_target",
      executedOrigin: [32],
      executedUndo30: "invalid_argument undo_target",
      executedUndo30Says: "the first creation cannot be undone; revoke it",
      executedWrite: { created: false, b: ["applied"] },
      undoOfIt: { created: false, b: ["applied"] },
    });
  });

  it("a candidate a decision took becomes the first creation, not another candidate of the same value (state table)", async () => {
    // As above, with a second candidate #5 of the same value; #6 takes #5. The take carries #3's
    // item too (03-data-model/01-objects, take_candidate: "the contributions of the other
    // candidates in the item with the same value are also value sources"), but #3 does not take
    // effect: #5, the one taken, becomes the first creation.
    const marks: unknown[] = [];
    await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-11-05"),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-01", "2026-11-07") } as Op,
        sv(3, 1, "2", "2026-11-01", "2026-11-07", { acknowledge: undefined } as Partial<Op>),
        sv(5, 1, "2", "2026-11-01", "2026-11-07", { acknowledge: undefined } as Partial<Op>),
        {
          kind: "resolve",
          op: 6,
          event: 7,
          decision: "take_candidate",
          candidates: [32, 52],
          take: 52,
          unit: "existence",
        } as unknown as Op,
      ],
      deletions: [[1]],
      after: async (store, _anchor, done) => {
        marks.push(
          await store.read(async (tx) => ({
            recreated: (
              await tx.query<{ body: string }>(
                "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'recreated/%' ORDER BY path",
                [done[0]?.seq as number],
              )
            ).rows.map((x) => JSON.parse(x.body)),
            origin: (
              await tx.query<{ origin_seq: unknown }>(
                "SELECT origin_seq FROM row_origins WHERE row_id = $1",
                [ENTITY],
              )
            ).rows.map((x) => Number(x.origin_seq)),
          })),
        );
      },
    });
    expect(marks).toEqual([
      {
        recreated: [
          { event: 12, created: false },
          { event: 52, created: true },
        ],
        origin: [52],
      },
    ]);
  });

  it("a write a confirmation put in effect becomes the first creation (state table)", async () => {
    // #1 creates the entity from 10-01; #2 changes f2 from 11-01; #3 writes from 10-01 with #2's
    // version, erasing the change point at 11-01: high impact, awaiting; #4 confirms it. With the
    // sources of #1 and #2 deleted, #3 is left giving f2, in effect through the confirmation.
    const marks: unknown[] = [];
    await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01"),
        sv(2, 1, "2", "2026-11-01"),
        sv(3, 2, "3", "2026-10-01", undefined, { acknowledge: undefined } as Partial<Op>),
        { kind: "confirm", op: 4, event: 5, target: 32 } as unknown as Op,
      ],
      deletions: [[1, 2]],
      after: async (store, _anchor, done) => {
        marks.push(
          await store.read(async (tx) => ({
            recreated: (
              await tx.query<{ body: string }>(
                "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'recreated/%' ORDER BY path",
                [done[0]?.seq as number],
              )
            ).rows.map((x) => JSON.parse(x.body)),
            origin: (
              await tx.query<{ origin_seq: unknown }>(
                "SELECT origin_seq FROM row_origins WHERE row_id = $1",
                [ENTITY],
              )
            ).rows.map((x) => Number(x.origin_seq)),
          })),
        );
      },
    });
    expect(marks).toEqual([
      {
        recreated: [
          { event: 12, created: false },
          { event: 32, created: true },
        ],
        origin: [32],
      },
    ]);
  });

  it("an undone confirmation brings a revoke back under a taken candidate: the deletion applies, the revoke's gap kept (state table)", async () => {
    // 1 from 11-01 (#1); a revoke over 11-03..11-05 (#2); 5 over 11-01..11-07 with #2's version,
    // acknowledged (#3), filling the revoke's gap; #2 undone with its later writes (#4, awaiting);
    // 3 over 11-01..11-07 with #2's version (#5, a candidate); #4 confirmed (#6); #5 taken (#7); the
    // confirmation undone (#8), its write-back giving existence back over 11-03..11-05 as it was
    // before #6. Deleting #3's source: before #6 the gap is no longer filled, so the replay restates
    // #8's write-back as a revoke (no `restored`), and the revoke's gap is kept, as the reference
    // evaluator gives it. Apply reads the restatement's content, not the write-back's own block.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-11-01"),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-03", "2026-11-05") } as Op,
        sv(3, 2, "5", "2026-11-01", "2026-11-07"),
        {
          kind: "undo",
          op: 4,
          event: 5,
          target: 2,
          includeLater: true,
          acknowledge: ["overwrite"],
        } as unknown as Op,
        sv(5, 2, "3", "2026-11-01", "2026-11-07", { acknowledge: undefined } as Partial<Op>),
        { kind: "confirm", op: 6, event: 7, target: 42 } as unknown as Op,
        {
          kind: "resolve",
          op: 7,
          event: 8,
          decision: "take_candidate",
          candidates: [52],
          take: 52,
          unit: "f2",
        } as unknown as Op,
        { kind: "undo", op: 8, event: 9, target: 6, includeLater: false } as unknown as Op,
      ],
      deletions: [[3]],
    });
    const cells = await r.store.read((tx) => fromCells(tx, true, ["f2"]));
    expect(cells.gaps).toEqual([
      { from: null, to: "2026-11-01" },
      { from: "2026-11-03", to: "2026-11-05" },
    ]);
  });

  it("an earlier deletion turned a write-back into a revoke, a later one leaves it as it is: the later deletion applies, the revoke kept (state table)", async () => {
    // The history of the case above, then f3 = x over 11-06..11-07 with the current version (#9).
    // Deleting #3's source restates #8's write-back as a revoke; deleting #9's source then touches
    // the entity (its f3) and does not restate that write-back: applying it reads the write-back as
    // the earlier restatement left it, a revoke, not as written.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-11-01"),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-03", "2026-11-05") } as Op,
        sv(3, 2, "5", "2026-11-01", "2026-11-07"),
        {
          kind: "undo",
          op: 4,
          event: 5,
          target: 2,
          includeLater: true,
          acknowledge: ["overwrite"],
        } as unknown as Op,
        sv(5, 2, "3", "2026-11-01", "2026-11-07", { acknowledge: undefined } as Partial<Op>),
        { kind: "confirm", op: 6, event: 7, target: 42 } as unknown as Op,
        {
          kind: "resolve",
          op: 7,
          event: 8,
          decision: "take_candidate",
          candidates: [52],
          take: 52,
          unit: "f2",
        } as unknown as Op,
        { kind: "undo", op: 8, event: 9, target: 6, includeLater: false } as unknown as Op,
        {
          kind: "write",
          op: 9,
          event: 10,
          seen: 8,
          ...span("2026-11-06", "2026-11-07"),
          fields: { f3: { value: "x", sources: ["S9"] } },
          acknowledge: ["overwrite"],
        } as unknown as Op,
      ],
      deletions: [[3], [9]],
    });
    // The later deletion leaves #8's write-back (event 82) as the earlier one restated it.
    const second = r.done[1]?.seq as number;
    const restated = await r.store.read(async (tx) =>
      (
        await tx.query<{ body: string }>(
          "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'restated/%'",
          [second],
        )
      ).rows.map((x) => JSON.parse(x.body) as { event: number; existence?: number }),
    );
    expect(restated.some((x) => x.event === 82 && x.existence !== undefined)).toBe(false);
    const cells = await r.store.read((tx) => fromCells(tx, true, ["f2"]));
    expect(cells.gaps).toEqual([
      { from: null, to: "2026-11-01" },
      { from: "2026-11-03", to: "2026-11-05" },
    ]);
  });

  it("a conflict's cause deleted: its item superseded (event table)", async () => {
    const r = await runFixed({
      schema: EVENT,
      ops: [w(1, 0, "45"), w(2, 1, "35"), w(3, 1, "30", { acknowledge: undefined } as Partial<Op>)],
      deletions: [[2]],
    });
    expect(await eventsOf$(r.store, r.done[0]?.seq as number)).toContain("item.superseded");
  });

  it("in the grace period, a write to a row the deletion does not affect: taken, the three ways still agree", async () => {
    const r = await runFixed({
      schema: EVENT,
      ops: [w(1, 0, "45"), w(2, 1, "35")],
      deletions: [[2]],
    });
    const before = await r.store.read(readTail);
    await r.store.write((tx) =>
      writeInTx(tx, {
        actor: USER as never,
        task: "other",
        now: "2026-11-10T08:00:00.000Z",
        windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
        visibility: { kind: "all" },
        params: { sv: 1, ops: [{ intent: "insert", table: "rows", set: { b: "12" } }] },
        reads: readBufferOf(r.store),
        newId: (kind) => (kind === "row" ? OTHER_ROW : `s_${"8".repeat(16)}`),
      }),
    );
    expect(((await r.store.read(readTail))?.seq ?? 0) > (before?.seq ?? 0)).toBe(true);
    // The row deleted from: as before the write (the three ways, the replay over the whole store).
    const unknown = new Set<string>();
    await compareOn(EVENT, unknown)(r.store, r.entries, r.model, r.done);
    expect([...unknown]).toEqual([]);
    // The row written: in effect as the reference evaluator gives that write alone.
    const base = await r.store.read(async (tx) => {
      const x = await tx.query<{ seq: unknown; op: unknown }>(
        "SELECT seq, op FROM log_events WHERE type = 'write.base' AND target_row = $1",
        [OTHER_ROW],
      );
      return { seq: Number(x.rows[0]?.seq), op: Number(x.rows[0]?.op) };
    });
    const ref = evaluateLog(EVENT, [
      {
        kind: "write",
        op: base.op,
        event: base.seq,
        seen: 0,
        fields: { f2: { value: "12", sources: ["S"] } },
      } as Op,
    ]).final;
    expect(
      readable(
        await r.store.read((tx) => fromCells(tx, false, ["f2", "f3"], undefined, OTHER_ROW)),
      ),
    ).toEqual(
      readable({
        exists: ref.exists,
        gaps: ref.gaps,
        fields: Object.fromEntries(
          ["f2", "f3"].map((f) => [f, (ref.fields as Record<string, unknown>)[f] ?? []]),
        ),
      }),
    );
  });

  it("in the grace period, a write over the awaiting item a deletion opened: applied on the state it leaves, refreshing the item", async () => {
    // #10 5000 from 10-01; #20 4000 over 11-10..11-20; #30 3000 over 09-01..12-01 without
    // acknowledging, a candidate against #20. Deleting #20's source supersedes that conflict item
    // and leaves #30 awaiting in an item the deletion opens. A write of 2000 over 11-12..11-14 at the current version, while the deletion is
    // pending, is judged on the state it leaves (03-deletion «Cancelling a deletion and the grace
    // period»): applied, refreshing the awaiting item it overwrites (`target_overwritten`), the
    // item still open.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "5000", "2026-10-01"),
        sv(2, 1, "4000", "2026-11-10", "2026-11-20"),
        sv(3, 1, "3000", "2026-09-01", "2026-12-01", { acknowledge: undefined } as Partial<Op>),
      ],
      deletions: [[2]],
    });
    const opened = await r.store.read(
      async (tx) =>
        (
          await tx.query<{ id: string; type: string; state: string }>(
            "SELECT id, type, state FROM pending_items WHERE state = 'open' ORDER BY id",
          )
        ).rows,
    );
    expect(opened.map((x) => [x.type, x.state])).toEqual([["awaiting_confirmation", "open"]]);
    const current = await r.store.read(async (tx) =>
      Number(
        (
          await tx.query<{ v: unknown }>(
            "SELECT max(rec_from) AS v FROM t_t2_v1__ver WHERE row_id = $1",
            [ENTITY],
          )
        ).rows[0]?.v,
      ),
    );
    const at = (await r.store.read(readTail))?.seq ?? 0;
    const out = (await r.store.write((tx) =>
      writeInTx(tx, {
        actor: USER as never,
        task: "grace",
        now: "2026-11-10T08:00:00.000Z",
        windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
        visibility: { kind: "all" },
        params: {
          sv: 1,
          idempotency_key: "grace-over-item",
          ops: [
            {
              intent: "update",
              table: "entities",
              entity: ENTITY,
              ver: `v${current}.0`,
              valid_from: "2026-11-12",
              valid_to: "2026-11-14",
              set: { b: "2000" },
            },
          ],
        } as never,
        reads: readBufferOf(r.store),
        newId: (kind) => (kind === "item" ? "pi_GRACE0000000001" : "s_9000000000000001"),
      }),
    )) as unknown as { ops: { fields: Record<string, { result: string }[]> }[] };
    expect(out.ops[0]?.fields["b"]?.map((x) => x.result)).toEqual(["applied"]);
    const after = await r.store.read(async (tx) => ({
      refreshed: (
        await tx.query<{ body: string }>(
          `SELECT c.body FROM log_events e JOIN log_content c ON c.seq = e.seq AND c.path = 'target'
           WHERE e.type = 'item.refreshed' AND e.seq > $1`,
          [at],
        )
      ).rows.map((x) => JSON.parse(x.body) as { item: string; cause: string }),
      items: (
        await tx.query<{ id: string; state: string }>(
          "SELECT id, state FROM pending_items WHERE state = 'open' ORDER BY id",
        )
      ).rows,
    }));
    expect({
      refreshed: after.refreshed.map((x) => [x.item, x.cause]),
      items: after.items.map((x) => [x.id, x.state]),
    }).toEqual({
      refreshed: [[opened[0]?.id, "target_overwritten"]],
      items: [[opened[0]?.id, "open"]],
    });
  });

  it("in the grace period, on the row the deletion affects: no decision, no undo; a write judged as usual", async () => {
    // As in "a deletion opening an awaiting item": the entity is affected by the pending deletion.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "5000", "2026-10-01"),
        sv(2, 1, "4000", "2026-11-10", "2026-11-20"),
        sv(3, 1, "3000", "2026-09-01", "2026-12-01", { acknowledge: undefined } as Partial<Op>),
      ],
      deletions: [[2]],
    });
    const [item] = await r.store.read(async (tx) =>
      (
        await tx.query<{ id: string; v: unknown }>(
          "SELECT id, version_op AS v FROM pending_items WHERE state = 'open'",
        )
      ).rows.map((x) => ({ id: x.id, ver: `iv_${x.id.slice(3)}.${Number(x.v)}.0` })),
    );
    expect(item).toBeDefined();
    const refused = async (f: () => Promise<unknown>) => {
      const at = (await r.store.read(readTail))?.seq;
      let e: { code?: string; detail?: { reason?: string } } | undefined;
      try {
        await f();
      } catch (x) {
        e = x as typeof e;
      }
      expect((await r.store.read(readTail))?.seq).toBe(at);
      return [e?.code, e?.detail?.reason];
    };
    const [row] = (await r.store.read(
      async (tx) =>
        (
          await tx.query<{ ver: unknown }>(
            "SELECT MAX(rec_from) AS ver FROM t_t2_v1__ver WHERE row_id = $1",
            [ENTITY],
          )
        ).rows,
    )) as { ver: unknown }[];
    const ver = `v${Number(row?.ver)}.0`;
    const send = (params: Record<string, unknown>) =>
      r.store.write((tx) =>
        writeInTx(tx, {
          actor: USER as never,
          task: "grace",
          now: "2026-11-10T08:00:00.000Z",
          windows: { requestKey: 600_000, idempotencyKey: 86_400_000 },
          visibility: { kind: "all" },
          params,
          reads: readBufferOf(r.store),
          newId: () => `s_${"8".repeat(16)}`,
        }),
      );
    expect(
      await refused(() =>
        resolveOp(r.store, opsCtx("grace", "2026-11-10T08:00:00.000Z"), {
          id: item?.id,
          item_ver: item?.ver,
          decision: "confirm",
        }),
      ),
    ).toEqual(["invalid_argument", "pending_deletion_target"]);
    expect(
      await refused(() =>
        send({ sv: 1, ops: [{ table: "entities", entity: ENTITY, ver, revert: { undo: 20 } }] }),
      ),
    ).toEqual(["invalid_argument", "pending_deletion_target"]);
    const unknown = new Set<string>();
    await compareOn(STATE, unknown)(r.store, r.entries, r.model, r.done);
    expect([...unknown]).toEqual([]);
    // A write outside the item at the current version: judged on the state the deletion leaves,
    // applied (as the reference evaluator has it), the item still open.
    const at = (await r.store.read(readTail))?.seq ?? 0;
    const out = (await send({
      sv: 1,
      ops: [
        {
          intent: "update",
          table: "entities",
          entity: ENTITY,
          ver,
          valid_from: "2026-12-05",
          valid_to: "2026-12-10",
          set: { b: "1" },
        },
      ],
    })) as unknown as { ops: { fields: Record<string, { result: string }[]> }[] };
    expect(out.ops[0]?.fields["b"]?.map((x) => x.result)).toEqual(["applied"]);
    expect((await r.store.read(readTail))?.seq).toBeGreaterThan(at);
  });

  it("one of an item's candidates deleted, another still in conflict (event table)", async () => {
    const r = await runFixed({
      schema: EVENT,
      ops: [
        w(1, 0, "45"),
        w(2, 1, "35"),
        w(3, 1, "30", { acknowledge: undefined } as Partial<Op>),
        w(4, 1, "25", { acknowledge: undefined } as Partial<Op>),
      ],
      deletions: [[3]],
    });
    expect(await eventsOf$(r.store, r.done[0]?.seq as number)).toContain("item.refreshed");
  });

  /** Whether the end `day` of a row's or existence's stretch, read at `ats`, is to be given. */
  const endGiven = async (
    store: PgliteTenantStore,
    ats: readonly number[],
    scope: "row" | "existence",
    day: string,
  ) =>
    (await endsOf(store, await store.read((tx) => cellsTable(tx, true)), ENTITY)).given(
      ats,
      scope,
      day,
    );

  /** The days checks of the property (`changesDaysInAsOf`) on a fixed history, after its deletions. */
  const daysCheck = async (
    r: Awaited<ReturnType<typeof runFixed>>,
    alter?: (changes: Json[]) => void,
  ) => {
    const counts = {
      daysChecked: 0,
      endsLeftOut: 0,
      asOfEndsChecked: 0,
      stretchesChecked: 0,
      itemDays: 0,
    };
    await changesDaysInAsOf(r.store, counts, alter);
    expect(counts.daysChecked).toBeGreaterThan(0);
    expect(counts.asOfEndsChecked).toBeGreaterThan(0);
  };

  it("the days check: an end left out where only the cell before it ends (state table)", async () => {
    // Seed 20261127 (path 21:0:0:0:0:0:0:0:1:1:3:3:4:6:4:5:5:4:4:4:7:4:10:4:4:5:4:4:5:5:6:7:19):
    // an insert from 10-01 (#1); a revoke 11-01..11-07, its dates their own source (#2); a write
    // 11-03..11-05 seen at #1, a candidate (#3); the revoke's source deleted. The stretches it had
    // taken away begin at 11-01, where the insert's cells ended: only the deleted revoke states that
    // day, so it is left out. The check took the starts of cells only for the days a stretch may
    // begin at, and called it hidden.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01", undefined, {
          fields: { f2: { value: "1", sources: ["S1"] }, f3: { value: "a", sources: ["S1"] } },
        } as Partial<Op>),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-01", "2026-11-07") } as Op,
        sv(3, 1, "2", "2026-11-03", "2026-11-05", {
          fields: { f2: { value: "2", sources: ["S3"] }, f3: { value: "b", sources: ["S3"] } },
          acknowledge: undefined,
        } as Partial<Op>),
      ],
      deletions: [[2]],
    });
    expect(await endGiven(r.store, [20, 19], "existence", "2026-11-01")).toBe(false);
    await daysCheck(r);
    // The check itself, both ways. The day only the deleted revoke states, given: refused.
    const stretches = (changes: Json[]) =>
      changes.flatMap((e) =>
        Object.values(e.fields as Record<string, Json>).flatMap((v) =>
          Array.isArray(v) ? v.map((x: Json) => x.valid) : [],
        ),
      );
    let altered = 0;
    await expect(
      daysCheck(r, (changes) => {
        for (const v of stretches(changes))
          if (!("valid_from" in v)) {
            v.valid_from = "2026-11-01";
            altered++;
          }
      }),
    ).rejects.toThrow(/deeply equal/);
    expect(altered).toBeGreaterThan(0);
    // A day the kept insert states, left out: refused.
    altered = 0;
    await expect(
      daysCheck(r, (changes) => {
        for (const v of stretches(changes))
          if (v.valid_from === "2026-10-01") {
            delete v.valid_from;
            altered++;
          }
      }),
    ).rejects.toThrow(/deeply equal/);
    expect(altered).toBeGreaterThan(0);
  });

  it("the days check: a day a kept write states is given though a deleted one over it states it too (state table)", async () => {
    // X from 11-05 (kept); A from 11-05 over it (#2); the whole entity revoked (#3); A deleted. The
    // revoke starts where the values stop, 11-05, which X states itself: given, whatever wrote the
    // cells there (decision record days-a-kept-request-states.md).
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "5", "2026-11-05"),
        sv(2, 1, "6", "2026-11-05"),
        { kind: "revoke", op: 3, event: 4, seen: 2 } as Op,
      ],
      deletions: [[2]],
    });
    expect(await endGiven(r.store, [30, 29], "existence", "2026-11-05")).toBe(true);
    await daysCheck(r);
  });

  it("the days check: an end cut by existence an adopted candidate restored (state table)", async () => {
    // Seed 224419035 (path 32:0:0:0:0:0:0:0:0:0:0:2:1:2:2:2:2:2:2:2:3:2:9:11:3:3:3:1:7:2:4:5:5:5:5:5:5):
    // an insert from 11-05 (#1); a revoke 11-03..11-09 (#2); a write 11-01..11-07 seen at #1, a
    // candidate (#3); its candidate taken on existence (#4); #1 deleted. The deletion's existence
    // entry gives 11-07 (the start of the revoke's stretch): #3 is kept and states it.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-11-05", undefined, {
          fields: { f2: { value: "1", sources: ["S1"] }, f3: { value: "a", sources: ["S1"] } },
        } as Partial<Op>),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-03", "2026-11-09") } as Op,
        sv(3, 1, "2", "2026-11-01", "2026-11-07", { acknowledge: undefined } as Partial<Op>),
        {
          kind: "resolve",
          op: 4,
          event: 5,
          decision: "take_candidate",
          candidates: [32],
          take: 32,
          unit: "existence",
        } as unknown as Op,
      ],
      deletions: [[1]],
    });
    const at = r.done[0]?.seq as number;
    const ch: Json = await history(r.store, READ_CTX(), {
      table: "entities",
      mode: "changes",
      since: 0,
    } as never);
    const entry = (ch.changes as Json[]).find((e) => e.seq === at && e.target?.entity === ENTITY);
    expect(daysUnder(entry?.fields?.["*"], ["valid_from", "valid_to"])).toContain("2026-11-07");
    expect(await endGiven(r.store, [at, at - 1], "existence", "2026-11-07")).toBe(true);
    await daysCheck(r);
  });

  it("the days check: an end cut by existence a write-back restored, no cell giving it (state table)", async () => {
    // An insert from 11-05 (#1); a revoke 11-03..11-09 (#2); a write 11-01..11-07 seen at #1, a
    // candidate (#3); the item resolved by taking the previous (#4): existence written back up to
    // 11-07, the fields #1's, running on into the revoke's cell from 11-07; an unrelated write
    // (#5) deleted. At #4 `as_of` gives 11-07: the fields end there, and #3, a candidate, wrote f2
    // and states the day. That it did not take effect does not matter.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-11-05", undefined, {
          fields: { f2: { value: "1", sources: ["S1"] }, f3: { value: "a", sources: ["S1"] } },
        } as Partial<Op>),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-03", "2026-11-09") } as Op,
        sv(3, 1, "2", "2026-11-01", "2026-11-07", { acknowledge: undefined } as Partial<Op>),
        {
          kind: "resolve",
          op: 4,
          event: 5,
          decision: "take_previous",
          candidates: [32],
          unit: "existence",
        } as unknown as Op,
        sv(5, 4, "9", "2026-12-01", "2026-12-05"),
      ],
      deletions: [[5]],
    });
    const at: Json = await history(r.store, READ_CTX(), {
      table: "entities",
      entity: ENTITY,
      mode: "as_of",
      as_of: 40,
    } as never);
    expect(daysUnder(at.rows, ["valid_to"])).toContain("2026-11-07");
    expect(await endGiven(r.store, [40], "row", "2026-11-07")).toBe(true);
    await daysCheck(r);
  });

  it("the days check: an end cut by existence a write-back restored, the gap beside it written over since (state table)", async () => {
    // An insert from 10-01 (#1); a revoke 11-01..11-07 (#2); a write 11-03..11-05 seen at #1, a
    // candidate (#3); the item resolved by taking the previous (#4): existence written back over
    // 11-03..11-05, #1's values there, the revoke's gap left on either side. A write of f2
    // 11-01..11-03 seen at #3 (#5); then f2 11-01..11-05 seen at #5 (#6), which writes
    // existence back over the gap 11-01..11-03 and leaves f3 there without a value. #1's words
    // deleted. At #6 `as_of` ends a stretch at 11-03, where f3 goes from no value to #1's: given,
    // stated by #3 on both fields and by #5 on f2.
    const r = await runFixed({
      schema: STATE,
      ops: [
        sv(1, 0, "1", "2026-10-01", undefined, {
          fields: { f2: { value: "1", sources: ["S1"] }, f3: { value: "a", sources: ["S1"] } },
        } as Partial<Op>),
        { kind: "revoke", op: 2, event: 3, seen: 1, ...span("2026-11-01", "2026-11-07") } as Op,
        sv(3, 1, "2", "2026-11-03", "2026-11-05", {
          fields: { f2: { value: "2", sources: ["S3"] }, f3: { value: "b", sources: ["S3"] } },
          acknowledge: undefined,
        } as Partial<Op>),
        {
          kind: "resolve",
          op: 4,
          event: 5,
          decision: "take_previous",
          candidates: [32],
          unit: "existence",
        } as unknown as Op,
        sv(5, 3, "1", "2026-11-01", "2026-11-03"),
        sv(6, 5, "1", "2026-11-01", "2026-11-05"),
      ],
      deletions: [[1]],
    });
    const at: Json = await history(r.store, READ_CTX(), {
      table: "entities",
      entity: ENTITY,
      mode: "as_of",
      as_of: 60,
    } as never);
    expect(daysUnder(at.rows, ["valid_to"])).toContain("2026-11-03");
    expect(await endGiven(r.store, [60], "row", "2026-11-03")).toBe(true);
    await daysCheck(r);
  });

  // Seed 382944533 (path 46:3:2:2:2:6:6:6:6:6:9:10:10:11:14:14:9:9:13:15:15:15:15:12:12:12:12:12:12:12:12:12:12:10):
  // an insert of f2 from 10-01 (#1); f3 from 11-01 (#2); a revoke 11-01..11-03 seen at #1, a
  // candidate (#3), taken (#4); f2 from 11-01 (#5), which writes existence back over the gap and
  // leaves f3 there without a value. Before the deletion `as_of` ends a stretch at 11-03, where f3
  // goes from no value to #2's: no item ends there, and the revoke's cell was recorded over. For f3
  // only the revoke states that day (03-deletion «Version table»).
  const adopted = async (deleted: number) => {
    const r = await runFixed({
      schema: STATE,
      ops: [
        // Says 11-03 too, a day no later state shows: whatever is deleted, a request kept states it.
        sv(1, 0, "1", "2026-10-01", "2026-11-03"),
        sv(2, 1, "1", "2026-10-01"),
        sv(3, 2, "a", "2026-11-01", undefined, {
          fields: { f3: { value: "a", sources: ["S3"] } },
        } as Partial<Op>),
        {
          kind: "revoke",
          op: 4,
          event: 5,
          seen: 2,
          ...span("2026-11-01", "2026-11-03"),
          acknowledge: undefined,
        } as unknown as Op,
        {
          kind: "resolve",
          op: 5,
          event: 6,
          decision: "take_candidate",
          candidates: [42],
          take: 42,
          unit: "existence",
        } as unknown as Op,
        sv(6, 5, "1", "2026-11-01"),
      ],
      deletions: [[deleted]],
    });
    const at: Json = await history(r.store, READ_CTX(), {
      table: "entities",
      entity: ENTITY,
      mode: "as_of",
      as_of: 60,
    } as never);
    return { r, rows: at.rows as Json[], days: daysUnder(at.rows, ["valid_from", "valid_to"]) };
  };

  it("the days check: an end of a revoke a resolution wrote back, its cell written over since (state table)", async () => {
    const { r, days } = await adopted(3);
    expect(days).toContain("2026-11-03");
    expect(await endGiven(r.store, [60], "row", "2026-11-03")).toBe(true);
    await daysCheck(r);
  });

  it("the days check: the same end, the revoke deleted (state table)", async () => {
    const { r, rows, days } = await adopted(4);
    expect(days).not.toContain("2026-11-03");
    // Nor that f3 has no value from 11-01, which the revoke took away: left out, not null.
    expect(rows.map((x) => x.values)).toEqual([
      { [NAME["f2"] as string]: "1" },
      { [NAME["f2"] as string]: "1", [NAME["f3"] as string]: "a" },
    ]);
    expect(await endGiven(r.store, [60], "row", "2026-11-03")).toBe(false);
    await daysCheck(r);
  });
});
