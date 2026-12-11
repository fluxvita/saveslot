// A write replacing a text value the caller was shown only in part (04-contract «Replacing a text
// value the caller was shown only in part»): a surface that shows long text values cut (MCP)
// passes its limit; a write giving a `text` field a value from the call, where the value it
// replaces is longer than that limit as it stood before the request (on a state table, on any
// stretch the op covers), is refused whole with `partially_shown`, unless the op carries
// `acknowledge: ["discard_unseen"]` with the explicit current `ver`. An undo, resolving an item and
// an insert are not judged here: they carry no text of the caller's, or replace nothing.

import type { BizPoint, FieldId, FieldValue, OpNumber } from "@fluxvita/saveslot-contract-core";
import { sameValue } from "../delta/index.ts";
import { type Limit, type RowState, resolveInterval } from "../judge/index.ts";
import type { NormalizedOp } from "../request/index.ts";

/** The first field an op replaces a value longer than `shown` of, with that value's length. */
export interface PartlyShown {
  readonly field: FieldId;
  /** The stored value's length, in code points. */
  readonly length: number;
}

/**
 * The op's first `text` field (in the order of its `set`) whose value it replaces is longer than
 * `shown` code points, as the row stood before request `op`. A field given the value it holds
 * replaces nothing. On a state table, the stretches the op covers are resolved as judging resolves
 * them, at the version the op saw (`seenAt`); the longest value on them counts.
 */
export function partlyShown(
  state: RowState,
  o: {
    readonly fields: NormalizedOp["fields"];
    readonly valid: NormalizedOp["valid"];
  },
  textFields: ReadonlySet<FieldId>,
  at: { readonly op: OpNumber; readonly seenAt: Limit; readonly now: BizPoint },
  shown: number,
): PartlyShown | undefined {
  const before: Limit = { upTo: (at.op - 1) as OpNumber };
  for (const [f, given] of Object.entries(o.fields ?? {}) as [FieldId, { value: FieldValue }][]) {
    if (!textFields.has(f) || given === undefined) continue;
    const span = resolveInterval(state, o.valid, f, at.seenAt, at.now);
    if (span === null) continue;
    let longest = 0;
    for (const seg of state.piecesIn(span.valid)) {
      const s = state.fieldState(f, seg, before);
      if (s.kind !== "value" || typeof s.value !== "string") continue;
      if (sameValue(given.value, s.value)) continue;
      longest = Math.max(longest, Array.from(s.value).length);
    }
    if (longest > shown) return { field: f, length: longest };
  }
  return undefined;
}
