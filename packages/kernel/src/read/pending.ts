// `pending` (docs/zh-CN/spec/04-contract.md §10 `pending`; 04-contract-types.md §4.8): the pending
// items within the visible range — a list, or one item's detail.
// - The list: by `slot`, `type`, `status` (open by default), the longest pending first (opened
//   earliest, then by ID), paged; a later page lists the items opened up to the first page's
//   operation, in their state now. Listing items does not count as reading them, with `summary`
//   (a line of each without a value: its fields, a schema change's number of changes, a
//   deletion's totals) neither.
// - The detail (`id`): the item's contents from its latest entries (../pending/detail.ts), its
//   version, the decisions open to it, and how it closed. Reading an open item's detail counts as
//   reading its version (04-contract §2 «What counts as having read item_ver»); a closed one's is given, not counted.
// - `deletion` items (./deletion-item.ts) are the deletions', listed with the others by their
//   confirmation, `overdue` past their expiry and not carried out; within the range only with
//   every table of their slot in it.
// In this version the detail is of `conflict`, `awaiting_confirmation`, `flagged`,
// `schema_change` and `deletion` items; migration jobs come later. The decisions are those of the item's type: which of them the
// caller's credential may take is the service layer's to say (it filters them by scope).

import type {
  CompiledBaseTable,
  CompiledSchema,
  DateStr,
  DraftId,
  EntityId,
  EventDecision,
  EventItemType,
  Instant,
  Intent,
  ItemCreatedReason,
  ItemId,
  PrincipalId,
  RowId,
  SchemaChangeRecord,
} from "@fluxvita/saveslot-contract-core";
import { canonicalize, isId, isRestricted } from "@fluxvita/saveslot-contract-core";
import type { ReadEntry, ReadId } from "../audit/index.ts";
import {
  candidateImpactBlocks,
  candidatesOut,
  closingOf,
  droppedFieldsOf,
  entriesInVersion,
  entriesOnFields,
  type ItemEntries,
  impactOut,
  itemEntries,
  itemVer,
  type Naming,
  proposalOut,
  readPendingTargets,
  revertedOut,
  type Span,
  switchBlock,
  targetOut,
} from "../pending/index.ts";
import {
  FieldVisibilityNotImplemented,
  fold,
  get,
  has,
  isObj,
  keysOf,
  visibleTables,
} from "../request/index.ts";
import {
  changesByName,
  migrationFailure,
  type SlotVersion,
  slotVersions,
} from "../schema/index.ts";
import { erasedStretches, inErasedStretch } from "../store/erased.ts";
import type { ReadTx } from "../store/ports.ts";
import { READABLE_CONTENT, readableContentOf, withholdingOn } from "../store/readable-content.ts";
import { type ValueOut, valueOut, valuesOut } from "../time/index.ts";
import { type DeletionItemOut, type DeletionStates, deletionItemOf } from "./deletion-item.ts";
import { taskOf } from "./history.ts";
import {
  fieldsOf,
  joinWithheld,
  type Piece,
  piecesOver,
  rowCellsAsOf,
  rowOf,
} from "./item-state.ts";
import { closedItemVersion } from "./item-version.ts";
import { rebuildEstimate } from "./migration-estimate.ts";
import { digest, limitOf, pageAfter, positionOf } from "./page.ts";
import { putRight } from "./put-right.ts";
import { cmpKeys, type KeySpec, rangeOf } from "./rows.ts";
import { logPosition, reachOf, restoreCount } from "./select.ts";
import { type Visibility, type VisibleSlot, visibleSlots, wholeSlot } from "./slots.ts";
import { privacyDeletionSeen } from "./sources.ts";
import { statedBy, statedDays } from "./stated-days.ts";
import { actors } from "./timeline.ts";

export { closedItemVersion };

import { type Actor, invalid, notImplemented, ReadError } from "./types.ts";

export interface PendingInput {
  readonly actor: PrincipalId;
  readonly task: string | null;
  readonly now: Instant;
  readonly visibility: Visibility;
  readonly params: unknown;
  readonly read: ReadId;
  /**
   * The decisions on an open item reserved for a user session (`only`, the same whoever views) and
   * those the viewing connection may not take besides (`notCaller`): the write path's
   * `usersOnlyDecisions`, given by the caller of the read (the read path does not judge writes).
   * Not given: none.
   */
  readonly usersOnly?: (
    tx: ReadTx,
    item: string,
  ) => Promise<{
    readonly only: readonly string[];
    readonly notCaller: readonly string[];
    /** What would be refused now, whoever asks (04-contract-types `decisions_refused`). */
    readonly refused?: readonly {
      readonly decision: "confirm" | "take_previous";
      readonly reason: "first_creation" | "row_left_absent" | "required_left_empty";
      readonly fields?: readonly string[];
    }[];
  }>;
  /** A `deletion` item's states (../ops/deletion-states.ts); without it such a detail is not read. */
  readonly deletionStates?: DeletionStates;
}

const TYPES = new Set([
  "awaiting_confirmation",
  "flagged",
  "conflict",
  "schema_change",
  "deletion",
  "migration_diff",
]);
const STATUSES = new Set(["open", "resolved", "superseded", "all"]);
const LIST_KEYS = new Set(["slot", "type", "status", "summary", "limit", "position", "task"]);
const DETAIL_KEYS = new Set(["id", "task"]);
const ITEM_ID = /^pi_[0-9A-HJKMNP-TV-Z]{16}$/;
const JOB_ID = /^jb_/;

/** The decisions each item type takes (04-contract «resolve»). */
export const DECISIONS: Readonly<Record<string, readonly EventDecision[]>> = {
  conflict: ["keep_effective", "take_candidate", "take_previous"],
  awaiting_confirmation: ["confirm", "reject"],
  schema_change: ["confirm", "reject"],
  flagged: ["keep", "revoke"],
};

export type ItemRow = {
  id: ItemId;
  type: EventItemType;
  slot_id: string | null;
  target_table: string | null;
  target_row: string | null;
  state: "open" | "resolved" | "superseded";
  version_op: unknown;
  opened_op: unknown;
  opened_at: string;
  opened_by: string;
  reason: ItemCreatedReason | null;
};

export const ITEMS = `SELECT p.id, p.type, p.slot_id, p.target_table, p.target_row, p.state, p.version_op,
    e.op AS opened_op, h.at AS opened_at, h.actor AS opened_by,
    c.body::jsonb ->> 'reason' AS reason
  FROM pending_items p
  JOIN log_content c ON c.path = 'target' AND c.body IS NOT NULL AND (c.body::jsonb ->> 'item') = p.id
  JOIN log_events e ON e.seq = c.seq AND e.type = 'item.created'
  JOIN log_events h ON h.seq = e.op`;

/**
 * Where an item is, if it is within the visible range. A `schema_change` item is about the slot's
 * schema as a whole: within the range only with every table of the slot in it.
 */
export function placeOf(
  x: ItemRow,
  slots: readonly VisibleSlot[],
): { slot: VisibleSlot; table: VisibleSlot["tables"][number] | undefined } | undefined {
  const slot = slots.find((s) => s.slot === x.slot_id);
  if (slot === undefined) return undefined;
  if (x.type === "schema_change" && !wholeSlot(slot)) return undefined;
  if (x.target_table === null) return { slot, table: undefined };
  const table = slot.tables.find((t) => t.id === x.target_table);
  if (table !== undefined) return { slot, table };
  // A closed item on a table a switch dropped since: judged by its table ID, the drop changing
  // nothing of who sees it (04-write-and-read «Visible scope»), and read in its version, which has the
  // table (`itemPlace`). An open item is on a table of the current version.
  const dropped =
    x.state !== "open" &&
    !slot.compiled.tables.some((t) => t.id === x.target_table) &&
    (slot.rangeTables === undefined || slot.rangeTables.has(x.target_table));
  return dropped ? { slot, table: undefined } : undefined;
}

/**
 * The type of the item `id` if the caller sees it (as the detail would find it), else undefined:
 * nothing else of it. For the service layer, which checks a decision's scope by the item's type
 * (02-architecture §5: the kernel knows only the visible range). Not a read: nothing is recorded.
 */
export async function pendingItemTypeInTx(
  tx: ReadTx,
  visibility: Visibility,
  id: string,
): Promise<EventItemType | "deletion" | undefined> {
  if (!ITEM_ID.test(id)) return undefined;
  const r = await tx.query<ItemRow>(`${ITEMS} WHERE p.id = $1`, [id]);
  const x = r.rows[0];
  if (x === undefined) {
    // A `deletion` item is a privacy deletion's (the deletion table), about its slot as a whole:
    // within the range only with every table of the slot in it, as a `schema_change` item. A whole
    // slot's deletion is no item (05-surfaces §14), nor is a privacy deletion in a slot a whole
    // slot's deletion froze or carried out (03-deletion «Deleting a whole slot»): not found, as an
    // ID no deletion has, whatever the range, so that no caller tells one from the other
    // (`privacyDeletionSeen`).
    return (await privacyDeletionSeen(tx, visibility, id)) ? "deletion" : undefined;
  }
  return placeOf(x, await visibleSlots(tx, visibility)) === undefined ? undefined : x.type;
}

/**
 * A pending item as `visibility` sees it now, without reading it: its type, state and `item_ver`;
 * undefined when it is not seen (no such item, out of range) or is a deletion. Nothing is recorded:
 * for the service's own texts (the refusal of a decision only the user may take), never a read of
 * the caller's (05-surfaces «Confirmation page for the user in person»).
 */
export async function pendingItemNowInTx(
  tx: ReadTx,
  visibility: Visibility,
  id: string,
): Promise<{ type: EventItemType; status: string; item_ver: string } | undefined> {
  if (!ITEM_ID.test(id)) return undefined;
  const x = (await tx.query<ItemRow>(`${ITEMS} WHERE p.id = $1`, [id])).rows[0];
  if (x === undefined || placeOf(x, await visibleSlots(tx, visibility)) === undefined) {
    return undefined;
  }
  return {
    type: x.type,
    status: x.state,
    item_ver: itemVer(x.id, Number(x.version_op), await restoreCount(tx)),
  };
}

const dayBefore = (d: string): DateStr =>
  new Date(Date.parse(`${d}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) as DateStr;

/** An item's interval (04-contract-types `Interval`): the whole time has both ends null. */
export interface ItemInterval {
  readonly valid_from: string | null;
  readonly valid_to: string | null;
  readonly valid_to_inclusive?: DateStr;
}

/** How the details write names, intervals, actors and values. */
type N = Naming<Actor, ValueOut, ItemInterval>;

/**
 * A field's name in the item's version. The item is read in its own version's definition, so every
 * field it names is there; a miss is the store at odds with itself, not a reason to give the ID.
 */
function nameOf(table: VisibleSlot["tables"][number] | undefined, id: string): string {
  const name = table?.kind === "base" ? table.fields.find((f) => f.id === id)?.name : undefined;
  if (name === undefined)
    throw new ReadError("internal", "a field of an item not in the item's version", {
      reason: "inconsistent",
    });
  return name;
}

function namingOf(
  table: VisibleSlot["tables"][number] | undefined,
  who: ReadonlyMap<string, Actor>,
  slot?: VisibleSlot,
): N {
  const isState = table !== undefined && table.kind === "base" && table.time.type === "state";
  const byDate =
    table !== undefined &&
    table.kind === "base" &&
    table.time.type === "state" &&
    table.time.granularity === "date";
  return {
    isState,
    ...(slot !== undefined
      ? {
          table: (id: string) => {
            const t = slot.tables.find((x) => x.id === id);
            return t === undefined ? undefined : `${slot.name}.${t.name}`;
          },
          // A referrer's ref field, which a switch since may have dropped (not the item's own).
          fieldOf: (tid: string, fid: string) => {
            const t = slot.tables.find((x) => x.id === tid);
            return t?.kind === "base" ? t.fields.find((f) => f.id === fid)?.name : undefined;
          },
        }
      : {}),
    field: (id) => nameOf(table, id),
    interval: (s: Span): ItemInterval => ({
      valid_from: s.from,
      valid_to: s.to,
      ...(byDate && s.to !== null ? { valid_to_inclusive: dayBefore(s.to) } : {}),
    }),
    actor: (p) => who.get(p) ?? { kind: p === "system" ? "system" : "user", id: p, name: p },
    value: valueOut,
  };
}

type Place = { slot: VisibleSlot; table: VisibleSlot["tables"][number] | undefined };

/**
 * The operations of the `item.resolved` events of the resolved items among `ids`, by item: the
 * operation that closed each. A resolution does not move an item's `version_op` (the operation of
 * its latest content change), so it is read from the log.
 */
async function resolvedOps(
  tx: ReadTx,
  ids: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  if (ids.length === 0) return new Map();
  const r = await tx.query<{ item: string; op: unknown }>(
    `SELECT c.body::jsonb ->> 'item' AS item, max(e.op) AS op FROM log_events e
     JOIN log_content c ON c.seq = e.seq AND c.path = 'target' AND c.body IS NOT NULL
     WHERE e.type = 'item.resolved' AND (c.body::jsonb ->> 'item') = ANY($1)
     GROUP BY 1`,
    [[...ids]] as never,
  );
  return new Map(r.rows.map((x) => [x.item, Number(x.op)]));
}

/**
 * The operation that closed a closed item: a resolved one's `item.resolved`; a superseded one's
 * `version_op`, which `item.superseded` sets. A resolved item with no resolution in the log is the
 * store at odds with itself.
 */
function closingOp(x: ItemRow, resolved: ReadonlyMap<string, number>): number {
  if (x.state !== "resolved") return Number(x.version_op);
  const op = resolved.get(x.id);
  if (op === undefined)
    throw new ReadError("internal", "a resolved item without its resolution", {
      reason: "inconsistent",
    });
  return op;
}

/**
 * The version an item's values, units and names are in (04-contract-types `ItemBase`):
 * the version current when it was last open. An open item's is the current one; a closed one's,
 * the one in effect before the operation that closed it (`closingOp`), a switch that superseded
 * it included. The item is then read in that version's definition: its names, and its table's
 * physical table, a retired one after a switch that rebuilt it.
 */
async function itemPlace(
  tx: ReadTx,
  x: ItemRow,
  place: Place,
  versions: Map<string, SlotVersion[]>,
  visibility: Visibility,
  resolved: ReadonlyMap<string, number>,
): Promise<{ readonly place: Place; readonly sv: number }> {
  if (x.state === "open") return { place, sv: place.slot.sv };
  let vs = versions.get(place.slot.slot);
  if (vs === undefined) {
    vs = await slotVersions(tx, place.slot.slot);
    versions.set(place.slot.slot, vs);
  }
  const { sv, compiled: then } = closedItemVersion(vs, closingOp(x, resolved));
  if (sv === place.slot.sv) {
    // A table dropped since is in an earlier version only: the item closed after the drop is the
    // store at odds with itself.
    if (x.target_table !== null && place.table === undefined)
      throw new ReadError("internal", `item ${x.id} on a table its version does not have`, {
        reason: "inconsistent",
      });
    return { place, sv };
  }
  // The tables the caller sees, as that version defines them (as the current ones are chosen, and
  // a visibility by field, not implemented, refused as `visibleSlots` refuses it).
  let tables: VisibleSlot["tables"];
  try {
    tables = visibleTables(visibility, place.slot.slot, then.tables) ?? [];
  } catch (e) {
    if (e instanceof FieldVisibilityNotImplemented) throw new ReadError("internal", e.message);
    throw e;
  }
  const table = x.target_table === null ? undefined : tables.find((t) => t.id === x.target_table);
  return { place: { slot: { ...place.slot, sv, compiled: then, tables }, table }, sv };
}

/** An item's reason: every item event gives one (09-event-format §5.8 `item.created`). */
function reasonOf(x: ItemRow): ItemCreatedReason {
  if (x.reason === null) throw new ReadError("internal", `item ${x.id} without its reason`);
  return x.reason;
}

function targetRef(
  x: ItemRow,
  place: { slot: VisibleSlot; table: VisibleSlot["tables"][number] | undefined },
  n: N,
) {
  const table = place.table;
  // An item with a target table always names its row (09-event-format §5.8 `target`).
  if (x.target_row === null) throw new ReadError("internal", `item ${x.id} without its row`);
  return {
    table: `${place.slot.name}.${table?.name ?? ""}`,
    ...(n.isState ? { entity: x.target_row as EntityId } : { row: x.target_row as RowId }),
  };
}

/** The principals behind the entries and the opening, as contract actors. */
async function whoOf(tx: ReadTx, rows: readonly ItemRow[], entries: Iterable<ItemEntries>) {
  const ids = new Set<string>(rows.map((x) => x.opened_by));
  for (const e of entries) for (const a of e.actorOfOp.values()) ids.add(a);
  return actors(tx, [...ids]);
}

export async function pendingInTx(
  tx: ReadTx,
  input: PendingInput,
): Promise<{ readonly result: PendingReadResult; readonly entry: ReadEntry }> {
  const params = input.params;
  if (!isObj(params)) throw invalid("malformed", "");
  const detail = has(params, "id");
  const allowed = detail ? DETAIL_KEYS : LIST_KEYS;
  for (const k of keysOf(params)) if (!allowed.has(k)) throw invalid("malformed", k);
  const task = taskOf(params, input.task);
  const slots = await visibleSlots(tx, input.visibility);
  const latest = await logPosition(tx);
  const restore = await restoreCount(tx);
  const base = {
    read: input.read,
    actor: input.actor,
    task,
    at: input.now,
    operation: "pending" as const,
  };
  return detail
    ? detailOf(tx, get(params, "id"), slots, restore, latest, base, input)
    : listOf(tx, params, slots, restore, latest, input.now, base, input.visibility);
}

/** A listed item: a row of `pending_items` where it is, or a `deletion` item by its ID. */
type Listed = { x: ItemRow; place: Place } | { deletion: string; slot: string };

type Base = Pick<ReadEntry, "read" | "actor" | "task" | "at" | "operation">;

/**
 * The items a list with these filters gives, the longest pending first (opened earliest, then by
 * ID): those opened up to operation `upTo`, within the visible range, in their state now. One
 * selection for the list (`listOf`) and for the open items a slot list counts (`openItemCounts`).
 */
async function listedItems(
  tx: ReadTx,
  slots: readonly VisibleSlot[],
  f: {
    readonly only: VisibleSlot | undefined;
    readonly type: string | undefined;
    readonly status: string;
    readonly upTo: number;
  },
): Promise<{ item: Listed; keys: (string | null)[] }[]> {
  const { only, type, status, upTo } = f;
  const specs: KeySpec[] = [
    { type: "text", dir: "asc" },
    { type: "text", dir: "asc" },
  ];
  const r = await tx.query<ItemRow>(`${ITEMS} WHERE e.op <= $1 ORDER BY h.at, p.id`, [upTo]);
  const kept: { item: Listed; keys: (string | null)[] }[] = r.rows.flatMap((x) => {
    const place = placeOf(x, slots);
    if (place === undefined) return [];
    if (only !== undefined && place.slot.slot !== only.slot) return [];
    if (type !== undefined && x.type !== type) return [];
    if (status !== "all" && x.state !== status) return [];
    return [{ item: { x, place }, keys: [x.opened_at, x.id] as (string | null)[] }];
  });
  // The `deletion` items (./deletion-item.ts): the deletions confirmed up to the first page's
  // operation, in their state now; open while pending, resolved once cancelled or carried out.
  // About the slot as a whole: listed only with every table of it in the range. The bound by the
  // first page's operation is the items' own; a later page does not meet a deletion confirmed
  // after it today, as that expires the position (`deletion_changed`), but the list does not lean
  // on that rule.
  if (type === undefined || type === "deletion") {
    const d = await tx.query<{ id: string; state: string; at: string; slot: string }>(
      `SELECT d.id, d.state, e.at, e.slot FROM deletions d JOIN log_events e ON e.seq = d.confirmed_seq
         WHERE d.kind = 'privacy' AND e.op <= $1`,
      [upTo],
    );
    for (const x of d.rows) {
      const slot = slots.find((v) => v.slot === x.slot);
      if (slot === undefined || !wholeSlot(slot)) continue;
      if (only !== undefined && slot.slot !== only.slot) continue;
      const state = x.state === "pending" ? "open" : "resolved";
      if (status !== "all" && state !== status) continue;
      kept.push({ item: { deletion: x.id, slot: x.slot }, keys: [x.at, x.id] });
    }
    kept.sort((a, b) => cmpKeys(specs, a.keys, b.keys));
  }
  return kept;
}

/**
 * The open items the caller sees, by slot ID: what `pending`'s default list (status open, no other
 * filter) counts of each slot, for `catalog`'s `counts` (./catalog.ts).
 */
export async function openItemCounts(
  tx: ReadTx,
  slots: readonly VisibleSlot[],
): Promise<Map<string, number>> {
  const kept = await listedItems(tx, slots, {
    only: undefined,
    type: undefined,
    status: "open",
    upTo: await logPosition(tx),
  });
  const out = new Map<string, number>();
  for (const { item } of kept) {
    const slot = "x" in item ? item.place.slot.slot : item.slot;
    out.set(slot, (out.get(slot) ?? 0) + 1);
  }
  return out;
}

async function listOf(
  tx: ReadTx,
  params: Readonly<Record<string, unknown>>,
  slots: readonly VisibleSlot[],
  restore: number,
  latest: number,
  now: Instant,
  base: Base,
  visibility: Visibility,
) {
  let only: VisibleSlot | undefined;
  if (has(params, "slot")) {
    const v = get(params, "slot");
    if (typeof v !== "string" || v === "") throw invalid("malformed", "slot");
    // A string of the shape of a slot ID is one, never a name (04-contract «slot»).
    only = isId("slot", v)
      ? slots.find((s) => s.slot === v)
      : slots.find((s) => fold(s.name) === fold(v));
    if (only === undefined)
      throw new ReadError("not_found", "no such slot", { reason: "slot", param: "slot" });
  }
  let type: string | undefined;
  if (has(params, "type")) {
    const v = get(params, "type");
    if (typeof v !== "string" || !TYPES.has(v)) throw invalid("malformed", "type");
    type = v;
  }
  let status = "open";
  if (has(params, "status")) {
    const v = get(params, "status");
    if (typeof v !== "string" || !STATUSES.has(v)) throw invalid("malformed", "status");
    status = v;
  }
  let summary = false;
  if (has(params, "summary")) {
    const v = get(params, "summary");
    if (typeof v !== "boolean") throw invalid("malformed", "summary");
    summary = v;
  }
  const limit = limitOf(params);
  const identity = digest({ slot: only?.slot ?? null, type: type ?? null, status });
  const specs: KeySpec[] = [
    { type: "text", dir: "asc" },
    { type: "text", dir: "asc" },
  ];
  const position = await positionOf(tx, params, {
    identity,
    specs,
    restoreCount: restore,
    range: rangeOf(visibility),
    latest,
    // Without a slot filter it could cover any slot of the range (04-contract §15).
    reach: reachOf(visibility, only === undefined ? undefined : [only.slot]),
  });
  const upTo = position?.seq ?? latest;
  const kept = await listedItems(tx, slots, { only, type, status, upTo });
  const { page: listed, next } = pageAfter(kept, {
    specs,
    identity,
    position,
    seq: upTo,
    at: position?.at ?? now,
    restoreCount: restore,
    range: rangeOf(visibility),
    limit,
  });
  const page = listed.flatMap((p) => ("x" in p ? [p] : []));
  const entries = await itemEntries(
    tx,
    page.map((p) => p.x.id),
  );
  const who = await whoOf(
    tx,
    page.map((p) => p.x),
    entries.values(),
  );
  // The page's open items whose targets pending deletions affect: read once for the page.
  // The open drafts a pending deletion holds up.
  const heldUp = new Set<string>();
  for (const p of page)
    if (p.x.type === "schema_change" && p.x.state === "open") {
      const d = await itemDraft(tx, p.x.id);
      if ((await switchBlock(tx, d.earlier, d.compiled)) !== undefined) heldUp.add(p.x.id);
    }
  const pendingTargets = page.some((p) => p.x.state === "open" && p.x.target_row !== null)
    ? await readPendingTargets(tx)
    : undefined;
  const versions = new Map<string, SlotVersion[]>();
  const resolved = await resolvedOps(
    tx,
    page.flatMap((p) => (p.x.state === "resolved" ? [p.x.id] : [])),
  );
  const placed = new Map<string, { place: Place; sv: number }>();
  for (const p of page)
    placed.set(p.x.id, await itemPlace(tx, p.x, p.place, versions, visibility, resolved));
  const deletions = new Map<string, DeletionItemOut>();
  for (const p of listed) {
    if ("x" in p) continue;
    const d = await deletionItemOf(tx, {
      id: p.deletion,
      slots,
      restore,
      now,
      // A list gives no states.
      states: async () => [],
    });
    if (d === undefined)
      throw new ReadError("internal", `deletion ${p.deletion} listed but not found`, {
        reason: "inconsistent",
      });
    deletions.set(p.deletion, d.out);
  }
  // The summaries (04-contract «pending»): read only when asked for, never a value.
  const keysOf = summary
    ? await duplicateKeysOf(
        tx,
        page.flatMap((p) => {
          const o = p.x.type === "flagged" ? entries.get(p.x.id)?.originEvent : undefined;
          return o !== undefined ? [o] : [];
        }),
      )
    : new Map<number, readonly string[]>();
  const changeCounts = summary
    ? await changeCountsOf(
        tx,
        page.flatMap((p) => (p.x.type === "schema_change" ? [p.x.id] : [])),
      )
    : new Map<string, number>();
  const items = listed.map((p) => {
    if (!("x" in p)) {
      const d = deletions.get(p.deletion) as DeletionItemOut;
      return {
        id: d.id,
        type: d.type,
        status: d.status,
        slot: d.slot,
        sv: d.sv,
        reason: d.reason,
        opened_at: d.opened_at,
        opened_by: d.opened_by,
        ...(d.overdue !== undefined ? { overdue: d.overdue } : {}),
        ...(summary ? { summary: { totals: d.totals } } : {}),
      };
    }
    const x = p.x;
    const { place, sv } = placed.get(x.id) as { place: Place; sv: number };
    const n = namingOf(place.table, who, place.slot);
    const e = entries.get(x.id);
    const blocked =
      heldUp.has(x.id) ||
      (x.state === "open" &&
        x.type !== "schema_change" &&
        x.target_table !== null &&
        x.target_row !== null &&
        pendingTargets?.on(x.target_table, x.target_row) !== undefined);
    return {
      id: x.id,
      type: x.type,
      status: x.state,
      slot: place.slot.name,
      sv,
      ...(x.target_table !== null
        ? { target: { ...targetRef(x, place, n), ...(e !== undefined ? targetOut(e, n) : {}) } }
        : {}),
      reason: reasonOf(x),
      opened_at: x.opened_at,
      opened_by: n.actor(x.opened_by),
      ...(blocked ? { blocked: true as const } : {}),
      ...(summary ? { summary: summaryOf(x, e, place.table, n, keysOf, changeCounts) } : {}),
    };
  });
  // The slot it covered when one only, asked for or the caller's whole range (03-data-model «Read
  // record»: a whole slot's deletion takes a read of that slot only, by its record's slot). The
  // shape keeps what was asked.
  const covered = only ?? (slots.length === 1 ? slots[0] : undefined);
  const entry: ReadEntry = {
    ...base,
    pos: upTo as never,
    ...(covered !== undefined ? { slot: covered.slot, sv: covered.sv } : {}),
    shape: canonicalize({
      list: true,
      slot: only?.slot ?? null,
      type: type ?? null,
      status,
      // Of several: which, as the record has no slot of its own.
      ...(covered === undefined && slots.length > 0 ? { slots: slots.map((s) => s.slot) } : {}),
    }),
    rows: [],
    coarse: [],
    // Listing items is not reading them (04-contract §2).
    lastRead: [],
  };
  return {
    result: { total: kept.length, ...(next !== undefined ? { next_position: next } : {}), items },
    entry,
  };
}

/**
 * A listed item's summary (04-contract-types §4.8 `PendingListResult`): never a value. The fields
 * by their names in the item's version, in its table's order: an awaiting item's its proposal's, a
 * conflict item's its conflict unit's, none for either when a whole row is revoked; a flagged
 * item's the `duplicate_keys` group that matched, always. A schema change's number of changes, all of them, as the log records them.
 */
function summaryOf(
  x: ItemRow,
  e: ItemEntries | undefined,
  table: VisibleSlot["tables"][number] | undefined,
  n: N,
  keys: ReadonlyMap<number, readonly string[]>,
  changes: ReadonlyMap<string, number>,
): { fields?: string[]; changes?: number } {
  if (x.type === "schema_change") {
    const count = changes.get(x.id);
    if (count === undefined)
      throw new ReadError("internal", `the draft of item ${x.id} is not in the log as written`);
    return { changes: count };
  }
  const order = (ids: readonly string[]) => {
    const fields = table?.kind === "base" ? table.fields : [];
    const at = (id: string) => fields.findIndex((f) => f.id === id);
    return [...ids].sort((a, b) => at(a) - at(b)).map((id) => n.field(id));
  };
  const unit = e?.unit ?? [];
  // A flagged item: the duplicate keys it hit, however it closed (its unit is never existence).
  if (x.type === "flagged")
    return { fields: order(e?.originEvent !== undefined ? (keys.get(e.originEvent) ?? []) : []) };
  // An awaiting or conflict item on a whole row revoked: no field.
  if (unit.includes("existence")) return { fields: [] };
  return { fields: order(unit) };
}

/**
 * The `duplicate_keys` group each flagged item's write matched, by the write's event (its
 * `duplicate` block): field IDs. None once a deletion cleared the block.
 */
async function duplicateKeysOf(
  tx: ReadTx,
  events: readonly number[],
): Promise<Map<number, readonly string[]>> {
  if (events.length === 0) return new Map();
  const r = await tx.query<{ seq: unknown; body: string | null }>(
    `SELECT seq, body FROM ${readableContentOf("$1", "x.path = 'duplicate'")} c`,
    [[...new Set(events)]] as never,
  );
  return new Map(
    r.rows.flatMap((x) =>
      typeof x.body === "string"
        ? [[Number(x.seq), (JSON.parse(x.body) as { keys: string[] }).keys] as const]
        : [],
    ),
  );
}

/**
 * The number of changes of each `schema_change` item's draft: the `changes` its `schema.compiled`
 * recorded, every one of them.
 */
async function changeCountsOf(tx: ReadTx, items: readonly string[]): Promise<Map<string, number>> {
  if (items.length === 0) return new Map();
  const r = await tx.query<{ item: string; body: string | null }>(
    `SELECT t.body::jsonb ->> 'item' AS item, c.body FROM log_events i
     JOIN log_content t ON t.seq = i.seq AND t.path = 'target'
     JOIN log_events e ON e.op = i.op AND e.type = 'schema.compiled'
     JOIN ${READABLE_CONTENT} c ON c.seq = e.seq AND c.path = 'changes'
     WHERE i.type = 'item.created' AND (t.body::jsonb ->> 'item') = ANY($1)`,
    [[...items]] as never,
  );
  const out = new Map<string, number>();
  for (const x of r.rows) {
    if (x.body == null)
      throw new ReadError("internal", `the draft of item ${x.item} is not in the log as written`);
    out.set(x.item, (JSON.parse(x.body) as unknown[]).length);
  }
  return out;
}

async function detailOf(
  tx: ReadTx,
  id: unknown,
  slots: readonly VisibleSlot[],
  restore: number,
  latest: number,
  base: Base,
  input: PendingInput,
) {
  const visibility = input.visibility;
  const usersOnly = input.usersOnly;
  if (typeof id === "string" && JOB_ID.test(id))
    throw new ReadError("not_in_this_version", "jobs are not in this version", {
      reason: "parameter",
      param: "id",
    });
  if (typeof id !== "string" || !ITEM_ID.test(id)) throw invalid("malformed", "id");
  const r = await tx.query<ItemRow>(`${ITEMS} WHERE p.id = $1`, [id]);
  const x = r.rows[0];
  if (x === undefined) {
    // A `deletion` item is the deletion's (./deletion-item.ts), not a row of `pending_items`.
    const d = await deletionItemOf(tx, {
      id,
      slots,
      restore,
      now: input.now,
      extent: true,
      states:
        input.deletionStates ??
        (() => {
          throw new ReadError("internal", "a deletion item's states read without their source");
        }),
    });
    if (d !== undefined) {
      const slot = slots.find((s) => s.slot === d.slotId) as VisibleSlot;
      const open = d.out.status === "open";
      const entry: ReadEntry = {
        ...base,
        pos: latest as never,
        slot: slot.slot,
        sv: slot.sv,
        shape: canonicalize({ item: id }),
        rows: [],
        coarse: [],
        lastRead: open
          ? [{ kind: "item", target: id, op: d.versionOp, restoreCount: restore }]
          : [],
      };
      return { result: d.out, entry };
    }
  }
  const place = x === undefined ? undefined : placeOf(x, slots);
  // Out of the visible range is as not there.
  if (x === undefined || place === undefined)
    throw new ReadError("not_found", "no such item", { reason: "item", param: "id" });
  if (
    x.type !== "conflict" &&
    x.type !== "awaiting_confirmation" &&
    x.type !== "schema_change" &&
    x.type !== "flagged"
  )
    throw notImplemented("id", `the detail of a ${x.type} item`);
  const written = (await itemEntries(tx, [x.id])).get(x.id) as ItemEntries;
  const closed = await closingOf(tx, x.id);
  const who = await whoOf(tx, [x], [written]);
  for (const [, a] of await actors(tx, closed.principals)) who.set(a.id, a);
  // Read in the version it was last open in (`itemPlace`).
  const resolved = await resolvedOps(tx, x.state === "resolved" ? [x.id] : []);
  const { place: inVersion, sv } = await itemPlace(tx, x, place, new Map(), visibility, resolved);
  const own = inVersion.table;
  const e =
    own?.kind === "base"
      ? entriesOnFields(
          // The current version is 1: there was no switch.
          place.slot.sv === 1
            ? written
            : entriesInVersion(written, await slotVersions(tx, place.slot.slot), sv),
          (id) => own.fields.some((f) => f.id === id),
        )
      : written;
  const at = { slot: place.slot.slot, sv };
  const n = namingOf(inVersion.table, who, inVersion.slot);
  const versionOp = Number(x.version_op);
  const open = x.state === "open";
  const draft = x.type === "schema_change" ? await itemDraft(tx, x.id) : undefined;
  // An open item whose target a pending deletion affects takes no decision now (04-contract
  // «An item whose target is affected by a deletion that is still pending»); a draft whose switch
  // one holds up can still be rejected.
  const blocked = !open
    ? undefined
    : draft !== undefined
      ? await switchBlock(tx, draft.earlier, draft.compiled)
      : x.target_table !== null && x.target_row !== null
        ? (await readPendingTargets(tx)).on(x.target_table, x.target_row)
        : undefined;
  const takes = !open
    ? []
    : blocked === undefined
      ? [...(DECISIONS[x.type] ?? [])]
      : draft !== undefined
        ? (["reject"] as const).slice()
        : [];
  // 04-contract §6 `undo_revoke_others` and `user_session_only`: what is left to a user session is
  // listed for every viewer; a connection is not offered it, nor what only another connection may
  // take.
  const listed =
    takes.length > 0 && usersOnly !== undefined
      ? await usersOnly(tx, x.id)
      : { only: [] as string[], notCaller: [] as string[] };
  const refused = ("refused" in listed ? listed.refused : undefined) ?? [];
  const only = takes.filter((d) => listed.only.includes(d));
  const connection = isRestricted(base.actor);
  const notMine = connection ? [...only, ...listed.notCaller] : [];
  const common = {
    id: x.id,
    item_ver: itemVer(x.id, versionOp, restore),
    status: x.state,
    slot: place.slot.name,
    sv,
    reason: reasonOf(x),
    opened_at: x.opened_at,
    opened_by: n.actor(x.opened_by),
    decisions: takes.filter((d) => !notMine.includes(d) && !refused.some((r) => r.decision === d)),
    ...(refused.length > 0 ? { decisions_refused: [...refused] } : {}),
    ...(only.length > 0 ? { user_session_only: only } : {}),
    ...(blocked !== undefined
      ? {
          blocked: {
            reason: "pending_deletion" as const,
            deletions: [...blocked.deletions],
            expires_at: blocked.expiresAt,
          },
        }
      : {}),
    ...closed.out(n.actor),
  };
  const result =
    draft !== undefined
      ? {
          ...common,
          type: "schema_change" as const,
          ...(await schemaChangeOf(tx, x.id, draft)),
        }
      : x.type === "flagged"
        ? {
            ...common,
            target: { ...targetRef(x, inVersion, n), ...targetOut(e, n) },
            type: "flagged" as const,
            ...(await flaggedOf(tx, e, n, inVersion, versionOp)),
          }
        : x.type === "conflict"
          ? {
              ...common,
              target: { ...targetRef(x, inVersion, n), ...targetOut(e, n) },
              type: "conflict" as const,
              ...(await conflictOf(tx, e, n, inVersion.table, versionOp, at)),
            }
          : {
              ...common,
              target: { ...targetRef(x, inVersion, n), ...targetOut(e, n) },
              type: "awaiting_confirmation" as const,
              ...(await awaitingOf(tx, e, n, inVersion.table, versionOp, at)),
            };
  const entry: ReadEntry = {
    ...base,
    pos: latest as never,
    slot: place.slot.slot,
    sv: place.slot.sv,
    // The item's table, as its version has it: one a switch dropped since included.
    ...(inVersion.table !== undefined ? { table: inVersion.table.id as never } : {}),
    shape: canonicalize({ item: x.id }),
    rows: [],
    coarse: [],
    // An open item's version is read; a closed one's cannot be used, so it is not kept.
    lastRead: open ? [{ kind: "item", target: x.id, op: versionOp, restoreCount: restore }] : [],
  };
  return { result, entry };
}

type Table = VisibleSlot["tables"][number] | undefined;

/** The principals of operations, as contract actors. */
async function actorsOfOps(tx: ReadTx, ops: readonly number[]): Promise<Map<number, Actor>> {
  if (ops.length === 0) return new Map();
  const r = await tx.query<{ seq: unknown; actor: string }>(
    "SELECT seq, actor FROM log_events WHERE seq = ANY($1)",
    [[...new Set(ops)]] as never,
  );
  const who = await actors(
    tx,
    r.rows.map((x) => x.actor),
  );
  return new Map(r.rows.map((x) => [Number(x.seq), who.get(x.actor) as Actor]));
}

/**
 * The row behind the item as of operation `op`, limited to its spans and unit (./item-state.ts):
 * state tables by piece, each with the write that gave it; event and timeless tables whole.
 */
async function sideOf(
  tx: ReadTx,
  e: ItemEntries,
  n: N,
  table: Table,
  op: number,
  o: {
    readonly withheld?: boolean;
    /** Each value as its contribution gives it, converted (./put-right.ts). */
    readonly putRight?: At;
  } = {},
) {
  const t = table as CompiledBaseTable;
  const read = await rowCellsAsOf(tx, t, e.row as string, op, o);
  const cells =
    o.putRight === undefined
      ? read
      : await putRight(tx, { ...o.putRight, table: t, row: e.row as string }, read);
  // Read by record time: a row inside a stretch an executed deletion erased has no cell then, and
  // the side says so (03-deletion «The version table when a deletion is executed»).
  const erased =
    o.withheld === true &&
    inErasedStretch(
      (await erasedStretches(tx, t.id, [e.row as string])).get(e.row as string) ?? [],
      op,
    );
  if (n.isState) {
    const whole = piecesOver(t, cells, e.scope, e.unit);
    // Its cuts are given less those at a day no request kept states on the item's fields, judged as
    // `history`'s `as_of` judges a stretch's ends (./ends.ts).
    const row = e.row as string;
    const days =
      o.withheld === true && whole.length > 1 && (await withholdingOn(tx, t.id, row)).touched
        ? (await statedDays(tx, t, [row], op)).get(row)
        : undefined;
    const pieces = joinWithheld(
      fieldsOf(t, e.unit).map((f) => f.id),
      cells,
      whole,
      statedBy(days, op),
    );
    const who = await actorsOfOps(
      tx,
      pieces.flatMap((p) => (p.op !== undefined ? [p.op] : [])),
    );
    return { kind: "state" as const, pieces, who, erased };
  }
  const row = rowOf(t, cells, e.unit);
  const who = await actorsOfOps(tx, row.op !== undefined ? [row.op] : []);
  return { kind: "row" as const, row, who, erased };
}

const pieceOut = (n: N, p: Piece) => ({
  ...n.interval({ from: p.from, to: p.to }),
  values: p.values === null ? null : valuesOut(p.values),
});

/**
 * A flagged item's detail (04-contract-types §4.8 `FlaggedDetail`): the rows it matched, latest
 * written first, as its entries give them; the `duplicate_keys` group that matched, from its
 * write's `duplicate` block (none left once a deletion cleared it); the flagged row's values on
 * those fields as of the item's version.
 */
async function flaggedOf(
  tx: ReadTx,
  e: ItemEntries,
  n: N,
  place: { slot: VisibleSlot; table: Table },
  versionOp: number,
) {
  const t = place.table as CompiledBaseTable;
  const r =
    e.originEvent === undefined
      ? undefined
      : (
          await tx.query<{ body: string | null }>(
            `SELECT body FROM ${READABLE_CONTENT} c WHERE seq = $1 AND path = 'duplicate'`,
            [e.originEvent],
          )
        ).rows[0]?.body;
  const keys: string[] = typeof r === "string" ? (JSON.parse(r) as { keys: string[] }).keys : [];
  // Less what a deletion still pending removed: a closed item's version is not moved by a later
  // deletion (and an open flagged item's rows a deletion does not reach: pending_items_touched).
  const row =
    keys.length > 0
      ? rowOf(t, await rowCellsAsOf(tx, t, e.row as string, versionOp, { withheld: true }), keys)
      : undefined;
  return {
    related: e.matched.map((b) => ({
      table: `${place.slot.name}.${t.name}`,
      row: b["row"] as RowId,
    })),
    keys: keys.map((f) => n.field(f)),
    ...(row?.values !== undefined ? { matched_values: valuesOut(row.values) } : {}),
    ...(row?.withheld === true ||
    (row !== undefined &&
      inErasedStretch(
        (await erasedStretches(tx, t.id, [e.row as string])).get(e.row as string) ?? [],
        versionOp,
      ))
      ? { partially_deleted: true as const }
      : {}),
  };
}

/** The slot and the version an item is read in. */
type At = { readonly slot: string; readonly sv: number };

async function conflictOf(
  tx: ReadTx,
  e: ItemEntries,
  n: N,
  table: Table,
  versionOp: number,
  at: At,
) {
  const candidates = candidatesOut(e, n);
  const impacts = candidates.flatMap((c) => {
    const event = e.candidates.get(c.index)?.["event"] as number;
    const blocks = candidateImpactBlocks(e, event);
    return blocks.length > 0 ? [[String(c.index), impactOut(e, n, blocks)] as const] : [];
  });
  // The side in effect as of the item's version; the merge base's as of its operation. Both are
  // read less what a deletion still pending removed: a closed item's version is not moved by a
  // later deletion, so its cells may hold such a value (an open one's are refreshed past it).
  const now = await sideOf(tx, e, n, table, versionOp, { withheld: true });
  let effective: {
    readonly seq?: number;
    readonly actor?: Actor;
    readonly values?: Record<string, ValueOut>;
    readonly spans?: readonly (ItemInterval & {
      readonly values: Record<string, ValueOut> | null;
      readonly seq?: number;
      readonly actor?: Actor;
    })[];
    readonly exists: boolean;
    readonly partially_deleted?: true;
  };
  if (now.kind === "state") {
    const top = Math.max(0, ...now.pieces.map((p) => p.op ?? 0));
    effective = {
      ...(top > 0 ? { seq: top, actor: now.who.get(top) as Actor } : {}),
      spans: now.pieces.map((p) => ({
        ...pieceOut(n, p),
        ...(p.op !== undefined ? { seq: p.op, actor: now.who.get(p.op) as Actor } : {}),
      })),
      exists: now.pieces.some((p) => p.values !== null),
      ...(partialOf(now) ? { partially_deleted: true as const } : {}),
    };
  } else {
    const r = now.row;
    effective = {
      ...(r.op !== undefined ? { seq: r.op, actor: now.who.get(r.op) as Actor } : {}),
      ...(r.values !== undefined ? { values: valuesOut(r.values) } : {}),
      exists: r.exists,
      ...(partialOf(now) ? { partially_deleted: true as const } : {}),
    };
  }
  // A conflict item always has a merge base (09-event-format: `merge_base_op` on every conflict
  // item event), so `previous` is always given. The merge base is a `ver` a candidate brought, a
  // version of the row; `exists` is false where the row was revoked there.
  if (e.mergeBase === undefined) {
    throw new ReadError("internal", "a conflict item without a merge base");
  }
  // The merge base is a past operation: its cells as recorded then, less what a deletion still
  // pending removed (03-data-model/03-deletion «Version table»): such a field is left out of the values
  // and `previous` is marked. Not the state at that place in the replay, which `take_previous`
  // writes back: with the mark, the two may differ. A value that read as something other than what
  // was written, converted, is given right: the one of then is not what the decision goes back to.
  const base = await sideOf(tx, e, n, table, e.mergeBase, {
    withheld: true,
    putRight: at,
  });
  const partial = partialOf(base);
  // What `take_previous` does not write back: fields the writes since gave, dropped by a switch.
  const dropped = await droppedFieldsOf(tx, {
    ...at,
    table: e.table as string,
    row: e.row as string,
    from: e.mergeBase + 1,
    to: versionOp,
    ...(n.isState ? { within: e.scope } : {}),
  });
  const previous =
    base.kind === "state"
      ? {
          seq: e.mergeBase,
          exists: base.pieces.some((p) => p.values !== null),
          spans: base.pieces.map((p) => pieceOut(n, p)),
          ...(partial ? { partially_deleted: true as const } : {}),
        }
      : {
          seq: e.mergeBase,
          exists: base.row.exists,
          ...(base.row.values !== undefined ? { values: valuesOut(base.row.values) } : {}),
          ...(partial ? { partially_deleted: true as const } : {}),
        };
  return {
    effective,
    candidates,
    ...(e.relatedItem !== undefined ? { related_item: e.relatedItem } : {}),
    previous,
    reverted_by_previous: revertedOut(e, n, e.impact),
    ...(dropped.length > 0 ? { dropped_fields: dropped } : {}),
    ...(impacts.length > 0 ? { candidate_impact: Object.fromEntries(impacts) } : {}),
  };
}

async function awaitingOf(
  tx: ReadTx,
  e: ItemEntries,
  n: N,
  table: Table,
  versionOp: number,
  at: At,
) {
  // The write that proposed it: its operation, actor, intent, and a revert's target.
  const origin = e.originEvent as number;
  const op = e.opOfEvent.get(origin) ?? origin;
  const t = await tx.query<{ body: string }>(
    "SELECT body FROM log_content WHERE seq = $1 AND path = 'target' AND body IS NOT NULL",
    [origin],
  );
  const target = JSON.parse(t.rows[0]?.body ?? "{}") as { intent?: Intent; op_index?: number };
  // The proposing write's target always names its intent (09-event-format §5.5 `write.base`).
  if (target.intent === undefined) {
    throw new ReadError("internal", `the write proposing item ${e.id} without its intent`);
  }
  // A revert record is metadata no deletion lists (09 §5.5, §5.9): read as stored.
  const rv = await tx.query<{ body: string }>(
    "SELECT body FROM log_content WHERE seq = $1 AND path = $2 AND body IS NOT NULL",
    [op, `ops/${target.op_index ?? 0}/revert`],
  );
  const revert =
    rv.rows[0] === undefined
      ? undefined
      : (JSON.parse(rv.rows[0].body) as { undo_op: number; include_later: boolean });
  const dropped =
    revert === undefined
      ? []
      : await droppedFieldsOf(tx, {
          ...at,
          table: e.table as string,
          row: e.row as string,
          from: revert.undo_op,
          to: revert.undo_op,
        });
  return {
    proposal: {
      seq: op,
      actor: n.actor(e.actorOfOp.get(op) ?? ""),
      intent: target.intent,
      ...(revert !== undefined
        ? {
            revert: {
              undo: revert.undo_op,
              ...(revert.include_later ? { include_later: true } : {}),
              ...(dropped.length > 0 ? { dropped_fields: dropped } : {}),
            },
          }
        : proposalOut(e, n)),
    },
    // Read less what a deletion still pending removed, as `effective` is (a closed item's version).
    current: currentOf(n, await sideOf(tx, e, n, table, versionOp, { withheld: true })),
    impact: impactOut(e, n, e.impact),
  };
}

/**
 * A `schema_change` item's contents (04-contract-types §4.8 `SchemaChangeDetail`): its draft, the
 * version the draft compiles to, the changes by names, and the impact as estimated when the draft
 * was submitted (with the pause its migration would hold the tenant for, `estimated_seconds`,
 * ./migration-estimate.ts). Usage is not computed in this version: no `consumers` (as the receipt).
 * `migration` once confirmed, while its migration builds or after it failed.
 */
interface ItemDraft {
  /** The operation that submitted it. */
  readonly op: number;
  readonly submitted: { readonly draft_id: DraftId; readonly base_version: number };
  readonly compiled: CompiledSchema;
  readonly changes: SchemaChangeRecord[];
  /** The version it was written on. */
  readonly earlier: CompiledSchema;
}

/** The draft a `schema_change` item waits on, as the log has it. */
async function itemDraft(tx: ReadTx, item: string): Promise<ItemDraft> {
  // The item's draft, as its item.created names it; the draft's compiled definition and changes,
  // and the version it was written on, from the operation that submitted it (09 §4.5).
  const r = await tx.query<{ type: string; path: string; body: string | null; op: unknown }>(
    `SELECT e.type, c.path, c.body, i.op FROM log_events i
     JOIN log_content t ON t.seq = i.seq AND t.path = 'target'
     JOIN log_events e ON e.op = i.op AND e.type IN ('schema.draft_submitted', 'schema.compiled')
     JOIN log_content c ON c.seq = e.seq AND c.path IN ('target', 'compiled', 'changes')
     WHERE i.type = 'item.created' AND (t.body::jsonb ->> 'item') = $1`,
    [item],
  );
  const block = (type: string, path: string) => {
    const x = r.rows.find((y) => y.type === type && y.path === path);
    return x?.body == null ? undefined : JSON.parse(x.body);
  };
  const submitted = block("schema.draft_submitted", "target") as
    | { draft_id: DraftId; base_version: number }
    | undefined;
  const compiled = block("schema.compiled", "compiled") as CompiledSchema | undefined;
  const changes = block("schema.compiled", "changes") as SchemaChangeRecord[] | undefined;
  if (submitted === undefined || compiled === undefined || changes === undefined)
    throw new ReadError("internal", `the draft of item ${item} is not in the log as written`);
  const before = await tx.query<{ body: string | null }>(
    `SELECT c.body FROM schema_versions v JOIN log_content c ON c.seq = v.compiled_seq AND c.path = 'compiled'
     WHERE v.slot_id = $1 AND v.sv = $2`,
    [compiled.slot, submitted.base_version],
  );
  const base = before.rows[0]?.body;
  if (base == null)
    throw new ReadError("internal", `no version ${submitted.base_version} of ${compiled.slot}`);
  const earlier = JSON.parse(base) as CompiledSchema;
  return { op: Number(r.rows[0]?.op), submitted, compiled, changes, earlier };
}

async function schemaChangeOf(tx: ReadTx, item: ItemId, draft: ItemDraft) {
  const { submitted, compiled, changes, earlier } = draft;
  const seconds = await rebuildEstimate(tx, earlier, compiled, draft.op);
  // Its migration, once confirmed: building or failed (none once switched, nor for a draft that
  // rebuilds nothing).
  const m = (
    await tx.query<{ state: string }>("SELECT state FROM migrations WHERE draft_id = $1", [
      submitted.draft_id,
    ])
  ).rows[0]?.state;
  // A failed build: the value it fails on, worked out again now (08 «Failure and crash»), named as the
  // version migrated from has it.
  const failed = m === "failed" ? await migrationFailure(tx, submitted.draft_id) : undefined;
  const failedTable = earlier.tables.find((t) => t.id === failed?.table);
  const failure =
    failed !== undefined && failedTable?.kind === "base"
      ? {
          table: failedTable.name,
          field: failedTable.fields.find((f) => f.id === failed.field)?.name ?? failed.field,
          row: failed.row,
          reason: failed.why,
        }
      : undefined;
  return {
    draft: submitted.draft_id,
    target_sv: compiled.sv,
    changes: changesByName(changes, compiled, earlier),
    impact: {
      rows_affected: 0,
      derived_changed: [] as never[],
      ...(seconds !== undefined ? { estimated_seconds: seconds } : {}),
    },
    ...(m === "started" || m === "failed"
      ? {
          migration: {
            target_sv: compiled.sv,
            state: m === "failed" ? ("failed" as const) : ("building" as const),
            item,
            ...(failure !== undefined ? { failure } : {}),
          },
        }
      : {}),
  };
}

/** The awaiting item's current side (`AwaitingDetail.current`): the row as of the item's version. */
function currentOf(n: N, side: Awaited<ReturnType<typeof sideOf>>) {
  const mark = partialOf(side) ? { partially_deleted: true as const } : {};
  if (side.kind === "state") return { spans: side.pieces.map((p) => pieceOut(n, p)), ...mark };
  return {
    ...(side.row.values !== undefined ? { values: valuesOut(side.row.values) } : {}),
    ...mark,
  };
}

/** Whether a side read with `withheld` left a value out (03-data-model/03-deletion «Version table»). */
const partialOf = (side: Awaited<ReturnType<typeof sideOf>>): boolean =>
  side.erased ||
  (side.kind === "state"
    ? side.pieces.some((p) => p.withheld === true)
    : side.row.withheld === true);

/** `pending`'s result (04-contract-types §4.8): a page of items, or one item's details. */
export type PendingReadResult =
  | Awaited<ReturnType<typeof listOf>>["result"]
  | Awaited<ReturnType<typeof detailOf>>["result"];
