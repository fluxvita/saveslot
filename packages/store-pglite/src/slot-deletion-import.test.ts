// An export of a log holding a whole slot's deletion, and its import (09-event-format §8
// `slot_deletions`, §5.2 `tenant.imported`; «Deleting a whole slot»): the manifest lists each whole-slot
// deletion executed by its end, and each pending one whose slot it writes as placeholders, with
// export format 2; the import applies none of a listed slot's events but its tombstone, the slots
// gathered from every segment's manifest before anything is applied. What a manifest lists is
// checked against the file (`incomplete`). No operation writes these events yet, so the tests
// append them by hand. Fictional IDs and data.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  appendImportEvent,
  appendOperation,
  applyEvents,
  createOpsContext,
  createTenant,
  eventsOf,
  executeDeletion,
  finishImport,
  ImportNotInThisVersion,
  ImportRejected,
  importContractError,
  importIntoStaging,
  type NewEvent,
  newImportId,
  query,
  readEvents as readEventsOf,
  readTail,
  reconcileDeletionRegistry,
  reconcileLog,
  runDueDeletions,
  runImport,
  schemaDraft,
  verifyLog,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { slotDeletionEntriesForTests } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { confirmDeletion } from "./testing/deletion.fixture.ts";
import { bodyOf, replicated } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 120_000;
const TENANT = `tn_${"8".repeat(26)}`;
const USER = `u_${"1".repeat(26)}`;
const DEL = `pi_${"A".repeat(16)}`;
const DEL_AGAIN = `pi_${"B".repeat(16)}`;
const DEL_SOURCE = `pi_${"D".repeat(16)}`;
const DUE = "2026-11-12T03:00:00.000Z";
// biome-ignore lint/suspicious/noExplicitAny: manifests and receipts read loosely in a test
type Any = any;

const table = (name: string) => ({
  name,
  kind: "base",
  description: `the ${name}`,
  time: { type: "none" },
  fields: [{ name: "what", type: "text", required: true, description: "what it was" }],
});
const doc = (slot: string, ...tables: string[]) => ({
  slot,
  base_version: null,
  timezone: "Asia/Shanghai",
  tables: tables.map(table),
});

let s: ReusableStore;
let staging: ReusableStore;
let scratch: ReusableStore;
let minute = 0;
const now = () => `2026-11-05T03:${String(++minute % 60).padStart(2, "0")}:00.000Z`;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: null,
    visibility: { kind: "all" } as never,
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });

beforeAll(async () => {
  s = await openReusable("saveslot-slot-deletion-import-");
  staging = await openReusable("saveslot-slot-deletion-import-staging-");
  scratch = await openReusable("saveslot-slot-deletion-import-scratch-");
}, T);
afterAll(async () => {
  await s?.close();
  await staging?.close();
  await scratch?.close();
}, T);
beforeEach(async () => {
  await s.reset();
  await staging.reset();
  await scratch.reset();
  minute = 0;
  await createTenant(s.store, ctx());
  await schemaDraft(s.store, ctx(), { document: doc("diary", "notes") });
  await schemaDraft(s.store, ctx(), { document: doc("ledger", "spend") });
}, T);

const rows = <R>(st: ReusableStore, sql: string, params: unknown[] = []) =>
  st.store.read(async (tx) => (await tx.query<R>(sql, params as never)).rows);
const diaryId = async () =>
  (await rows<{ id: string }>(s, "SELECT id FROM slots WHERE name = 'diary'"))[0]?.id as string;
const lastSeq = async () => (await s.store.read((tx) => readTail(tx)))?.seq ?? 0;
const insert = (table: string, what: string) =>
  write(s.store, ctx(), { sv: 1, ops: [{ intent: "insert", table, set: { what } }] });
const append = (events: NewEvent[], actor = USER) =>
  s.store.write(async (tx) => {
    const op = await appendOperation(tx, { actor: actor as never, now: now() as never, events });
    await applyEvents(tx, eventsOf(op));
    return op.events[0]?.seq as number;
  });

/** The diary, written, confirmed for deletion whole: the confirmation's `seq`. */
async function confirmDiary(
  o: { deletion?: string; others?: { deletion: string; kind: string }[]; write?: boolean } = {},
): Promise<number> {
  if (o.write !== false) {
    await insert("diary.notes", "a quiet morning");
    await insert("ledger.spend", "coffee");
  }
  const t = now();
  return append([
    {
      type: "deletion.confirmed",
      v: 2,
      slot: (await diaryId()) as never,
      blocks: {
        ctx: { now: t, today: t.slice(0, 10), ruleset_version: 1, policy_version: 1 },
        target: {
          deletion: o.deletion ?? DEL,
          kind: "slot",
          due_at: DUE,
          sources: [],
          origin: "request",
          upto: (await lastSeq()) + 1,
        },
        positions: [],
        max_ids: { table: "t2", rule: null },
        deletions: o.others ?? [],
      },
    },
  ]);
}
const cancelDiary = async (deletion = DEL) => {
  const t = now();
  return append([
    {
      type: "deletion.cancelled",
      slot: (await diaryId()) as never,
      blocks: {
        ctx: { now: t, today: t.slice(0, 10), ruleset_version: 1, policy_version: 1 },
        target: { deletion, origin: "request" },
      },
    },
  ]);
};
const executeDiary = async (
  slot: string,
  confirmed: number,
  o: { deletion?: string; listed?: object[] } = {},
) =>
  append(
    [
      {
        type: "deletion.executed",
        v: 2,
        slot: slot as never,
        trigger: "deletion_expiry",
        blocks: {
          target: { deletion: o.deletion ?? DEL, reason: "expiry", upto: confirmed },
          positions: [],
          confirmed: { seq: confirmed, due_at: DUE },
          max_ids: { table: "t2", rule: null },
          ...Object.fromEntries((o.listed ?? []).map((d, k) => [`deletions/${k}`, d])),
        },
      },
    ],
    "system",
  );

/** The export's lines, without their newlines. */
async function exported(o: { included?: boolean; after?: number } = {}): Promise<string[]> {
  const lines: string[] = [];
  await s.store.read((tx) =>
    writeExport(
      tx,
      {
        exportedAt: now() as never,
        includePendingDeletion: o.included,
        ...(o.after !== undefined ? { afterSeq: o.after as never } : {}),
      },
      async (l) => {
        lines.push(l.replace(/\n$/, ""));
      },
    ),
  );
  return lines;
}
/** JCS of a manifest: keys in order; its values are integers and plain ASCII strings. */
const jcs = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(jcs).join(",")}]`
    : v !== null && typeof v === "object"
      ? `{${Object.keys(v)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${jcs((v as Any)[k])}`)
          .join(",")}}`
      : JSON.stringify(v);
const manifest = (lines: readonly string[]): Any => JSON.parse(lines[0] as string);
/** The lines with the first manifest changed by `f`, written again as JCS. */
const withManifest = (lines: readonly string[], f: (m: Any) => void): string[] => {
  const m = manifest(lines);
  f(m);
  return [jcs(m), ...lines.slice(1)];
};
const imported = (lines: readonly string[]) =>
  importIntoStaging({ staging: staging.store, body: bodyOf(lines, 999) });
const refused = async (lines: readonly string[]) => {
  const e = await imported(lines).catch((x: unknown) => x);
  expect(e).toBeInstanceOf(ImportRejected);
  return e as ImportRejected;
};

describe("an export after a whole slot's tombstone", () => {
  it(
    "lists the deletion as executed with export format 2, and imports cleanly: the slot not applied, the rest as the source has it",
    async () => {
      const diary = await diaryId();
      const c = await confirmDiary();
      const tb = await executeDiary(diary, c);
      await insert("ledger.spend", "tea");
      const lines = await exported();
      expect(manifest(lines)).toMatchObject({
        saveslot_export: 2,
        slot_deletions: [
          {
            deletion: DEL,
            slot_id: diary,
            state: "executed",
            confirmed: c,
            executed: tb,
            covers_upto: c,
          },
        ],
      });

      const staged = await imported(lines);
      expect(staged.placeholders).toEqual([]);
      expect([...staged.deletedSlots]).toEqual([diary]);
      // Everything an import reproduces is as the source has it: the log, the deletions, the
      // used slot ID and the floor, the other slot's tables; nothing of the diary.
      expect(await staging.store.read(replicated)).toEqual(await s.store.read(replicated));
      expect(await rows(staging, "SELECT 1 FROM slots WHERE id = $1", [diary])).toEqual([]);
      expect(await staging.store.read((tx) => verifyLog(tx))).toMatchObject({
        chain: { intact: true },
        checksum_mismatch: [],
      });
      // The import's event follows (with a whole slot's entry accepted, as from the release that
      // opens its deletion; refused before, below); the imported log replays from empty to the same
      // state.
      await accepting(true, () =>
        appendImportEvent(staging.store, {
          user: USER as never,
          tenant: `tn_${"9".repeat(26)}` as never,
          manifest: staged.manifest,
          placeholders: staged.placeholders,
          now: now() as never,
        }),
      );
      const spend = await query(staging.store, ctx(), { table: "ledger.spend" });
      expect(spend.rows.map((r: Any) => r.values.what).sort()).toEqual(["coffee", "tea"]);
      expect(
        (await reconcileLog({ live: staging.store, scratch: scratch.store })).mismatches,
      ).toEqual([]);
    },
    T,
  );

  it(
    "a later segment's manifest names a slot an earlier segment wrote: none of its events applied",
    async () => {
      const diary = await diaryId();
      await insert("diary.notes", "before the first segment's end");
      const first = await exported();
      expect(manifest(first)).toMatchObject({ saveslot_export: 1 });
      expect(manifest(first).slot_deletions).toBeUndefined();
      const c = await confirmDiary();
      await executeDiary(diary, c);
      const second = await exported({ after: manifest(first).upto });
      expect(manifest(second).slot_deletions).toHaveLength(1);

      const staged = await imported([...first, ...second]);
      expect(staged.segments).toBe(2);
      expect(await staging.store.read(replicated)).toEqual(await s.store.read(replicated));
    },
    T,
  );

  it(
    "a manifest that does not list the tombstone, or lists it wrongly, is incomplete",
    async () => {
      const diary = await diaryId();
      const c = await confirmDiary();
      await executeDiary(diary, c);
      const lines = await exported();
      const cases: [string, (m: Any) => void][] = [
        [
          "not listed",
          (m) => {
            m.saveslot_export = 1;
            delete m.slot_deletions;
          },
        ],
        [
          "another upto",
          (m) => {
            m.slot_deletions[0].covers_upto = c - 1;
          },
        ],
        [
          "another slot",
          (m) => {
            m.slot_deletions[0].slot_id = `sl_${"7".repeat(16)}`;
          },
        ],
        [
          "another tombstone",
          (m) => {
            m.slot_deletions[0].executed = c;
          },
        ],
        [
          "as pending",
          (m) => {
            m.slot_deletions[0].state = "pending";
            delete m.slot_deletions[0].executed;
          },
        ],
      ];
      for (const [name, f] of cases) {
        await staging.reset();
        const e = await refused(withManifest(lines, f));
        expect({ name, reason: e.reason }).toEqual({ name, reason: "incomplete" });
      }
      // Format 2 without a list, or format 1 with one, is no manifest of the format.
      for (const f of [
        (m: Any) => {
          delete m.slot_deletions;
        },
        (m: Any) => {
          m.saveslot_export = 1;
        },
      ]) {
        await staging.reset();
        expect((await refused(withManifest(lines, f))).reason).toBe("unsupported_format");
      }
      await staging.reset();
      const newer = withManifest(lines, (m) => {
        m.saveslot_export = 3;
      });
      expect(await refused(newer)).toMatchObject({
        reason: "unsupported_format",
        kind: "newer_version",
      });
    },
    T,
  );
});

describe("an export in the grace period of a whole slot's deletion", () => {
  it(
    "by default lists it as pending; the import needs the tombstone this version does not add, and is refused at the event",
    async () => {
      const diary = await diaryId();
      const c = await confirmDiary();
      const lines = await exported();
      expect(manifest(lines)).toMatchObject({
        saveslot_export: 2,
        slot_deletions: [
          { deletion: DEL, slot_id: diary, state: "pending", confirmed: c, covers_upto: c },
        ],
      });
      const staged = await imported(lines);
      expect(staged.placeholders).toEqual([c]);
      expect(await rows(staging, "SELECT 1 FROM slots WHERE id = $1", [diary])).toEqual([]);
      await expect(
        appendImportEvent(staging.store, {
          user: USER as never,
          tenant: `tn_${"9".repeat(26)}` as never,
          manifest: staged.manifest,
          placeholders: staged.placeholders,
          now: now() as never,
        }),
      ).rejects.toMatchObject({ reason: "replay_failed", seq: c });
    },
    T,
  );

  it(
    "a placeholder of the slot not listed as pending is incomplete",
    async () => {
      await confirmDiary();
      const lines = await exported();
      const e = await refused(
        withManifest(lines, (m) => {
          m.saveslot_export = 1;
          delete m.slot_deletions;
        }),
      );
      expect(e.reason).toBe("incomplete");
    },
    T,
  );

  it(
    "with the pending content included: no list, format 1, imported with the slot frozen and the deletion pending",
    async () => {
      const diary = await diaryId();
      const c = await confirmDiary();
      const lines = await exported({ included: true });
      expect(manifest(lines)).toMatchObject({ saveslot_export: 1 });
      expect(manifest(lines).slot_deletions).toBeUndefined();
      const staged = await imported(lines);
      expect(staged.placeholders).toEqual([]);
      expect(await rows(staging, "SELECT frozen_by FROM slots WHERE id = $1", [diary])).toEqual([
        { frozen_by: DEL },
      ]);
      expect(await rows(staging, "SELECT state, confirmed_seq::int AS seq FROM deletions")).toEqual(
        [{ state: "pending", seq: c }],
      );
    },
    T,
  );

  it(
    "imported pending, its due time past: with no register entry the due-time run reports it and appends nothing; once the opening's reconciliation adds the entry, the run carries it out",
    async () => {
      const diary = await diaryId();
      const c = await confirmDiary();
      await imported(await exported({ included: true }));
      const tail = async () => (await staging.store.read((tx) => readTail(tx)))?.seq;
      const before = await tail();
      const now = "2026-11-13T03:00:00.000Z";
      const dir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-due-"));
      try {
        const anchor = openFileAnchorStore(join(dir, "anchor.json"));
        const run = () => runDueDeletions(staging.store, anchor, { tenant: TENANT as never, now });
        // The log pending, the register without it: a mismatch, left as it is (as for a
        // deletion by source).
        expect(await run()).toEqual({
          executed: [],
          failed: [{ id: DEL, reason: "registry_mismatch" }],
        });
        // Asked directly, the privacy deletion's entry refuses it, not written in that form.
        const e = await executeDeletion(staging.store, anchor, {
          tenant: TENANT as never,
          id: DEL,
          now,
        }).catch((x: unknown) => x);
        expect(e).toMatchObject({ code: "internal", detail: { reason: "not_implemented" } });
        expect(await tail()).toBe(before);
        expect(await rows(staging, "SELECT frozen_by FROM slots WHERE id = $1", [diary])).toEqual([
          { frozen_by: DEL },
        ]);
        expect(
          await rows(staging, "SELECT state, confirmed_seq::int AS seq FROM deletions"),
        ).toEqual([{ state: "pending", seq: c }]);
        await accepting(true, async () => {
          expect(
            await reconcileDeletionRegistry({
              store: staging.store,
              anchor,
              tenant: TENANT as never,
            }),
          ).toMatchObject({ kind: "agrees" });
          const r = await run();
          expect(r).toEqual({ executed: [{ id: DEL, seq: (before ?? 0) + 1 }], failed: [] });
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      expect(await rows(staging, "SELECT 1 FROM slots WHERE id = $1", [diary])).toEqual([]);
      expect(await rows(staging, "SELECT state FROM deletions")).toEqual([{ state: "executed" }]);
    },
    T,
  );
});

describe("found in the author's review", () => {
  const importsAsTheSource = async (lines: readonly string[]) => {
    const staged = await imported(lines);
    expect(staged.placeholders).toEqual([]);
    expect(await staging.store.read(replicated)).toEqual(await s.store.read(replicated));
    expect(await staging.store.read((tx) => verifyLog(tx))).toMatchObject({
      chain: { intact: true },
      checksum_mismatch: [],
    });
  };

  it(
    "a segment exported in the grace period, with placeholders, then one after the tombstone: imported cleanly, each placeholder an ordinary removed block",
    async () => {
      const diary = await diaryId();
      const c = await confirmDiary();
      const first = await exported();
      expect(manifest(first).slot_deletions).toMatchObject([{ state: "pending" }]);
      await executeDiary(diary, c);
      const second = await exported({ after: manifest(first).upto });
      await importsAsTheSource([...first, ...second]);
      expect(
        await rows(
          staging,
          "SELECT count(*)::int AS n FROM log_content WHERE placeholder_of IS NOT NULL",
        ),
      ).toEqual([{ n: 0 }]);
    },
    T,
  );

  it(
    "a deletion by source pending in a slot listed as pending gets no tombstone of its own: only the slot's deletion is waited for",
    async () => {
      const diary = await diaryId();
      const said = "my note says the morning was quiet";
      const r = (await write(s.store, ctx(), {
        sv: 1,
        evidence: [{ kind: "user_message", text: said }],
        ops: [{ intent: "insert", table: "diary.notes", set: { what: "quiet" } }],
      })) as Any;
      const source = (
        await rows<{ seq: unknown }>(
          s,
          `SELECT c.seq FROM log_content c JOIN log_events e ON e.seq = c.seq
           WHERE e.type = 'source.recorded' AND c.path = 'text' AND position($1 in c.body) > 0`,
          [said],
        )
      ).map((x) => Number(x.seq));
      const compiled = (
        await rows<{ body: string }>(
          s,
          `SELECT c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
           WHERE v.state = 'current' AND v.slot_id = $1`,
          [diary],
        )
      ).map((x) => (JSON.parse(x.body).tables as Any[]).find((t) => t.name === "notes"))[0];
      const bySource = await confirmDeletion(s.store, {
        slot: diary,
        table: compiled,
        row: r.ops[0].target.row,
        sources: source,
        id: DEL_SOURCE,
        actor: USER,
        now: now(),
      });
      const c = await confirmDiary({ others: [{ deletion: DEL_SOURCE, kind: "privacy" }] });
      expect(bySource.self).toBeLessThan(c);
      const staged = await imported(await exported());
      expect(staged.placeholders).toEqual([c]);
    },
    T,
  );

  it(
    "a whole slot's deletion cancelled after a segment holding its placeholders: refused at the import's event, unless another whole-slot deletion's tombstone covers them",
    async () => {
      const diary = await diaryId();
      const c = await confirmDiary();
      const first = await exported();
      await cancelDiary();
      await insert("diary.notes", "after the cancellation");
      const second = await exported({ after: manifest(first).upto });
      expect((await imported([...first, ...second])).placeholders).toEqual([c]);

      // The slot deleted whole again, and executed: the first segment's placeholders are its.
      const again = await confirmDiary({
        deletion: DEL_AGAIN,
        others: [{ deletion: DEL, kind: "slot" }],
        write: false,
      });
      await executeDiary(diary, again, {
        deletion: DEL_AGAIN,
        listed: [{ deletion: DEL, kind: "slot", seq: c, due_at: DUE, state: "cancelled" }],
      });
      const third = await exported({ after: manifest(second).upto });
      await staging.reset();
      await importsAsTheSource([...first, ...second, ...third]);
    },
    T,
  );
});

const TARGET = `tn_${"9".repeat(26)}`;
/** With a whole slot's registry entry accepted or not (tests only; not in this version). */
const accepting = async <R>(on: boolean, f: () => Promise<R>): Promise<R> => {
  const was = slotDeletionEntriesForTests(on);
  try {
    return await f();
  } finally {
    slotDeletionEntriesForTests(was);
  }
};

/** The import's target: a tenant holding its genesis alone. */
const emptyTarget = async () => {
  await createTenant(
    scratch.store,
    createOpsContext({
      tenant: TARGET,
      actor: USER,
      trigger: null,
      task: null,
      visibility: { kind: "all" } as never,
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: now(),
      confirmation: null,
    }),
  );
  return scratch.store;
};

describe("a whole slot's deletion held as placeholders, its entries accepted (as from the release that opens it)", () => {
  /** A deletion by source of a row of `slot.t` written now, said as `said`, confirmed by hand. */
  const bySource = async (slot: string, t: string, said: string, id: string) => {
    const slotId = (
      await rows<{ id: string }>(s, "SELECT id FROM slots WHERE name = $1", [slot])
    )[0]?.id as string;
    const r = (await write(s.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: said }],
      ops: [{ intent: "insert", table: `${slot}.${t}`, set: { what: said } }],
    })) as Any;
    const source = (
      await rows<{ seq: unknown }>(
        s,
        `SELECT c.seq FROM log_content c JOIN log_events e ON e.seq = c.seq
         WHERE e.type = 'source.recorded' AND c.path = 'text' AND position($1 in c.body) > 0`,
        [said],
      )
    ).map((x) => Number(x.seq));
    const compiled = (
      await rows<{ body: string }>(
        s,
        `SELECT c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
         WHERE v.state = 'current' AND v.slot_id = $1`,
        [slotId],
      )
    ).map((x) => (JSON.parse(x.body).tables as Any[]).find((x) => x.name === t))[0];
    return confirmDeletion(s.store, {
      slot: slotId,
      table: compiled,
      row: r.ops[0].target.row,
      sources: source,
      id,
      actor: USER,
      now: now(),
    });
  };
  const DEL_BEFORE = `pi_${"E".repeat(16)}`;
  const DEL_AFTER = `pi_${"F".repeat(16)}`;
  /** The events after `from` in the staging log. */
  const after = async (from: number) => {
    const tail = (await staging.store.read((tx) => readTail(tx)))?.seq ?? 0;
    const events = await staging.store.read((tx) => readEventsOf(tx, from + 1, tail));
    return events.map((e) => ({
      type: e.header["type"],
      v: e.header["v"],
      actor: e.header["actor"],
      trigger: e.header["trigger"],
      slot: e.header["slot"],
      blocks: Object.fromEntries(
        [...e.blocks].flatMap(([p, b]) => (b.state === "present" ? [[p, b.value]] : [])),
      ) as Any,
    }));
  };

  it(
    "after tenant.imported its tombstone (v 2, import_placeholder), from the file's metadata, in the order of the confirmations with the privacy deletions' own; the opening after the import adds the entries executed",
    async () => {
      const diary = await diaryId();
      const before = await bySource("ledger", "spend", "a coffee before", DEL_BEFORE);
      const inSlot = await bySource("diary", "notes", "a quiet morning in the diary", DEL_SOURCE);
      const c = await confirmDiary({ others: [{ deletion: DEL_SOURCE, kind: "privacy" }] });
      const later = await bySource("ledger", "spend", "a coffee after", DEL_AFTER);
      const dueOf = async (seq: number) =>
        (JSON.parse(
          (
            await rows<{ body: string }>(
              s,
              "SELECT body FROM log_content WHERE seq = $1 AND path = 'target'",
              [seq],
            )
          )[0]?.body as string,
        ).due_at ?? null) as string;
      const staged = await imported(await exported());
      expect(staged.placeholders).toEqual([before.self, c, later.self]);
      const dir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-import-anchor-"));
      try {
        const anchor = openFileAnchorStore(join(dir, "anchor.json"));
        await accepting(true, async () => {
          const ev = await appendImportEvent(staging.store, {
            user: USER as never,
            tenant: TARGET as never,
            manifest: staged.manifest,
            placeholders: staged.placeholders,
            now: now() as never,
          });
          const added = await after(ev.seq);
          expect(added.map((e) => [e.type, e.v, e.actor, e.trigger, e.blocks.target])).toEqual([
            [
              "deletion.executed",
              1,
              "system",
              "import",
              { deletion: DEL_BEFORE, reason: "import_placeholder" },
            ],
            [
              "deletion.executed",
              2,
              "system",
              "import",
              { deletion: DEL, reason: "import_placeholder", upto: c },
            ],
            [
              "deletion.executed",
              1,
              "system",
              "import",
              { deletion: DEL_AFTER, reason: "import_placeholder" },
            ],
          ]);
          expect(added[1]?.slot).toBe(diary);
          expect(added[1]?.blocks).toEqual({
            target: { deletion: DEL, reason: "import_placeholder", upto: c },
            positions: [],
            confirmed: { seq: c, due_at: DUE },
            max_ids: { table: "t2", rule: null },
            "deletions/0": {
              deletion: DEL_SOURCE,
              kind: "privacy",
              seq: inSlot.self,
              due_at: await dueOf(inSlot.self),
              state: "executed",
            },
          });
          expect(
            await rows(staging, "SELECT id, kind, state, slot_id FROM deletions ORDER BY id"),
          ).toEqual([
            { id: DEL, kind: "slot", state: "executed", slot_id: diary },
            { id: DEL_SOURCE, kind: "privacy", state: "executed", slot_id: diary },
            { id: DEL_BEFORE, kind: "privacy", state: "executed", slot_id: null },
            { id: DEL_AFTER, kind: "privacy", state: "executed", slot_id: null },
          ]);
          expect(await rows(staging, "SELECT 1 FROM slots WHERE id = $1", [diary])).toEqual([]);
          expect(await rows(staging, "SELECT slot_id, max_table FROM deleted_slot_ids")).toEqual([
            { slot_id: diary, max_table: "t2" },
          ]);
          // Step ⑥ on the staging storage as swapped in (runImport's seal and swap are another
          // test's: a sealed reusable store is not unsealed by its reset on PostgreSQL).
          const importId = newImportId();
          await anchor.beginImport(TARGET as never, importId);
          const r = await finishImport({
            store: staging.store,
            anchor,
            tenant: TARGET as never,
            importId,
          });
          expect(r).toMatchObject({ finished: true });
          // No deletion pending in the log: step ⑥ writes no entry; the opening adds them all.
          expect((await anchor.read(TARGET as never)).deletions).toEqual([]);
          await reconcileDeletionRegistry({
            store: staging.store,
            anchor,
            tenant: TARGET as never,
          });
          const entries = (await anchor.read(TARGET as never)).deletions;
          expect(entries.map((e) => [e.deletion, e.kind, e.state]).sort()).toEqual(
            [
              [DEL, "slot", "executed"],
              [DEL_SOURCE, "privacy", "executed"],
              [DEL_BEFORE, "privacy", "executed"],
              [DEL_AFTER, "privacy", "executed"],
            ].sort(),
          );
          expect(entries.find((e) => e.deletion === DEL)).toMatchObject({
            slotId: diary,
            deletions: [{ deletion: DEL_SOURCE, kind: "privacy" }],
          });
          expect(
            await reconcileDeletionRegistry({
              store: staging.store,
              anchor,
              tenant: TARGET as never,
            }),
          ).toEqual({ kind: "agrees", corrected: [], connections: [] });
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      expect(await staging.store.read((tx) => verifyLog(tx))).toMatchObject({
        chain: { intact: true },
        checksum_mismatch: [],
      });
    },
    T,
  );

  it(
    "while the anchor stores refuse a whole slot's entry: refused at the import's event as before (replay_failed), nothing appended",
    async () => {
      const c = await confirmDiary();
      const staged = await imported(await exported());
      const end = async () => (await staging.store.read((tx) => readTail(tx)))?.seq;
      const before = await end();
      const e = await accepting(false, () =>
        appendImportEvent(staging.store, {
          user: USER as never,
          tenant: TARGET as never,
          manifest: staged.manifest,
          placeholders: staged.placeholders,
          now: now() as never,
        }).catch((x: unknown) => x),
      );
      expect(e).toBeInstanceOf(ImportRejected);
      expect(e).toMatchObject({
        reason: "replay_failed",
        seq: c,
        kind: "pending_deletion_placeholder",
      });
      expect(await end()).toBe(before);
    },
    T,
  );

  it(
    "cancelled after a segment holding its placeholders, not covered: refused at the import's event, nothing appended",
    async () => {
      const c = await confirmDiary();
      const first = await exported();
      await cancelDiary();
      const second = await exported({ after: manifest(first).upto });
      const staged = await imported([...first, ...second]);
      expect(staged.placeholders).toEqual([c]);
      const end = async () => (await staging.store.read((tx) => readTail(tx)))?.seq;
      const before = await end();
      const e = await accepting(true, () =>
        appendImportEvent(staging.store, {
          user: USER as never,
          tenant: TARGET as never,
          manifest: staged.manifest,
          placeholders: staged.placeholders,
          now: now() as never,
        }).catch((x: unknown) => x),
      );
      expect(e).toBeInstanceOf(ImportRejected);
      expect(e).toMatchObject({ reason: "replay_failed", seq: c });
      expect(await end()).toBe(before);
    },
    T,
  );
});

describe("an import holding a whole slot's deletion, into an empty tenant", () => {
  // Accepted, it imports pending (slot-deletion-import-pending.test.ts).
  it(
    "pending, its content included, a whole slot's entry not accepted (this version): refused at the import's event, not_in_this_version, nothing appended",
    async () => {
      const c = await confirmDiary();
      const staged = await imported(await exported({ included: true }));
      const end = async () => (await staging.store.read((tx) => readTail(tx)))?.seq;
      const before = await end();
      const e = await accepting(false, () =>
        appendImportEvent(staging.store, {
          user: USER as never,
          tenant: TARGET as never,
          manifest: staged.manifest,
          placeholders: staged.placeholders,
          now: now() as never,
        }).catch((x: unknown) => x),
      );
      expect(e).toBeInstanceOf(ImportNotInThisVersion);
      expect(importContractError(e)).toEqual({
        code: "not_in_this_version",
        reason: "not_implemented",
        seq: c,
      });
      expect(await end()).toBe(before);
    },
    T,
  );

  it(
    "executed, a whole slot's entry not accepted (this version): refused at the import's event, not_in_this_version; the tenant left empty and openable",
    async () => {
      const diary = await diaryId();
      const c = await confirmDiary();
      await executeDiary(diary, c);
      const staged = await imported(await exported());
      const end = async () => (await staging.store.read((tx) => readTail(tx)))?.seq;
      const before = await end();
      const e = await accepting(false, () =>
        appendImportEvent(staging.store, {
          user: USER as never,
          tenant: TARGET as never,
          manifest: staged.manifest,
          placeholders: staged.placeholders,
          now: now() as never,
        }).catch((x: unknown) => x),
      );
      expect(e).toBeInstanceOf(ImportNotInThisVersion);
      expect(importContractError(e)).toEqual({
        code: "not_in_this_version",
        reason: "not_implemented",
        seq: c,
      });
      expect(await end()).toBe(before);
      // The target was never touched: its genesis alone, its anchor empty, it opens.
      const target = await emptyTarget();
      const dir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-import-anchor-"));
      try {
        const anchor = openFileAnchorStore(join(dir, "anchor.json"));
        expect((await target.read((tx) => readTail(tx)))?.seq).toBe(1);
        expect(
          await reconcileDeletionRegistry({ store: target, anchor, tenant: TARGET as never }),
        ).toEqual({
          kind: "agrees",
          corrected: [],
          connections: [],
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    T,
  );

  it(
    "executed, a whole slot's entry accepted (as from the release that opens it): imported; the next opening adds its entry from the log, executed, with its slot and list",
    async () => {
      const diary = await diaryId();
      const c = await confirmDiary();
      await executeDiary(diary, c);
      const staged = await imported(await exported());
      const target = await emptyTarget();
      const dir = mkdtempSync(join(tmpdir(), "saveslot-slot-deletion-import-anchor-"));
      try {
        const anchor = openFileAnchorStore(join(dir, "anchor.json"));
        await accepting(true, async () => {
          const ev = await appendImportEvent(staging.store, {
            user: USER as never,
            tenant: TARGET as never,
            manifest: staged.manifest,
            placeholders: staged.placeholders,
            now: now() as never,
          });
          const r = await runImport({
            target,
            anchor,
            tenant: TARGET as never,
            importId: newImportId(),
            staging: staging.store,
            importSeq: ev.seq,
            importedUpto: ev.importedUpto,
            swap: async () => staging.store,
          });
          expect(r).toMatchObject({ finished: true });
          // No pending deletion: step ⑥ writes no entry.
          expect((await anchor.read(TARGET as never)).deletions).toEqual([]);
          expect(
            await reconcileDeletionRegistry({
              store: staging.store,
              anchor,
              tenant: TARGET as never,
            }),
          ).toMatchObject({
            kind: "agrees",
            corrected: [{ deletion: DEL, step: { kind: "add", state: "executed" } }],
          });
          expect((await anchor.read(TARGET as never)).deletions).toEqual([
            {
              deletion: DEL,
              kind: "slot",
              state: "executed",
              dueAt: DUE,
              confirmedSeq: c,
              sources: [],
              positions: [],
              slotId: diary,
              deletions: [],
            },
          ]);
          expect(
            await reconcileDeletionRegistry({
              store: staging.store,
              anchor,
              tenant: TARGET as never,
            }),
          ).toEqual({ kind: "agrees", corrected: [], connections: [] });
        });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
    T,
  );
});
