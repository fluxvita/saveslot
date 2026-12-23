// The event format an export says when it holds an event of a whole slot's deletion (09-event-format
// §8 `event_format`): 4 at least, though a lower version covers those events, so that 0.4 and 0.5
// refuse the file at its manifest. 0.5 replays such events, but its deletion register takes no entry
// of a whole slot: the tenant imported did not open, or its register was never reconciled again.
// Each segment is judged by itself, any other export says what it said before, and a file that says
// less is still imported.
//
// Against 0.5 as published, installed outside the repository in the directory
// SAVESLOT_TEST_PREVIOUS_0_5 names (previous-release.fixture.ts); without it those cases are skipped,
// and say so; with SAVESLOT_TEST_PREVIOUS_REQUIRED=1 its absence is an error. Fictional names.

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type AnchorStore,
  cancelDeletion,
  cancelSlotDeletion,
  confirmDeletion,
  confirmSlotDeletion,
  createOpsContext,
  createTenant,
  executeDeletion,
  executeSlotDeletion,
  importIntoStaging,
  previewDeletion,
  previewSlotDeletion,
  readTail,
  schemaDraft,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { previousRelease, runPrevious } from "./previous-release.fixture.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 180_000;
const TENANT = `tn_${"6".repeat(26)}`;
const USER = `u_${"3".repeat(26)}`;
// biome-ignore lint/suspicious/noExplicitAny: manifests and receipts read loosely in a test
type Any = any;

const previous = previousRelease("0.5", "an export with a whole slot's deletion, imported by 0.5");

let live: ReusableStore;
let target: ReusableStore;
let dir: string;
let anchor: AnchorStore;
let minute = 0;
const now = () => `2026-12-01T09:${String(++minute).padStart(2, "0")}:00.000Z`;
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "tidy",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });

beforeAll(async () => {
  live = await openReusable("saveslot-export-whole-slot-format-live-");
  target = await openReusable("saveslot-export-whole-slot-format-target-");
}, T);
afterAll(async () => {
  await live?.close();
  await target?.close();
}, T);
beforeEach(async () => {
  await live.reset();
  await target.reset();
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-export-whole-slot-format-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  await createTenant(live.store, ctx());
  for (const [slot, name] of [
    ["diary", "notes"],
    ["home", "lunches"],
  ] as const) {
    await schemaDraft(live.store, ctx(), {
      document: {
        slot,
        base_version: null,
        timezone: "UTC",
        tables: [
          {
            name,
            kind: "base",
            description: `one row per ${name}`,
            time: { type: "none" },
            fields: [{ name: "what", type: "text", required: true, description: "what it was" }],
          },
        ],
      },
    });
    await write(live.store, ctx(), {
      sv: 1,
      ops: [{ intent: "insert", table: `${slot}.${name}`, set: { what: `tea, for ${slot}` } }],
    });
  }
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const end = async () => (await live.store.read((tx) => readTail(tx)))?.seq ?? 0;
/** The diary confirmed for deletion whole: the deletion's ID. */
const whole = async (): Promise<string> => {
  const [slot] = (
    await live.store.read((tx) =>
      tx.query<{ id: string }>("SELECT id FROM slots WHERE name = 'diary'"),
    )
  ).rows;
  const { binding } = await previewSlotDeletion(live.store, ctx(), { slot_id: slot?.id as string });
  const r = await confirmSlotDeletion(live.store, anchor, ctx(), { binding, handle: "dc_diary" });
  return (r as Any).deletion.id;
};
const withdraw = (deletion: string) => cancelSlotDeletion(live.store, anchor, ctx(), { deletion });
const carryOut = (id: string) =>
  executeSlotDeletion(live.store, anchor, { tenant: TENANT as never, id, now: now() } as never);

/** The live tenant's export: its lines, the manifest first. */
async function exported(
  o: { readonly afterSeq?: number; readonly includePendingDeletion?: boolean } = {},
): Promise<string[]> {
  const lines: string[] = [];
  await live.store.read((tx) =>
    writeExport(tx, { exportedAt: now() as never, ...o } as never, async (l) => {
      lines.push(l.replace(/\n$/, ""));
    }),
  );
  return lines;
}
const manifestOf = (lines: readonly string[]) => JSON.parse(lines[0] as string) as Any;

/** What a file may hold of a whole slot's deletion: the export after it, and its format (§8). */
const FILES: Readonly<Record<string, { format: 1 | 2; make: () => Promise<string[]> }>> = {
  "pending, as placeholders": {
    format: 2,
    make: async () => {
      await whole();
      return exported();
    },
  },
  "pending, with its content": {
    format: 1,
    make: async () => {
      await whole();
      return exported({ includePendingDeletion: true });
    },
  },
  withdrawn: {
    format: 1,
    make: async () => {
      await withdraw(await whole());
      return exported();
    },
  },
  "carried out": {
    format: 2,
    make: async () => {
      await carryOut(await whole());
      return exported();
    },
  },
};

describe("the event format of an export with a whole slot's deletion", () => {
  it.each(Object.entries(FILES))(
    "%s: 4, and imported here, also when the file says 2",
    async (_, { format, make }) => {
      const lines = await make();
      const m = manifestOf(lines);
      expect([m.event_format, m.saveslot_export]).toEqual([4, format]);
      await importIntoStaging({ staging: target.store, body: bodyOf(lines, 999) });
      await target.reset();
      // As a build before this rule wrote it: the version that covers its events.
      const older = [JSON.stringify({ ...m, event_format: 2 }), ...lines.slice(1)];
      const r = await importIntoStaging({ staging: target.store, body: bodyOf(older, 999) });
      expect(r.manifest.event_format).toBe(2);
    },
    T,
  );

  it(
    "each segment by its own events: 1 before the confirmation, 4 with any of the three, 1 after them",
    async () => {
      expect(manifestOf(await exported()).event_format).toBe(1);
      const first = await end();
      const id = await whole();
      expect(manifestOf(await exported({ afterSeq: first })).event_format).toBe(4);
      const confirmed = await end();
      await withdraw(id);
      expect(manifestOf(await exported({ afterSeq: confirmed })).event_format).toBe(4);
      const again = await whole();
      const pending = await end();
      await carryOut(again);
      expect(manifestOf(await exported({ afterSeq: pending })).event_format).toBe(4);
      const done = await end();
      await write(live.store, ctx(), {
        sv: 1,
        ops: [{ intent: "insert", table: "home.lunches", set: { what: "soup at noon" } }],
      });
      const last = manifestOf(await exported({ afterSeq: done }));
      // It lists the deletion, whose events the segments before it hold.
      expect([last.event_format, last.slot_deletions.length]).toEqual([1, 1]);
    },
    T,
  );
});

describe("the event format of an export with deletions by source data only", () => {
  /** A row written with evidence, whose source is confirmed for deletion: the deletion's ID. */
  const bySource = async (said: string): Promise<string> => {
    await write(live.store, ctx(), {
      sv: 1,
      evidence: [{ kind: "user_message", text: said }],
      ops: [{ intent: "insert", table: "home.lunches", set: { what: said } }],
    });
    const [source] = (
      await live.store.read((tx) =>
        tx.query<{ id: string }>("SELECT source_id AS id FROM sources ORDER BY seq DESC LIMIT 1"),
      )
    ).rows;
    const { binding } = await previewDeletion(live.store, { sources: [source?.id as string] });
    const r = await confirmDeletion(live.store, anchor, ctx(), { binding, handle: `dc_${said}` });
    return r.deletion.id;
  };

  it(
    "pending, withdrawn or carried out: not raised, so that 0.5 still takes the file",
    async () => {
      const formats = async () => [
        manifestOf(await exported()).event_format,
        manifestOf(await exported({ includePendingDeletion: true })).event_format,
      ];
      const none = await formats();
      await bySource("soup at noon");
      expect(await formats()).toEqual(none);
      const id = await bySource("rice at one");
      await cancelDeletion(live.store, anchor, ctx(), { id, request: { content: "cancel" } });
      expect(await formats()).toEqual(none);
      await executeDeletion(live.store, anchor, {
        tenant: TENANT as never,
        id: await bySource("noodles at two"),
        now: now(),
      } as never);
      expect(await formats()).toEqual(none);
      expect(none).toEqual([1, 1]);
    },
    T,
  );
});

describe("an export continued around a whole slot's confirmation, the deletion pending", () => {
  const lunch = (what: string) =>
    write(live.store, ctx(), {
      sv: 1,
      ops: [{ intent: "insert", table: "home.lunches", set: { what } }],
    });
  const uptoOf = (lines: readonly string[]) => manifestOf(lines).upto as number;
  const eventsOf = (lines: readonly string[]) =>
    lines.slice(1).map((l) => JSON.parse(l).h as { seq: number; type: string });
  const listedIn = (lines: readonly string[]) =>
    ((manifestOf(lines).slot_deletions ?? []) as Any[]).map((d) => d.state);
  /** The segments imported together: the slots there after. */
  const imported = async (...segments: readonly (readonly string[])[]) => {
    await target.reset();
    const r = await importIntoStaging({
      staging: target.store,
      body: bodyOf(segments.flat(), 999),
    });
    expect(r.manifest.upto).toBe(uptoOf(segments.at(-1) as string[]));
    const slots = await target.store.read((tx) =>
      tx.query<{ name: string }>("SELECT name FROM slots ORDER BY name"),
    );
    return slots.rows.map((x) => x.name);
  };

  it(
    "the confirmation the last event of the first segment: the next lists no deletion, and both are imported",
    async () => {
      await whole();
      const first = await exported();
      expect(eventsOf(first).at(-1)?.type).toBe("deletion.confirmed");
      expect(listedIn(first)).toEqual(["pending"]);
      await lunch("soup at noon");
      const second = await exported({ afterSeq: uptoOf(first) });
      expect(eventsOf(second)[0]?.seq).toBe(uptoOf(first) + 1);
      expect(listedIn(second)).toEqual([]);
      expect(await imported(first, second)).toEqual(["home"]);
      // A third from the second's end, and one with no event.
      await lunch("rice at one");
      const third = await exported({ afterSeq: uptoOf(second) });
      const none = await exported({ afterSeq: uptoOf(third) });
      expect([listedIn(third), listedIn(none), eventsOf(none)]).toEqual([[], [], []]);
      expect(await imported(first, second, third, none)).toEqual(["home"]);
    },
    T,
  );

  it(
    "the confirmation the first event of the second segment: listed, and both are imported",
    async () => {
      const first = await exported();
      await whole();
      const second = await exported({ afterSeq: uptoOf(first) });
      expect(eventsOf(second)[0]).toMatchObject({
        seq: uptoOf(first) + 1,
        type: "deletion.confirmed",
      });
      // The confirmation's own task, summary and request key are placeholders of it (§5.9).
      expect(listedIn(second)).toEqual(["pending"]);
      // The slot's content is in the first segment, taken before: not applied all the same.
      expect(await imported(first, second)).toEqual(["home"]);
    },
    T,
  );

  it(
    "the slot's last row the first event of the second segment: listed, and both are imported",
    async () => {
      const first = await exported();
      await write(live.store, ctx(), {
        sv: 1,
        ops: [{ intent: "insert", table: "diary.notes", set: { what: "a walk" } }],
      });
      await whole();
      const second = await exported({ afterSeq: uptoOf(first) });
      expect(listedIn(second)).toEqual(["pending"]);
      expect(await imported(first, second)).toEqual(["home"]);
    },
    T,
  );
});

/** 0.5's kernel taking `FILE` into an empty storage: what it says, and the events left there. */
const IMPORT = `
import { readFileSync } from "node:fs";
const [kernel, store] = await Promise.all([import(process.env.KERNEL), import(process.env.PGLITE)]);
const s = await new store.PgliteBackend().open({ kind: "pglite", dir: process.env.DIR }, { create: true });
let out;
try {
  await kernel.importIntoStaging({
    staging: s,
    body: (async function* () { yield new Uint8Array(readFileSync(process.env.FILE)); })(),
  });
  out = { taken: true };
} catch (e) {
  out = { reason: e.reason, kind: e.kind, message: e.message };
}
const r = await s.read((tx) => tx.query("SELECT count(*)::int AS n FROM log_events"));
await s.close();
process.stdout.write(JSON.stringify({ ...out, events: r.rows[0].n }));
`;

describe.skipIf(previous === undefined)("0.5 and an export with a whole slot's deletion", () => {
  const taking = async (lines: readonly string[], name: string): Promise<Any> => {
    const script = join(dir, "import.mjs");
    const file = join(dir, `${name}.ndjson`);
    writeFileSync(script, IMPORT);
    writeFileSync(file, `${lines.join("\n")}\n`);
    return runPrevious(previous as string, "0.5", script, { FILE: file, DIR: join(dir, name) });
  };

  it(
    "an export without one: taken",
    async () => {
      const r = await taking(await exported(), "none");
      expect(r.taken).toBe(true);
      expect(r.events).toBeGreaterThan(0);
    },
    T,
  );

  it.each(Object.entries(FILES))(
    "%s: refused at the manifest as a newer version's, nothing applied",
    async (_, { make }) => {
      const r = await taking(await make(), "whole");
      expect(r).toMatchObject({ reason: "unsupported_format", kind: "newer_version", events: 0 });
    },
    T,
  );
});
