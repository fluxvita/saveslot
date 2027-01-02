// apply of `deletion.confirmed` (docs/zh-CN/spec/09-event-format.md §5.9, the `apply` list; §5.12):
// the source table as the deletion leaves it, every row it touches settled from it as a write
// settles a row, and held to the event's results; the deletion's row and the blocks it lists.
//
// Every row or entity the deletion touches is rebuilt in the source table: a row with an item
// whose block the deletion lists (taken away, or a carried item dropped), with an item it
// restates, or that its `results` list. For each, from the row's `write.base` events in log order:
//
// - an item restated (`restated/<k>`) takes its restatement: in effect when `applied` or
//   `corroborated` (its interval, and its content when the restatement gives one: a carried
//   item's new value and sources, `no_value`, `uncovered`), out of the source table otherwise;
//   when the restatement gives the content, its rows name it (`given_seq`, `given_path`: where
//   the content is; a restatement of the judgement only leaves them naming the block before);
// - an item not restated whose own block the deletion lists is out of it;
// - any other item stays as the source table had it.
//
// The "reverted" registrations are worked out again over the row in log order (§5.7 `revert`: the
// items each revert takes back do not change; their ranges follow the write-backs' intervals now).
// The row is then settled from its items in effect (./settle.ts, as `write.base` does; the version
// cells' intent `deletion`), and held to the event: each stretch a result lists has the value and
// the giver the settled row has there; a state entity's gaps are the result's; a row the result says
// is deleted no longer exists. A row touched but not
// listed must settle to the cells it has. Anything else stops apply as inconsistent: the business
// table is what the results say, checked, never another state worked out silently.
//
// A switch's constant on the row (`constants`) is in the source table unless a pending deletion
// lists its block; a value it gives is held to a `schema_const` source of the result.
//
// Refused with `not_implemented`, each a case of its own: a key field listed on a table with an external key (keys with
// deletion); a restatement numbering a new item. `deletion.cancelled` goes the same way
// (`planDeletionCancelled`), each item's judgement the one the log last gives without the
// cancelled deletion's blocks. Not here: the tombstone.

import {
  type CompiledBaseTable,
  canonicalize,
  type FieldId,
  type FieldValue,
  type JsonValue,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import type { SqlValue } from "../store/ports.ts";
import { canonical, type Interval, type IntervalSet, meet, minus, WHOLE } from "../time/index.ts";
import type { RowConstant } from "./fills.ts";
import { keyedTable } from "./key-fields.ts";
import { askingOtherwise, gainedByDefinition, gainedEmpties, lostEmpties } from "./loosened.ts";
import { ApplyError, type Change, type PhysicalTable, RowChangesUnlisted } from "./model.ts";
import {
  type Cell,
  registrations,
  type SettleContent,
  type Settled,
  type SettleItem,
  valueFrom,
} from "./settle.ts";
import {
  BASE_SOURCE_COLUMNS,
  cellKey,
  type OpenCell,
  regsJson,
  settleRowChanges,
  sourceRows,
} from "./write-base.ts";

type Obj = Readonly<Record<string, JsonValue>>;

/** An item of the source table as stored now (its first row), with what a rewrite keeps. */
export interface StoredItem {
  readonly status: "applied" | "corroborated";
  readonly valid: IntervalSet;
}

/** A row or entity the deletion touches, read by the caller. */
export interface DeletionRow {
  readonly table: CompiledBaseTable;
  readonly rowId: string;
  /**
   * A deletion confirmed after this event touches the row (./apply.ts `clearedLater`, `later`):
   * only in a replay from empty storage, where the log carries its tombstone already. The row then
   * settles as the replay gives it, not held to the results recorded: that deletion's confirmation
   * settles it again, and its stretch covers every cell this event opens or closes on the row
   * (03-deletion «The version table when a deletion is executed», "replay").
   */
  readonly clearedLater?: boolean;
  /**
   * A contribution block of this row's writes is cleared ahead, by a tombstone later in the log
   * than this event or as an import's placeholder, and no deletion confirmed after this event
   * touches the row (./apply.ts `clearedLater`, `stale`): only in a replay from empty storage or an
   * import. That item is absent before this event, and so is what the row rested on it for, which
   * after this event another item may take over, so the row before this event is not the row the
   * event first met, and what compares the row before with the row after is not looked at: a row
   * touched and not listed may change, and a piece outside the stretches listed may. The stretches
   * its result lists, its gaps and its outcome are held as ever.
   */
  readonly staleBefore?: boolean;
  /**
   * Its `write.base` events in log order: operation and blocks (pending ones too), and `removed`,
   * the paths of its blocks a tombstone cleared (no body to read).
   */
  readonly events: readonly {
    readonly seq: Seq;
    readonly op: Seq;
    readonly blocks: Obj;
    readonly removed?: readonly string[];
  }[];
  /**
   * Content of `target` that the event `given` wrote, in the current version's shape; that of a
   * field dropped since, as it was. Absent: as written.
   */
  readonly inShape?: (target: FieldId, content: SettleContent, given: Seq) => SettleContent;
  /** The fields its table was given by a switch after the last of those writes (./apply.ts). */
  readonly addedSince?: ReadonlySet<string>;
  /** The definitions before the one of now its open cells may be settled by (./loosened.ts). */
  readonly before?: readonly CompiledBaseTable[];
  /** The constants the switches before this event gave it (./fills.ts), those a deletion took too. */
  readonly constants?: readonly RowConstant[];
  /** Its items in the source table but those constants, by `"<event>/<target>/<k>"`. */
  readonly stored: ReadonlyMap<string, StoredItem>;
  /**
   * At a cancellation, where `stored`, `contentGiven`, `lastRestated` and `constants` are of the row
   * without the deletion it cancels: the same of the row as the event met it, that deletion counted.
   */
  readonly met?: Pick<DeletionRow, "stored" | "contentGiven" | "lastRestated" | "constants">;
  readonly openCells: readonly OpenCell[];
  /**
   * What the open cells hold, by `cellKey`, where `inShape` converts. A cancellation of before
   * 0.7.0 left cells as their blocks had them (5 kg read as 5 g); which of them a replay meets at
   * this event depends on what was cleared since, and a cell is known by its giver, not its value.
   * So one that holds another value than it settles to opens anew: both then have the same.
   */
  readonly openValues?: ReadonlyMap<string, FieldValue>;
  readonly count: number;
  /** `row_origins`: the write that first created it, if one did. */
  readonly origin: Seq | null;
  /**
   * Where each item's content is when a deletion's restatement last gave it one (a carried item's
   * value, `no_value`, `uncovered`), by item: read from the log, the deletion events' blocks only
   * (cancelled deletions' left out), so an item out of the source table keeps it too.
   */
  readonly contentGiven: ReadonlyMap<string, { seq: Seq; path: string; block: Obj }>;
  /**
   * The content each item's open cells hold, where `contentGiven` would be the block, but a
   * deletion this event cancels still counted (its content is in the cells until now). Absent: as
   * `contentGiven`.
   */
  readonly contentHeld?: ReadonlyMap<string, { seq: Seq; path: string; block: Obj }>;
  /**
   * The latest restatement of each item, of the deletion events in force before this one (the
   * deletion a cancellation cancels left out), whether or not it gives content: an existence item's
   * gives its interval only. Where its own interval block is read no more, it is still a
   * contribution when this restatement is readable (09 §5.9).
   */
  readonly lastRestated?: ReadonlyMap<string, { seq: Seq; path: string; block: Obj }>;
}

export interface DeletionInput {
  readonly rows: readonly DeletionRow[];
  /**
   * The derived physical tables of retired versions, not the current version's, whose rule reads
   * an affected table (a confirmation only): emptied with it.
   */
  readonly retiredDerived?: readonly string[];
}

const key = (event: Seq, target: string, k: number) => `${event}/${target}/${k}`;
/** Code-point order, as the log orders paths. */
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const inconsistent = (seq: Seq, message: string) => new ApplyError("inconsistent", seq, message);
const notYet = (seq: Seq, what: string) =>
  new ApplyError("not_implemented", seq, `a deletion ${what} is not applied yet`);
const effective = (s: string): s is "applied" | "corroborated" =>
  s === "applied" || s === "corroborated";

/** An interval as a block writes it: a missing end is open. */
const intervalIn = (v: JsonValue | undefined): IntervalSet => {
  if (v === undefined) return [WHOLE];
  const x = v as Obj;
  return [{ from: (x["from"] as never) ?? null, to: (x["to"] as never) ?? null } as Interval];
};

/** A contribution reference as an item key. */
const refKey = (r: Obj) =>
  "existence" in r
    ? key(r["event"] as Seq, "existence", r["existence"] as number)
    : key(r["event"] as Seq, r["field"] as string, r["k"] as number);

/** A restatement (`restated/<k>`), by the item it restates. */
interface Restated {
  readonly path: string;
  readonly event: Seq;
  readonly target: FieldId | "existence";
  readonly k: number;
  readonly block: Obj;
}

function restatedOf(present: Obj): Map<string, Restated> {
  const out = new Map<string, Restated>();
  for (const [path, v] of Object.entries(present)) {
    if (!/^restated\/\d+$/.test(path)) continue;
    const b = v as Obj;
    const target = ("existence" in b ? "existence" : b["field"]) as FieldId | "existence";
    const k = ("existence" in b ? b["existence"] : b["k"]) as number;
    const event = b["event"] as Seq;
    out.set(key(event, target, k), { path, event, target, k, block: b });
  }
  return out;
}

/** The content of a field item from a block giving one (its own `fields/<f>/<k>`, a restatement). */
function fieldContent(b: Obj): SettleContent {
  if ("value" in b) return { kind: "value", value: b["value"] as FieldValue };
  if ("no_value" in b) return { kind: "no_value" };
  return { kind: "uncovered" };
}
const givesContent = (b: Obj) => "value" in b || "no_value" in b || "uncovered" in b;
/**
 * An item with no value sources: restated as `no_value` or `uncovered`, its content where that
 * restatement is. The `sources` block it was written with is not read for it, live or in a replay
 * (03-deletion «The version table when a deletion is executed», "replay"): in a replay a later tombstone may have cleared it.
 */
const NO_SOURCES: readonly Obj[] = [];

/** The row's items after the deletion, in effect, with their source table rows. */
function itemsAfter(
  seq: Seq,
  row: DeletionRow,
  restated: ReadonlyMap<string, Restated>,
  listed: ReadonlySet<string>,
): {
  items: SettleItem[];
  rows: (x: SettleItem, reverted: string) => SqlValue[][];
  renewed: Set<string>;
} {
  const isState = row.table.time.type === "state";
  const keyFields = new Set<string>(
    row.table.time.type !== "state" ? (row.table.external_key ?? []) : [],
  );
  const items: SettleItem[] = [];
  const rowsOf = new Map<string, (reverted: string) => SqlValue[][]>();
  const renewed = new Set<string>();
  const contentFrom = (target: FieldId, block: Obj, given: Seq): SettleContent => {
    const c = fieldContent(block);
    return row.inShape === undefined ? c : row.inShape(target, c, given);
  };
  for (const c of row.constants ?? []) {
    if (c.path !== undefined && listed.has(`${c.event} ${c.path}`)) continue;
    const x: SettleItem = {
      event: c.event,
      target: c.field,
      k: c.k,
      status: "applied",
      valid: c.valid,
      content: contentFrom(c.field, { value: c.value } as Obj, c.event),
      reverted: [],
      constant: true,
    };
    items.push(x);
    rowsOf.set(key(c.event, c.field, c.k), (reverted) =>
      sourceRows(
        c.event,
        row.rowId,
        x,
        {},
        { sources: [{ kind: "schema_const", sv: c.sv, field: c.field }], reverted },
      ),
    );
  }
  for (const ev of row.events) {
    // Every item block of the event: `fields/<f>/<k>`, `existence/<k>`.
    const blocks = new Set<string>();
    for (const path of Object.keys(ev.blocks)) {
      const f = /^fields\/(f\d+)\/(\d+)$/.exec(path);
      const e = /^existence\/(\d+)$/.exec(path);
      if (f !== null) blocks.add(key(ev.seq, f[1] as string, Number(f[2])));
      else if (e !== null) blocks.add(key(ev.seq, "existence", Number(e[1])));
      if (f !== null && keyFields.has(f[1] as string) && listed.has(`${ev.seq} ${path}`))
        throw notYet(seq, "of a key field");
    }
    const gone = new Set<string>();
    for (const path of ev.removed ?? []) {
      const f = /^fields\/(f\d+)\/(\d+)$/.exec(path);
      if (f !== null) gone.add(key(ev.seq, f[1] as string, Number(f[2])));
    }
    // A restatement this event gives is the item it names, also when that item's own block is
    // cleared (a tombstone later in the log, in a replay): it gives the event, the target, the
    // index, the status and the interval, and the content where it has one (09 §5.9). Only an
    // index the event never had a block for is numbered anew.
    for (const r of restated.values()) {
      const k = key(r.event, r.target, r.k);
      if (r.event !== ev.seq || blocks.has(k)) continue;
      if (!gone.has(k))
        throw notYet(seq, `restating an item it numbers anew (${r.event}/${r.target}/${r.k})`);
      blocks.add(k);
    }
    // An item whose own block is cleared and that the source table holds: an earlier restatement
    // in this replay gave it, and it stays as that restatement left it.
    for (const k of gone) if (row.stored.has(k)) blocks.add(k);
    // In the order the write path takes them: by block path (`fields/…` and `existence/…`).
    const pathOf = (k: string) => {
      const [, t, kk] = k.split("/") as [string, string, string];
      return t === "existence" ? `existence/${kk}` : `fields/${t}/${kk}`;
    };
    for (const k of [...blocks].sort((a, b) => cmp(pathOf(a), pathOf(b)))) {
      const [, target, kk] = k.split("/") as [string, FieldId | "existence", string];
      const idx = Number(kk);
      const ownPath = target === "existence" ? `existence/${idx}` : `fields/${target}/${idx}`;
      // Missing for an item whose own block is cleared (above: restated by this event, or held by
      // the source table); its content then comes from a restatement that gives one. With none
      // readable, only a row a later deletion settles again (`clearedLater`) may leave it out.
      const own = ev.blocks[ownPath] as Obj | undefined;
      const noContent = () => {
        if (row.clearedLater) return true;
        throw inconsistent(seq, `${k}: no readable block gives its content`);
      };
      const r = restated.get(k);
      const stored = row.stored.get(k);
      let status: "applied" | "corroborated";
      let valid: IntervalSet;
      let content: SettleContent;
      let sources: readonly Obj[] | undefined;
      let given: { seq: Seq; path: string } | null;
      if (r !== undefined) {
        const st = r.block["status"] as string;
        if (!effective(st)) continue;
        status = st;
        valid = isState ? intervalIn(r.block["valid"]) : [WHOLE];
        if (target === "existence") {
          // The restatement's own: a restore exactly when it says so, as the replay reads it
          // (judge/restate.ts `contentOf`). A replay may turn a revert's write-back that restored
          // existence when written into a revoke (the state before the reverted operation has no
          // existence there any more): the block as written does not say what it is now.
          content = r.block["restored"] === true ? { kind: "restore" } : { kind: "revoke" };
          if (!isState || own?.["scope"] !== "interval") valid = [WHOLE];
        } else if (givesContent(r.block)) {
          content = fieldContent(r.block);
          // Its cells open anew only when the content is not the one they hold (a restatement may
          // give the same content again: a write-back restated as it was).
          const at = (row.contentHeld ?? row.contentGiven).get(k);
          const held = at?.block ?? own;
          if (
            held === undefined ||
            canonicalize(content as never) !==
              canonicalize(contentFrom(target, held, at?.seq ?? ev.seq) as never)
          )
            renewed.add(k);
          sources = "value" in r.block ? (r.block["sources"] as Obj[]) : NO_SOURCES;
        } else {
          // The restatement gives the judgement only: the content as last given.
          const last = row.contentGiven.get(k)?.block ?? own;
          if (last === undefined) {
            if (noContent()) continue;
            throw inconsistent(seq, "unreachable");
          }
          content = contentFrom(target, last, row.contentGiven.get(k)?.seq ?? ev.seq);
          if (last !== own) sources = "value" in last ? (last["sources"] as Obj[]) : NO_SOURCES;
        }
        // `given_seq`/`given_path` name where the item's content is: this restatement when it gives
        // one, else the block that gave it last (the judgement is in the source table's columns).
        const before = row.contentGiven.get(k);
        given = givesContent(r.block)
          ? { seq, path: r.path }
          : before === undefined
            ? null
            : { seq: before.seq, path: before.path };
      } else {
        if (stored === undefined) continue; // not in effect, and the deletion leaves it so
        const mine =
          target === "existence"
            ? listed.has(`${ev.seq} span/existence/${idx}`)
            : listed.has(`${ev.seq} ${ownPath}`);
        // Its own block read no more: taken away (or a carried item dropped), unless a deletion's
        // restatement still readable gave its content again (09 §5.9: then it is still a
        // contribution, its content where that restatement is).
        // An existence item's own interval block listed: its interval as a restatement still
        // readable gave it again (a restatement of existence gives no content, only its interval).
        const again = target === "existence" ? row.lastRestated?.get(k) : row.contentGiven.get(k);
        if (mine && (again === undefined || listed.has(`${again.seq} ${again.path}`))) continue;
        status = stored.status;
        valid = stored.valid;
        const last = row.contentGiven.get(k)?.block ?? own;
        if (last === undefined) {
          if (noContent()) continue;
          throw inconsistent(seq, "unreachable");
        }
        // An existence item an earlier deletion restated: what it is now is that restatement's (a
        // replay may have turned a write-back that restored existence into a revoke), not the
        // block as written.
        const existenceLast = row.lastRestated?.get(k)?.block ?? own;
        content =
          target === "existence"
            ? (existenceLast as Obj)["restored"] === true
              ? { kind: "restore" }
              : { kind: "revoke" }
            : contentFrom(target, last, row.contentGiven.get(k)?.seq ?? ev.seq);
        if (target !== "existence" && last !== own)
          sources = "value" in last ? (last["sources"] as Obj[]) : NO_SOURCES;
        const before = row.contentGiven.get(k);
        given = before === undefined ? null : { seq: before.seq, path: before.path };
      }
      const x: SettleItem = {
        event: ev.seq,
        target,
        k: idx,
        status,
        valid,
        content,
        reverted: [],
        ...valueFrom(sources ?? (ev.blocks[`sources/${target}/${idx}`] as Obj[] | undefined)),
      };
      items.push(x);
      rowsOf.set(k, (reverted) =>
        sourceRows(
          ev.seq,
          row.rowId,
          x,
          sources === NO_SOURCES
            ? Object.fromEntries(
                Object.entries(ev.blocks).filter(([p]) => p !== `sources/${x.target}/${x.k}`),
              )
            : ev.blocks,
          {
            ...(sources !== undefined && sources !== NO_SOURCES ? { sources } : {}),
            reverted,
            ...(given !== null ? { given } : {}),
          },
        ),
      );
    }
  }
  // In log order, the constants among them.
  if ((row.constants ?? []).length > 0) items.sort((a, b) => a.event - b.event);
  return {
    items,
    renewed,
    rows: (x, reverted) =>
      (rowsOf.get(key(x.event, x.target, x.k)) as (r: string) => SqlValue[][])(reverted),
  };
}

/** The "reverted" registrations worked out again over the row's items in log order (§5.7). */
function registered(row: DeletionRow, items: readonly SettleItem[]): SettleItem[] {
  let out = items.map((x) => ({ ...x, reverted: [] as SettleItem["reverted"] }));
  for (const ev of row.events) {
    const revert = ev.blocks["revert"] as Obj | undefined;
    if (revert === undefined) continue;
    const entries = (revert["items"] as Obj[]).map((e) => ({
      event: e["event"] as Seq,
      target: (e["field"] as string | undefined) ?? "existence",
      ...(e["later"] === true ? { later: true as const } : {}),
    }));
    const before = out.filter((x) => x.event < ev.seq);
    const mine = out.filter((x) => x.event === ev.seq);
    for (const r of registrations(before, entries, mine)) {
      out = out.map((x) =>
        x.event === r.item.event && x.target === r.item.target && x.k === r.item.k
          ? { ...x, reverted: [...x.reverted, { op: ev.op, valid: r.valid }] }
          : x,
      );
    }
  }
  return out;
}

/** A result row of the event (`results/<k>/…`). */
interface ResultOf {
  readonly table: string;
  readonly id: string;
  readonly outcome: string;
  readonly stretches: readonly {
    field: string;
    value: FieldValue | null;
    carried?: string;
    /** A schema constant gives it: its version and field. */
    constant?: string;
    valid: IntervalSet;
  }[];
  readonly gaps?: IntervalSet;
}

function resultsOf(present: Obj): ResultOf[] {
  const rows = new Map<
    number,
    { target?: Obj; existence?: Obj; stretches: ResultOf["stretches"][number][] }
  >();
  const row = (k: number) => {
    const r = rows.get(k) ?? { stretches: [] };
    rows.set(k, r);
    return r;
  };
  for (const [p, v] of Object.entries(present)) {
    const t = /^results\/(\d+)\/(target|existence)$/.exec(p);
    if (t !== null) {
      if (t[2] === "target") row(Number(t[1])).target = v as Obj;
      else row(Number(t[1])).existence = v as Obj;
      continue;
    }
    const f = /^results\/(\d+)\/fields\/(f\d+)\/\d+$/.exec(p);
    if (f === null) continue;
    const b = v as Obj;
    const carried = (b["sources"] as Obj[]).find((s) => s["carried"] !== undefined)?.["carried"] as
      | Obj
      | undefined;
    const constant = (b["sources"] as Obj[]).find((s) => s["kind"] === "schema_const");
    row(Number(f[1])).stretches.push({
      field: f[2] as string,
      value: b["value"] as FieldValue | null,
      ...(carried !== undefined ? { carried: refKey(carried) } : {}),
      ...(constant !== undefined ? { constant: `${constant["sv"]}/${constant["field"]}` } : {}),
      valid: "valid" in b ? intervalIn(b["valid"]) : [WHOLE],
    });
  }
  return [...rows.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, r]) => {
      const t = r.target as Obj;
      return {
        table: t["table"] as string,
        id: (t["row"] ?? t["entity"]) as string,
        outcome: t["outcome"] as string,
        stretches: r.stretches,
        ...(r.existence !== undefined
          ? {
              gaps: canonical(
                (r.existence["gaps"] as Obj[]).map(
                  (g) =>
                    ({
                      from: (g["from"] as never) ?? null,
                      to: (g["to"] as never) ?? null,
                    }) as Interval,
                ),
              ),
            }
          : {}),
      };
    });
}

const same = (a: unknown, b: unknown) =>
  canonicalize((a ?? null) as JsonValue) === canonicalize((b ?? null) as JsonValue);
const ivKey = (v: IntervalSet) => JSON.stringify(canonical(v).map((x) => [x.from, x.to]));

/**
 * A field's settled cells run together where the value and the giver stay the same. Not the cells
 * where the entity has no value (`noValue`): those places are the existence gaps' to give, and no
 * segment of a field is listed for them (09 §5.9), so a run stops at a gap's edge, even when the
 * same item gives the field no value on both sides.
 */
function runs(cells: readonly Cell[], field: string) {
  const out: { valid: Interval; value: FieldValue; by: string | null }[] = [];
  const mine = cells
    .filter((c) => c.field === field && c.noValue !== true)
    .sort((a, b) => String(a.valid?.from ?? "").localeCompare(String(b.valid?.from ?? "")));
  for (const c of mine) {
    const by = c.by === null ? null : key(c.by.event, c.by.target, c.by.k);
    const v = c.valid ?? WHOLE;
    const last = out.at(-1);
    if (
      last !== undefined &&
      last.valid.to !== null &&
      last.valid.to === v.from &&
      last.by === by &&
      same(last.value, c.value)
    ) {
      out[out.length - 1] = { ...last, valid: { from: last.valid.from, to: v.to } as Interval };
    } else out.push({ valid: v, value: c.value, by });
  }
  return out;
}

/**
 * The changes of a `deletion.confirmed`. Pure; throws {@link ApplyError}. A whole slot's (09 §5.9
 * «Deleting a whole slot»): the slot frozen and the deletion's row, with its slot; nothing is restated and
 * no block listed, its blocks are pending by the slot's `frozen_by`.
 */
export function planDeletionConfirmed(
  seq: Seq,
  present: Obj,
  input: DeletionInput,
  slot?: string,
): Change[] {
  const t = present["target"] as Obj;
  if (t["kind"] === "slot") {
    if (slot === undefined)
      throw new ApplyError("inconsistent", seq, "a whole slot's deletion in no slot");
    return [
      { kind: "slot_freeze", slot, deletion: t["deletion"] as string },
      {
        kind: "deletion_insert",
        id: t["deletion"] as string,
        deletion_kind: "slot",
        due_at: t["due_at"] as string,
        confirmed_seq: seq,
        slot_id: slot,
      },
    ];
  }
  const positions = present["positions"] as { seq: Seq; path: string }[];
  const listed = new Set(positions.map((p) => `${p.seq} ${p.path}`));
  return [
    ...planRows(seq, present, input, listed, "deletion"),
    ...(input.retiredDerived !== undefined && input.retiredDerived.length > 0
      ? [{ kind: "derived_rows_clear", tables: input.retiredDerived } as Change]
      : []),
    // The deleted sources read as pending deletion: no write refers to them as evidence any more
    // (03-deletion «Cancelling a deletion and the grace period»: `pending_deletion_source`).
    { kind: "sources_state", seqs: [...(t["sources"] as Seq[])], state: "pending_deletion" },
    {
      kind: "deletion_insert",
      id: t["deletion"] as string,
      deletion_kind: t["kind"] as string,
      due_at: t["due_at"] as string,
      confirmed_seq: seq,
    },
    { kind: "pending_blocks", deletion_seq: seq, positions },
  ];
}

/** What a `deletion.executed` reads (./apply.ts `readExecution`). */
export interface ExecutionInput {
  /** The deletion carried out: pending until this tombstone. */
  readonly id: string;
  /** Its `deletion.confirmed`'s seq. */
  readonly confirmed: Seq;
  /** Its sources: removed now. */
  readonly sources: readonly Seq[];
  /** The partitions whose mapping a `key` block the tombstone lists holds. */
  readonly holders: readonly string[];
  /** The operations whose `request_key` or `idempotency` block the tombstone lists. */
  readonly requestOps: readonly Seq[];
  /**
   * The rows and entities the deletion touches, each with o (../store/erased.ts
   * `touchedByDeletion`) and its table's physical tables that are still there.
   */
  readonly touched: readonly {
    readonly table: string;
    readonly row: string;
    readonly o: Seq;
    readonly physical: readonly PhysicalTable[];
  }[];
  /** The constants numbered anew once their entity's blocks before them are cleared. */
  readonly constants: Extract<Change, { kind: "constants_renumber" }>["items"];
}

/**
 * The changes of a `deletion.executed` (09 §5.9 «deletion.executed (tombstone)»; 03-deletion «After deletion»):
 * the blocks it lists cleared and its `seq` recorded (a block cleared already is skipped); what
 * the materialized state derived from them cleared with them: the pending items' entries, the
 * request keys, a partition's mapping whose holding `key` it clears; on the version tables, each
 * touched row's cells over its stretch [o, c) (03-deletion «The version table when a deletion is executed»); its sources removed; its
 * blocks pending no more; the deletion carried out. The current business state does not change.
 * Pure; throws {@link ApplyError}.
 */
export function planDeletionExecuted(seq: Seq, present: Obj, input: ExecutionInput): Change[] {
  const t = present["target"] as Obj;
  if (t["deletion"] !== input.id) {
    throw inconsistent(seq, `the tombstone names ${String(t["deletion"])}, not ${input.id}`);
  }
  const positions = ((present["positions"] as { seq: Seq; path: string }[] | undefined) ?? []).map(
    (p) => ({ seq: p.seq, path: p.path }),
  );
  return [
    // Read before the blocks are cleared: the entries, keys and mappings derived from them.
    { kind: "entries_at_drop", positions },
    ...(input.requestOps.length > 0
      ? [{ kind: "request_keys_drop", ops: [...input.requestOps] } as Change]
      : []),
    ...(input.holders.length > 0
      ? [{ kind: "group_key_clear", partitions: [...input.holders] } as Change]
      : []),
    { kind: "blocks_clear", tombstone: seq, positions },
    // The version tables: a touched row's stretch of record time, not cell by cell.
    ...input.touched.map(
      (x): Change => ({
        kind: "stretch_erase",
        table_id: x.table,
        row_id: x.row,
        o: x.o,
        c: input.confirmed,
        physical: x.physical,
      }),
    ),
    ...(input.constants.length > 0
      ? [{ kind: "constants_renumber", items: input.constants } as Change]
      : []),
    { kind: "pending_release", deletion_seq: input.confirmed },
    { kind: "sources_state", seqs: [...input.sources], state: "removed" },
    // The impact query's marks on what it touched, after the version tables: kept without their
    // stretches (they came from the removed values and business time), those of a row or entity
    // it removed whole gone.
    {
      kind: "marks_unspan",
      targets: input.touched.map((x) => ({
        table: x.table,
        row: x.row,
        versions: x.physical.map((p) => `${p.name}__ver`),
      })),
    },
    { kind: "deletion_execute", id: input.id },
  ];
}

/** What a cancellation reads besides the rows it touches. */
export interface CancellationInput extends DeletionInput {
  /** The `deletion.confirmed` it cancels. */
  readonly cancelled: Seq;
  /** The sources it deleted that no other pending deletion deletes: present again. */
  readonly sources: readonly Seq[];
  /** The blocks of the rows' events still pending under the other pending deletions. */
  readonly listed: ReadonlySet<string>;
  /** The items put back undecided (`restored_items`): each one's flag, if its type gives one. */
  readonly restored: readonly {
    readonly id: string;
    readonly flag?: Extract<Change, { kind: "flag_insert" }>["row"];
  }[];
  /** A whole slot's deletion cancelled: the slot it froze (09 §5.9 «Deleting a whole slot»). */
  readonly wholeSlot?: string;
}

/**
 * The changes of a `deletion.cancelled` (§5.9): the rows it touches as for a confirmation, each
 * item's judgement the one the log last gives without the cancelled deletion's blocks (the
 * caller's `stored`), and the blocks read no more those the other pending deletions list; the
 * version cells' intent `deletion_cancelled`. The deletion cancelled; its blocks readable again
 * where no other pending deletion lists them; the items it superseded put back undecided, with
 * their flags. `kept_superseded` and `kept_effective` are metadata (their effect is in the
 * restatements and item events). Pure; throws {@link ApplyError}.
 */
export function planDeletionCancelled(seq: Seq, present: Obj, input: CancellationInput): Change[] {
  const t = present["target"] as Obj;
  const changes = planRows(seq, present, input, input.listed, "deletion_cancelled");
  if (input.wholeSlot !== undefined)
    changes.push({
      kind: "slot_unfreeze",
      slot: input.wholeSlot,
      deletion: t["deletion"] as string,
    });
  changes.push(
    { kind: "deletion_cancel", id: t["deletion"] as string },
    { kind: "pending_release", deletion_seq: input.cancelled },
    // The sources it deleted read as present again, but those another pending deletion deletes.
    { kind: "sources_state", seqs: [...input.sources], state: "present" },
  );
  for (const r of input.restored) {
    // Its item version the cancellation event's `seq`: the cancellation is a head event, so this
    // is its operation number, as an item event's version is its operation's (./items.ts, the
    // `op` of `item.superseded`); 03-deletion «Deleting a whole slot» says so of a whole slot's.
    changes.push({ kind: "item_update", id: r.id, state: "open", version_op: seq });
    if (r.flag !== undefined) changes.push({ kind: "flag_insert", row: r.flag });
  }
  return changes;
}

/**
 * `changes` of a row without the cells no item gives on fields `added` by a switch since it was
 * last written to. A switch gives such a field no cell (./rebuild.ts carries those there were); one
 * a deletion gave, with no value and no giver, would make the deletion the row's last change where
 * it changed nothing. A constant the switch filled has a giver, and its cell stays. So do they on a
 * row that has no other (`onlyBlanks`): a switch gives it those, as a row that exists has a cell.
 * Told from the log, not from the cells there are, so that a replay does the same.
 */
function withoutAddedFields(
  { settled, changes }: { readonly settled: Settled; readonly changes: readonly Change[] },
  added: ReadonlySet<string> | undefined,
): readonly Change[] {
  if (added === undefined || added.size === 0) return changes;
  if (
    onlyBlanks(
      settled.cells.map((c) => ({ ...c, blank: saysNothing(c) })),
      added,
    )
  )
    return changes;
  return changes.map((c) => {
    if (c.kind !== "cells") return c;
    const field = c.columns.indexOf("field_id");
    const giver = c.columns.indexOf("src_event");
    return {
      ...c,
      rows: c.rows.filter((x) => x[giver] !== null || !added.has(x[field] as string)),
    };
  });
}

/** Whether a cell of a field is one without a value that no item gives. */
const saysNothing = (c: Settled["cells"][number]): boolean =>
  c.by === null && c.noValue !== true && c.revoked !== true;

/**
 * Whether the cells of a row on its fields are all empty ones of fields `added` since it was last
 * written to: every field it was written in was dropped (./rebuild.ts, `unheld`).
 */
export function onlyBlanks(
  cells: readonly { readonly field: string; readonly blank: boolean }[],
  added: { has(field: string): boolean },
): boolean {
  const own = cells.filter((c) => c.field !== "existence");
  return own.length > 0 && own.every((c) => c.blank && added.has(c.field));
}

type Given = { readonly from: string | null; readonly to: string | null; readonly giver: string };

/**
 * Which item gives a cell, and whether it says that the entity has no value. An empty cell no item
 * gives says nothing a missing cell does not: whether the entity has a value there is the gaps' to
 * say (`planRows`).
 */
const giverOf = (by: { event: Seq; target: string; k: number } | null, noValue: boolean): string =>
  by === null && !noValue
    ? "none"
    : `${by === null ? "-" : key(by.event, by.target, by.k)}|${noValue}`;

/** Which item gives `piece`, one cut at every end of `cells` (`piecesOf`). */
const giverAt = (cells: readonly Given[], piece: Interval): string =>
  // A constant a switch gave lies over the empty cell there, which the switch leaves open
  // (./rebuild.ts, `withoutEmpty`).
  cells.find(
    (c) =>
      c.giver !== "none" &&
      (c.from === null || piece.to === null || c.from < piece.to) &&
      (c.to === null || piece.from === null || piece.from < c.to),
  )?.giver ?? "none";

const givenIn = (s: Settled, field: string): Given[] =>
  s.cells
    .filter((c) => c.field === field)
    .map((c) => ({
      from: c.valid?.from ?? null,
      to: c.valid?.to ?? null,
      giver: giverOf(c.by, c.noValue === true),
    }));

/** The whole time cut at every end of `xs`. */
function piecesOf(
  xs: readonly { readonly from: string | null; readonly to: string | null }[],
): Interval[] {
  const points = [...new Set(xs.flatMap((c) => [c.from, c.to]).filter((x) => x !== null))].sort(
    cmp,
  ) as string[];
  const bounds: (string | null)[] = [null, ...points, null];
  return bounds
    .slice(1)
    .map((to, i) => ({ from: bounds[i] ?? null, to }) as Interval)
    .filter((x) => x.from === null || x.to === null || x.from < x.to);
}

/** Where both give a field by the same item, or by none. */
function givenAlike(a: Settled, b: Settled, field: string): IntervalSet {
  const [x, y] = [givenIn(a, field), givenIn(b, field)];
  return canonical(piecesOf([...x, ...y]).filter((p) => giverAt(x, p) === giverAt(y, p)));
}

/**
 * The first piece of a field of the row, outside the stretches `listed` gives of it, that another
 * item gives once settled than its open cells say, in words; none when there is none. The row's
 * existence is looked at with `existence` only.
 */
export function movedOutside(
  row: Pick<DeletionRow, "openCells">,
  settled: Settled,
  listed: (field: string) => IntervalSet,
  existence = false,
): string | undefined {
  const fields = new Set<string>([
    ...row.openCells.map((c) => c.field),
    ...settled.cells.map((c) => c.field),
  ]);
  if (!existence) fields.delete("existence");
  for (const f of fields) {
    const was = row.openCells
      .filter((c) => c.field === f)
      .map((c) => ({
        from: c.valid_from,
        to: c.valid_to,
        giver: giverOf(c.src, c.no_value),
      }));
    const is = givenIn(settled, f);
    const skip = canonical(listed(f));
    for (const piece of piecesOf([...was, ...is, ...skip])) {
      if (meet([piece], skip).length > 0) continue;
      const before = giverAt(was, piece);
      const after = giverAt(is, piece);
      if (before !== after) return `${f} on ${ivKey([piece])} changes (${before} → ${after})`;
    }
  }
  return undefined;
}

/**
 * The rows a deletion or a cancellation touches, rebuilt in the source table, settled and held to
 * its results; the first creations it gives. `listed`: the blocks of the rows' events read no more.
 */
function planRows(
  seq: Seq,
  present: Obj,
  input: DeletionInput,
  listed: ReadonlySet<string>,
  intent: string,
): Change[] {
  const restated = restatedOf(present);
  const results = resultsOf(present);
  const changes: Change[] = [];
  const byRow = new Map(input.rows.map((r) => [r.rowId, r]));
  for (const r of results) {
    const row = byRow.get(r.id);
    if (row === undefined || row.table.id !== r.table)
      throw inconsistent(seq, `results name ${r.table}/${r.id}, not a row the deletion touches`);
    // A change of the row by the event's metadata is one of its versions, cell or not (01-objects
    // «The version mark ver»); recorded as written, in a replay too. Before the row's cells: a timeless
    // row's `last_ver`, set after them (`settleRowChanges`), reads it.
    if (r.outcome !== "sources_changed")
      changes.push({ kind: "deletion_version", table_id: r.table, row_id: r.id, op: seq });
  }
  for (const row of input.rows) {
    const after = itemsAfter(seq, row, restated, listed);
    const items = registered(row, after.items);
    changes.push({
      kind: "base_sources_row",
      row_id: row.rowId,
      columns: BASE_SOURCE_COLUMNS,
      rows: items.flatMap((x) => after.rows(x, regsJson(x.reverted))),
    });
    const result = results.find((x) => x.id === row.rowId);
    const { settled, changes: settling } = settleRowChanges(
      row.table,
      row.rowId,
      items,
      row.openCells,
      row.count,
      seq,
      intent,
      after.renewed,
      new Set(),
      // Not of a row touched and not listed: its cells are held to stay as they are (below).
      result === undefined ? undefined : row.openValues,
    );
    const isState = row.table.time.type === "state";
    // Where the row exists by a definition later than the one its cells are settled by, not by this
    // event (./loosened.ts): no result lists it.
    // Told from the row as this event met it: what the deletion puts in effect may give the row a
    // value there by the definition before as well, and the results compare with a row that had one.
    // Not in a replay with a write already cleared: that is not the row the event met, and nothing
    // below asks.
    const earlier = askingOtherwise(row.before ?? [], row.table);
    /** The row as the event met it, settled by the definition of now. */
    const asMet = () => {
      const met = registered(
        row,
        itemsAfter(seq, { ...row, ...row.met }, new Map(), new Set()).items,
      );
      return {
        items: met,
        settled: settleRowChanges(row.table, row.rowId, met, row.openCells, row.count, seq, intent)
          .settled,
      };
    };
    const met = earlier.length === 0 || row.clearedLater || row.staleBefore ? undefined : asMet();
    // The values the definition alone brings, and the cells that say why the row has no value
    // there, which it brings, or takes away, too.
    const values =
      met && gainedByDefinition(earlier, row.table, met.items, met.settled, row.openCells);
    const empties = met && gainedEmpties(earlier, row.table, met.items, met.settled, row.openCells);
    const lost = met && lostEmpties(earlier, row.table, met.items, met.settled, row.openCells);
    // Where an item the event gave other content gives a cell: the item is the one that gave it, and
    // the value is another. Always listed (§5.9 «Which to list»).
    const renewed = settled.cells.filter(
      (c) => c.by !== null && after.renewed.has(key(c.by.event, c.by.target, c.by.k)),
    );
    // Where the row would have changed so without the event. What the event itself gives or takes
    // there is given by another item than the definition alone would have it, or by one with other
    // content, and is to be listed.
    const gained = (field: string): IntervalSet => {
      if (met === undefined) return [];
      const all = canonical([
        ...(values ?? []),
        ...(empties?.(field) ?? []),
        ...(lost?.(field) ?? []),
      ]);
      if (all.length === 0) return all;
      return minus(
        meet(all, givenAlike(met.settled, settled, field)),
        canonical(renewed.filter((c) => c.field === field).map((c) => c.valid ?? WHOLE)),
      );
    };
    const settledChanges = withoutAddedFields({ settled, changes: settling }, row.addedSince);
    // A deletion D' confirmed after this event touches the row (only in a replay from empty
    // storage, ./apply.ts `clearedLater`): what this event recorded may rest on what D' removed, so
    // the row is not held to it; it settles as the replay gives it. D' lists a contribution block
    // of this row, so it touches it from a write before this event: its stretch [o', c') covers
    // this event's operation, its tombstone removes every cell this event opens or closes here,
    // and its confirmation, after this one, settles the row again (its source table rows, its
    // business rows, its count).
    if (row.clearedLater) {
      changes.push(...settledChanges);
      continue;
    }
    // An earlier deletion's restatement on the row cleared ahead (`staleBefore`): the row before this
    // event is not the one it first met, so the two checks comparing before with after are not made:
    // that a row touched and not listed does not change (just below; whether it is settled anew is
    // told as when the event was first applied), and that outside the stretches listed each piece
    // keeps its giver (further below). What the result lists, its gaps and its outcome are held as
    // ever.
    if (result === undefined) {
      // Touched, not listed: the row must settle to the cells it has. The one exception is an event
      // or timeless row that did not exist before and does not after (revoked, its fields' values
      // kept): what it keeps is not what the results speak of (§5.9 «Which to list»); it is settled as the
      // source table leaves it, unchecked. A row gone without being listed is not this.
      const exists = isState ? settled.rows.length > 0 : settled.rows.some((x) => !x.revoked);
      const cells = settledChanges.find((c) => c.kind === "cells");
      // An empty cell no item gives says nothing (`movedOutside`): the one a switch left open under
      // its constant (./rebuild.ts, `withoutEmpty`), which settling anew does without, and the ones
      // it did not open where a field made optional gave the row a value, which settling anew opens.
      const says = (field: string, from: string | null, opened: Seq) =>
        !row.openCells.some(
          (x) =>
            x.field === field &&
            x.valid_from === from &&
            x.rec_from === opened &&
            x.src === null &&
            !x.no_value &&
            !x.revoked,
        );
      const opens = cells?.kind === "cells" ? cells.rows : [];
      const closes = cells?.kind === "cells" ? cells.close : [];
      const changed =
        cells?.kind === "cells" &&
        (opens.some((x) =>
          ["src_event", "no_value", "revoked"].some(
            (c) => (x[cells.columns.indexOf(c)] ?? null) !== null,
          ),
        ) ||
          closes.some((c) => says(c.field, c.valid_from, c.rec_from)));
      const gone = !isState && !exists && row.count === 0;
      // Only what a definition later than its cells gives it may change, and is settled now, as a
      // replay in which the write is already cleared settles it.
      const byDefinitionAlone = () => {
        if (renewed.length > 0) return false;
        const by = new Map(
          [...settled.cells, ...row.openCells].map((c) => [c.field, [] as IntervalSet]),
        );
        for (const f of by.keys()) by.set(f, gained(f));
        return (
          [...by.values()].some((x) => x.length > 0) &&
          movedOutside(row, settled, (f) => by.get(f) ?? [], true) === undefined
        );
      };
      if (!row.staleBefore && !gone && changed && !byDefinitionAlone())
        throw new RowChangesUnlisted(seq, `${row.rowId} changes but the deletion does not list it`);
      if (gone || changed || opens.length > 0) changes.push(...settledChanges);
      continue;
    }
    changes.push(...settledChanges);
    // Held to the result: each stretch listed, the gaps, whether it exists. An empty stretch a
    // no-value item gives is written with no source (09 §5.9: `value: null`, `sources: []`), never
    // as carried from that item, which would read as an explicit clearing it made.
    const noValueGivers = new Set(
      items.filter((x) => x.content.kind === "no_value").map((x) => key(x.event, x.target, x.k)),
    );
    const constantGivers = new Map(
      (row.constants ?? []).map((c) => [key(c.event, c.field, c.k), `${c.sv}/${c.field}`]),
    );
    for (const s of result.stretches) {
      const found = runs(settled.cells, s.field).find(
        (x) =>
          ivKey([x.valid]) === ivKey(s.valid) &&
          same(x.value, s.value) &&
          (s.constant !== undefined
            ? x.by !== null && constantGivers.get(x.by) === s.constant
            : s.carried === undefined
              ? s.value === null
              : x.by === s.carried && !noValueGivers.has(x.by)),
      );
      if (found === undefined)
        throw inconsistent(
          seq,
          `${row.rowId} ${s.field} on ${ivKey(s.valid)}: the result is not what the row settles to`,
        );
    }
    // And the other way (§5.9 "A segment that is not listed stays as it is"): outside every
    // stretch listed of a field and outside the result's gaps, each piece of the field is given by
    // the same item (or by none, with or without saying the entity has no value) before and after.
    // By pieces, not by cells: a field's cells are cut where the row's segments are, which other
    // fields move. A value changing with its giver the same is a restated item's, and so listed. An
    // event or timeless row that does not exist once settled has its fields' values kept but not
    // spoken of: not looked at. Not on a row cleared ahead (above).
    const existsNow = isState ? settled.rows.length > 0 : settled.rows.some((x) => !x.revoked);
    if (!row.staleBefore && (isState || existsNow)) {
      const moved = movedOutside(row, settled, (f) => [
        ...result.stretches.filter((x) => x.field === f).flatMap((x) => x.valid),
        ...(result.gaps ?? []),
        ...gained(f),
      ]);
      if (moved !== undefined)
        throw new RowChangesUnlisted(seq, `${row.rowId}: ${moved} but is not listed`);
    }
    if (isState) {
      const has = canonical(settled.rows.flatMap((x) => (x.valid === undefined ? [] : [x.valid])));
      const gaps = complement(has);
      if (ivKey(gaps) !== ivKey(result.gaps ?? []))
        throw inconsistent(seq, `${row.rowId}: its gaps are not the result's`);
    }
    const exists = isState ? settled.rows.length > 0 : settled.rows.some((x) => !x.revoked);
    // `deleted`: it existed before and does not now (§5.9); any other outcome may be of a row not
    // existing before or after (a revoked row whose giver changed is `sources_changed`).
    if (result.outcome === "deleted" && exists)
      throw inconsistent(seq, `${row.rowId}: outcome deleted but it exists`);
  }
  // The first creations (`recreated/<k>`).
  const rowOfEvent = new Map<Seq, DeletionRow>();
  for (const row of input.rows) for (const e of row.events) rowOfEvent.set(e.seq, row);
  const created = new Set<string>();
  for (const [p, v] of Object.entries(present)) {
    if (!/^recreated\/\d+$/.test(p)) continue;
    const b = v as Obj;
    const row = rowOfEvent.get(b["event"] as Seq);
    if (row === undefined) throw inconsistent(seq, `${p}: no row the deletion touches`);
    if (b["created"] === true) {
      created.add(row.rowId);
      changes.push({
        kind: "row_origin",
        row_id: row.rowId,
        table_id: row.table.id,
        seq: b["event"] as Seq,
      });
      // The key from the blocks of the write that creates it now (03-deletion «First-creation mark»).
      if (keyedTable(row.table))
        changes.push({ kind: "entity_key", table: row.table, entity: row.rowId });
    }
  }
  for (const [p, v] of Object.entries(present)) {
    if (!/^recreated\/\d+$/.test(p)) continue;
    const b = v as Obj;
    const row = rowOfEvent.get(b["event"] as Seq) as DeletionRow;
    if (b["created"] === false && row.origin === b["event"] && !created.has(row.rowId))
      changes.push({ kind: "row_origin_drop", row_id: row.rowId });
  }
  return changes;
}

/** Whether a cell says something: an empty one no item gives does not (`giverOf`). */
const speaks = (c: Cell | OpenCell) =>
  "src" in c
    ? c.src !== null || c.no_value || c.revoked
    : c.by !== null || c.noValue === true || c.revoked === true;

/**
 * Row `row`, read as a cancellation of no deletion reads it (./from-log.ts), as the log gives it:
 * its items from its events' blocks and the restatements in force, never from the source table.
 * `by`: the definition it was settled by last, at operation `op` of intent `intent`. `damaged`: its
 * open cells are not what the log gives, by that definition or another they may be settled by
 * (`before`): empty cells no item gives aside. The row count is left as it is: what was lost of the
 * row was not taken off it. `short`: its business table has another number of rows of it than the
 * log gives.
 */
export function planRowFromLog(
  seq: Seq,
  row: DeletionRow,
  listed: ReadonlySet<string>,
  last: { readonly by: CompiledBaseTable; readonly op: Seq; readonly intent: string },
): { readonly damaged: boolean; readonly short: boolean; readonly changes: readonly Change[] } {
  const after = itemsAfter(seq, row, new Map(), listed);
  const items = registered(row, after.items);
  const by = (t: CompiledBaseTable) =>
    settleRowChanges(
      t,
      row.rowId,
      items,
      row.openCells,
      row.count,
      last.op,
      last.intent,
      new Set(),
      new Set(),
      row.openValues,
    );
  const open = row.openCells.filter(speaks).map(cellKey).sort().join();
  const isOpen = (t: CompiledBaseTable) =>
    by(t).settled.cells.filter(speaks).map(cellKey).sort().join() === open;
  const may = [last.by, row.table, ...askingOtherwise(row.before ?? [], row.table)];
  const changes: Change[] = [
    {
      kind: "base_sources_row",
      row_id: row.rowId,
      columns: BASE_SOURCE_COLUMNS,
      rows: items.flatMap((x) => after.rows(x, regsJson(x.reverted))),
    },
    ...withoutAddedFields(by(last.by), row.addedSince).filter((c) => c.kind !== "counts_add"),
  ];
  const settledBy = may.filter(isOpen);
  const miscounts = (t: CompiledBaseTable) => by(t).changes.some((c) => c.kind === "counts_add");
  return {
    damaged: settledBy.length === 0,
    short: (settledBy.length === 0 ? [last.by] : settledBy).every(miscounts),
    changes,
  };
}

/**
 * The open cells row `row`, read as for `planRowFromLog`, has by definition `t`, by `cellKey`, each
 * with its value in canonical form.
 */
export function cellsFromLog(
  seq: Seq,
  row: DeletionRow,
  listed: ReadonlySet<string>,
  t: CompiledBaseTable,
): Map<string, string> {
  const items = registered(row, itemsAfter(seq, row, new Map(), listed).items);
  const { settled } = settleRowChanges(
    t,
    row.rowId,
    items,
    [],
    row.count,
    seq,
    "",
    new Set(),
    new Set(),
    undefined,
  );
  return new Map(
    settled.cells.map((c) => [cellKey(c), canonicalize((c.value ?? null) as JsonValue)]),
  );
}

/** The complement of sorted, disjoint intervals over the whole time. */
function complement(has: IntervalSet): IntervalSet {
  const out: Interval[] = [];
  let at: string | null = null;
  let started = false;
  for (const x of has) {
    if (!started) {
      if (x.from !== null) out.push({ from: null, to: x.from } as Interval);
    } else if (at !== x.from) out.push({ from: at, to: x.from } as Interval);
    started = true;
    at = x.to;
    if (at === null) return out;
  }
  if (!started) return [WHOLE];
  out.push({ from: at, to: null } as Interval);
  return out;
}

/** What a whole slot's tombstone reads: the slot's tables, every version's, and how to drop them. */
export interface SlotTombstoneInput {
  /** Every table ID the slot's compiled versions hold; none when the slot is not there. */
  readonly tables: readonly string[];
  /** `DROP TABLE IF EXISTS` of each of their physical tables. */
  readonly drops: readonly string[];
}

/**
 * The changes of a whole slot's tombstone (09 §5.9 «Deleting a whole slot»): everything of the slot in the
 * materialized state and its physical tables gone; left are the tenant-level four: this deletion's
 * row (executed), a row for each deletion it lists (in the state listed, closed by it), the slot
 * ID as used, and the numbers it used as the floor. All it needs is in its own metadata. Its
 * blocks are cleared here too, in the log (`clearSlotBlocks`): every source of a tombstone (the
 * expiry, a restore's backfill, an import's placeholder) comes through apply. Pure.
 */
export function planSlotTombstone(
  seq: Seq,
  slot: string | undefined,
  present: Obj,
  input: SlotTombstoneInput,
): Change[] {
  if (slot === undefined)
    throw new ApplyError("inconsistent", seq, "a whole slot's tombstone in no slot");
  const t = present["target"] as Obj;
  const confirmed = present["confirmed"] as Obj;
  const ids = present["max_ids"] as Obj;
  const deletion = t["deletion"] as string;
  const listed = Object.keys(present)
    .filter((p) => /^deletions\/\d+$/.test(p))
    .sort((a, b) => Number(a.slice(10)) - Number(b.slice(10)))
    .map((p) => present[p] as Obj);
  return [
    {
      kind: "slot_purge",
      slot,
      deletion,
      tables: input.tables,
      upto: t["upto"] as Seq,
      confirmed_seq: confirmed["seq"] as Seq,
      due_at: confirmed["due_at"] as string,
    },
    { kind: "slot_blocks_clear", slot, upto: t["upto"] as Seq, by: seq },
    { kind: "drop", statements: [...input.drops] },
    {
      kind: "deletion_close",
      id: deletion,
      deletion_kind: "slot",
      state: "executed",
      due_at: confirmed["due_at"] as string,
      confirmed_seq: confirmed["seq"] as Seq,
      slot_id: slot,
      closed_by: null,
    },
    ...listed.map(
      (d): Change => ({
        kind: "deletion_close",
        id: d["deletion"] as string,
        deletion_kind: d["kind"] as string,
        state: d["state"] as "executed" | "cancelled",
        due_at: d["due_at"] as string,
        confirmed_seq: d["seq"] as Seq,
        slot_id: slot,
        closed_by: deletion,
      }),
    ),
    {
      kind: "deleted_slot",
      slot,
      max_table: (ids["table"] as string | null) ?? null,
      max_rule: (ids["rule"] as string | null) ?? null,
    },
  ];
}
