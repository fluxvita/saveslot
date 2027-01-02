// Shape checks of anchor store values (docs/zh-CN/spec/02-architecture.md §8 «Anchor storage»;
// 03-data-model/03-deletion.md «deletion register»), shared by implementations: what a write may store and
// what a stored anchor must look like. Messages name the position, never the value.

import { isId } from "@fluxvita/saveslot-contract-core";
import {
  type Anchor,
  type BlockPosition,
  DELETION_ENTRY_STATES,
  DELETION_KINDS,
  type DeletionEntry,
  type DeletionEntryState,
  PRINCIPAL_STATES,
  type PrincipalEntry,
} from "./anchor.ts";

type Obj = Record<string, unknown>;

const isObject = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v);

/** UTC instant with millisecond precision (09-event-format §1.3). */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** A non-negative safe integer. */
export const isCount = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
/** A log position: a positive safe integer. */
export const isSeq = (v: unknown): v is number => isCount(v) && v >= 1;
/**
 * A non-empty, well-formed string (an ID or a path), without U+0000: PostgreSQL's text cannot hold
 * it, and every anchor store refuses alike what one of them cannot store.
 */
export const isName = (v: unknown): v is string =>
  typeof v === "string" && v !== "" && v.isWellFormed() && !v.includes("\u0000");

/** The first problem of an object's keys: unknown, or a required one missing. */
function keysProblem(
  v: Obj,
  required: readonly string[],
  optional: readonly string[] = [],
): string | undefined {
  for (const k of Object.keys(v)) {
    if (!required.includes(k) && !optional.includes(k)) return "an unknown key";
  }
  for (const k of required) if (!Object.hasOwn(v, k)) return `missing key ${k}`;
  return undefined;
}

function positionProblem(v: unknown): string | undefined {
  if (!isObject(v)) return "not an object";
  const k = keysProblem(v, ["seq", "path"]);
  if (k !== undefined) return k;
  if (!isSeq(v["seq"])) return "seq";
  if (!isName(v["path"])) return "path";
  return undefined;
}

const ENTRY_KEYS = ["deletion", "kind", "state", "dueAt", "confirmedSeq", "sources", "positions"];
const ENTRY_OPTIONAL_KEYS = [
  "absentAtRestore",
  "confirmedAtRestore",
  "heldUntil",
  "sourceIds",
  "places",
];
/** A whole slot's entry's own keys. */
const SLOT_ENTRY_KEYS = ["slotId", "deletions"];

/** The kinds known: a privacy deletion's and a whole slot's. */
const knownKinds = (): readonly unknown[] => [...DELETION_KINDS, "slot"];
/** The optional keys known. */
const optionalKeys = (): readonly string[] => [...ENTRY_OPTIONAL_KEYS, ...SLOT_ENTRY_KEYS];

/**
 * In a stored anchor, the first deletion entry a newer release wrote, as `[<i>]: <what>`: a kind
 * that is a name this version does not know, or a key it does not know (02-architecture §8: a
 * later release adds kinds and keys without a format change). Undefined when there is none; what
 * else is wrong is `anchorProblem`'s.
 */
export function newerEntry(v: unknown): string | undefined {
  if (!isObject(v) || !Array.isArray(v["deletions"])) return undefined;
  for (const [i, e] of v["deletions"].entries()) {
    if (!isObject(e)) continue;
    if (isName(e["kind"]) && !knownKinds().includes(e["kind"])) {
      return `[${i}]: kind`;
    }
    if (Object.keys(e).some((k) => !ENTRY_KEYS.includes(k) && !optionalKeys().includes(k))) {
      return `[${i}]: an unknown key`;
    }
  }
  return undefined;
}

/** The first problem of a deletion entry, as `<key>: <what>`; undefined when it is of the port's shape. */
export function entryProblem(v: unknown): string | undefined {
  if (!isObject(v)) return "not an object";
  const k = keysProblem(v, ENTRY_KEYS, optionalKeys());
  if (k !== undefined) return k;
  if (!isName(v["deletion"])) return "deletion";
  if (!knownKinds().includes(v["kind"])) return "kind";
  if (!(DELETION_ENTRY_STATES as readonly unknown[]).includes(v["state"])) return "state";
  if (typeof v["dueAt"] !== "string" || !INSTANT.test(v["dueAt"])) return "dueAt";
  if (Object.hasOwn(v, "heldUntil")) {
    if (typeof v["heldUntil"] !== "string" || !INSTANT.test(v["heldUntil"])) return "heldUntil";
    if (v["kind"] !== "privacy" || v["state"] !== "pending") {
      return "heldUntil: only on a privacy deletion's pending entry";
    }
  }
  if (!isSeq(v["confirmedSeq"])) return "confirmedSeq";
  const sources = v["sources"];
  if (!Array.isArray(sources)) return "sources";
  for (const [i, s] of sources.entries()) if (!isSeq(s)) return `sources[${i}]`;
  const ids = sourceIdsProblem(v);
  if (ids !== undefined) return ids;
  const positions = v["positions"];
  if (!Array.isArray(positions)) return "positions";
  for (const [i, p] of positions.entries()) {
    const pp = positionProblem(p);
    if (pp !== undefined) return `positions[${i}]: ${pp}`;
  }
  const places = placesProblem(v);
  if (places !== undefined) return places;
  // A restore count: every restore raises it from 0, so the one a mark names is at least 1.
  if (Object.hasOwn(v, "confirmedAtRestore") && !isSeq(v["confirmedAtRestore"])) {
    return "confirmedAtRestore";
  }
  if (Object.hasOwn(v, "absentAtRestore") && !isSeq(v["absentAtRestore"])) {
    return "absentAtRestore";
  }
  return wholeSlotProblem(v);
}

/** `places`: ascending by `seq`, then hash, each once, with its paths ascending; a privacy deletion's only. */
function placesProblem(v: Obj): string | undefined {
  if (!Object.hasOwn(v, "places")) return undefined;
  if (v["kind"] === "slot") return "places: not on a whole slot's entry";
  const list = v["places"];
  if (!Array.isArray(list)) return "places";
  let last: readonly [number, string] = [0, ""];
  for (const [i, x] of list.entries()) {
    if (!isObject(x)) return `places[${i}]: not an object`;
    const k = keysProblem(x, ["seq", "hash", "paths"]);
    if (k !== undefined) return `places[${i}]: ${k}`;
    const { seq, hash, paths } = x;
    if (!isSeq(seq)) return `places[${i}]: seq`;
    if (typeof hash !== "string" || !/^[0-9a-f]{64}$/.test(hash)) return `places[${i}]: hash`;
    if (seq < last[0] || (seq === last[0] && hash <= last[1])) return `places[${i}]: not ascending`;
    last = [seq, hash];
    if (!Array.isArray(paths) || paths.length === 0) return `places[${i}]: paths`;
    for (const [j, p] of paths.entries())
      if (!isName(p) || (j > 0 && p <= paths[j - 1])) return `places[${i}]: paths[${j}]`;
  }
  return undefined;
}

/** `sourceIds`: some of `sources`, ascending, each with an ID, no ID twice; a privacy deletion's only. */
function sourceIdsProblem(v: Obj): string | undefined {
  if (!Object.hasOwn(v, "sourceIds")) return undefined;
  if (v["kind"] === "slot") return "sourceIds: not on a whole slot's entry";
  const list = v["sourceIds"];
  if (!Array.isArray(list)) return "sourceIds";
  const sources = new Set(v["sources"] as unknown[]);
  const ids = new Set<unknown>();
  let last = 0;
  for (const [i, x] of list.entries()) {
    if (!isObject(x)) return `sourceIds[${i}]: not an object`;
    const k = keysProblem(x, ["seq", "id"]);
    if (k !== undefined) return `sourceIds[${i}]: ${k}`;
    if (!isSeq(x["seq"]) || !sources.has(x["seq"])) return `sourceIds[${i}]: seq`;
    if ((x["seq"] as number) <= last) return `sourceIds[${i}]: not ascending`;
    if (typeof x["id"] !== "string" || !isId("source", x["id"])) return `sourceIds[${i}]: id`;
    if (ids.has(x["id"])) return `sourceIds[${i}]: listed twice`;
    last = x["seq"] as number;
    ids.add(x["id"]);
  }
  return undefined;
}

/**
 * A whole slot's entry: its slot and its list, no sources or positions (03-deletion «An entry for a
 * whole-slot deletion»); any other entry has neither key.
 */
function wholeSlotProblem(v: Obj): string | undefined {
  if (v["kind"] !== "slot") {
    for (const k of ["slotId", "deletions"]) {
      if (Object.hasOwn(v, k)) return `${k}: only on a whole slot's entry`;
    }
    return undefined;
  }
  if (!Object.hasOwn(v, "slotId")) return "missing key slotId";
  if (!Object.hasOwn(v, "deletions")) return "missing key deletions";
  if (typeof v["slotId"] !== "string" || !isId("slot", v["slotId"])) return "slotId";
  if ((v["sources"] as unknown[]).length > 0) return "sources: not empty on a whole slot's entry";
  if ((v["positions"] as unknown[]).length > 0)
    return "positions: not empty on a whole slot's entry";
  const list = v["deletions"];
  if (!Array.isArray(list)) return "deletions";
  const ids = new Set<unknown>();
  for (const [i, x] of list.entries()) {
    if (!isObject(x)) return `deletions[${i}]: not an object`;
    const k = keysProblem(x, ["deletion", "kind"]);
    if (k !== undefined) return `deletions[${i}]: ${k}`;
    if (typeof x["deletion"] !== "string" || !isId("item", x["deletion"]))
      return `deletions[${i}]: deletion`;
    if (!knownKinds().includes(x["kind"])) return `deletions[${i}]: kind`;
    if (x["deletion"] === v["deletion"]) return `deletions[${i}]: the entry's own deletion`;
    if (ids.has(x["deletion"])) return `deletions[${i}]: listed twice`;
    ids.add(x["deletion"]);
  }
  return undefined;
}

/** The first problem of a list of entries, including two entries with one deletion ID. */
export function entriesProblem(v: unknown): string | undefined {
  if (!Array.isArray(v)) return "not an array";
  const ids = new Set<unknown>();
  for (const [i, e] of v.entries()) {
    const p = entryProblem(e);
    if (p !== undefined) return `[${i}]: ${p}`;
    const id = (e as Obj)["deletion"];
    if (ids.has(id)) return `[${i}]: deletion ID listed twice`;
    ids.add(id);
  }
  return undefined;
}

/**
 * The first problem of a connection state entry, as `<key>: <what>`; undefined when it is of the
 * port's shape. `scopes` and `slots` are lists of distinct names, `slots` ascending.
 */
export function principalEntryProblem(v: unknown): string | undefined {
  if (!isObject(v)) return "not an object";
  const k = keysProblem(v, ["principal", "state", "scopes"], ["slots"]);
  if (k !== undefined) return k;
  if (!isName(v["principal"])) return "principal";
  if (!(PRINCIPAL_STATES as readonly unknown[]).includes(v["state"])) return "state";
  for (const key of ["scopes", "slots"]) {
    if (key === "slots" && !Object.hasOwn(v, key)) continue;
    const list = v[key];
    if (!Array.isArray(list)) return key;
    for (const [i, x] of list.entries()) {
      if (!isName(x)) return `${key}[${i}]`;
      if (list.indexOf(x) !== i) return `${key}[${i}]: listed twice`;
      if (key === "slots" && i > 0 && !(list[i - 1] < x)) return `${key}[${i}]: not ascending`;
    }
  }
  return undefined;
}

/** The first problem of a list of connection state entries, including two of one principal. */
export function principalEntriesProblem(v: unknown): string | undefined {
  if (!Array.isArray(v)) return "not an array";
  const ids = new Set<unknown>();
  for (const [i, e] of v.entries()) {
    const p = principalEntryProblem(e);
    if (p !== undefined) return `[${i}]: ${p}`;
    const id = (e as Obj)["principal"];
    if (ids.has(id)) return `[${i}]: principal listed twice`;
    ids.add(id);
  }
  return undefined;
}

/** The first problem of a stored anchor. */
export function anchorProblem(v: unknown): string | undefined {
  if (!isObject(v)) return "not an object";
  const k = keysProblem(
    v,
    ["deletions", "principals", "highWater", "restoreCount"],
    ["restoreInProgress", "importInProgress"],
  );
  if (k !== undefined) return k;
  const d = entriesProblem(v["deletions"]);
  if (d !== undefined) return `deletions${d.startsWith("[") ? "" : ": "}${d}`;
  const c = principalEntriesProblem(v["principals"]);
  if (c !== undefined) return `principals${c.startsWith("[") ? "" : ": "}${c}`;
  if (!isCount(v["highWater"])) return "highWater";
  if (!isCount(v["restoreCount"])) return "restoreCount";
  for (const m of ["restoreInProgress", "importInProgress"]) {
    if (Object.hasOwn(v, m) && !isName(v[m])) return m;
  }
  return undefined;
}

/** `entry` in state `state`: a change of state ends a hold (03-deletion «A held deletion»). */
export function inState(entry: DeletionEntry, state: DeletionEntryState): DeletionEntry {
  if (state === entry.state) return entry;
  const { heldUntil: _, ...rest } = entry;
  return { ...rest, state };
}

/** The longest a hold lasts past the due time, whatever `heldUntil` says: 7 days. */
export const MAX_HOLD_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Whether `entry` is held at `now` (03-deletion «A held deletion»): not carried out yet. A
 * `heldUntil` more than `MAX_HOLD_MS` after the due time, or one that is no moment of the calendar
 * (`2026-13-45T…`), counts as that long after it: a wrong one neither ends the hold early nor keeps
 * the deletion from ever being carried out. The server's choice of tenants (`tenantsWithDueDeletions`)
 * is never later than this.
 */
export function isHeld(entry: Pick<DeletionEntry, "dueAt" | "heldUntil">, now: string): boolean {
  if (entry.heldUntil === undefined) return false;
  const longest = Date.parse(entry.dueAt) + MAX_HOLD_MS;
  const until = Date.parse(entry.heldUntil);
  const real = !Number.isNaN(until) && new Date(until).toISOString() === entry.heldUntil;
  return (real ? Math.min(until, longest) : longest) > Date.parse(now);
}

/** A deep copy of an entry with exactly the port's keys. */
export function copyEntry(e: DeletionEntry): DeletionEntry {
  return {
    deletion: e.deletion,
    kind: e.kind,
    state: e.state,
    dueAt: e.dueAt,
    ...(e.heldUntil !== undefined ? { heldUntil: e.heldUntil } : {}),
    confirmedSeq: e.confirmedSeq,
    sources: [...e.sources],
    ...(e.sourceIds !== undefined
      ? { sourceIds: e.sourceIds.map((x) => ({ seq: x.seq, id: x.id })) }
      : {}),
    positions: e.positions.map((p): BlockPosition => ({ seq: p.seq, path: p.path })),
    ...(e.places !== undefined
      ? { places: e.places.map((x) => ({ seq: x.seq, hash: x.hash, paths: [...x.paths] })) }
      : {}),
    ...(e.absentAtRestore !== undefined ? { absentAtRestore: e.absentAtRestore } : {}),
    ...(e.confirmedAtRestore !== undefined ? { confirmedAtRestore: e.confirmedAtRestore } : {}),
    ...(e.slotId !== undefined ? { slotId: e.slotId } : {}),
    ...(e.deletions !== undefined
      ? { deletions: e.deletions.map((x) => ({ deletion: x.deletion, kind: x.kind })) }
      : {}),
  };
}

/** A deep copy of a connection state entry with exactly the port's keys. */
export function copyPrincipalEntry(e: PrincipalEntry): PrincipalEntry {
  return {
    principal: e.principal,
    state: e.state,
    scopes: [...e.scopes],
    ...(e.slots !== undefined ? { slots: [...e.slots] } : {}),
  };
}

/** The connection state `held` with each of `entries` added, or in the place of its principal's. */
export function withPrincipals(
  held: readonly PrincipalEntry[],
  entries: readonly PrincipalEntry[],
): PrincipalEntry[] {
  const by = new Map(held.map((e) => [e.principal, e]));
  for (const e of entries) by.set(e.principal, copyPrincipalEntry(e));
  return [...by.values()];
}

/** A deep copy of an anchor with exactly the port's keys. */
export function copyAnchor(a: Anchor): Anchor {
  return {
    deletions: a.deletions.map(copyEntry),
    principals: a.principals.map(copyPrincipalEntry),
    highWater: a.highWater,
    restoreCount: a.restoreCount,
    ...(a.restoreInProgress !== undefined ? { restoreInProgress: a.restoreInProgress } : {}),
    ...(a.importInProgress !== undefined ? { importInProgress: a.importInProgress } : {}),
  };
}

/** The anchor of a tenant never written. */
export const EMPTY_ANCHOR: Anchor = Object.freeze({
  deletions: Object.freeze([]) as readonly DeletionEntry[],
  principals: Object.freeze([]) as readonly PrincipalEntry[],
  highWater: 0,
  restoreCount: 0,
});
