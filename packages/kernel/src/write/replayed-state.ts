// The values a target had after an operation, had some of the deletions then pending never been
// confirmed (the decision record premises-under-deletion.md §2): the
// version table holds what all of them together left, so they are the replay's, of the operations
// up to there with the other deletions then pending.

import type { CompiledBaseTable, FieldId, FieldValue, Seq } from "@fluxvita/saveslot-contract-core";
import type { SlotVersion } from "../apply/shapes.ts";
import type { EntitySegment, Range, TargetState } from "../delta/types.ts";
import { JudgeError } from "../judge/errors.ts";
import { view } from "../judge/judge.ts";
import { replaySteps } from "../judge/replay-deletion.ts";
import { EVERYTHING, effective, later, type RowState } from "../judge/state.ts";
import type { ReadTx } from "../store/ports.ts";
import type { RestorePoint } from "../store/restore-point.ts";
import { takingTurns } from "../store/turns.ts";
import { WHOLE, within } from "../time/index.ts";
import {
  othersOf,
  type PriorDeletion,
  type PriorLog,
  priorDeletions,
  rowInputs,
  takenBy,
} from "./deletion-row.ts";
import { droppedIn, replayShape } from "./plan.ts";
import { everConfirmsOthers, rowEvents } from "./reads.ts";
import type { RowContext } from "./record.ts";
import { crossingsOf, withFills } from "./switched.ts";

/** A replayed row or entity as the version table would have it, sources left out. */
export function targetStateOf(state: RowState): TargetState {
  const fields = state.table.fields;
  if (!state.isState) {
    const revoked = state.revoked(EVERYTHING);
    const presence = revoked ? "revoked" : view(state).exists ? "live" : "absent";
    const out: Record<FieldId, { value: FieldValue; source: string }> = Object.create(null);
    for (const f of fields) {
      // A revoke leaves a row's values in the version table: the last one given, revoked or not.
      const by = state.items
        .filter(
          (x) =>
            x.target === f &&
            x.status === "applied" &&
            (x.content.kind === "value" || x.content.kind === "no_value") &&
            !state.registeredOn(x, WHOLE, EVERYTHING),
        )
        .reduce<RowState["items"][number] | undefined>(
          (last, x) => (last === undefined || later(x, last) ? x : last),
          undefined,
        );
      const value = presence !== "absent" && by?.content.kind === "value" ? by.content.value : null;
      out[f] = { value, source: "" };
    }
    return { kind: "row", presence, fields: out };
  }
  const segments: EntitySegment[] = [];
  const revoked: Range[] = [];
  for (const s of state.pieces()) {
    const range = { from: s.from ?? "", to: s.to };
    const on = fields.map((f) => state.fieldState(f, s, EVERYTHING));
    if (state.hasValue(s, EVERYTHING)) {
      const values: Record<FieldId, FieldValue> = Object.create(null);
      const source: Record<FieldId, string> = Object.create(null);
      for (const [i, f] of fields.entries()) {
        const x = on[i];
        values[f] = x?.kind === "value" ? x.value : null;
        source[f] = "";
      }
      segments.push({ ...range, values, source });
    } else if (
      // The version table marks a revoke only where a value in effect lies under it.
      on.some((x) => x.kind === "hole") &&
      state.items.some((x) => x.target !== "existence" && effective(x.status) && within(s, x.valid))
    )
      revoked.push(range);
  }
  return { kind: "entity", segments, revoked };
}

/**
 * Reads row `id` of `t` after operation `v` with only the deletions confirmed up to there that are
 * not cancelled by now, and those of `counted` (their confirmations' `seq`), cancelled since, which
 * the caller takes to be pending at `v`. `undefined`: this version does not replay the row.
 *
 * `upTo`: the row's operations up to that one only, with the same deletions, those confirmed after
 * it included: what it would have been after that operation without what they take away.
 */
export async function replayedReader(
  tx: ReadTx,
  slot: string,
  t: CompiledBaseTable,
  id: string,
  versions: readonly SlotVersion[],
  restores: readonly RestorePoint[],
): Promise<
  (v: number, counted?: ReadonlySet<number>, upTo?: number) => Promise<RowState | undefined>
> {
  const compiled = versions.map((x) => x.compiled);
  const shape = replayShape(t, versions);
  const ctx: RowContext = {
    ...(droppedIn(compiled, t.id) ? { dropped: true as const } : {}),
    crossings: crossingsOf(versions, t.id, shape.referable),
    table: t.id,
    target: shape.kind === "state" ? { entity: id as never } : { row: id as never },
    shape,
    granularity: t.time.type === "state" ? t.time.granularity : "date",
    restores,
  };
  const events = await rowEvents(tx, t.id, id, { includePendingDeletionBlocks: true });
  const prior = await priorDeletions(tx, slot);
  const everOthers = await everConfirmsOthers(tx, slot);
  // One carried out on the row, though after `v`: its words are gone, and without them the replay
  // would give the row as if that deletion had not been.
  const own = new Set(events.map((e) => e.header.seq as number));
  const erased = prior.events.some(
    (e) =>
      e.header.type === "deletion.executed" &&
      ((e.blocks["positions"] ?? []) as { seq: number }[]).some((p) => own.has(p.seq)),
  );
  const pendingAgain = async (d: PriorDeletion): Promise<PriorDeletion> => ({
    ...d,
    state: "pending",
    deleted: await takenBy(tx, slot, prior.events.find((e) => e.header.seq === d.seq)?.blocks),
  });
  let filled: ReturnType<typeof withFills> | undefined;
  return async (v, counted = new Set(), upTo = v) => {
    if (erased) return undefined;
    const until = events.filter((e) => (e.header.op ?? e.header.seq) <= upTo);
    // The states of the deletions are those of now, but for the ones counted: any other cancelled
    // since does not count.
    const then: PriorLog = {
      deletions: await Promise.all(
        prior.deletions
          .filter((d) => d.seq <= v)
          .map((d) => (counted.has(d.seq) ? pendingAgain(d) : d)),
      ),
      events: prior.events.filter((e) => (e.header.op ?? e.header.seq) <= (v as Seq)),
    };
    filled ??= withFills(tx, ctx, ctx.crossings ?? [], versions, slot, id, events, prior);
    const crossings = await filled;
    // A constant a switch after `upTo` filled in was not there yet; its other changes are read back.
    const inputs = rowInputs(
      {
        ...ctx,
        crossings: crossings.map((x) => ((x.event as number) <= upTo ? x : { ...x, fills: [] })),
      },
      until,
      then,
    );
    if ("kind" in inputs) return undefined;
    const others = everOthers
      ? await othersOf(tx, inputs.records, until, id)
      : { confirms: new Set<number>(), actorOf: new Map(), referenced: new Set<number>() };
    try {
      const { state } = await takingTurns(
        replaySteps(
          shape,
          inputs.records,
          inputs.pendingBefore,
          [],
          inputs.latest,
          new Set(),
          inputs.keptEffective,
          undefined,
          others,
        ),
      );
      return state;
    } catch (e) {
      if (e instanceof JudgeError && e.reason === "not_implemented") return undefined;
      throw e;
    }
  };
}
