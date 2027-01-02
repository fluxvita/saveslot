// An op's premises at the write (docs/zh-CN/spec/03-data-model/02-integrity-and-records.md «写入的
// 前提»; 04-contract §5; 09-event-format §5.7 the premise blocks): 04-write-and-read «The order of judgement» step 5, the checks on
// the current state, and what the head records of each declaration.
//
// - The target: its table's row or entity (by ID or by key), there and visible (`not_found`), not
//   the op's own (`premise_self`), not one of another premise of the op once resolved
//   (`premise_duplicate_target`: one item has one declaration in force for one target), pointed at
//   by at most the limit of declarations in force once this one is recorded (`too_large`,
//   `premise_fan_in`): those it supersedes, and those this request's earlier ops superseded or
//   cleared, not counted.
// - The version seen: given (a version of the target, `not_this_target` otherwise), or the same
//   fallback as an op's (`premise_ver_fallback`; `read_first` without one).
// - The state when written: by the criterion, `premiseDelta(seen, now, scope)` empty or not, "now"
//   being the target before this request (a change by an op of this request is the detection's).
//   Changed: `since` is the first operation of the last stretch of versions all differing from the
//   one seen, so that a late declaration reads as one made at the version seen and judged op by op
//   since; its reason is that operation's (02-integrity «What counts as a changed premise»). A target revoked: changed,
//   reason `revoke`.
// - The range: `whole` on a row; `given`; `row_time`, the depending row's own business time (the
//   op's interval, or its time field), aligned to the target's granularity; else `from_now`.
// - The cover beyond the op's own items (`premise_covers`): the row's items in effect at the version
//   the op saw and still in effect after it, only when every field of the op took effect; a
//   clearing covers them whatever became of its fields.

import type {
  BizPoint,
  CompiledBaseTable,
  DateStr,
  EntityId,
  FieldId,
  Instant,
  OpNumber,
  RowId,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import { type PremiseScope, premiseDelta, stateAt, type TargetState } from "../delta/index.ts";
import type { ItemRef, Judgement, Limit, RowState } from "../judge/index.ts";
import { refOf, valueToken } from "../judge/state.ts";
import { decodeColumns, type NormalizedField, type NormalizedPremise } from "../request/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { type RestorePoint, restoreAt, seenOfVer } from "../store/restore-point.ts";
import { dateInZone, type Interval, type IntervalSet, nextDay, startOfDay } from "../time/index.ts";
import {
  changesIn,
  readableAfter,
  rowChangedAfter,
  stretchesOf,
  stretchOf,
  touchedIn,
} from "./erased-versions.ts";
import { locateByKey, type WrittenHere } from "./keys.ts";
import { namedRow } from "./named-row.ts";
import { deletionChanges, rowVersions, rowVersionsEver } from "./reads.ts";
import { seenThroughSwitches } from "./seen-state.ts";

/** How many declarations in force may point at one target (02-integrity «Limits»). */
let fanInLimit = 1000;
/** Tests only: a small limit, to reach it. */
export function premiseFanInLimitForTests(n: number): void {
  fanInLimit = n;
}

export type PremiseRange = "whole" | "from_now" | "row_time" | "given";

/** A premise as the head records it (09 §5.7 `ops/<i>/premises/<j>`, `premise_valid/<j>`). */
export interface ResolvedPremise {
  readonly table: TableId;
  readonly target: { readonly row: RowId } | { readonly entity: EntityId };
  readonly fields?: readonly FieldId[];
  readonly ver: {
    readonly op: OpNumber;
    readonly restore_count: number;
    /** `same_request`: a row this request creates, seen at the request's end. */
    readonly basis: "explicit" | "fallback" | "same_request";
  };
  readonly range: PremiseRange;
  readonly valid?:
    | { readonly at: BizPoint; readonly deps?: readonly ItemRef[] }
    | {
        readonly during: { readonly from: BizPoint; readonly to?: BizPoint };
        readonly deps?: readonly ItemRef[];
      };
  readonly state: "current" | "changed";
  readonly reason?: string;
  readonly since?: OpNumber;
}

/** A refusal at step 5, as the pipeline throws it. */
export interface PremiseRefusal {
  readonly code:
    | "not_found"
    | "invalid_argument"
    | "too_large"
    | "not_this_target"
    | "not_in_this_version";
  readonly reason?: string;
  readonly param: string;
  readonly detail?: Readonly<Record<string, unknown>>;
}

/** The fallback a premise without `ver` takes: the pipeline's (04-contract §2 «Fallback»). */
export type VerFallback = (
  target: string,
  verTable: string,
  premise: number,
) => Promise<
  | { readonly found: number; readonly restoreCount?: number; readonly origin: unknown }
  | { readonly refused: unknown }
>;

export interface PremiseContext {
  readonly op: OpNumber;
  /** The slot's name, as a refusal names a table. */
  readonly slotName: string;
  /**
   * The declarations in force on a target once this op's premise on it is recorded, besides it
   * (`fanInAfter`, with what this request recorded before it): counted toward the limit.
   */
  readonly fanIn: (target: string) => Promise<number>;
  /** The mark a declaration is written with, given the one the recorded versions give. */
  readonly markWhenDeclared: (o: {
    readonly t: CompiledBaseTable;
    readonly id: string;
    readonly ver: { readonly op: number; readonly restore_count: number };
    readonly seen: number;
    readonly scope: PremiseScope;
    readonly mark: { readonly reason: string; readonly since: OpNumber };
  }) => Promise<{ readonly reason: string; readonly since: OpNumber } | undefined>;
  /** What the earlier ops of this request left of the entities they wrote: a key several hold. */
  readonly writtenHere: WrittenHere;
  /** The entity an earlier op of this request created with the key, if any. */
  readonly createdHere: (
    table: TableId,
    key: Readonly<Record<FieldId, unknown>>,
  ) => EntityId | undefined;
  /**
   * The row an earlier op of this request bound a temporary name to (`as`), its table, and whether
   * the op created it; no row when that op was skipped; undefined when no earlier op declared it.
   */
  readonly named: (
    name: string,
  ) => { readonly id?: string; readonly table: TableId; readonly created: boolean } | undefined;
  readonly index: number;
  readonly tableOf: (id: TableId) => CompiledBaseTable | undefined;
  /** The op's own target. */
  readonly self: string;
  readonly restore: number;
  /** The restore count and point now, and the log's restores (04-contract §15, `seenOfVer`). */
  readonly current: Pick<RestorePoint, "restoreCount" | "point">;
  readonly restores: readonly RestorePoint[];
  readonly zone: string;
  /** The entry time and day (`ctx.now`, `ctx.today`). */
  readonly now: Instant;
  readonly today: DateStr;
  readonly fallback: VerFallback;
}

const valuesOf = (key: Readonly<Record<FieldId, NormalizedField>>) =>
  Object.fromEntries(Object.entries(key).map(([f, x]) => [f, x.value])) as never;

const verTableOf = (t: CompiledBaseTable) => `${t.physical.table}__ver`;

/** The target's ID, or a refusal: its table's row or entity, by ID or by key. */
async function targetOf(
  tx: ReadTx,
  p: NormalizedPremise,
  t: CompiledBaseTable,
  at: string,
  here?: WrittenHere,
): Promise<string | PremiseRefusal> {
  let id: string | undefined;
  if (p.target.kind === "entity_key") {
    const located = await locateByKey(tx, t, valuesOf(p.target.key), undefined, here);
    if (located.shared !== undefined)
      return {
        code: "invalid_argument",
        reason: "entity_key_shared",
        param: at === "" ? at : `${at}/entity_key`,
        detail: { entities: located.shared },
      };
    id = located.entity;
  } else if (p.target.kind === "name") id = undefined;
  else id = p.target.kind === "row" ? p.target.row : p.target.entity;
  // Not there, or a row of another table: the same answer (04-contract «Nonexistent and invisible report the same error»).
  if (id === undefined || (await namedRow(tx, id, [t]))?.table !== t.id)
    return { code: "not_found", reason: t.time.type === "state" ? "entity" : "row", param: at };
  return id;
}

type OpPremises = readonly {
  readonly index: number;
  readonly premises?: readonly NormalizedPremise[];
}[];

/** Whether a premise of the request takes its version by the fallback. */
export const premisesByFallback = (ops: OpPremises): boolean =>
  ops.some((o) => o.premises?.some((p) => p.ver === undefined && p.target.kind !== "name"));

/** The versions the request gives its premises, for its request key. In request order. */
export const givenPremiseVers = (ops: OpPremises): string[] =>
  ops.flatMap((o) =>
    (o.premises ?? []).flatMap((p, j) =>
      p.ver !== undefined ? [`${o.index}/${j}:v${p.ver.op}.${p.ver.restoreCount}`] : [],
    ),
  );

/**
 * Whether the premises operation `hit` (the same content under the same request key) took by the
 * fallback stand as it saw or left them, so that this request is that one sent again (04-contract
 * §14 «Exception one»). A premise stands when its target is the one recorded, and the version the
 * fallback gives now is the one recorded, or is `hit` itself. `hit` itself, once read,
 * does not when another write had changed the premise before `hit` unseen: the caller has read that
 * change since. When the premise locates another target now, or none, it stands while neither has
 * changed since `hit`: what changed the target was `hit`. So it is
 * with a key two entities hold, when `hit` took the value of the one, or gave the other one again.
 * Located none because several hold the key, each of them counts as a target of now.
 */
export async function premisesStand(
  tx: ReadTx,
  hit: OpNumber,
  ops: OpPremises,
  tableOf: (id: TableId) => CompiledBaseTable | undefined,
  fallback: (
    target: string,
    verTable: string,
  ) => Promise<
    { readonly found: number; readonly restoreCount: number; readonly read: boolean } | undefined
  >,
  current: Pick<RestorePoint, "restoreCount" | "point">,
): Promise<boolean> {
  const blocks = await tx.query<{ path: string; body: string }>(
    `SELECT path, body FROM log_content
     WHERE seq = $1 AND path LIKE 'ops/%/premises/%' AND body IS NOT NULL`,
    [hit],
  );
  const recorded = new Map(
    blocks.rows.map((x) => [
      x.path,
      JSON.parse(x.body) as {
        row?: string;
        entity?: string;
        ver: { op: number; restore_count: number };
        since?: number;
      },
    ]),
  );
  for (const o of ops) {
    for (const [j, p] of (o.premises ?? []).entries()) {
      if (p.ver !== undefined || p.target.kind === "name") continue;
      const t = tableOf(p.table);
      if (t === undefined) return false;
      const was = recorded.get(`ops/${o.index}/premises/${j}`);
      const then = was?.row ?? was?.entity;
      const found = await targetOf(tx, p, t, "");
      const now = typeof found === "string" ? found : undefined;
      if (now !== undefined && now === then) {
        const f = await fallback(now, verTableOf(t));
        if (f === undefined || was === undefined) return false;
        // The same version: given alike, or under two counts and each still its own operation
        // (04-contract §15). Versions older than that all read at the restore point, different ones
        // too: not told apart, so not taken for the same.
        const seen = seenOfVer({ op: f.found, restoreCount: f.restoreCount }, current);
        const saw = seenOfVer({ op: was.ver.op, restoreCount: was.ver.restore_count }, current);
        if (f.found === was.ver.op)
          if (f.restoreCount === was.ver.restore_count || (seen?.own && saw?.own)) continue;
        // The caller's own write is of this timeline whatever its count.
        const isHit = f.found === hit && (!f.read || seen?.own === true);
        const unseen = was.since !== undefined && was.since !== hit;
        if (!isHit || (f.read && unseen)) return false;
        continue;
      }
      // Several hold the key now: each counts, a change to any of them may be what made it so.
      const held =
        typeof found === "string"
          ? []
          : ((found.detail?.["entities"] as string[] | undefined) ?? []);
      for (const id of new Set([then, now, ...held])) {
        if (id === undefined) continue;
        const versions = await rowVersions(tx, verTableOf(t), id);
        const stretches = await stretchesOf(tx, t.id, id);
        if (await rowChangedAfter(tx, t.id, id, versions, stretches, hit)) return false;
      }
    }
  }
  return true;
}

/** An item as an edge keys it: event, field ID or `existence`, k. */
export const itemKey = (x: ItemRef): string => `${x.event}/${x.target}/${x.k}`;

/** What this request's earlier ops recorded, as apply will keep it (`premise_edges`), in op order. */
export interface RecordedHere {
  /** Each declaration's edges: the item, the target, the op index and declaration. */
  readonly edges: { readonly item: string; readonly target: string; i: number; j: number }[];
  /** Each clearing's entries: the item and the op index. */
  readonly clears: { readonly item: string; readonly i: number }[];
}

/**
 * The declarations in force on `target` once declaration `mine` of op `mine.i` (request operation
 * `op`) is recorded, besides it: the edges as apply keeps them (apply/premises.ts: for an item and
 * a target, the latest declaration covering it; a declaration before a clearing entry on the item
 * void there), the stored ones, then this request's earlier ops', then `mine` on the items it
 * covers. A declaration counts while some item still has it. What it supersedes, and what an
 * earlier op of the request superseded or cleared, does not count; a declaration whose depending
 * row is revoked, or whose write has not taken effect, still does (02-integrity «Limits»).
 */
export async function fanInAfter(
  tx: ReadTx,
  op: OpNumber,
  target: string,
  here: RecordedHere,
  mine: { readonly i: number; readonly items: readonly string[] },
): Promise<number> {
  const r = await tx.query<{
    item_event: unknown;
    field_id: string;
    k: unknown;
    decl_op: unknown;
    decl_op_index: unknown;
    decl_index: unknown;
    c_op: unknown;
    c_index: unknown;
  }>(
    `SELECT e.item_event, e.field_id, e.k, e.decl_op, e.decl_op_index, e.decl_index,
       c.decl_op AS c_op, c.decl_op_index AS c_index
     FROM premise_edges e
     LEFT JOIN premise_edges c ON c.target = '*' AND c.item_event = e.item_event
       AND c.field_id = e.field_id AND c.k = e.k
     WHERE e.target = $1`,
    [target],
  );
  type Order = readonly [number, number];
  const later = (a: Order, b: Order) => a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);
  const edge = new Map<string, { order: Order; decl: string }>();
  const clear = new Map<string, Order>();
  for (const x of r.rows) {
    const item = `${x.item_event}/${x.field_id}/${x.k}`;
    const order: Order = [Number(x.decl_op), Number(x.decl_op_index)];
    edge.set(item, { order, decl: `${order[0]}/${order[1]}/${x.decl_index}` });
    if (x.c_op !== null) clear.set(item, [Number(x.c_op), Number(x.c_index)]);
  }
  // This request's: after every stored one, in op order.
  for (const e of here.edges)
    if (e.target === target) edge.set(e.item, { order: [op, e.i], decl: `${op}/${e.i}/${e.j}` });
  for (const c of here.clears) clear.set(c.item, [op, c.i]);
  for (const item of mine.items) edge.set(item, { order: [op, mine.i], decl: "mine" });
  const inForce = new Set<string>();
  for (const [item, e] of edge) {
    const c = clear.get(item);
    if (c === undefined || !later(c, e.order)) inForce.add(e.decl);
  }
  inForce.delete("mine");
  return inForce.size;
}

/** The scope a premise declared, for `premiseDelta`. */
function scopeOf(r: ResolvedPremise, t: CompiledBaseTable, ctx: PremiseContext): PremiseScope {
  const fields = r.fields !== undefined ? { fields: r.fields } : {};
  if (t.time.type !== "state") return fields;
  if (r.valid !== undefined) {
    if ("at" in r.valid) return { ...fields, range: { at: r.valid.at } };
    return { ...fields, range: { from: r.valid.during.from, to: r.valid.during.to ?? null } };
  }
  // From now on: the target's granularity's now.
  const from = t.time.granularity === "date" ? ctx.today : ctx.now;
  return { ...fields, range: { from, to: null } };
}

/** The reason of the operation that changed a premise (02-integrity «What counts as a changed premise»). */
export async function reasonOf(
  tx: ReadTx,
  t: CompiledBaseTable,
  id: string,
  since: OpNumber,
  before: TargetState,
  after: TargetState,
  scope: PremiseScope,
): Promise<string> {
  const r = await tx.query<{ intent: string }>(
    `SELECT DISTINCT intent FROM "${verTableOf(t)}" WHERE row_id = $1 AND rec_from = $2`,
    [id, since],
  );
  const intents = new Set(r.rows.map((x) => x.intent));
  if (intents.has("revoke")) return "revoke";
  if (intents.has("deletion") || intents.has("deletion_cancelled")) return "deleted";
  // A deletion confirmation or a cancellation that only closed cells opened none at `since`: it
  // is a version all the same (store/version-ops.ts), and the reason is still the deletion.
  const kind = await tx.query<{ type: string }>("SELECT type FROM log_events WHERE seq = $1", [
    since,
  ]);
  const type = kind.rows[0]?.type;
  if (type === "deletion.confirmed" || type === "deletion.cancelled") return "deleted";
  // Values an older version left wrong, put right (09-event-format §5.14), correct the row.
  if (intents.has("correct") || intents.has("values_repair")) return "correct";
  if (t.time.type !== "state") return "update";
  // A state table: what changed before the entry time of that operation is retroactive; only
  // after it, a change of plan; both, retroactive.
  // That operation's entry time, as its head recorded it (`ctx.today` on a date table).
  const ctxRow = await tx.query<{ body: string | null }>(
    "SELECT body FROM log_content WHERE seq = $1 AND path = 'ctx'",
    [since],
  );
  const c = JSON.parse(ctxRow.rows[0]?.body ?? "{}") as { now?: string; today?: string };
  const nowThen = (t.time.granularity === "date" ? c.today : c.now) ?? "";
  const changed = premiseDelta(before, after, { ...scope });
  const past = changed.some(
    (d) => d.comparable && (d.stretches ?? []).some((s) => s.from < nowThen),
  );
  return past ? "retroactive" : "plan_changed";
}

/**
 * Each premise of an op, checked and resolved; or the first refusal. `depValid` is the depending
 * row's own business time for `row_time` (none: from now on).
 */
export async function resolvePremises(
  tx: ReadTx,
  premises: readonly NormalizedPremise[],
  ctx: PremiseContext,
  depValid: (target: CompiledBaseTable) => ResolvedPremise["valid"] | undefined,
): Promise<
  | {
      resolved: ResolvedPremise[];
      fallbacks: { premise: number; found: number; restoreCount?: number; origin: unknown }[];
    }
  | PremiseRefusal
> {
  const out: ResolvedPremise[] = [];
  const fallbacks: { premise: number; found: number; restoreCount?: number; origin: unknown }[] =
    [];
  const seenTargets = new Map<string, number>();
  for (const [j, p] of premises.entries()) {
    const at = `ops/${ctx.index}/premises/${j}`;
    const t = ctx.tableOf(p.table) as CompiledBaseTable;
    // A row or entity an earlier op of this request created, by name or by key (02-integrity
    // «What it can point to · A row newly created in this request»; 08 «as and temporary names»): seen as at the request's end, its version
    // this operation's own (`same_request`). A name an op hitting a row by key bound: that row,
    // as any row given by ID. One bound to no row of this table (its op skipped, another table):
    // not there.
    let id: string;
    let own = false;
    if (p.target.kind === "name") {
      const n = ctx.named(p.target.name);
      if (n?.id === undefined || n.table !== t.id)
        return { code: "not_found", reason: t.time.type === "state" ? "entity" : "row", param: at };
      id = n.id;
      own = n.created;
    } else {
      const created =
        p.target.kind === "entity_key" ? ctx.createdHere(t.id, valuesOf(p.target.key)) : undefined;
      if (created !== undefined) {
        id = created;
        own = true;
      } else {
        const found = await targetOf(tx, p, t, at, ctx.writtenHere);
        if (typeof found !== "string") return found;
        id = found;
      }
    }
    if (id === ctx.self) return { code: "invalid_argument", reason: "premise_self", param: at };
    const first = seenTargets.get(id);
    if (first !== undefined)
      return {
        code: "invalid_argument",
        reason: "premise_duplicate_target",
        param: at,
        detail: { premises: [first, j] },
      };
    seenTargets.set(id, j);
    // The others in force on the target once this one is recorded.
    const n = await ctx.fanIn(id);
    if (n + 1 > fanInLimit)
      return {
        code: "too_large",
        reason: "premise_fan_in",
        param: at,
        detail: {
          target: {
            table: `${ctx.slotName}.${t.name}`,
            ...(t.time.type === "state" ? { entity: id } : { row: id }),
          },
          count: n,
        },
      };
    // The version seen. A row this request creates: the request's own, at its end; no ver to give.
    const versions = own ? new Set<number>() : await rowVersionsEver(tx, t.id, id);
    // An operation in one of the row's erased stretches that touched it is one of its versions
    // too (the decision on the version table after erasure, §7, fifth point, as the first).
    if (!own)
      for (const v of await touchedIn(tx, t.id, id, await stretchesOf(tx, t.id, id)))
        versions.add(v);
    let ver: ResolvedPremise["ver"];
    if (own) {
      if (p.ver !== undefined)
        return { code: "invalid_argument", reason: "mutually_exclusive", param: `${at}/ver` };
      ver = { op: ctx.op, restore_count: ctx.restore, basis: "same_request" };
    } else if (p.ver !== undefined) {
      // A premise's ver as a write's (04-contract §15: "`ver` in a premise is the same").
      const read = seenOfVer(p.ver, ctx.current);
      if (read === undefined || (read.own && !versions.has(p.ver.op)))
        return { code: "not_this_target", param: `${at}/ver` };
      ver = { op: p.ver.op as OpNumber, restore_count: p.ver.restoreCount, basis: "explicit" };
    } else {
      const f = await ctx.fallback(id, verTableOf(t), j);
      if ("refused" in f) throw f.refused;
      ver = {
        op: f.found as OpNumber,
        // A read's own count, or the count at the caller's write: the ver as it was given.
        restore_count: f.restoreCount ?? restoreAt(ctx.restores, f.found).restoreCount,
        basis: "fallback",
      };
      fallbacks.push({ premise: j, ...f });
    }
    const target = t.time.type === "state" ? { entity: id as EntityId } : { row: id as RowId };
    // The range.
    let range: PremiseRange;
    let valid: ResolvedPremise["valid"];
    if (t.time.type !== "state") range = "whole";
    else if (p.valid !== undefined) {
      range = "given";
      valid =
        "at" in p.valid
          ? { at: p.valid.at as BizPoint }
          : {
              during: {
                from: p.valid.during.from as BizPoint,
                ...(p.valid.during.to !== null ? { to: p.valid.during.to as BizPoint } : {}),
              },
            };
    } else {
      valid = depValid(t);
      range = valid === undefined ? "from_now" : "row_time";
    }
    const base: ResolvedPremise = {
      table: t.id,
      target,
      ...(p.fields !== undefined ? { fields: p.fields } : {}),
      ver,
      range,
      ...(valid !== undefined ? { valid } : {}),
      state: "current",
    };
    // Seen at the request's end: nothing after it, current.
    out.push(own ? base : await stateWhenWritten(tx, t, id, base, versions, ctx));
  }
  return { resolved: out, fallbacks };
}

/** The declaration's state when written (09 §5.7 `state`, `reason`, `since`). */
async function stateWhenWritten(
  tx: ReadTx,
  t: CompiledBaseTable,
  id: string,
  r: ResolvedPremise,
  versions: ReadonlySet<number>,
  ctx: PremiseContext,
): Promise<ResolvedPremise> {
  // Where the ver reads (04-contract §15): its own operation, or the restore point.
  const from =
    seenOfVer({ op: r.ver.op, restoreCount: r.ver.restore_count }, ctx.current)?.seen ?? r.ver.op;
  const scope = scopeOf(r, t, ctx);
  const mark = await changedSince(tx, t, id, from, versions, scope);
  if (mark === undefined) return r;
  const counted = await ctx.markWhenDeclared({ t, id, ver: r.ver, seen: from, scope, mark });
  return counted === undefined ? r : { ...r, state: "changed", ...counted };
}

/**
 * What changed the target on `scope` since the version read at `from` (09 §5.7 `reason`, `since`),
 * as of operation `until` when given: only what came before it counts. None: it is as seen.
 */
export async function changedSince(
  tx: ReadTx,
  t: CompiledBaseTable,
  id: string,
  from: number,
  versions: ReadonlySet<number>,
  scope: PremiseScope,
  until: number = Number.MAX_SAFE_INTEGER,
): Promise<{ readonly reason: string; readonly since: OpNumber } | undefined> {
  // Seen in one of the row's erased stretches (the decision on the version table after erasure,
  // §7, fifth point): its values there are not readable to compare. Current (nothing changed the
  // row after it): current; else changed, from the stretch's end, the confirmation.
  const stretches = await stretchesOf(tx, t.id, id);
  const stretch = stretchOf(stretches, from);
  if (stretch !== undefined) {
    const now = await rowVersions(tx, verTableOf(t), id);
    if (!(await rowChangedAfter(tx, t.id, id, now, stretches, from))) return undefined;
    const since = readableAfter(stretches, from) as number;
    return { reason: "deleted", since: since as OpNumber };
  }
  // Seen before a stretch: the row's versions inside one have no cells to read the values at
  // (01-objects «The version mark ver»: changes outside the stretch are told from the cells as before);
  // the values after it are read at the versions after it, its end c one of them when it is.
  const later = [...versions]
    .filter((v) => v > from && v < until && stretchOf(stretches, v) === undefined)
    .sort((a, b) => a - b);
  // A deletion confirmation or cancellation that lists the row only as `sources_changed` is not a
  // change of it (01-objects «The version mark ver»), even where the values left on a row revoked before
  // and after it differ (02-integrity: a version seen that is the revoke itself stays current).
  if (later.length > 0) {
    const deletions = new Set(
      (
        await tx.query<{ seq: unknown }>(
          `SELECT seq FROM log_events WHERE seq = ANY($1) AND type IN ('deletion.confirmed', 'deletion.cancelled')`,
          [later] as never,
        )
      ).rows.map((x) => Number(x.seq)),
    );
    if (deletions.size > 0) {
      const changed = new Set(
        (await deletionChanges(tx, id, from, Math.max(...later) + 1)).map((d) => d.op),
      );
      for (let i = later.length - 1; i >= 0; i--)
        if (deletions.has(later[i] as number) && !changed.has(later[i] as number))
          later.splice(i, 1);
    }
  }
  // A change inside a stretch after the version seen (told from the event heads there,
  // `changesIn`): its values are read where they are readable again, at the end of the stretches
  // holding it (`readableAfter`: c, or a later c where two deletions' stretches overlap), and the
  // change is taken to start there, as for a version seen inside one (02-integrity
  // «A version seen inside a stretch an executed deletion erased»).
  for (const op of await changesIn(tx, t.id, id, stretches, from)) {
    const end = readableAfter(stretches, op);
    if (end !== undefined && end < until && !later.includes(end)) later.push(end);
  }
  later.sort((a, b) => a - b);
  if (later.length === 0) return undefined;
  const read = (v: number) => stateAt(tx, t, id, v, { decode: decodeColumns });
  const seen = await read(await seenThroughSwitches(tx, t, id, from, stretches));
  // Each later version against the one seen: the last stretch all differing starts at `since`.
  const states: TargetState[] = [];
  for (const v of later) states.push(await read(v));
  const differs = states.map((s) => premiseDelta(seen, s, scope).length > 0);
  if (!differs.at(-1)) return undefined;
  let k = differs.length - 1;
  while (k > 0 && differs[k - 1]) k--;
  const since = later[k] as OpNumber;
  // The row right before it, a constant a switch filled in since the version before it included: that
  // is no part of what the operation changed.
  const before =
    stretchOf(stretches, since - 1) === undefined
      ? await read(since - 1)
      : k === 0
        ? seen
        : (states[k - 1] as TargetState);
  const reason = await reasonOf(tx, t, id, since, before, states[k] as TargetState, scope);
  return { reason, since };
}

/**
 * The depending row's own business time (02-integrity «What range is taken when a target on a state table gives no valid time»), aligned to
 * the target's granularity: a point (an event row's time field) or a stretch (a state table's
 * interval), with `deps` when another contribution gave it. None: from now on.
 */
export function alignedTo(
  t: CompiledBaseTable,
  own:
    | { readonly at: BizPoint }
    | { readonly during: { readonly from: BizPoint; readonly to: BizPoint | null } },
  zone: string,
): { at: BizPoint } | { during: { from: BizPoint; to?: BizPoint } } {
  const date = t.time.type === "state" && t.time.granularity === "date";
  const isDate = (p: BizPoint) => /^\d{4}-\d{2}-\d{2}$/.test(p);
  const toDate = (p: BizPoint) => (isDate(p) ? p : (dateInZone(Date.parse(p), zone) as BizPoint));
  const toInstant = (p: BizPoint) =>
    isDate(p) ? (new Date(startOfDay(p as DateStr, zone)).toISOString() as BizPoint) : p;
  if ("at" in own) {
    if (date) return { at: toDate(own.at) };
    if (!isDate(own.at)) return { at: own.at };
    // A day on an instant table: that day's bounds.
    return {
      during: {
        from: toInstant(own.at),
        to: toInstant(nextDay(own.at as DateStr) as BizPoint),
      },
    };
  }
  const { from, to } = own.during;
  if (date) {
    // Every day it meets: from the day of `from` to the day after the last instant before `to`.
    const last =
      to === null
        ? undefined
        : isDate(to)
          ? to
          : (() => {
              const d = toDate(to);
              return startOfDay(d as DateStr, zone) === Date.parse(to)
                ? d
                : (nextDay(d as DateStr) as BizPoint);
            })();
    return { during: { from: toDate(from), ...(last !== undefined ? { to: last } : {}) } };
  }
  return {
    during: {
      from: toInstant(from),
      ...(to !== null ? { to: toInstant(to) } : {}),
    },
  };
}

/**
 * Pieces run together into one stretch (their hull): more, not less. In any order (an op's items
 * come field by field, each with its own end); the earliest start and the latest end, open beating
 * any. None for no piece, or one open at the start: a write's interval always has a start (a given
 * one, or now), so that only comes of an existence write-back, never of what an op writes.
 */
export function hull(v: IntervalSet): { from: BizPoint; to: BizPoint | null } | undefined {
  if (v.length === 0 || v.some((x) => x.from === null)) return undefined;
  const from = v.map((x) => x.from as BizPoint).sort()[0] as BizPoint;
  const to = v.some((x) => x.to === null)
    ? null
    : (v
        .map((x) => x.to as BizPoint)
        .sort()
        .at(-1) as BizPoint);
  return { from, to };
}

/** A business time point from a time field's value: a date, or a zoned date-time's instant. */
export function pointOf(v: unknown): BizPoint | undefined {
  if (typeof v === "string") return v as BizPoint;
  if (
    v !== null &&
    typeof v === "object" &&
    typeof (v as { instant?: unknown }).instant === "string"
  )
    return (v as { instant: string }).instant as BizPoint;
  return undefined;
}

/**
 * The origin items of an item (01-objects «Origin item»; 02-integrity «On which row a flag appears» step 1):
 * itself, or, when it carries a value from others (a write-back of a revert, a taken candidate with
 * the same-valued candidates of its item, a return to the merge base), every item it carries from,
 * each followed to its end. In item order.
 */
export function sourceItemsOf(state: RowState, ref: ItemRef): ItemRef[] {
  const out = new Map<string, ItemRef>();
  const seen = new Set<string>();
  const walk = (at: ItemRef) => {
    const key = itemKey(at);
    if (seen.has(key)) return;
    seen.add(key);
    const x = state.items.find(
      (i) => i.event === at.event && i.target === at.target && i.k === at.k,
    );
    const next = x?.carried ?? [];
    if (next.length === 0) out.set(key, { event: at.event, target: at.target, k: at.k });
    for (const n of next) walk(n);
  };
  walk(ref);
  return [...out.values()].sort(byItem);
}

const byItem = (a: ItemRef, b: ItemRef) =>
  a.event - b.event || (a.target < b.target ? -1 : a.target > b.target ? 1 : 0) || a.k - b.k;

/**
 * The row's origin items in effect at the version the op saw and still in effect after it (09 §5.7
 * `premise_covers`): the contributions giving a field its value, carried references followed to
 * their ends (`sourceItemsOf`), and the corroborations still standing, on some stretch at both.
 * `seenAt` is what the op saw as judging takes it (`seenOf`): with its `ver` current, a
 * corroboration made since that version is seen. The op's own items are never among them (none is
 * in effect at the version it saw): they are covered by the event they are in. Nor is a constant a
 * schema switch filled in: it is no contribution and has no item in the log (09 §3.5).
 */
export function coveredItems(state: RowState, seenAt: Limit, after: Limit): ItemRef[] {
  const constants = new Set(
    state.items.filter((x) => x.schemaConst !== undefined).map((x) => itemKey(refOf(x))),
  );
  const givers = (at: Limit) => {
    const out = new Map<string, ItemRef>();
    for (const f of state.table.fields) {
      for (const s of state.pieces()) {
        const st = state.fieldState(f, s, at);
        if (st.kind === "value")
          for (const src of sourceItemsOf(state, st.by))
            if (!constants.has(itemKey(src))) out.set(itemKey(src), src);
      }
      // Corroborations still standing: the value they say is the value there.
      for (const x of state.items) {
        if (x.status !== "corroborated" || x.target !== f || !state.sees(x, at)) continue;
        if (x.content.kind !== "value") continue;
        const token = valueToken(x.content.value);
        const stands = state
          .piecesIn(x.valid)
          .some((s: Interval) => state.token(f, s, at) === token);
        if (stands)
          out.set(`${x.event}/${x.target}/${x.k}`, { event: x.event, target: x.target, k: x.k });
      }
    }
    return out;
  };
  const before = givers(seenAt);
  const now = givers(after);
  return [...before]
    .filter(([k]) => now.has(k))
    .map(([, x]) => x)
    .sort(byItem);
}

/** Whether every field of the op took effect (applied, corroborated or a no-op): its record. */
export const tookEffect = (j: Judgement): boolean =>
  !("items" in j.record) ||
  j.record.items.every((x) => x.status === "applied" || x.status === "corroborated");
