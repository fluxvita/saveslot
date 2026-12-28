// `history`: the mode and the target, then `timeline`, `as_of` or `changes` (04-contract-types.md §4.5).

import type { KernelErrorDetail } from "@fluxvita/saveslot-contract-core";
import { get, isObj } from "../request/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { changesInTx } from "./changes.ts";
import {
  asOfInTx,
  asOfTarget,
  droppedUnder,
  type HistoryInput,
  type HistoryOutput,
  historyMode,
  historyTarget,
} from "./history.ts";
import { withRenamed } from "./slots.ts";
import { timelineInTx } from "./timeline.ts";
import {
  type AsOfResult,
  type ChangesResult,
  invalid,
  ReadError,
  type TimelineResult,
} from "./types.ts";

async function answered(
  tx: ReadTx,
  input: HistoryInput,
): Promise<HistoryOutput<TimelineResult | AsOfResult | ChangesResult>> {
  const params = input.params;
  if (!isObj(params)) throw invalid("malformed", "");
  const table = get(params, "table");
  const mode = historyMode(params, typeof table === "string" ? table : "");
  // A table named by a former name: the result says so (./slots.ts `withRenamed`).
  if (mode === "changes") {
    const target = await historyTarget(tx, params, input.visibility, mode);
    return withRenamed(await changesInTx(tx, input, params, target), target.named);
  }
  const target =
    mode === "as_of"
      ? await asOfTarget(tx, input, params)
      : await historyTarget(tx, params, input.visibility);
  return withRenamed(
    mode === "as_of"
      ? await asOfInTx(tx, input, params, target)
      : await timelineInTx(tx, input, params, target),
    target.named,
  );
}

/**
 * `history`. A name no table has, when a table was dropped under it: `dropped` says at which
 * operation, for a caller whose range has that table (04-contract §10).
 */
export async function historyInTx(
  tx: ReadTx,
  input: HistoryInput,
): Promise<HistoryOutput<TimelineResult | AsOfResult | ChangesResult>> {
  try {
    return await answered(tx, input);
  } catch (e) {
    const name = isObj(input.params) ? get(input.params, "table") : undefined;
    if (!(e instanceof ReadError) || e.code !== "unknown_table" || typeof name !== "string")
      throw e;
    const seq = await droppedUnder(tx, input.visibility, name);
    if (seq === undefined) throw e;
    throw new ReadError("unknown_table", e.message, {
      ...(e.detail as KernelErrorDetail<"unknown_table">),
      dropped: { seq },
    });
  }
}
