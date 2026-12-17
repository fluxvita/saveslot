// Compiling the schema document that creates a slot (docs/zh-CN/spec/03-data-model/07-schema-evolution.md
// «Schema document format»; the compiled definition is 09-event-format.md §7, the changes §5.5).
//
// Pure: the slot ID and the next free table and rule numbers come from the caller. The result is
// the definition of version 1 and the changes (`create_slot`, then `add_table` or
// `add_derived_table` per table); every change of a new slot applies directly, so the outcome is
// `applied` (07 «Kinds of change and means of migration», the row creating a slot). Reading and checking the document and
// compiling its base tables need no restricted SQL compiler, and are in `schema-core`
// (`checkNewSlotDocument`, `compileTable`), which callers outside the kernel use too.
//
// Derived tables (07 «Document structure · Derived table» row; 06-derived.md): each rule is compiled by the
// restricted SQL compiler (../rules) against the slot's compiled base tables, after the document's
// own rules pass; the derived fields' types, units and precision are what it infers. A document
// with a derived table needs the parser loaded (`loadRsql()`); one without does not.
//
// Errors, in this order, so the most telling one wins: a key v1 does not support
// (`not_in_this_version`); something in v1 not compiled yet (`not_implemented`: changing a slot,
// aliases); the document's form (`invalid_argument`); the compilation rules (`validation_failed`,
// every finding); then the rules, by the same order over all of them (a rule's
// `not_in_this_version`, then `not_implemented`, then every rule's details).

import type {
  ChangesBlock,
  CompiledBaseTable,
  CompiledDerivedTable,
  CompiledLinkedTable,
  CompiledSchema,
  CompiledUnit,
  FieldId,
  RuleId,
  TableId,
} from "@fluxvita/saveslot-contract-core";
import { isId, linkedAliases } from "@fluxvita/saveslot-contract-core";
import {
  type CompileError,
  type CompileNewSlotInput,
  type CompileResult,
  type CompileWarning,
  checkNewSlotDocument,
  compileLinkedTable,
  compileTable,
  type DocAnyTable,
  type DocDerivedTable,
  type DocLinkedTable,
  type DocSlot,
  type DocTable,
  fold,
  type Ids,
  type SchemaDetail,
  unitOf,
} from "@fluxvita/saveslot-schema-core/schema";
import {
  CURRENT_RSQL_VERSION,
  compileDerivedRule,
  computedAtRead,
  type DeclaredField,
  type DerivedRuleResult,
  linkedRuleTables,
} from "../rules/index.ts";

/** Short IDs have at most 9 digits (01-objects «How identifiers are written»). */
const MAX_SHORT_NUMBER = 999_999_999;

/** A derived table's rule compiled, or why not. */
export function compileRule(
  t: DocDerivedTable,
  doc: DocSlot,
  bases: readonly CompiledBaseTable[],
  linked: readonly CompiledLinkedTable[] = [],
): DerivedRuleResult {
  const fields = t.fields.map((f): DeclaredField => {
    const unit = f.unit !== undefined ? unitOf(f.unit) : undefined;
    return {
      name: f.name,
      ...(f.type === "decimal" ? { type: "decimal" as const } : {}),
      ...(unit !== undefined ? { unit: unit as CompiledUnit } : {}),
      ...(f.scale !== undefined ? { scale: f.scale } : {}),
      ...(f.rounding !== undefined ? { rounding: f.rounding } : {}),
    };
  });
  return compileDerivedRule({
    sql: t.rule.sql,
    declaredTimeDependency: t.rule.time_dependency,
    fields,
    slot: { name: doc.slot },
    tables: bases,
    derivedTables: doc.tables.filter((x) => x.kind === "derived").map((x) => x.name),
    linkedTables: linkedRuleTables(linked),
    computedAtReadTables: doc.tables
      .filter((x) => x.kind === "derived" && computedAtRead(x))
      .map((x) => x.name),
    path: `${t.path}/rule/sql`,
  });
}

/** The first error over all rules by kind: not_in_this_version, not_implemented, then every detail. */
export function ruleError(results: readonly DerivedRuleResult[]): CompileError | undefined {
  const errors = results.flatMap((r) => (r.ok ? [] : [r.error]));
  const notInVersion = errors.find((e) => e.code === "not_in_this_version");
  if (notInVersion !== undefined) return { code: "not_in_this_version", param: notInVersion.param };
  const notYet = errors.find((e) => e.code === "not_implemented");
  if (notYet !== undefined)
    return { code: "not_implemented", what: notYet.what, param: notYet.param };
  const details = errors.flatMap((e) =>
    e.code === "validation_failed"
      ? e.details.map(
          (d): SchemaDetail => ({
            path: d.path,
            code: d.code,
            ...(d.line !== undefined ? { line: d.line } : {}),
            ...(d.sql_reason !== undefined ? { sql_reason: d.sql_reason } : {}),
            ...(d.suggestion !== undefined ? { suggestion: d.suggestion } : {}),
          }),
        )
      : [],
  );
  return details.length > 0 ? { code: "validation_failed", details } : undefined;
}

export function compileNewSlot(input: CompileNewSlotInput): CompileResult {
  const { document, slotId, nextTableNumber, nextRuleNumber, existingSlotNames } = input;
  const resolutions = input.linked ?? new Map();
  if (!isId("slot", slotId)) throw new Error(`not a slot ID: ${JSON.stringify(slotId)}`);
  for (const [what, n] of [
    ["table", nextTableNumber],
    ["rule", nextRuleNumber],
  ] as const) {
    if (!Number.isSafeInteger(n) || n < 1) throw new Error(`not a ${what} number: ${n}`);
  }
  const checked = checkNewSlotDocument(document, existingSlotNames);
  if (!checked.ok) return checked;
  const { doc } = checked;

  const bases = doc.tables.filter((t): t is DocTable => t.kind === "base");
  const derived = doc.tables.filter((t): t is DocDerivedTable => t.kind === "derived");
  const linked = doc.tables.filter((t): t is DocLinkedTable => t.kind === "linked");
  if (nextTableNumber + doc.tables.length - 1 > MAX_SHORT_NUMBER) {
    throw new Error("table IDs exhausted");
  }
  if (nextRuleNumber + derived.length - 1 > MAX_SHORT_NUMBER) {
    throw new Error("rule IDs exhausted");
  }
  // IDs in document order: tables from the tenant's next free number, fields from 1 in each table,
  // rules from the tenant's next free rule number.
  const tableIds = new Map<DocAnyTable, TableId>(
    doc.tables.map((t, i): [DocAnyTable, TableId] => [t, `t${nextTableNumber + i}`]),
  );
  const fieldIds = new Map<DocTable, Map<string, FieldId>>(
    bases.map((t) => [
      t,
      new Map(t.fields.map((f, i): [string, FieldId] => [fold(f.name), `f${i + 1}`])),
    ]),
  );
  const ids: Ids = {
    table: tableIds,
    field: (t, name) => fieldIds.get(t)?.get(fold(name)) as FieldId,
  };

  const compiledBases = new Map(bases.map((t) => [t, compileTable(t, doc, ids)]));
  // Each linked table from its provider's resolution (./ops/schema-linked.ts resolved and checked
  // them), its fields numbered from 1 as a base table's are.
  const compiledLinked = new Map(
    linked.map((t): [DocLinkedTable, CompiledLinkedTable] => {
      const r = resolutions.get(t.path);
      if (r === undefined) throw new Error(`no resolution for the linked table at ${t.path}`);
      return [
        t,
        compileLinkedTable(t, tableIds.get(t) as TableId, r, (_, i) => `f${i + 1}` as FieldId),
      ];
    }),
  );

  const rules = derived.map((t) =>
    compileRule(t, doc, [...compiledBases.values()], [...compiledLinked.values()]),
  );
  const ruleStop = ruleError(rules);
  if (ruleStop !== undefined) return { ok: false, error: ruleStop };

  const compiledDerived = new Map(
    derived.map((t, k): [DocDerivedTable, CompiledDerivedTable] => {
      const r = rules[k] as DerivedRuleResult & { ok: true };
      const id = tableIds.get(t) as TableId;
      const ruleId: RuleId = `r${nextRuleNumber + k}`;
      return [
        t,
        {
          id,
          name: t.name,
          kind: "derived",
          description: t.description as string,
          ...(t.aliases !== undefined && t.aliases.length > 0 ? { aliases: [...t.aliases] } : {}),
          // A new physical table: `since` is this version and left out (09 §7 physical).
          physical: { table: `d_${id}_v1` },
          rule: { id: ruleId, version: 1, ...r.rule },
          fields: r.fields.map((f, i) => ({
            ...f,
            id: `f${i + 1}`,
            description: t.fields[i]?.description as string,
            ...(t.fields[i]?.aliases?.length ? { aliases: [...(t.fields[i]?.aliases ?? [])] } : {}),
          })) as unknown as CompiledDerivedTable["fields"],
        },
      ];
    }),
  );

  const tablesOut = doc.tables.map((t) =>
    t.kind === "base"
      ? compiledBases.get(t)
      : t.kind === "linked"
        ? compiledLinked.get(t)
        : compiledDerived.get(t),
  );
  const compiled = {
    // 4 for a definition where a linked table's field has aliases, else 3 for one with a linked
    // table, else 2 for one with the slot's description (09 §7), so one with none keeps its bytes.
    compiler: linkedAliases(tablesOut as never)
      ? 4
      : linked.length > 0
        ? 3
        : doc.description !== undefined
          ? 2
          : 1,
    rsql: CURRENT_RSQL_VERSION,
    slot: slotId,
    name: doc.slot,
    sv: 1,
    // Kept as written (provisional; see isTimeZone).
    timezone: doc.timezone,
    // Goes with `create_slot`, not a change of its own (07 «Schema document format»).
    ...(doc.description !== undefined ? { description: doc.description } : {}),
    tables: tablesOut,
  } as CompiledSchema;

  const created = {
    class: "create",
    compatible_with_old_writes: true,
    destructive: false,
    auto: true,
  };
  const changes = [
    { target: { slot: true }, change: "create_slot", ...created },
    ...doc.tables.map((t) => ({
      target: { table: tableIds.get(t) },
      // A linked table is added as a base table is (07 «Changes to linked tables»: `add_table`).
      change: t.kind === "derived" ? "add_derived_table" : "add_table",
      ...created,
    })),
  ] as unknown as ChangesBlock;

  // From the compiled schema, so a replay rebuilding the receipt from the log gives the same; the
  // document adds where each one is (`path`).
  const pathOf = new Map(
    doc.tables.map((t) => [t.name, `${t.path}/${t.kind === "base" ? "external_key" : "rule"}`]),
  );
  const warnings: CompileWarning[] = compiledWarnings(compiled).map((w) => ({
    ...w,
    path: pathOf.get(w.table) as string,
  }));
  return { ok: true, compiled, changes, outcome: "applied", targetVersion: 1, warnings };
}

/**
 * The warnings a slot's compiled schema gives (04-contract-types §7 `Warning`, by table name), in
 * table order: a base table keyed by one field from outside, and a derived table whose group key
 * comes from free text (06 «The identity of a derived row does not carry the group key values»: it goes with the group when deleted). A function of the
 * compiled schema only, which the log keeps.
 */
export function compiledWarnings(
  compiled: CompiledSchema,
): { readonly code: CompileWarning["code"]; readonly table: string }[] {
  return compiled.tables.flatMap((t): { code: CompileWarning["code"]; table: string }[] => {
    if (t.kind === "base") {
      return t.external_key?.length === 1
        ? [{ code: "single_field_external_key", table: t.name }]
        : [];
    }
    if (t.kind === "linked") return [];
    const scope = t.rule.scope;
    return scope.kind === "group" && scope.key_from_free_text
      ? [{ code: "group_key_free_text", table: t.name }]
      : [];
  });
}
