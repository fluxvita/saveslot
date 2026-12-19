// One page of an ordered list, by `limit` and `position` (04-contract §13, §15), for the reads other
// than `query` (`history`'s `timeline` and `as_of`, `reads.list`): the same unsigned position as
// `query`'s (./rows.ts), binding a digest of the call's parameters, the first page's point (an
// operation number, or for the read audit its last read record), its evaluation time, the
// restore count and the caller's range, and carrying the last item's keys. The caller lists what
// the first page's point fixes; this takes the items after the keys.

import { createHash } from "node:crypto";
import type { JsonValue } from "@fluxvita/saveslot-contract-core";
import { canonicalize } from "@fluxvita/saveslot-contract-core";
import { get, has, isJsonNumber, type Obj } from "../request/index.ts";
import type { ReadTx } from "../store/ports.ts";
import {
  cmpKeys,
  decodePosition,
  encodePosition,
  expireIfDeletionChanged,
  type KeySpec,
  type Position,
  readPosition,
} from "./rows.ts";
import { type DeletionReach, deletionChangedAt } from "./select.ts";
import { invalid } from "./types.ts";

export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 200;

/** `limit`: 1–200, a plain number or a JSON number kept with its text; 20 when not given. */
export function limitOf(params: Obj): number {
  if (!has(params, "limit")) return DEFAULT_LIMIT;
  const v = get(params, "limit");
  const n = typeof v === "number" ? v : isJsonNumber(v) ? Number(v.text) : Number.NaN;
  if (!Number.isInteger(n) || n < 1 || n > MAX_LIMIT) throw invalid("malformed", "limit");
  return n;
}

/** A digest of the parameters a position belongs to (without the page). */
export const digest = (identity: JsonValue): string =>
  createHash("sha256").update(canonicalize(identity)).digest("hex").slice(0, 32);

/**
 * The position given, checked (expired after a restore, or after a deletion confirmed or cancelled
 * since the first page); undefined on a first page.
 */
export async function positionOf(
  tx: ReadTx,
  params: Obj,
  check: {
    readonly identity: string;
    readonly specs: readonly KeySpec[];
    readonly restoreCount: number;
    readonly latest: number;
    /** The caller's range now (`rangeOf` in ./rows.ts): a later page binds it. */
    readonly range: string;
    readonly condition?: true;
    readonly since?: true;
    /**
     * `reads.list`: the operation a read record's number stands for (its read's `pos`), looked up
     * with the point the position gives (`readPosition`); undefined when there is no such record.
     */
    readonly opOf?: (seq: number) => Promise<number | undefined>;
    /** The position format the read uses (`encodePosition`); 1 when not given. */
    readonly version?: number;
    /**
     * Which whole-slot deletions expire the position (`reachOf` in ./select.ts): not given, every
     * deletion does.
     */
    readonly reach?: DeletionReach;
  },
): Promise<Position | undefined> {
  if (!has(params, "position")) return undefined;
  const v = get(params, "position");
  if (typeof v !== "string" || v === "") throw invalid("malformed", "position");
  if (check.opOf === undefined)
    return decodePosition(v, "position", {
      ...check,
      deletionChangedAt: await deletionChangedAt(tx, check.reach),
    });
  // The point read off the position as it is checked, then the operation it stands for.
  const p = readPosition(v, "position", check);
  expireIfDeletionChanged(
    await check.opOf(p.seq),
    await deletionChangedAt(tx, check.reach),
    "position",
  );
  return p;
}

/** The page after the position's keys, and the next page's position when more follow. */
export function pageAfter<T>(
  items: readonly {
    readonly item: T;
    readonly keys: readonly (string | boolean | number | null)[];
  }[],
  o: {
    readonly specs: readonly KeySpec[];
    readonly identity: string;
    readonly position: Position | undefined;
    /** The first page's point and evaluation time (taken from the position on later pages). */
    readonly seq: number;
    readonly at: string;
    readonly restoreCount: number;
    /** The caller's range (`rangeOf` in ./rows.ts). */
    readonly range: string;
    readonly limit: number;
    readonly condition?: Position["condition"];
    readonly since?: number;
    /** The log position when the first page was read, where `seq` is another point. */
    readonly logAt?: number;
    /** The position format (`encodePosition`); 1 when not given. */
    readonly version?: number;
  },
): { readonly page: T[]; readonly next?: string } {
  const after = o.position?.keys;
  const rest =
    after === undefined ? items : items.filter((x) => cmpKeys(o.specs, x.keys, after) > 0);
  const page = rest.slice(0, o.limit);
  const last = page.at(-1);
  return {
    page: page.map((x) => x.item),
    ...(rest.length > page.length && last !== undefined
      ? {
          next: encodePosition(
            o.identity,
            {
              range: o.range,
              seq: o.seq,
              at: o.at,
              restoreCount: o.restoreCount,
              keys: last.keys,
              ...(o.condition !== undefined ? { condition: o.condition } : {}),
              ...(o.since !== undefined ? { since: o.since } : {}),
              ...(o.logAt !== undefined ? { logAt: o.logAt } : {}),
            },
            o.version,
          ),
        }
      : {}),
  };
}
