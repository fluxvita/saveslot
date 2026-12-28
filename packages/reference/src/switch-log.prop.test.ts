// A schema switch that changes kilograms to grams, exactly, changes nothing but the notation: a log
// with it, whatever is written after it given in grams, evaluates at every step to what the same
// log without it evaluates to, in grams. Deletions, cancellations, conflicts and reverts on either
// side of the switch included (03-deletion «Replay rules», "Across a schema switch"). Fictional data.

import type { FieldId, FieldValue } from "@fluxvita/saveslot-contract-core";
import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { evaluateLog } from "./evaluate.ts";
import type { LogEntry, SwitchOp, TableSchema } from "./model.ts";
import type { Conversion } from "./switch.ts";
import {
  EVENT,
  Hits,
  propRuns,
  revertSkeleton,
  STATE,
  scenario,
  stale,
  withSteps,
} from "./testing/index.fixture.ts";
import { stateWithoutIndices } from "./views.ts";

vi.setConfig({ testTimeout: 90_000 });
const SEED = process.env["PROP_SEED"] === undefined ? undefined : Number(process.env["PROP_SEED"]);
fc.configureGlobal({
  interruptAfterTimeLimit: 80_000,
  markInterruptAsFailure: true,
  ...(SEED !== undefined ? { seed: SEED } : {}),
  ...(process.env["PROP_PATH"] ? { path: process.env["PROP_PATH"], endOnFailure: true } : {}),
});

const TO_G: Conversion = {
  kind: "number",
  from: { unit: "kg", factor: "1000", scale: 6, rounding: "half_up" },
  to: { unit: "g", factor: "1", scale: 6, rounding: "half_up" },
};
const kg = (v: string) => ({ value: v, unit: "kg" }) as FieldValue;
const g = (v: string) => ({ value: v === "0" ? "0" : `${v}000`, unit: "g" }) as FieldValue;

/** The entry with each value it writes given by `as`. */
const written = (e: LogEntry, as: (v: string) => FieldValue): LogEntry =>
  e.kind !== "write"
    ? e
    : {
        ...e,
        fields: Object.fromEntries(
          Object.entries(e.fields).map(([f, x]) => [
            f,
            x === undefined || typeof x.value !== "string" ? x : { ...x, value: as(x.value) },
          ]),
        ),
      };

/** Every kilogram value in `x` in grams. */
const inGrams = (x: unknown): unknown =>
  JSON.parse(
    JSON.stringify(x, (_, v) =>
      typeof v === "object" && v !== null && v.unit === "kg" ? g(v.value as string) : v,
    ),
  );

describe("a change of unit inside a log changes only the notation", () => {
  for (const [kind, schema] of [
    ["event", EVENT],
    ["state", STATE],
  ] as const satisfies readonly (readonly [string, TableSchema])[]) {
    it(`${kind} table`, () => {
      // A hit: something was written before the switch and a deletion after it changes the row.
      const h = new Hits(0.3);
      const state = kind === "state";
      fc.assert(
        fc.property(
          fc.oneof(scenario(state), withSteps(state, stale, 2), revertSkeleton(state)),
          fc.nat(),
          fc.boolean(),
          fc.boolean(),
          h.track(({ ops, a, b }, at, back, execute) => {
            fc.pre(ops.length > 0);
            const last = Math.max(...ops.map((o) => o.op));
            const tail: LogEntry[] = [
              { kind: "deletion", op: last + 10, id: "d1", sources: a },
              {
                kind: "deletion",
                op: last + 20,
                id: "d2",
                sources: b.filter((x) => !a.includes(x)),
              },
              ...(back ? [{ kind: "cancel" as const, op: last + 30, id: "d1" }] : []),
              ...(execute ? [{ kind: "execute" as const, op: last + 40, id: "d2" }] : []),
            ];
            const log: LogEntry[] = [...ops, ...tail];
            const i = 1 + (at % (log.length - 1));
            const op = (log[i] as LogEntry).op - 0.5;
            const s: SwitchOp = {
              kind: "switch",
              op,
              event: op,
              schema,
              conversions: Object.fromEntries(["f1", "f2", "f3"].map((f) => [f as FieldId, TO_G])),
            };
            const plain = evaluateLog(
              schema,
              log.map((e) => written(e, kg)),
            ).steps;
            const mixed = evaluateLog(schema, [
              ...log.map((e) => written(e, e.op < op ? kg : g)),
              s,
            ]).steps.filter((x) => x.entry !== s);
            const of = (steps: typeof plain) =>
              steps.map((x) => ({
                op: x.entry.op,
                refused: x.refused,
                rejected: x.rejected,
                state: x.entry.op > op ? stateWithoutIndices(x.state) : undefined,
              }));
            const now = of(mixed);
            expect(now).toEqual(inGrams(of(plain)));
            const deletion = now.findIndex((x) => x.op === last + 10);
            if (
              op < last + 10 &&
              JSON.stringify(now[deletion]?.state) !== JSON.stringify(now[deletion - 1]?.state)
            )
              h.hit();
          }),
        ),
        { numRuns: propRuns(600) },
      );
      h.check();
    });
  }
});
