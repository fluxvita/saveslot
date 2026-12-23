// `catalog` (docs/zh-CN/spec/04-contract.md §10 `catalog`; 04-contract-types.md §4.2), its three
// levels within the visible range:
// - `list`: the slots and their tables, paged by table;
// - `table`: 1–10 tables, their definitions: time type, keys, field types, units, bounds,
//   precision, a derived table's rule;
// - `schema`: a slot's whole schema document, IDs, `base_version` and the inferences filled in
//   (./documents.ts), and the slot's policy in effect; with `draft`, the document the slot would
//   have once switched to that draft, on the version it holds on (./documents.ts). Either only
//   with every table of the slot in range.
// At `list`, each slot's hints (./hints.ts): common values, the latest record, the order of
// magnitude of rows, from its data when read; no row versions, so the read record is as without.
// Not in this version: the value examples of the fields and `described_by` (P2), migration status
// (no migrations yet). A table has its profile (./profile.ts). Aliases
// (07 «Schema document format · Aliases») are given where a table or field has them: `list` the tables',
// `table` the tables' and the fields', `schema` in the document as submitted. They are not names.
// The read is recorded (`operation: catalog`), counting as reading the `sv` of each slot it shows
// (04-contract §2 «What counts as having read sv»).

import type {
  CompiledBaseField,
  CompiledDerivedTable,
  CompiledPrecision,
  CompiledTable,
  DraftId,
  FieldType,
  Instant,
  Label,
  PolicyBlock,
  PrincipalId,
  RefTarget,
  SlotId,
  TableId,
  TimeDependency,
  UndoRevokeOthers,
  UserSessionOnlyEntry,
} from "@fluxvita/saveslot-contract-core";
import { canonicalize, isId, SELFCHECK_TASK } from "@fluxvita/saveslot-contract-core";
import type { ReadEntry, ReadId } from "../audit/index.ts";
import { fold, get, has, isDenseArray, isObj, keysOf, type Obj } from "../request/index.ts";
import type { ReadTx } from "../store/ports.ts";
import { draftDocument, ruleTextsOf, slotDocument } from "./documents.ts";
import {
  HINTS_LATER,
  HINTS_WORK_MAX,
  type HintsWork,
  hintStamps,
  hintsLength,
  PAGE_HINTS_MAX,
  type SlotHints,
  slotHints,
} from "./hints.ts";
import { taskOf } from "./history.ts";
import { digest, pageAfter, positionOf } from "./page.ts";
import { openItemCounts } from "./pending.ts";
import { profileOf, SCALE_BOUNDS, type ScaleBounds, type TableProfile } from "./profile.ts";
import { type KeySpec, rangeOf } from "./rows.ts";
import { logPosition, reachOf, restoreCount } from "./select.ts";
import {
  type NamedTable,
  resolveTableAt,
  type Visibility,
  type VisibleSlot,
  visibleSlots,
  wholeSlot,
} from "./slots.ts";
import { actors } from "./timeline.ts";
import { type Actor, invalid, ReadError, type ReadWarning } from "./types.ts";

export interface CatalogInput {
  readonly actor: PrincipalId;
  readonly task: string | null;
  readonly now: Instant;
  readonly visibility: Visibility;
  readonly params: unknown;
  readonly read: ReadId;
  /** The lines of the scale hint; the ones the kernel ships when not given (./profile.ts). */
  readonly scaleBounds?: ScaleBounds;
  /**
   * What is left of the call's tables to work out for the hints (./hints.ts), shared by every
   * reading of one call (a read cut by its fit runs again); a count of its own when not given.
   */
  readonly work?: HintsWork;
}

export interface CatalogListResult {
  readonly level: "list";
  readonly total: number;
  readonly next_position?: string;
  /** Slots on this page given no hints: past the page's limit, or tables left to work out (./hints.ts). */
  readonly hints_omitted?: number;
  readonly slots: readonly {
    readonly slot: string;
    readonly slot_id: SlotId;
    readonly sv: number;
    readonly timezone: string;
    /** The slot's description (04-contract-types `CatalogList`); absent when it has none. */
    readonly description?: string;
    /** Worked out when read from the slot's data (./hints.ts); absent: no rows, not its first page, over the limit, or not worked out yet. */
    readonly hints?: SlotHints;
    /** With `counts: true` only: its rows and its pending items (`slotCounts`). */
    readonly counts?: { readonly rows: number; readonly pending: number };
    readonly tables: readonly {
      readonly table: string;
      readonly table_id: TableId;
      readonly kind: "base" | "derived" | "linked";
      readonly description: string;
      readonly aliases?: readonly string[];
    }[];
  }[];
}

/**
 * What the provider of a linked table tells of its rows for `catalog` (02 «Calls and shapes», `catalog`;
 * linked-tables decision §3): hints, not data, the earliest and latest business time as UTC
 * instants; or that it cannot tell them now (not configured, not reached in time, too old, or at
 * fault).
 */
export type LinkedCatalogFacts =
  | { readonly rows?: number; readonly earliest?: string; readonly latest?: string }
  | { readonly unavailable: true };

export interface CatalogTable {
  readonly table: string;
  readonly slot: string;
  readonly sv: number;
  readonly timezone: string;
  readonly table_id: TableId;
  readonly kind: "base" | "derived" | "linked";
  readonly description: string;
  readonly aliases?: readonly string[];
  /**
   * A linked table: the provider its rows are read from, and what it tells of them for `catalog`
   * (ops/read.ts asks it after the read): hints, or that it cannot tell them now.
   */
  readonly link?: {
    readonly provider: string;
    readonly facts?: LinkedCatalogFacts;
  };
  readonly time?:
    | { readonly type: "none" }
    | { readonly type: "event"; readonly field: string }
    | { readonly type: "state"; readonly granularity: "date" | "instant" };
  readonly entity_key?: readonly string[];
  readonly external_key?: readonly string[];
  readonly duplicate_keys?: readonly (readonly string[])[];
  readonly together?: readonly (readonly string[])[];
  readonly fields: readonly CatalogField[];
  readonly rule?: {
    readonly id: string;
    readonly version: number;
    readonly sql: string;
    readonly time_dependency: TimeDependency;
    readonly depends_on: readonly string[];
  };
  readonly profile?: TableProfile;
}

/** One field of a catalog table (04-contract-types §4.2 `CatalogField`). */
export interface CatalogField {
  readonly name: string;
  readonly type: FieldType;
  readonly description: string;
  readonly aliases?: readonly string[];
  readonly required?: true;
  readonly unit?: string;
  readonly min?: string;
  readonly max?: string;
  readonly values?: readonly string[];
  readonly ref?: { readonly table: string; readonly target: RefTarget };
  readonly precision?: CompiledPrecision;
}

/** A slot's policy in effect (04-contract-types §8.2 `SlotPolicy`), names for IDs. */
export interface SlotPolicy
  extends Pick<PolicyBlock, "policy_version" | "effective_value_rule" | "rank" | "auto_apply"> {
  readonly slot: string;
  /** A policy without the key is `apply` (09 §5.4). */
  readonly undo_revoke_others: UndoRevokeOthers;
  readonly high_impact?: readonly Obj[];
  /** Left out when empty; in this version only a `schema_change` item's `confirm` (09 §5.4). */
  readonly user_session_only?: readonly [UserSessionOnlyEntry];
  readonly set_by: Actor;
  readonly set_at: string;
  readonly seq: number;
}

export interface CatalogTablesResult {
  readonly level: "table";
  readonly tables: readonly CatalogTable[];
  /** 04-contract-types §7; here, `renamed` for a table named by a former name. */
  readonly warnings?: readonly ReadWarning[];
}

export interface CatalogSchemaResult {
  readonly level: "schema";
  readonly slot: string;
  /** With `draft`, the version the draft compiles to. */
  readonly sv: number;
  readonly draft?: DraftId;
  readonly document: Record<string, unknown>;
  readonly policy: SlotPolicy;
}

export type CatalogResult = CatalogListResult | CatalogTablesResult | CatalogSchemaResult;

const KEYS: Readonly<Record<string, readonly string[]>> = {
  list: ["level", "slot", "limit", "include_profiles", "counts", "position", "task"],
  table: ["level", "tables", "task"],
  schema: ["level", "slot", "draft", "task"],
};
const LIST_DEFAULT = 50;
const LIST_MAX = 200;
const MAX_TABLES = 10;
const DRAFT_ID = /^d_[0-9A-HJKMNP-TV-Z]{16}$/;

/**
 * A slot given by the caller, by name or ID, within the visible range; `not_found` (`slot`)
 * otherwise. A string of the shape of a slot ID is one, never a name (04-contract «slot»), but
 * where the operation takes a name only (`byName`: `policy.get`, as `policy.set`).
 */
function slotNamed(v: unknown, slots: readonly VisibleSlot[], byName = false): VisibleSlot {
  if (typeof v !== "string" || v === "") throw invalid("malformed", "slot");
  const s =
    !byName && isId("slot", v)
      ? slots.find((x) => x.slot === v)
      : slots.find((x) => fold(x.name) === fold(v));
  if (s === undefined)
    throw new ReadError("not_found", "no such slot", { reason: "slot", param: "slot" });
  return s;
}

/** Whether a table or field has aliases to give (none when absent or empty). */
const hasAliases = (x: {
  readonly aliases?: readonly string[];
}): x is { readonly aliases: readonly string[] } => x.aliases !== undefined && x.aliases.length > 0;

/** `{ label }`, a copy, when the table or field has a display name (07 «Display names»). */
const withLabel = (x: { readonly label?: Label }): { label?: Label } =>
  x.label !== undefined ? { label: { ...x.label } } : {};

/** A table's definition, names for IDs (04-contract-types §4.2 `CatalogTables`). */
function tableOf(slot: VisibleSlot, t: CompiledTable, sql: string | undefined): CatalogTable {
  const all = slot.compiled.tables;
  const name = (tableId: string, fieldId: string) =>
    all.find((x) => x.id === tableId)?.fields.find((f) => f.id === fieldId)?.name ?? fieldId;
  const own = (fieldId: string) => name(t.id, fieldId);
  const field = (f: CompiledTable["fields"][number]): CatalogField => {
    const b = f as CompiledBaseField & {
      required?: true;
      min?: string;
      max?: string;
      values?: readonly string[];
    };
    return {
      name: f.name,
      type: f.type,
      description: f.description,
      ...(hasAliases(f) ? { aliases: [...f.aliases] } : {}),
      ...withLabel(f),
      ...(b.required === true ? { required: true } : {}),
      ...("unit" in f ? { unit: f.unit.code } : {}),
      ...(b.min !== undefined ? { min: b.min } : {}),
      ...(b.max !== undefined ? { max: b.max } : {}),
      ...(b.values !== undefined ? { values: [...b.values] } : {}),
      ...("ref" in b && b.ref !== undefined
        ? {
            ref: {
              table: all.find((x) => x.id === b.ref.table)?.name ?? b.ref.table,
              target: b.ref.target,
            },
          }
        : {}),
      ...("precision" in f
        ? { precision: { scale: f.precision.scale, rounding: f.precision.rounding } }
        : {}),
    };
  };
  const base = {
    table: t.name,
    slot: slot.name,
    sv: slot.sv,
    timezone: slot.timezone,
    table_id: t.id as TableId,
    kind: t.kind,
    description: t.description,
    ...(hasAliases(t) ? { aliases: [...t.aliases] } : {}),
    ...withLabel(t),
    fields: t.fields.map(field),
  };
  if (t.kind === "derived") {
    const r = (t as CompiledDerivedTable).rule;
    return {
      ...base,
      rule: {
        id: r.id,
        version: r.version,
        sql: sql ?? r.sql,
        time_dependency: r.time_dependency,
        depends_on: r.depends_on.map(
          (d) => `${all.find((x) => x.id === d.table)?.name ?? d.table}.${name(d.table, d.field)}`,
        ),
      },
    };
  }
  if (t.kind === "linked") {
    // Its definition, and the provider it is read from; what must be fetched from the provider
    // (rows, the time it covers) is asked once for the whole catalog, after this read (ops/read.ts).
    return {
      ...base,
      link: { provider: t.link.provider },
      time:
        t.time.type === "event"
          ? { type: "event" as const, field: own(t.time.field) }
          : { type: "none" as const },
    };
  }
  const time =
    t.time.type === "event"
      ? { type: "event" as const, field: own(t.time.field) }
      : t.time.type === "state"
        ? { type: "state" as const, granularity: t.time.granularity }
        : { type: "none" as const };
  return {
    ...base,
    time,
    ...(t.entity_key !== undefined ? { entity_key: t.entity_key.map(own) } : {}),
    ...(t.external_key !== undefined ? { external_key: t.external_key.map(own) } : {}),
    ...(t.duplicate_keys !== undefined
      ? { duplicate_keys: t.duplicate_keys.map((k) => k.map(own)) }
      : {}),
    ...(t.together !== undefined ? { together: t.together.map((k) => k.map(own)) } : {}),
  };
}

/**
 * Each slot's counts at the list level with `counts: true`: `rows`, the sum of the `profile.rows`
 * of its base tables the caller sees, counted by the table level's own count (./profile.ts; derived
 * and linked tables not counted); `pending`, the open items the caller sees, as `pending`'s default
 * list counts them (./pending.ts). Over all of the slot's visible tables, on every page it is on.
 * A table whose profile the page has worked out (`profiles`) is not counted again.
 */
async function slotCounts(
  tx: ReadTx,
  slots: readonly VisibleSlot[],
  bounds: ScaleBounds,
  profiles: ReadonlyMap<string, TableProfile>,
): Promise<Map<VisibleSlot, { rows: number; pending: number }>> {
  const pending = await openItemCounts(tx, slots);
  const out = new Map<VisibleSlot, { rows: number; pending: number }>();
  for (const s of slots) {
    let rows = 0;
    for (const t of s.tables) {
      if (t.kind !== "base") continue;
      rows += (profiles.get(t.id) ?? (await profileOf(tx, t, bounds)))?.rows ?? 0;
    }
    out.set(s, { rows, pending: pending.get(s.slot) ?? 0 });
  }
  return out;
}

/** The slot's policy in effect (04-contract-types §8.2), names for IDs. */
async function policyOf(tx: ReadTx, slot: VisibleSlot): Promise<SlotPolicy> {
  const r = await tx.query<{ seq: unknown; at: string; actor: string; body: string | null }>(
    `SELECT e.seq, e.at, e.actor, c.body FROM slots s
     JOIN log_events e ON e.seq = s.policy_seq
     JOIN log_content c ON c.seq = e.seq AND c.path = 'policy'
     WHERE s.id = $1`,
    [slot.slot],
  );
  const [row] = r.rows;
  if (row === undefined || row.body === null)
    throw new ReadError("internal", "the slot's policy is missing");
  const p = JSON.parse(row.body) as PolicyBlock & Record<string, unknown>;
  const actor = (await actors(tx, [row.actor])).get(row.actor) as Actor;
  const op = await tx.query<{ op: unknown }>("SELECT op FROM log_events WHERE seq = $1", [
    Number(row.seq),
  ]);
  const tableName = (id: unknown) => slot.compiled.tables.find((x) => x.id === id)?.name ?? id;
  const high = Array.isArray(p["high_impact"]) ? (p["high_impact"] as Obj[]) : [];
  const only = Array.isArray(p["user_session_only"]) ? (p["user_session_only"] as unknown[]) : [];
  return {
    slot: slot.name,
    policy_version: p.policy_version,
    effective_value_rule: p.effective_value_rule,
    rank: p.rank,
    auto_apply: p.auto_apply,
    undo_revoke_others: p.undo_revoke_others ?? "apply",
    ...(high.length > 0
      ? { high_impact: high.map((h) => ({ ...h, table: tableName(get(h, "table")) })) }
      : {}),
    ...(only.length > 0 ? { user_session_only: only as unknown as [UserSessionOnlyEntry] } : {}),
    set_by: actor,
    set_at: row.at,
    seq: Number(op.rows[0]?.op ?? row.seq),
  };
}

/**
 * `policy.get` (04-contract «policy.get», 04-contract-types §8.2): the policy in effect of one slot
 * the caller sees; `not_found` (`slot`) otherwise. Any credential with `saveslot.read` may call it.
 * No read record: what it gives is configuration, not a table's data (§8.3 lists what is recorded).
 */
export async function policyGetInTx(
  tx: ReadTx,
  input: { readonly visibility: Visibility; readonly params: unknown },
): Promise<SlotPolicy> {
  const params = input.params;
  if (!isObj(params)) throw invalid("malformed", "");
  for (const k of keysOf(params)) if (k !== "slot" && k !== "task") throw invalid("malformed", k);
  if (!has(params, "slot")) throw invalid("missing", "slot");
  const slot = slotNamed(get(params, "slot"), await visibleSlots(tx, input.visibility), true);
  return policyOf(tx, slot);
}

export async function catalogInTx(
  tx: ReadTx,
  input: CatalogInput,
): Promise<{ readonly result: CatalogResult; readonly entry: ReadEntry }> {
  const params = input.params;
  if (!isObj(params)) throw invalid("malformed", "");
  const level = has(params, "level") ? get(params, "level") : "list";
  if (level !== "list" && level !== "table" && level !== "schema")
    throw invalid("malformed", "level");
  const allowed = new Set(KEYS[level]);
  for (const k of keysOf(params)) if (!allowed.has(k)) throw invalid("malformed", k);
  const task = taskOf(params, input.task);
  const slots = await visibleSlots(tx, input.visibility);
  const latest = await logPosition(tx);
  const restore = await restoreCount(tx);
  let result: CatalogResult;
  let shown: VisibleSlot[];
  let tableIds: TableId[] = [];
  let draft: DraftId | undefined;

  if (level === "list") {
    const only = has(params, "slot") ? [slotNamed(get(params, "slot"), slots)] : slots;
    const ordered = [...only].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    const items = ordered.flatMap((s) =>
      s.tables.map((t, i) => ({ item: { s, t }, keys: [s.name, i] as (string | number)[] })),
    );
    let limit = LIST_DEFAULT;
    if (has(params, "limit")) {
      const v = get(params, "limit");
      if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > LIST_MAX)
        throw invalid("malformed", "limit");
      limit = v;
    }
    const specs: KeySpec[] = [
      { type: "text", dir: "asc" },
      { type: "count", dir: "asc" },
    ];
    const identity = digest({
      level,
      slot: has(params, "slot") ? (only[0] as VisibleSlot).slot : null,
    });
    const position = await positionOf(tx, params, {
      identity,
      specs,
      restoreCount: restore,
      range: rangeOf(input.visibility),
      latest,
      reach: reachOf(
        input.visibility,
        has(params, "slot") ? [(only[0] as VisibleSlot).slot] : undefined,
      ),
    });
    const { page, next } = pageAfter(items, {
      specs,
      identity,
      position,
      seq: position?.seq ?? latest,
      at: position?.at ?? input.now,
      restoreCount: restore,
      range: rangeOf(input.visibility),
      limit,
    });
    // Each table of the page with its profile, as `table` gives it (04-contract §10 «`catalog`»):
    // none for a linked table (its rows are its provider's) or a derived table computed when read.
    const withProfiles = has(params, "include_profiles") ? get(params, "include_profiles") : false;
    if (typeof withProfiles !== "boolean") throw invalid("malformed", "include_profiles");
    const profiles = new Map<string, TableProfile>();
    if (withProfiles)
      for (const { t } of page) {
        if (t.kind === "linked") continue;
        const p = await profileOf(tx, t, input.scaleBounds ?? SCALE_BOUNDS);
        if (p !== undefined) profiles.set(t.id, p);
      }
    const bySlot = new Map<VisibleSlot, CompiledTable[]>();
    for (const { s, t } of page) bySlot.set(s, [...(bySlot.get(s) ?? []), t]);
    shown = [...bySlot.keys()];
    const withCounts = has(params, "counts") ? get(params, "counts") : false;
    if (typeof withCounts !== "boolean") throw invalid("malformed", "counts");
    const counts = withCounts
      ? await slotCounts(tx, shown, input.scaleBounds ?? SCALE_BOUNDS, profiles)
      : new Map<VisibleSlot, { rows: number; pending: number }>();
    // Hints (04-contract §10 `catalog` «Hints at the list level»): over all of a slot's visible base tables,
    // on the first page where it appears (its first table is on it), slot by slot in the page's
    // order until the page's limit; the slots after are counted in `hints_omitted`. At most
    // `HINTS_WORK_MAX` tables not kept are worked out in this call; a slot with one left over is
    // counted in `hints_omitted` too, and later calls work out the rest.
    const hints = new Map<VisibleSlot, SlotHints>();
    const work = input.work ?? { left: HINTS_WORK_MAX };
    let hintsOmitted = 0;
    let full = false;
    let used = 0;
    const firstHere = (s: VisibleSlot) => {
      const first = s.tables[0];
      return first !== undefined && (bySlot.get(s) ?? []).includes(first);
    };
    // What each slot's kept hints are keyed by (./hints.ts), read in one statement.
    const stamps = await hintStamps(
      tx,
      shown.filter(firstHere).map((s) => s.slot),
    );
    for (const s of shown) {
      if (!firstHere(s)) continue;
      if (full) {
        hintsOmitted++;
        continue;
      }
      const h = await slotHints(tx, s, input.now, stamps, work);
      if (h === undefined) continue;
      if (h === HINTS_LATER) {
        hintsOmitted++;
        continue;
      }
      if (used + hintsLength(h) > PAGE_HINTS_MAX) {
        full = true;
        hintsOmitted++;
        continue;
      }
      used += hintsLength(h);
      hints.set(s, h);
    }
    tableIds = page.map((x) => x.t.id as TableId);
    result = {
      level,
      total: items.length,
      ...(next !== undefined ? { next_position: next } : {}),
      ...(hintsOmitted > 0 ? { hints_omitted: hintsOmitted } : {}),
      slots: [...bySlot].map(([s, ts]) => {
        const h = hints.get(s);
        const c = counts.get(s);
        return {
          slot: s.name,
          slot_id: s.slot,
          sv: s.sv,
          timezone: s.timezone,
          ...(s.compiled.description !== undefined ? { description: s.compiled.description } : {}),
          ...(h !== undefined ? { hints: h } : {}),
          ...(c !== undefined ? { counts: c } : {}),
          tables: ts.map((t) => {
            const profile = profiles.get(t.id);
            return {
              table: t.name,
              table_id: t.id as TableId,
              kind: t.kind,
              description: t.description,
              ...(hasAliases(t) ? { aliases: [...t.aliases] } : {}),
              ...withLabel(t),
              ...(profile !== undefined ? { profile } : {}),
            };
          }),
        };
      }),
    };
  } else if (level === "table") {
    if (!has(params, "tables")) throw invalid("missing", "tables");
    const v = get(params, "tables");
    if (!isDenseArray(v) || v.length === 0 || v.length > MAX_TABLES)
      throw invalid("malformed", "tables");
    const named: NamedTable[] = [];
    for (const [i, x] of v.entries()) named.push(await resolveTableAt(tx, x, `tables/${i}`, slots));
    const seen = new Set<string>();
    named.forEach((n, i) => {
      if (seen.has(n.table.id)) throw invalid("malformed", `tables/${i}`);
      seen.add(n.table.id);
    });
    const texts = new Map<SlotId, Map<string, string>>();
    for (const n of named) {
      if (n.table.kind === "derived" && !texts.has(n.slot.slot)) {
        texts.set(n.slot.slot, await ruleTextsOf(tx, n.slot.slot));
      }
    }
    shown = [...new Set(named.map((n) => n.slot))];
    tableIds = named.map((n) => n.table.id as TableId);
    const tables: CatalogTable[] = [];
    for (const n of named) {
      const profile = await profileOf(tx, n.table, input.scaleBounds ?? SCALE_BOUNDS);
      tables.push({
        ...tableOf(n.slot, n.table, texts.get(n.slot.slot)?.get(n.table.id)),
        ...(profile !== undefined ? { profile } : {}),
      });
    }
    // Each table named by a former name, in the order asked (07-schema-evolution «How long an old name is still recognized»).
    const warnings: ReadWarning[] = named.flatMap((n) =>
      n.renamed === undefined ? [] : [{ code: "renamed" as const, ...n.renamed }],
    );
    result = { level, tables, ...(warnings.length > 0 ? { warnings } : {}) };
  } else {
    if (!has(params, "slot")) throw invalid("missing", "slot");
    const s = slotNamed(get(params, "slot"), slots);
    // A slot's schema document, its current one or a draft's, is the slot's schema as a whole:
    // given only with every table of it in range, else the slot is as not there (04-write-and-read
    // «Visible scope»). Not the visible tables only: a derived rule's text names the tables it reads.
    if (!wholeSlot(s))
      throw new ReadError("not_found", "no such slot", { reason: "slot", param: "slot" });
    shown = [s];
    if (has(params, "draft")) {
      const id = get(params, "draft");
      if (typeof id !== "string" || !DRAFT_ID.test(id)) throw invalid("malformed", "draft");
      draft = id as DraftId;
      const d = await draftDocument(tx, s, id);
      if (d === undefined)
        throw new ReadError("not_found", "no such draft", { reason: "draft", param: "draft" });
      result = {
        level,
        slot: s.name,
        sv: d.sv,
        draft: id as DraftId,
        document: d.document,
        policy: await policyOf(tx, s),
      };
    } else {
      result = {
        level,
        slot: s.name,
        sv: s.sv,
        // From the current version's definition: drafts list only what they change.
        document: await slotDocument(tx, s),
        policy: await policyOf(tx, s),
      };
    }
  }

  const [one] = shown;
  const entry: ReadEntry = {
    read: input.read,
    actor: input.actor,
    task,
    at: input.now,
    pos: latest as never,
    operation: "catalog",
    // The self-check of a newly issued connection: by the task alone, as reported (06-cli §3.2).
    ...(task === SELFCHECK_TASK ? { selfcheck: true as const } : {}),
    ...(shown.length === 1 && one !== undefined ? { slot: one.slot, sv: one.sv } : {}),
    // The level and the opaque IDs read, no names (04-write-and-read «What shape a read record keeps»).
    shape: canonicalize({
      level,
      slots: shown.map((x) => x.slot as string).sort(),
      tables: [...tableIds].sort(),
      ...(draft !== undefined ? { draft } : {}),
    }),
    rows: [],
    coarse: [],
    lastRead: shown.map((x) => ({
      kind: "sv" as const,
      target: x.slot,
      op: x.sv,
      restoreCount: 0,
    })),
  };
  return { result, entry };
}
