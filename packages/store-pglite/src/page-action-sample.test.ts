// Writes made on the page of an Artifact, read by a version that writes none (09-event-format «A
// write made on a page»; decision page-action-source): the sample
// packages/test-backend/fixtures/page-action/ (page-action-sample-make.test.ts), imported. Each
// field's source and level; exported again and replayed; one part deleted, or both, in the grace
// period, cancelled and carried out; refused as evidence; refused by the release before.
//
// The last against 0.6 as published, installed outside the repository in the directory
// SAVESLOT_TEST_PREVIOUS_0_6 names (previous-release.fixture.ts); without it that case is skipped,
// and says so.

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import {
  type AnchorStore,
  appendImportEvent,
  cancelDeletion,
  confirmDeletion,
  createOpsContext,
  executeDeletion,
  importIntoStaging,
  previewDeletion,
  query,
  sources,
  write,
  writeExport,
} from "@fluxvita/saveslot-kernel";
import { openFileAnchorStore } from "@fluxvita/saveslot-kernel/anchor-file";
import { evaluateLog, type LogEntry, timeline } from "@fluxvita/saveslot-reference";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PgliteBackend, type PgliteTenantStore } from "./backend.ts";
import { previousRelease, runPrevious } from "./previous-release.fixture.ts";
import { bodyOf } from "./testing/export-file.fixture.ts";
import { type Named, TENANT, USER } from "./testing/page-action-log.fixture.ts";
import { replaysAsLive } from "./testing/replays-as-live.fixture.ts";
import { openReusable, type ReusableStore } from "./testing/reusable-store.fixture.ts";

const T = 240_000;
const SAMPLE = join(import.meta.dirname, "../../test-backend/fixtures/page-action");
const LINES = gunzipSync(readFileSync(join(SAMPLE, "page.ndjson.gz")))
  .toString("utf8")
  .trimEnd()
  .split("\n");
const NAMED = JSON.parse(readFileSync(join(SAMPLE, "named.json"), "utf8")) as Record<string, Named>;
const named = (name: string): Named => {
  const n = NAMED[name];
  if (n === undefined) throw new Error(`the sample has no write named ${name}`);
  return n;
};
// biome-ignore lint/suspicious/noExplicitAny: results read as JSON
type Any = any;
type Level = "user_stated" | "agent_inferred";

const previous = previousRelease("0.6", "the sample of writes made on a page, imported by 0.6");

let stores: ReusableStore[] = [];
let live: PgliteTenantStore;
let anchor: AnchorStore;
let dir: string;
let minute = 0;
beforeAll(async () => {
  for (const n of ["live", "scratch", "spare"])
    stores.push(await openReusable(`saveslot-page-action-sample-${n}-`));
}, T);
afterAll(async () => {
  for (const s of stores) await s.close();
  stores = [];
}, T);
beforeEach(async () => {
  const s = stores[0] as ReusableStore;
  await s.reset();
  live = s.store;
  minute = 0;
  dir = mkdtempSync(join(tmpdir(), "saveslot-page-action-sample-"));
  anchor = openFileAnchorStore(join(dir, "anchor.json"));
  const staged = await importIntoStaging({ staging: live, body: bodyOf(LINES) });
  await appendImportEvent(live, {
    user: USER as never,
    tenant: TENANT as never,
    manifest: staged.manifest,
    now: now() as never,
  });
}, T);
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const now = (day = "2026-12-10") =>
  new Date(Date.parse(`${day}T08:00:00.000Z`) + ++minute * 60_000).toISOString();
const ctx = () =>
  createOpsContext({
    tenant: TENANT,
    actor: USER,
    trigger: null,
    task: "w",
    visibility: { kind: "all" },
    idempotency_window: 600_000,
    idempotency_key_window: 86_400_000,
    now: now(),
    confirmation: null,
  });
const rows = async (sql: string, params: unknown[] = []): Promise<readonly Any[]> =>
  live.read(async (tx) => (await tx.query<Any>(sql, params as never)).rows);

/** The row of a write as read, with each field's literal result and level. */
async function read(name: string, valid_at?: string): Promise<Any> {
  const r: Any = await query(live, ctx(), {
    table: valid_at === undefined ? "body" : "plans",
    ...(valid_at === undefined ? {} : { valid_at }),
    detail: "detailed",
  } as never);
  return r.rows.find((x: Any) => (x.row ?? x.entity) === named(name).row);
}
/** The row's fields: the value (a quantity's number), its literal result and its level. */
async function fields(name: string, valid_at?: string): Promise<Record<string, unknown[]>> {
  const r = await read(name, valid_at);
  if (r === undefined) return {};
  return Object.fromEntries(
    Object.entries(r.values as Record<string, Any>)
      .filter(([, v]) => v !== null)
      .map(([f, v]) => {
        const d = r.detail.fields[f];
        return [f, [v?.value ?? v, d.literal, d.level]];
      }),
  );
}
/** The source of a write's op at a level: its sequence number and ID. */
async function part(name: string, level: Level, op = 0): Promise<{ seq: number; id: string }> {
  const r = await rows(
    `SELECT s.seq, s.source_id AS id FROM sources s
     JOIN log_content c ON c.seq = s.seq AND c.path = 'target'
     WHERE s.seq > $1 AND s.seq <= $1 + 4 AND s.kind = 'page_action' AND s.level = $2
       AND (c.body::jsonb ->> 'op_index')::int = $3 ORDER BY s.seq LIMIT 1`,
    [named(name).op, level, op],
  );
  return { seq: Number(r[0].seq), id: r[0].id };
}
const MINE = "user_stated";
const PRESET = "agent_inferred";

/** The log replayed from empty, and exported and imported, gives the same tables. */
const same = () =>
  replaysAsLive(live, stores[1] as ReusableStore, stores[2] as ReusableStore, {
    exportedAt: now(),
  });
let handles = 0;
/** The sources confirmed for deletion: the deletion's ID. */
const confirm = async (ids: string[]): Promise<string> => {
  const { binding } = await previewDeletion(live, { sources: ids });
  await confirmDeletion(live, anchor, ctx(), { binding, handle: `dc_${++handles}` });
  return binding.deletion;
};

describe("read", () => {
  it(
    "each field has the level of its own part, with no literal match",
    async () => {
      expect(await fields("weight")).toEqual({
        date: ["2026-11-10", "na", PRESET],
        weight: ["72.4", "na", MINE],
        source: ["manual", "na", PRESET],
      });
      // Written by several operations since; `target_cups` was 5 too, and preset.
      expect(await fields("fives")).toEqual({
        date: ["2026-11-10", "na", PRESET],
        weight: ["72", "na", MINE],
        cups: ["7", "na", MINE],
        target_cups: ["5", "na", PRESET],
      });
      expect(await fields("pressed")).toEqual({
        date: ["2026-11-10", "na", PRESET],
        source: ["button", "na", PRESET],
        cups: ["2", "na", MINE],
        note: ["late", "na", MINE],
      });
      // An ordinary write's are what they were.
      expect(await fields("before")).toEqual({
        date: ["2026-11-09", "hit", MINE],
        weight: ["73", "hit", MINE],
      });
    },
    T,
  );

  it(
    "a preset field that did not change: no preset part, and only the head names it",
    async () => {
      const { op } = named("preset unchanged");
      const got = await rows(
        "SELECT seq, path, body FROM log_content WHERE seq BETWEEN $1 AND $2 AND path IN ('ops/0/noop', 'target') ORDER BY seq, path",
        [op, op + 2],
      );
      expect(got.map((x) => [Number(x.seq) - op, x.path])).toEqual([
        [0, "ops/0/noop"],
        [1, "target"],
        [2, "target"],
      ]);
      const [part] = await rows(
        "SELECT body FROM log_content WHERE seq = $1 AND path = 'request'",
        [op + 1],
      );
      expect(JSON.parse(part.body)).toMatchObject({ set: { cups: "2" } });
      expect(part.body).not.toContain("source");
    },
    T,
  );

  it(
    "a state table's stretches, those of the page among the others",
    async () => {
      expect(await fields("plan", "2026-10-15")).toEqual({
        goal: ["walk", "hit", MINE],
        by: ["me", "hit", MINE],
      });
      expect(await fields("plan", "2026-11-15")).toEqual({
        goal: ["swim", "na", MINE],
        by: ["page", "na", PRESET],
      });
      expect(await fields("plan", "2026-11-25")).toEqual({
        goal: ["run", "hit", MINE],
        by: ["page", "na", PRESET],
      });
    },
    T,
  );

  it(
    "written back by an undo: the level it was given with; undone on the page: the value before",
    async () => {
      expect((await fields("written back"))["cups"]).toEqual(["4", "na", MINE]);
      expect((await fields("to change"))["cups"]).toEqual(["9", "hit", MINE]);
    },
    T,
  );

  it(
    "with a corroboration beside it: the higher of the two levels, and the literal match of both",
    async () => {
      expect((await fields("corroborated"))["note"]).toEqual(["slept well", "hit", MINE]);
    },
    T,
  );

  it(
    "a candidate and a write awaiting confirmation: their values are not in effect",
    async () => {
      expect((await fields("contested"))["cups"]).toEqual(["2", "hit", MINE]);
      expect((await fields("steady", "2026-11-15"))["goal"]).toEqual(["jog", "hit", MINE]);
      expect(
        (await rows("SELECT type FROM pending_items WHERE state = 'open' ORDER BY type")).map(
          (x) => x.type,
        ),
      ).toEqual(["awaiting_confirmation", "conflict"]);
    },
    T,
  );

  it(
    "a source of a page: its kind, its level, its request as the text, found by a word of it",
    async () => {
      const { id } = await part("weight", MINE);
      const got: Any = await sources(live, ctx(), { mode: "get", id } as never);
      expect({ kind: got.kind, level: got.level, request: JSON.parse(got.text) }).toEqual({
        kind: "page_action",
        level: MINE,
        request: {
          intent: "insert",
          table: "body",
          set: { weight: { value: "72.4", unit: "kg" } },
        },
      });
      const listed: Any = await sources(live, ctx(), {
        mode: "list",
        kind: "page_action",
      } as never);
      const all = await rows("SELECT count(*)::int AS n FROM sources WHERE kind = 'page_action'");
      expect(listed.total).toBe(all[0].n);
      const found: Any = await sources(live, ctx(), { mode: "search", q: "slept well" } as never);
      expect(found.sources.map((x: Any) => x.kind).sort()).toEqual(["agent_note", "page_action"]);
    },
    T,
  );
});

describe("the log", () => {
  it(
    "exported again: its events byte for byte; replayed, exported and imported to the same tables",
    async () => {
      const out: string[] = [];
      await live.read((tx) =>
        writeExport(tx, { exportedAt: now() as never }, async (l) => {
          out.push(l.replace(/\n$/, ""));
        }),
      );
      expect(out.slice(1, LINES.length)).toEqual(LINES.slice(1));
      expect(JSON.parse(out[0] as string).event_format).toBe(5);
      await replaysAsLive(live, stores[1] as ReusableStore, stores[2] as ReusableStore, {
        exportedAt: now(),
      });
    },
    T,
  );

  it(
    "a manifest that says a lower event format than its events need is refused",
    async () => {
      const s = stores[1] as ReusableStore;
      await s.reset();
      const low = [
        JSON.stringify({ ...JSON.parse(LINES[0] as string), event_format: 4 }),
        ...LINES.slice(1),
      ];
      await expect(importIntoStaging({ staging: s.store, body: bodyOf(low) })).rejects.toThrow();
    },
    T,
  );
});

describe("as evidence", () => {
  const insert = (evidence: object) =>
    write(live, ctx(), {
      sv: 1,
      evidence: [evidence],
      ops: [{ intent: "insert", table: "body", set: { date: "2026-11-20" } }],
    } as never);
  it(
    "a source_ref to it, and a segment of its kind, are refused",
    async () => {
      const { id } = await part("weight", MINE);
      await expect(insert({ kind: "source_ref", id })).rejects.toMatchObject({
        code: "invalid_argument",
        detail: { reason: "malformed" },
      });
      await expect(insert({ kind: "page_action", text: "x" })).rejects.toMatchObject({
        code: "invalid_argument",
      });
    },
    T,
  );
});

describe("deleted", () => {
  /** The blocks of the sample's events still holding content, but for those named. */
  const held = async () =>
    (
      await rows(
        "SELECT seq || ' ' || path AS at FROM log_content WHERE seq < $1 AND body IS NOT NULL ORDER BY seq, path",
        [LINES.length],
      )
    ).map((x) => x.at as string);
  /** Which part goes, what the row then reads, and the blocks carrying it out clears. */
  const CASES: Record<
    string,
    {
      readonly of: string;
      readonly parts: readonly [Level, number][];
      readonly at?: string;
      readonly after: Record<string, unknown[]>;
      /** The cleared blocks beside the head's keys and the part's own `request`: event after the head, path. */
      readonly cleared: readonly [number, string][];
    }
  > = {
    "the person's part: the preset values stay": {
      of: "weight",
      parts: [[MINE, 0]],
      after: { date: ["2026-11-10", "na", PRESET], source: ["manual", "na", PRESET] },
      cleared: [
        [0, "ops/0/set/f2"],
        [3, "fields/f2/0"],
      ],
    },
    "the preset part, which gave the required field: the row goes": {
      of: "weight",
      parts: [[PRESET, 0]],
      after: {},
      cleared: [
        [0, "ops/0/set/f1"],
        [0, "ops/0/set/f3"],
        [3, "fields/f1/0"],
        [3, "fields/f3/0"],
      ],
    },
    "both parts: the row goes": {
      of: "weight",
      parts: [
        [MINE, 0],
        [PRESET, 0],
      ],
      after: {},
      cleared: [
        [0, "ops/0/set/f1"],
        [0, "ops/0/set/f2"],
        [0, "ops/0/set/f3"],
        [3, "fields/f1/0"],
        [3, "fields/f2/0"],
        [3, "fields/f3/0"],
      ],
    },
    "one op's part: the other op of the request keeps its value": {
      of: "two ops",
      parts: [[MINE, 0]],
      after: {
        date: ["2026-11-10", "na", PRESET],
        cups: ["7", "na", MINE],
        target_cups: ["5", "na", PRESET],
      },
      cleared: [
        [0, "ops/0/set/f2"],
        [3, "fields/f2/0"],
      ],
    },
    // The page gave neither a start nor an end: `ops/0/valid` is the default and stays.
    "the person's part on a state table: its stretch gives way, the preset one stays": {
      of: "plan on the page",
      parts: [[MINE, 0]],
      at: "2026-11-15",
      after: { goal: ["walk", "hit", MINE], by: ["page", "na", PRESET] },
      cleared: [
        [0, "ops/0/set/f1"],
        [3, "fields/f1/0"],
        [3, "span/f1/0"],
      ],
    },
    "the preset part on a state table: the person's stretch stays": {
      of: "plan on the page",
      parts: [[PRESET, 0]],
      at: "2026-11-15",
      after: { goal: ["swim", "na", MINE], by: ["me", "hit", MINE] },
      cleared: [
        [0, "ops/0/set/f2"],
        [3, "fields/f2/0"],
        [3, "span/f2/0"],
      ],
    },
  };

  it.each(Object.entries(CASES))(
    "%s, in the grace period and cancelled",
    async (_, c) => {
      const before = await fields(c.of, c.at);
      const all = await held();
      const ids = await Promise.all(c.parts.map(async ([l, op]) => (await part(c.of, l, op)).id));
      const deletion = await confirm(ids);
      expect(await fields(c.of, c.at)).toEqual(c.after);
      await same();
      await cancelDeletion(live, anchor, ctx(), {
        id: deletion,
        request: { content: JSON.stringify({ id: deletion, decision: "cancel" }) },
      });
      expect(await fields(c.of, c.at)).toEqual(before);
      expect(await held()).toEqual(all);
      await same();
    },
    T,
  );

  it.each(Object.entries(CASES))(
    "%s, carried out",
    async (_, c) => {
      const all = await held();
      const op = named(c.of).op;
      const gone = await Promise.all(c.parts.map(([l, i]) => part(c.of, l, i)));
      const id = await confirm(gone.map((x) => x.id));
      await executeDeletion(live, anchor, {
        tenant: TENANT as never,
        id,
        now: now("2026-12-20"),
      } as never);
      expect(await fields(c.of, c.at)).toEqual(c.after);
      const left = new Set(await held());
      const cleared = all.filter((x) => !left.has(x));
      expect(cleared.filter((x) => !/ (task|request_key|idempotency)$/.test(x)).sort()).toEqual(
        [
          // A field's check and its sources go with its value.
          ...c.cleared
            .flatMap(([k, path]) =>
              path.startsWith("fields/")
                ? ["fields", "literal", "sources"].map(
                    (b) => [k, path.replace("fields", b)] as const,
                  )
                : [[k, path] as const],
            )
            .map(([k, path]) => `${op + k} ${path}`),
          ...gone.map((x) => `${x.seq} request`),
        ].sort(),
      );
      await same();
    },
    T,
  );
});

describe("against the reference evaluator", () => {
  // The entity written on the page: its three writes as the reference takes them, the page's with
  // a source for each part and, giving no start or end, none for its interval.
  const op = (name: string) => named(name).op as never;
  const write_ = (
    name: string,
    from: object | undefined,
    seen: string | undefined,
    set: Record<string, [string, string]>,
  ) => ({
    kind: "write",
    op: op(name),
    event: named(name).op + (name === "plan on the page" ? 3 : 2),
    ...(seen !== undefined ? { seen: op(seen) } : {}),
    now: "2026-11-10",
    // Without a start or an end the log has no `valid_sources`, said here as none: left out, the
    // reference takes all the write's evidence.
    ...(from !== undefined
      ? { valid: { from, to: { mode: "next_change" } } }
      : { validSources: [] }),
    fields: Object.fromEntries(
      Object.entries(set).map(([f, [value, source]]) => [f, { value, sources: [source] }]),
    ),
  });
  const given = (value: string) => ({ mode: "given", value });
  const LOG = [
    write_("plan", given("2026-10-01"), undefined, { f1: ["walk", "S1"], f2: ["me", "S1"] }),
    write_("plan later", given("2026-11-20"), "plan", { f1: ["run", "S2"] }),
    write_("plan on the page", undefined, "plan later", {
      f1: ["swim", "MINE"],
      f2: ["page", "PRESET"],
    }),
  ] as unknown as LogEntry[];

  it.each<[string, Level | undefined]>([
    ["nothing deleted", undefined],
    ["the person's part deleted", MINE],
    ["the preset part deleted", PRESET],
  ])(
    "%s: the same values on every day",
    async (_, level) => {
      if (level !== undefined) await confirm([(await part("plan on the page", level)).id]);
      const deleted = {
        kind: "deletion",
        op: LINES.length + 10,
        id: "D",
        sources: [level === MINE ? "MINE" : "PRESET"],
      } as unknown as LogEntry;
      const ref = evaluateLog(
        { kind: "state", required: ["f1" as never] },
        level === undefined ? LOG : [...LOG, deleted],
      ).final;
      const got: Record<string, string[]> = { goal: [], by: [] };
      const days = ["2026-10-01", "2026-11-09", "2026-11-10", "2026-11-19", "2026-11-20"];
      for (const day of days) {
        const values = (await read("plan", day)).values;
        for (const f of ["goal", "by"]) got[f]?.push(values[f]);
      }
      expect(got).toEqual({
        goal: days.map((x) => at(timeline(ref, "f1" as never), x)),
        by: days.map((x) => at(timeline(ref, "f2" as never), x)),
      });
    },
    T,
  );
  /** The value on a day in the reference's `[from, to) "value"` lines. */
  const at = (lines: readonly string[], day: string): string | undefined => {
    for (const l of lines) {
      const m = /^\[(\S+), (\S+)\) "(.*?)"/.exec(l);
      if (m === null) throw new Error(`not a stretch: ${l}`);
      if ((m[1] as string) <= day && (m[2] === "inf" || day < (m[2] as string))) return m[3];
    }
    return undefined;
  };
});

describe("another deletion on the row, while one part of a write is held", () => {
  // The part left had its end at the next change, 2026-11-20: with that change deleted, it goes on.
  it(
    "the end the other part had is resolved again",
    async () => {
      await confirm([(await part("plan on the page", PRESET)).id]);
      expect((await fields("plan", "2026-11-25"))["goal"]?.[0]).toBe("run");
      const [later] = await rows("SELECT source_id AS id FROM sources WHERE seq = $1", [
        named("plan later").op + 1,
      ]);
      await confirm([later.id]);
      expect(await fields("plan", "2026-11-25")).toEqual({
        goal: ["swim", "na", MINE],
        by: ["me", "hit", MINE],
      });
      await same();
    },
    T,
  );
});

/** Imports the file at FILE into an empty store, and says what refused it and what is left. */
const IMPORT = `
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { importIntoStaging } = await import(process.env.KERNEL);
const { PgliteBackend } = await import(process.env.PGLITE);
const dir = mkdtempSync(join(tmpdir(), "previous-page-action-"));
const store = await new PgliteBackend().open({ kind: "pglite", dir: join(dir, "t") }, { create: true });
let refused = null;
try {
  await importIntoStaging({ staging: store, body: (async function* () { yield readFileSync(process.env.FILE); })() });
} catch (e) { refused = { code: e.code ?? null, reason: e.reason ?? null, detail: e.detail ?? null, message: String(e.message) }; }
const events = Number((await store.read((tx) => tx.query("SELECT count(*) AS n FROM log_events"))).rows[0].n);
await store.close();
rmSync(dir, { recursive: true, force: true });
process.stdout.write(JSON.stringify({ refused, events }));
`;
const OPEN = `
const { PgliteBackend } = await import(process.env.PGLITE);
let refused = null;
try { await (await new PgliteBackend().open({ kind: "pglite", dir: process.env.DIR })).close(); }
catch (e) { refused = { code: e.code ?? null, message: String(e.message) }; }
process.stdout.write(JSON.stringify({ refused }));
`;

describe.skipIf(previous === undefined)("0.6 as published", () => {
  const script = (text: string): string => {
    const at = join(dir, "script.mjs");
    writeFileSync(at, text);
    return at;
  };
  it(
    "refuses the sample at its manifest, taking no event",
    async () => {
      const file = join(dir, "page.ndjson");
      writeFileSync(file, `${LINES.join("\n")}\n`);
      const r: Any = await runPrevious(previous as string, "0.6", script(IMPORT), { FILE: file });
      expect(r.events).toBe(0);
      expect(r.refused.reason).toBe("unsupported_format");
      expect(r.refused.message).toContain("event format 1 to 4");
    },
    T,
  );
  it(
    "refuses to open a store of this version",
    async () => {
      const at = join(dir, "store");
      // PgliteBackend itself: in the run on PostgreSQL the tests' backend is PostgreSQL.
      await (await new PgliteBackend().open({ kind: "pglite", dir: at }, { create: true })).close();
      const r: Any = await runPrevious(previous as string, "0.6", script(OPEN), { DIR: at });
      expect(r.refused?.code).toBe("format_too_new");
    },
    T,
  );
});
