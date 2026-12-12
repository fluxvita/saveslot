// The keyed hashes of Artifacts (12-artifacts/03-evaluation §5, §7): the comparison baselines of
// `insight` blocks and the `etag` of an evaluation. Their keys are derived from the handle signing
// key (02-architecture §5), which is not in the tenant database: a backup of it cannot be used to
// check guessed results. Each hash names the key it was made with; a key that has gone (rotated
// out) makes a baseline count as absent and an etag not match.

import { createHmac } from "node:crypto";
import type { QueryResultShape } from "@fluxvita/saveslot-artifact";
import type { DerivedKeys } from "../cursor.ts";

/** The purposes of the derived keys (`CursorKeys.derive`). */
export const BASELINE_PURPOSE = "artifact.baseline";
export const ETAG_PURPOSE = "artifact.etag";

/** A keyed hash of `value`, as `<key ID>.<base64url>`. */
export function keyedHash(keys: DerivedKeys, value: unknown): string {
  const key = keys.byId.get(keys.current);
  if (key === undefined) throw new Error("no current key");
  const mac = createHmac("sha256", key).update(JSON.stringify(value), "utf8").digest("base64url");
  return `${keys.current}.${mac}`;
}

/** Whether `hash` is `value`'s under the key it names; false when that key is gone. */
export function sameHash(keys: DerivedKeys, hash: string, value: unknown): boolean {
  const dot = hash.indexOf(".");
  const key = dot > 0 ? keys.byId.get(hash.slice(0, dot)) : undefined;
  if (key === undefined) return false;
  const mac = createHmac("sha256", key).update(JSON.stringify(value), "utf8").digest("base64url");
  return hash.slice(dot + 1) === mac;
}

/** Whether the key `hash` names is still held. */
export function hashKeyKnown(keys: DerivedKeys, hash: string): boolean {
  const dot = hash.indexOf(".");
  return dot > 0 && keys.byId.has(hash.slice(0, dot));
}

/** What a result hash covers: each named query's columns and rows, in the order given. */
export const resultsValue = (
  names: readonly string[],
  results: ReadonlyMap<string, QueryResultShape>,
): unknown => names.map((n) => [n, results.get(n)?.columns ?? null, results.get(n)?.rows ?? null]);

/** One insight's baseline as stored in its revision (02-architecture §8 «Application-layer storage»). */
export interface StoredBaseline {
  /** The time of the revision in which this block was last changed. */
  readonly written_at: string;
  /** The keyed hash of its `based_on` queries' results at the parameters' defaults. */
  readonly hash?: string;
  /** The log position it was computed at: the end of the log when the trial run began. */
  readonly seq?: number;
}

/** A revision's baselines by block ID; what is not of the form is left out. */
export function parseBaselines(v: unknown): Record<string, StoredBaseline> {
  const out: Record<string, StoredBaseline> = {};
  if (v === null || typeof v !== "object" || Array.isArray(v)) return out;
  for (const [block, b] of Object.entries(v as Record<string, unknown>)) {
    if (b === null || typeof b !== "object") continue;
    const x = b as Record<string, unknown>;
    if (typeof x["written_at"] !== "string") continue;
    out[block] = {
      written_at: x["written_at"],
      ...(typeof x["hash"] === "string" ? { hash: x["hash"] } : {}),
      ...(typeof x["seq"] === "number" ? { seq: x["seq"] } : {}),
    };
  }
  return out;
}
