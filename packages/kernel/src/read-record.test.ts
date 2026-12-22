// K10 and the web viewer's session (13-web-viewer/02-sessions §1): a read is recorded through
// `keepRead` alone (ops/flush-reads.ts), which leaves out the reads of a caller whose context says
// they are not recorded (`reads_unrecorded`). So that this one check covers every read, new ones
// included, this scans the kernel's non-test source for anything else that writes the read record:
// a statement writing `read_log`, `read_log_rows` or `last_read`, a call of the functions that do
// (`writeReads`, `flushBuffer`), a read put in the read buffer (`.record(`), or a write in the read
// records' own transaction (`.recordReads(`). Each is allowed only where the list says, as many
// times as it says: a read op that recorded its read another way would add one, and fail here.

import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { type ReadEntry, readBufferOf } from "./audit/index.ts";
import { createOpsContext, type OpsContext } from "./ops/context.ts";
import { keepRead, keepReads } from "./ops/flush-reads.ts";
import type { TenantStore } from "./store/ports.ts";

const SRC = import.meta.dirname;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return sources(p);
    // Test code and test fixtures are not kernel code.
    return e.name.endsWith(".ts") && !e.name.endsWith(".test.ts") && !e.name.endsWith(".fixture.ts")
      ? [p]
      : [];
  });
}

/** The text without comments (string contents stay: the statements are in strings). */
function code(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/\/\/[^\n]*/g, "");
}

/** What writes the read record. A deletion of its rows (a deletion, the pruning) writes none. */
const WRITES: readonly [string, RegExp][] = [
  ["INSERT read record", /\bINSERT\s+INTO\s+(?:read_log|read_log_rows|last_read)\b/gi],
  ["UPDATE read record", /\bUPDATE\s+(?:read_log|read_log_rows|last_read)\b/gi],
  ["writeReads", /\bwriteReads\s*\(/g],
  ["flushBuffer", /\bflushBuffer\s*\(/g],
  ["buffer.record", /\.\s*record\s*\(/g],
  ["recordReads", /\.\s*recordReads\s*\(/g],
  ["writeKeptReads", /\bwriteKeptReads\s*\(/g],
  ["buffer.restore", /\.\s*restore\s*\(/g],
];

/**
 * Where each may be, by label, counted, and why.
 * - audit/reads.ts: the statements, and the functions' own definitions; `flushBuffer` takes the
 *   buffer's entries, writes them with `writeKeptReads` and, when that fails, puts them back
 *   (`restore`).
 * - ops/flush-reads.ts: `keepReads` (the buffer's `record`, or the store's `recordReads`);
 *   `writeBufferedReads`, the buffer written before a write (`flushBuffer`, and `restore` when it
 *   fails); `writeEachApart`, the buffer written one entry at a time (`writeKeptReads`, and the rest
 *   put back with `restore` when one fails); and `flushRequest`, which both `flushReads` and the
 *   flush at the buffer's bound (`flushAtBound`) run (`flushBuffer`, and `restore` when it fails).
 *   Each of these writes entries `keepReads` kept, never a read of its own.
 * - audit/activity-seen.ts: its `recordReads` writes `activity_last_seen` only, the moment a
 *   principal last called `activity`, which is not a read record (K10).
 * - apply/apply.ts: a whole slot's deletion carried out rewrites the shape of the reads it keeps
 *   (`purgeReads`), records that exist already, of every caller; no read is recorded there, so the
 *   web session's flag has no part in it.
 */
const ALLOWED: Record<string, Record<string, number>> = {
  "audit/reads.ts": {
    "INSERT read record": 3,
    writeReads: 2,
    flushBuffer: 1,
    writeKeptReads: 2,
    "buffer.restore": 1,
  },
  "ops/flush-reads.ts": {
    writeReads: 1,
    flushBuffer: 2,
    "buffer.record": 1,
    recordReads: 1,
    writeKeptReads: 1,
    "buffer.restore": 3,
  },
  "audit/activity-seen.ts": { recordReads: 1 },
  "apply/apply.ts": { "UPDATE read record": 1 },
};

describe("K10: the read record is written through keepRead and the flush alone", () => {
  const files = sources(SRC);

  it("scans the kernel's source (a guard against scanning nothing)", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(files.some((f) => relative(SRC, f) === "ops/read.ts")).toBe(true);
  });

  it("writes the read record only where the list says, as many times as it says", () => {
    const found: Record<string, Record<string, number>> = {};
    for (const f of files) {
      const text = code(readFileSync(f, "utf8"));
      for (const [label, re] of WRITES) {
        const n = [...text.matchAll(re)].length;
        if (n === 0) continue;
        const file = relative(SRC, f);
        found[file] = { ...found[file], [label]: n };
      }
    }
    expect(found).toEqual(ALLOWED);
  });

  it("the patterns see what they are for", () => {
    const hits = (text: string) =>
      WRITES.filter(([, re]) => [...code(text).matchAll(re)].length > 0).map(([l]) => l);
    expect(hits("readBufferOf(store).record(entry);")).toEqual(["buffer.record"]);
    expect(hits("buffer\n  .record(e)")).toEqual(["buffer.record"]);
    expect(hits("await store.recordReads((tx) => x(tx));")).toEqual(["recordReads"]);
    expect(hits("await writeReads(tx, [e]);")).toEqual(["writeReads"]);
    expect(hits("await flushBuffer(tx, buffer);")).toEqual(["flushBuffer"]);
    expect(hits("tx.query(`insert into last_read (actor) VALUES ($1)`)")).toEqual([
      "INSERT read record",
    ]);
    expect(hits('tx.query("UPDATE read_log SET at = $1")')).toEqual(["UPDATE read record"]);
    expect(hits('tx.query("INSERT INTO read_log_rows (read_id) VALUES ($1)")')).toEqual([
      "INSERT read record",
    ]);
    // Not writes of it.
    expect(hits('tx.query("DELETE FROM read_log WHERE read_id = $1")')).toEqual([]);
    expect(hits('tx.query("SELECT pos FROM read_log WHERE n = $1")')).toEqual([]);
    expect(hits("buffer.lastRead(q); // buffer.record(e)")).toEqual([]);
    expect(hits("store.recordReads === undefined")).toEqual([]);
  });
});

describe("keepRead and a caller whose reads are not recorded", () => {
  const entry = {
    read: "rd_x",
    actor: "u_x",
    lastRead: [],
    rows: [],
    coarse: [],
  } as never as ReadEntry;

  /** A whole context, as every caller of keepRead gives one: a user's, the flag set or not. */
  const ctxOf = (unrecorded: boolean): OpsContext =>
    createOpsContext({
      tenant: `tn_${"1".repeat(26)}`,
      actor: `u_${"2".repeat(26)}`,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_window: 0,
      idempotency_key_window: 0,
      now: "2026-12-22T00:00:00.000Z",
      confirmation: null,
      ...(unrecorded ? { reads_unrecorded: true as const } : {}),
    });

  it("a store with recordReads: written for a caller, not for reads_unrecorded", async () => {
    let written = 0;
    const store = {
      recordReads: async () => {
        written++;
      },
    } as never as TenantStore;
    await keepRead(store, ctxOf(true), entry);
    await keepReads(store, ctxOf(true), [entry, entry]);
    expect(written).toBe(0);
    await keepRead(store, ctxOf(false), entry);
    expect(written).toBe(1);
  });

  it("a store without: buffered for a caller, not for reads_unrecorded", async () => {
    const store = {} as never as TenantStore;
    await keepRead(store, ctxOf(true), entry);
    await keepReads(store, ctxOf(true), [entry]);
    expect(readBufferOf(store).size).toBe(0);
    await keepRead(store, ctxOf(false), entry);
    expect(readBufferOf(store).size).toBe(1);
  });
});
