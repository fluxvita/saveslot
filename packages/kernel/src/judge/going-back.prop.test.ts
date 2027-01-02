// Operations that go back, against the reference evaluator, once deletions are carried out
// (04-write-and-read «What write n is»): after a random log and the deletion of none, one or two of
// its sources, every `undo` there is to ask (each operation, with and without `include_later`),
// the confirmation of every undo that waits and the `take_previous` of every open conflict item are
// each judged on the row as it is. Kernel and reference refuse the same ones, neither more nor
// fewer, and for the same reason where the reference gives one. An `undo` the reference finds no
// row for is not asked.
//
// `PROP_SEED` and `PROP_PATH` replay a failing run; `GOING_BACK_REPORT` names a file to append what
// was refused by its result to, by the kind of operation.

import { appendFileSync } from "node:fs";
import { evaluateLog, type Op, type TableSchema } from "@fluxvita/saveslot-reference";
import { EVENT, propRuns, STATE } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { JudgeError, LostError } from "./errors.ts";
import { judgeOp } from "./judge.ts";
import { replayDeletion } from "./replay-deletion.ts";
import {
  deletedContributions,
  itemsOfUnit,
  judged,
  scenario,
  toInput,
  unitOf,
} from "./scenarios.fixture.ts";
import { RowState } from "./state.ts";

vi.setConfig({ testTimeout: 260_000 });
fc.configureGlobal({ interruptAfterTimeLimit: 240_000, markInterruptAsFailure: true });

const SEED = process.env["PROP_SEED"];
const PATH = process.env["PROP_PATH"];
const REPORT = process.env["GOING_BACK_REPORT"];

const TABLES = [
  ["state", STATE, true],
  ["event", EVENT, false],
  ["state, f2 and f3 required", { ...STATE, required: ["f2", "f3"] }, true],
  ["event, f2 and f3 required", { ...EVENT, required: ["f2", "f3"] }, false],
  ["state, no required field", { ...STATE, required: [] }, true],
  ["event, no required field", { ...EVENT, required: [] }, false],
] as const;

/** Every required field in the first write, which a table with two refuses without. */
const completed = (schema: TableSchema, ops: readonly Op[]): Op[] =>
  ops.map((o, i) =>
    i > 0 || o.kind !== "write"
      ? o
      : {
          ...o,
          fields: {
            ...Object.fromEntries(
              schema.required.map((f) => [
                f,
                { value: "1", sources: Object.values(o.fields)[0]?.sources ?? ["S1"] },
              ]),
            ),
            ...o.fields,
          },
        },
  );

/**
 * A candidate stays in the item it was opened in, on existence or on its field: the store reads
 * that from the log (`row-as-given.ts`), a replay judges the conflict anew.
 */
const asOpened = (state: RowState, live: RowState): RowState => {
  const was = new Map(
    live.items
      .filter((x) => x.status === "candidate")
      .map((x) => [`${x.event}/${x.target}`, x.onExistence === true]),
  );
  return new RowState(
    state.table,
    state.records.map((r) =>
      r.kind !== "write"
        ? r
        : {
            ...r,
            items: r.items.map((x) => {
              const on = was.get(`${r.event}/${x.target}`);
              if (on === undefined || x.status !== "candidate") return x;
              const { onExistence: _, ...rest } = x;
              return on ? { ...rest, onExistence: true as const } : rest;
            }),
          },
    ),
  );
};

/** The version a write had seen. */
const seenOf = (o: Op): number => ("seen" in o ? o.seen : undefined) ?? o.op - 1;

const sourcesOf = (o: Op): readonly string[] =>
  o.kind === "write" ? Object.values(o.fields).flatMap((x) => x?.sources ?? []) : [];

describe.each(TABLES)("%s table", (name, schema, isState) => {
  it("refuses what the reference refuses, and nothing else", () => {
    const seen: Record<string, number> = {};
    const count = (k: string) => {
      seen[k] = (seen[k] ?? 0) + 1;
    };
    fc.assert(
      fc.property(scenario(isState), fc.nat(), fc.nat({ max: 3 }), (log, pick, some) => {
        const { table, steps } = judged(schema, completed(schema, log.ops), log.decisions);
        const kept = steps.map((x) => x.op);
        const cited = [...new Set(kept.flatMap(sourcesOf))].sort();
        fc.pre(cited.length > 0);
        const deleted = new Set(
          some === 0
            ? []
            : [cited[pick % cited.length], cited[Math.floor(pick / 7) % cited.length]].map(
                (x) => x as string,
              ),
        );
        const last = Math.max(...kept.map((o) => Math.max(o.op, o.event)));
        const before: Parameters<typeof evaluateLog>[1] = [
          ...kept,
          ...(deleted.size === 0
            ? []
            : [
                { kind: "deletion" as const, op: last + 1, id: "pi_x", sources: [...deleted] },
                { kind: "execute" as const, op: last + 2, id: "pi_x" },
              ]),
        ];
        const created = kept[0]?.op ?? 0;
        const records = steps.map((x) => x.judgement.record);
        const gone = deletedContributions(kept, deleted, isState);
        const live = steps.at(-1)?.state;
        if (live === undefined) return;
        let state = live;
        try {
          if (deleted.size > 0) state = asOpened(replayDeletion(table, records, gone).state, live);
        } catch (e) {
          // A deletion this version refuses as a whole (07-scope-v1 §7).
          if (e instanceof JudgeError && e.reason === "not_implemented")
            return count("no deletion");
          throw e;
        }
        const op = last + 10;
        const at = { op, event: op + 1 };
        const waitsRevoked = new Set(
          evaluateLog(schema, before)
            .final.reverts.filter((r) => r.status === "rejected" && r.reason === "revoked")
            .map((r) => r.op),
        );
        const asked: { readonly what: string; readonly op: Op }[] = [];
        for (const o of kept) {
          const what = o.kind === "resolve" ? o.decision : o.kind;
          asked.push({ what: `undo of ${what}`, op: { kind: "undo", ...at, target: o.op } });
          asked.push({
            what: `undo of ${what}, include_later`,
            op: { kind: "undo", ...at, target: o.op, includeLater: true },
          });
          // The deletion put a revoke in effect, and this undo still waits on the revoked row: the
          // kernel asks about the revoke only once the undo takes effect, the reference has refused
          // it by then (#2215). Not this rule's.
          if (waitsRevoked.has(o.op)) {
            count("an undo waiting on a revoked row");
            continue;
          }
          if (
            o.kind === "undo" &&
            state.records.some(
              (r) =>
                r.event === o.event &&
                r.kind === "undo" &&
                r.status === "awaiting" &&
                // One the deletion left with nothing to revert is closed with it.
                r.items.length > 0,
            ) &&
            !state.resolvedAwaiting(o.event)
          )
            asked.push({
              what: "confirm of an undo",
              op: { kind: "confirm", ...at, target: o.event },
            });
        }
        const units = new Map(
          state.items
            .filter((x) => x.status === "candidate" && !state.closedCandidate(x.event, x.target))
            .map((x) => unitOf(x, table.groups))
            .map((u) => [JSON.stringify(u), u]),
        );
        for (const unit of units.values())
          for (const { events } of itemsOfUnit(state, unit)) {
            // A candidate that had seen less than the row's creation: no write can say so
            // (`not_this_target`), so there is no merge base before the row.
            if (kept.some((o) => events.includes(o.event as never) && seenOf(o) < created)) {
              count("a merge base before the row");
              continue;
            }
            asked.push({
              what: "take_previous",
              op: {
                kind: "resolve",
                ...at,
                decision: "take_previous",
                unit,
                candidates: events,
              },
            });
          }
        for (const { what, op: o } of asked) {
          const ev = evaluateLog(schema, [...before, o]);
          const step = ev.steps.at(-1);
          // No row left to name.
          if (step?.refused === true && step.rejected === undefined) continue;
          const theirs =
            o.kind === "undo"
              ? ev.final.reverts.at(-1)?.status === "rejected"
                ? "refused"
                : "accepted"
              : (step?.rejected ?? "accepted");
          let mine: string;
          try {
            const { record } = judgeOp(state, toInput(o)).judgement;
            mine = "accepted";
            // Covered whole by later writes: the store closed the item with the write that did it,
            // and a confirmation of nothing is never asked.
            if (record.kind === "confirm" && record.items.length === 0 && theirs === mine) {
              count("nothing left to confirm");
              continue;
            }
          } catch (e) {
            if (!(e instanceof JudgeError)) throw e;
            mine = "refused";
            if (o.kind !== "undo")
              mine =
                e instanceof LostError
                  ? e.lost.reason
                  : e.reason === "invalid"
                    ? "invalid"
                    : "first_creation";
            if (e instanceof LostError)
              count(`${e.lost.reason}: ${what}${deleted.size === 0 ? ", nothing deleted" : ""}`);
          }
          count(mine === "accepted" ? "accepted" : "refused");
          if (what === "take_previous" && deleted.size === 0) count(`${what}, nothing deleted`);
          expect({ what, o, deleted: [...deleted], answer: mine }).toEqual({
            what,
            o,
            deleted: [...deleted],
            answer: theirs,
          });
        }
      }),
      {
        numRuns: propRuns(400),
        ...(SEED === undefined ? {} : { seed: Number(SEED) }),
        ...(PATH === undefined ? {} : { path: PATH }),
      },
    );
    if (REPORT !== undefined) appendFileSync(REPORT, `${JSON.stringify({ name, seen })}\n`);
    expect(seen["accepted"] ?? 0).toBeGreaterThan(0);
    // The reasons the table can come to at all.
    const reasons = Object.keys(seen).join("\n");
    // With nothing deleted the values the row was created with are still there, if under a revoke.
    expect(seen["take_previous, nothing deleted"] ?? 0).toBeGreaterThan(0);
    expect(reasons).not.toMatch(/left_\w+: take_previous, nothing deleted/);
    if (isState) expect(reasons).toContain("row_left_absent");
    if (!isState && schema.required.length > 0) expect(reasons).toContain("required_left_empty");
    if (!isState && schema.required.length === 0) expect(reasons).not.toContain("left_");
  });
});
