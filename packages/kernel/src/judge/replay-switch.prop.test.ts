// A deletion's replay through a schema switch (03-data-model/03-deletion.md «Replay rules», "Across a
// schema switch") against the reference evaluator, which has the switch in its log: random logs
// judged op by op, a switch somewhere among them that rounds the values to whole numbers (so that
// some that differed are equal after it), and removes a field besides, or gives one a constant where
// it has no value, then source data deleted on either side of it, and one of the deletions
// cancelled. Fictional data.

import type { FieldId, FieldValue, Seq } from "@fluxvita/saveslot-contract-core";
import {
  evaluateLog,
  type LogEntry,
  type Op,
  type SwitchOp,
  type TableSchema,
} from "@fluxvita/saveslot-reference";
import { EVENT, Hits, propRuns, STATE } from "@fluxvita/saveslot-reference/testing";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { acrossSwitches } from "./across.ts";
import { JudgeError } from "./errors.ts";
import { emptyState, judgeOp } from "./judge.ts";
import {
  contributionKey,
  type ItemContent,
  type OpRecord,
  type RowCrossing,
  type Target,
} from "./model.ts";
import { replayDeletion } from "./replay-deletion.ts";
import { deletedContributions, judged, scenario, shape, toInput } from "./scenarios.fixture.ts";
import { RowState } from "./state.ts";

vi.setConfig({ testTimeout: 260_000 });
const SEED = process.env["PROP_SEED"] === undefined ? undefined : Number(process.env["PROP_SEED"]);
fc.configureGlobal({
  interruptAfterTimeLimit: 240_000,
  markInterruptAsFailure: true,
  ...(SEED !== undefined ? { seed: SEED } : {}),
  ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
});

type Conversion = NonNullable<NonNullable<SwitchOp["conversions"]>[FieldId]>;
const ROUND: Conversion = {
  kind: "number",
  from: { scale: 1, rounding: "half_up" },
  to: { scale: 0, rounding: "half_up" },
};
const before = (v: string) => `1.${v}`;
const after = (v: string) => (Number(v) < 5 ? "1" : "2");
const rounded = (v: FieldValue): FieldValue =>
  typeof v === "string" && v.startsWith("1.") ? after(v.slice(2)) : v;

const written = (o: Op, as: (v: string) => string): Op =>
  o.kind !== "write"
    ? o
    : {
        ...o,
        fields: Object.fromEntries(
          Object.entries(o.fields).map(([f, x]) => [
            f,
            f === "f2" && typeof x?.value === "string" ? { ...x, value: as(x.value) } : x,
          ]),
        ),
      };
const sourcesOf = (o: Op): readonly string[] =>
  o.kind === "write"
    ? [...Object.values(o.fields).flatMap((x) => x?.sources ?? []), ...(o.validSources ?? [])]
    : o.kind === "revoke"
      ? (o.validSources ?? [])
      : [];

const items = (
  xs: readonly {
    event: number;
    target: string;
    status: string;
    valid: unknown;
    content: unknown;
  }[],
  /** Its items count for existence only: what they hold is not compared. */
  gone?: string,
) =>
  xs
    .filter((x) => x.status !== "dropped")
    .map(
      (x) =>
        `${x.event}/${x.target} ${x.status} ${JSON.stringify(x.valid)} ${
          x.target === gone
            ? ""
            : JSON.stringify(x.content).replace('"kind":"noValue"', '"kind":"no_value"')
        }`,
    )
    .sort();

describe("a deletion replayed through a switch gives what the reference gives", () => {
  for (const [kind, schema] of [
    ["event", EVENT],
    ["state", STATE],
  ] as const satisfies readonly (readonly [string, TableSchema])[])
    for (const change of [
      "every field kept",
      "a field removed",
      "a field of a group removed",
      "a field filled",
    ] as const)
      it(`${kind} table, ${change}`, () => {
        const removes = change === "a field removed" || change === "a field of a group removed";
        const fills = change === "a field filled";
        // The switch takes the group away with its other field.
        const was: TableSchema =
          change === "a field of a group removed"
            ? { ...schema, groups: [["f2", "f3"] as FieldId[]] }
            : schema;
        // A hit: written on both sides of the switch, and the deletion takes something from before it.
        const h = new Hits(0.2);
        fc.assert(
          fc.property(
            scenario(kind === "state"),
            fc.nat(),
            fc.nat(),
            fc.nat(),
            // Of what is open at the switch, the items closed before it, which it did not supersede.
            fc.array(fc.boolean(), { minLength: 4, maxLength: 4 }),
            h.track(({ ops, decisions }, where, pickA, pickB, overwritten) => {
              // Decisions placed on the log without the switch; one that no longer holds is left out.
              const all = judged(
                was,
                ops.map((o) => written(o, before)),
                decisions,
              ).steps.map((x) => x.op);
              fc.pre(all.length > 1);
              const at = (all[1 + (where % (all.length - 1))] as Op).op - 0.5;
              const from = { ...shape(was), referable: true };
              const to = removes
                ? { ...from, fields: from.fields.filter((f) => f !== "f3"), groups: [] }
                : from;
              const candidates = new Map<string, readonly FieldId[]>();
              const awaiting = new Map<Seq, readonly FieldId[]>();
              let s: SwitchOp = {
                kind: "switch",
                op: at,
                event: at,
                schema,
                conversions: {
                  f2: ROUND,
                  ...(removes ? { f3: { kind: "drop" } } : {}),
                } as NonNullable<SwitchOp["conversions"]>,
                closes: removes ? ["f3" as FieldId] : [],
                ...(fills
                  ? { constraints: { f3: { required: true } }, backfill: { f3: "constant" } }
                  : {}),
              };
              const isState = kind === "state";
              let crossing: RowCrossing = {
                units: { candidates, awaiting },
                op: at,
                event: at,
                from,
                to,
                convert: (t: Target, c: ItemContent) =>
                  c.kind === "value" && t === "f2" ? { ...c, value: rounded(c.value) } : c,
                closes: new Set<FieldId>(removes ? ["f3" as FieldId] : []),
              };
              let state = emptyState(from);
              let records: OpRecord[] = [];
              let crossed = false;
              const kept: Op[] = [];
              for (const o of all) {
                if (o.op > at && !crossed) {
                  crossed = true;
                  const open = new RowState(from, records).openOn(crossing.closes, crossing.units);
                  const superseded = [...open.decided, ...open.closedAwaiting].filter(
                    (x) => overwritten[x.event % 4] !== true,
                  );
                  const its = (xs: typeof open.decided) =>
                    xs.filter((x) => superseded.some((y) => y.event === x.event));
                  s = { ...s, superseded };
                  crossing = {
                    ...crossing,
                    superseded: {
                      candidates: new Set(
                        its(open.decided).map((x) => contributionKey(x.event, x.target)),
                      ),
                      awaiting: new Set(its(open.closedAwaiting).map((x) => x.event)),
                    },
                  };
                  // Where it fills as the reference has it; from whom, each works out for itself.
                  if (fills)
                    crossing = {
                      ...crossing,
                      fills: evaluateLog(schema, [...kept, s])
                        .final.items.filter((x) => x.event === at)
                        .map((x) => ({
                          target: x.target as Target,
                          k: x.k,
                          status: "applied",
                          valid: x.valid,
                          content: { kind: "value", value: "constant" },
                          deps: [],
                          schemaConst: { sv: 2, field: "f3" as FieldId },
                        })),
                    };
                  records = acrossSwitches([crossing], records);
                  state = new RowState(to, records);
                }
                let now = o;
                if (crossed) {
                  // After a field is removed nothing writes it, and no decision is made on what
                  // the switch closed.
                  if (removes && !["write", "revoke", "undo"].includes(o.kind)) continue;
                  now = written(o, (v) => after(v.slice(2)));
                  if (removes && now.kind === "write") {
                    const { f3: _, ...fields } = now.fields as Record<string, never>;
                    if (Object.keys(fields).length === 0) continue;
                    now = { ...now, fields };
                  }
                }
                try {
                  const r = judgeOp(state, toInput(now));
                  records = [...records, r.judgement.record];
                  // The unit of the item each write opened, as its `item.created` has it.
                  const mine = "items" in r.judgement.record ? r.judgement.record.items : [];
                  const waits = mine.filter((x) => x.status === "awaiting").map((x) => x.target);
                  if (!crossed && waits.length > 0)
                    awaiting.set(
                      now.event as Seq,
                      waits.includes("existence") ? [] : (waits as FieldId[]),
                    );
                  for (const x of mine)
                    if (!crossed && x.status === "candidate")
                      candidates.set(
                        contributionKey(now.event, x.target),
                        mine.some((y) => y.target === x.target && y.onExistence) ||
                          x.target === "existence"
                          ? []
                          : (was.groups?.[0] ?? [x.target]),
                      );
                  state = r.state;
                  kept.push(now);
                } catch (e) {
                  if (!(e instanceof JudgeError)) throw e;
                }
              }
              fc.pre(crossed && kept.length > 0);
              const cited = [...new Set(kept.flatMap(sourcesOf))].sort();
              fc.pre(cited.length > 0);
              const a = cited[pickA % cited.length] as string;
              const b = cited[pickB % cited.length] as string;
              const last = Math.max(Math.ceil(at), ...kept.map((o) => Math.max(o.op, o.event)));
              const log: LogEntry[] = [
                ...kept.filter((o) => o.op < at),
                s,
                ...kept.filter((o) => o.op > at),
              ];
              const gone = removes ? "f3" : undefined;
              const undecided = new Set(
                records
                  .filter((r) => r.kind === "undo" && r.status === "awaiting")
                  .map((r) => r.event),
              );
              const listed = (xs: Parameters<typeof items>[0]) =>
                items(
                  xs.filter((x) => !undecided.has(x.event)),
                  gone,
                );
              // Written, then the two deleted, then one of them again without the other.
              expect(listed(state.items)).toEqual(listed(evaluateLog(was, log).final.items));
              for (const deleted of [new Set([a]), new Set([a, b]), new Set([b])]) {
                const ref = evaluateLog(was, [
                  ...log,
                  { kind: "deletion", op: last + 1, id: "d", sources: [...deleted] },
                ]).final;
                const taken = deletedContributions(kept, deleted, isState);
                let mine: ReturnType<typeof replayDeletion>;
                try {
                  mine = replayDeletion(to, records, taken);
                } catch (e) {
                  if (e instanceof JudgeError && e.reason === "not_implemented") return;
                  throw e;
                }
                expect(listed(mine.state.items)).toEqual(listed(ref.items));
                // And which of the candidates are superseded, by a switch or a decision.
                const closed = (xs: readonly { event: number; target: Target }[]) =>
                  [...new Set(xs.map((x) => `${x.event}/${x.target}`))].sort();
                const candidates = mine.state.items.filter(
                  (x) => x.status === "candidate" && !mine.state.inUnit(x, "existence"),
                );
                const keys = new Set(closed(candidates));
                expect(
                  closed(candidates.filter((x) => mine.state.closedCandidate(x.event, x.target))),
                ).toEqual(
                  closed(
                    ref.items.filter((x) => x.status === "candidate" && x.closed === true),
                  ).filter((x) => keys.has(x)),
                );
                if (
                  [...taken].some((k) => Number(k.slice(0, k.indexOf("/"))) < at) &&
                  kept.some((o) => o.op > at)
                )
                  h.hit();
              }
            }),
          ),
          { numRuns: propRuns(600) },
        );
        h.check();
      });
});
