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
import { emptyState, judgeOp, view } from "./judge.ts";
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

// 03-deletion «Existence of a row or entity»: written back, a schema switch's constant is still what
// nobody said, also the second time; the same value somebody wrote is not.
it.each([
  ["cleared and undone", ["clear", "undo"], false],
  ["cleared and undone twice", ["clear", "undo", "clear", "undo"], false],
  ["cleared and written by somebody", ["clear", "write"], true],
] as const)("a row left with a constant, %s", (_, steps, stays) => {
  const was: TableSchema = { ...EVENT, required: [] };
  const write = (n: number, field: string, value: string | null) => ({
    kind: "write",
    op: n * 10,
    event: n * 10 + 1,
    seen: n * 10 - 1,
    fields: { [field]: { value, sources: [`S${n}`] } },
    acknowledge: ["overwrite"],
  });
  const all = [
    write(1, "f2", "1"),
    ...steps.map((x, i) =>
      x === "undo"
        ? {
            kind: "undo",
            op: i * 10 + 20,
            event: i * 10 + 21,
            target: i * 10 + 10,
            seen: i * 10 + 19,
          }
        : write(i + 2, "f3", x === "clear" ? null : "constant"),
    ),
  ] as unknown as Op[];
  const { state, records, log, kept } = filledHistory(was, all, [
    { after: 1, field: "f3" as FieldId },
  ]);
  expect(kept).toHaveLength(all.length);
  const mine = replayDeletion(
    state.table,
    records,
    deletedContributions(kept, new Set(["S1"]), false),
  );
  const deletion = { kind: "deletion", op: 100, id: "d", sources: ["S1"] } as const;
  expect(view(mine.state).exists).toBe(stays);
  // As releases before 0.7.2 recorded a second write-back: carried from the first.
  const back = records.filter((r) => r.kind === "undo");
  const carrying = records.map((r) =>
    r !== back[1] || !("items" in r)
      ? r
      : {
          ...r,
          items: r.items.map(({ constSource: _, ...x }) => ({
            ...x,
            carried: [{ event: back[0]?.event as Seq, target: x.target, k: 0 }],
          })),
        },
  ) as readonly OpRecord[];
  expect(view(new RowState(state.table, carrying)).exists).toBe(true);
  const asRecorded = new RowState(
    state.table,
    carrying.filter((r) => r.event !== 11),
  );
  expect(view(asRecorded).exists).toBe(stays);
  expect(evaluateLog(was, [...log, deletion]).final.exists).toBe(stays);
});

/**
 * A switch that makes `field` required and fills it with a constant, after the first `after`
 * operations. The fields that decide whether there is a value stay those of before: one a constant
 * filled is none of them (03-deletion «Existence of a row or entity»), as the product has it
 * (`tableShape`, ../write/plan.test.ts). The product also asks a write that begins a value for the
 * filled field; these histories do not.
 */
interface Filling {
  readonly after: number;
  readonly field: FieldId;
}

/**
 * `all` judged on a table of `was`, with `switches` among them, here and by the evaluator, which also
 * says where each constant goes. `log` has the switches, `kept` only the operations accepted.
 */
function filledHistory(was: TableSchema, all: readonly Op[], switches: readonly Filling[]) {
  const cells = (x: TableSchema) => ({
    ...shape(x),
    fields: ["f1", "f2", "f3"] as FieldId[],
    referable: true,
  });
  const table = cells(was);
  let records: OpRecord[] = [];
  let state = emptyState(table);
  const log: LogEntry[] = [];
  const kept: Op[] = [];
  let filled = 0;
  const cross = ({ field }: Filling, n: number) => {
    const last = Math.max(0, ...log.map((o) => ("op" in o ? o.op : 0)));
    const at = last + 1 / 4;
    const s: SwitchOp = {
      kind: "switch",
      op: at,
      event: at,
      schema: was,
      constraints: { [field]: { required: true } },
      backfill: { [field]: "constant" },
    };
    const given = evaluateLog(was, [...log, s]).final.items.filter((x) => x.event === at);
    filled += given.length;
    records = acrossSwitches(
      [
        {
          op: at,
          event: at,
          from: table,
          to: table,
          convert: (_: Target, c: ItemContent) => c,
          closes: new Set<FieldId>(),
          fills: given.map((x) => ({
            target: x.target as Target,
            k: x.k,
            status: "applied",
            valid: x.valid,
            content: { kind: "value", value: "constant" },
            deps: [],
            schemaConst: { sv: n + 2, field },
          })),
        },
      ],
      records,
    );
    state = new RowState(table, records);
    log.push(s);
  };
  for (let i = 0; i <= all.length; i++) {
    for (const [n, x] of switches.entries()) if (x.after === i) cross(x, n);
    const o = all[i];
    if (o === undefined) break;
    try {
      const r = judgeOp(state, toInput(o));
      records = [...records, r.judgement.record];
      state = r.state;
      kept.push(o);
      log.push(o);
    } catch (e) {
      if (!(e instanceof JudgeError)) throw e;
    }
  }
  const undecided = new Set(
    records.filter((r) => r.kind === "undo" && r.status === "awaiting").map((r) => r.event),
  );
  const listed = (xs: Parameters<typeof items>[0]) =>
    items(xs.filter((x) => !undecided.has(x.event)));
  expect(listed(state.items)).toEqual(listed(evaluateLog(was, log).final.items));
  return { state, records, log, kept, filled, listed };
}

/**
 * `all` judged on a table of `was`, with `switches` among them, then the deletion of `deleted` (a
 * source, or its place among those cited), here and by the evaluator, which also says where each
 * constant goes: both leave the same. How many stretches were filled and how many are left; nothing
 * where this version refuses the deletion.
 */
function filledThenDeleted(
  was: TableSchema,
  all: readonly Op[],
  switches: readonly Filling[],
  deleted: string | number,
): { filled: number; left: number } | undefined {
  const x = deletedAfterFilling(was, all, switches, deleted);
  return x === undefined
    ? undefined
    : { filled: x.filled, left: x.items.filter((y) => y.schemaConst !== undefined).length };
}

/** See `filledThenDeleted`: the items it leaves. */
function deletedAfterFilling(
  was: TableSchema,
  all: readonly Op[],
  switches: readonly Filling[],
  deleted: string | number,
) {
  const { state, records, log, kept, filled, listed } = filledHistory(was, all, switches);
  const cited = [...new Set(kept.flatMap(sourcesOf))].sort();
  if (cited.length === 0) return undefined;
  const source = typeof deleted === "string" ? deleted : (cited[deleted % cited.length] as string);
  let mine: ReturnType<typeof replayDeletion>;
  try {
    mine = replayDeletion(
      state.table,
      records,
      deletedContributions(kept, new Set([source]), true),
    );
  } catch (e) {
    if (e instanceof JudgeError && e.reason === "not_implemented") return undefined;
    throw e;
  }
  const op = Math.ceil(Math.max(...log.map((o) => ("event" in o ? o.event : 0)))) + 1;
  const ref = evaluateLog(was, [...log, { kind: "deletion", op, id: "d", sources: [source] }]);
  expect(listed(mine.state.items)).toEqual(listed(ref.final.items));
  return { filled, items: mine.state.items, ops: kept.length };
}

// Each switch fills a constant on the row as the version before it has it: which fields decide
// whether the entity has a value is that version's.
describe("a state table, two switches each filling a constant", () => {
  const F1 = "f1" as FieldId;
  const F2 = "f2" as FieldId;
  const F3 = "f3" as FieldId;
  const requiring = (...required: FieldId[]): TableSchema => ({ ...STATE, required });
  const days = (from: string, to?: string) => ({
    from: { mode: "given", value: from },
    to: to === undefined ? { mode: "open" } : { mode: "given", value: to },
  });
  const wrote = (n: number, valid: object, field: FieldId, value: string | null, seen = n - 1) =>
    ({
      kind: "write",
      op: n * 10,
      event: n * 10 + 1,
      seen: seen * 10,
      valid,
      fields: { [field]: { value, sources: [`S${n}`] } },
      acknowledge: ["overwrite"],
    }) as unknown as Op;

  it("any history, no field required at first", () => {
    const h = new Hits(0.2);
    fc.assert(
      fc.property(
        scenario(true),
        fc.nat(),
        fc.nat(),
        fc.nat(),
        h.track(({ ops, decisions }, where, between, pick) => {
          const all = judged(requiring(), ops, decisions).steps.map((x) => x.op);
          fc.pre(all.length > 1);
          const first = 1 + (where % (all.length - 1));
          const second = first + (between % (all.length - first + 1));
          const r = filledThenDeleted(
            requiring(),
            all,
            [
              { after: first, field: F3 },
              { after: second, field: F2 },
            ],
            pick,
          );
          if (r !== undefined && r.left < r.filled) h.hit();
        }),
      ),
      { numRuns: propRuns(600) },
    );
    h.check();
  });

  // What a deletion is for, whatever the two sides above agree on: once everything said of a day is
  // deleted, no constant's stretch begins or ends there. A day said with no source is left out.
  it("a day all of whose sources are deleted is no end of a constant's stretch", () => {
    const h = new Hits(0.3);
    const said = (o: Op): string[] =>
      "valid" in o && typeof o.valid === "object"
        ? [o.valid.from, o.valid.to].flatMap((x) =>
            x?.mode === "given" ? [x.value as string] : [],
          )
        : [];
    fc.assert(
      fc.property(
        scenario(true),
        fc.nat(),
        fc.nat(),
        h.track(({ ops, decisions }, where, between) => {
          const all = judged(requiring(), ops, decisions).steps.map((x) => x.op);
          fc.pre(all.length > 1);
          const first = 1 + (where % (all.length - 1));
          const second = first + (between % (all.length - first + 1));
          const { state, records, kept } = filledHistory(requiring(), all, [
            { after: first, field: F3 },
            { after: second, field: F2 },
          ]);
          const ends = (xs: RowState["items"]) =>
            new Set(
              xs
                .filter((x) => x.schemaConst !== undefined)
                .flatMap((x) => x.valid.flatMap((v) => [v.from, v.to]))
                .filter((d) => d !== null),
            );
          for (const day of ends(state.items)) {
            const by = kept.filter((o) => said(o).includes(day));
            if (by.length === 0 || by.some((o) => sourcesOf(o).length === 0)) continue;
            const gone = new Set(by.flatMap(sourcesOf));
            try {
              const left = replayDeletion(
                state.table,
                records,
                deletedContributions(kept, gone, true),
              );
              expect(ends(left.state.items)).not.toContain(day);
              h.hit();
            } catch (e) {
              if (!(e instanceof JudgeError && e.reason === "not_implemented")) throw e;
            }
          }
        }),
      ),
      { numRuns: propRuns(300) },
    );
    h.check();
  });

  // The other direction, again whatever the two sides agree on: a source takes no stretch with it
  // where neither what cites it, nor what carries that, has one of the stretch's days anywhere.
  it("a source that has neither day of a constant's stretch does not take it away", () => {
    const h = new Hits(0.2);
    fc.assert(
      fc.property(
        scenario(true),
        fc.nat(),
        fc.nat(),
        h.track(({ ops, decisions }, where, between) => {
          const all = judged(requiring(), ops, decisions).steps.map((x) => x.op);
          fc.pre(all.length > 1);
          const first = 1 + (where % (all.length - 1));
          const second = first + (between % (all.length - first + 1));
          const { state, records, log, kept } = filledHistory(requiring(), all, [
            { after: first, field: F3 },
            { after: second, field: F2 },
          ]);
          const filled = state.items.filter((x) => x.schemaConst !== undefined);
          const key = (x: { event: number; target: string; valid: unknown }) =>
            `${x.event}/${x.target} ${JSON.stringify(x.valid)}`;
          const op = Math.ceil(Math.max(...log.map((o) => ("event" in o ? o.event : 0)))) + 1;
          for (const source of new Set(kept.flatMap(sourcesOf))) {
            const by = new Set<number>(
              kept.filter((o) => sourcesOf(o).includes(source)).map((o) => o.event),
            );
            for (let n = -1; n !== by.size; ) {
              n = by.size;
              for (const x of state.items)
                if ((x.carried ?? []).some((c) => by.has(c.event))) by.add(x.event);
            }
            const said = JSON.stringify(
              [kept, records, state.items].map((xs) =>
                (xs as readonly { event: number }[]).filter((x) => by.has(x.event)),
              ),
            );
            const others = filled.filter((x) =>
              x.valid.every((v) => [v.from, v.to].every((d) => d === null || !said.includes(d))),
            );
            if (others.length === 0) continue;
            let mine: ReturnType<typeof replayDeletion>;
            try {
              mine = replayDeletion(
                state.table,
                records,
                deletedContributions(kept, new Set([source]), true),
              );
            } catch (e) {
              if (e instanceof JudgeError && e.reason === "not_implemented") continue;
              throw e;
            }
            const deletion = { kind: "deletion", op, id: "d", sources: [source] } as const;
            const ref = evaluateLog(requiring(), [...log, deletion]).final;
            expect(mine.state.items.map(key)).toEqual(expect.arrayContaining(others.map(key)));
            expect(ref.items.map(key)).toEqual(expect.arrayContaining(others.map(key)));
            h.hit();
          }
        }),
      ),
      { numRuns: propRuns(300) },
    );
    h.check();
  });

  // The write taken gives the stretch its first day; the one decided against says nothing of it.
  it("a candidate not taken is no source of a stretch beginning with the one taken", () => {
    const both = days("2026-11-01", "2026-11-07");
    const all = [
      wrote(1, days("2026-11-01"), F2, "1"),
      wrote(2, both, F2, "2"),
      wrote(3, both, F2, "3", 1),
      wrote(4, both, F2, "4", 1),
      {
        kind: "resolve",
        op: 50,
        event: 51,
        decision: "take_candidate",
        candidates: [31, 41],
        unit: F2,
        take: 41,
      } as unknown as Op,
    ];
    const fill = [{ after: 5, field: F3 }];
    expect(filledThenDeleted(requiring(), all, fill, "S3")).toEqual({ filled: 1, left: 1 });
    expect(filledThenDeleted(requiring(), all, fill, "S4")).toEqual({ filled: 1, left: 0 });
  });

  // From 11-05, its write undone, only the first constant gives the entity a value, up to 11-10,
  // where a write on that field, not one of those defining "has a value", lies over it: the second
  // stretch ends there.
  it("a value a constant gave, ended by a write over it: that write is a source of the next stretch", () => {
    const all = [
      wrote(1, days("2026-11-01", "2026-11-05"), F2, "1"),
      wrote(2, days("2026-11-05", "2026-11-20"), F2, "2"),
      {
        kind: "undo",
        op: 30,
        event: 31,
        target: 20,
        includeLater: false,
        acknowledge: ["overwrite"],
      } as unknown as Op,
      wrote(4, days("2026-11-10", "2026-11-20"), F3, "x"),
    ];
    const fill = [
      { after: 2, field: F3 },
      { after: 4, field: F1 },
    ];
    expect(filledThenDeleted(requiring(F2), all, fill, "S4")).toEqual({ filled: 2, left: 1 });
  });

  // The conflicting write read the first version, where only the constant ends at 11-03: the day is
  // the constant's source's, which is not deleted when the constant goes with its other one (#1957).
  const conflicting = (n: number, from: string, seen: number) =>
    ({
      ...wrote(n, { from: days(from).from, to: { mode: "next_change" } }, F2, "9", seen),
      acknowledge: undefined,
    }) as unknown as Op;
  const takePrevious = (n: number, of: number, unit: unknown) =>
    ({
      kind: "resolve",
      op: n * 10,
      event: n * 10 + 1,
      decision: "take_previous",
      candidates: [of * 10 + 1],
      unit,
    }) as unknown as Op;

  it("a day a constant and a revoke gave, the constant gone: what was put back stops there", () => {
    const all = [
      wrote(1, days("2026-10-01"), F2, "1"),
      {
        kind: "revoke",
        op: 20,
        event: 21,
        seen: 10,
        seenCurrent: true,
        valid: days("2026-11-03", "2026-11-07"),
      } as unknown as Op,
      { kind: "revoke", op: 30, event: 31, seen: 20, seenCurrent: true } as unknown as Op,
      { kind: "undo", op: 40, event: 41, target: 30, includeLater: false } as unknown as Op,
      conflicting(5, "2026-11-01", 1),
      takePrevious(6, 5, "existence"),
    ];
    const fill = [{ after: 2, field: F3 }];
    expect(filledThenDeleted(requiring(), all, fill, "S1")).toEqual({ filled: 2, left: 1 });
  });

  it("a day a constant and a kept write gave, the constant gone: a value written later stays", () => {
    const later = wrote(5, days("2026-10-20"), F2, "3") as unknown as { fields: object };
    const all = [
      wrote(1, days("2026-11-07"), F2, "1"),
      wrote(2, days("2026-10-10", "2026-11-03"), F2, "5"),
      wrote(3, days("2026-10-01", "2026-10-10"), F2, "2"),
      {
        ...later,
        fields: { ...later.fields, [F3]: { value: "y", sources: ["S5"] } },
      } as unknown as Op,
      conflicting(6, "2026-10-15", 1),
      takePrevious(7, 6, [F2]),
    ];
    const fill = [{ after: 3, field: F3 }];
    expect(filledThenDeleted(requiring(), all, fill, "S3")).toEqual({ filled: 2, left: 1 });
  });

  // The other direction: 11-03 is the second write's alone, and it is deleted. The constant that ended
  // there does not state the day in its place, so what was taken runs on to 11-07.
  it("a day a constant gave, its sources all deleted: what was taken runs on past it", () => {
    const all = [
      wrote(1, days("2026-11-07"), F2, "4"),
      wrote(2, days("2026-10-15", "2026-11-03"), F2, "4"),
      {
        ...conflicting(3, "2026-10-20", 1),
        fields: { [F2]: { value: "1", sources: ["S3"] } },
      } as unknown as Op,
      wrote(4, days("2026-11-01"), F2, "4"),
      { ...takePrevious(5, 3, [F2]), decision: "take_candidate", take: 31 } as unknown as Op,
    ];
    const fill = [{ after: 2, field: F3 }];
    expect(filledThenDeleted(requiring(), all, fill, "S2")).toEqual({ filled: 2, left: 1 });
  });

  // The conflict was taken back up to where the write on the other field gives the entity a value:
  // that write gave the day, and the constant's stretch beside begins (or ends) there (#1972).
  it.each([
    [
      "begins",
      days("2026-11-03", "2026-11-09"),
      days("2026-11-05", "2026-11-07"),
      days("2026-11-07", "2026-11-09"),
    ],
    [
      "ends",
      days("2026-11-01", "2026-11-07"),
      days("2026-11-03", "2026-11-05"),
      days("2026-11-01", "2026-11-03"),
    ],
  ])(
    "a stretch that %s where a previous value was put back up to: whoever gave that day is a source",
    (_, off, stale, other) => {
      const all = [
        wrote(1, days("2026-10-01"), F3, "a"),
        { kind: "revoke", op: 20, event: 21, seen: 10, seenCurrent: true, valid: off },
        { ...wrote(3, stale, F3, "b", 1), acknowledge: undefined },
        wrote(4, other, F2, "1"),
        takePrevious(5, 3, "existence"),
      ] as unknown as Op[];
      const fill = [{ after: 5, field: F3 }];
      expect(filledThenDeleted(requiring(), all, fill, "S4")).toEqual({ filled: 1, left: 0 });
    },
  );

  // The second write on the field gave the day the first now ends at, and stated it itself: it is
  // where the next field's write takes its end from, and the stretch before it ends there (#1972).
  it("a day the write after took its end's giver from: whoever stated it is a source", () => {
    const on = (n: number, valid: object, field: FieldId, seen: number) =>
      wrote(n, valid, field, "2", seen);
    const from = (day: string) => ({ from: days(day).from, to: { mode: "next_change" } });
    const all = [
      on(2, days("2026-11-03", "2026-11-09"), F3, 0),
      on(4, from("2026-11-05"), F3, 0),
      on(5, from("2026-11-05"), F2, 3),
    ];
    const fill = [{ after: 3, field: F2 }];
    expect(filledThenDeleted(requiring(), all, fill, "S4")).toEqual({ filled: 1, left: 0 });
  });

  // Two writes gave values in the revoke's hole, the second from where the first ends. The conflict
  // is taken back up to there: the second gives that day too, by what it filled (#1972).
  it("a stretch beginning where another write in the hole begins: that write is a source", () => {
    const all = [
      wrote(1, days("2026-10-01"), F3, "a"),
      {
        kind: "revoke",
        op: 20,
        event: 21,
        seen: 10,
        seenCurrent: true,
        valid: days("2026-11-03", "2026-11-09"),
      },
      { ...wrote(3, days("2026-11-05", "2026-11-07"), F3, "b", 1), acknowledge: undefined },
      wrote(4, days("2026-11-05", "2026-11-07"), F2, "1"),
      wrote(5, days("2026-11-07", "2026-11-09"), F2, "9"),
      takePrevious(6, 3, "existence"),
    ] as unknown as Op[];
    const fill = [{ after: 6, field: F3 }];
    expect(filledThenDeleted(requiring(), all, fill, "S5")).toEqual({ filled: 1, left: 0 });
  });

  // The undo puts the entity back from 11-07 on, where the write of S3 stops giving the state. The
  // one that repeated its value gives none, so the stretch does not go with it (#1972).
  it("a stretch ending where an undo put the entity back: not with a write that only repeated", () => {
    const span = days("2026-11-01", "2026-11-07");
    const all = [
      wrote(1, days("2026-10-01"), F2, "1"),
      {
        kind: "revoke",
        op: 20,
        event: 21,
        seen: 10,
        seenCurrent: true,
        valid: days("2026-11-05", "2026-11-11"),
      },
      wrote(3, span, F3, "2"),
      {
        ...wrote(5, span, F3, "2"),
        fields: { [F3]: { value: "2", sources: ["S5"], explicit: true } },
      },
      {
        kind: "undo",
        op: 60,
        event: 61,
        target: 20,
        includeLater: false,
        seen: 50,
        acknowledge: ["overwrite"],
      },
    ] as unknown as Op[];
    const fill = [{ after: 5, field: F2 }];
    expect(filledThenDeleted(requiring(), all, fill, "S5")).toEqual({ filled: 1, left: 1 });
    expect(filledThenDeleted(requiring(), all, fill, "S3")).toEqual({ filled: 1, left: 0 });
  });

  // The second write waited for a confirmation and took effect by it from the day it states itself,
  // where another write on another field first gave the entity a value: that one is no source (#1972).
  it("a stretch ending where a write confirmed begins: the write's own day, not another's there", () => {
    const all = [
      wrote(1, days("2026-11-09"), F2, "2"),
      { ...wrote(2, days("2026-11-07"), F2, "2"), acknowledge: undefined },
      wrote(3, days("2026-11-07"), F3, "3"),
      { kind: "confirm", op: 40, event: 41, target: 21 },
      wrote(5, days("2026-11-05", "2026-11-09"), F3, "3"),
    ] as unknown as Op[];
    const fill = [{ after: 5, field: F2 }];
    expect(filledThenDeleted(requiring(), all, fill, "S3")).toEqual({ filled: 1, left: 1 });
    expect(filledThenDeleted(requiring(), all, fill, "S2")).toEqual({ filled: 1, left: 0 });
  });

  // The write of S5 fills the hole of the revoke from the day it states itself, and the undo of the
  // revoke, which waited for its confirmation, takes that write back with it: it is a source too.
  it("a stretch ending where an undo that was confirmed put the entity back", () => {
    const all = [
      wrote(1, days("2026-11-05"), F3, "a"),
      {
        kind: "revoke",
        op: 20,
        event: 21,
        seen: 10,
        valid: days("2026-11-05", "2026-11-11"),
        validSources: ["S2"],
      },
      wrote(3, days("2026-11-01", "2026-11-07"), F2, "2"),
      wrote(5, days("2026-11-05"), F2, "1"),
      { kind: "undo", op: 53, event: 54, target: 20, includeLater: true, seen: 52 },
      { kind: "confirm", op: 55, event: 56, target: 54 },
    ] as unknown as Op[];
    const fill = [{ after: 6, field: F3 }];
    expect(filledThenDeleted(requiring(), all, fill, "S5")).toEqual({ filled: 1, left: 0 });
  });

  // The write of S4 gives the constant its first day and states 11-07 too, where the one of S2 ends
  // it. The candidate of S5 has 11-07 through the constant: with S2 deleted, S4 still states it, and
  // the decision stops there.
  it("a day reached through a constant: stated by a source of its other end", () => {
    const all = [
      wrote(2, days("2026-11-07", "2026-11-09"), F3, "2"),
      wrote(4, days("2026-11-01", "2026-11-07"), F2, "3"),
      {
        ...wrote(5, { ...days("2026-11-03"), to: { mode: "next_change" } }, F2, "9", 1),
        acknowledge: undefined,
      },
      wrote(6, days("2026-11-03"), F2, "2"),
      {
        ...wrote(8, days("2026-11-07", "2026-11-09"), F2, "9", 4),
        acknowledge: undefined,
      },
      {
        kind: "resolve",
        op: 83,
        event: 84,
        decision: "take_candidate",
        candidates: [51, 81],
        unit: F2,
        take: 51,
      },
    ] as unknown as Op[];
    const fill = [{ after: 2, field: F3 }];
    expect(filledThenDeleted(requiring(), all, fill, "S2")).toEqual({ filled: 1, left: 0 });
  });

  // The write of S4 begins the constant's stretch by its part from 11-01. That another part of it
  // ends on 11-07 is the doing of S3, no source: with S5 deleted, nobody states 11-07.
  it("a day another part of a source ends at is not stated by it", () => {
    const next = { ...days("2026-11-03"), to: { mode: "next_change" } };
    const all = [
      wrote(1, days("2026-11-01"), F1, "1"),
      wrote(2, days("2026-11-02", "2026-11-04"), F1, "2"),
      wrote(3, days("2026-11-07", "2026-11-08"), F1, "2"),
      {
        ...wrote(4, days("2026-11-01"), F1, "1", 1),
        fields: { [F1]: { value: "1", sources: ["S4"], explicit: true } },
        acknowledge: undefined,
      },
      wrote(5, days("2026-11-07", "2026-11-09"), F3, "2"),
      wrote(6, days("2026-11-01"), F2, "3"),
      { ...wrote(7, next, F2, "9", 0), acknowledge: undefined },
      wrote(8, days("2026-11-03"), F2, "2"),
      { ...wrote(9, days("2026-11-07", "2026-11-09"), F2, "9", 6), acknowledge: undefined },
      {
        kind: "resolve",
        op: 100,
        event: 101,
        decision: "take_candidate",
        candidates: [71, 91],
        unit: F2,
        take: 71,
      },
    ] as unknown as Op[];
    const fill = [{ after: 5, field: F3 }];
    const x = deletedAfterFilling(requiring(), all, fill, "S5");
    expect(x?.filled).toBe(2);
    expect(x?.items.filter((y) => y.event === 101).map((y) => y.valid)).toEqual([
      [{ from: "2026-11-03", to: null }],
    ]);
  });

  const undone = (n: number, target: number) => ({
    kind: "undo",
    op: n * 10,
    event: n * 10 + 1,
    target: target * 10,
    seen: n * 10 - 1,
    acknowledge: ["overwrite"],
  });
  /**
   * A write of S4 on `f1`, whose stretch the constant of `f3` begins with; the write of S5 on `f3`,
   * where it ends; a candidate on `f2` that ends with it, taken after `f2` was written over it. With
   * `cut`, a write of S2 on `f1` before that of S4 cuts it in two and does nothing else.
   */
  const cutHistory = (o: {
    /** The interval of S4, and what it says: the value already there, or another. */
    own: ReturnType<typeof days>;
    value: string;
    cut?: readonly [string, string] | undefined;
    /** Another value written over S4's from the second day on, that undone, the first day revoked. */
    putBack?: boolean;
    end?: string;
    over?: string;
    source?: string;
  }) => {
    const begins = o.putBack === true ? "2026-11-02" : "2026-11-01";
    const next = { ...days(begins), to: { mode: "next_change" } };
    const end = o.end ?? "2026-11-07";
    const cut = o.cut === undefined ? [] : [wrote(2, days(...o.cut), F1, "2")];
    const own = {
      ...wrote(4, o.own, F1, o.value, o.value === "1" ? 1 : 3),
      fields: {
        [F1]: {
          value: o.value,
          sources: [o.source ?? "S4"],
          explicit: true,
        },
      },
      acknowledge: o.value === "1" ? undefined : ["overwrite"],
    };
    const first = [
      ...(o.putBack === true
        ? [
            { ...own, op: 5, event: 6, seen: 0 },
            ...cut,
            wrote(5, days("2026-11-02", "2026-11-11"), F1, "5"),
            undone(6, 5),
            {
              kind: "revoke",
              op: 65,
              event: 66,
              seen: 61,
              valid: days("2026-11-01", "2026-11-02"),
              validSources: ["S6"],
            },
          ]
        : [wrote(1, days("2026-11-01"), F1, "1"), ...cut, own]),
      wrote(7, days(end, "2026-11-11"), F3, "2"),
    ];
    const all = [
      ...first,
      wrote(8, days(begins), F2, "3"),
      { ...wrote(9, next, F2, "9", 0), acknowledge: undefined },
      wrote(10, days(o.over ?? "2026-11-03"), F2, "2"),
      { ...wrote(11, days(end, "2026-11-11"), F2, "9", 8), acknowledge: undefined },
      {
        kind: "resolve",
        op: 120,
        event: 121,
        decision: "take_candidate",
        candidates: [91, 111],
        unit: F2,
        take: 91,
      },
    ] as unknown as Op[];
    return { all, fill: [{ after: first.length, field: F3 }] };
  };
  const taken = (h: ReturnType<typeof cutHistory>, deleted: string) => {
    const x = deletedAfterFilling(requiring(), h.all, h.fill, deleted);
    expect(x?.ops).toBe(h.all.length);
    return x?.items.filter((y) => y.event === 121) ?? [];
  };

  // The write of S4 states 11-07 itself. That of S2 cuts it in two, so the part that begins the
  // constant's stretch is not the one that ends there: the day is stated all the same, with S7
  // deleted, and what was taken stops there and names S4 for it, with the write of S2 as without.
  // Also where what the constant begins with is what an undo wrote back of it.
  it.each([
    ["cut in two by another write", { cut: ["2026-11-03", "2026-11-05"], value: "1" }],
    ["whole", { value: "1" }],
    [
      "cut in two, and written back by an undo",
      { cut: ["2026-11-03", "2026-11-05"], value: "3", putBack: true },
    ],
    ["whole, and written back by an undo", { value: "3", putBack: true }],
  ] as const)("a day a source stated itself, %s", (_, o) => {
    const own = days("2026-11-01", "2026-11-07");
    const from = "putBack" in o ? "2026-11-02" : "2026-11-01";
    const [x, ...rest] = taken(cutHistory({ own, ...o }), "S7");
    expect(rest).toEqual([]);
    expect(x?.valid).toEqual([{ from, to: "2026-11-07" }]);
    const by = "putBack" in o ? ["6/f1", "61/f1"] : ["41/f1"];
    expect(by).toContain(x?.deps.map((d) => `${d.event}/${d.target}`).find((d) => by.includes(d)));
    // With who stated it deleted too, nobody does: it runs on, cut or not.
    const [y] = taken(cutHistory({ own, ...o, source: "S7" }), "S7");
    expect(y?.valid).toEqual([{ from, to: null }]);
  });

  // No constant. The write of S3 states 11-07 itself, cut by that of S2, undone since, into a
  // candidate up to 11-11 and a corroboration after it: what S6 repeated from 11-07 on rests on the
  // latter. With S5 deleted the day is stated all the same, and the later value of S7 stays.
  const stale = (n: number, valid: object, value: string, seen: number) => ({
    ...wrote(n, valid, F2, value, seen),
    fields: { [F2]: { value, sources: [`S${n}`], explicit: true } },
    acknowledge: undefined,
  });
  const takenOf = (all: readonly unknown[], source: string) => {
    const x = deletedAfterFilling(requiring(), all as Op[], [], source);
    expect(x?.ops).toBe(all.length);
    return x?.items.filter((y) => y.event === 81) ?? [];
  };
  const take = (n: number, ...others: number[]) => ({
    kind: "resolve",
    op: 80,
    event: 81,
    decision: "take_candidate",
    candidates: [...others, n].map((x) => x * 10 + 1),
    unit: F2,
    take: n * 10 + 1,
  });
  it("a day a write cut in two stated, no constant: a later value there stays", () => {
    const all = [
      wrote(1, days("2026-10-01"), F2, "1"),
      wrote(2, days("2026-11-01", "2026-11-11"), F2, "2"),
      stale(3, days("2026-11-07", "2026-11-13"), "1", 1),
      undone(4, 2),
      wrote(5, days("2026-11-01", "2026-11-07"), F2, "4"),
      stale(6, { ...days("2026-11-01"), to: { mode: "next_change" } }, "1", 4),
      wrote(7, days("2026-11-05", "2026-11-11"), F2, "5"),
      take(6),
    ];
    const [x] = takenOf(all, "S5");
    expect(x?.valid).toEqual([{ from: "2026-11-05", to: "2026-11-07" }]);
    // Only parts that end there are named for it.
    expect(x?.deps.map((d) => `${d.event}/${d.k}`)).toContain("31/0");
  });
  it("a day a write cut in two stated, no constant: a correction of a stretch that ends there", () => {
    const all = [
      wrote(1, days("2026-10-01"), F2, "1"),
      wrote(2, days("2026-11-05", "2026-11-20"), F2, "2"),
      stale(3, days("2026-10-10", "2026-11-10"), "1", 1),
      wrote(4, days("2026-11-10", "2026-11-15"), F2, "4"),
      { ...stale(5, days("2026-11-07"), "2", 3), valid: "corrected_span", now: "2026-11-07" },
      wrote(6, days("2026-11-06", "2026-11-12"), F2, "5"),
      take(5),
    ];
    const [x] = takenOf(all, "S4");
    expect(x?.valid).toEqual([{ from: "2026-11-10", to: "2026-11-12" }]);
  });

  // S8 rests on S4 for where it begins only, and S4 as a whole ends on 11-11: it states that day for
  // S8 too, whichever stretch of S8 the day is between.
  it("a day a write cut in two stated, no constant: of a correction that rests on it by another stretch", () => {
    const all = [
      wrote(1, days("2026-11-01"), F2, "1"),
      wrote(2, days("2026-11-03", "2026-11-13"), F2, "2"),
      stale(4, days("2026-11-01", "2026-11-11"), "1", 1),
      undone(5, 2),
      wrote(6, days("2026-11-11", "2026-11-13"), F2, "4"),
      wrote(7, days("2026-11-07", "2026-11-09"), F2, "4"),
      { ...stale(8, {}, "1", 5), valid: "corrected_span", now: "2026-11-12" },
      wrote(10, days("2026-11-05", "2026-11-13"), F2, "6"),
      { ...take(8, 4), op: 110, event: 111 },
    ];
    const x = deletedAfterFilling(requiring(), all as unknown as Op[], [], "S6");
    expect(x?.ops).toBe(all.length);
    expect(x?.items.filter((y) => y.event === 111).flatMap((y) => y.valid)).toEqual([
      { from: "2026-11-07", to: "2026-11-09" },
      { from: "2026-11-11", to: "2026-11-13" },
    ]);
  });

  // Whether another write cut a source in two says nothing of who states a day: what was taken has
  // the same days with it and without. The write that cuts has days nobody else has.
  describe("a write that only cuts a source moves no end of what was taken", () => {
    const ODD = ["2026-11-03", "2026-11-05", "2026-11-07", "2026-11-09"] as const;
    const EVEN = ["2026-11-02", "2026-11-04", "2026-11-06", "2026-11-08"] as const;
    type Day = (typeof ODD)[number];
    interface Shape {
      readonly to: Day | undefined;
      readonly value: "1" | "3";
      readonly putBack: boolean;
      readonly end: Day;
      readonly over: Day;
      readonly source: "S4" | "S7";
    }
    /** An undo that puts S2 back over S4 as well has to leave S4 both its ends. */
    const possible = (o: Shape, [from, to]: readonly [string, string]) =>
      !o.putBack || (from > "2026-11-02" && to < (o.to ?? "2026-12-01"));
    /** The source ends where the other write does, and is cut before that. */
    const cutBeforeEnd = (o: Shape, [, to]: readonly [string, string]) =>
      o.to === o.end && to < o.end;
    const check = (o: Shape, cut: readonly [string, string], deleted: string) => {
      const own = days("2026-11-01", o.to);
      const lands = (c?: readonly [string, string]) => {
        const h = cutHistory({ ...o, own, cut: c });
        return deletedAfterFilling(requiring(), h.all, h.fill, deleted)
          ?.items.filter((x) => x.target === F2)
          .map((x) => [x.event, x.status, x.valid]);
      };
      expect(lands(cut), JSON.stringify({ ...o, cut, deleted })).toEqual(lands());
    };

    it("cut before the end two of them have, S7 deleted: every such case", () => {
      let cases = 0;
      for (const to of ODD)
        for (const value of ["1", "3"] as const)
          for (const putBack of [false, true])
            for (const over of ODD)
              for (const source of ["S4", "S7"] as const)
                for (const a of EVEN)
                  for (const b of EVEN.filter((x) => x > a)) {
                    const o: Shape = { to, value, putBack, end: to, over, source };
                    if (!cutBeforeEnd(o, [a, b]) || !possible(o, [a, b])) continue;
                    check(o, [a, b], "S7");
                    cases++;
                  }
      expect(cases).toBe(224);
    });

    it("any of them, any source deleted", () => {
      // The cases that matter most are all above: this only guards against the generator degrading.
      const h = new Hits(0.02);
      fc.assert(
        fc.property(
          fc.record({
            to: fc.option(fc.constantFrom(...ODD), { nil: undefined }),
            value: fc.constantFrom("1" as const, "3" as const),
            putBack: fc.boolean(),
            end: fc.constantFrom(...ODD),
            over: fc.constantFrom(...ODD),
            source: fc.constantFrom("S4" as const, "S7" as const),
          }),
          fc.uniqueArray(fc.constantFrom(...EVEN), { minLength: 2, maxLength: 2 }),
          fc.constantFrom("S1", "S4", "S7", "S8", "S10"),
          h.track((o, picked, deleted) => {
            const cut = [...picked].sort() as unknown as readonly [string, string];
            fc.pre(o.source !== deleted || deleted !== "S4");
            fc.pre(possible(o, cut));
            check(o, cut, deleted);
            if (cutBeforeEnd(o, cut)) h.hit();
          }),
        ),
        { numRuns: propRuns(300) },
      );
      h.check();
    });
  });

  // The undo confirmed last puts the revoke of S5 back up to 11-09, where the revoke of S9 begins.
  // The write of S4, on another field and before that revoke, ends there too and gives it no end.
  it("a write on another field ending where a confirmed undo's write-back does is no source", () => {
    const revoke = (n: number, valid: ReturnType<typeof days>) => ({
      kind: "revoke",
      op: n * 10,
      event: n * 10 + 1,
      seen: n * 10 - 10,
      valid,
      validSources: [`S${n}`],
    });
    const undo = (n: number, target: number) => ({
      kind: "undo",
      op: n * 10,
      event: n * 10 + 1,
      target: target * 10,
      seen: n * 10 - 1,
    });
    // Up to 11-09 the write covers nothing the undo puts back, also where it overlaps the hole of
    // another revoke: one undone before it, or one filled before it.
    const last = (first: readonly unknown[]) =>
      [
        wrote(1, days("2026-11-01"), F2, "1"),
        ...first,
        wrote(4, days("2026-11-03", "2026-11-09"), F1, "9"),
        revoke(5, days("2026-11-05", "2026-11-11")),
        undo(6, 5),
        wrote(7, days("2026-11-05", "2026-11-07"), F2, "2"),
        undo(8, 6),
        revoke(9, days("2026-11-09", "2026-11-13")),
        { kind: "confirm", op: 100, event: 101, target: 81 },
        undo(11, 9),
      ] as unknown as Op[];
    const elsewhere = revoke(2, days("2026-11-03", "2026-11-04"));
    for (const first of [
      [],
      [elsewhere, undo(3, 2)],
      [elsewhere, wrote(3, days("2026-11-03", "2026-11-04"), F2, "5")],
    ]) {
      const all = last(first);
      const fill = [{ after: all.length, field: F3 }];
      expect(filledThenDeleted(requiring(F2), all, fill, "S4")).toEqual({ filled: 2, left: 2 });
      expect(filledThenDeleted(requiring(F2), all, fill, "S9")).toEqual({ filled: 2, left: 1 });
    }
  });
});
