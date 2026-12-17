// Property tests on writes by source key in the reference evaluator alone (04-write-and-read
// «Writing by external key»; 09-references-conflict-sync «Conflict criteria»): no kernel. One row of a timeless table,
// created by key; then syncs, a user's changes, revokes, undos and the three ways of resolving a
// conflict, in any order. Deletions are not generated: a log with both is not modelled.

import type { FieldId } from "@fluxvita/saveslot-contract-core";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { evaluateLog } from "./evaluate.ts";
import type {
  Evaluation,
  FieldInput,
  LogEntry,
  LogEvaluation,
  ResolveOp,
  TableSchema,
  WriteOp,
} from "./model.ts";
import { Hits, propRuns } from "./testing/prop-coverage.fixture.ts";

vi.setConfig({ testTimeout: 30_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 25_000, markInterruptAsFailure: true });

const TIMELESS: TableSchema = { kind: "timeless", required: ["f1"] };
const RUNS = propRuns(300);
const VALUES = ["1", "2", "3"];

type Step =
  | { t: "sync"; v: string; explicit: boolean; f1: string }
  | { t: "local"; v: string; lag: number }
  | { t: "revoke" }
  // A revoke undone at once: the writes after it that meet its reach are on existence.
  | { t: "revokeBack" }
  | { t: "undo"; back: number }
  | { t: "resolve"; decision: ResolveOp["decision"]; unit: "f2" | "existence" };

const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 5,
    arbitrary: fc.record({
      t: fc.constant("sync" as const),
      v: fc.constantFrom(...VALUES),
      explicit: fc.boolean(),
      // f1 changes too, so that a baseline taken by row and not by field shows.
      f1: fc.constantFrom("a", "a", "b"),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      t: fc.constant("local" as const),
      v: fc.constantFrom(...VALUES),
      lag: fc.constantFrom(0, 0, 1),
    }),
  },
  { weight: 1, arbitrary: fc.record({ t: fc.constant("revoke" as const) }) },
  { weight: 1, arbitrary: fc.record({ t: fc.constant("revokeBack" as const) }) },
  {
    weight: 2,
    arbitrary: fc.record({ t: fc.constant("undo" as const), back: fc.nat({ max: 2 }) }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      t: fc.constant("resolve" as const),
      decision: fc.constantFrom<ResolveOp["decision"]>(
        "take_candidate",
        "keep_effective",
        "take_previous",
      ),
      // On existence: a candidate that met a revoke's reach (a sync after a revoke undone).
      unit: fc.constantFrom<"f2" | "existence">("f2", "existence"),
    }),
  },
);

const field = (value: string, source: string, explicit = false): FieldInput => ({
  value,
  sources: [source],
  ...(explicit ? { explicit: true } : {}),
});
const sync = (op: number, v: string, explicit = false, f1 = "a"): WriteOp => ({
  kind: "write",
  op,
  event: op + 1,
  byKey: true,
  fields: { f1: field(f1, `api${op}`), f2: field(v, `api${op}`, explicit) },
});
/** A write by source key giving f2 only. */
const syncF2 = (op: number, v: string, explicit = false): WriteOp => ({
  kind: "write",
  op,
  event: op + 1,
  byKey: true,
  fields: { f2: field(v, `api${op}`, explicit) },
});

/**
 * The log the steps make, built one entry at a time: a resolution lists the open candidates on f2
 * as the log stands, and is left out when there are none; an undo takes a recorded write.
 */
function build(first: string, steps: readonly Step[]): LogEntry[] {
  const log: LogEntry[] = [sync(10, first)];
  steps.forEach((s, i) => {
    const op = 20 + 10 * i;
    const event = op + 1;
    if (s.t === "sync") log.push(sync(op, s.v, s.explicit, s.f1));
    else if (s.t === "local") {
      const seen = op - 10 * (1 + s.lag);
      log.push({ kind: "write", op, event, seen, fields: { f2: field(s.v, `user${op}`) } });
    } else if (s.t === "revoke") log.push({ kind: "revoke", op, event });
    else if (s.t === "revokeBack") {
      log.push({ kind: "revoke", op, event });
      log.push({ kind: "undo", op: op + 5, event: op + 6, target: op });
    } else if (s.t === "undo") {
      const r = evaluateLog(TIMELESS, log);
      const recorded = r.steps
        .filter((x) => !x.refused && x.outcome !== "unchanged" && x.outcome !== "skipped")
        .map((x) => x.entry)
        .filter((e) => (e.kind === "write" || e.kind === "revoke") && e.op !== 10);
      const target = recorded[recorded.length - 1 - s.back]?.op;
      if (target !== undefined) log.push({ kind: "undo", op, event, target });
    } else {
      const open = evaluateLog(TIMELESS, log).final.items.filter(
        (x) =>
          x.status === "candidate" && !x.closed && (s.unit === "existence" || x.target === "f2"),
      );
      const events = [...new Set(open.map((x) => x.event))].sort((a, b) => a - b);
      const take = events.at(-1);
      if (take === undefined) return;
      const o: ResolveOp = {
        kind: "resolve",
        op,
        event,
        decision: s.decision,
        // On existence the latest candidate alone: whether its items are on existence is the
        // evaluator's to say, so the resolution is kept only when it is not rejected.
        candidates: s.unit === "existence" ? [take] : events,
        unit: s.unit,
        ...(s.decision === "take_candidate" ? { take } : {}),
      };
      if (s.unit === "existence") {
        const judged = evaluateLog(TIMELESS, [...log, o]).steps.at(-1);
        if (judged === undefined || judged.refused || judged.rejected !== undefined) return;
      }
      log.push(o);
    }
  });
  return log;
}

const scenario = fc.record({
  first: fc.constantFrom(...VALUES),
  steps: fc.array(step, { minLength: 1, maxLength: 7 }),
});

/**
 * A scenario ending in one more sync: half the time sent again with the values of the latest sync
 * before it (the row's first, when none), so that a sync leaving nothing (`unchanged`, or `skipped`
 * on a revoked row) is common rather than rare; else with values drawn as any sync's.
 */
const endingInSync = fc
  .record({
    first: fc.constantFrom(...VALUES),
    steps: fc.array(step, { minLength: 0, maxLength: 6 }),
    again: fc.boolean(),
    v: fc.constantFrom(...VALUES),
    f1: fc.constantFrom("a", "a", "b"),
  })
  .map(({ first, steps, again, v, f1 }) => {
    const last = [...steps].reverse().find((x) => x.t === "sync") as
      | Extract<Step, { t: "sync" }>
      | undefined;
    const tail: Step = again
      ? { t: "sync", v: last?.v ?? first, explicit: false, f1: last?.f1 ?? "a" }
      : { t: "sync", v, explicit: false, f1 };
    return { first, steps: [...steps, tail] };
  });

/**
 * A scenario ending in a sync that changes f2 from the latest sync's value (the row's first, when
 * none): the last entry is a write by key with something to update, unless a user's change or a
 * revoke since stands in its way.
 */
const endingInChange = fc
  .record({
    first: fc.constantFrom(...VALUES),
    steps: fc.array(step, { minLength: 0, maxLength: 6 }),
    pick: fc.nat({ max: 1 }),
    f1: fc.constantFrom("a", "a", "b"),
  })
  .map(({ first, steps, pick, f1 }) => {
    const last = [...steps].reverse().find((x) => x.t === "sync") as
      | Extract<Step, { t: "sync" }>
      | undefined;
    const others = VALUES.filter((x) => x !== (last?.v ?? first));
    const tail: Step = { t: "sync", v: others[pick] as string, explicit: false, f1 };
    return { first, steps: [...steps, tail] };
  });

const nextOp = (log: readonly LogEntry[]) => Math.max(...log.map((e) => e.op)) + 10;
const f2Segments = (ev: Evaluation) => ev.fields["f2" as FieldId];

/**
 * The baseline value of field `f` as the definition gives it (09-references-conflict-sync «Conflict criteria»),
 * from the final state: the latest item, by operation, that a write by key gave or that a
 * take_candidate carried out of one. Undo and take_previous write-backs are not sync contributions.
 */
function baselineValue(
  log: readonly LogEntry[],
  ev: Evaluation,
  f: "f1" | "f2",
): string | undefined {
  const byKey = new Set(
    log.filter((e) => e.kind === "write" && e.byKey === true).map((e) => (e as WriteOp).event),
  );
  const takes = new Set(
    log
      .filter((e) => e.kind === "resolve" && e.decision === "take_candidate")
      .map((e) => (e as ResolveOp).event),
  );
  const sync = ev.items.filter(
    (x) =>
      x.target === f &&
      x.content.kind === "value" &&
      (byKey.has(x.event) ||
        (takes.has(x.event) && (x.carried ?? []).some((c) => byKey.has(c.event)))),
  );
  const last = sync.sort((a, b) => a.op - b.op).at(-1);
  return last?.content.kind === "value" ? (last.content.value as string) : undefined;
}

describe("writes by source key (reference evaluator)", () => {
  it("resolutions on existence of a candidate by key are judged, never refused", () => {
    // A random history, then a revoke undone at once, a sync changing f1 (on existence, as it
    // meets the revoke's reach) and a resolution of it on existence: the merge base over the
    // candidate's fields, its no-op fields left out (09 §5.8), is taken on such logs. Hit: the
    // resolution was generated (the sync was a candidate) with a candidate by key.
    const hits = new Hits(0.3);
    fc.assert(
      fc.property(
        scenario,
        fc.constantFrom("b", "c"),
        fc.constantFrom(...VALUES),
        fc.constantFrom<ResolveOp["decision"]>("take_candidate", "keep_effective", "take_previous"),
        hits.track(({ first, steps }, f1, v, decision) => {
          const log = build(first, [
            ...steps,
            { t: "revokeBack" },
            { t: "sync", v, explicit: false, f1 },
            { t: "resolve", decision, unit: "existence" },
          ]);
          const r = evaluateLog(TIMELESS, log);
          const byKey = new Set(
            log
              .filter((e) => e.kind === "write" && e.byKey === true)
              .map((e) => (e as WriteOp).event),
          );
          r.steps.forEach((x) => {
            const e = x.entry;
            if (e.kind !== "resolve" || e.unit !== "existence") return;
            expect(x.refused).toBe(false);
            if (e.candidates.some((c) => byKey.has(c))) hits.hit();
          });
        }),
      ),
      { numRuns: RUNS },
    );
    hits.check();
  });

  it("a field the candidate sent as a no-op does not move the merge base on existence: the same as not sending it", () => {
    // 09 §5.8: the merge base of a candidate by key is the earliest baseline position over the
    // unit's fields, from `ops/<i>/baseline`, which has no no-op field. So the sync that sent f2
    // unchanged and the same sync without f2 come to the same state after the resolution.
    // Hit: the tail's sync was a candidate on existence with f2 a no-op, and was resolved.
    const hits = new Hits(0.2);
    fc.assert(
      fc.property(
        scenario,
        fc.constantFrom("b", "c"),
        fc.constantFrom<ResolveOp["decision"]>("take_candidate", "keep_effective", "take_previous"),
        hits.track(({ first, steps }, f1, decision) => {
          const head = build(first, [...steps, { t: "revokeBack" }]);
          const evHead = evaluateLog(TIMELESS, head);
          // f2 sent as its baseline value: a no-op unless something else decides.
          const v = baselineValue(head, evHead.final, "f2");
          if (v === undefined) return;
          const log = build(first, [
            ...steps,
            { t: "revokeBack" },
            { t: "sync", v, explicit: false, f1 },
            { t: "resolve", decision, unit: "existence" },
          ]);
          const last = log.at(-1);
          const candidate = log.at(-2);
          if (last?.kind !== "resolve" || candidate?.kind !== "write") return;
          const r = evaluateLog(TIMELESS, log);
          if (r.steps.at(-2)?.syncFields?.["f2" as FieldId]?.status !== "noop") return;
          const without: WriteOp = { ...candidate, fields: { f1: candidate.fields["f1"] } };
          const r2 = evaluateLog(TIMELESS, [...log.slice(0, -2), without, last]);
          hits.hit();
          expect(r2.steps.at(-1)?.refused).toBe(false);
          expect(r2.final.fields).toEqual(r.final.fields);
          expect(r2.final.exists).toEqual(r.final.exists);
        }),
      ),
      { numRuns: RUNS },
    );
    hits.check();
  });

  it("a sync sent again unchanged, and one on a revoked row, leave nothing (fixed cases)", () => {
    // The situations the property below checks, built: the property's generator reaches them
    // often, these always.
    const same = evaluateLog(
      TIMELESS,
      build("1", [{ t: "sync", v: "1", explicit: false, f1: "a" }]),
    );
    expect(same.steps.map((x) => x.outcome)).toEqual(["created", "unchanged"]);
    expect(same.steps[1]?.state).toBe(same.steps[0]?.state);
    const revoked = evaluateLog(
      TIMELESS,
      build("1", [{ t: "revoke" }, { t: "sync", v: "2", explicit: false, f1: "a" }]),
    );
    expect(revoked.steps.map((x) => x.outcome)).toEqual(["created", undefined, "skipped"]);
    expect(revoked.steps[2]?.state).toBe(revoked.steps[1]?.state);
  });

  it("every write by key gets an outcome; unchanged and skipped ones leave the state as it was", () => {
    // Hit: a write by key that left nothing, beyond the one creating the row. The generator ends
    // each scenario in a sync, half of them the latest values sent again: measured over 40 seeds
    // of 300 samples, the share of hits ranges 0.65–0.76 (it was 0.18–0.28 with random steps only);
    // the minimum guards against the generator as a whole going wrong, the fixed cases above
    // against the situation going unchecked.
    const hits = new Hits(0.2);
    fc.assert(
      fc.property(
        endingInSync,
        hits.track(({ first, steps }) => {
          const r: LogEvaluation = evaluateLog(TIMELESS, build(first, steps));
          r.steps.forEach((s, i) => {
            const byKey = s.entry.kind === "write" && s.entry.byKey === true;
            expect(s.outcome !== undefined).toBe(byKey);
            if (i > 0 && (s.outcome === "unchanged" || s.outcome === "skipped")) {
              hits.hit();
              expect(s.state).toBe(r.steps[i - 1]?.state);
            }
          });
          expect(r.steps[0]?.outcome).toBe("created");
        }),
      ),
      { numRuns: RUNS },
    );
    hits.check();
  });

  it("the baseline value sent again, citing no evidence, is unchanged (or skipped on a revoked row)", () => {
    // 04-write-and-read «Three-way comparison»: the source did not change. The user's own changes stay, and
    // a candidate open or turned down is not raised again.
    // Hit: the value in effect is not the baseline value (a user's change, or a candidate open or
    // turned down), where sending the baseline value again could wrongly overwrite it.
    const hits = new Hits(0.3);
    fc.assert(
      fc.property(
        scenario,
        hits.track(({ first, steps }) => {
          const log = build(first, steps);
          const before = evaluateLog(TIMELESS, log);
          // Each field's baseline value: f1 varies too, and is sent as its own baseline.
          const v = baselineValue(log, before.final, "f2");
          const v1 = baselineValue(log, before.final, "f1");
          if (v === undefined || v1 === undefined) return;
          if (f2Segments(before.final)?.[0]?.value !== v) hits.hit();
          const r = evaluateLog(TIMELESS, [...log, sync(nextOp(log), v, false, v1)]);
          const s = r.steps.at(-1);
          expect(["unchanged", "skipped"]).toContain(s?.outcome);
          expect(f2Segments(r.final)).toEqual(f2Segments(before.final));
        }),
      ),
      { numRuns: RUNS },
    );
    hits.check();
  });

  it("with the latest sync contribution in effect and nothing after it, a write by key is the ordinary write on the current version (a fixed case)", () => {
    // The situation the property below checks, built: a sync updating f2, then one more by key
    // and the same write without the key.
    const log = build("1", [{ t: "sync", v: "2", explicit: false, f1: "a" }]);
    expect(evaluateLog(TIMELESS, log).steps.at(-1)?.outcome).toBe("updated");
    const byKey = evaluateLog(TIMELESS, [...log, syncF2(nextOp(log), "3")]);
    const { byKey: _, ...plain } = syncF2(nextOp(log), "3");
    const ordinary = evaluateLog(TIMELESS, [...log, plain]);
    expect(f2Segments(byKey.final)).toEqual(f2Segments(ordinary.final));
  });

  it("with the latest sync contribution in effect and nothing after it, a write by key is the ordinary write on the current version", () => {
    // Hit: the case is reached and compared. The generator ends each scenario in a sync changing
    // f2, so that the last entry is one by key with something to update: measured over 40 seeds of 300 samples, the share of hits
    // ranges 0.45–0.57 (it was 0.21–0.30 with random steps only); the minimum guards against
    // the generator as a whole going wrong, the fixed case above against the situation going
    // unchecked.
    const hits = new Hits(0.2);
    fc.assert(
      fc.property(
        endingInChange,
        fc.constantFrom(...VALUES),
        fc.boolean(),
        hits.track(({ first, steps }, v, explicit) => {
          const log = build(first, steps);
          const before = evaluateLog(TIMELESS, log);
          const lastEntry = log.at(-1);
          const lastStep = before.steps.at(-1);
          // The last entry is a write by key that entered the log with f2 in effect.
          if (lastEntry?.kind !== "write" || lastEntry.byKey !== true) return;
          if (lastStep?.outcome !== "updated" && lastStep?.outcome !== "created") return;
          const st = lastStep.syncFields?.["f2" as FieldId]?.status;
          if (st !== "applied" && st !== "corroborated") return;
          const n = nextOp(log);
          // f2 only: the premise is about f2's baseline (f1's, once undone, is not its value).
          const byKey = evaluateLog(TIMELESS, [...log, syncF2(n, v, explicit)]);
          const { byKey: _, ...plain } = syncF2(n, v, explicit);
          const ordinary = evaluateLog(TIMELESS, [...log, plain]);
          const mine = (ev: Evaluation) =>
            ev.items
              .filter((x) => x.event === n + 1)
              .map((x) => `${x.target}:${x.status}`)
              .sort();
          hits.hit();
          expect(mine(byKey.final)).toEqual(mine(ordinary.final));
          expect(f2Segments(byKey.final)).toEqual(f2Segments(ordinary.final));
        }),
      ),
      { numRuns: RUNS },
    );
    hits.check();
  });
});
