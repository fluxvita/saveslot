// A migration's build state in a real store (03-data-model/08-schema-migration «构建状态», «追平»,
// «重试的上限计的是没有进展的次数»; 02-architecture §8 `migration_builds`, `migration_build_rows`):
// progress committed with a batch, rows marked to convert again only at or before it, the begin
// marks counted, given back and noted. Fictional IDs.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOpsContext, createTenant } from "@fluxvita/saveslot-kernel";
import { buildState as b } from "@fluxvita/saveslot-kernel/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PgliteTenantStore } from "./backend.ts";
import { testBackend } from "./testing/test-backend.fixture.ts";

const T = 60_000;
const M = `mg_${"1".repeat(16)}`;
const at = "2026-12-04T10:00:00.000Z";
const r = (n: number) => `r_${String(n).padStart(4, "0")}`;

let root: string;
let s: PgliteTenantStore;
beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "saveslot-build-state-"));
  s = await testBackend({ analyze: "stale" }).open(
    { kind: "pglite", dir: join(root, "tenant") },
    { create: true },
  );
  await createTenant(
    s,
    createOpsContext({
      tenant: `tn_${"5".repeat(26)}`,
      actor: `u_${"3".repeat(26)}`,
      trigger: null,
      task: null,
      visibility: { kind: "all" },
      idempotency_window: 600_000,
      idempotency_key_window: 86_400_000,
      now: at,
      confirmation: null,
    }),
  );
}, T);
afterAll(async () => {
  await s?.close();
  rmSync(root, { recursive: true, force: true });
}, T);

const fresh = () =>
  s.write(async (tx) => {
    await b.dropBuildState(tx, M);
    await b.startBuildState(tx, {
      migration: M,
      slot: "food",
      tables: ["meals", "pantry"],
      checkedSeq: 7,
      tzdb: "2026a",
    });
  });

describe("build state", () => {
  it(
    "starts with no row converted, this process's semantics, and reads back as written",
    async () => {
      await fresh();
      const st = await s.read((tx) => b.readBuildState(tx, M));
      expect(st).toEqual({
        migration: M,
        slot: "food",
        progress: { meals: null, pantry: null },
        checkedSeq: 7,
        batchFailures: 0,
        switchFailures: 0,
        catchUpRounds: 0,
        semantics: b.CONVERSION_SEMANTICS,
        tzdb: "2026a",
      });
      expect(await s.read((tx) => b.buildStates(tx))).toEqual([M]);
    },
    T,
  );

  it(
    "a batch committed: progress and checks advance, its mark cleared, the batches without progress back to zero",
    async () => {
      await fresh();
      const me = { process: "p1" };
      await s.write(async (tx) => {
        await b.beginMark(tx, M, "batch", me, at);
        expect(await b.countMark(tx, M, "batch")).toBe(1);
        await b.beginMark(tx, M, "batch", me, at);
        await b.advanceBuild(tx, M, { table: "meals", target: r(10), checkedSeq: 9 });
      });
      const st = await s.read((tx) => b.readBuildState(tx, M));
      expect(st?.progress).toEqual({ meals: r(10), pantry: null });
      expect(st?.checkedSeq).toBe(9);
      expect(st?.batchMark).toBeUndefined();
      expect(st?.batchFailures).toBe(0);
    },
    T,
  );

  it(
    "rows changed since: marked only at or before the progress, then converted again in ID order",
    async () => {
      await fresh();
      await s.write((tx) => b.advanceBuild(tx, M, { table: "meals", target: r(10) }));
      const marked = await s.write((tx) =>
        b.markPending(tx, M, "meals", [r(12), r(3), r(10), r(3), r(11)]),
      );
      expect(marked).toBe(2);
      expect(await s.write((tx) => b.markPending(tx, M, "pantry", [r(1)]))).toBe(0);
      expect(await s.read((tx) => b.pendingRows(tx, M, "meals", 10))).toEqual([r(3), r(10)]);
      expect(await s.read((tx) => b.pendingCount(tx, M))).toBe(2);
      await s.write(async (tx) => {
        await b.rowConverted(tx, M, "meals", r(3), { broken: 0 });
        await b.rowConverted(tx, M, "meals", r(10), { fills: '{"note":[1]}', broken: 2 });
      });
      expect(await s.read((tx) => b.pendingCount(tx, M))).toBe(0);
      expect(await s.read((tx) => b.brokenTotal(tx, M))).toBe(2);
      expect(await s.read((tx) => b.rowFills(tx, M))).toEqual([
        { table: "meals", target: r(10), fills: '{"note":[1]}' },
      ]);
      // A tombstone reaching it: what the state held of it gone, to convert again.
      await s.write((tx) => b.forgetRow(tx, M, "meals", r(10)));
      expect(await s.read((tx) => b.brokenTotal(tx, M))).toBe(0);
      expect(await s.read((tx) => b.rowFills(tx, M))).toEqual([]);
      expect(await s.read((tx) => b.pendingRows(tx, M, "meals", 10))).toEqual([r(10)]);
    },
    T,
  );

  it(
    "marks: noted once by another process, withdrawn only by their owner, counted apart for the switch",
    async () => {
      await fresh();
      const owner = { process: "p1", connection: 1 };
      const other = { process: "p2", connection: 1 };
      await s.write(async (tx) => {
        await b.beginMark(tx, M, "switch", owner, at);
        await b.noteMark(tx, M, "switch", "2026-12-04T10:01:00.000Z");
        await b.noteMark(tx, M, "switch", "2026-12-04T10:02:00.000Z");
      });
      let st = await s.read((tx) => b.readBuildState(tx, M));
      expect(st?.switchMark).toEqual({ ...owner, at, seen: "2026-12-04T10:01:00.000Z" });
      expect(b.markVerdict(st?.switchMark, other, "2026-12-04T10:02:00.000Z")).toBe("wait");
      expect(b.markVerdict(st?.switchMark, other, "2026-12-04T10:03:00.000Z")).toBe("count");
      expect(await s.write((tx) => b.withdrawMark(tx, M, "switch", other))).toBe(false);
      expect(await s.write((tx) => b.withdrawMark(tx, M, "switch", owner))).toBe(true);
      await s.write(async (tx) => {
        await b.beginMark(tx, M, "switch", owner, at);
        expect(await b.countMark(tx, M, "switch")).toBe(1);
        await b.advanceBuild(tx, M, { checkedSeq: 8, catchUpRound: true });
      });
      st = await s.read((tx) => b.readBuildState(tx, M));
      expect(st?.switchMark).toBeUndefined();
      expect(st?.switchFailures).toBe(1);
      expect(st?.batchFailures).toBe(0);
      expect(st?.catchUpRounds).toBe(1);
    },
    T,
  );

  it(
    "dropped: no state and no rows left",
    async () => {
      await fresh();
      await s.write(async (tx) => {
        await b.advanceBuild(tx, M, { table: "meals", target: r(10) });
        await b.markPending(tx, M, "meals", [r(1)]);
        await b.dropBuildState(tx, M);
      });
      expect(await s.read((tx) => b.readBuildState(tx, M))).toBeUndefined();
      expect(await s.read((tx) => b.pendingCount(tx, M))).toBe(0);
    },
    T,
  );
});
