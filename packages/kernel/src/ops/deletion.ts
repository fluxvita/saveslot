// The `deletion_preview` and `delete` operations, the kernel's part (docs/zh-CN/spec/04-contract-
// types.md §4.7, §5.4; 03-data-model/03-deletion.md «What the preview and the receipt must state», «deletion register»; 02-architecture
// §5 the `dc_` handle, §8 the anchor store; 09-event-format §4.4, §5.9).
//
// The preview works the deletion out (./deletion-plan.ts) and returns what the confirmation
// handle binds: the deletion's ID, allocated at the preview (04-contract «The deletion ID is pre-allocated at preview time»),
// the slot and sources, the impact summary's hash, the log's tail and the restore count. The
// service layer signs that as `dc_…` and checks its signature, principal and expiry; the kernel
// checks the rest when it is confirmed, in this order:
//
// 0. A caller that does not see the bound slot whole now (also when a user session narrowed its
//    range since the preview, 04-contract `delete`), or whose slot a whole slot's deletion froze
//    since, gets the answer for a handle the service never gave (`seenOrNotGiven`), before anything
//    else: a confirmed handle is not replayed either.
// 1. `replayed`: the deletion table has the bound ID: this handle was confirmed already. Its
//    receipt again, `replayed: true`, rebuilt from the event: each row's target, outcome and new
//    `ver`, the totals; the rows' details are not (`omitted: ["rows"]`). Answered even past the
//    handle's expiry.
// 2. `handle_expired`: `expired` (the service found the handle past its expiry), `restored` (the
//    tenant was restored since the preview).
// 3. `preview_outdated`: worked out again on the state now, the impact summary differs (a write,
//    resolution or deletion changed a row, item or source the preview lists); the new preview and
//    binding come with it. Refused now where the preview was not (a source pending deletion since,
//    a row another deletion touched since): the state changed too; the refusal comes with it
//    (`preview_refused`). A write elsewhere does not outdate it.
//
// Then, under the tenant's serial write lock (one write transaction): the registry entry in the
// anchor store as `intent` (02 §8: before the tenant transaction commits, so a restore cannot bring
// the deletion back), `deletion.confirmed`, applied. After the commit the entry becomes `pending`;
// if that fails, normal opening's reconciliation does it (./reconcile-deletions.ts: intent with the
// log pending). A transaction that rolls back leaves an `intent` entry the log does not have, which
// the same reconciliation removes.
//
// Not reachable from any surface yet: the external entry waits until every read hides what a
// pending deletion lists.

import { createHash } from "node:crypto";
import {
  type CompiledBaseTable,
  canonicalize,
  type Instant,
  type JsonValue,
  type OpNumber,
  type PartitionId,
  type Seq,
  type TableId,
  type TenantId,
} from "@fluxvita/saveslot-contract-core";
import { deletionVersion, rowsTouched } from "../apply/deletion-version.ts";
import { applyEvents, eventsOf } from "../apply/index.ts";
import { lastTable, type NamedTable, slotVersions, tableNaming } from "../apply/shapes.ts";
import { affectedHash, recordedHash } from "../delete/affected-set.ts";
import { encodeDeletion } from "../delete/index.ts";
import type { DerivedWrite } from "../derive/index.ts";
import type { NewEvent } from "../log/build.ts";
import { type CallEffect, noteEffect, restoresAt } from "../log/effect.ts";
import { appendOperation, continueOperation, readEvents, readTail } from "../log/log.ts";
import { type CancelLimit, cancelLimit, limitByOthers } from "../pending/cancellable-until.ts";
import {
  actorsNow,
  type Blocks,
  type ItemEntries,
  impactOut,
  type Naming,
} from "../pending/index.ts";
import { derivedWritesOf } from "../read/deletion-item.ts";
import type { Visibility } from "../read/slots.ts";
import { seesWhole } from "../read/sources.ts";
import type { AnchorStore, DeletionEntry } from "../store/anchor.ts";
import { touchedByDeletion } from "../store/erased.ts";
import type { ReadTx, TenantStore, Tx } from "../store/ports.ts";
import { READABLE_CONTENT, rawContentOf } from "../store/readable-content.ts";
import { restoreCount } from "../store/restore-point.ts";
import { eachRowsCells, rowVer } from "../store/version-ops.ts";
import { valueOut } from "../time/index.ts";
import { baseTargetsOf, compareMarks } from "../write/affected-reads.ts";
import { premisesOfConfirmation } from "../write/confirm-premises.ts";
import { WriteError } from "../write/errors.ts";
import {
  PREMISE_AFFECTED_BY_DELETION_SHOWN,
  type PremiseAffected,
  premiseAffected,
} from "../write/premise-affected.ts";
import { readSlots, rowVersions } from "../write/reads.ts";
import {
  DERIVED_SHOWN,
  type DerivedChange,
  derivedChangesOf,
  type Interval,
  intervalOut,
} from "../write/receipt.ts";
import { type ErasedThere, erasedFor } from "../write/receipt-taken.ts";
import { findRequest, type RequestKey, requestKeyOf } from "../write/request-key.ts";
import type { OpsContext } from "./context.ts";
import { sourceIdsOf } from "./deleted-sources.ts";
import { derivedPositions, derivedReads, refreshDerivedAround } from "./deletion-derived.ts";
import type { ItemEventsOut } from "./deletion-items.ts";
import {
  type DeletionPlan,
  type DeletionTarget,
  type PreviewRow,
  planDeletion,
  previewRows,
  targetOf,
} from "./deletion-plan.ts";
import { type RegistryRefusal, registerIntent } from "./deletion-registry.ts";
import { deletionStatesOf, type PlaceState } from "./deletion-states.ts";
import { advanceToEnd } from "./high-water.ts";
import { randomCrockford } from "./ids.ts";
import { placesWith } from "./listed-events.ts";
import type { ShorterReason } from "./now-shorter.ts";
import { residueStatus } from "./purge-residue.ts";

/** The grace period of a privacy deletion (03-deletion «Cancelling a deletion and the grace period»: 24 hours). */
export const GRACE_MS = 24 * 60 * 60 * 1000;

/** What a confirmation handle binds (02-architecture §5), besides the tenant and principal. */
/** What a confirmation handle that is not one of the service's is answered with (`malformed`). */
export const CONFIRM_NOT_GIVEN = "the confirmation is not one this service gave";

/**
 * A handle whose targets the caller does not all see: answered as one the service never gave,
 * byte for byte, so that it tells nothing of what it binds (04-contract §12, «deletion_preview»).
 * Every target is in the binding's slot, and a preview needs that slot seen whole. A slot frozen by
 * a whole slot's deletion since does not exist for any caller during its grace period (03-deletion
 * «During the grace period»): the same answer, before a replay or an expiry.
 */
async function seenOrNotGiven(
  tx: ReadTx,
  visibility: Visibility,
  binding: DeletionBinding,
): Promise<void> {
  const frozen = await tx.query<{ id: string }>(
    "SELECT id FROM slots WHERE id = $1 AND frozen_by IS NOT NULL",
    [binding.slot],
  );
  if (!seesWhole(visibility, binding.slot) || frozen.rows.length > 0) {
    throw new WriteError("invalid_argument", CONFIRM_NOT_GIVEN, {
      reason: "malformed",
      param: "confirm",
    });
  }
}

export interface DeletionBinding {
  /** The deletion's ID, allocated at the preview: a confirmed handle is known by it. */
  readonly deletion: string;
  readonly slot: string;
  readonly sources: readonly string[];
  /** The impact summary's hash. */
  readonly hash: string;
  /** The log's tail when previewed. */
  readonly seq: Seq;
  readonly restoreCount: number;
}

/** A write not in effect before that takes effect with the deletion (04-contract-types §4.7). */
export interface NowEffective {
  readonly seq: Seq;
  readonly target: DeletionTarget;
  readonly fields: Readonly<Record<string, unknown>>;
  readonly valid?: Interval;
  readonly item: string;
  readonly item_becomes: "superseded" | "open";
}

/**
 * A write turned awaiting by the deletion: its conflict gone, still of high impact
 * (04-contract-types §4.7 `DeletionPreviewResult.now_awaiting`). `impact`: `AwaitingImpact`, as the
 * pending details give it.
 */
export interface NowAwaiting {
  readonly seq: Seq;
  readonly target: DeletionTarget;
  readonly fields: Readonly<Record<string, unknown>>;
  readonly valid?: Interval;
  readonly from_item: string;
  readonly impact: Readonly<Record<string, unknown>>;
}

/** The same in the receipt (§5.4 `DeleteResult.now_awaiting`): with the item opened for it. */
export interface NowAwaitingOpened {
  readonly seq: Seq;
  readonly target: DeletionTarget;
  readonly item: { readonly id: string; readonly item_ver: string };
  readonly impact: Readonly<Record<string, unknown>>;
}

/** An item the deletion supersedes. */
export interface SupersededItem {
  readonly item: string;
  readonly type: string;
  readonly reason: "deleted";
}

/** The lists' limit (04-contract-types §4.7: at most 50 each, with the total). */
const LIST_LIMIT = 50;

/** The preview (04-contract-types §4.7 `DeletionPreviewResult`): the lists this version works out; the handle is the service's. */
/**
 * What a deletion does not delete (04-contract «deletion_preview» `not_deleted`; 03-deletion
 * «What the preview and the receipt must state»): the kinds no deletion ever removes, each time, and the external files
 * the deleted sources refer to, when they do.
 */
export interface NotDeleted {
  readonly kind:
    | "external_file"
    | "schema_text"
    | "retained_metadata"
    | "connection_names"
    | "operation_labels";
  readonly sources?: readonly string[];
}

/** The kinds of what no deletion removes, listed in every preview and receipt. */
const NEVER_DELETED = [
  "schema_text",
  "retained_metadata",
  "connection_names",
  "operation_labels",
] as const;

/** What the deletion of sources `ids` (external IDs) does not delete. */
async function notDeletedOf(tx: ReadTx, ids: readonly string[]): Promise<NotDeleted[]> {
  const r = await tx.query<{ source_id: string }>(
    "SELECT source_id FROM sources WHERE source_id = ANY($1) AND kind = 'file_ref' ORDER BY source_id",
    [[...ids]] as never,
  );
  const files = r.rows.map((x) => x.source_id);
  return [
    ...(files.length > 0 ? [{ kind: "external_file" as const, sources: files }] : []),
    ...NEVER_DELETED.map((kind) => ({ kind })),
  ];
}

/** The longest `rows` of a receipt (04-contract-types `DeleteResult`); `rows_total` is all. */
const RECEIPT_ROWS = 200;

/**
 * The metadata a deletion keeps (03-deletion «Metadata kept after deletion»): the event headers, which row and
 * whether it existed, who did what with which intent.
 */
const RETAINED_METADATA = ["event_headers", "row_existence", "actors_and_intents"] as const;

/** `cancellable_until` and `_by`: where another deletion is carried out sooner, `now` given. */
export interface DeletionPreview extends Omit<CancelLimit, "uncancellable"> {
  readonly slot: string;
  readonly kind: "privacy";
  readonly totals: { readonly sources: number; readonly rows: number; readonly derived: number };
  readonly rows: readonly PreviewRow[];
  /** The number of `rows` (`PageResult.total`): all of them, as this version does not page. */
  readonly total: number;
  readonly now_effective: readonly NowEffective[];
  readonly now_effective_total: number;
  readonly now_awaiting: readonly NowAwaiting[];
  readonly now_awaiting_total: number;
  readonly superseded: readonly SupersededItem[];
  readonly superseded_total: number;
  /**
   * Derived tables whose group key comes from a text field: the groups the deletion empties, whose
   * key values are cleared with them (04-contract-types `DeletionPreviewResult`). Absent when none.
   */
  readonly group_keys_cleared?: readonly { readonly table: string; readonly count: number }[];
  /**
   * What a connection did under `undo_revoke_others: user_confirms` that removes another
   * principal's stretches only after the deletion (04-contract-types
   * `DeletionPreviewResult.now_removes_others`): it takes effect as recorded. Absent when none.
   */
  readonly now_removes_others?: readonly NowRemovesOthers[];
  readonly now_removes_others_total?: number;
  /**
   * Values that stand and that a choice a person made in a conflict covers only after the deletion
   * (04-contract-types `DeletionPreviewResult.now_overridden`). All of them; absent when none.
   */
  readonly now_overridden?: readonly NowOverriddenOut[];
  /**
   * Values of writes not deleted that are read on fewer days after the deletion, or on none
   * (04-contract-types `DeletionPreviewResult.now_shorter`). Absent when none.
   */
  readonly now_shorter?: readonly NowShorterOut[];
  readonly now_shorter_total?: number;
  /**
   * The rows that lose a stretch of their history when the deletion is carried out (04-contract-types
   * `DeletionPreviewResult.history_erased`). Absent when none.
   */
  readonly history_erased?: readonly HistoryErased[];
  readonly history_erased_total?: number;
  readonly history_erased_tables?: readonly (NamedTable & { readonly count: number })[];
  readonly not_deleted: readonly NotDeleted[];
  /**
   * The dependent rows whose premises the deletion changes (04-contract-types `PremiseAffected`):
   * a preview's is the forecast. Absent when none.
   */
  readonly premise_affected?: PremiseAffected;
  /** Local mode: the erasure falls to the next start when the service is not running at expiry. */
  readonly local_deferred?: true;
}

/** One entry of `history_erased`; `to` in the receipt only. */
export interface HistoryErased {
  readonly target: DeletionTarget;
  readonly from: Seq;
  readonly to?: Seq;
  readonly values_unchanged?: true;
}

/** One entry of `now_removes_others`: the write or resolution, its target, the writers. */
export interface NowRemovesOthers {
  readonly seq: Seq;
  readonly target: DeletionTarget;
  readonly item?: string;
  readonly decision?: string;
  readonly writers: readonly unknown[];
}

/** One entry of `now_shorter`: values of one write, and the stretches they are read on. */
export interface NowShorterOut {
  readonly from_seq?: Seq;
  readonly schema_const?: { readonly sv: number };
  readonly target: DeletionTarget;
  readonly fields: Readonly<Record<string, unknown>>;
  readonly before: readonly ReturnType<typeof intervalOut>[];
  readonly after: readonly ReturnType<typeof intervalOut>[];
  readonly lost: readonly {
    readonly valid: ReturnType<typeof intervalOut>;
    readonly reason: ShorterReason;
  }[];
}

/** One entry of `now_overridden`: a stretch of one field, its value now and the one it gets. */
export interface NowOverriddenOut {
  readonly by: Seq;
  readonly decision: "take_candidate" | "take_previous";
  readonly seq: Seq;
  readonly target: DeletionTarget;
  readonly field: string;
  readonly valid?: ReturnType<typeof intervalOut>;
  readonly before: unknown;
  readonly after: unknown;
}

export interface PreviewOutcome {
  readonly preview: DeletionPreview;
  readonly binding: DeletionBinding;
}

/** The receipt (04-contract-types §5.4 `DeleteResult`): the lists this version works out. */
export interface DeletionReceipt
  extends Omit<DeletionPreview, "slot" | "rows" | "total" | "now_awaiting"> {
  readonly now_awaiting: readonly NowAwaitingOpened[];
  readonly deletion: CancelLimit & {
    readonly id: string;
    readonly item_ver: string;
    readonly expires_at: string;
    readonly cancel_with: {
      readonly op: "resolve";
      readonly id: string;
      readonly decision: "cancel";
    };
  };
  readonly seq: Seq;
  readonly rows: readonly (PreviewRow & {
    readonly ver?: string;
    /** In a replayed receipt: the version of then, or whether the row was there, is not known. */
    readonly ver_unknown?: true;
  })[];
  readonly rows_total: number;
  /** The derived values the deletion changes, the first `DERIVED_SHOWN` (first receipt only). */
  readonly derived: readonly DerivedChange[];
  /**
   * First receipt: all the derived values it changes; a replayed one: the derived writes it
   * appended, one for each partition (`derived` empty, `omitted` with `derived_values`).
   */
  readonly derived_total: number;
  /** Each place's state now (./deletion-states.ts). */
  readonly states: readonly PlaceState[];
  readonly retained_metadata: typeof RETAINED_METADATA;
  readonly replayed?: true;
  /**
   * A replayed receipt rebuilt from the event: the rows' details are not (04-contract-types §5.4).
   * `deleted_content`: what a deletion carried out or confirmed since took is left out: an entry's
   * `impact`, `now_effective_total` (neither there then, whatever their types say), a row's `ver`.
   */
  readonly omitted?: readonly ("rows" | "lists" | "derived_values" | "deleted_content")[];
}

/** The ops an opened item's impact entries name: whose writers the impact gives. */
const impactOps = (items: readonly ItemEventsOut[]): number[] => [
  ...new Set(
    items.flatMap((out) =>
      out.events
        .filter((e) => e.type === "item.created")
        .flatMap((e) =>
          Object.entries(e.blocks as Record<string, { op?: unknown }>)
            .filter(([p, b]) => p.startsWith("impact/") && typeof b?.op === "number")
            .map(([, b]) => b.op as number),
        ),
    ),
  ),
];

/** The writers of operations (by their head events), as they are now (04-contract-types §1.6). */
async function writersOf(tx: ReadTx, ops: readonly number[]): Promise<Writers> {
  if (ops.length === 0) return { byOp: new Map(), who: new Map() };
  const r = await tx.query<{ seq: unknown; actor: string }>(
    "SELECT seq, actor FROM log_events WHERE seq = ANY($1)",
    [ops] as never,
  );
  const byOp = new Map(r.rows.map((x) => [Number(x.seq), x.actor]));
  return { byOp, who: await actorsNow(tx, [...byOp.values()]) };
}

/** The operations whose writers `now_removes_others` names. */
const removesOthersOps = (plan: DeletionPlan): number[] =>
  plan.rows.flatMap((r) => r.removesOthersNow.flatMap((x) => x.ops));

interface Writers {
  readonly byOp: ReadonlyMap<number, string>;
  readonly who: ReadonlyMap<string, unknown>;
}

function previewOf(
  plan: DeletionPlan,
  writers: Writers,
  notDeleted: readonly NotDeleted[],
  items = plan.items,
): DeletionPreview {
  const rows = previewRows(plan);
  const nowEffective: NowEffective[] = [];
  const nowAwaiting: (NowAwaiting & { readonly opened: string })[] = [];
  const superseded: SupersededItem[] = [];
  const removesOthers: NowRemovesOthers[] = [];
  const overridden: NowOverriddenOut[] = [];
  const shorter: NowShorterOut[] = [];
  plan.rows.forEach((r, n) => {
    const out = items[n];
    if (out === undefined) return;
    const nameOf = new Map(r.table.fields.map((f) => [f.id as string, f.name]));
    const target = targetOf(r);
    const after = r.result.replay.state;
    // A write's values on the state after, by field name, and the interval of its items in effect.
    const valuesOf = (event: number, statuses: readonly string[]) => {
      const mine = after.items.filter(
        (x) => x.event === event && nameOf.has(x.target) && statuses.includes(x.status),
      );
      const fields = Object.fromEntries(
        mine.map((x) => [
          nameOf.get(x.target) as string,
          x.content.kind === "value" ? x.content.value : null,
        ]),
      );
      const ends = mine.flatMap((x) => x.valid);
      const from = ends.some((v) => v.from === null)
        ? null
        : ends.map((v) => v.from as string).sort()[0];
      const to = ends.some((v) => v.to === null)
        ? null
        : ends
            .map((v) => v.to as string)
            .sort()
            .at(-1);
      const byDate = r.table.time.type === "state" && r.table.time.granularity === "date";
      const valid =
        r.isState && ends.length > 0
          ? intervalOut({ from: from ?? null, to: to ?? null }, byDate)
          : undefined;
      return { fields, ...(valid !== undefined ? { valid } : {}) };
    };
    const gone = new Set(out.superseded);
    for (const [key, fate] of r.result.items.fates) {
      if (fate.kind !== "now_effective") continue;
      const event = Number(key.split("/")[0]) as Seq;
      if (nowEffective.some((x) => x.seq === event && x.item === fate.item)) continue;
      nowEffective.push({
        seq: event,
        target,
        ...valuesOf(event, ["applied", "corroborated"]),
        item: fate.item,
        item_becomes: gone.has(fate.item) || fate.closedAlready === true ? "superseded" : "open",
      });
    }
    for (const o of out.opened) {
      const ev = out.events.find(
        (e) =>
          e.type === "item.created" &&
          (e.blocks as { target: { item: string } }).target.item === o.id,
      );
      const blocks = Object.entries((ev?.blocks ?? {}) as Record<string, unknown>)
        .filter(([p]) => p.startsWith("impact/"))
        .map(([, b]) => b as Blocks);
      // As the pending details give it (`AwaitingImpact`): field names, intervals, values, writers.
      const naming = namingFor(r.table, r.isState, writers);
      const entries = { actorOfOp: writers.byOp } as unknown as ItemEntries;
      nowAwaiting.push({
        seq: o.origin,
        target,
        ...valuesOf(o.origin, ["awaiting"]),
        from_item: o.succeeds,
        impact: impactOut(entries, naming, blocks),
        opened: o.id,
      });
    }
    for (const id of out.superseded) {
      superseded.push({ item: id, type: r.items.get(id)?.type ?? "conflict", reason: "deleted" });
    }
    for (const { field, valid, ...x } of r.overridden) {
      const name = nameOf.get(field);
      if (name === undefined) continue;
      const byDate = r.table.time.type === "state" && r.table.time.granularity === "date";
      overridden.push({
        ...x,
        target,
        field: name,
        ...(r.isState ? { valid: intervalOut(valid, byDate) } : {}),
      });
    }
    for (const x of r.shorter) {
      const byDate = r.table.time.type === "state" && r.table.time.granularity === "date";
      const at = (v: Parameters<typeof intervalOut>[0]) => intervalOut(v, byDate);
      shorter.push({
        ...("sv" in x.from ? { schema_const: { sv: x.from.sv } } : { from_seq: x.from.seq }),
        target,
        fields: Object.fromEntries([...x.fields].map(([f, v]) => [nameOf.get(f) ?? f, v])),
        before: x.before.map(at),
        after: x.after.map(at),
        lost: x.lost.map((l) => ({ valid: at(l.valid), reason: l.reason })),
      });
    }
    for (const x of r.removesOthersNow) {
      const ids = [...new Set(x.ops.flatMap((o) => writers.byOp.get(o) ?? []))].sort();
      removesOthers.push({
        seq: x.seq,
        target,
        ...(x.item !== undefined ? { item: x.item } : {}),
        ...(x.decision !== undefined ? { decision: x.decision } : {}),
        writers: ids.map((id) => writers.who.get(id) ?? id),
      });
    }
  });
  // By item, as the deletion's event keeps them (`superseded_items`): the same in a replayed receipt.
  superseded.sort((a, b) => (a.item < b.item ? -1 : a.item > b.item ? 1 : 0));
  const byFirst = <T extends { seq?: Seq; item?: unknown }>(xs: T[]) => xs.slice(0, LIST_LIMIT);
  // The derived values the deletion changes (03-deletion «What the preview and the receipt must state»: "重算多少个派生
  // 值"), counted as a write's receipt counts them; and the groups whose key it clears (their
  // holding `key` block listed: emptied by it, or empty before it) where the key is text.
  const derivedChanges = derivedChangesOf(plan.derived ?? [], plan.schema, "").length;
  const cleared = new Map<string, number>();
  for (const k of plan.keysCleared ?? []) {
    const t = plan.schema.tables.find((x) => x.id === k.table);
    if (t === undefined || t.kind !== "derived" || t.rule.scope.kind === "tenant") continue;
    const keys = t.rule.scope.key;
    if (!t.fields.some((f) => keys.includes(f.id) && f.type === "text")) continue;
    cleared.set(t.name, (cleared.get(t.name) ?? 0) + 1);
  }
  return {
    slot: plan.slot,
    kind: "privacy",
    totals: { sources: plan.sources.length, rows: rows.length, derived: derivedChanges },
    rows,
    total: rows.length,
    now_effective: byFirst(nowEffective),
    now_effective_total: nowEffective.length,
    now_awaiting: byFirst(nowAwaiting).map(({ opened: _, ...x }) => x),
    now_awaiting_total: nowAwaiting.length,
    superseded: superseded.slice(0, LIST_LIMIT),
    superseded_total: superseded.length,
    ...(cleared.size > 0
      ? { group_keys_cleared: [...cleared].map(([table, count]) => ({ table, count })) }
      : {}),
    ...(removesOthers.length > 0
      ? {
          now_removes_others: removesOthers.slice(0, LIST_LIMIT),
          now_removes_others_total: removesOthers.length,
        }
      : {}),
    ...(overridden.length > 0 ? { now_overridden: overridden } : {}),
    ...(shorter.length > 0
      ? { now_shorter: shorter.slice(0, LIST_LIMIT), now_shorter_total: shorter.length }
      : {}),
    ...historyErasedOf(plan),
    not_deleted: notDeleted,
    ...(plan.premiseAffected !== undefined ? { premise_affected: plan.premiseAffected } : {}),
  };
}

/**
 * `history_erased`, its total and its tables: the rows the plan touches. It only informs, so it
 * refuses nothing: a row touched that `rows` does not have is listed all the same, not marked, as
 * whether its values stay is not known.
 */
export function historyErasedOf(
  plan: Pick<DeletionPlan, "rows" | "touched">,
): Pick<DeletionPreview, "history_erased" | "history_erased_total" | "history_erased_tables"> {
  if (plan.touched.length === 0) return {};
  const planned = new Map(plan.rows.map((r) => [`${r.table.id} ${r.id}`, r]));
  const tables = new Map<string, NamedTable & { count: number }>();
  // First those the rows of the preview do not show to change.
  const first: HistoryErased[] = [];
  const others: HistoryErased[] = [];
  for (const x of plan.touched) {
    const { target } = x;
    const { row: _row, entity: _entity, ...named } = target;
    tables.set(x.table, { ...named, count: (tables.get(x.table)?.count ?? 0) + 1 });
    const r = planned.get(`${x.table} ${x.row}`)?.result;
    const unseen = r === undefined || !r.result.listed || r.outcome === "sources_changed";
    // Of a row revoked before and after, the values kept on it may change.
    (unseen ? first : others).push({
      target,
      from: x.o,
      ...(unseen && r?.result.existsAfter === true ? { values_unchanged: true as const } : {}),
    });
  }
  const all = [...first, ...others];
  return {
    history_erased: all.slice(0, LIST_LIMIT),
    history_erased_total: all.length,
    history_erased_tables: [...tables.values()],
  };
}

/** The preview `plan` gives, with local mode's note where `local`, and what its handle binds. */
async function outcomeOf(
  tx: ReadTx,
  plan: DeletionPlan,
  local: boolean | undefined,
  /** The preview's instant: with it, until when the deletion could be cancelled if confirmed then. */
  now: string | undefined,
): Promise<PreviewOutcome> {
  // The result names the slot as every result does (04-contract-types `DeletionPreviewResult`);
  // the binding keeps its ID.
  const name = (await readSlots(tx)).find((x) => x.slot === plan.slot)?.name;
  if (name === undefined) {
    throw new WriteError("internal", "the deletion's slot has no current schema", {
      reason: "inconsistent",
    });
  }
  return {
    preview: withLocal(
      {
        ...previewOf(
          plan,
          await writersOf(tx, [...impactOps(plan.items), ...removesOthersOps(plan)]),
          await notDeletedOf(tx, plan.sourceIds),
        ),
        slot: name,
        ...(now === undefined ? {} : await limitIfConfirmed(tx, plan, now)),
      },
      local,
    ),
    binding: {
      deletion: `pi_${randomCrockford(16)}`,
      slot: plan.slot,
      sources: [...plan.sourceIds],
      hash: plan.hash,
      seq: plan.tail,
      restoreCount: await restoreCount(tx),
    },
  };
}

/** What would limit cancelling `plan` if confirmed at `now`; no part of what its handle binds. */
async function limitIfConfirmed(tx: ReadTx, plan: DeletionPlan, now: string): Promise<CancelLimit> {
  const listed = await rowsTouched(tx, [{ positions: plan.positions as never }]);
  return limitByOthers(tx, {
    slot: plan.slot,
    rows: new Map([...listed, ...plan.rows.map((r) => [r.id, r.table.id] as const)]),
    dueAt: new Date(Date.parse(now) + GRACE_MS).toISOString() as Instant,
  });
}

/** Previews a privacy deletion of `params.sources` (`s_…` IDs). */
export async function previewDeletion(
  store: TenantStore,
  params: { readonly sources: readonly string[] },
  o: { readonly visibility?: Visibility; readonly local?: boolean; readonly now?: string } = {},
): Promise<PreviewOutcome> {
  return withPlan(store, async (tx, derive) =>
    outcomeOf(
      tx,
      await derive(
        await planDeletion(tx, {
          sourceIds: params.sources,
          ...(o.visibility !== undefined ? { visibility: o.visibility } : {}),
        }),
      ),
      o.local,
      o.now,
    ),
  );
}

/**
 * Local mode's note (04-contract-types `DeletionPreviewResult.local_deferred`): if the service is
 * not running when the deletion falls due, the erasure is carried out at the next start.
 */
function withLocal(p: DeletionPreview, local: boolean | undefined): DeletionPreview {
  return local === true ? { ...p, local_deferred: true } : p;
}

/**
 * A preview given again by its handle's binding (04-contract «deletion_preview», `{confirm}`): in
 * the order the contract gives, a handle already confirmed is `handle_expired` (`executed`, with
 * the deletion ID); one past its expiry or of another restore count is `handle_expired`; one whose
 * impact changed since is `preview_outdated`, with the preview worked out now. Otherwise the same
 * preview and the same binding: the handle stays the one given, its expiry as it was.
 */
export async function repreviewDeletion(
  store: TenantStore,
  input: {
    readonly binding: DeletionBinding;
    readonly expired?: boolean;
    readonly visibility?: Visibility;
    /** Local mode (`local_deferred`). */
    readonly local?: boolean;
    readonly now?: string;
  },
): Promise<PreviewOutcome> {
  return withPlan(store, async (tx, derive) => {
    await seenOrNotGiven(tx, input.visibility ?? { kind: "all" }, input.binding);
    if ((await confirmedAs(tx, input.binding.deletion)) !== undefined) {
      throw new WriteError("handle_expired", "this deletion was confirmed already", {
        reason: "executed",
        param: "confirm",
        deletion: input.binding.deletion,
      });
    }
    if (input.expired === true) {
      throw new WriteError("handle_expired", "the confirmation has expired; preview again", {
        reason: "expired",
        param: "confirm",
      });
    }
    if (input.binding.restoreCount !== (await restoreCount(tx))) {
      throw new WriteError("handle_expired", "the tenant was restored since the preview", {
        reason: "restored",
        param: "confirm",
      });
    }
    let plan: DeletionPlan;
    try {
      plan = await derive(
        await planDeletion(tx, {
          sourceIds: input.binding.sources,
          ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
        }),
      );
    } catch (e) {
      if (e instanceof NeedsTrial) throw e;
      if (!(e instanceof WriteError)) throw e;
      throw new WriteError("preview_outdated", "what the preview lists has changed", {
        preview_refused: { code: e.code, ...(e.detail as Record<string, unknown>) },
      } as never);
    }
    const now = await outcomeOf(tx, plan, input.local, input.now);
    if (plan.hash !== input.binding.hash || plan.slot !== input.binding.slot) {
      throw new WriteError("preview_outdated", "what the preview lists has changed", {
        preview: now.preview as unknown as JsonValue,
        binding: now.binding as unknown as JsonValue,
      } as never);
    }
    // The same impact: the preview as it is now, under the handle's own binding (its deletion ID,
    // seq and restore count), so that the handle given back is the one the caller holds.
    return { preview: now.preview, binding: input.binding };
  });
}

/**
 * The dependent rows whose premises operation `seq`, a deletion's confirmation or its cancellation,
 * changed: the same for the preview's trial, the first receipt and a replayed one. The caller sees
 * the slot whole.
 */
export async function premisesAffectedBy(
  tx: ReadTx,
  slot: string,
  seq: Seq,
  cancelled = false,
): Promise<PremiseAffected | undefined> {
  // The definition in effect at the operation, whose physical tables hold its cells.
  const at = (await slotVersions(tx, slot)).filter((v) => v.switchedSeq <= seq).at(-1);
  const slotName = (await readSlots(tx)).find((x) => x.slot === slot)?.name ?? slot;
  return premiseAffected(tx, seq as unknown as OpNumber, {
    tableOf: (id) =>
      at?.compiled.tables.find((t) => t.id === id && t.kind === "base") as
        | CompiledBaseTable
        | undefined,
    slotName,
    ...(cancelled
      ? { notBroughtBack: true as const }
      : { limit: PREMISE_AFFECTED_BY_DELETION_SHOWN }),
  });
}

export const verOf = (seq: Seq, rc: number) => `v${seq}.${rc}`;
/** A listed row's `ver`, or that it is not known (a receipt sent again); nothing: no such row then. */
export const verOut = (
  v: number | "unknown" | undefined,
  rc: number,
): { readonly ver?: string; readonly ver_unknown?: true } =>
  v === undefined ? {} : v === "unknown" ? { ver_unknown: true } : { ver: verOf(v as Seq, rc) };
export const itemVerOf = (id: string, seq: Seq, rc: number) => `iv_${id.slice(3)}.${seq}.${rc}`;

function receiptOf(
  preview: DeletionPreview,
  d: { readonly id: string; readonly seq: Seq; readonly dueAt: string; readonly rc: number },
  states: readonly PlaceState[],
  /** Each listed row or entity still there after the deletion, with its version's operation. */
  vers: ReadonlyMap<string, number | "unknown">,
  replayed: boolean,
  /** The items opened, in the order of `now_awaiting` (the item events'). */
  opened: readonly string[] = [],
  /** The derived values the deletion changed, all of them (first receipt). */
  derived: readonly DerivedChange[] = [],
  /** What limits cancelling it, as of now. */
  limit: CancelLimit = {},
): DeletionReceipt {
  const { slot: _slot, rows, total: _total, now_awaiting, history_erased, ...rest } = preview;
  return {
    deletion: {
      id: d.id,
      item_ver: itemVerOf(d.id, d.seq, d.rc),
      expires_at: d.dueAt,
      ...limit,
      cancel_with: { op: "resolve", id: d.id, decision: "cancel" },
    },
    seq: d.seq,
    ...rest,
    ...(history_erased !== undefined
      ? { history_erased: history_erased.map((x) => ({ ...x, to: d.seq })) }
      : {}),
    now_awaiting: now_awaiting.map((x, i) => ({
      seq: x.seq,
      target: x.target,
      item: { id: opened[i] as string, item_ver: itemVerOf(opened[i] as string, d.seq, d.rc) },
      impact: x.impact,
    })),
    rows: rows.slice(0, RECEIPT_ROWS).map((r) => {
      const id = r.target.row ?? r.target.entity ?? "";
      return { ...r, ...verOut(vers.get(id), d.rc) };
    }),
    rows_total: rows.length,
    derived: derived.slice(0, DERIVED_SHOWN),
    derived_total: derived.length,
    states,
    retained_metadata: RETAINED_METADATA,
    ...(replayed ? { replayed: true as const } : {}),
  };
}

/**
 * The deletion confirmed with this ID, if any (the deletion table), and what its event says of the
 * receipt: its sources and, by `results/<k>/target`, each row listed, its outcome, and whether it
 * still exists.
 */
async function confirmedAs(
  tx: ReadTx,
  id: string,
): Promise<
  | {
      id: string;
      seq: Seq;
      dueAt: string;
      sources: number;
      rows: { table: string; id: string; isState: boolean; outcome: string }[];
    }
  | undefined
> {
  const r = await tx.query<{ confirmed_seq: unknown; due_at: string }>(
    "SELECT confirmed_seq, due_at FROM deletions WHERE id = $1",
    [id],
  );
  const x = r.rows[0];
  if (x === undefined) return undefined;
  const seq = Number(x.confirmed_seq) as Seq;
  const blocks = await tx.query<{ path: string; body: string }>(
    `SELECT path, body FROM log_content WHERE seq = $1 AND body IS NOT NULL
       AND (path = 'target' OR path LIKE 'results/%/target')`,
    [seq],
  );
  let sources = 0;
  const rows: { k: number; table: string; id: string; isState: boolean; outcome: string }[] = [];
  for (const b of blocks.rows) {
    const v = JSON.parse(b.body) as Record<string, unknown>;
    if (b.path === "target") sources = (v["sources"] as unknown[]).length;
    else {
      const k = Number(b.path.split("/")[1]);
      const isState = typeof v["entity"] === "string";
      rows.push({
        k,
        table: v["table"] as string,
        id: (isState ? v["entity"] : v["row"]) as string,
        isState,
        outcome: v["outcome"] as string,
      });
    }
  }
  rows.sort((a, b) => a.k - b.k);
  return { id, seq, dueAt: x.due_at, sources, rows };
}

/**
 * A replayed receipt's item lists, from the deletion's operation: `superseded` from its
 * `superseded_items` and the items' types, `now_awaiting` from its `item.created` events (the item
 * opened, its impact as the pending details give it; not given when a later deletion took part of
 * it, `taken`). `now_effective` needs the replay's values, which the log does not keep apart: not
 * rebuilt (`omitted: ["lists"]`), only counted (`putInEffect`).
 */
async function replayedItems(
  tx: ReadTx,
  slot: string,
  seq: Seq,
  rc: number,
): Promise<{
  superseded: SupersededItem[];
  now_awaiting: NowAwaitingOpened[];
  now_effective_known: boolean;
  now_effective_total: number | undefined;
  taken: boolean;
}> {
  const last = await tx.query<{ m: unknown }>(
    "SELECT max(seq) AS m FROM log_events WHERE seq = $1 OR op = $1",
    [seq],
  );
  // The operation's events, their blocks as readable now (a block pending deletion is not given).
  const events = (await readEvents(tx, seq, Number(last.rows[0]?.m ?? seq) as Seq)).map((e) => ({
    seq: e.seq,
    type: e.header["type"] as string,
    blocks: Object.fromEntries(
      [...e.blocks].flatMap(([p, b]) => (b.state === "present" ? [[p, b.value]] : [])),
    ) as Record<string, unknown>,
    impactTaken: [...e.blocks].some(([p, b]) => p.startsWith("impact/") && b.state !== "present"),
  }));
  const head = events.find((e) => e.seq === seq);
  const ids = (head?.blocks["superseded_items"] ?? []) as string[];
  const types = await tx.query<{ id: string; type: string }>(
    "SELECT id, type FROM pending_items WHERE id = ANY($1)",
    [ids] as never,
  );
  const typeOf = new Map(types.rows.map((x) => [x.id, x.type]));
  const superseded = ids.map((item) => ({
    item,
    type: typeOf.get(item) ?? "conflict",
    reason: "deleted" as const,
  }));
  const tables = new Map(
    ((await readSlots(tx)).find((x) => x.slot === slot)?.compiled.tables ?? []).map((t) => [
      t.id as string,
      t,
    ]),
  );
  const created = events.filter((e) => e.type === "item.created");
  const writers = await writersOf(
    tx,
    created.flatMap((e) =>
      Object.entries(e.blocks as Record<string, { op?: unknown }>)
        .filter(([p, b]) => p.startsWith("impact/") && typeof b?.op === "number")
        .map(([, b]) => b.op as number),
    ),
  );
  const nowAwaiting = created.map((e) => {
    const t = e.blocks["target"] as {
      item: string;
      table: string;
      row?: string;
      entity?: string;
      origin_event: number;
    };
    const table = tables.get(t.table) as CompiledBaseTable | undefined;
    const blocks = Object.entries(e.blocks)
      .filter(([p]) => p.startsWith("impact/"))
      .map(([, b]) => b as Blocks);
    const name = table?.name ?? t.table;
    return {
      seq: t.origin_event as Seq,
      target:
        t.entity !== undefined
          ? { table: name, entity: t.entity }
          : { table: name, row: t.row as string },
      item: { id: t.item, item_ver: itemVerOf(t.item, seq, rc) },
      // Whole or not at all: a part of it would read as all that confirming changes.
      ...(e.impactTaken
        ? {}
        : {
            impact: impactOut(
              { actorOfOp: writers.byOp } as unknown as ItemEntries,
              namingFor(table, t.entity !== undefined, writers),
              blocks,
            ),
          }),
    } as NowAwaitingOpened;
  });
  const touched = [
    ...ids,
    ...events
      .filter((e) => e.type === "item.refreshed")
      .map((e) => (e.blocks["target"] as { item: string }).item),
  ];
  const { total, closedAlready } = await putInEffect(tx, seq, new Set(touched));
  return {
    superseded,
    now_awaiting: nowAwaiting,
    now_effective_known: touched.length === 0 && !closedAlready && total !== undefined,
    now_effective_total: total,
    taken: total === undefined || created.some((e) => e.impactTaken),
  };
}

/** Whether another deletion, confirmed before `seq` and not cancelled by then, lists a row it lists. */
async function otherStoodOn(tx: ReadTx, seq: Seq): Promise<boolean> {
  const r = await tx.query(
    `SELECT 1 FROM deletions d
     JOIN log_content x ON x.seq = d.confirmed_seq AND x.path LIKE 'results/%/target' AND x.body IS NOT NULL
     JOIN log_content y ON y.seq = $1 AND y.path LIKE 'results/%/target' AND y.body IS NOT NULL
      AND COALESCE(y.body::jsonb ->> 'row', y.body::jsonb ->> 'entity')
        = COALESCE(x.body::jsonb ->> 'row', x.body::jsonb ->> 'entity')
     WHERE d.confirmed_seq < $1 AND NOT EXISTS (
       SELECT 1 FROM log_events e JOIN log_content t ON t.seq = e.seq AND t.path = 'target'
       WHERE e.type = 'deletion.cancelled' AND e.seq < $1 AND t.body::jsonb ->> 'deletion' = d.id)
     LIMIT 1`,
    [seq],
  );
  return r.rows.length > 0;
}

/**
 * How many writes the deletion confirmed at `seq` put in effect (04-contract-types §4.7
 * `now_effective`, one per write and item), counted from its event for a replayed receipt, as
 * judge/fates.ts has it for the first one, by (event, target):
 *
 * - a member of an item it superseded or refreshed (`touched`), pending before and not after, a part
 *   of it in effect after. The item can have been refreshed for another write of it, and the write
 *   restated for another of its targets: neither counts;
 * - a member of an item closed before for another reason than a deletion's or a cancellation's (a
 *   later write that read it, `overwritten`; `nothing_to_revert`; an item a cancellation superseded
 *   is on the deletion's side, 03-deletion «Cancelling a deletion and the grace period», as fates.ts
 *   has it), in effect after and not before (`closedAlready`).
 *
 * Before is each item as its write recorded it, and as the latest restatement since gives it; after
 * is that with this event's restatements. The members of an item are read from its events' `target`
 * (`origin_event`, `unit`), metadata no deletion clears; its candidate blocks may be listed by this
 * deletion or another. Blocks another deletion lists are counted while they are there, and nothing of
 * them is given. `total` undefined: a block the count rests on is cleared, and a count without it
 * would be wrong.
 *
 * One case is not looked at: a write that comes into effect and that an undo had taken back whole is
 * `closed_by_revert` in fates.ts, not put in effect, and would be counted here. No deletion known to
 * bring it about is accepted: the plan refuses it (`item_numbered_anew`, ./deletion-plan.ts). What
 * lifts that refusal has to leave such a write out here.
 */
async function putInEffect(
  tx: ReadTx,
  seq: Seq,
  touched: ReadonlySet<string>,
): Promise<{ readonly total: number | undefined; readonly closedAlready: boolean }> {
  const unknown = { total: undefined, closedAlready: false };
  const restated = await tx.query<{ body: string | null }>(
    "SELECT body FROM log_content WHERE seq = $1 AND path LIKE 'restated/%'",
    [seq],
  );
  if (restated.rows.some((x) => x.body === null)) return unknown;
  /** An item of a field by `field` and `k`, one of existence by `existence`, its index. */
  type Restated = {
    event: number;
    field?: string;
    k?: number;
    existence?: number;
    status?: string;
  };
  const indexOf = (b: Restated) => (b.field !== undefined ? b.k : b.existence) as number;
  const now = restated.rows.map((x) => JSON.parse(x.body as string) as Restated);
  const events = [...new Set(now.map((b) => b.event))];
  if (events.length === 0) return { total: 0, closedAlready: false };

  type Target = { item: string; type?: string; unit?: string[]; origin_event: number };
  const given = await tx.query<{ body: string }>(
    `SELECT t.body FROM log_events e
     JOIN log_content t ON t.seq = e.seq AND t.path = 'target' AND t.body IS NOT NULL
     WHERE e.type IN ('item.created', 'item.merged') AND e.op < $1 AND e.target_event = ANY($2)`,
    [seq, events] as never,
  );
  const members = given.rows.map((x) => JSON.parse(x.body) as Target);
  if (members.length === 0) return { total: 0, closedAlready: false };
  const creation = await tx.query<{ body: string }>(
    `SELECT t.body FROM log_events e
     JOIN log_content t ON t.seq = e.seq AND t.path = 'target' AND t.body IS NOT NULL
     WHERE e.type = 'item.created' AND (t.body::jsonb ->> 'item') = ANY($1)`,
    [[...new Set(members.map((m) => m.item))]] as never,
  );
  const itemOf = new Map(
    creation.rows.map((x) => {
      const t = JSON.parse(x.body) as Target;
      return [t.item, t] as const;
    }),
  );
  const origins = [...new Set(members.map((m) => m.origin_event))];

  /** By (event, target), the status of each of its items, by index. */
  type Statuses = Map<string, Map<number, string>>;
  const before: Statuses = new Map();
  const set = (to: Statuses, event: number, target: string, k: number, status: string) => {
    const key = `${event}/${target}`;
    to.set(key, (to.get(key) ?? new Map<number, string>()).set(k, status));
  };
  const written = await tx.query<{ seq: unknown; path: string; status: string | null }>(
    `SELECT c.seq, c.path, c.body::jsonb ->> 'status' AS status
     FROM ${rawContentOf("$1", "x.path ~ '^(fields/[^/]+|existence)/[0-9]+$'")} c ORDER BY c.seq`,
    [origins] as never,
  );
  // A write's own content cleared: a deletion since took it, or what it carried.
  if (written.rows.some((x) => x.status === null)) return unknown;
  for (const x of written.rows) {
    const [, target, k] = /^(?:fields\/)?([^/]+)\/(\d+)$/.exec(x.path) as RegExpExecArray;
    set(before, Number(x.seq), target as string, Number(k), x.status as string);
  }
  const earlier = await tx.query<{ body: string }>(
    `SELECT c.body FROM log_content c JOIN log_events e ON e.seq = c.seq
     WHERE e.type IN ('deletion.confirmed', 'deletion.cancelled', 'values.resettled')
       AND c.path LIKE 'restated/%' AND c.seq < $1 AND c.body IS NOT NULL
       AND (c.body::jsonb ->> 'event')::bigint = ANY($2) ORDER BY c.seq`,
    [seq, origins] as never,
  );
  // An earlier restatement on a row this deletion lists, cleared: which item it gave is not known.
  const cleared = await tx.query<{ type: string }>(
    `SELECT DISTINCT e.type FROM log_content c JOIN log_events e ON e.seq = c.seq
     WHERE e.type IN ('deletion.confirmed', 'deletion.cancelled', 'values.resettled')
       AND c.path LIKE 'restated/%' AND c.seq < $1 AND c.body IS NULL AND EXISTS (
       SELECT 1 FROM log_content x JOIN log_content y
         ON y.seq = $1 AND y.path LIKE 'results/%/target' AND y.body IS NOT NULL
        AND COALESCE(y.body::jsonb ->> 'row', y.body::jsonb ->> 'entity')
          = COALESCE(x.body::jsonb ->> 'row', x.body::jsonb ->> 'entity')
       WHERE x.seq = c.seq AND (x.path LIKE 'results/%/target' OR x.path LIKE 'rows/%')
         AND x.body IS NOT NULL)`,
    [seq],
  );
  // Unless no other deletion stood on the rows then: what earlier ones had changed, their
  // cancellations took back, so the writes were as recorded. It is so of a deletion made again after
  // its cancellation, whose own carrying out clears what the first time restated.
  if (cleared.rows.length > 0) {
    if (cleared.rows.some((x) => x.type === "values.resettled") || (await otherStoodOn(tx, seq)))
      return { total: undefined, closedAlready: true };
  } else
    for (const x of earlier.rows) {
      const b = JSON.parse(x.body) as Restated;
      set(before, b.event, b.field ?? "existence", indexOf(b), b.status ?? "");
    }
  const after: Statuses = new Map([...before].map(([key, x]) => [key, new Map(x)]));
  for (const b of now) set(after, b.event, b.field ?? "existence", indexOf(b), b.status ?? "");

  const some = (of: Statuses, event: number, target: string, statuses: readonly string[]) =>
    [...(of.get(`${event}/${target}`)?.values() ?? [])].some((x) => statuses.includes(x));
  const PENDING = ["candidate", "awaiting"];
  const IN_EFFECT = ["applied", "corroborated"];
  /** Whether an item of (event, target) pending before is so no more, where the event gives one in effect. */
  const cameIn = (event: number, target: string) => {
    const then = after.get(`${event}/${target}`);
    return (
      now.some(
        (b) =>
          b.event === event &&
          (b.field ?? "existence") === target &&
          IN_EFFECT.includes(b.status ?? ""),
      ) &&
      [...(before.get(`${event}/${target}`) ?? [])].some(
        ([k, status]) => PENDING.includes(status) && !PENDING.includes(then?.get(k) ?? ""),
      )
    );
  };
  let total = 0;
  /** By item not touched, its members' (event, target)s that come into effect. */
  const others = new Map<string, Set<number>>();
  const seen = new Set<string>();
  for (const m of members) {
    const item = itemOf.get(m.item);
    if (item?.type !== "conflict" && item?.type !== "awaiting_confirmation") continue;
    if (seen.has(`${m.item} ${m.origin_event}`)) continue;
    seen.add(`${m.item} ${m.origin_event}`);
    // An awaiting write awaits on every target it gives; a candidate is one on its item's unit, and
    // in an item on existence on the targets no other item of its write names.
    const named = (x: Target | undefined) => (x?.type === "conflict" ? (x.unit ?? []) : []);
    const elsewhere = new Set(
      members
        .filter((y) => y.origin_event === m.origin_event && y.item !== m.item)
        .flatMap((y) => named(itemOf.get(y.item))),
    );
    const mine = [
      ...new Set(now.filter((b) => b.event === m.origin_event).map((b) => b.field ?? "existence")),
    ].filter(
      (t) =>
        some(after, m.origin_event, t, IN_EFFECT) &&
        (item.type === "awaiting_confirmation"
          ? true
          : named(item).includes("existence")
            ? !elsewhere.has(t) || t === "existence"
            : named(item).includes(t)),
    );
    if (touched.has(m.item)) {
      if (
        mine.some(
          (t) =>
            some(before, m.origin_event, t, PENDING) && !some(after, m.origin_event, t, PENDING),
        )
      )
        total++;
    } else if (mine.some((t) => cameIn(m.origin_event, t)))
      others.set(m.item, (others.get(m.item) ?? new Set<number>()).add(m.origin_event));
  }
  if (others.size === 0) return { total, closedAlready: false };
  const closed = await tx.query<{ item: string }>(
    `SELECT DISTINCT (t.body::jsonb ->> 'item') AS item FROM log_events e
     JOIN log_content t ON t.seq = e.seq AND t.path = 'target' AND t.body IS NOT NULL
     WHERE e.type = 'item.superseded' AND e.seq < $1
       AND (t.body::jsonb ->> 'item') = ANY($2)
       AND coalesce(t.body::jsonb ->> 'reason', '') NOT IN ('deleted', 'deletion_cancelled')`,
    [seq, [...others.keys()]] as never,
  );
  for (const { item } of closed.rows) total += others.get(item)?.size ?? 0;
  return { total, closedAlready: closed.rows.length > 0 };
}

/** How a deletion's lists name an awaiting item's impact: as the pending details do. */
function namingFor(
  table: CompiledBaseTable | undefined,
  isState: boolean,
  writers: Writers,
): Naming<unknown> {
  const byDate = table?.time.type === "state" && table.time.granularity === "date";
  return {
    field: (f) => table?.fields.find((x) => x.id === f)?.name ?? f,
    interval: (v) => intervalOut(v, byDate) as unknown as Record<string, unknown>,
    actor: (p) => writers.who.get(p) ?? { kind: "user", id: p, name: p },
    value: valueOut,
    isState,
  };
}

/**
 * The version of each row or entity `rows` lists, as of operation `upTo` (01-objects «版本标记
 * `ver`»: store/version-ops.ts): the deletion's own where it changed the row's cells, the row's
 * version as it was where it did not. By row or entity ID; one missing has no cell.
 */
export async function versionsAt(
  tx: ReadTx,
  slot: string,
  rows: readonly { readonly table: string; readonly id: string }[],
  upTo: Seq,
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (rows.length === 0) return out;
  const versions = (await slotVersions(tx, slot)).map((v) => v.compiled);
  const byTable = new Map<string, string[]>();
  for (const r of rows) byTable.set(r.table, [...(byTable.get(r.table) ?? []), r.id]);
  for (const [tableId, ids] of byTable) {
    const t = lastTable(versions, tableId);
    if (t === undefined || t.kind !== "base") continue;
    const r = await tx.query<{ id: string; v: unknown }>(
      `SELECT u.id, ${rowVer("v", t.physical.table, "u.id", "$2")} AS v
       FROM ${eachRowsCells("$1", `"${t.physical.table}__ver"`, t.physical.table, "$2")} GROUP BY u.id`,
      [ids, upTo] as never,
    );
    for (const x of r.rows) if (x.v !== null) out.set(x.id, Number(x.v));
  }
  return out;
}

/**
 * Of `rows`, those that exist as of operation `seq`, by the version table's cells open then (its
 * `rec_from` at or before, its `rec_to` after or none): an entity where some field cell is not a
 * no-value one (05-time «Intervals without a value»: it has a value at some time); an event or timeless row likewise,
 * and not revoked (no open `existence` cell marked revoked). As of one operation, whatever comes
 * after it: the first receipt and a replayed one read the same.
 */
export async function existingAt(
  tx: ReadTx,
  slot: string,
  rows: readonly { readonly table: string; readonly id: string; readonly isState: boolean }[],
  seq: Seq,
): Promise<Set<string>> {
  const out = new Set<string>();
  const versions = (await slotVersions(tx, slot)).map((v) => v.compiled);
  const byTable = new Map<string, { ids: string[]; isState: boolean }>();
  for (const r of rows) {
    const x = byTable.get(r.table) ?? { ids: [], isState: r.isState };
    x.ids.push(r.id);
    byTable.set(r.table, x);
  }
  const open = "v.rec_from <= $2 AND (v.rec_to IS NULL OR v.rec_to > $2)";
  for (const [tableId, x] of byTable) {
    const t = lastTable(versions, tableId);
    if (t === undefined || t.kind !== "base") continue;
    const ver = `"${t.physical.table}__ver"`;
    const r = await tx.query<{ row_id: string }>(
      `SELECT DISTINCT v.row_id FROM ${ver} v
       WHERE v.row_id = ANY($1) AND ${open} AND v.field_id <> 'existence' AND v.no_value IS NOT TRUE
       ${
         x.isState
           ? ""
           : `AND NOT EXISTS (SELECT 1 FROM ${ver} v2 WHERE v2.row_id = v.row_id
               AND v2.field_id = 'existence' AND v2.revoked IS TRUE
               AND v2.rec_from <= $2 AND (v2.rec_to IS NULL OR v2.rec_to > $2))`
       }`,
      [x.ids, seq] as never,
    );
    for (const y of r.rows) out.add(y.row_id);
  }
  return out;
}

/** A row a deletion's or a cancellation's event lists (`results/<k>/target`), with its outcome. */
export interface ListedRow {
  readonly table: string;
  readonly id: string;
  readonly isState: boolean;
  readonly outcome: string;
}

/**
 * The version each row listed by the deletion or cancellation `seq` had after it, for its receipt
 * sent again (04-contract «A deletion's or a cancellation's receipt sent again»), by row ID: its operation, or `"unknown"`. A
 * row not in the map did not exist.
 *
 * - An outcome the operation gave the row a version for (any but `sources_changed`) says it by
 *   itself: the operation (01-objects «The version mark ver»). No later deletion changes that.
 * - Otherwise the version table says it, unless a deletion carried out since, this one included, has
 *   erased the row's cells of then, or moved the version to its own confirmation (`erasedFor`). The
 *   cells are then gone or another's: neither the version nor whether the row was there is known.
 */
export async function versionsAgain(
  tx: ReadTx,
  slot: string,
  rows: readonly ListedRow[],
  seq: Seq,
): Promise<ReadonlyMap<string, number | "unknown">> {
  const out = new Map<string, number | "unknown">();
  const read: ListedRow[] = [];
  for (const r of rows) {
    if (r.outcome === "deleted") continue;
    if (r.outcome === "sources_changed") read.push(r);
    else out.set(r.id, seq);
  }
  if (read.length === 0) return out;
  const versions = (await slotVersions(tx, slot)).map((v) => v.compiled);
  const erased = new Map<string, ErasedThere>();
  for (const table of new Set(read.map((r) => r.table))) {
    const t = lastTable(versions, table);
    if (t === undefined || t.kind !== "base") continue;
    const ids = read.filter((r) => r.table === table).map((r) => r.id);
    for (const [id, x] of await erasedFor(tx, t, ids, seq as unknown as OpNumber))
      erased.set(id, x);
  }
  const existing = await existingAt(tx, slot, read, seq);
  const vers = await versionsAt(tx, slot, read, seq);
  for (const r of read) {
    const x = erased.get(r.id);
    if (x?.at === true) out.set(r.id, "unknown");
    else if (existing.has(r.id)) {
      const v = vers.get(r.id);
      if (v !== undefined) out.set(r.id, x?.moved.has(v) === true ? "unknown" : v);
    }
  }
  return out;
}

/**
 * Confirms the deletion a verified handle binds. `handle`: the handle as the caller sent it, the
 * request's content for its request key (09 §5.1), recorded on the event.
 */
export async function confirmDeletion(
  store: TenantStore,
  anchor: AnchorStore,
  ctx: OpsContext,
  input: {
    readonly binding: DeletionBinding;
    readonly handle: string;
    /** The handle verified but past its expiry: refused after a replay is answered. */
    readonly expired?: boolean;
    /** The caller's explicit idempotency key (04-contract «Idempotency»). */
    readonly idempotencyKey?: string;
    /** Local mode (`local_deferred`, `deferred_to_next_start`). */
    readonly local?: boolean;
    /**
     * `immediate` sent with this handle: a whole slot's deletion's only, refused with a privacy
     * one's (04-contract-types §5.4 `DeleteParams`), once the caller is known to see its slot.
     */
    readonly immediate?: boolean;
    /** Told when the high water mark could not be advanced after the commit (`AfterCommit`). */
    readonly onHighWaterError?: ((error: unknown) => void) | undefined;
  } & RegistryRefusal,
): Promise<DeletionReceipt> {
  const statesInput = {
    id: input.binding.deletion,
    now: ctx.now,
    ...(input.local !== undefined ? { local: input.local } : {}),
    ...(store.residueMode !== undefined ? { residueMode: store.residueMode } : {}),
    notDone: residueStatus(store),
  };
  const content = JSON.stringify({ confirm: input.handle });
  const key: RequestKey = requestKeyOf(ctx.actor, ctx.task, {
    content,
    ...(input.idempotencyKey !== undefined
      ? {
          idempotencyKey: input.idempotencyKey,
          fingerprint: createHash("sha256").update(content, "utf8").digest("hex"),
        }
      : {}),
  });
  const { receipt, registered, effect } = await store.write(
    async (
      tx,
    ): Promise<{
      receipt: DeletionReceipt;
      /** What the call did to the log (log/effect.ts): appended, or a replay of the confirmation. */
      effect: CallEffect;
      registered?: {
        id: string;
        seq: Seq;
        dueAt: string;
        positions: DeletionPlan["positions"];
        sources: readonly Seq[];
        ids: Pick<DeletionEntry, "sourceIds" | "places">;
      };
    }> => {
      await seenOrNotGiven(tx, ctx.visibility, input.binding);
      if (input.immediate === true) {
        throw new WriteError("invalid_argument", "immediate is for a whole slot's deletion", {
          reason: "malformed",
          param: "immediate",
        });
      }
      // An explicit idempotency key used for another request is refused. A hit of this request is
      // this handle's confirmation, answered by its deletion ID below as any resend is.
      await findRequest(tx, key, ctx.now, {
        requestKey: ctx.idempotency_window,
        idempotencyKey: ctx.idempotency_key_window,
      });
      const rc = await restoreCount(tx);
      // 1. This handle confirmed already: its receipt again, rebuilt from the event (the rows'
      // details are not: `omitted`).
      const was = await confirmedAs(tx, input.binding.deletion);
      if (was !== undefined) {
        // Its versions as the first receipt wrote them, whatever was restored or imported since.
        const rc = await restoresAt(tx, was.seq);
        const named = await tableNaming(tx, input.binding.slot, was.seq);
        const rows = was.rows.map((r) => ({
          target: { ...named(r.table), ...(r.isState ? { entity: r.id } : { row: r.id }) },
          result: r.outcome,
          // A state table's values changing is `resegmented`: an entity's `fields_reverted` is only
          // one that exists after the deletion and did not before (09 §5.9 `outcome`).
          ...(r.isState && r.outcome === "fields_reverted" ? { absent_before: true as const } : {}),
        }));
        const vers = await versionsAgain(tx, input.binding.slot, was.rows, was.seq);
        const lists = await replayedItems(tx, input.binding.slot, was.seq, rc);
        // The derived writes it appended, one for each partition: the values they changed are not
        // in the log, so neither the first receipt's count of them nor `derived` is rebuilt.
        const derivedWritten = await derivedWritesOf(tx, was.seq);
        const lostHistory = (await touchedByDeletion(tx, was.seq)).rows.length > 0;
        const premises = await premisesAffectedBy(tx, input.binding.slot, was.seq);
        const preview: DeletionPreview = {
          ...replayedPreview(input.binding, await notDeletedOf(tx, input.binding.sources)),
          totals: { sources: was.sources, rows: rows.length, derived: derivedWritten },
          rows,
          superseded: lists.superseded.slice(0, LIST_LIMIT),
          superseded_total: lists.superseded.length,
          ...(premises !== undefined ? { premise_affected: premises } : {}),
        };
        const { now_effective_total: _none, ...rebuilt } = receiptOf(
          withLocal(preview, input.local),
          { ...was, rc },
          await deletionStatesOf(tx, statesInput),
          vers,
          true,
          [],
          [],
          await cancelLimit(tx, was.id, ctx.now),
        );
        return {
          receipt: {
            ...rebuilt,
            ...(lists.now_effective_total !== undefined
              ? { now_effective_total: lists.now_effective_total }
              : {}),
            now_awaiting: lists.now_awaiting.slice(0, LIST_LIMIT),
            now_awaiting_total: lists.now_awaiting.length,
            derived_total: derivedWritten,
            omitted: [
              "rows",
              ...(lists.now_effective_known && !lostHistory ? [] : (["lists"] as const)),
              ...(derivedWritten > 0 ? (["derived_values"] as const) : []),
              ...(lists.taken || [...vers.values()].includes("unknown")
                ? (["deleted_content"] as const)
                : []),
            ],
          } as DeletionReceipt,
          effect: { effect: "replayed", seq: was.seq, restores: rc },
        };
      }
      // 2. Expired, or restored since the preview.
      if (input.expired === true) {
        throw new WriteError("handle_expired", "the confirmation has expired; preview again", {
          reason: "expired",
          param: "confirm",
        });
      }
      if (input.binding.restoreCount !== rc) {
        throw new WriteError("handle_expired", "the tenant was restored since the preview", {
          reason: "restored",
          param: "confirm",
        });
      }
      // 3. Worked out again on the state now. What the preview worked out it works out again on
      // the same state: refused now (a source pending deletion since, a row another deletion
      // touched since, ...), the state changed, as when the summary differs.
      const outdated = (detail: Record<string, unknown>) =>
        new WriteError("preview_outdated", "what the preview lists has changed", detail as never);
      let plan: DeletionPlan;
      try {
        plan = await planWithDerived(
          tx,
          await planDeletion(tx, {
            sourceIds: input.binding.sources,
            visibility: ctx.visibility,
          }),
        );
      } catch (e) {
        if (!(e instanceof WriteError)) throw e;
        throw outdated({
          preview_refused: { code: e.code, ...(e.detail as Record<string, unknown>) },
        });
      }
      if (plan.hash !== input.binding.hash || plan.slot !== input.binding.slot) {
        const fresh = await outcomeOf(tx, plan, input.local, ctx.now);
        throw outdated({
          preview: fresh.preview as unknown as JsonValue,
          binding: fresh.binding as unknown as JsonValue,
        });
      }
      const id = input.binding.deletion;
      const ids = {
        ...(await sourceIdsOf(tx, plan.sources)),
        ...(await placesWith(tx, plan.positions, plan.self)),
      };
      const dueAt = new Date(Date.parse(ctx.now) + GRACE_MS).toISOString();
      // The registry entry first (02 §8), the registry reconciled before it, with the seq the event
      // will get: under this lock it is the tail's next.
      await registerIntent(
        tx,
        anchor,
        ctx.tenant as TenantId,
        {
          deletion: id as never,
          kind: "privacy",
          state: "intent",
          dueAt: dueAt as never,
          confirmedSeq: plan.self,
          sources: [...plan.sources],
          ...ids,
          positions: plan.positions.map((p) => ({ seq: p.seq, path: p.path })) as never,
        },
        input,
      );
      const { seq, items, derived } = await appendDeletion(tx, plan, {
        id,
        dueAt,
        actor: ctx.actor,
        now: ctx.now,
        head: { ...key.block, ...(ctx.task !== null ? { task: ctx.task } : {}) },
        newId: () => `pi_${randomCrockford(16)}`,
      });
      const vers = await versionsAt(
        tx,
        plan.slot,
        plan.rows
          .filter((r) => r.result.result.existsAfter)
          .map((r) => ({ table: r.table.id, id: r.id })),
        seq,
      );
      return {
        receipt: receiptOf(
          withLocal(
            previewOf(
              plan,
              await writersOf(tx, [...impactOps(items), ...removesOthersOps(plan)]),
              await notDeletedOf(tx, input.binding.sources),
              items,
            ),
            input.local,
          ),
          { id, seq, dueAt, rc },
          await deletionStatesOf(tx, statesInput),
          vers,
          false,
          items.flatMap((out) => out.opened.map((o) => o.id)),
          derivedChangesOf(
            derived,
            plan.schema,
            (await readSlots(tx)).find((x) => x.slot === plan.slot)?.name ?? plan.slot,
          ),
          await cancelLimit(tx, id, ctx.now),
        ),
        registered: { id, seq, dueAt, positions: plan.positions, sources: plan.sources, ids },
        effect: { effect: "appended", seq, restores: rc },
      };
    },
  );
  if (registered !== undefined) {
    const r = registered;
    // Committed: the registry entry is pending. A failure here is left to reconciliation.
    try {
      await anchor.putDeletion(ctx.tenant as TenantId, {
        deletion: r.id as never,
        kind: "privacy",
        state: "pending",
        dueAt: r.dueAt as never,
        confirmedSeq: r.seq,
        sources: [...r.sources],
        ...r.ids,
        positions: r.positions.map((p) => ({ seq: p.seq, path: p.path })) as never,
      });
    } catch {
      // The next reconciliation moves intent to pending (the log has the event).
    }
    await advanceToEnd(store, anchor, ctx.tenant as TenantId, input);
  }
  return noteEffect(receipt, effect);
}

/**
 * Appends the deletion `plan` works out, as `deletion.confirmed` (09 §5.9), and applies it; its
 * seq. `head`: the request-id blocks (§5.1). The caller holds the write lock and has checked the
 * plan is still the state's: the event gets the plan's `self`, or this refuses as inconsistent.
 */
export async function appendDeletion(
  tx: Tx,
  plan: DeletionPlan,
  d: {
    readonly id: string;
    readonly dueAt: string;
    readonly actor: OpsContext["actor"];
    readonly now: OpsContext["now"];
    readonly head?: Readonly<Record<string, JsonValue>>;
    /**
     * Why it is confirmed (09 §5.9 `target.origin`): `request` (the default), or the restore flow's
     * `restored_unconfirmed` / `restored_pending` / `restored_executed`, appended as `system` with
     * `trigger: "restore"`.
     */
    readonly origin?: "request" | "restored_unconfirmed" | "restored_pending" | "restored_executed";
    /** The new items' IDs (`pi_…`). */
    readonly newId: () => string;
    /** New derived partitions' IDs (`p_…`); random when not given. */
    readonly newPartitionId?: () => PartitionId;
  },
): Promise<{
  readonly seq: Seq;
  readonly items: readonly ItemEventsOut[];
  /** The derived writes appended after it (./deletion-derived.ts). */
  readonly derived: readonly DerivedWrite[];
  /** The derived tables not computed in full (./deletion-derived.ts `DerivedAround`). */
  readonly behind: readonly string[];
}> {
  const listed = plan.rows.filter((r) => r.result.result.listed);
  const items = plan.itemEvents(d.newId);
  const blocks = {
    ctx: {
      now: d.now,
      today: d.now.slice(0, 10),
      ruleset_version: 1,
      policy_version: plan.policyVersion,
    },
    ...(d.head ?? {}),
    ...encodeDeletion({
      id: d.id,
      sources: plan.sources,
      dueAt: d.dueAt,
      origin: d.origin ?? "request",
      positions: plan.positions,
      summaryHash: recordedHash(plan.affected),
      results: listed.map((r) => ({
        table: r.table.id,
        id: r.id,
        outcome: r.result.outcome as string,
        stretches: r.result.result.stretches,
        ...(r.result.result.gaps !== undefined ? { gaps: r.result.result.gaps } : {}),
      })),
      restated: plan.restated,
      recreated: listed.flatMap((r) => r.result.result.recreated),
      superseded: items.flatMap((x) => x.superseded).sort(),
    }),
  };
  const { v } = await deletionVersion(tx, "deletion.confirmed", plan.slot, [blocks]);
  let seq: Seq | undefined;
  // The derived writes after the deletion and its items (09 §4.4), for every partition an
  // affected row falls in before or after (./deletion-derived.ts).
  const { derived, behind } = await refreshDerivedAround(
    tx,
    {
      schema: plan.schema,
      rows: plan.rows.map((r) => ({ table: r.table.id as TableId, row: r.id })),
      actor: d.actor,
      newPartitionId: d.newPartitionId ?? (() => `p_${randomCrockford(16)}` as PartitionId),
      failWhole: plan.asked,
    },
    async () => {
      const op = await appendOperation(tx, {
        actor: d.actor,
        now: d.now,
        events: [
          {
            type: "deletion.confirmed",
            v,
            slot: plan.slot,
            ...(d.actor === "system" ? { trigger: "restore" } : {}),
            blocks,
          } as NewEvent,
          ...items.flatMap((x) => x.events),
        ],
      });
      seq = op.events[0]?.seq as Seq;
      if (seq !== plan.self) {
        throw new WriteError(
          "internal",
          "the deletion event did not get the seq worked out for it",
          { reason: "inconsistent" },
        );
      }
      await applyEvents(tx, eventsOf(op));
      // The marks on what it touches, compared (02-integrity «Querying the reads a correction
      // affects»): one whose value holds again is set aside for it. A confirmation adds no mark.
      await compareMarks(tx, op.op, baseTargetsOf(plan.schema, plan.rows));
      // After the deletion and its items, before the derived writes (09 §4.4): at most one.
      const premises = await premisesOfConfirmation(
        tx,
        seq,
        plan.slot,
        (id) =>
          plan.schema.tables.find((t) => t.id === id && t.kind === "base") as
            | CompiledBaseTable
            | undefined,
      );
      if (premises === undefined) return op;
      const more = await continueOperation(tx, op, [premises]);
      await applyEvents(tx, eventsOf(more));
      return more;
    },
  );
  return { seq: seq as Seq, items, derived, behind };
}

/** The deletion ID of a trial, rolled back: never in the log. */
const TRIAL_ID = `pi_${"0".repeat(16)}`;

/** A plan that needs its derived writes or premises worked out in a write transaction (`planWithDerived`). */
class NeedsTrial extends Error {
  override readonly name = "NeedsTrial";
}

/**
 * Whether a derived table reads an affected row's table: one of the current version (it is
 * refreshed), or one whose derived writes read it, as the log has them (`derived_reads`): a derived
 * table dropped since, or one whose rule no longer reads that table, still has blocks the deletion
 * lists.
 */
async function touchesDerived(tx: ReadTx, plan: DeletionPlan): Promise<boolean> {
  const tables = [...new Set(plan.rows.map((r) => r.table.id as string))];
  if (derivedReads(plan.schema, tables)) return true;
  if (tables.length === 0) return false;
  const r = await tx.query("SELECT 1 FROM derived_reads WHERE base_table_id = ANY($1) LIMIT 1", [
    tables,
  ] as never);
  return r.rows.length > 0;
}

/**
 * Whether a declaration of a premise names an affected row, or the deletion lists the business time
 * of one: its state is judged again (02-integrity «The premises of a write»).
 */
async function touchesPremises(tx: ReadTx, plan: DeletionPlan): Promise<boolean> {
  const times = plan.positions.flatMap((p) => {
    const m = /^ops\/(\d+)\/premise_valid\/(\d+)$/.exec(p.path);
    return m === null ? [] : [`${p.seq}/${m[1]}/${m[2]}`];
  });
  if (times.length > 0) return true;
  if (plan.rows.length === 0) return false;
  const r = await tx.query("SELECT 1 FROM premise_decls WHERE target_row = ANY($1) LIMIT 1", [
    plan.rows.map((x) => x.id),
  ] as never);
  return r.rows.length > 0;
}

/** The rows declarations `keys` (`<op>/<op index>/<index>`) are of, each with its latest version. */
async function dependentsOf(
  tx: ReadTx,
  plan: DeletionPlan,
  keys: readonly string[],
): Promise<{ id: string; last: number }[]> {
  const r = await tx.query<{ id: string; table: string }>(
    `SELECT DISTINCT dep_row AS id, dep_table AS table FROM premise_decls
     WHERE op::text || '/' || op_index::text || '/' || decl_index::text = ANY($1) ORDER BY 1`,
    [keys] as never,
  );
  const out: { id: string; last: number }[] = [];
  for (const x of r.rows) {
    const t = plan.schema.tables.find((y) => y.id === x.table);
    const versions =
      t?.kind === "base" ? await rowVersions(tx, `${t.physical.table}__ver`, x.id) : [];
    out.push({ id: x.id, last: Math.max(0, ...versions) });
  }
  return out;
}

/** The declarations whose state operation `seq` changed, its `premise.changed` (09 §5.10). */
async function declarationsChangedBy(tx: ReadTx, seq: Seq): Promise<string[]> {
  const r = await tx.query<{ body: string }>(
    `SELECT c.body FROM log_events e JOIN ${READABLE_CONTENT} c ON c.seq = e.seq
     WHERE e.op = $1 AND e.type = 'premise.changed' AND c.path LIKE 'targets/%'
       AND c.body IS NOT NULL`,
    [seq],
  );
  type Ref = { op: number; i: number; j: number };
  return r.rows
    .flatMap((x) => {
      const t = JSON.parse(x.body) as { changed?: Ref[]; matched?: Ref[] };
      return [...(t.changed ?? []), ...(t.matched ?? [])];
    })
    .map((d) => `${d.op}/${d.i}/${d.j}`)
    .sort();
}

/**
 * `plan` with what only carrying it out tells: the premises it changes, and its derived side (03-deletion «How the result lands in the log»; 09 §5.7): when a derived table reads
 * an affected row's table, or a premise rests on an affected row, the deletion is appended and applied under a savepoint, its derived
 * writes worked out by the confirmation's own code (`appendDeletion`), and all of it rolled back:
 * the log's tail, its rows and every table as they were. The positions then gain the derived
 * blocks it lists (./deletion-derived.ts `derivedPositions`), and the impact summary what the
 * derived writes are, so that a confirmation whose derived writes would differ from the preview's is
 * `preview_outdated`. Any other plan is returned as it is.
 */
export async function planWithDerived(tx: Tx, plan: DeletionPlan): Promise<DeletionPlan> {
  const derives = await touchesDerived(tx, plan);
  if (!derives && !(await touchesPremises(tx, plan))) return plan;
  const tail = await readTail(tx);
  // Who appends the trial: the tenant's user as it is now (an import disables those
  // before it); when: the log's last time. Neither stays.
  const user = (
    await tx.query<{ id: string }>(
      "SELECT id FROM principals WHERE kind = 'user' AND state = 'active' ORDER BY registered_seq LIMIT 1",
    )
  ).rows[0]?.id;
  if (tail === undefined || user === undefined) {
    throw new WriteError("internal", "a deletion's trial with no log or no user", {
      reason: "inconsistent",
    });
  }
  let n = 0;
  await tx.query("SAVEPOINT deletion_trial");
  let derived: readonly DerivedWrite[];
  let premises: PremiseAffected | undefined;
  let declarations: readonly string[];
  try {
    let seq: Seq;
    ({ derived, seq } = await appendDeletion(tx, plan, {
      id: TRIAL_ID,
      dueAt: tail.at,
      actor: user as OpsContext["actor"],
      now: tail.at as OpsContext["now"],
      newId: () => `pi_${String(++n).padStart(16, "0")}`,
    }));
    premises = await premisesAffectedBy(tx, plan.slot, seq);
    declarations = await declarationsChangedBy(tx, seq);
  } finally {
    await tx.query("ROLLBACK TO SAVEPOINT deletion_trial");
    await tx.query("RELEASE SAVEPOINT deletion_trial");
  }
  const told = {
    ...(premises !== undefined ? { premiseAffected: premises } : {}),
  };
  const judged =
    declarations.length > 0
      ? { premises: declarations, dependents: await dependentsOf(tx, plan, declarations) }
      : {};
  if (!derives) {
    const affected = { ...plan.affected, ...judged };
    return { ...plan, ...told, affected, hash: affectedHash(affected) };
  }
  const extra = await derivedPositions(tx, {
    bases: plan.bases,
    deleted: plan.deleted,
    refreshed: derived.map((w) => ({ partition: w.target.partition, emptied: w.target.emptied })),
    current: plan.schema.tables.flatMap((t) => (t.kind === "derived" ? [t] : [])),
  });
  const seen = new Set(plan.positions.map((p) => `${p.seq} ${p.path}`));
  const positions = [
    ...plan.positions,
    ...extra.positions.filter((p) => !seen.has(`${p.seq} ${p.path}`)),
  ].sort((a, b) => a.seq - b.seq || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const affected = {
    ...plan.affected,
    ...judged,
    // By table and group key: the writes come in the order of the partitions' IDs, and a group with
    // no partition yet draws a new one in each trial.
    derived: derived
      .map((w) => ({
        table: w.target.table,
        key: canonicalize(w.groupKey as unknown as JsonValue),
        emptied: w.target.emptied,
        checksum: w.checksum?.checksum ?? null,
      }))
      .sort((a, b) =>
        a.table !== b.table
          ? a.table < b.table
            ? -1
            : 1
          : a.key < b.key
            ? -1
            : a.key > b.key
              ? 1
              : 0,
      ),
  };
  return {
    ...plan,
    ...told,
    positions,
    derived,
    keysCleared: extra.cleared,
    affected,
    hash: affectedHash(affected),
  };
}

/**
 * A plan worked out in a read transaction, or, when it needs its derived side, in a write
 * transaction with it (`planWithDerived`): the store's lock is then taken as a write's, queued
 * behind the writes before it. The plan's work is `body`'s, given the plan step to call.
 */
async function withPlan<T>(
  store: TenantStore,
  body: (tx: ReadTx, plan: (p: DeletionPlan) => Promise<DeletionPlan>) => Promise<T>,
): Promise<T> {
  try {
    return await store.read((tx) =>
      body(tx, async (p) => {
        if ((await touchesDerived(tx, p)) || (await touchesPremises(tx, p))) throw new NeedsTrial();
        return p;
      }),
    );
  } catch (e) {
    if (!(e instanceof NeedsTrial)) throw e;
  }
  return store.write((tx) => body(tx, (p) => planWithDerived(tx, p)));
}

/**
 * What a replayed request's receipt lists besides the deletion: the sources are pending deletion
 * now, so the plan is not worked out again; the receipt names the deletion and its event.
 */
function replayedPreview(b: DeletionBinding, notDeleted: readonly NotDeleted[]): DeletionPreview {
  return {
    slot: b.slot,
    kind: "privacy",
    totals: { sources: b.sources.length, rows: 0, derived: 0 },
    rows: [],
    total: 0,
    now_effective: [],
    now_effective_total: 0,
    now_awaiting: [],
    now_awaiting_total: 0,
    superseded: [],
    superseded_total: 0,
    not_deleted: notDeleted,
  };
}
