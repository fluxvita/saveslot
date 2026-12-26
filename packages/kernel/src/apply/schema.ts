// apply of slot policy and schema events: creating a slot (docs/zh-CN/spec/09-event-format.md §4.5,
// §5.4, §5.5, §7) and the physical tables of a version (02-architecture.md §8 «Storage format v1»).
//
// This phase applies the path that creates a slot: `schema.draft_submitted` (creates_slot) →
// `schema.compiled` (with `create_slot`) → `schema.confirmed` → `slot.policy_set` →
// `schema.switched` (no `from_version`, nothing rebuilt); and a draft changing a slot left pending:
// its `schema.compiled` (`pending`) takes its version number (a `schema_versions` row, pending),
// `schema.superseded` or `schema.rejected` gives it up (the row and number stay); a switch from an
// earlier version that rebuilds nothing (catalog-only changes, new tables), after an automatic
// change or a confirmation, moves the pointer. A migration begun (`schema.migration_started`) is
// recorded, nothing built; it must go to a version rebuilding a table and have an ID of its own.
// Switches rebuilding tables stop apply as not implemented, never skipped. So does a definition
// with a derived rule this version does not evaluate: its evaluation belongs to a later phase, and
// an empty table would leave the state silently behind the log. Derived tables get their physical
// tables here (./derived.ts). A table with an external key starts with no entries in the key index
// (`external_keys`); a switch clears the entries of a table whose key it drops or changes.
//
// Tables are only ever created here, from the compiled definition: never by hand.

import {
  type CompiledBaseField,
  type CompiledBaseTable,
  type CompiledDerivedTable,
  type CompiledSchema,
  type CompiledTable,
  canonicalize,
  type FieldId,
  type FieldValue,
  hasPhysicalTable,
  type JsonValue,
  type Seq,
} from "@fluxvita/saveslot-contract-core";
import { derivedLayout, evaluationRefusal } from "../rules/index.ts";
import { isKnownRsqlVersion } from "../rules/version.ts";
import { type TableMap, tableMapOf, tightenedOf } from "./convert.ts";
import { derivedTableDdl } from "./derived.ts";
import { indexAlignment, indexSet } from "./indexes.ts";
import { keyedTable } from "./key-fields.ts";
import { ApplyError, type Backfill, type Change } from "./model.ts";
import { fold } from "./names.ts";

type Obj = Readonly<Record<string, JsonValue>>;

const T = 'TEXT COLLATE "C"';

/** The SQL type of a field's column (03-data-model/11-restricted-sql.md «Types»). */
const COLUMN_TYPES: Readonly<Record<CompiledBaseField["type"], string>> = {
  text: T,
  enum: T,
  ref: T,
  integer: "BIGINT",
  decimal: "NUMERIC",
  quantity: "NUMERIC",
  boolean: "BOOLEAN",
  date: "DATE",
  zoned_datetime: "TIMESTAMPTZ",
};

/** A field's columns: `f_<field>`, and for a `zoned_datetime` its zone beside the instant. */
function fieldColumns(f: CompiledBaseField): string[] {
  const cols = [`"f_${f.id}" ${COLUMN_TYPES[f.type]}`];
  if (f.type === "zoned_datetime") cols.push(`"f_${f.id}__zone" ${T}`);
  return cols;
}

/**
 * The DDL of a base table's physical tables: the business table `t_<table>_v<n>` (current version)
 * and its version table `t_<table>_v<n>__ver` (one cell per field, business interval and record
 * interval). Names come from `physical.table`, which the event's shape check pins to
 * `t_<table>_v<since>`.
 *
 * Then the kernel's indexes on both (./indexes.ts `indexSet`).
 *
 * Not yet: the internal date column of a `zoned_datetime` field (with the time zone database
 * version in `meta`), which the read path adds.
 */
export function baseTableDdl(t: CompiledBaseTable): string {
  const name = t.physical.table;
  // The names go into SQL quoted, never escaped: they must be of this form. The parse of the
  // event checks it already; this is the second line, since the definition a switch builds from
  // is read back from storage.
  if (!/^t[1-9][0-9]{0,8}$/.test(t.id) || !new RegExp(`^t_${t.id}_v[1-9][0-9]{0,8}$`).test(name)) {
    throw new Error(`not a physical table name: ${JSON.stringify(name)}`);
  }
  for (const f of t.fields) {
    if (!/^f[1-9][0-9]{0,8}$/.test(f.id))
      throw new Error(`not a field ID: ${JSON.stringify(f.id)}`);
  }
  const fields = t.fields.flatMap(fieldColumns);
  const state = t.time.type === "state";
  const g = state ? (t.time.granularity === "date" ? "DATE" : "TIMESTAMPTZ") : "";
  const business = state
    ? [
        `entity_id ${T} NOT NULL`,
        `valid_from ${g} NOT NULL`,
        `valid_to ${g}`,
        ...fields,
        "PRIMARY KEY (entity_id, valid_from)",
      ]
    : [
        `row_id ${T} PRIMARY KEY`,
        "revoked BOOLEAN NOT NULL DEFAULT FALSE",
        ...fields,
        // Timeless tables: the row's latest version (its `ver`'s operation), for the default
        // order. Last and nullable, as the upgrade to format 6 adds it (`ADD COLUMN`).
        ...(t.time.type === "none" ? ["last_ver BIGINT"] : []),
      ];
  const version = [
    `row_id ${T} NOT NULL`, // row or entity ID
    `field_id ${T} NOT NULL`, // field ID, or 'existence'
    ...(state ? [`valid_from ${g} NOT NULL`, `valid_to ${g}`] : []),
    "rec_from BIGINT NOT NULL",
    "rec_to BIGINT",
    `intent ${T} NOT NULL`,
    "src_event BIGINT", // the contribution that gave the value: event, field, item
    `src_field ${T}`,
    "src_k INTEGER",
    "revoked BOOLEAN", // existence cells: the row is revoked (by a revoke)
    // State tables' field cells: the entity has no value on this stretch, and this cell names the
    // operation that left it so (a no-value write-back). Not set on a field merely empty where the
    // entity has a value (a clear, a field never written): 05-time «Intervals without a value».
    "no_value BOOLEAN",
    ...fields,
    `PRIMARY KEY (row_id, field_id, ${state ? "valid_from, " : ""}rec_from)`,
  ];
  return [
    `CREATE TABLE "${name}" (\n  ${business.join(",\n  ")}\n);`,
    `CREATE TABLE "${name}__ver" (\n  ${version.join(",\n  ")}\n);`,
    `CREATE INDEX "${name}__ver_row" ON "${name}__ver" (row_id, rec_from);`,
    ...indexSet(t).values(),
  ].join("\n");
}

/** What the catalog keeps of a table (02-architecture §8 `catalog`): its definition as compiled. */
const structureOf = (t: CompiledTable): string => {
  if (!hasPhysicalTable(t)) return canonicalize(t as unknown as JsonValue);
  const { physical: _, ...rest } = t;
  return canonicalize(rest as unknown as JsonValue);
};

/**
 * Stops on what a compiled definition holds that this phase does not apply: derived rules this
 * version does not evaluate. Returns the tables to build: not those built in an earlier version
 * (creating a slot builds every table).
 */
function admit(
  seq: Seq,
  c: CompiledSchema,
): { base: CompiledBaseTable[]; derived: CompiledDerivedTable[] } {
  if (!isKnownRsqlVersion(c.rsql)) {
    throw new ApplyError("unknown_version", seq, `unknown rsql version ${c.rsql}`);
  }
  const base: CompiledBaseTable[] = [];
  const derived: CompiledDerivedTable[] = [];
  for (const t of c.tables) {
    // A linked table has no physical table: nothing to build, ever.
    if (!hasPhysicalTable(t)) continue;
    // Built in an earlier version and kept: nothing to build.
    if ((t.physical.since ?? c.sv) !== c.sv) continue;
    if (t.kind === "derived") {
      let refusal: ReturnType<typeof evaluationRefusal>;
      try {
        refusal = evaluationRefusal(c, t.id);
      } catch (e) {
        // The definition's rule does not check against its own fields or tables: the event's
        // content, not a defect of the kernel.
        throw new ApplyError(
          "inconsistent",
          seq,
          `derived table ${t.id}: its rule does not check (${(e as Error).message})`,
        );
      }
      if (refusal !== undefined) {
        throw new ApplyError(
          "not_implemented",
          seq,
          `derived table ${t.id}: ${refusal.kind} is not evaluated yet`,
        );
      }
      derived.push(t);
      continue;
    }
    base.push(t);
  }
  return { base, derived };
}

/** The compiled definition a `schema.switched` switches to, read by the caller. */
export interface SwitchInput {
  /** `seq` of the `schema.compiled` event of the draft and version switched to. */
  readonly seq: Seq;
  readonly compiled: CompiledSchema;
  /** That event's `changes` (09 §5.5): what the draft changes, by IDs. */
  readonly changes?: readonly { readonly change: string; readonly target: Obj }[];
  /** A switch from an earlier version: the slot's current version's definition, when it has one. */
  readonly from?: CompiledSchema;
}

/**
 * Whether version `next` rebuilds a table of `current`: a table of both whose physical table is
 * another one (07 «Kinds of change and means of migration»; 08 «The physical approach»). Only such a version has a migration (09 §4.5).
 */
export function rebuilds(current: CompiledSchema, next: CompiledSchema): boolean {
  return next.tables.some((t) => {
    const was = current.tables.find((x) => x.id === t.id);
    return (
      was !== undefined &&
      hasPhysicalTable(was) &&
      hasPhysicalTable(t) &&
      was.physical.table !== t.physical.table
    );
  });
}

/** What a `schema.migration_started` is checked against, read by the caller. */
export interface MigrationInput {
  /** The definitions of the versions it goes from and to, when the log has them. */
  readonly from?: CompiledSchema;
  readonly to?: CompiledSchema;
  /** A migration with this ID is already recorded (in any slot). */
  readonly idTaken: boolean;
}

/** The slot a `slot.removed` removes, as it is, read by the caller. */
export interface RemoveInput {
  readonly currentSv: number | null;
  /** The current version's compiled definition: its physical tables are dropped. */
  readonly compiled: CompiledSchema | undefined;
}

/**
 * Drops the physical tables of a version (09 §5.4 `slot.removed`): a base table with its version
 * table (its index goes with it), a derived table; one statement each. Names are checked as when
 * they were created.
 */
function dropStatements(c: CompiledSchema, ifExists = false): string[] {
  const drop = ifExists ? "DROP TABLE IF EXISTS" : "DROP TABLE";
  return c.tables.flatMap((t) => {
    if (!hasPhysicalTable(t)) return [];
    if (t.kind === "derived") return [`${drop} "${derivedLayout(t).table}";`];
    const name = t.physical.table;
    if (!new RegExp(`^t_${t.id}_v[1-9][0-9]{0,8}$`).test(name) || !/^t[1-9][0-9]{0,8}$/.test(t.id))
      throw new Error(`not a physical table name: ${JSON.stringify(name)}`);
    return [`${drop} "${name}__ver";`, `${drop} "${name}";`];
  });
}

/**
 * Drops the physical tables of every version of a wholly deleted slot (09 §5.9 «Deleting a whole slot»):
 * a version never built, or retired, has none, so each drop is `IF EXISTS`.
 */
export const dropAllVersions = (versions: readonly CompiledSchema[]): string[] =>
  versions.flatMap((c) => dropStatements(c, true));

/** The slot a switch is in, and the table IDs already used in the tenant, read by the caller. */
export interface SlotInput {
  readonly currentSv: number | null;
  readonly policySeq: number | null;
  readonly tables: ReadonlySet<string>;
  /** The other slots' names: a switch renaming the slot may not take one of them. */
  readonly otherNames?: readonly string[];
}

export function planSchema(
  type: string,
  seq: Seq,
  slot: string | undefined,
  block: (path: string) => Obj,
  input: {
    readonly switchTo?: SwitchInput;
    readonly slot?: SlotInput;
    readonly remove?: RemoveInput;
    readonly migration?: MigrationInput;
  },
  op: Seq = seq,
  present: Obj = {},
): Change[] | undefined {
  const notYet = (what: string) =>
    new ApplyError("not_implemented", seq, `${what} is not applied yet`);
  switch (type) {
    // §5.5: the draft is in the log; what it becomes is the events after it.
    case "schema.draft_submitted":
      return [];
    // §5.5: the first compiled definition of a slot creates its row; the version becomes current
    // when it is switched to. A draft changing a slot takes its version number now, pending until
    // confirmed or given up.
    case "schema.compiled": {
      const changes = block("changes") as unknown as readonly { change: string }[];
      const target = block("target");
      if (!changes.some((x) => x.change === "create_slot")) {
        const c = block("compiled") as unknown as CompiledSchema;
        if (!isKnownRsqlVersion(c.rsql)) {
          throw new ApplyError("unknown_version", seq, `unknown rsql version ${c.rsql}`);
        }
        if (c.slot !== slot) {
          throw new ApplyError(
            "inconsistent",
            seq,
            `compiled for ${c.slot} in slot ${String(slot)}`,
          );
        }
        return [
          {
            kind: "version_pending",
            slot: c.slot,
            sv: c.sv,
            compiled_seq: seq,
            draft_id: target["draft_id"] as string,
          },
        ];
      }
      if (target["outcome"] !== "applied") throw notYet("a slot awaiting confirmation");
      const c = block("compiled") as unknown as CompiledSchema;
      admit(seq, c);
      // A slot being created has no earlier version: every table is built in this one.
      const kept = c.tables
        .filter(hasPhysicalTable)
        .find((x) => (x.physical.since ?? c.sv) !== c.sv);
      if (kept !== undefined)
        throw new ApplyError(
          "inconsistent",
          seq,
          `table ${kept.id} of a slot being created built in version ${String(kept.physical.since)}`,
        );
      if (c.slot !== slot) {
        throw new ApplyError("inconsistent", seq, `compiled for ${c.slot} in slot ${String(slot)}`);
      }
      return [{ kind: "slot_insert", id: c.slot, name: c.name, timezone: c.timezone }];
    }
    case "schema.confirmed":
      return [];
    // §5.5: a pending draft the confirmer rejected; its version number stays taken.
    case "schema.rejected":
      return [
        {
          kind: "version_given_up",
          slot: slot as string,
          draft_id: block("target")["draft_id"] as string,
          state: "rejected",
        },
      ];
    // §5.5: a confirmed draft whose version rebuilds tables: the migration's row, nothing built.
    case "schema.migration_started": {
      const t = block("target");
      const m = input.migration;
      const inconsistent = (what: string) => new ApplyError("inconsistent", seq, what);
      // An ID names one migration (in the tenant); only a version rebuilding a table has one.
      if (m?.idTaken === true)
        throw inconsistent(`migration ${String(t["migration_id"])} already recorded`);
      if (m?.from !== undefined && m.to !== undefined && !rebuilds(m.from, m.to))
        throw inconsistent(`version ${String(t["to_version"])} rebuilds no table: no migration`);
      return [
        {
          kind: "migration_start",
          id: t["migration_id"] as string,
          slot: slot as string,
          draft_id: t["draft_id"] as string,
          from: t["from_version"] as number,
          to: t["to_version"] as number,
        },
      ];
    }
    // §5.5: a pending draft given up for a newer one; its version number stays taken.
    case "schema.superseded":
      return [
        {
          kind: "version_given_up",
          slot: slot as string,
          draft_id: block("target")["draft_id"] as string,
          state: "superseded",
        },
      ];
    // §5.4: the initial policy, a member of the slot-creating operation (v = 1); or a change of
    // it, a head event (v = 2 or 3, `policy.set`), whose version must follow the slot's current one.
    case "slot.policy_set":
      return [
        {
          kind: "slot_policy",
          id: slot as string,
          seq,
          policy_version: block("policy")["policy_version"] as number,
          change: op === seq,
        },
      ];
    // §5.4: an empty slot removed. Whether it is empty was decided when it was written; apply
    // takes the slot away: its row, catalog and counts, and its physical tables. Its versions
    // stay (table numbers and slot IDs are not used again), and so do request keys.
    case "slot.removed": {
      const t = block("target");
      const inconsistent = (what: string) => new ApplyError("inconsistent", seq, what);
      if (t["slot_id"] !== slot) throw inconsistent(`target ${String(t["slot_id"])} in ${slot}`);
      const r = input.remove;
      if (r === undefined) throw inconsistent(`no slot ${String(slot)}`);
      if (r.currentSv !== t["sv"] || r.compiled === undefined)
        throw inconsistent(`slot ${String(slot)} is not at version ${String(t["sv"])}`);
      return [
        { kind: "drop", statements: dropStatements(r.compiled) },
        { kind: "slot_remove", slot: slot as string, tables: r.compiled.tables.map((x) => x.id) },
      ];
    }
    // §5.5: build the version's new physical tables, point the slot at it.
    case "schema.migration_failed": {
      // The migration failed: the earlier version stays current (09 §5.5).
      const t = block("target");
      return [{ kind: "migration_fail", id: t["migration_id"] as string, slot: slot as string }];
    }
    case "schema.switched": {
      const t = block("target");
      if ("from_version" in t) return planSwitchFrom(seq, op, slot, t, present, input);
      const to = input.switchTo;
      if (to === undefined) {
        throw new ApplyError("inconsistent", seq, `no compiled version ${String(t["to_version"])}`);
      }
      const c = to.compiled;
      const kept = c.tables
        .filter(hasPhysicalTable)
        .find((x) => (x.physical.since ?? c.sv) !== c.sv);
      if (kept !== undefined)
        throw new ApplyError(
          "inconsistent",
          seq,
          `table ${kept.id} of a slot being created built in version ${String(kept.physical.since)}`,
        );
      const { base: tables, derived } = admit(seq, c);
      const s = input.slot;
      const inconsistent = (what: string) => new ApplyError("inconsistent", seq, what);
      if (s === undefined) throw inconsistent(`no slot ${String(slot)}`);
      if (s.currentSv !== null)
        throw inconsistent(`slot ${String(slot)} already has version ${s.currentSv}`);
      // §4.5: the initial policy comes before the switch that creates the slot.
      if (s.policySeq === null) throw inconsistent(`slot ${String(slot)} has no policy`);
      const taken = [...tables, ...derived].find((x) => s.tables.has(x.id));
      if (taken !== undefined) throw inconsistent(`table ${taken.id} already exists`);
      return [
        {
          kind: "ddl",
          sql: [
            ...tables.map(baseTableDdl),
            ...derived.map((x) => derivedTableDdl(x, (type) => COLUMN_TYPES[type])),
          ].join("\n"),
        },
        ...derived.map(
          (x): Change => ({
            kind: "catalog_insert",
            table_id: x.id,
            sv: c.sv,
            slot: c.slot,
            structure: structureOf(x),
          }),
        ),
        ...tables.flatMap((x): Change[] => [
          {
            kind: "catalog_insert",
            table_id: x.id,
            sv: c.sv,
            slot: c.slot,
            structure: structureOf(x),
          },
          { kind: "counts_init", table_id: x.id },
        ]),
        {
          kind: "version_switch",
          slot: c.slot,
          sv: c.sv,
          compiled_seq: to.seq,
          draft_id: t["draft_id"] as string,
          name: c.name,
          timezone: c.timezone,
        },
      ];
    }
    default:
      return undefined;
  }
}

/**
 * What a table's physical tables are made of, by the definition: their name, and the columns its
 * fields give (ID and type; a base table's time columns by its time type). Equal for a table kept
 * from one version to the next.
 */
function physicalShape(t: CompiledTable): string {
  // A linked table has none: kept or re-pointed, nothing physical changes.
  if (!hasPhysicalTable(t)) return canonicalize({ kind: "linked" });
  const fields = t.fields.map((f) => `${f.id}:${f.type}`).sort();
  return t.kind === "derived"
    ? canonicalize({ kind: "derived", table: derivedLayout(t).table, fields })
    : canonicalize({
        kind: "base",
        table: t.physical.table,
        time: t.time.type === "state" ? `state:${t.time.granularity}` : t.time.type,
        fields,
      });
}

/**
 * §5.5 `schema.switched` from an earlier version, with nothing rebuilt (a change to the catalog
 * only): the tables new in this version are built as a new slot's are (they have no writes to
 * convert), and so are the tables restructured while never written (a physical table of this
 * version, not in `rebuilt_tables`: built empty, 08 «The physical approach»); every table of the version gets its
 * catalog row; the pointer moves, the earlier version is retired. Tables the version keeps keep
 * their physical tables; a table it drops stays as a retired table.
 *
 * Only that: what else a switch could bring stops, never skipped (an empty or stale table would
 * leave the state silently behind the log). A derived table new in the version (or a base table
 * never written made derived) gets its physical table empty, filled by the switch's `write.derived`
 * (09 §4.5); so does a derived table whose rule changed, its mappings no longer held (§5.5).
 * Not implemented: a kept derived table whose rule changed without a physical table of its own, a
 * time zone other than the earlier version's (nothing here recomputes the dates and derived
 * tables that depend on it). Inconsistent: a table kept from an earlier version that the earlier
 * version does not have, or has with other physical tables or field columns; a table of the earlier
 * version gone without the draft dropping it; a slot name other than the earlier version's without
 * the draft's `rename_slot` (with it, the slot takes the new name: nothing depends on the name).
 */
function planSwitchFrom(
  seq: Seq,
  op: Seq,
  slot: string | undefined,
  t: Obj,
  present: Obj,
  input: { readonly switchTo?: SwitchInput; readonly slot?: SlotInput },
): Change[] {
  const inconsistent = (what: string) => new ApplyError("inconsistent", seq, what);
  const rebuilt = t["rebuilt_tables"] as readonly string[];
  const to = input.switchTo;
  if (to === undefined) throw inconsistent(`no compiled version ${String(t["to_version"])}`);
  const c = to.compiled;
  const s = input.slot;
  if (s === undefined) throw inconsistent(`no slot ${String(slot)}`);
  if (s.currentSv !== t["from_version"])
    throw inconsistent(
      `slot ${String(slot)} is at version ${String(s.currentSv)}, not ${String(t["from_version"])}`,
    );
  const notYet = (what: string) =>
    new ApplyError("not_implemented", seq, `${what} is not applied yet`);
  const prev = to.from;
  if (prev === undefined || prev.sv !== t["from_version"])
    throw inconsistent(`no definition of version ${String(t["from_version"])}`);
  if (c.timezone !== prev.timezone) throw notYet("a switch changing the time zone");
  // A slot's name is a label on its row: names are resolved when read, nothing kept depends on
  // it. Renamed with its `rename_slot`, the switch takes the new name; otherwise the log is at odds
  // with itself.
  if (c.name !== prev.name && !(to.changes ?? []).some((x) => x.change === "rename_slot"))
    throw inconsistent(
      `slot ${String(slot)} named ${c.name}, not ${prev.name}, without rename_slot`,
    );
  // Renamed to a name another slot has (07 «Judged again at confirmation»: confirming checks it again, so a log
  // where the switch leaves two slots of one name is at odds with itself).
  if (
    fold(c.name) !== fold(prev.name) &&
    (s.otherNames ?? []).some((n) => fold(n) === fold(c.name))
  )
    throw inconsistent(`slot ${String(slot)} renamed to ${c.name}, the name of another slot`);
  const { base: built, derived } = admit(seq, c);
  // A table of the earlier version with a physical table of this one, not rebuilt from the log:
  // restructured while never written (08 «The physical approach»), a base table made derived included (07
  // «Restructuring a table that was never written»). Its new physical table is built empty, as a new table's; it keeps its
  // counts row; the earlier one is retired with the version. Whether it was never written is judged
  // when compiling and confirming, not here. A derived table built in this version is filled by the
  // switch's `write.derived` that follow (09 §4.5), applied as any.
  // A derived table of the earlier version with a physical table of this one: its rule changed,
  // compiled again (`change_rule`, or a rule reading a field that changed, 07 «Dependent side»), its
  // version one more. Its new physical table is built empty and its mappings are no longer held
  // (09 §5.5); the switch's `write.derived` that follow fill it and register every partition again.
  const recreated = new Set<string>();
  const reruled = new Set<string>();
  for (const x of [...built, ...derived]) {
    if (!s.tables.has(x.id)) continue;
    const was = prev.tables.find((y) => y.id === x.id);
    if (was?.kind === "derived" && x.kind === "derived") {
      if (x.rule.id !== was.rule.id || x.rule.version !== was.rule.version + 1)
        throw inconsistent(
          `derived table ${x.id} built anew with rule ${x.rule.id}@${x.rule.version}, not ${was.rule.id}@${was.rule.version + 1}`,
        );
      reruled.add(x.id);
      continue;
    }
    if (was?.kind !== "base") throw inconsistent(`table ${x.id} already exists`);
    recreated.add(x.id);
  }
  const isNew = new Set(
    [...built, ...derived]
      .filter((x) => !recreated.has(x.id) && !reruled.has(x.id))
      .map((x) => x.id),
  );
  // The tables kept: as the earlier version has them, physically.
  for (const x of c.tables) {
    if (isNew.has(x.id) || recreated.has(x.id) || reruled.has(x.id)) continue;
    const was = prev.tables.find((y) => y.id === x.id);
    // A linked table added in this version: it has no physical table, so nothing is built.
    if (was === undefined && !hasPhysicalTable(x)) continue;
    if (was === undefined)
      throw inconsistent(`table ${x.id} is kept, but version ${prev.sv} does not have it`);
    if (physicalShape(was) !== physicalShape(x))
      throw inconsistent(`table ${x.id} is kept with other physical tables or field columns`);
    if (
      x.kind === "derived" &&
      was.kind === "derived" &&
      canonicalize(x.rule as unknown as JsonValue) !==
        canonicalize(was.rule as unknown as JsonValue)
    )
      throw notYet(`a switch changing the rule of derived table ${x.id}`);
  }
  // The tables gone: each dropped by the draft.
  const dropped = new Set(
    (to.changes ?? []).flatMap((x) =>
      x.change === "drop_table" && typeof x.target["table"] === "string" ? [x.target["table"]] : [],
    ),
  );
  const gone = prev.tables.find((y) => !c.tables.some((x) => x.id === y.id) && !dropped.has(y.id));
  if (gone !== undefined)
    throw inconsistent(`table ${gone.id} of version ${prev.sv} is gone, not dropped`);
  // The key index rebuilt as the new version has it (09 §5.5 `schema.switched`): this version
  // adds a key to a written table only on fields the same draft adds (empty on every row, so no
  // entries) and changes one only on a table never written, so what is left is clearing the entries
  // of a table whose key the version drops or changes (dropping the table drops its key too).
  const keyOf = (x: CompiledTable | undefined) =>
    x !== undefined && x.kind === "base" && x.external_key !== undefined
      ? canonicalize([...x.external_key])
      : undefined;
  const cleared = prev.tables.filter(
    (y) => keyOf(y) !== undefined && keyOf(y) !== keyOf(c.tables.find((x) => x.id === y.id)),
  );
  // The tables rebuilt from the log: base tables of both versions with another physical table each
  // (08 «The physical approach»), each rebuilt row by row from the earlier one (./rebuild.ts), the switch's
  // constants where the event records them, then held to its `tables/<t>`.
  const rebuilds = rebuilt.map((id): Change => {
    const was = prev.tables.find((y) => y.id === id);
    const now = c.tables.find((x) => x.id === id);
    if (
      was?.kind !== "base" ||
      now?.kind !== "base" ||
      was.physical.table === now.physical.table ||
      !recreated.has(id)
    )
      throw inconsistent(
        `table ${id} is listed as rebuilt, but has no new physical table to rebuild`,
      );
    const map = tableMapOf(was, now, tightenedOf(to.changes ?? [], id));
    const check = present[`tables/${id}`] as Obj | undefined;
    return {
      kind: "table_rebuild",
      slot: c.slot,
      op,
      from: was,
      to: now,
      map,
      version: { sv: c.sv, compiled: c, changes: to.changes ?? [] },
      ddl: baseTableDdl(now),
      backfill: backfillOf(seq, present, now, map),
      ...(check !== undefined
        ? { verify: { rows: check["rows"] as number, checksum: check["checksum"] as string } }
        : {}),
    };
  });
  // Base tables the version keeps on the same physical table: their indexes aligned with the new
  // definition (a change to `duplicate_keys` changes them on a table already written).
  const aligned = c.tables.flatMap((x): string[] => {
    const was = prev.tables.find((y) => y.id === x.id);
    return x.kind === "base" && was?.kind === "base" && was.physical.table === x.physical.table
      ? [...indexAlignment(was, x)]
      : [];
  });
  const listed = new Set(rebuilt);
  const keyed = c.tables.flatMap((x) =>
    x.kind === "base" && keyedTable(x) ? [{ table: x, rebuilt: listed.has(x.id) }] : [],
  );
  for (const path of Object.keys(present)) {
    const m = /^(?:backfill_rows|backfill|tables)\/(t[0-9]+)(?:\/|$)/.exec(path);
    if (m !== null && !listed.has(m[1] as string))
      throw inconsistent(`${path} is of table ${m[1]}, which the switch does not rebuild`);
  }
  return [
    ...cleared.map((y): Change => ({ kind: "external_keys_clear", table_id: y.id })),
    ...[...reruled].map((id): Change => ({ kind: "partitions_clear", table_id: id })),
    {
      kind: "ddl",
      sql: [
        // A rebuilt table's are its rebuild's (an online build made them already).
        ...built.filter((x) => !rebuilt.includes(x.id)).map(baseTableDdl),
        ...aligned,
        ...derived.map((x) => derivedTableDdl(x, (type) => COLUMN_TYPES[type])),
      ].join("\n"),
    },
    ...c.tables.flatMap((x): Change[] => [
      { kind: "catalog_insert", table_id: x.id, sv: c.sv, slot: c.slot, structure: structureOf(x) },
      ...(x.kind === "base" && isNew.has(x.id)
        ? [{ kind: "counts_init", table_id: x.id } as Change]
        : []),
    ]),
    ...rebuilds,
    {
      kind: "version_switch",
      slot: c.slot,
      sv: c.sv,
      from: t["from_version"] as number,
      compiled_seq: to.seq,
      draft_id: t["draft_id"] as string,
      name: c.name,
      timezone: c.timezone,
      ...(typeof t["migration_id"] === "string" ? { migration: t["migration_id"] } : {}),
    },
    // The entity key index after the version took effect (02-architecture §8 «Storage format v1»):
    // the tables of the new version with `entity_key`; a retired table's rows stay as they are.
    ...(keyed.length > 0 ? [{ kind: "entity_keys_switch", tables: keyed } as Change] : []),
  ];
}

/**
 * Where the switch's constant `backfill` gave table `table` a value, as its blocks record it (09
 * §5.5): `backfill_rows/<t>/<f>/<n>` on an event or timeless table, `backfill/<t>/<f>/<n>` on a
 * state table (a block a deletion removed is not there: that stretch is filled no more). Each field
 * filled must have its constant in the map; anything else is the log at odds with itself.
 */
export function backfillOf(
  seq: Seq,
  present: Obj,
  table: CompiledBaseTable,
  map: TableMap,
): Backfill {
  const inconsistent = (what: string) => new ApplyError("inconsistent", seq, what);
  const values = new Map<FieldId, FieldValue>();
  for (const x of [...map.added, ...map.tightened])
    if (x.backfill !== undefined) values.set(x.field, x.backfill.const as FieldValue);
  const state = table.time.type === "state";
  const blocks = Object.keys(present)
    .flatMap((path) => {
      const m = /^(backfill_rows|backfill)\/([^/]+)\/([^/]+)\/([0-9]+)$/.exec(path);
      return m === null || m[2] !== table.id
        ? []
        : [{ kind: m[1] as string, field: m[3] as FieldId, n: Number(m[4]), path }];
    })
    .sort((a, b) => (a.field < b.field ? -1 : a.field > b.field ? 1 : a.n - b.n));
  const rows = new Map<FieldId, Set<string>>();
  const stretches = new Map<string, { field: FieldId; from: string; to: string | null }[]>();
  for (const b of blocks) {
    if (!values.has(b.field))
      throw inconsistent(`${b.path}: field ${b.field} has no constant backfill in this switch`);
    if ((b.kind === "backfill") !== state)
      throw inconsistent(`${b.path}: not a block of a ${table.time.type} table`);
    const body = present[b.path] as JsonValue;
    if (b.kind === "backfill_rows") {
      const set = rows.get(b.field) ?? new Set<string>();
      rows.set(b.field, set);
      for (const id of body as readonly string[]) set.add(id);
    } else {
      const x = body as Obj;
      const v = x["valid"] as Obj;
      const list = stretches.get(x["entity"] as string) ?? [];
      stretches.set(x["entity"] as string, list);
      list.push({
        field: b.field,
        from: v["from"] as string,
        to: (v["to"] as string | undefined) ?? null,
      });
    }
  }
  return { rows, stretches, values };
}
